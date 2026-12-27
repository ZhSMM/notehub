/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 通用二次确认对话框。
 *
 * 【为什么不用浏览器的 confirm()】
 *   原生 confirm() 是同步阻塞的，会冻结整个窗口，样式还完全由浏览器决定，
 *   在桌面应用里很突兀，而且没法做"危险操作"样式的强调。这里自己实现一个。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - `isOpen` 决定要不要显示；关掉时组件返回 null，什么都不渲染；
 * - 按 Esc 或点背景 = 取消；点「确认」= 执行 onConfirm；
 * - `danger` 会把确认按钮变成红色，用来强调"这个操作不可撤销"。
 *
 * 用到的后端 API
 * ----------------------------------------------------------------------------
 * 无。纯界面组件。
 * ============================================================================
 */

import { useEffect, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';

export interface ConfirmDialogProps {
  /** 是否显示 */
  isOpen: boolean;
  /** 标题 */
  title: string;
  /** 正文内容（可以用字符串，也可以放 JSX） */
  message: ReactNode;
  /** 确认按钮文字 */
  confirmText?: string;
  /** 取消按钮文字 */
  cancelText?: string;
  /** 是不是危险操作（确认按钮变红） */
  danger?: boolean;
  /** 确认时调用 */
  onConfirm: () => void;
  /** 取消时调用 */
  onCancel: () => void;
}

export function ConfirmDialog({
  isOpen,
  title,
  message,
  confirmText = '确认',
  cancelText = '取消',
  danger = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // 按 Esc 取消
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onCancel]);

  if (!isOpen) {
    return null;
  }

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div className="modal modal--confirm" onClick={(event) => event.stopPropagation()}>
        <header className="modal__header">
          <span className="modal__title">
            {danger && <AlertTriangle size={15} className="modal__danger-icon" aria-hidden="true" />}
            {title}
          </span>
        </header>

        <div className="modal__body">
          <div className="confirm-dialog__message">{message}</div>
        </div>

        <footer className="modal__footer">
          <button type="button" className="modal__button" onClick={onCancel}>
            {cancelText}
          </button>
          <button
            type="button"
            className={`modal__button${danger ? ' modal__button--danger' : ' modal__button--primary'}`}
            onClick={onConfirm}
          >
            {confirmText}
          </button>
        </footer>
      </div>
    </div>
  );
}
