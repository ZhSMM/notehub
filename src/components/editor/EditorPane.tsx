/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 中间的编辑区：把 CodeMirror 6 挂到 React 组件里，并接上自动保存。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * React 和 CodeMirror 是两套独立的 UI 系统，接起来的关键是**命令式 ↔ 声明式的边界**：
 *   - React 负责"什么时候把一整篇新内容放进去"（切换笔记时整体替换文档）；
 *   - CodeMirror 负责"用户打字时实时把内容吐出来"（updateListener → onChange）。
 *   两条路各走各的，就不会出现"光标乱跳"或"内容被回滚"的经典 bug。
 * - 搜索命中高亮：搜索面板点开一篇笔记后会把搜索词写进 editorStore，
 *   这里看到它变了，就用 CodeMirror 的 SearchQuery 找到第一处命中并跳过去。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 间接使用 save_note(uid, content)（由 editorStore.save() 调用）。
 * ============================================================================
 */

import { useEffect, useRef } from 'react';
import { EditorView } from '@codemirror/view';
import { SearchQuery, setSearchQuery } from '@codemirror/search';
import { useEditorStore } from '../../store/editorStore';
import { useScrollSyncStore } from '../../store/syncStore';
import { useAutoSave } from '../../hooks/useAutoSave';
import { createEditorView } from './CodeMirrorSetup';
import { NoteMetaBar } from './NoteMetaBar';

/**
 * 在编辑器里高亮搜索词，并跳到第一处命中。
 *
 * @param view CodeMirror 视图
 * @param term 搜索词
 */
function highlightSearchTerm(view: EditorView, term: string): void {
  // SearchQuery 就是"怎么找"的定义：大小写敏感？正则？整词？
  const query = new SearchQuery({ search: term });

  // setSearchQuery 是一个 StateEffect：把它 dispatch 进去，
  // search 扩展就会把所有命中处画上高亮装饰。
  view.dispatch({ effects: setSearchQuery.of(query) });

  // getCursor 返回一个迭代器，取第一个就是第一处命中
  const cursor = query.getCursor(view.state);
  const first = cursor.next();
  if (first.done) {
    return;
  }
  const match = first.value;

  // 选中命中处 + 滚动到视野中央
  view.dispatch({
    selection: { anchor: match.from, head: match.to },
    effects: EditorView.scrollIntoView(match.from, { y: 'center' }),
  });
}

