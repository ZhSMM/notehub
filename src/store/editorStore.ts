/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 编辑器（当前打开的笔记 + 保存状态）的状态仓库。
 *
 * 三块状态：
 *   1. 当前打开哪篇笔记（uid、标题）
 *   2. 编辑器里的内容（content）与「已保存时的内容」（savedContent）
 *   3. 保存状态（干净 / 有改动 / 保存中 / 失败）
 *
 * 为什么同时存 content 和 savedContent？
 *   「有没有未保存的改动」= content !== savedContent。
 *   只存一个字段的话就得额外维护一个 dirty 布尔量，两份状态容易互相打架
 *   （比如保存失败后 dirty 忘了置回 true，用户的修改就"消失"了）。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `openNote()`：打开一篇笔记（调后端读内容）
 * - `setContent()`：编辑器每次输入都会调用它
 * - `save()`：真正落盘（自动保存和 Ctrl+S 最终都走它）
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * read_note(uid) —— 读正文
 * save_note(uid, content) —— 写回磁盘（原子写 + 更新索引）
 * 事件：save_note 成功后后端会广播 tree-changed，树的标题/标签随之更新
 * ============================================================================
 */

import { create } from 'zustand';
import * as api from '../api/client';
import { useRecentStore } from './recentStore';
import { useTreeStore } from './treeStore';
import { useUiStore } from './uiStore';

/**
 * 保存状态。
 *
 * - clean：内容与磁盘一致，没有未保存的改动
 * - dirty：有未保存的改动（自动保存计时器正在倒计时）
 * - saving：正在写盘
 * - error：上次保存失败（底栏会显示红色提示）
 */
export type SaveStatus = 'clean' | 'dirty' | 'saving' | 'error';

interface EditorState {
  /** 当前打开的笔记 uid；null 表示还没打开任何笔记 */
  uid: string | null;
  /** 当前打开的笔记标题 */
  title: string;
  /** 编辑器里的当前内容（含 front-matter 原文） */
  content: string;
  /** 最近一次成功保存时的内容（用来算「有没有改动」） */
  savedContent: string;
  /** 保存状态 */
  status: SaveStatus;
  /** 上次保存失败的原因 */
  errorMessage: string | null;
  /**
   * 「请把编辑器内容替换成这个值」的请求。
   *
   * 【为什么不能直接改 store 的 content】
   *   编辑器（CodeMirror 的文档）才是**真相**，store 里的 content 只是它的镜像。
   *   直接改镜像，屏幕上的编辑器纹丝不动——用户以为没生效，
   *   下次敲一下键盘，编辑器又把旧内容推回 store，外部改动就被冲掉了。
   *
   *   所以这里用"请求 + 回执"的模式：
   *   别的模块写 `requestExternalContent(内容)`，
   *   EditorPane（它手里握着 CodeMirror 视图）看到请求后真正替换文档，
   *   替换完再调 `applyExternalContent` 把镜像同步过去。
   */
  pendingExternalContent: string | null;
  /**
   * 要在编辑器里高亮的搜索词。
   *
   * 搜索面板点开一篇笔记后，会把搜索词写进来；
   * 编辑器（EditorPane）看到它变了，就在文档里选中第一处命中并滚动过去。
   */
  highlightTerm: string | null;

  /** 打开一篇笔记 */
  openNote: (uid: string) => Promise<void>;
  /** 编辑器内容变化时调用 */
  setContent: (content: string) => void;
  /** 立刻保存当前笔记 */
  save: () => Promise<void>;
  /** 关闭当前笔记（清空编辑区） */
  closeNote: () => void;
  /**
   * 用磁盘上的内容替换编辑器内容（"重新载入"）。
   *
   * 【什么时候用】
   *   外部编辑器改了同一篇笔记。两种情况：
   *   - 编辑器里**没有**未保存的改动 → 直接静默重新载入（丢不了东西）；
   *   - 编辑器里**有**未保存的改动 → 弹冲突对话框让用户选，
   *     用户选"重新载入"时调用这个函数。
   *
   * 【为什么内容变了也要把 savedContent 一起改】
   *   savedContent 的含义是"磁盘上现在是什么"。
   *   不一起改的话，编辑器会以为"我改的东西还没存"，然后自动保存又把它写回去——
   *   刚重新载入的内容立刻又被覆盖，白忙一场。
   */
  applyExternalContent: (content: string) => void;
  /**
   * 请求把编辑器内容替换成 content（"重新载入"这类外部操作用）。
   *
   * 【谁来执行】
   *   EditorPane。它手里握着 CodeMirror 视图，只有它能真正替换屏幕上的文本。
   *   替换完成后它会回调 `applyExternalContent` 把 store 同步过去。
   */
  requestExternalContent: (content: string) => void;
  /** EditorPane 完成了替换后调用，清掉请求 */
  clearExternalContentRequest: () => void;
  /** 设置要高亮的搜索词（传 null 表示取消高亮） */
  setHighlightTerm: (term: string | null) => void;
}

