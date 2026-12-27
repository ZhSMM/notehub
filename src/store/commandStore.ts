/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 命令面板的开关状态。
 *
 * 【为什么单独一个 store，而不是放在 uiStore 里】
 *   uiStore 装的是"所有面板都关心"的状态（视图模式、提示条、库信息……）。
 *   命令面板是**全局快捷键**驱动的，它需要能被键盘钩子直接打开/关闭，
 *   放一个独立的小 store，读写都更直白，也不会把 uiStore 撑大。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `isOpen`：面板当前是不是开着；
 * - `initialQuery`：打开时的预填内容。
 *   比如命令面板里选了「新建笔记」，会切到"输入标题"模式，
 *   那个模式也用这个 store 记着"接下来要干什么"。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。
 * ============================================================================
 */

import { create } from 'zustand';

interface CommandState {
  /** 命令面板是否打开 */
  isOpen: boolean;
  /** 打开时的预填查询词 */
  initialQuery: string;
  /** 当前正在等待用户输入标题的命令 id；null 表示不在输入模式 */
  awaitingTitleFor: string | null;

  /** 打开命令面板 */
  open: (initialQuery?: string) => void;
  /** 关闭命令面板（并退出输入模式） */
  close: () => void;
  /** 切换开合 */
  toggle: () => void;
  /** 进入"输入标题"模式 */
  awaitTitle: (commandId: string) => void;
  /** 退出"输入标题"模式 */
  cancelTitle: () => void;
}

export const useCommandStore = create<CommandState>()((set, get) => ({
  isOpen: false,
  initialQuery: '',
  awaitingTitleFor: null,

  open: (initialQuery = '') => set({ isOpen: true, initialQuery, awaitingTitleFor: null }),

  close: () => set({ isOpen: false, awaitingTitleFor: null }),

  toggle: () => {
    if (get().isOpen) {
      set({ isOpen: false, awaitingTitleFor: null });
    } else {
      set({ isOpen: true, initialQuery: '', awaitingTitleFor: null });
    }
  },

  awaitTitle: (commandId) => set({ awaitingTitleFor: commandId }),

  cancelTitle: () => set({ awaitingTitleFor: null }),
}));
