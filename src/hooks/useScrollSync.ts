/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 编辑器 ↔ 预览的**双向滚动同步**（只在分屏模式下启用）。
 *
 * 【核心思路：用源码行号当"公共语言"】
 *   预览里的每个顶层块都带一个 `data-src-line="起始行"`（由 markdown-it 插件写入），
 *   于是：
 *     · 编辑器滚动 → 视口顶部的源码行号 → 在预览里找到"起始行 ≤ 它"的最后一个块
 *       → 把这个块滚到预览顶部；
 *     · 预览滚动 → 找到视口顶部那个块的 data-src-line → 把编辑器滚到那一行。
 *
 * 【为什么必须防抖】
 *   两边互相触发会形成"回弹"：编辑器滚 → 预览滚 → 编辑器又滚 …
 *   所以每个方向都做 100ms 防抖，并且**程序化滚动时会加锁**，
 *   锁住的时间窗内，对面的滚动事件一律忽略。
 *
 * 【为什么要在预览里二分查找】
 *   预览里的块按文档顺序排列，data-src-line 也是**递增**的，
 *   所以可以用二分查找找到"起始行 ≤ 目标行"的最后一个块，O(log n)。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯前端行为。
 * ============================================================================
 */

import { useEffect, useRef } from 'react';
import { EditorView } from '@codemirror/view';
import { useScrollSyncStore } from '../store/syncStore';
import { findBlockForLine, findTopVisibleBlock } from '../lib/scrollSync';

/**
 * 防抖间隔：滚动停下来 100ms 之后才真正同步
 */
const DEBOUNCE_MS = 100;

/**
 * 程序化滚动后的"锁"时间（毫秒）。
 *
 * 锁住的这段时间里，对面的滚动事件会被忽略，
 * 避免"编辑器滚 → 预览滚 → 编辑器又滚"的无限回弹。
 */
const LOCK_MS = 250;

/**
 * 预览里所有带 data-src-line 的块（按源码行递增）。
 *
 * 【为什么抽到 lib/scrollSync.ts 里】
 *   这里只剩"取 DOM"这种胶水代码，真正的算法（二分查找、视口定位）
 *   在 `lib/scrollSync.ts`，那里的函数不依赖任何 DOM 实现，可以直接跑单元测试。
 */
function collectSourceBlocks(preview: HTMLElement): HTMLElement[] {
  return Array.from(preview.querySelectorAll<HTMLElement>('[data-src-line]'));
}

/**
 * 取编辑器"**当前真正可见**的第一行"的行号。
 *
 * 【为什么不能用 `view.viewportLineBlocks[0]`】
 *   `viewportLineBlocks` 描述的是"**已经渲染出来**的行块"，不是"**看得到**的行块"。
 *   文档比较短时（或者整个库都不大时），CodeMirror 会把整篇都渲染出来，
 *   于是 `viewportLineBlocks[0]` **永远是第 1 行**——哪怕用户早就滚到了中间。
 *
 *   拿它当"视口顶部"会同时废掉两个方向：
 *     · 编辑器 → 预览：永远拿第 1 行去对齐，预览被一次次拽回顶部；
 *     · 预览 → 编辑器：判断"编辑器已经停在这一行了"恒成立，于是什么都不做。
 *
 * 【正确做法】
 *   `view.lineBlockAtHeight(height)` 按**文档坐标**的高度找行块。
 *   滚动容器的 `scrollTop` 正好就是"文档顶端到视口顶端"的高度，
 *   所以 `lineBlockAtHeight(scrollDOM.scrollTop)` 拿到的正是视口顶部那一行。
 *
 *   （实测：滚到一半时它给出的行号与"DOM 里第一个还在可视区里的 .cm-line"
 *     完全一致，文字也对得上。）
 *
 * @param view CodeMirror 视图
 * @returns 视口顶部的行号；取不到时返回 null
 */
function firstVisibleLine(view: EditorView): number | null {
  try {
    const block = view.lineBlockAtHeight(view.scrollDOM.scrollTop);
    if (!block) {
      return null;
    }
    return view.state.doc.lineAt(block.from).number;
  } catch {
    // 极端情况下（文档还没布局好）高度可能越界，忽略这一次同步即可
    return null;
  }
}

/**
 * 启用滚动同步。
 *
 * @param enabled 是否启用（只有分屏模式 + 用户没关掉时才为 true）
 */
