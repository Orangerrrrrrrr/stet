import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ClipboardCopy,
  Loader2,
  MessageSquarePlus,
  RotateCcw,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { isElectronDesktop } from '../adapters/desktopBridge';
import {
  AuditDomain,
  AuditFeedback,
  CardResolution,
  CardResolutionAction,
  EvidenceItem,
  FeedbackLabel,
  LeftAuditCard,
  RedTeamFlawItem,
  RedTeamResult,
  TelemetryState,
} from '../adapters/types';
import { DEFECT_TAG_LABELS, getDomainProfile } from '../engine/domainProfiles';
import { ResolvedEntry, ResolvedFolderDock } from './ResolvedFolderDock';

interface RightAuditPaneProps {
  leftCards: LeftAuditCard[];
  rightCard: RedTeamResult | null;
  totalSentences: number;
  activeCardId: string | null;
  resolutions: Record<string, CardResolution>;
  feedbackMap: Record<string, AuditFeedback>;
  telemetry: TelemetryState;
  evalMode: boolean;
  auditDomain?: AuditDomain;
  retryingCardIds?: Record<string, boolean>;
  onSelectLeftCard: (
    card: LeftAuditCard,
    options?: { openSourceDrawer?: boolean; focusedEvidenceIdx?: number }
  ) => void;
  onSelectRedTeam: (card: RedTeamResult) => void;
  onResolveLeftCard: (card: LeftAuditCard, action: 'accepted' | 'stet') => void;
  onResolveRedTeam: (card: RedTeamResult) => void;
  onUndoResolution: (cardId: string) => void;
  onRetryLeftCard?: (card: LeftAuditCard) => void;
  onRetryRedTeam?: (card: RedTeamResult) => void;
  onCopyRedTeamChecklist: (card: RedTeamResult) => void;
  onSetFeedback: (cardId: string, label: FeedbackLabel, note?: string) => void;
}

interface FlightSlotState {
  phase: 'hidden' | 'collapsing';
  height: number;
}

const STATUS_META: Record<
  LeftAuditCard['status'],
  { label: string; pillClass: string; accentDot: string }
> = {
  VERIFIED: {
    label: '核实忠实',
    pillClass: 'chip-sage',
    accentDot: 'bg-sage',
  },
  DETAIL_DRIFT: {
    label: '事实细节失真',
    pillClass: 'chip-cinnabar',
    accentDot: 'bg-cinnabar',
  },
  ATTRIBUTION_ERROR: {
    label: '信源归因越界',
    pillClass: 'chip-navy',
    accentDot: 'bg-navy',
  },
  OVERCLAIM: {
    label: '推断超出原文',
    pillClass: 'chip-cinnabar',
    accentDot: 'bg-cinnabar',
  },
  UNSUPPORTED: {
    label: '原文无此依据',
    pillClass: 'chip-cinnabar',
    accentDot: 'bg-cinnabar',
  },
  DIRECT_QUOTE_TAMPERED: {
    label: '直接引语被改动',
    pillClass: 'chip-cinnabar',
    accentDot: 'bg-cinnabar',
  },
  AUDIT_ERROR: {
    label: '单句核查失败',
    pillClass: 'chip-amber',
    accentDot: 'bg-amberink',
  },
};

const FEEDBACK_OPTIONS: Array<{ id: FeedbackLabel; label: string }> = [
  { id: 'valid_catch', label: '有效抓虫' },
  { id: 'false_positive', label: '误报' },
  { id: 'nitpick', label: '吹毛求疵' },
];

/**
 * Tactile 3D-Flip Action Button: flips cleanly on click to show confirmation state
 * right before the card peels left and flies into the bottom-right folder.
 */
function FlipActionButton({
  flipped,
  disabled,
  frontClass,
  backClass,
  frontContent,
  backContent,
  onClick,
}: {
  flipped: boolean;
  disabled?: boolean;
  frontClass: string;
  backClass: string;
  frontContent: React.ReactNode;
  backContent: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <span className="flip-btn-stage">
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className={`flip-btn-inner ${flipped ? 'is-flipped' : ''}`}
      >
        <span
          className={`flip-btn-face inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium px-4 py-1.5 rounded-full transition-colors ${frontClass}`}
        >
          {frontContent}
        </span>
        <span
          className={`flip-btn-back inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium px-4 py-1.5 rounded-full ${backClass}`}
        >
          {backContent}
        </span>
      </button>
    </span>
  );
}