export function EditorPane() {
  /** CodeMirror 的挂载点 */
  const containerRef = useRef<HTMLDivElement | null>(null);
  /** CodeMirror 视图实例 */
  const viewRef = useRef<EditorView | null>(null);

  const uid = useEditorStore((state) => state.uid);
  const content = useEditorStore((state) => state.content);
  const status = useEditorStore((state) => state.status);
  const setContent = useEditorStore((state) => state.setContent);
  const save = useEditorStore((state) => state.save);
  const highlightTerm = useEditorStore((state) => state.highlightTerm);

  // 自动保存：停止输入 800ms 后落盘
  useAutoSave({ uid, content, isDirty: status === 'dirty', save });

  // ---- 创建编辑器（只做一次）----
  //
  // 【为什么宿主 div 必须永远存在】
  //   CodeMirror 视图只在**组件挂载那一次**创建（这个 effect 的依赖是 [setContent]，
  //   不会因为"打开/关闭笔记"而重跑）。
  //   如果宿主 div 是被条件渲染的（比如"没打开笔记时渲染占位符"），
  //   那么挂载那一刻 `containerRef.current` 就是 null，这个 effect 直接 return，
  //   视图**永远建不起来**——编辑器一片空白，而且没有任何报错。
  //
  //   更坑的是：切换一次视图模式（预览 → 分屏）会触发组件重挂载，
  //   视图又突然出现了，让人误以为是"偶发"。
  //
  //   所以这里的做法是：**宿主 div 永远渲染**，占位提示改成盖在它上面的浮层。
  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }
    const view = createEditorView({
      doc: '',
      onChange: (value) => setContent(value),
    });
    container.appendChild(view.dom);
    viewRef.current = view;
    // 登记给滚动同步用（预览那边要知道去哪儿找编辑器）
    useScrollSyncStore.getState().setEditorView(view);

    // 清理：组件卸载时销毁视图，否则 DOM 节点会残留
    return () => {
      view.destroy();
      viewRef.current = null;
      useScrollSyncStore.getState().setEditorView(null);
    };
  }, [setContent]);

  // ---- 切换笔记时，把整篇内容替换进编辑器 ----
  useEffect(() => {
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const current = view.state.doc.toString();
    if (current === content) {
      return;
    }
    // 整篇替换：从头删掉旧内容，插入新内容
    view.dispatch({
      changes: { from: 0, to: current.length, insert: content },
    });
    // 替换之后把光标放到文档开头，符合"打开新笔记从头开始"的直觉
    view.dispatch({ selection: { anchor: 0 } });
    // 注意：这里故意只依赖 uid。如果依赖 content，用户每敲一个字都会触发这个 effect，
    // 把光标重置到开头，非常难用。
  }, [uid]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- 执行"把编辑器内容换成某个值"的请求 ----
  //
  // 【为什么要有这一步】
  //   编辑器（CodeMirror 的文档）才是真相，store 里的 content 只是它的镜像。
  //   别的模块（比如"外部修改冲突"的重新载入）想让编辑器换内容时，
  //   只能通过 store 提一个请求，真正替换屏幕上的文本得由这里来做。
  //
  //   【为什么不在每次 content 变化时都同步一遍】
  //   那会导致用户每敲一个字就整篇替换文档，光标乱跳、而且大文档会卡。
  //   只有"外部明确要求替换"时才动，代价可以忽略。
  const pendingExternalContent = useEditorStore((state) => state.pendingExternalContent);

  useEffect(() => {
    if (pendingExternalContent === null) {
      return;
    }
    const view = viewRef.current;
    if (!view) {
      return;
    }
    const current = view.state.doc.toString();
    // 先记住光标位置：文档整体换掉之后，尽量让光标还停在原来的地方。
    //
    // 【为什么要保留光标】
    //   静默重新载入（比如你在 VSCode 里改了同一篇笔记）发生在你**正在看着屏幕**的时候。
    //   如果把光标一律扔回开头，用户刚找到的位置就白找了——
    //   这是"编辑时光标跳到页首"这个抱怨的另一半来源。
    const { anchor, head } = view.state.selection.main;

    view.dispatch({
      changes: { from: 0, to: current.length, insert: pendingExternalContent },
    });
    // 位置可能超出新文档的长度（比如外部改动把内容删短了），夹到合法范围内
    const limit = pendingExternalContent.length;
    view.dispatch({
      selection: { anchor: Math.min(anchor, limit), head: Math.min(head, limit) },
    });
    // 文档换好了，现在把 store 这个"镜像"也同步过去
    useEditorStore.getState().applyExternalContent(pendingExternalContent);
    useEditorStore.getState().clearExternalContentRequest();
  }, [pendingExternalContent]);

  // ---- 高亮搜索词并跳到第一处命中 ----
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !highlightTerm) {
      return;
    }
    highlightSearchTerm(view, highlightTerm);
    // 依赖里带上 uid：切换笔记时文档会被整体替换，
    // 高亮必须在替换**之后**再算，否则找不到的是上一篇笔记里的位置。
  }, [highlightTerm, uid]);

  return (
    <section className="editor-pane">
      {/* 属性行：标题和标签。front-matter 不在编辑器里显示，改它们走这里 */}
      <NoteMetaBar />
      {/* 宿主 div 永远存在（见上面那段注释），CodeMirror 视图挂在这里 */}
      <div className="editor-pane__host" ref={containerRef} />
      {/* 没打开笔记时，盖一层提示；编辑器本身一直在，只是内容是空的 */}
      {!uid && (
        <p className="editor-pane__placeholder">从左边选一篇笔记开始写吧。</p>
      )}
    </section>
  );
}
