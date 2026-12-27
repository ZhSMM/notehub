/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 左栏的「最近」分区：可折叠，列出最近打开过的笔记。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 点击标题行折叠 / 展开；
 * - 展开时如果列表是空的，会去后端拉一次（懒加载）；
 * - 点一条笔记 → 打开它。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * list_recent(limit) —— 拉最近列表（由 recentStore 调用）
 * read_note(uid) —— 打开笔记（由 editorStore 调用）
 * ============================================================================
 */

import { useEffect } from 'react';
import { ChevronDown, ChevronRight, FileText, History } from 'lucide-react';
import { useEditorStore } from '../../store/editorStore';
import { useRecentStore } from '../../store/recentStore';

export function RecentSection() {
  const items = useRecentStore((state) => state.items);
  const isExpanded = useRecentStore((state) => state.isExpanded);
  const toggle = useRecentStore((state) => state.toggle);
  const refresh = useRecentStore((state) => state.refresh);
  const openNote = useEditorStore((state) => state.openNote);

  // 展开时如果还没数据，拉一次
  useEffect(() => {
    if (isExpanded && items.length === 0) {
      void refresh();
    }
  }, [isExpanded, items.length, refresh]);

  return (
    <div className="recent-section">
      <button
        type="button"
        className="recent-section__header"
        title="最近打开过的笔记"
        onClick={toggle}
      >
        {isExpanded ? (
          <ChevronDown size={13} aria-hidden="true" />
        ) : (
          <ChevronRight size={13} aria-hidden="true" />
        )}
        <History size={13} aria-hidden="true" />
        <span>最近</span>
        {items.length > 0 && <span className="recent-section__count">{items.length}</span>}
      </button>

      {isExpanded && (
        <div className="recent-section__list">
          {items.length === 0 ? (
            <p className="recent-section__empty">还没有打开过笔记</p>
          ) : (
            items.map((item) => (
              <button
                key={item.uid}
                type="button"
                className="recent-section__item"
                title={item.relPath}
                onClick={() => void openNote(item.uid)}
              >
                <FileText size={13} aria-hidden="true" />
                <span className="recent-section__title">{item.title || item.slug || '(未命名)'}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
