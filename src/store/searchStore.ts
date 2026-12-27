/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 全文搜索的状态仓库：搜索词、结果列表、请求状态。
 *
 * 【这个文件最重要的两件事】
 *   1. 防抖（debounce）：用户每敲一个键就发一次请求太浪费，
 *      所以停止输入 250ms 之后才真正去搜。
 *   2. **竞态处理**（requestSeq）：
 *      假设用户先搜 "a"（慢），又搜 "ab"（快）。
 *      如果 "ab" 的结果先回来、"a" 的结果后回来，
 *      直接写进 state 的话，界面会显示 "a" 的旧结果——这就叫"竞态"。
 *      解决办法是给每次请求发一个递增的编号（请求序号），
 *      结果回来时先检查"我是不是最后一次请求"，不是就丢弃。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 为什么用模块级变量 `searchTimer` / `requestSeq` 而不是放进 state？
 *   它们是**实现细节**，不需要触发界面更新，放进 state 只会让无谓的重渲染变多。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * search(query, limit) —— 真正的全文检索（标题 + 正文）
 * ============================================================================
 */

import { create } from 'zustand';
import * as api from '../api/client';
import type { SearchHitDto } from '../api/types';
import { useUiStore } from './uiStore';

/** 防抖延迟：停止输入多久之后才真正发起搜索 */
const SEARCH_DEBOUNCE_MS = 250;

/** 最多显示多少条结果 */
const SEARCH_LIMIT = 50;

/** 搜索请求的状态 */
export type SearchStatus = 'idle' | 'loading' | 'ready' | 'error';

interface SearchState {
  /** 用户输入的搜索词 */
  query: string;
  /** 搜索结果 */
  results: SearchHitDto[];
  /** 请求状态 */
  status: SearchStatus;
  /** 出错时的提示 */
  errorMessage: string | null;
  /** 面板是否展开 */
  isOpen: boolean;

  /** 修改搜索词（内部会自动防抖） */
  setQuery: (query: string) => void;
  /** 立刻执行一次搜索（不等防抖），回车时用 */
  runSearchNow: () => Promise<void>;
  /** 打开 / 关闭搜索面板 */
  setOpen: (open: boolean) => void;
  /** 清空搜索词和结果 */
  clear: () => void;
}

/** 防抖计时器（模块级，不进 state） */
let searchTimer: number | null = null;

/** 请求序号：每次发起请求就 +1，用来丢弃过期结果 */
let requestSeq = 0;

export const useSearchStore = create<SearchState>()((set, get) => ({
  query: '',
  results: [],
  status: 'idle',
  errorMessage: null,
  isOpen: false,

  setQuery: (query) => {
    set({ query });

    // 取消上一次还没触发的计时器（用户还在打字）
    if (searchTimer !== null) {
      window.clearTimeout(searchTimer);
      searchTimer = null;
    }

    const keyword = query.trim();
    if (!keyword) {
      // 清空搜索词 = 清空结果，不发请求
      requestSeq += 1; // 让正在飞行的旧请求作废
      set({ results: [], status: 'idle', errorMessage: null });
      return;
    }

    // 重新计时
    searchTimer = window.setTimeout(() => {
      searchTimer = null;
      void get().runSearchNow();
    }, SEARCH_DEBOUNCE_MS);
  },

  runSearchNow: async () => {
    const keyword = get().query.trim();
    if (!keyword) {
      set({ results: [], status: 'idle' });
      return;
    }

    // 领取本次请求的序号
    const seq = (requestSeq += 1);
    set({ status: 'loading', errorMessage: null });

    try {
      const hits = await api.search(keyword, SEARCH_LIMIT);
      // 竞态检查：期间用户又搜了别的词，这次结果就是过期的，直接丢掉
      if (seq !== requestSeq) {
        return;
      }
      set({ results: hits, status: 'ready' });
    } catch (error) {
      if (seq !== requestSeq) {
        return;
      }
      const message = error instanceof Error ? error.message : '搜索失败';
      set({ results: [], status: 'error', errorMessage: message });
      useUiStore.getState().pushToast(message, 'error');
    }
  },

  setOpen: (open) => {
    set({ isOpen: open });
    if (!open) {
      // 关闭面板时清掉搜索词，下次打开是干净的
      requestSeq += 1;
      set({ query: '', results: [], status: 'idle', errorMessage: null });
    }
  },

  clear: () => {
    requestSeq += 1;
    if (searchTimer !== null) {
      window.clearTimeout(searchTimer);
      searchTimer = null;
    }
    set({ query: '', results: [], status: 'idle', errorMessage: null });
  },
}));
