/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 双链（`[[标题]]`）的"标题 → uid"映射表。
 *
 * 【为什么需要这张表】
 *   渲染一篇笔记时，可能有几十个 `[[双链]]`。如果每个双链都去问后端
 *   "这个标题存在吗"，一篇笔记就能发出几十个请求，页面会卡成幻灯片。
 *   所以这里的做法是：**先一次性拉全量标题表缓存起来，渲染时只查内存**。
 *
 * 【表里存的是什么】
 *   key   = 标题的小写形式（后端 resolve 也是忽略大小写精确匹配的）
 *   value = 这个标题对应的 uid 列表
 *           · 1 个 → 唯一目标
 *           · 多个 → 有歧义（后端会指向最近更新的那个）
 *
 * 【什么时候刷新】
 *   笔记被新建 / 改名 / 删除时标题表就变了，所以：
 *   打开笔记库时刷一次，收到 tree-changed 事件时再刷一次。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `version` 是一个"版本号"，每次刷新 +1。
 *   预览区把它放进 useMemo 的依赖里，这样标题表一变，预览就会重新渲染。
 * - `lookup()` 是纯内存查询，不发任何请求。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * list_note_titles() —— 拉全量标题表
 * resolve_wikilink(title) —— 点击双链时问后端要权威答案（见 PreviewPane）
 * ============================================================================
 */

import { create } from 'zustand';
import * as api from '../api/client';
import { useUiStore } from './uiStore';

/** 查一个标题得到的结果 */
export interface WikilinkLookup {
  /** 目标 uid；不存在时为 null */
  uid: string | null;
  /** 目标是否存在 */
  exists: boolean;
  /** 是否有多个同名候选 */
  ambiguous: boolean;
}

interface WikilinkState {
  /** 小写标题 → uid 列表 */
  titleMap: Record<string, string[]>;
  /** 版本号：每次刷新 +1（预览靠它决定要不要重新渲染） */
  version: number;

  /** 重新拉取全量标题表 */
  refresh: () => Promise<void>;
  /** 查一个标题在不在库里（纯内存，不发请求） */
  lookup: (title: string) => WikilinkLookup;
}

export const useWikilinkStore = create<WikilinkState>()((set, get) => ({
  titleMap: {},
  version: 0,

  refresh: async () => {
    try {
      const pairs = await api.listNoteTitles();
      const titleMap: Record<string, string[]> = {};
      for (const [uid, title] of pairs) {
        const key = title.trim().toLowerCase();
        if (!key) {
          continue;
        }
        const existing = titleMap[key];
        if (existing) {
          existing.push(uid);
        } else {
          titleMap[key] = [uid];
        }
      }
      set((state) => ({ titleMap, version: state.version + 1 }));
    } catch (error) {
      useUiStore
        .getState()
        .pushToast(error instanceof Error ? error.message : '获取标题表失败', 'error');
    }
  },

  lookup: (title) => {
    const key = title.trim().toLowerCase();
    const uids = get().titleMap[key];
    if (!uids || uids.length === 0) {
      return { uid: null, exists: false, ambiguous: false };
    }
    return {
      // 同名多个时这里给的是候选之一；点击时会用 resolve_wikilink 拿权威结果
      uid: uids[0],
      exists: true,
      ambiguous: uids.length > 1,
    };
  },
}));
