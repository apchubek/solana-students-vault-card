import { AnimatePresence, motion } from "framer-motion";
import { EXPLORER } from "../config";

export interface ToastStatus {
  id: number;
  kind: "ok" | "error";
  text: string;
  sig?: string;
}

interface Props {
  status: ToastStatus | null;
  onClose: () => void;
}

export function ToastBanner({ status, onClose }: Props) {
  return (
    <div className="toast-host" aria-live="polite">
      <AnimatePresence>
        {status && (
          <motion.div
            key={status.id}
            initial={{ opacity: 0, y: 18, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className={`toast status ${status.kind}`}
          >
            <div className="toast-body">
              <span>{status.text}</span>
              {status.sig && (
                <a href={EXPLORER("tx", status.sig)} target="_blank" rel="noreferrer" className="toast-link">
                  Explorer ↗
                </a>
              )}
            </div>
            <button type="button" className="toast-close" onClick={onClose} aria-label="Закрыть уведомление">
              ×
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