export const useEditorStore = create<EditorState>()((set, get) => ({
  uid: null,
  title: '',
  content: '',
  savedContent: '',
  status: 'clean',
  errorMessage: null,
  highlightTerm: null,
  pendingExternalContent: null,

  openNote: async (uid) => {
    try {
      const note = await api.readNote(uid);
      set({
        uid,
        title: note.title,
        content: note.content,
        // 刚读进来的内容当然等于"已保存内容"
        savedContent: note.content,
        status: 'clean',
        errorMessage: null,
        // 打开新笔记时清掉上一次的高亮词。
        // （从搜索结果进来时，搜索面板会在 openNote 之后马上把搜索词写回来。）
        highlightTerm: null,
      });
      // 树上的选中状态同步过去（两个 store 互相知道一点对方，但不是同一个职责）
      useTreeStore.getState().setSelectedUid(uid);

      // 记一次"最近打开"（设备状态，不进文件）。
      // 用 void + 不 await：即使它失败，也不该影响"打开笔记"这件事本身。
      void api.touchRecent(uid);
      void useRecentStore.getState().refresh();
    } catch (error) {
      useUiStore.getState().pushToast(describeError(error, '打开笔记失败'), 'error');
    }
  },

  setContent: (content) => {
    const { savedContent, status } = get();
    // 内容没变就不要动状态（避免无谓的重新渲染）
    if (content === get().content) {
      return;
    }
    // 保存过程中不要把状态改成 dirty，否则底栏会闪一下
    if (status === 'saving') {
      set({ content });
      return;
    }
    // 内容恰好等于已保存内容（比如用户把改动撤销了）→ 回到"干净"状态
    const nextStatus: SaveStatus = content === savedContent ? 'clean' : 'dirty';
    set({ content, status: nextStatus, errorMessage: null });
  },

  save: async () => {
    const { uid, content, savedContent } = get();
    if (!uid) {
      return;
    }
    if (content === savedContent) {
      // 没有改动就不必写盘，省一次 IO
      set({ status: 'clean' });
      return;
    }

    // 先把要保存的内容记下来：保存过程中用户可能还在打字
    const contentToSave = content;
    set({ status: 'saving' });

    try {
      const node = await api.saveNote(uid, contentToSave);
      // 后端返回了最新的节点信息（标题/标签可能因为用户改了 front-matter 而变化）
      useTreeStore.getState().upsertNode(node);

      set((state) => ({
        savedContent: contentToSave,
        // 如果保存期间用户又改了内容，状态要回到 dirty，不能谎报"已保存"
        status: state.content === contentToSave ? 'clean' : 'dirty',
        errorMessage: null,
      }));
    } catch (error) {
      const message = describeError(error, '保存失败');
      set({ status: 'error', errorMessage: message });
      useUiStore.getState().pushToast(message, 'error');
    }
  },

  closeNote: () => {
    set({
      uid: null,
      title: '',
      content: '',
      savedContent: '',
      status: 'clean',
      errorMessage: null,
      highlightTerm: null,
    });
    useTreeStore.getState().setSelectedUid(null);
  },

  applyExternalContent: (content) => {
    set({
      content,
      // 磁盘上现在就是这个内容，所以"已保存内容"也要跟着变
      savedContent: content,
      status: 'clean',
      errorMessage: null,
    });
  },

  requestExternalContent: (content) => set({ pendingExternalContent: content }),

  clearExternalContentRequest: () => set({ pendingExternalContent: null }),

  setHighlightTerm: (term) => set({ highlightTerm: term }),
}));

/** 从任意错误对象里取出可读文案 */
function describeError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}