export function useScrollSync(enabled: boolean): void {
  const editorView = useScrollSyncStore((state) => state.editorView);
  const previewEl = useScrollSyncStore((state) => state.previewEl);

  // 两个方向的"锁"，用 ref 保存（不需要触发重渲染）
  const previewLockRef = useRef(0);
  const editorLockRef = useRef(0);
  // 两个方向的防抖计时器
  const editorTimerRef = useRef<number | null>(null);
  const previewTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!enabled || !editorView || !previewEl) {
      return;
    }

    const scrollDOM = editorView.scrollDOM;

    /* ---------------- 编辑器 → 预览 ---------------- */
    const handleEditorScroll = () => {
      // 刚刚是"预览滚过来的"，忽略这次事件
      if (Date.now() < editorLockRef.current) {
        return;
      }
      if (editorTimerRef.current !== null) {
        window.clearTimeout(editorTimerRef.current);
      }
      editorTimerRef.current = window.setTimeout(() => {
        editorTimerRef.current = null;
        const view = useScrollSyncStore.getState().editorView;
        const preview = useScrollSyncStore.getState().previewEl;
        if (!view || !preview) {
          return;
        }

        // 视口顶部的源码行号
        // 【为什么用 firstVisibleLine 而不是 viewportLineBlocks[0]】
        //   见上面 firstVisibleLine 的注释：后者是"已渲染"的第一行，
        //   短文档里恒等于第 1 行，会让同步永远对着第一行对齐。
        const line = firstVisibleLine(view);
        if (line === null) {
          return;
        }

        // 找到预览里对应的块
        const target = findBlockForLine(collectSourceBlocks(preview), line);
        if (!target) {
          return;
        }
        // 把它对齐到预览顶部
        const delta = target.getBoundingClientRect().top - preview.getBoundingClientRect().top;
        if (Math.abs(delta) < 2) {
          // 已经在位就别动了，避免来回抖动
          return;
        }
        // 锁住"预览 → 编辑器"这一侧，免得它反过来又把编辑器拽回去
        previewLockRef.current = Date.now() + LOCK_MS;
        preview.scrollTo({ top: preview.scrollTop + delta, behavior: 'auto' });
      }, DEBOUNCE_MS);
    };

    /* ---------------- 预览 → 编辑器 ---------------- */
    const handlePreviewScroll = () => {
      // 刚刚是"编辑器滚过来的"，忽略这次事件
      if (Date.now() < previewLockRef.current) {
        return;
      }
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
      }
      previewTimerRef.current = window.setTimeout(() => {
        previewTimerRef.current = null;
        const view = useScrollSyncStore.getState().editorView;
        const preview = useScrollSyncStore.getState().previewEl;
        if (!view || !preview) {
          return;
        }

        const block = findTopVisibleBlock(
          collectSourceBlocks(preview),
          preview.getBoundingClientRect().top,
        );
        if (!block) {
          return;
        }
        const rawLine = Number(block.getAttribute('data-src-line'));
        if (!Number.isFinite(rawLine)) {
          return;
        }

        // 行号可能超出文档范围（前端刚渲染完、后端还没同步的情况），夹一下
        const doc = view.state.doc;
        const line = Math.min(Math.max(1, Math.round(rawLine)), doc.lines);
        const docLine = doc.line(line);

        // 已经在这一行就不用动了
        // 【注意】这里也要用"当前真正可见的行"，不能用 viewportLineBlocks[0]，
        //   否则这个"已经在位"的判断会恒成立，滚动就永远不会发生。
        const currentLine = firstVisibleLine(view);
        if (currentLine !== null && currentLine === line) {
          return;
        }

        // 锁住"编辑器 → 预览"这一侧
        editorLockRef.current = Date.now() + LOCK_MS;
        // 只滚动，不动光标（免得打断用户打字）
        view.dispatch({ effects: EditorView.scrollIntoView(docLine.from, { y: 'start' }) });
      }, DEBOUNCE_MS);
    };

    scrollDOM.addEventListener('scroll', handleEditorScroll, { passive: true });
    previewEl.addEventListener('scroll', handlePreviewScroll, { passive: true });

    return () => {
      scrollDOM.removeEventListener('scroll', handleEditorScroll);
      previewEl.removeEventListener('scroll', handlePreviewScroll);
      if (editorTimerRef.current !== null) {
        window.clearTimeout(editorTimerRef.current);
        editorTimerRef.current = null;
      }
      if (previewTimerRef.current !== null) {
        window.clearTimeout(previewTimerRef.current);
        previewTimerRef.current = null;
      }
    };
  }, [enabled, editorView, previewEl]);
}