function EvalFeedbackBar({
  cardId,
  feedback,
  onSetFeedback,
}: {
  cardId: string;
  feedback?: AuditFeedback;
  onSetFeedback: (cardId: string, label: FeedbackLabel, note?: string) => void;
}) {
  const [noteOpen, setNoteOpen] = useState(Boolean(feedback?.note));
  const [draftNote, setDraftNote] = useState(feedback?.note ?? '');

  return (
    <div
      className="pt-2.5 mt-3 border-t border-hairline"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          {FEEDBACK_OPTIONS.map((opt) => {
            const active = feedback?.label === opt.id;
            const activeStyle =
              opt.id === 'valid_catch'
                ? 'chip-sage font-medium'
                : opt.id === 'false_positive'
                  ? 'chip-cinnabar font-medium'
                  : 'chip-navy font-medium';
            return (
              <button
                key={opt.id}
                onClick={() => onSetFeedback(cardId, opt.id, draftNote)}
                className={`text-[11px] px-2.5 py-0.5 rounded-full border transition-colors ${
                  active
                    ? activeStyle
                    : 'border-hairline text-muted hover:text-ink bg-white/60'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <button
          onClick={() => setNoteOpen(!noteOpen)}
          className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-ink transition-colors"
        >
          <MessageSquarePlus className="w-3 h-3" strokeWidth={1.6} />
          <span>{feedback?.note ? '已备注' : '备注'}</span>
        </button>
      </div>

      {noteOpen && (
        <input
          type="text"
          value={draftNote}
          onChange={(e) => {
            const v = e.target.value;
            setDraftNote(v);
            if (feedback?.label) {
              onSetFeedback(cardId, feedback.label, v);
            }
          }}
          placeholder="填写评测短评（导出评测 JSON 时自动携带）"
          className="mt-2 w-full text-[11.5px] px-3 py-1.5 rounded-xl bg-white/85 border border-hairline focus:border-ink/30 outline-none"
        />
      )}
    </div>
  );
}

function renderEvalTierPill(ev: EvidenceItem) {
  switch (ev.guardrail_tier) {
    case 'CODE_DIRECT':
      return (
        <span className="font-mono text-[10px] chip-cinnabar px-2 py-0.5 rounded-full font-medium">
          0-Token 直查
        </span>
      );
    case 'TIER1_EXACT':
      return (
        <span className="font-mono text-[10px] chip-sage px-2 py-0.5 rounded-full font-medium">
          Tier1 逐字
        </span>
      );
    case 'TIER2_NORMALIZED':
      return (
        <span className="font-mono text-[10px] chip-sage px-2 py-0.5 rounded-full font-medium">
          Tier2 归一化
        </span>
      );
    case 'RETRIED_FIXED':
      return (
        <span className="font-mono text-[10px] chip-amber px-2 py-0.5 rounded-full font-medium">
          重试纠偏
        </span>
      );
    case 'FAILED_HALLUCINATION':
      return (
        <span className="font-mono text-[10px] chip-cinnabar px-2 py-0.5 rounded-full font-semibold">
          校验拦截：摘录与原文不符
        </span>
      );
    default:
      return null;
  }
}

export function RightAuditPane({
  leftCards,
  rightCard,
  totalSentences,
  activeCardId,
  resolutions,
  feedbackMap,
  telemetry,
  evalMode,
  auditDomain = 'journalism',
  retryingCardIds = {},
  onSelectLeftCard,
  onSelectRedTeam,
  onResolveLeftCard,
  onResolveRedTeam,
  onUndoResolution,
  onRetryLeftCard,
  onRetryRedTeam,
  onCopyRedTeamChecklist,
  onSetFeedback,
}: RightAuditPaneProps) {
  const [verifiedExpanded, setVerifiedExpanded] = useState(false);
  const [evidenceExpandedMap, setEvidenceExpandedMap] = useState<
    Record<string, boolean>
  >({});
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderCatching, setFolderCatching] = useState(false);
  const [copiedRedTeam, setCopiedRedTeam] = useState(false);

  // Track which button is mid-3D-flip and which card slots are in-flight / smoothly collapsing
  const [flippedMap, setFlippedMap] = useState<
    Record<string, CardResolutionAction>
  >({});
  const [flightSlots, setFlightSlots] = useState<
    Record<string, FlightSlotState>
  >({});

  const folderRef = useRef<HTMLButtonElement>(null);
  const cardRefs = useRef<Record<string, HTMLElement | null>>({});
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const verifiedSectionRef = useRef<HTMLDivElement>(null);

  const verifiedCards = useMemo(
    () =>
      leftCards
        .filter((c) => c.status === 'VERIFIED')
        .sort((a, b) => a.sentence_index - b.sentence_index),
    [leftCards]
  );

  const numericReviewCount = useMemo(
    () => verifiedCards.filter((c) => c.numeric_review_needed).length,
    [verifiedCards]
  );

  const riskCards = useMemo(
    () =>
      leftCards
        .filter((c) => c.status !== 'VERIFIED')
        .sort((a, b) => a.sentence_index - b.sentence_index),
    [leftCards]
  );

  // Keep cards mounted while they are in-flight or collapsing so surrounding cards
  // do NOT jump early — they smoothly glide up ONLY after the card enters the folder!
  const visibleRiskCards = useMemo(
    () => riskCards.filter((c) => !resolutions[c.claim_id] || Boolean(flightSlots[c.claim_id])),
    [riskCards, resolutions, flightSlots]
  );

  const pendingRiskCount = useMemo(
    () =>
      riskCards.filter(
        (c) => !c.is_error && c.status !== 'AUDIT_ERROR' && !resolutions[c.claim_id]
      ).length,
    [riskCards, resolutions]
  );

  const errorCardCount = useMemo(
    () => riskCards.filter((c) => c.is_error || c.status === 'AUDIT_ERROR').length,
    [riskCards]
  );

  const showRedTeamCard = Boolean(
    rightCard && (!resolutions[rightCard.card_id] || Boolean(flightSlots[rightCard.card_id]))
  );
  const redTeamPending = Boolean(
    rightCard && !rightCard.is_error && !resolutions[rightCard.card_id]
  );

  const domainProfile = useMemo(() => getDomainProfile(auditDomain), [auditDomain]);

  const resolvedEntries = useMemo<ResolvedEntry[]>(() => {
    const list: ResolvedEntry[] = [];
    for (const c of riskCards) {
      const res = resolutions[c.claim_id];
      if (res) {
        list.push({
          cardId: c.claim_id,
          kind: 'left',
          title: STATUS_META[c.status].label,
          summary:
            res.action === 'accepted' && res.applied_text
              ? res.applied_text
              : c.error_reason || c.sentence_text,
          resolution: res,
          leftCard: c,
        });
      }
    }
    if (rightCard && resolutions[rightCard.card_id]) {
      list.push({
        cardId: rightCard.card_id,
        kind: 'right',
        title: domainProfile.ui.redTeamTitle,
        summary: rightCard.publish_redline,
        resolution: resolutions[rightCard.card_id],
        rightCard,
      });
    }
    return list.sort((a, b) =>
      b.resolution.resolved_at.localeCompare(a.resolution.resolved_at)
    );
  }, [riskCards, rightCard, resolutions, domainProfile]);

  useEffect(() => {
    if (resolvedEntries.length === 0) {
      setFolderOpen(false);
    }
  }, [resolvedEntries.length]);

  const toggleEvidence = (cardId: string) => {
    setEvidenceExpandedMap((prev) => ({ ...prev, [cardId]: !prev[cardId] }));
  };

  /**
   * 3-Stage Zero-Stutter Choreography:
   * 1) 0–220ms: 3D Flip tactile confirmation on the clicked button.
   * 2) 220–700ms: Clone card directly to GPU compositor via Web Animations API
   *    — pulls smoothly LEFT (-36px), then shrinks & arcs into the bottom-right square folder.
   *    Original layout slot stays locked so zero items jump prematurely.
   * 3) 700–980ms: Folder catches with spring bounce + badge pop; ONLY NOW does the vacated slot
   *    smoothly collapse height -> 0px so cards below glide upward cleanly!
   */
  const triggerResolveSequence = (
    cardId: string,
    action: CardResolutionAction,
    onCommit: () => void
  ) => {
    if (flippedMap[cardId] || flightSlots[cardId]) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      onCommit();
      return;
    }

    // Stage 1: Trigger 3D Button Flip immediately
    setFlippedMap((prev) => ({ ...prev, [cardId]: action }));

    window.setTimeout(() => {
      const cardEl = cardRefs.current[cardId];
      const folderEl = folderRef.current;

      if (!cardEl || !folderEl) {
        setFlippedMap((prev) => {
          const next = { ...prev };
          delete next[cardId];
          return next;
        });
        onCommit();
        return;
      }

      const startRect = cardEl.getBoundingClientRect();
      const endRect = folderEl.getBoundingClientRect();

      // Clone the real card DOM node so visual fidelity is 100% identical with ZERO frame-0 flash
      const clone = cardEl.cloneNode(true) as HTMLElement;
      clone.style.position = 'fixed';
      clone.style.left = `${startRect.left}px`;
      clone.style.top = `${startRect.top}px`;
      clone.style.width = `${startRect.width}px`;
      clone.style.height = `${startRect.height}px`;
      clone.style.margin = '0';
      clone.style.zIndex = '80';
      clone.style.pointerEvents = 'none';
      clone.style.transformOrigin = 'center center';
      clone.style.willChange = 'transform, opacity';
      clone.style.boxShadow =
        '0 22px 50px -12px rgba(29,29,31,0.22), inset 0 1px 1px rgba(255,255,255,0.95)';
      clone.classList.remove('animate-card-arrive');
      document.body.appendChild(clone);

      // Lock slot height & hide original card cleanly on same frame
      setFlightSlots((prev) => ({
        ...prev,
        [cardId]: { phase: 'hidden', height: startRect.height },
      }));

      const dx =
        endRect.left +
        endRect.width / 2 -
        (startRect.left + startRect.width / 2);
      const dy =
        endRect.top +
        endRect.height / 2 -
        (startRect.top + startRect.height / 2);

      // Stage 2: Native GPU Web Animation — Peel Left, then Shrink & Arc into Folder
      const anim = clone.animate(
        [
          {
            transform: 'translate3d(0px, 0px, 0px) scale(1) rotate(0deg)',
            opacity: 1,
            offset: 0,
          },
          {
            transform: 'translate3d(-38px, -4px, 0px) scale(0.96) rotate(-1.5deg)',
            opacity: 0.98,
            offset: 0.3,
          },
          {
            transform: `translate3d(${dx * 0.48 - 22}px, ${dy * 0.42 - 14}px, 0px) scale(0.56) rotate(-5deg)`,
            opacity: 0.84,
            offset: 0.68,
          },
          {
            transform: `translate3d(${dx}px, ${dy}px, 0px) scale(0.11) rotate(-9deg)`,
            opacity: 0.14,
            offset: 1,
          },
        ],
        {
          duration: 480,
          easing: 'cubic-bezier(0.28, 0.82, 0.34, 1)',
          fill: 'forwards',
        }
      );

      anim.onfinish = () => {
        clone.remove();

        // Stage 3: Folder catches & commits resolution, THEN slot smoothly collapses upward!
        setFolderCatching(true);
        window.setTimeout(() => setFolderCatching(false), 430);
        onCommit();

        // Trigger smooth height collapse on the next frame
        requestAnimationFrame(() => {
          setFlightSlots((prev) => ({
            ...prev,
            [cardId]: { phase: 'collapsing', height: startRect.height },
          }));
        });

        window.setTimeout(() => {
          setFlightSlots((prev) => {
            const next = { ...prev };
            delete next[cardId];
            return next;
          });
          setFlippedMap((prev) => {
            const next = { ...prev };
            delete next[cardId];
            return next;
          });
        }, 290);
      };
    }, 220);
  };

  const hasAnyResult = leftCards.length > 0 || rightCard !== null;
  const allCleared =
    hasAnyResult &&
    telemetry.status === 'done' &&
    pendingRiskCount === 0 &&
    errorCardCount === 0 &&
    !redTeamPending &&
    !rightCard?.is_error &&
    Object.keys(flightSlots).length === 0;

  return (
    <section className="relative flex flex-col h-full min-h-0 px-3 pb-3 pt-2 sm:px-4 sm:pb-4 lg:pl-2">
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {/* Compact Summary Header Strip */}
        {hasAnyResult && (
          <div className="shrink-0 mb-3">
            <div className="liquid-glass-pill rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12.5px] text-ink-secondary flex-wrap">
                <CheckCircle2
                  className="w-4 h-4 text-sage shrink-0"
                  strokeWidth={1.8}
                />
                <span>
                  已核验 <strong className="font-semibold text-ink">{totalSentences || leftCards.length}</strong> 句
                </span>
                <span className="opacity-30">·</span>
                <span>
                  待处理{' '}
                  <strong
                    className={`font-semibold ${
                      pendingRiskCount > 0 ? 'text-cinnabar' : 'text-sage'
                    }`}
                  >
                    {pendingRiskCount}
                  </strong>{' '}
                  处事实风险
                </span>
                {rightCard && (
                  <>
                    <span className="opacity-30">·</span>
                    <span>
                      {rightCard.is_error ? (
                        <strong className="font-semibold text-amberink">
                          红队异常
                        </strong>
                      ) : (
                        <>
                          <strong
                            className={`font-semibold ${
                              redTeamPending ? 'text-navy' : 'text-muted'
                            }`}
                          >
                            {redTeamPending ? 1 : 0}
                          </strong>{' '}
                          处红队提醒
                        </>
                      )}
                    </span>
                  </>
                )}
                {errorCardCount > 0 && (
                  <>
                    <span className="opacity-30">·</span>
                    <span className="text-amberink font-medium">
                      {errorCardCount} 句失败待重试
                    </span>
                  </>
                )}
              </div>

              {verifiedCards.length > 0 && (
                <button
                  onClick={() => {
                    setVerifiedExpanded(true);
                    window.requestAnimationFrame(() => {
                      verifiedSectionRef.current?.scrollIntoView({
                        behavior: 'smooth',
                        block: 'nearest',
                      });
                    });
                  }}
                  className={`inline-flex items-center gap-1 text-[11.5px] hover:underline shrink-0 ${
                    numericReviewCount > 0 ? 'text-amberink font-medium' : 'text-sage'
                  }`}
                >
                  <span>
                    通过项 ({verifiedCards.length}
                    {numericReviewCount > 0 ? ` · ${numericReviewCount}待复核` : ''})
                  </span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Review Cards Stream (extra bottom padding leaves room for floating square folder) */}
        <div
          ref={scrollContainerRef}
          className={`flex-1 overflow-y-auto editorial-scroll pr-1 ${
            isElectronDesktop() ? 'pb-20' : 'pb-32'
          }`}
        >
          {telemetry.error_message && (
            <div className="mb-3.5 rounded-[20px] p-4 chip-cinnabar flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-cinnabar" strokeWidth={1.8} />
              <div className="text-[12.5px] leading-relaxed">
                <div className="font-semibold mb-0.5">审校遇到错误</div>
                <div className="opacity-90">{telemetry.error_message}</div>
              </div>
            </div>
          )}

          {!hasAnyResult && telemetry.status === 'idle' && (
            <div className="liquid-glass-card rounded-[24px] px-7 py-12 text-center space-y-3 mt-4">
              <div className="w-11 h-11 rounded-2xl bg-navy-soft text-navy flex items-center justify-center mx-auto">
                <Sparkles className="w-5 h-5" strokeWidth={1.6} />
              </div>
              <h2 className="font-serif text-[18px] font-semibold text-ink">
                静待审校
              </h2>
              <p className="text-[13px] text-muted leading-relaxed max-w-[300px] mx-auto">
                点击左侧稿纸右上角 <strong className="text-ink font-medium">开始审校</strong>，仅针对真正存在事实、引语或逻辑风险的句子给出修改建议。
              </p>
            </div>
          )}

          {!hasAnyResult && telemetry.status === 'running' && (
            <div className="liquid-glass-card rounded-[22px] p-5 flex items-center gap-3 text-[13px] text-ink-secondary">
              <span className="w-2.5 h-2.5 rounded-full bg-navy animate-pulse-subtle shrink-0" />
              <span>正在逐句核对原始资料与逻辑结构…</span>
            </div>
          )}

          {allCleared && (
            <div className="liquid-glass-card rounded-[24px] px-7 py-10 text-center space-y-2.5 animate-card-arrive">
              <div className="w-11 h-11 rounded-full bg-sage-soft text-sage flex items-center justify-center mx-auto">
                <Check className="w-5 h-5" strokeWidth={2.2} />
              </div>
              <h3 className="font-serif text-[18px] font-semibold text-ink">
                全部风险项已处理完毕
              </h3>
              <p className="text-[13px] text-muted leading-relaxed max-w-[300px] mx-auto">
                悬停顶部灵动岛即可复制或导出修订稿；点击右下角收纳方夹可逐层查看并撤销任意修改。
              </p>
            </div>
          )}

          {/* ========== Fact & Direct Quote Risk Cards ========== */}
          {visibleRiskCards.map((card) => {
            const meta = STATUS_META[card.status];
            const isActive = activeCardId === card.claim_id;
            const slot = flightSlots[card.claim_id];
            const flippedAction = flippedMap[card.claim_id];
            const evExpanded = Boolean(evidenceExpandedMap[card.claim_id]);
            const isZeroTokenQuote = card.origin === 'ZERO_TOKEN_QUOTE';
            const hasGuardrailFail =
              card.quote_guardrail_status === 'FAILED_HALLUCINATION';

            const wrapperStyle: React.CSSProperties = slot
              ? {
                  height: slot.phase === 'collapsing' ? 0 : slot.height,
                  marginBottom: slot.phase === 'collapsing' ? 0 : 14,
                  overflow: 'hidden',
                  transition:
                    'height 280ms cubic-bezier(0.22, 1, 0.36, 1), margin-bottom 280ms cubic-bezier(0.22, 1, 0.36, 1)',
                }
              : { marginBottom: 14 };

            return (
              <div key={card.claim_id} style={wrapperStyle}>
                <article
                  ref={(el) => {
                    cardRefs.current[card.claim_id] = el;
                  }}
                  style={slot ? { visibility: 'hidden' } : undefined}
                  onClick={() =>
                    onSelectLeftCard(card, { openSourceDrawer: false })
                  }
                  className={`liquid-glass-card rounded-[22px] p-5 cursor-pointer animate-card-arrive ${
                    isActive ? 'ring-2 ring-navy/25 bg-white/80' : ''
                  }`}
                >
                  {/* Top Row */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span
                        className={`inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2.5 py-1 rounded-full ${meta.pillClass}`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${meta.accentDot}`}
                        />
                        {meta.label}
                      </span>

                      {hasGuardrailFail && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium chip-cinnabar px-2 py-0.5 rounded-full">
                          <ShieldAlert className="w-3 h-3 text-cinnabar" />
                          摘录未通过原文比对
                        </span>
                      )}

                      {evalMode && (
                        <span className="font-mono text-[10.5px] text-muted bg-white/70 px-2 py-0.5 rounded-full">
                          {card.sentence_id} · {card.claim_id}
                          {isZeroTokenQuote ? ' · 0-TK' : ''}
                        </span>
                      )}
                    </div>

                    {evalMode && (
                      <div className="flex items-center gap-1.5 font-mono text-[10.5px] text-muted tabular-nums">
                        {card.retried_once && (
                          <span className="text-amberink inline-flex items-center gap-0.5">
                            <RotateCcw className="w-2.5 h-2.5" />
                            重试1次
                          </span>
                        )}
                        {card.auto_repaired && (
                          <span className="text-amberink">引号已补全</span>
                        )}
                        <span>{card.latency_ms}ms</span>
                      </div>
                    )}
                  </div>

                  {/* One-sentence Diagnosis */}
                  {card.error_reason && (
                    <p className="mt-3 text-[14px] leading-[1.7] text-ink font-medium">
                      {card.error_reason}
                    </p>
                  )}

                  {/* 0-Token Character Diff */}
                  {isZeroTokenQuote &&
                    card.diff_segments &&
                    card.diff_segments.length > 0 && (
                      <div className="mt-3 rounded-2xl bg-white/55 border border-white/80 px-3.5 py-2.5 space-y-1">
                        <div className="text-[11px] text-muted flex items-center justify-between">
                          <span>原话逐字对照</span>
                          {evalMode && (
                            <span className="font-mono">
                              相似度 {Math.round((card.similarity ?? 0) * 100)}%
                            </span>
                          )}
                        </div>
                        <div className="text-[13.5px] leading-[1.8] font-serif">
                          {card.diff_segments.map((seg, idx) => {
                            if (seg.type === 'delete') {
                              return (
                                <span
                                  key={idx}
                                  className="chip-sage px-1.5 py-[1px] rounded-md font-medium"
                                >
                                  {seg.text}
                                </span>
                              );
                            }
                            if (seg.type === 'insert') {
                              return (
                                <span
                                  key={idx}
                                  className="chip-cinnabar line-through decoration-cinnabar/70 px-1.5 py-[1px] rounded-md"
                                >
                                  {seg.text}
                                </span>
                              );
                            }
                            return (
                              <span key={idx} className="text-ink-secondary">
                                {seg.text}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    )}

                  {/* Suggested Fix */}
                  {card.suggested_fix && (
                    <div className="mt-3 rounded-2xl bg-sage-soft/65 border border-sage-border/55 px-3.5 py-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-sage">
                          {isZeroTokenQuote ? '还原为原始引语' : '建议修改'}
                        </span>
                        {card.auto_repaired && evalMode && (
                          <span className="font-mono text-[10px] text-amberink">
                            {card.repaired_notes?.join(' · ')}
                          </span>
                        )}
                      </div>
                      <p className="text-[13.5px] leading-[1.75] text-ink font-serif">
                        {card.suggested_fix}
                      </p>
                    </div>
                  )}

                  {/* Folded Evidence */}
                  {card.evidence_list.length > 0 && (
                    <div className="mt-3" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => toggleEvidence(card.claim_id)}
                        className="inline-flex items-center gap-1.5 text-[12px] text-muted hover:text-navy transition-colors"
                      >
                        <BookOpen className="w-3.5 h-3.5" strokeWidth={1.6} />
                        <span>查看 {card.evidence_list.length} 条原文依据</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform duration-200 ${
                            evExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>

                      {evExpanded && (
                        <div className="mt-2 space-y-2 animate-card-arrive">
                          {card.evidence_list.map((ev, idx) => (
                            <button
                              key={`${ev.source_id}-${idx}`}
                              onClick={() =>
                                onSelectLeftCard(card, {
                                  openSourceDrawer: true,
                                  focusedEvidenceIdx: idx,
                                })
                              }
                              className="w-full text-left p-3 rounded-2xl bg-white/75 hover:bg-white border border-white/90 hover:border-navy-border transition-all"
                            >
                              <div className="flex items-center justify-between gap-2 mb-1">
                                <span className="text-[11.5px] font-medium text-navy inline-flex items-center gap-1">
                                  <span>前往信源定位</span>
                                  <span className="font-mono text-[10.5px] opacity-75">
                                    ({ev.source_id})
                                  </span>
                                </span>
                                {evalMode && renderEvalTierPill(ev)}
                              </div>
                              <p className="text-[12.5px] leading-[1.65] text-ink-secondary">
                                “{ev.verbatim_quote}”
                              </p>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Action Buttons (Error retry vs. 3D Flip Resolution) */}
                  {card.is_error || card.status === 'AUDIT_ERROR' ? (
                    <div
                      className="mt-4 flex items-center gap-2.5 flex-wrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        disabled={Boolean(retryingCardIds[card.claim_id])}
                        onClick={() => onRetryLeftCard?.(card)}
                        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium px-4 py-1.5 rounded-full bg-navy text-white hover:bg-navy/90 shadow-sm transition-colors disabled:opacity-60"
                      >
                        {retryingCardIds[card.claim_id] ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.9} />
                        )}
                        <span>
                          {retryingCardIds[card.claim_id] ? '重试中…' : '重试本句'}
                        </span>
                      </button>
                      <span className="text-[11.5px] text-muted truncate max-w-[260px]">
                        原句：{card.sentence_text}
                      </span>
                    </div>
                  ) : (
                    <div
                      className="mt-4 flex items-center gap-2.5 flex-wrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {card.suggested_fix && (
                        <FlipActionButton
                          flipped={flippedAction === 'accepted'}
                          disabled={Boolean(flippedAction)}
                          frontClass="bg-ink text-white hover:bg-ink/88 shadow-sm"
                          backClass="bg-sage text-white shadow-sm"
                          frontContent={
                            <>
                              <Check className="w-3.5 h-3.5" strokeWidth={2.2} />
                              <span>
                                {isZeroTokenQuote ? '还原原话' : '采纳修改'}
                              </span>
                            </>
                          }
                          backContent={
                            <>
                              <Check className="w-3.5 h-3.5" strokeWidth={2.4} />
                              <span>
                                {isZeroTokenQuote ? '已还原' : '已采纳'}
                              </span>
                            </>
                          }
                          onClick={() =>
                            triggerResolveSequence(card.claim_id, 'accepted', () =>
                              onResolveLeftCard(card, 'accepted')
                            )
                          }
                        />
                      )}

                      <FlipActionButton
                        flipped={flippedAction === 'stet'}
                        disabled={Boolean(flippedAction)}
                        frontClass="bg-white/75 hover:bg-white text-ink-secondary hover:text-ink border border-white/90 shadow-xs"
                        backClass="bg-ink/85 text-white shadow-sm"
                        frontContent={<span>保留原句 (Stet)</span>}
                        backContent={
                          <>
                            <Check className="w-3.5 h-3.5" strokeWidth={2.4} />
                            <span>Stet 已保留</span>
                          </>
                        }
                        onClick={() =>
                          triggerResolveSequence(card.claim_id, 'stet', () =>
                            onResolveLeftCard(card, 'stet')
                          )
                        }
                      />
                    </div>
                  )}

                  {evalMode && (
                    <EvalFeedbackBar
                      cardId={card.claim_id}
                      feedback={feedbackMap[card.claim_id]}
                      onSetFeedback={onSetFeedback}
                    />
                  )}
                </article>
              </div>
            );
          })}

          {/* ========== Right-Rail Red Team Card ========== */}
          {rightCard &&
            showRedTeamCard &&
            (() => {
              const slot = flightSlots[rightCard.card_id];
              const flippedAction = flippedMap[rightCard.card_id];
              const wrapperStyle: React.CSSProperties = slot
                ? {
                    height: slot.phase === 'collapsing' ? 0 : slot.height,
                    marginBottom: slot.phase === 'collapsing' ? 0 : 14,
                    overflow: 'hidden',
                    transition:
                      'height 280ms cubic-bezier(0.22, 1, 0.36, 1), margin-bottom 280ms cubic-bezier(0.22, 1, 0.36, 1)',
                  }
                : { marginBottom: 14 };

              return (
                <div style={wrapperStyle}>
                  <article
                    ref={(el) => {
                      cardRefs.current[rightCard.card_id] = el;
                    }}
                    style={slot ? { visibility: 'hidden' } : undefined}
                    onClick={() => onSelectRedTeam(rightCard)}
                    className={`liquid-glass-card rounded-[22px] p-5 cursor-pointer animate-card-arrive ${
                      activeCardId === rightCard.card_id
                        ? 'ring-2 ring-navy/25 bg-white/80'
                        : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11.5px] font-semibold px-2.5 py-1 rounded-full ${
                            rightCard.is_error ? 'chip-amber' : 'chip-navy'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              rightCard.is_error ? 'bg-amberink' : 'bg-navy'
                            }`}
                          />
                          {rightCard.is_error
                            ? '红队审校失败'
                            : domainProfile.ui.redTeamTitle}
                        </span>
                        {!rightCard.is_error &&
                          rightCard.defect_tags.slice(0, 3).map((tag) => (
                            <span
                              key={tag}
                              className="text-[11px] text-ink-secondary bg-white/65 px-2 py-0.5 rounded-full border border-white/80"
                            >
                              {DEFECT_TAG_LABELS[tag] ?? tag}
                            </span>
                          ))}
                      </div>

                      {evalMode && (
                        <span className="font-mono text-[10.5px] text-muted tabular-nums">
                          {rightCard.is_error
                            ? `${rightCard.latency_ms}ms`
                            : `${rightCard.format_overflow ? '超字数' : '控字达标'} · ${rightCard.latency_ms}ms`}
                        </span>
                      )}
                    </div>

                    {rightCard.is_error ? (
                      <div className="mt-3 space-y-3" onClick={(e) => e.stopPropagation()}>
                        <p className="text-[13px] leading-[1.7] text-ink-secondary">
                          {rightCard.error_message || '红队审校请求失败，左轨事实核查结果不受影响。'}
                        </p>
                        <button
                          type="button"
                          disabled={Boolean(retryingCardIds[rightCard.card_id])}
                          onClick={() => onRetryRedTeam?.(rightCard)}
                          className="inline-flex items-center gap-1.5 text-[12.5px] font-medium px-4 py-1.5 rounded-full bg-navy text-white hover:bg-navy/90 shadow-sm transition-colors disabled:opacity-60"
                        >
                          {retryingCardIds[rightCard.card_id] ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.9} />
                          )}
                          <span>
                            {retryingCardIds[rightCard.card_id] ? '重试中…' : '重试红队'}
                          </span>
                        </button>
                      </div>
                    ) : (
                      <>

                    <p className="mt-3 text-[13.5px] leading-[1.7] text-ink font-medium">
                      {rightCard.neutralized_proposition}
                    </p>

                    <ul className="mt-3 space-y-2">
                      {(rightCard.flaw_items && rightCard.flaw_items.length > 0
                        ? rightCard.flaw_items
                        : rightCard.fatal_flaws.map(
                            (text): RedTeamFlawItem => ({
                              text,
                              severity: 'CRITICAL',
                            })
                          )
                      ).map((item, i) => {
                        const isAdvisory = item.severity === 'ADVISORY';
                        return (
                          <li
                            key={i}
                            className={`flex items-start justify-between gap-2 text-[13px] leading-[1.65] ${
                              isAdvisory ? 'text-muted' : 'text-ink-secondary'
                            }`}
                          >
                            <span className="flex items-start gap-2 min-w-0">
                              <span
                                className={`w-1.5 h-1.5 rounded-full mt-2 shrink-0 ${
                                  isAdvisory ? 'bg-ink/30' : 'bg-cinnabar/80'
                                }`}
                              />
                              <span className="min-w-0">
                                <span
                                  className={`inline-block align-middle mr-1.5 text-[10px] font-medium px-1.5 py-[1px] rounded-full ${
                                    isAdvisory ? 'chip-neutral text-muted' : 'chip-cinnabar'
                                  }`}
                                >
                                  {isAdvisory ? '可选建议' : '硬伤红线'}
                                </span>
                                <span className="align-middle">{item.text}</span>
                              </span>
                            </span>
                            {evalMode && (
                              <span className="font-mono text-[10px] text-muted tabular-nums shrink-0 pt-0.5">
                                {rightCard.actual_lengths.fatal_flaws_each[i]}/35
                              </span>
                            )}
                          </li>
                        );
                      })}
                    </ul>

                    {rightCard.missing_source_roles.length > 0 && (
                      <div className="mt-3 flex items-center gap-1.5 flex-wrap">
                        <span className="text-[11.5px] text-muted mr-0.5">
                          建议补访：
                        </span>
                        {rightCard.missing_source_roles.map((role, i) => (
                          <span
                            key={i}
                            className="chip-navy text-[11.5px] font-medium px-2.5 py-0.5 rounded-full"
                          >
                            {role}
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="mt-3 rounded-2xl bg-navy-soft/60 px-3.5 py-2.5 text-[13px] leading-[1.65] text-ink">
                      <span className="font-semibold text-navy mr-1.5">
                        {domainProfile.ui.redlineLabel}：
                      </span>
                      <span>{rightCard.publish_redline}</span>
                    </div>

                    <div
                      className="mt-4 flex items-center gap-2.5 flex-wrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <FlipActionButton
                        flipped={flippedAction === 'acknowledged'}
                        disabled={Boolean(flippedAction)}
                        frontClass="bg-navy text-white hover:bg-navy/90 shadow-sm"
                        backClass="bg-sage text-white shadow-sm"
                        frontContent={
                          <>
                            <Check className="w-3.5 h-3.5" strokeWidth={2.2} />
                            <span>标为已阅</span>
                          </>
                        }
                        backContent={
                          <>
                            <Check className="w-3.5 h-3.5" strokeWidth={2.4} />
                            <span>已收纳</span>
                          </>
                        }
                        onClick={() =>
                          triggerResolveSequence(
                            rightCard.card_id,
                            'acknowledged',
                            () => onResolveRedTeam(rightCard)
                          )
                        }
                      />

                      <button
                        onClick={() => {
                          onCopyRedTeamChecklist(rightCard);
                          setCopiedRedTeam(true);
                          window.setTimeout(() => setCopiedRedTeam(false), 1800);
                        }}
                        className="inline-flex items-center gap-1.5 text-[12.5px] font-medium px-3.5 py-1.5 rounded-full bg-white/75 hover:bg-white text-ink-secondary hover:text-ink border border-white/90 transition-all active:scale-[0.98]"
                      >
                        {copiedRedTeam ? (
                          <Check
                            className="w-3.5 h-3.5 text-sage"
                            strokeWidth={2}
                          />
                        ) : (
                          <ClipboardCopy
                            className="w-3.5 h-3.5"
                            strokeWidth={1.7}
                          />
                        )}
                        <span>
                          {copiedRedTeam ? '已复制补证清单' : '复制追问/补证清单'}
                        </span>
                      </button>
                    </div>

                    {evalMode && (
                      <EvalFeedbackBar
                        cardId={rightCard.card_id}
                        feedback={feedbackMap[rightCard.card_id]}
                        onSetFeedback={onSetFeedback}
                      />
                    )}
                      </>
                    )}
                  </article>
                </div>
              );
            })()}

          {telemetry.status === 'running' && hasAnyResult && (
            <div className="liquid-glass-pill rounded-full px-4 py-2 mb-3.5 inline-flex items-center gap-2 text-[12px] text-muted">
              <span className="w-2 h-2 rounded-full bg-navy animate-pulse-subtle" />
              <span>正在继续核查其余段落…</span>
            </div>
          )}

          {/* ========== Verified Items Folded Accordion (Anchored at Bottom) ========== */}
          {verifiedCards.length > 0 && (
            <div ref={verifiedSectionRef} className="mt-2 pt-2 border-t border-hairline">
              <button
                type="button"
                onClick={() => setVerifiedExpanded((v) => !v)}
                className="w-full liquid-glass-pill rounded-2xl px-4 py-2.5 flex items-center justify-between gap-2 text-[12.5px] hover:bg-white/75 transition-colors"
              >
                <span className="inline-flex items-center gap-2 min-w-0">
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      numericReviewCount > 0 ? 'text-amberink' : 'text-sage'
                    }`}
                    strokeWidth={1.8}
                  />
                  <span className="font-medium text-ink-secondary">
                    通过项 ({verifiedCards.length})
                  </span>
                  {numericReviewCount > 0 && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium chip-amber px-2 py-0.5 rounded-full shrink-0">
                      <AlertTriangle className="w-3 h-3 text-amberink" strokeWidth={1.9} />
                      {numericReviewCount} 处数字待复核
                    </span>
                  )}
                </span>
                <span className="inline-flex items-center gap-1 text-[11.5px] text-muted shrink-0">
                  <span>{verifiedExpanded ? '收起' : '展开查看'}</span>
                  {verifiedExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </span>
              </button>

              {verifiedExpanded && (
                <div className="mt-2 liquid-glass-card rounded-2xl p-3 space-y-2 max-h-[42vh] overflow-y-auto editorial-scroll animate-card-arrive">
                  {verifiedCards.map((vc) => {
                    const needsNumReview = Boolean(vc.numeric_review_needed);
                    return (
                      <div
                        key={vc.claim_id}
                        onClick={() =>
                          onSelectLeftCard(vc, { openSourceDrawer: false })
                        }
                        className={`p-2.5 rounded-xl cursor-pointer transition-colors ${
                          needsNumReview
                            ? 'bg-amberink-soft/75 border border-amberink/25 hover:bg-amberink-soft'
                            : 'bg-sage-soft/50 hover:bg-sage-soft'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                          <span className="inline-flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                                needsNumReview ? 'text-amberink' : 'text-sage'
                              }`}
                            >
                              {needsNumReview ? (
                                <AlertTriangle className="w-3 h-3" strokeWidth={2} />
                              ) : (
                                <Check className="w-3 h-3" strokeWidth={2} />
                              )}
                              {needsNumReview ? '通过 · 建议复核数字' : '核实无误'}
                            </span>
                          </span>
                          <div className="flex items-center gap-2">
                            {vc.evidence_list.length > 0 && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectLeftCard(vc, {
                                    openSourceDrawer: true,
                                    focusedEvidenceIdx: 0,
                                  });
                                }}
                                className="text-[11px] text-navy hover:underline"
                              >
                                核对原文
                              </button>
                            )}
                            {evalMode && (
                              <span className="font-mono text-[10px] text-muted">
                                {vc.sentence_id} · {vc.latency_ms}ms
                              </span>
                            )}
                          </div>
                        </div>
                        <p className="text-[12.5px] text-ink-secondary line-clamp-2 leading-relaxed">
                          {vc.sentence_text}
                        </p>
                        {needsNumReview &&
                          vc.numeric_review_notes &&
                          vc.numeric_review_notes.length > 0 && (
                            <p className="mt-1.5 text-[11.5px] text-amberink leading-relaxed">
                              {vc.numeric_review_notes.join(' ')}
                            </p>
                          )}
                        {evalMode && (
                          <EvalFeedbackBar
                            cardId={vc.claim_id}
                            feedback={feedbackMap[vc.claim_id]}
                            onSetFeedback={onSetFeedback}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Compact Rounded-Square Floating Folder + Staggered Color Category Bubbles */}
      <ResolvedFolderDock
        folderRef={folderRef}
        entries={resolvedEntries}
        open={folderOpen}
        catching={folderCatching}
        onSetOpen={setFolderOpen}
        onUndo={(entry) => onUndoResolution(entry.cardId)}
        onInspect={(entry) => {
          if (entry.leftCard) {
            onSelectLeftCard(entry.leftCard, { openSourceDrawer: false });
          } else if (entry.rightCard) {
            onSelectRedTeam(entry.rightCard);
          }
        }}
      />
    </section>
  );
}
