import { useState } from 'react';
import type { PendingConfirmAction } from '../types/lumen';

interface ConfirmActionModalProps {
  action: PendingConfirmAction | null;
  onCancel: () => void;
}

export function ConfirmActionModal({ action, onCancel }: ConfirmActionModalProps) {
  const [submitting, setSubmitting] = useState(false);

  if (!action) return null;

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      await action.onConfirm();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-action-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
    >
      <div className="lumen-panel flex w-full max-w-md flex-col gap-3">
        <h3
          id="confirm-action-title"
          className="font-display text-xs font-semibold tracking-[0.2em] text-lumen-cyan uppercase"
        >
          {action.title}
        </h3>
        <p className="text-[13px] leading-relaxed text-lumen-fg">{action.description}</p>
        <div className="mt-1 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="lumen-chip border-lumen-line text-lumen-dim hover:text-lumen-fg disabled:opacity-45"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => {
              void handleConfirm();
            }}
            className={`cursor-pointer px-4 py-2 font-display text-[11px] font-semibold leading-none tracking-[0.18em] uppercase transition-opacity hover:opacity-90 disabled:opacity-45 ${
              action.danger
                ? 'bg-lumen-err text-lumen-bg'
                : 'bg-lumen-cyan text-lumen-bg'
            }`}
          >
            {submitting ? 'Working...' : action.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
