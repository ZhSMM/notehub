/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 滚动同步需要的两个"零件"登记处：
 *   - editorView：CodeMirror 的视图对象（在 EditorPane 里创建）
 *   - previewEl：预览区的滚动容器（在 PreviewPane 里渲染）
 *
 * 【为什么要一个 store 来传这两个东西】
 *   编辑器和预览是两个平级的组件，中间没有父子关系，
 *   而滚动同步需要同时用到它们。
 *   用 store 登记的好处是：谁先创建谁先登记，同步逻辑随时能拿到最新的，
 *   不需要把 ref 一层层往下传。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 这里存的是"对象引用"而不是"数据"，所以组件不会因为它而频繁重渲染
 *   （引用不变就不会触发更新）。
 * - 组件卸载时一定要把引用置空，否则会拿着已经销毁的 DOM 继续操作。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯前端行为。
 * ============================================================================
 */

import { create } from 'zustand';
import type { EditorView } from '@codemirror/view';

interface ScrollSyncState {
  /** CodeMirror 视图对象 */
  editorView: EditorView | null;
  /** 预览区的滚动容器 */
  previewEl: HTMLElement | null;

  /** 登记 / 注销编辑器视图 */
  setEditorView: (view: EditorView | null) => void;
  /** 登记 / 注销预览容器 */
  setPreviewEl: (element: HTMLElement | null) => void;
}

export const useScrollSyncStore = create<ScrollSyncState>()((set) => ({
  editorView: null,
  previewEl: null,

  setEditorView: (view) => set({ editorView: view }),
  setPreviewEl: (element) => set({ previewEl: element }),
}));
