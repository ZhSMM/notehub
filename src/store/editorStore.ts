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
import { parseFrontMatter } from '../components/preview/frontMatter';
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
  /** 当前打开的笔记的标签 */
  tags: string[];
  /**
   * 编辑器里的当前内容——**只有正文**（不含 front-matter）。
   *
   * 【为什么编辑器里看不到 front-matter】
   *   front-matter 是给程序看的元数据（id / title / tags / 时间戳）。
   *   把它暴露在编辑器里有两个坏处：
   *   1. 用户可能手滑删掉 `---` 或某个字段，保存时整个元数据块会被**重建**，
   *      用户自己写的字段（`custom_field:` 之类）就全没了；
   *   2. 自动保存时后端会更新 `updated:` 时间戳，磁盘内容因此和编辑器里的不一样，
   *      触发"外部改动"检测 → 静默重新载入 → **光标跳到页首**。
   *   所以编辑器只放正文，元数据由后端管理，用户通过顶上的"属性行"改标题和标签。
   */
  content: string;
  /**
   * 打开这篇笔记时，磁盘上 front-matter 的**原文**（含首尾的 `---` 分隔符）。
   *
   * 【为什么留着原文】
   *   "另存为"要把当前内容写成一个**新文件**，新文件应该带上同样的元数据。
   *   原文照抄能保证用户自己写的字段和顺序一个不差。
   *   没有 front-matter 的笔记这里是 null。
   */
  frontMatter: string | null;
  /**
   * 当前笔记相对**库根**的路径，例如 "工作/周报.md"。
   *
   * 【为什么需要它】
   *   Markdown 里的图片写的是**相对路径**（`assets/x.png`），
   *   预览区要把它翻译成"库里的哪个文件"，就得知道这篇笔记在哪一层。
   *   有了它就能算出相对路径的基准目录。
   */
  relPath: string;
  /** 最近一次成功保存时的正文（用来算「有没有改动」） */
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
  /**
   * 改标题 / 标签（属性行用）。
   *
   * 【为什么单独一个方法】
   *   标题和标签存在 front-matter 里，而 front-matter 不在编辑器里。
   *   所以改它们要走一次保存：把当前正文连同新的标题、标签一起发给后端，
   *   由后端合并进文件。
   */
  updateMeta: (title: string, tags: string[]) => Promise<void>;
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
  tags: [],
  content: '',
  frontMatter: null,
  relPath: '',
  savedContent: '',
  status: 'clean',
  errorMessage: null,
  highlightTerm: null,
  pendingExternalContent: null,

  openNote: async (uid) => {
    try {
      // 【切换笔记前先把当前笔记存了】
      //   自动保存有 800ms 防抖，用户在这段时间里点了另一篇笔记，
      //   计时器会被清掉（effect 的依赖 uid 变了），
      //   那点没保存的改动就**永远丢了**。
      //   所以切走之前先落盘。
      const current = get();
      if (current.uid && current.uid !== uid && current.status === 'dirty') {
        await current.save();
      }

      const note = await api.readNote(uid);
      // 把 front-matter 剥掉：编辑器里只放正文。
      // 剥出来的 front-matter 原文留着（另存为要用）。
      const { body, frontMatter } = parseFrontMatter(note.content);
      set({
        uid,
        title: note.title,
        tags: note.tags,
        content: body,
        frontMatter,
        relPath: note.relPath,
        // 刚读进来的正文当然等于"已保存正文"
        savedContent: body,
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
      // 只传正文：front-matter 由后端从磁盘上的原文件保留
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

  updateMeta: async (title, tags) => {
    const { uid, content } = get();
    if (!uid) {
      return;
    }
    const contentToSave = content;
    try {
      // 正文照旧一起存（用户可能还没保存正文），标题和标签用参数覆盖
      const node = await api.saveNote(uid, contentToSave, title, tags);
      useTreeStore.getState().upsertNode(node);
      set((state) => ({
        title: node.title,
        tags: node.tags,
        // 正文也一并落盘了，已保存内容要跟着更新
        savedContent: contentToSave,
        status: state.content === contentToSave ? 'clean' : 'dirty',
        errorMessage: null,
      }));
      useUiStore.getState().pushToast('已更新标题和标签', 'success');
    } catch (error) {
      const message = describeError(error, '更新标题和标签失败');
      set({ errorMessage: message });
      useUiStore.getState().pushToast(message, 'error');
    }
  },

  closeNote: () => {
    set({
      uid: null,
      title: '',
      tags: [],
      content: '',
      frontMatter: null,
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
