import { X } from 'lucide-react';
import type { Todo } from '../types';

export interface ToastNotice {
  message: string;
  variant: 'error' | 'info';
}

export interface ToastContainerProps {
  toastNotice: ToastNotice | null;
  onDismissToast: () => void;
  recentlyDeleted: Todo | null;
  onUndoDelete: () => void;
  onDismissUndo: () => void;
}

export function ToastContainer({
  toastNotice,
  onDismissToast,
  recentlyDeleted,
  onUndoDelete,
  onDismissUndo,
}: ToastContainerProps) {
  return (
    <>
      {toastNotice && (
        <aside
          className={`toast-notice ${toastNotice.variant === 'error' ? 'is-error' : ''}`}
          role={toastNotice.variant === 'error' ? 'alert' : 'status'}
          aria-live="polite"
        >
          <span>{toastNotice.message}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 20, height: 20 }}
            onClick={onDismissToast}
            aria-label="關閉通知"
          >
            <X size={12} />
          </button>
        </aside>
      )}

      {recentlyDeleted && (
        <aside className="toast-undo" role="status" aria-live="polite">
          <div className="toast-undo-content">
            <span>已刪除便利貼：「{recentlyDeleted.title}」</span>
            <button
              type="button"
              className="toast-undo-btn"
              onClick={onUndoDelete}
            >
              復原
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 20, height: 20 }}
            onClick={onDismissUndo}
            aria-label="關閉"
          >
            <X size={12} />
          </button>
        </aside>
      )}
    </>
  );
}
