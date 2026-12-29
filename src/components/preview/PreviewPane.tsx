/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 右栏：Markdown 预览。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 用 `useMemo` 缓存渲染结果：每次输入都会产生新的 content，
 *   但只有 content（或双链标题表）真的变了才重新渲染 HTML。
 * - 为什么可以用 dangerouslySetInnerHTML？
 *   因为传进去的 html 是 markdown-it 渲染出来的，而 markdown-it 配置了 `html: false`，
 *   原始 HTML 已被转义成文本，不会产生可执行脚本。
 *   （如果哪天要开 html:true，就必须自己接一个消毒库，例如 DOMPurify。）
 * - **双链点击**：用事件委托（给父容器挂一个 onClick，
 *   靠 `closest('a[data-wikilink]')` 找到被点的那个）。
 *   为什么用事件委托？因为 HTML 是字符串拼出来的，里面的 <a> 并不是 React 组件，
 *   没法直接给它们挂 onClick。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * resolve_wikilink(title) —— 点击双链时向后端要权威答案
 * create_note(parentUid, title) —— 双链目标不存在时，用户确认后创建
 * ============================================================================
 */

import { useCallback, useEffect, useMemo, useRef, type MouseEvent } from 'react';
import * as api from '../../api/client';
import { useEditorStore } from '../../store/editorStore';
import { useScrollSyncStore } from '../../store/syncStore';
import { useTreeStore } from '../../store/treeStore';
import { useUiStore } from '../../store/uiStore';
import { useWikilinkStore } from '../../store/wikilinkStore';
import { createMarkdownRenderer } from './markdownIt';
import { renderMermaidBlocks } from './mermaidPlugin';

/**
 * 渲染器实例。
 *
 * 为什么放在模块顶层（只创建一次）？
 *   markdown-it 的初始化（解析插件、编译规则）有一定开销，
 *   每渲染一次就新建一个实例是浪费。整个应用共用一个就够。
 *
 * 解析器函数在这里读 store 的**当前**状态，
 * 所以标题表刷新之后不需要重建渲染器，下一次渲染自然用上新数据。
 */
const renderer = createMarkdownRenderer(
  (title) => useWikilinkStore.getState().lookup(title),
  // 图片要按**当前笔记所在目录**解析相对路径，
  // 所以每次渲染时问一次 store（渲染器实例是全局唯一的，不能重建）。
  () => ({ noteRelPath: useEditorStore.getState().relPath }),
);

export function PreviewPane() {
  const content = useEditorStore((state) => state.content);
  const uid = useEditorStore((state) => state.uid);
  const openNote = useEditorStore((state) => state.openNote);
  const pushToast = useUiStore((state) => state.pushToast);

  /** 预览正文的 DOM 引用（mermaid 异步渲染要用） */
  const bodyRef = useRef<HTMLDivElement | null>(null);

  // 双链标题表的版本号：它变了说明标题表刷新过了，预览要重新渲染
  const wikilinkVersion = useWikilinkStore((state) => state.version);

  // 把预览容器登记给滚动同步用
  const setPreviewEl = useScrollSyncStore((state) => state.setPreviewEl);
  // 用 useCallback 固定住这个 ref 回调的身份：
  // 如果直接写内联箭头函数，React 每次渲染都会重新调用它（先传 null 再传元素），
  // 就会变成"更新 store → 重渲染 → 再更新 store"的死循环。
  const previewRef = useCallback(
    (element: HTMLElement | null) => {
      setPreviewEl(element);
    },
    [setPreviewEl],
  );

  // content 变化时才重新渲染
  const html = useMemo(() => {
    // editorStore 里的 content **已经是正文**了（打开笔记时就把 front-matter 剥掉了），
    // 所以这里直接渲染，不用再剥一次。
    //
    // 【为什么不能再剥一次】
    //   万一用户的正文第一行正好是 `---`（Markdown 分隔线很常见），
    //   再剥一次就会把正文当成 front-matter 吃掉。剥一次就够了。
    return renderer.render(content);
  }, [content, wikilinkVersion]);

  // ---- 把 mermaid 占位块渲染成 SVG ----
  //
  // 【为什么放在 useEffect 里】
  //   markdown-it 的渲染是同步的，mermaid 的渲染是异步的。
  //   所以第一步（同步）只能产出"占位 div"，
  //   等 HTML 真的挂到 DOM 上之后（useEffect 阶段），才能去渲染图表。
  //
  // 【为什么要依赖 html 而不是 content】
  //   html 变了 = DOM 里的 HTML 被换过了 = 占位块是新的，需要重新渲染。
  //   依赖 content 会在每次输入时都跑一遍（哪怕 html 没变）。
  useEffect(() => {
    const root = bodyRef.current;
    if (!root) {
      return;
    }
    void renderMermaidBlocks(root);
  }, [html]);

  /** 双链目标不存在时：创建它并打开 */
  const createAndOpen = async (title: string) => {
    try {
      // 放在当前打开笔记所在的文件夹里；没打开笔记就放库根
      const currentUid = useEditorStore.getState().uid;
      const currentNode = currentUid ? useTreeStore.getState().nodes[currentUid] : undefined;
      const parentUid = currentNode?.parentUid ?? null;

      const node = await api.createNote(parentUid, title);
      useTreeStore.getState().upsertNode(node);
      await openNote(node.uid);
      pushToast(`已创建「${title}」`, 'success');
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '创建笔记失败', 'error');
    }
  };

  /** 点击一个双链 */
  const handleWikilinkClick = async (title: string) => {
    try {
      // 渲染时用的是内存里的映射表（可能有同名歧义、也可能落后于后端），
      // 所以点击时再问一次后端，拿权威结果。
      const target = await api.resolveWikilink(title);
      if (target.exists && target.uid) {
        await openNote(target.uid);
        if (target.ambiguous) {
          pushToast('存在多个同名笔记，已跳转到最近更新的那个', 'info');
        }
      } else {
        // 目标还不存在 → 问用户要不要建一篇
        pushToast(`「${title}」还不存在`, 'info', {
          label: '创建',
          onClick: () => {
            void createAndOpen(title);
          },
        });
      }
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '打开双链失败', 'error');
    }
  };

  /** 预览区内的点击（事件委托） */
  const handleContainerClick = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) {
      return;
    }
    // closest 往上找最近的那个带 data-wikilink 的 <a>
    const anchor = target.closest('a[data-wikilink]');
    if (!(anchor instanceof HTMLElement)) {
      return;
    }
    // 双链是应用内跳转，不该让浏览器去跳 href="#"
    event.preventDefault();
    const title = anchor.getAttribute('data-wikilink');
    if (title) {
      void handleWikilinkClick(title);
    }
  };

  if (!uid) {
    return (
      <section className="preview-pane preview-pane--empty">
        <p className="preview-pane__placeholder">预览会显示在这里。</p>
      </section>
    );
  }

  return (
    <section className="preview-pane" ref={previewRef}>
      {/* markdown-it 已处理过的 HTML，原始 HTML 已被转义，安全 */}
      <div
        ref={bodyRef}
        className="markdown-body"
        onClick={handleContainerClick}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </section>
  );
}
