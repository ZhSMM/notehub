/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * CodeMirror 6 的组装工厂。把「这个编辑器到底由哪些扩展拼起来」集中在一个文件里，
 * 组件里只管创建 / 销毁，不用关心细节。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * CodeMirror 的核心概念：
 *   - **Extension（扩展）**：一块可以叠加的功能，比如行号、撤销、搜索、语法高亮；
 *   - **EditorState**：不可变的编辑器状态（文档内容 + 光标位置 + 配置）；
 *   - **EditorView**：负责把 EditorState 画到 DOM 上的视图对象。
 *   状态和视图分离，是 CodeMirror 6 相比 CodeMirror 5 最大的设计变化。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。这个文件纯粹是编辑器配置，不碰后端。
 * ============================================================================
 */

import { EditorState } from '@codemirror/state';
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, foldGutter, indentOnInput } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { imageDropExtension } from './imageDrop.ts';

/** 创建编辑器时可以传的配置 */
export interface CodeMirrorOptions {
  /** 初始文档内容 */
  doc: string;
  /** 文档内容变化时的回调 */
  onChange: (value: string) => void;
}

/**
 * 编辑器主题。
 *
 * 这里用的是 CSS 变量（`var(--editor-bg)` 等），变量定义在 styles/editor.css 里，
 * 并且随系统的深色/浅色模式变化。这样深浅色切换不需要重建编辑器实例。
 */
const noteHubTheme = EditorView.theme({
  '&': {
    height: '100%',
    color: 'var(--editor-fg)',
    backgroundColor: 'var(--editor-bg)',
    fontSize: '14px',
  },
  '.cm-content': {
    fontFamily: 'var(--font-mono)',
    caretColor: 'var(--editor-caret)',
    padding: '10px 0',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--editor-gutter-bg)',
    color: 'var(--editor-gutter-fg)',
    borderRight: '1px solid var(--editor-border)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--editor-active-line)',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, ::selection': {
    backgroundColor: 'var(--editor-selection)',
  },
  '&.cm-focused': {
    outline: 'none',
  },
});

/**
 * 组装并创建一个 CodeMirror 视图。
 *
 * @param options 初始内容 + 内容变化回调
 * @returns 创建好的 EditorView（用完记得 destroy）
 */
export function createEditorView(options: CodeMirrorOptions): EditorView {
  const extensions = [
    // ---- 基础 UI ----
    lineNumbers(), // 左侧行号
    foldGutter(), // 代码块折叠标记
    highlightActiveLine(), // 高亮当前行
    drawSelection(), // 更清晰的选区样式
    bracketMatching(), // 括号配对高亮
    indentOnInput(), // 输入时自动保持缩进
    EditorView.lineWrapping, // 长行自动折行（Markdown 里很常见）
    EditorState.allowMultipleSelections.of(true),

    // ---- 历史 ----
    history(), // 撤销 / 重做
    keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, indentWithTab]),

    // ---- Markdown 语言支持 ----
    markdown({ base: markdownLanguage }),

    // ---- 搜索（为将来的"跳转命中处"预留）----
    search({ top: true }),
    highlightSelectionMatches(),

    // ---- 粘贴 / 拖拽图片 ----
    // 插进来的就是一行 Markdown：![说明](assets/图.png)
    imageDropExtension(),

    // ---- 主题 ----
    noteHubTheme,

    // ---- 内容变化监听 ----
    EditorView.updateListener.of((update) => {
      // docChanged 为 true 表示文档内容真的变了（光标移动不算）
      if (update.docChanged) {
        options.onChange(update.state.doc.toString());
      }
    }),
  ];

  return new EditorView({
    state: EditorState.create({ doc: options.doc, extensions }),
  });
}
