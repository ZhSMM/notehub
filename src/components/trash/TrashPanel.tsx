/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 回收站面板：顶栏「回收站」按钮打开的浮层。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 面板打开时才去调 list_trash 拉数据（懒加载），关掉时数据也一起丢掉；
 * - 「还原」成功后要同时做三件事：
 *     1. 重新拉一次回收站列表（这一项已经不在回收站里了）；
 *     2. 刷新目录树（节点回到树上了）；
 *     3. 弹一条 toast 告诉用户成功了。
 * - 「清空回收站」是整个应用里**唯一会真正物理删除用户文件**的操作，
 *   所以必须先弹二次确认框（ConfirmDialog），文案要写清楚"永久删除、无法恢复"。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * list_trash() —— 列出回收站内容
 * restore_from_trash(uid) —— 还原
 * empty_trash() —— 清空回收站（物理删除，不可恢复）
 * get_tree(parentUid) —— 刷新树（由 treeStore 内部调用）
 * ============================================================================
 */

import { useCallback, useEffect, useState } from 'react';
import { FileText, Folder, RotateCcw, Trash2, X } from 'lucide-react';
import * as api from '../../api/client';
import type { TrashItemDto } from '../../api/types';
import { useTreeStore } from '../../store/treeStore';
import { useUiStore } from '../../store/uiStore';
import { ConfirmDialog } from '../common/ConfirmDialog';

export function TrashPanel() {
  const isOpen = useUiStore((state) => state.isTrashOpen);
  const setTrashOpen = useUiStore((state) => state.setTrashOpen);
  const pushToast = useUiStore((state) => state.pushToast);
  const refreshExpanded = useTreeStore((state) => state.refreshExpanded);

  const [items, setItems] = useState<TrashItemDto[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [restoringUid, setRestoringUid] = useState<string | null>(null);
  /** 是否正在显示"清空回收站"的二次确认框 */
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const [isEmptying, setIsEmptying] = useState(false);

  /** 拉取回收站列表 */
  const loadTrash = useCallback(async () => {
    setIsLoading(true);
    try {
      const list = await api.listTrash();
      setItems(list);
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '读取回收站失败', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [pushToast]);

  // 面板打开时拉一次数据
  useEffect(() => {
    if (isOpen) {
      void loadTrash();
    }
  }, [isOpen, loadTrash]);

  /** 清空回收站（物理删除，不可恢复） */
  const handleEmptyTrash = async () => {
    setIsEmptying(true);
    try {
      const removed = await api.emptyTrash();
      pushToast(`已清空 ${removed} 个文件`, 'success');
      // 列表空了 → 重新拉一次
      await loadTrash();
      // 索引也变了 → 刷新目录树
      await refreshExpanded();
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '清空回收站失败', 'error');
    } finally {
      setIsEmptying(false);
      setIsConfirmOpen(false);
    }
  };

  if (!isOpen) {
    return null;
  }

  /** 还原一项 */
  const handleRestore = async (item: TrashItemDto) => {
    setRestoringUid(item.uid);
    try {
      await api.restoreFromTrash(item.uid);
      pushToast(`已还原「${item.title}」`, 'success');
      // 列表里已经没有这一项了 → 重新拉一次
      await loadTrash();
      // 节点回到树上了 → 刷新目录树
      await refreshExpanded();
    } catch (error) {
      pushToast(error instanceof Error ? error.message : '还原失败', 'error');
    } finally {
      setRestoringUid(null);
    }
  };

  return (
    <>
      <div className="modal-backdrop" onClick={() => setTrashOpen(false)}>
        <div className="modal" onClick={(event) => event.stopPropagation()}>
          <header className="modal__header">
            <span className="modal__title">
              <Trash2 size={15} aria-hidden="true" />
              回收站
            </span>
            <button
              type="button"
              className="modal__close"
              title="关闭"
              onClick={() => setTrashOpen(false)}
            >
              <X size={15} aria-hidden="true" />
            </button>
          </header>

          <div className="modal__body">
            {isLoading && <p className="modal__empty">加载中…</p>}

            {!isLoading && items.length === 0 && (
              <p className="modal__empty">回收站是空的。</p>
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
                  <div className="trash-item__info">
                    <span className="trash-item__title">{item.title || '(未命名)'}</span>
                    <span className="trash-item__meta">
                      <span className="trash-item__path">{item.origRelPath}</span>
                      <span className="trash-item__time">
                        删除于 {new Date(item.trashedAt).toLocaleString('zh-CN')}
                      </span>
                    </span>
                  </div>
                  <button
                    type="button"
                    className="trash-item__restore"
                    disabled={restoringUid === item.uid}
                    onClick={() => void handleRestore(item)}
                  >
                    <RotateCcw size={13} aria-hidden="true" />
                    {restoringUid === item.uid ? '还原中…' : '还原'}
                  </button>
                </div>
              ))}
          </div>

          {/* 底部：清空回收站（唯一的物理删除操作，必须二次确认） */}
          <footer className="modal__footer modal__footer--trash">
            <span className="modal__footer-hint">共 {items.length} 项</span>
            <button
              type="button"
              className="modal__button modal__button--danger"
              disabled={items.length === 0 || isEmptying}
              title="永久删除回收站里的所有文件，无法恢复"
              onClick={() => setIsConfirmOpen(true)}
            >
              <Trash2 size={13} aria-hidden="true" />
              {isEmptying ? '清空中…' : '清空回收站'}
            </button>
          </footer>
        </div>
      </div>

      {/*
        二次确认框：和回收站面板平级（不嵌在它的遮罩里），这样它的遮罩盖在上面，
        点确认框外面只会关掉确认框，不会连带把回收站面板也关掉。
        确认文案里必须写清楚"永久删除、无法恢复"和具体数量。
      */}
      <ConfirmDialog
        isOpen={isConfirmOpen}
        danger
        title="清空回收站"
        confirmText="永久删除"
        cancelText="取消"
        message={
          <>
            <p className="confirm-dialog__lead">
              此操作会永久删除 <strong>{items.length}</strong> 个文件，无法恢复。
            </p>
            <p className="confirm-dialog__hint">
              这些文件会被从磁盘上彻底移除（不是放进回收站），之后再也无法通过 NoteHub
              还原。如果你只是想整理一下，建议逐条使用「还原」或手动删除。
            </p>
          </>
        }
        onConfirm={() => void handleEmptyTrash()}
        onCancel={() => setIsConfirmOpen(false)}
      />
    </>
  );
}
