/**
 * ============================================================================
 * 在架构中的位置
 * ----------------------------------------------------------------------------
 * 屏幕右上角的提示条（toast）。用来显示后端返回的错误、保存结果、重建索引的统计等。
 *
 * 为什么错误要"弹出来"而不是只在控制台打印？
 *   用户是普通使用者，他不知道什么是 console。保存失败必须让人看见，
 *   否则用户会以为已经保存了，转头把电脑关了，内容就丢了。
 *
 * 初学者先看这里
 * ----------------------------------------------------------------------------
 * - 提示条的数据在 uiStore 里（pushToast / dismissToast）；
 * - 本组件只负责"把 store 里的数据画出来"，并且定时关掉它们。
 * ============================================================================
 */

import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useUiStore, type Toast } from '../../store/uiStore';

/** 一条提示条多久之后自动消失（毫秒） */
const AUTO_DISMISS_MS = 4000;

/**
 * 单条提示条。
 *
 * 为什么单独拆一个组件？
 *   因为它需要自己的定时器——每条提示条独立计时，
 *   不会出现"新提示条来了，旧的定时器把新的也关掉"的问题。
 */
function ToastItem({ toast }: { toast: Toast }) {
  const dismissToast = useUiStore((state) => state.dismissToast);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      dismissToast(toast.id);
    }, AUTO_DISMISS_MS);
    // 组件卸载时清掉定时器，防止对已消失的提示条调用 setState
    return () => window.clearTimeout(timer);
  }, [toast.id, dismissToast]);

  const Icon =
    toast.kind === 'error' ? AlertCircle : toast.kind === 'success' ? CheckCircle2 : Info;

  return (
    <div className={`toast toast--${toast.kind}`} role="status">
      <Icon size={16} className="toast__icon" aria-hidden="true" />
      <span className="toast__message">{toast.message}</span>
      {/* 有些提示需要用户做一个选择（比如"是否创建这篇笔记？"），就挂一个行动按钮 */}
      {toast.action && (
        <button
          type="button"
          className="toast__action"
          onClick={() => {
            toast.action?.onClick();
            dismissToast(toast.id);
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        className="toast__close"
        title="关闭"
        onClick={() => dismissToast(toast.id)}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ToastHost() {
  const toasts = useUiStore((state) => state.toasts);

  if (toasts.length === 0) {
    return null;
  }

  return (
    <div className="toast-host">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} />
      ))}
    </div>
  );
}
