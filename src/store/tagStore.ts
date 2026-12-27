/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 标签筛选的状态仓库：标签列表 + 当前选中的标签 + 该标签下的节点。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 标签本身是**派生数据**：它来自节点的 front-matter 里的 tags 字段，
 *   后端扫库时统计出来。所以每次树发生变化（保存/重命名/删除）之后都要刷新。
 * - 筛选出来的节点是**平铺列表**，不是树结构。
 *   因为"按标签筛选"的语义是"给我所有带这个标签的笔记"，
 *   把它们硬塞回树里反而看不懂。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * list_tags() —— 全部标签及计数
 * nodes_by_tag(tag) —— 某个标签下的节点
 * ============================================================================
 */

import { create } from 'zustand';
import * as api from '../api/client';
import type { NodeDto, TagDto } from '../api/types';
import { useUiStore } from './uiStore';

interface TagState {
  /** 全部标签 */
  tags: TagDto[];
  /** 当前正在筛选的标签；null 表示没在筛选 */
  activeTag: string | null;
  /** 筛选结果（平铺的节点列表） */
  filteredNodes: NodeDto[];
  /** 加载状态 */
  isLoading: boolean;

  /** 重新拉取标签列表 */
  refreshTags: () => Promise<void>;
  /** 选中某个标签开始筛选；传 null 表示清除筛选 */
  selectTag: (tag: string | null) => Promise<void>;
}

export const useTagStore = create<TagState>()((set, get) => ({
  tags: [],
  activeTag: null,
  filteredNodes: [],
  isLoading: false,

  refreshTags: async () => {
    try {
      const tags = await api.listTags();
      set({ tags });

      // 正在筛选的标签可能已经被删掉了（比如最后一篇用它的笔记被删了）
      // 这时候要自动退出筛选模式，否则界面会一直停在空列表上
      const active = get().activeTag;
      if (active && !tags.some((tag) => tag.name === active)) {
        set({ activeTag: null, filteredNodes: [] });
      }
    } catch (error) {
      useUiStore
        .getState()
        .pushToast(error instanceof Error ? error.message : '获取标签失败', 'error');
    }
  },

  selectTag: async (tag) => {
    if (!tag) {
      // 清除筛选
      set({ activeTag: null, filteredNodes: [] });
      return;
    }

    set({ activeTag: tag, isLoading: true });
    try {
      const nodes = await api.nodesByTag(tag);
      // 竞态检查：用户可能已经点了别的标签
      if (get().activeTag !== tag) {
        return;
      }
      set({ filteredNodes: nodes, isLoading: false });
    } catch (error) {
      if (get().activeTag !== tag) {
        return;
      }
      set({ filteredNodes: [], isLoading: false });
      useUiStore
        .getState()
        .pushToast(error instanceof Error ? error.message : '按标签筛选失败', 'error');
    }
  },
}));
