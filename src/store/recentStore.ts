/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * "最近打开"列表的状态仓库。
 *
 * 【为什么它算"设备状态"】
 *   最近打开记录的是"这台设备上我刚看过什么"，和笔记内容本身无关。
 *   它不需要跟着笔记库同步，也不需要写进用户的文件里，
 *   所以前端只把它放在内存里（后端那份是它自己的持久化实现）。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `items`：最近打开的笔记（NodeDto，和树里的节点是同一种结构）
 * - `isExpanded`：这个分区是展开还是折叠（纯界面状态）
 * - `refresh()`：向后端要一次最新的列表
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * list_recent(limit) —— 列出最近打开的笔记
 * touch_recent(uid) —— 记录一次打开（由 editorStore 调用）
 * ============================================================================
 */

import { create } from 'zustand';
import * as api from '../api/client';
import type { NodeDto } from '../api/types';
import { useUiStore } from './uiStore';

/** 最多显示多少条"最近打开" */
const RECENT_LIMIT = 20;

interface RecentState {
  /** 最近打开的笔记 */
  items: NodeDto[];
  /** 分区是否展开 */
  isExpanded: boolean;

  /** 重新拉取列表 */
  refresh: () => Promise<void>;
  /** 展开 / 折叠 */
  toggle: () => void;
}

export const useRecentStore = create<RecentState>()((set, get) => ({
  items: [],
  isExpanded: true,

  refresh: async () => {
    try {
      const items = await api.listRecent(RECENT_LIMIT);
      set({ items });
    } catch (error) {
      // 刚打开笔记库时可能还没有库，这里失败不算错误，静默忽略即可
      if (get().items.length === 0) {
        return;
      }
      useUiStore.getState().pushToast(error instanceof Error ? error.message : '获取最近列表失败', 'error');
    }
  },

  toggle: () => set((state) => ({ isExpanded: !state.isExpanded })),
}));
