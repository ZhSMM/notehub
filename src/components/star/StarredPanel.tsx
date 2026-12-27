/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 书签面板：顶栏「书签」按钮打开的浮层，列出所有被收藏的节点。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 面板打开时才去调 list_starred 拉数据（懒加载）；
 * - 点一条 → 打开那篇笔记并关掉面板；
 * - 「取消收藏」→ 调 toggle_star，然后刷新列表（这里不需要二次确认，
 *   因为取消书签不会删除任何东西）。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * list_starred() —— 列出书签
 * toggle_star(uid) —— 取消收藏
 * read_note(uid) —— 打开笔记（由 editorStore 调用）
 * ============================================================================
 */

import { useCallback, useEffect, useState } from 'react';
import { FileText, Folder, Star, X } from 'lucide-react';
import * as api from '../../api/client';
import type { NodeDto } from '../../api/types';
import { useEditorStore } from '../../store/editorStore';
import { useTreeStore } from '../../store/treeStore';
import { useUiStore } from '../../store/uiStore';

export function StarredPanel() {
  const isOpen = useUiStore((state) => state.isStarredOpen);
  const setStarredOpen = useUiStore((state) => state.setStarredOpen);
  const pushToast = useUiStore((state) => state.pushToast);
  const upsertNode = useTreeStore((state) => state.upsertNode);
  const openNote = useEditorStore((state) => state.openNote);

  const [items, setItems] = useState<NodeDto[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  /** 拉取书签列表 */
  const loadStarred = useCallback(async () => {
    setIsLoading(true);
    try {
      const list = await api.listStarred();
      setItems(list);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '读取书签失败', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [pushToast]);

  // 面板打开时拉一次数据
  useEffect(() => {
    if (isOpen) {
      void loadStarred();
    }
  }, [isOpen, loadStarred]);

  if (!isOpen) {
    return null;
  }

  /** 取消收藏 */
  const handleUnstar = async (item: NodeDto) => {
    try {
      const updated = await api.toggleStar(item.uid);
      // 后端返回了最新的节点（isStarred 已经是新状态），更新缓存
      upsertNode(updated);
      // 列表里这一项要去掉
      await loadStarred();
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '取消收藏失败', 'error');
    }
  };

  /** 打开一条书签 */
  const handleOpen = async (item: NodeDto) => {
    if (item.kind === 1) {
      await openNote(item.uid);
      setStarredOpen(false);
    } else {
      pushToast('这是文件夹书签，请在目录树里查看', 'info');
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => setStarredOpen(false)}>
      <div className="modal" onClick={(event) => event.stopPropagation()}>
        <header className="modal__header">
          <span className="modal__title">
            <Star size={15} aria-hidden="true" />
            书签
          </span>
          <button
            type="button"
            className="modal__close"
            title="关闭"
            onClick={() => setStarredOpen(false)}
          >
            <X size={15} aria-hidden="true" />
          </button>
        </header>

        <div className="modal__body">
          {isLoading && <p className="modal__empty">加载中…</p>}

          {!isLoading && items.length === 0 && (
            <p className="modal__empty">
              还没有书签。
              <br />
              在目录树里点行尾的 ☆ 就能收藏。
            </p>
          )}

          {!isLoading &&
            items.map((item) => (
              <div key={item.uid} className="trash-item">
                <span className="trash-item__icon">
                  {item.kind === 0 ? (
                    <Folder size={15} aria-hidden="true" />
                  ) : (
                    <FileText size={15} aria-hidden="true" />
                  )}
                </span>
                <button
                  type="button"
                  className="trash-item__title trash-item__title--button"
                  title={item.relPath}
                  onClick={() => void handleOpen(item)}
                >
                  {item.title || '(未命名)'}
                </button>
                <button
                  type="button"
                  className="trash-item__restore"
                  title="取消收藏"
                  onClick={() => void handleUnstar(item)}
                >
                  <Star size={13} fill="currentColor" aria-hidden="true" />
                  取消收藏
                </button>
              </div>
            ))}
        </div>
      </div>
    </div>
  );
}
