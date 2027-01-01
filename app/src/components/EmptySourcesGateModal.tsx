import { useEffect } from 'react';
import { BookOpen, FileUp, Sparkles, X } from 'lucide-react';
import { useAnimatedPresence } from '../utils/useAnimatedPresence';

interface EmptySourcesGateModalProps {
  open: boolean;
  onImportSources: () => void;
  onLoadDemo: () => void;
  onClose: () => void;
}

export function EmptySourcesGateModal({
  open,
  onImportSources,
  onLoadDemo,
  onClose,
}: EmptySourcesGateModalProps) {
  const { rendered, exiting } = useAnimatedPresence(open, 210);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!rendered) return null;

  return (
    <div className="titlebar-no-drag fixed inset-0 z-[75] flex items-center justify-center p-4">
      <div
        className={`titlebar-no-drag fixed inset-0 backdrop-blur-[5px] ${
          exiting
            ? 'animate-scrim-out pointer-events-none'
            : 'animate-scrim-in pointer-events-auto'
        }`}
        style={{ backgroundColor: 'var(--scrim-bg)' }}
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="empty-sources-gate-title"
        className={`titlebar-no-drag relative z-10 w-full max-w-[430px] liquid-glass-drawer rounded-[26px] overflow-hidden ${
          exiting
            ? 'animate-modal-out pointer-events-none'
            : 'animate-modal-in pointer-events-auto'
        }`}
      >
        <div className="px-6 pt-5 pb-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl chip-navy flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5 text-navy" strokeWidth={1.8} />
            </div>
            <div>
              <h2
                id="empty-sources-gate-title"
                className="text-[15px] font-semibold text-ink tracking-tight"
              >
                请先添加参考资料
              </h2>
              <p className="text-[11.5px] text-muted mt-0.5">
                已前置拦截，本次未发起模型请求（0 Token）
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-white/60 transition-colors shrink-0"
            aria-label="关闭提示"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        <div className="px-6 pb-6 space-y-5">
          <p className="text-[13.5px] leading-[1.75] text-ink-secondary rounded-2xl bg-ink/[0.04] border border-hairline px-4 py-3.5">
            Stet 为闭卷事实核查工具，需要至少 1 份参考资料才能进行原文溯源核查。
          </p>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
            <button
              type="button"
              onClick={onImportSources}
              className="flex-1 inline-flex items-center justify-center gap-1.5 text-[13px] font-medium px-4 py-2.5 rounded-full bg-ink text-white hover:bg-ink/88 shadow-sm transition-all active:scale-[0.98]"
            >
              <FileUp className="w-4 h-4" strokeWidth={1.8} />
              <span>导入参考资料</span>
            </button>

            <button
              type="button"
              onClick={onLoadDemo}
              className="flex-1 inline-flex items-center justify-center gap-1.5 text-[13px] font-medium px-4 py-2.5 rounded-full chip-navy hover:opacity-90 transition-all active:scale-[0.98]"
            >
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.8} />
              <span>载入示例资料体验</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
