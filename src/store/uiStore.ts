/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 「纯界面状态」的存放处：视图模式、提示条、当前库信息。
 * 这些数据和后端无关，也不会影响磁盘上的文件，所以单独放一个 store，
 * 避免把 treeStore / editorStore 弄得臃肿。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - Zustand 的 store 就是「一个带 set/get 的全局对象」，用 `useXxxStore(selector)` 订阅；
 * - 只有**组件真正用到的那几个字段**发生变化时，组件才会重新渲染（selector 的作用）；
 * - `create<T>()(...)` 里的泛型 T 是这个 store 的完整状态类型，漏写字段 TS 会报错。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 本文件不直接调用后端，只保存 api/client.ts 拿回来的结果（VaultInfo）。
 * ============================================================================
 */

import { create } from 'zustand';
import type { VaultInfo } from '../api/types';

/**
 * 编辑区的三种显示模式。
 *
 * 为什么用字符串联合类型（'edit' | 'split' | 'preview'）而不是数字？
 *   字符串在代码里自解释：`viewMode === 'split'` 一眼就知道是什么意思；
 *   数字 0/1/2 需要另外查表，初学者很容易把 0 和 1 记反。
 */
export type ViewMode = 'edit' | 'split' | 'preview';

/** 提示条的种类：info 普通信息 / success 成功 / error 错误 */
export type ToastKind = 'info' | 'success' | 'error';

/**
 * 提示条上可以挂一个"行动按钮"。
 *
 * 用途：有些提示不只是通知，还需要用户做一个选择，
 * 比如双链指向的笔记还不存在时，问一句"是否创建这篇笔记？"并给一个「创建」按钮。
 */
export interface ToastAction {
  /** 按钮文字 */
  label: string;
  /** 点击后执行 */
  onClick: () => void;
}

/** 一条提示条 */
export interface Toast {
  /** 唯一 id，用来把它从列表里删掉 */
  id: number;
  /** 显示的文本 */
  message: string;
  /** 种类，决定配色 */
  kind: ToastKind;
  /** 可选的行动按钮 */
  action?: ToastAction;
}

/**
 * "外部修改冲突"的信息。
 *
 * 【什么时候会出现】
 *   用户在 VSCode 里改了当前正在编辑的同一篇笔记，
 *   而应用这边的编辑框里也有**没保存**的改动 —— 两边不一样，谁也不能直接覆盖谁。
 *   这时候必须让用户决定，不能默默做主（设计文档 R4 风险：丢用户数据）。
 */
export interface ConflictInfo {
  /** 冲突的笔记 uid */
  uid: string;
  /** 笔记标题 */
  title: string;
  /** 磁盘上的最新内容 */
  diskContent: string;
  /** 编辑器里那份没保存的内容 */
  myContent: string;
}

interface UiState {
  /** 当前视图模式 */
  viewMode: ViewMode;
  /** 屏幕上的提示条 */
  toasts: Toast[];
  /** 当前打开的库的信息 */
  vaultInfo: VaultInfo | null;
  /** 待处理的外部修改冲突；null 表示没有冲突 */
  conflict: ConflictInfo | null;
  /** 侧栏是否展开（给窄屏用的，这里保留一个开关位） */
  sidebarVisible: boolean;
  /** 搜索面板是否展开 */
  isSearchOpen: boolean;
  /** 回收站面板是否展开 */
  isTrashOpen: boolean;
  /** 书签面板是否展开 */
  isStarredOpen: boolean;
  /** 导入 / 导出面板是否展开 */
  isBackupOpen: boolean;
  /** 设置面板是否展开 */
  isSettingsOpen: boolean;
  /** 编辑器 ↔ 预览的滚动同步是否开启（用户可以手动关掉） */
  scrollSyncEnabled: boolean;

  /** 切换视图模式（Ctrl+\ 会用到） */
  setViewMode: (mode: ViewMode) => void;
  /** 在三种模式之间循环切换 */
  cycleViewMode: () => void;
  /** 设置当前库信息 */
  setVaultInfo: (info: VaultInfo | null) => void;
  /** 记录一个待处理的外部修改冲突 */
  setConflict: (conflict: ConflictInfo | null) => void;
  /** 推一条提示条 */
  pushToast: (message: string, kind?: ToastKind, action?: ToastAction) => void;
  /** 关掉一条提示条 */
  dismissToast: (id: number) => void;
  /** 显示 / 隐藏侧栏 */
  setSidebarVisible: (visible: boolean) => void;
  /** 打开 / 关闭搜索面板 */
  setSearchOpen: (open: boolean) => void;
  /** 打开 / 关闭回收站面板 */
  setTrashOpen: (open: boolean) => void;
  /** 打开 / 关闭书签面板 */
  setStarredOpen: (open: boolean) => void;
  /** 打开 / 关闭导入 / 导出面板 */
  setBackupOpen: (open: boolean) => void;
  /** 打开 / 关闭设置面板 */
  setSettingsOpen: (open: boolean) => void;
  /** 打开 / 关闭滚动同步 */
  setScrollSyncEnabled: (enabled: boolean) => void;
}

/**
 * 视图模式的循环顺序：编辑 → 分屏 → 预览 → 编辑。
 *
 * 写成常量而不是散落在代码里，是为了让"循环顺序"只有一个事实来源，
 * 以后想改成"预览 → 编辑 → 分屏"只改这一处。
 */
const VIEW_MODE_CYCLE: ViewMode[] = ['edit', 'split', 'preview'];

export const useUiStore = create<UiState>()((set, get) => ({
  viewMode: 'split',
  toasts: [],
  vaultInfo: null,
  conflict: null,
  sidebarVisible: true,
  isSearchOpen: false,
  isTrashOpen: false,
  isStarredOpen: false,
  isBackupOpen: false,
  isSettingsOpen: false,
  scrollSyncEnabled: true,

  setViewMode: (mode) => set({ viewMode: mode }),

  cycleViewMode: () => {
    const current = get().viewMode;
    const index = VIEW_MODE_CYCLE.indexOf(current);
    // 取模运算：下标到末尾后回到 0，形成一个环
    const next = VIEW_MODE_CYCLE[(index + 1) % VIEW_MODE_CYCLE.length];
    set({ viewMode: next });
  },

  setVaultInfo: (info) => set({ vaultInfo: info }),

  setConflict: (conflict) => set({ conflict }),

  pushToast: (message, kind = 'info', action) => {
    // 用时间戳 + 随机数生成 id：同一毫秒内连续弹两条也不会撞 id
    const id = Date.now() + Math.random();
    set((state) => ({
      toasts: [...state.toasts, action ? { id, message, kind, action } : { id, message, kind }],
    }));
  },

  dismissToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((toast) => toast.id !== id) }));
  },

  setSidebarVisible: (visible) => set({ sidebarVisible: visible }),

  setSearchOpen: (open) => set({ isSearchOpen: open }),

  setTrashOpen: (open) => set({ isTrashOpen: open }),

  setStarredOpen: (open) => set({ isStarredOpen: open }),

  setBackupOpen: (open) => set({ isBackupOpen: open }),

  setSettingsOpen: (open) => set({ isSettingsOpen: open }),

  setScrollSyncEnabled: (enabled) => set({ scrollSyncEnabled: enabled }),
}));
