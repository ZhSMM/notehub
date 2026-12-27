/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 搜索面板：真正的全文检索（标题 + 正文）。
 *
 * 【它浮在左栏上方】
 *   面板用绝对定位浮在目录树上面，展开时不会把树挤走，
 *   关闭后树立刻恢复原样——和 VS Code 的"快速打开"是同一种交互。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 输入框里打字不会立刻发请求：searchStore 内部做了 250ms 防抖；
 * - 旧请求的迟到结果会被丢弃（竞态处理，详见 store/searchStore.ts 的注释）；
 * - 点结果 → 打开笔记 → 把搜索词交给编辑器去高亮第一处命中。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * search(query, limit) —— 全文检索
 * read_note(uid) —— 打开结果对应的笔记（由 editorStore 调用）
 * ============================================================================
 */

import { useEffect, useRef } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import { useSearchStore } from '../../store/searchStore';
import { useUiStore } from '../../store/uiStore';
import { parseSnippet } from './snippet';

/**
 * 搜索框的 DOM id。
 *
 * 键盘快捷键（Ctrl+P / Ctrl+F）需要"找到这个输入框并聚焦它"。
 * 用一个约定好的 id 查找，简单直接，不用把 ref 从 App 一路传到左栏。
 */
export const SEARCH_INPUT_ID = 'notehub-search-input';

export function SearchPanel() {
  const inputRef = useRef<HTMLInputElement | null>(null);

  const isOpen = useUiStore((state) => state.isSearchOpen);
  const setSearchOpen = useUiStore((state) => state.setSearchOpen);
  const query = useSearchStore((state) => state.query);
  const results = useSearchStore((state) => state.results);
  const status = useSearchStore((state) => state.status);
  const errorMessage = useSearchStore((state) => state.errorMessage);
  const setQuery = useSearchStore((state) => state.setQuery);
  const runSearchNow = useSearchStore((state) => state.runSearchNow);

  const openNote = useEditorStore((state) => state.openNote);
  const setHighlightTerm = useEditorStore((state) => state.setHighlightTerm);

  // 面板一打开就聚焦输入框（用户可以直接开始打字）
  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus();
    }
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  /** 点搜索结果：打开笔记 → 高亮搜索词 → 关闭面板 */
  const handleSelect = async (uid: string) => {
    const keyword = query.trim();
    // 先打开笔记（内容加载完），再让编辑器去高亮，顺序不能反
    await openNote(uid);
    setHighlightTerm(keyword);
    setSearchOpen(false);
  };

  return (
    <div className="search-panel">
      <div className="search-panel__field">
        <Search size={14} className="search-panel__icon" aria-hidden="true" />
        <input
          id={SEARCH_INPUT_ID}
          ref={inputRef}
          className="search-panel__input"
          type="text"
          value={query}
          placeholder="搜索全文（标题 + 正文），Ctrl+F 打开 / 关闭"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setSearchOpen(false);
            } else if (event.key === 'Enter') {
              // 回车：立刻搜索（不等防抖），并打开第一条结果
              event.preventDefault();
              void runSearchNow();
            }
          }}
        />
        {status === 'loading' && (
          <Loader2 size={14} className="search-panel__spinner is-spinning" aria-hidden="true" />
        )}
        <button
          type="button"
          className="search-panel__close"
          title="关闭"
          onClick={() => setSearchOpen(false)}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </div>

      {query.trim() && (
        <div className="search-panel__results">
          {status === 'error' && <p className="search-panel__empty">{errorMessage}</p>}

          {status !== 'error' && results.length === 0 && status !== 'loading' && (
            <p className="search-panel__empty">没有找到「{query.trim()}」</p>
          )}

          {results.map((hit) => (
            <button
              key={hit.uid}
              type="button"
              className="search-panel__result"
              onClick={() => void handleSelect(hit.uid)}
            >
              <span className="search-panel__result-title">{hit.title || '(无标题)'}</span>
              <span className="search-panel__result-path">{hit.relPath}</span>
              {/*
                snippet 用 React 元素渲染（不用 dangerouslySetInnerHTML）：
                普通文本由 React 自动转义，命中部分才用 <mark> 包住。
                详见 ./snippet.ts 的注释。
              */}
              <span className="search-panel__result-snippet">
                {parseSnippet(hit.snippet).map((segment, index) =>
                  segment.highlighted ? (
                    <mark key={index}>{segment.text}</mark>
                  ) : (
                    <span key={index}>{segment.text}</span>
                  ),
                )}
              </span>
            </button>
          ))}

          {status === 'ready' && results.length > 0 && (
            <p className="search-panel__count">共 {results.length} 条结果</p>
          )}
        </div>
      )}
    </div>
  );
}
