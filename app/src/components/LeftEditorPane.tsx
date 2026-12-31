import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileUp,
  Folder,
  Loader2,
  Lock,
  PenLine,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import {
  AuditDomain,
  CardResolution,
  DraftDocument,
  LeftAuditCard,
  RedTeamResult,
  Sentence,
  TelemetryState,
} from '../adapters/types';
import { AUDIT_DOMAIN_ORDER, DOMAIN_PROFILES } from '../engine/domainProfiles';
import {
  ACCEPTED_FILE_EXTENSIONS,
  importDocumentFile,
  ImportedDocument,
} from '../utils/fileImporter';
import { dampedScrollToElement } from '../utils/smoothScroll';

export interface ActiveHighlight {
  cardId: string;
  sentenceIds: string[];
  tone: 'error' | 'navy' | 'sage';
  nonce: number;
}

interface LeftEditorPaneProps {
  projectName: string;
  onOpenProjects: () => void;
  drafts: DraftDocument[];
  activeDraftId: string;
  onSelectDraft: (draftId: string) => void;
  onDeleteDraft: (draftId: string) => void;
  docTitle: string;
  onDocTitleChange: (value: string) => void;
  focusDraftNonce: number;
  draft: string;
  auditedDraftSnapshot: string;
  onDraftChange: (value: string) => void;
  onImportDraft: (doc: ImportedDocument) => void;
  onNotify: (msg: string) => void;
  draftViewMode: 'edit' | 'review';
  onDraftViewModeChange: (mode: 'edit' | 'review') => void;
  draftDirtySinceAudit: boolean;
  editorialNote: string;
  onEditorialNoteChange: (value: string) => void;
  auditDomain?: AuditDomain;
  onAuditDomainChange?: (domain: AuditDomain) => void;
  sourceCount?: number;
  totalSourceChars?: number;
  largeSourceThreshold?: number;
  evalMode: boolean;
  sentences: Sentence[];
  leftCards: LeftAuditCard[];
  rightCard: RedTeamResult | null;
  resolutions: Record<string, CardResolution>;
  recentlyAcceptedSentenceId: string | null;
  highlight: ActiveHighlight | null;
  onSentenceClick: (sentenceId: string) => void;
  telemetry: TelemetryState;
  onRunAudit: () => void;
  onStopAudit: () => void;
}

interface ParagraphChunk {
  kind: 'text' | 'sentence';
  text?: string;
  sentence?: Sentence;
}

function buildNaturalParagraphs(
  baseText: string,
  sentences: Sentence[]
): ParagraphChunk[][] {
  if (sentences.length === 0) return [];

  const paragraphs: ParagraphChunk[][] = [[]];
  let cursor = 0;

  const pushRawGap = (gap: string) => {
    if (!gap) return;
    const parts = gap.split('\n');
    parts.forEach((part, idx) => {
      if (idx > 0) paragraphs.push([]);
      if (part) {
        paragraphs[paragraphs.length - 1].push({ kind: 'text', text: part });
      }
    });
  };

  for (const s of sentences) {
    if (s.char_start > cursor) {
      pushRawGap(baseText.slice(cursor, s.char_start));
    }
    paragraphs[paragraphs.length - 1].push({ kind: 'sentence', sentence: s });
    cursor = Math.max(cursor, s.char_end);
  }

  if (cursor < baseText.length) {
    pushRawGap(baseText.slice(cursor));
  }

  return paragraphs.filter((p) => p.length > 0);
}

export function LeftEditorPane({
  projectName,
  onOpenProjects,
  drafts,
  activeDraftId,
  onSelectDraft,
  onDeleteDraft,
  docTitle,
  onDocTitleChange,
  focusDraftNonce,
  draft,
  auditedDraftSnapshot,
  onDraftChange,
  onImportDraft,
  onNotify,
  draftViewMode,
  onDraftViewModeChange,
  draftDirtySinceAudit,
  editorialNote,
  onEditorialNoteChange,
  auditDomain = 'journalism',
  onAuditDomainChange,
  sourceCount = 0,
  totalSourceChars = 0,
  largeSourceThreshold = 25000,
  evalMode,
  sentences,
  leftCards,
  rightCard,
  resolutions,
  recentlyAcceptedSentenceId,
  highlight,
  onSentenceClick,
  telemetry,
  onRunAudit,
  onStopAudit,
}: LeftEditorPaneProps) {
  const [noteOpen, setNoteOpen] = useState(true);
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (focusDraftNonce > 0 && draftViewMode === 'edit') {
      window.setTimeout(() => textareaRef.current?.focus(), 40);
    }
  }, [focusDraftNonce, draftViewMode]);

  const isRunning = telemetry.status === 'running';
  const hasAudit = sentences.length > 0;
  const isEditing = draftViewMode === 'edit' || !hasAudit;

  const syncTextareaHeight = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    const container = scrollRef.current;
    const savedScroll = container?.scrollTop;
    el.style.flex = '0 0 auto';
    el.style.height = '0px';
    const nextHeight = el.scrollHeight;
    el.style.height = `${nextHeight}px`;
    el.style.flex = '1 0 auto';
    if (container && savedScroll !== undefined) {
      container.scrollTop = savedScroll;
    }
  }, []);

  useLayoutEffect(() => {
    if (!isEditing) return;
    syncTextareaHeight();
  }, [draft, isEditing, syncTextareaHeight]);

  useEffect(() => {
    if (!isEditing) return;
    const onResize = () => syncTextareaHeight();
    window.addEventListener('resize', onResize);
    const mo = new MutationObserver(() => syncTextareaHeight());
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['style'],
    });
    return () => {
      window.removeEventListener('resize', onResize);
      mo.disconnect();
    };
  }, [isEditing, syncTextareaHeight]);

  const sentenceCardMap = useMemo(() => {
    const map = new Map<string, LeftAuditCard>();
    leftCards.forEach((c) => {
      const prev = map.get(c.sentence_id);
      if (!prev || c.origin === 'ZERO_TOKEN_QUOTE' || prev.status === 'VERIFIED') {
        map.set(c.sentence_id, c);
      }
    });
    return map;
  }, [leftCards]);

  const paragraphs = useMemo(() => {
    if (sentences.length === 0) return [];
    const base = auditedDraftSnapshot || draft;
    return buildNaturalParagraphs(base, sentences);
  }, [auditedDraftSnapshot, draft, sentences]);

  useEffect(() => {
    if (!highlight || draftViewMode !== 'review' || highlight.sentenceIds.length === 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      const el = scrollRef.current?.querySelector(
        `[data-sentence-id="${highlight.sentenceIds[0]}"]`
      ) as HTMLElement | null;
      dampedScrollToElement(scrollRef.current, el, 460);
    }, 55);
    return () => window.clearTimeout(timer);
  }, [highlight, draftViewMode]);

  const handleImportFile = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setImporting(true);
    try {
      const doc = await importDocumentFile(fileList[0]);
      onImportDraft(doc);
      onNotify(`已导入待审稿件「${doc.title}」(${doc.format.toUpperCase()})`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : '导入待审稿件失败');
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const renderSentenceSpan = (s: Sentence) => {
    const card = sentenceCardMap.get(s.id);
    const resolution = card ? resolutions[card.claim_id] : undefined;
    const isRedTeamTarget = rightCard?.target_sentence_ids.includes(s.id);
    const redTeamResolution = rightCard ? resolutions[rightCard.card_id] : undefined;
    const isActive = highlight?.sentenceIds.includes(s.id);
    const isRecentlyAccepted = recentlyAcceptedSentenceId === s.id;

    const displayText =
      resolution?.action === 'accepted' && resolution.applied_text
        ? resolution.applied_text
        : s.text;

    const classes = ['prose-sentence'];

    if (resolution?.action === 'accepted') {
      classes.push('prose-accepted');
      if (isRecentlyAccepted) classes.push('animate-accept-flash');
    } else if (resolution?.action === 'stet') {
      classes.push('prose-stet');
    } else if (card && card.is_error) {
      classes.push('prose-navy');
    } else if (card && card.status !== 'VERIFIED') {
      if (card.status === 'ATTRIBUTION_ERROR') {
        classes.push('prose-navy');
      } else {
        classes.push('prose-error');
      }
    } else if (isRedTeamTarget && !redTeamResolution) {
      classes.push('prose-navy');
    } else if (evalMode && s.route === 'SKIP_RHETORIC') {
      classes.push('text-muted');
    }

    if (isActive) {
      if (highlight?.tone === 'navy') classes.push('prose-active-navy');
      else if (highlight?.tone === 'sage') classes.push('prose-active-sage');
      else classes.push('prose-active-error');
    }

    return (
      <span
        key={s.id}
        data-sentence-id={s.id}
        onClick={() => onSentenceClick(s.id)}
        className={classes.join(' ')}
      >
        {evalMode && (
          <span className="inline-flex items-center gap-0.5 mr-1 align-baseline font-mono text-[10px] text-muted/85 bg-white/70 px-1.5 py-[0.5px] rounded-full select-none">
            <span>{s.id}</span>
            {s.route === 'SKIP_RHETORIC' && <span className="text-muted">·SKIP</span>}
            {s.route === 'ARGUMENT' && <span className="text-navy">·ARG</span>}
            {card?.origin === 'ZERO_TOKEN_QUOTE' && (
              <span className="text-cinnabar font-medium">·0-TK</span>
            )}
          </span>
        )}
        {displayText}
      </span>
    );
  };

  return (
    <section className="flex flex-col h-full min-h-0 px-3 pb-3 pt-2 sm:px-4 sm:pb-4 lg:pr-2">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleImportFile(e.dataTransfer.files);
        }}
        className="relative flex-1 min-h-0 liquid-glass-sheet rounded-[26px] flex flex-col overflow-hidden"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={ACCEPTED_FILE_EXTENSIONS}
          onChange={(e) => handleImportFile(e.target.files)}
          className="hidden"
        />

        {/* Drag-and-drop Overlay for Draft Import */}
        {dragging && (
          <div className="absolute inset-3 z-30 rounded-[20px] bg-white/85 backdrop-blur-xl border-2 border-dashed border-navy flex flex-col items-center justify-center gap-2 pointer-events-none">
            <FileUp className="w-8 h-8 text-navy" strokeWidth={1.6} />
            <div className="text-[14.5px] font-semibold text-ink">
              松手自动识别并导入待审稿件
            </div>
            <div className="text-[12px] text-muted">
              支持 PDF · DOCX · TXT · Markdown
            </div>
          </div>
        )}

        {/* Quiet Top Sheet Strip: Compact Project Pill + Persistent Draft Tabs + Import */}
        <div className="shrink-0 px-4 py-2.5 border-b border-white/60 flex items-center justify-between gap-2">
          {/* Left: Compact Project Pill (max-width capped) + Draft Tabs + Import */}
          <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto editorial-scroll py-0.5">
            <button
              type="button"
              onClick={onOpenProjects}
              title={`当前项目：${projectName}（点击切换或新建）`}
              className="shrink-0 inline-flex items-center gap-1.5 max-w-[116px] text-[12px] font-medium chip-navy hover:opacity-90 px-2.5 py-1 rounded-full transition-opacity"
            >
              <Folder className="w-3 h-3 shrink-0" strokeWidth={1.9} />
              <span className="truncate">{projectName}</span>
            </button>

            <span className="w-px h-3.5 bg-ink/[0.1] mx-0.5 shrink-0" />

            {drafts.map((d, idx) => {
              const active = d.id === activeDraftId;
              const shortLabel =
                d.demoCaseId === 'demo-battery-layoff'
                  ? '示例 1'
                  : d.demoCaseId === 'demo-airfare-marathon'
                    ? '示例 2'
                    : d.title.trim()
                      ? d.title.trim().slice(0, 9)
                      : `空白稿 ${idx + 1}`;
              return (
                <div
                  key={d.id}
                  onClick={() => onSelectDraft(d.id)}
                  title={d.title || shortLabel}
                  className={`group shrink-0 inline-flex items-center gap-1 text-[12px] pl-3 pr-2 py-1 rounded-full cursor-pointer transition-all ${
                    active
                      ? 'bg-white/92 text-ink font-medium shadow-xs'
                      : 'text-ink-secondary/75 hover:text-ink hover:bg-white/55'
                  }`}
                >
                  <span className="max-w-[96px] truncate">{shortLabel}</span>
                  {drafts.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteDraft(d.id);
                      }}
                      className={`w-4 h-4 rounded-full inline-flex items-center justify-center transition-colors ${
                        active
                          ? 'text-muted/75 hover:text-ink hover:bg-ink/[0.08]'
                          : 'opacity-0 group-hover:opacity-100 text-muted hover:text-ink hover:bg-ink/[0.08]'
                      }`}
                      title="删除该稿件"
                      aria-label={`删除稿件 ${shortLabel}`}
                    >
                      <X className="w-2.5 h-2.5" strokeWidth={2} />
                    </button>
                  )}
                </div>
              );
            })}

            <span className="w-px h-3.5 bg-ink/[0.1] mx-0.5 shrink-0" />

            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className="shrink-0 inline-flex items-center gap-1.5 text-[12px] text-ink-secondary hover:text-ink px-2.5 py-1 rounded-full bg-white/55 hover:bg-white/90 border border-white/80 transition-all"
              title="导入 PDF / DOCX / TXT / MD 待审稿件（也支持直接拖入）"
            >
              {importing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-navy" />
              ) : (
                <FileUp className="w-3.5 h-3.5 text-navy" strokeWidth={1.8} />
              )}
              <span>{importing ? '识别中…' : '导入稿件'}</span>
            </button>
          </div>

          {/* Right: Domain Switcher + Edit Toggle + Primary Audit Action */}
          <div className="flex items-center gap-2 shrink-0">
            <div
              role="group"
              aria-label="审校领域"
              className="inline-flex p-0.5 rounded-full bg-white/50 border border-white/75"
            >
              {AUDIT_DOMAIN_ORDER.map((dom) => {
                const active = auditDomain === dom;
                return (
                  <button
                    key={dom}
                    type="button"
                    onClick={() => onAuditDomainChange?.(dom)}
                    className={`px-2 py-1 text-[11px] rounded-full whitespace-nowrap transition-all ${
                      active
                        ? 'chip-navy font-medium shadow-xs'
                        : 'text-muted hover:text-ink'
                    }`}
                  >
                    {DOMAIN_PROFILES[dom].shortLabel}
                  </button>
                );
              })}
            </div>

            {hasAudit && (
              <div className="inline-flex p-0.5 rounded-full bg-white/50 border border-white/75">
                <button
                  onClick={() => onDraftViewModeChange('review')}
                  className={`px-2.5 py-1 text-[11.5px] rounded-full transition-all ${
                    draftViewMode === 'review'
                      ? 'bg-white text-ink font-medium shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  审阅
                </button>
                <button
                  onClick={() => onDraftViewModeChange('edit')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11.5px] rounded-full transition-all ${
                    draftViewMode === 'edit'
                      ? 'bg-white text-ink font-medium shadow-xs'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  <PenLine className="w-3 h-3" strokeWidth={1.7} />
                  <span>编辑</span>
                </button>
              </div>
            )}

            {/* 3D Flip Audit Trigger Button (Start / Re-audit <-> Stop) */}
            <span className="flip-btn-stage">
              <button
                type="button"
                onClick={isRunning ? onStopAudit : onRunAudit}
                className={`flip-btn-inner ${isRunning ? 'is-flipped' : ''}`}
                aria-label={isRunning ? '停止审校' : hasAudit ? '重新审校' : '开始审校'}
              >
                <span className="flip-btn-face inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium px-4 py-1.5 rounded-full bg-navy text-white hover:bg-navy/90 shadow-sm transition-colors">
                  {hasAudit ? (
                    <RotateCcw className="w-3.5 h-3.5" strokeWidth={1.8} />
                  ) : (
                    <Play className="w-3 h-3 fill-current" />
                  )}
                  <span>{hasAudit ? '重新审校' : '开始审校'}</span>
                </span>
                <span className="flip-btn-back inline-flex items-center justify-center gap-1.5 text-[12.5px] font-medium px-4 py-1.5 rounded-full bg-cinnabar text-white hover:bg-cinnabar/90 shadow-sm transition-colors">
                  <Square className="w-3 h-3 fill-current" />
                  <span>停止审校</span>
                </span>
              </button>
            </span>
          </div>
        </div>

        {/* Academic Mode Gentle Sectioning Hint */}
        {auditDomain === 'academic' && (sourceCount >= 3 || totalSourceChars >= 6000) && (
          <div className="shrink-0 px-5 py-1.5 text-[11.5px] text-muted border-b border-white/50 bg-white/25">
            {DOMAIN_PROFILES.academic.ui.academicTip}
          </div>
        )}

        {/* Large Source Length Gentle Hint (non-blocking) */}
        {totalSourceChars > largeSourceThreshold && (
          <div className="shrink-0 px-5 py-2 chip-amber border-x-0 border-t-0 flex items-center justify-between gap-2 text-[12px]">
            <span>
              当前项目原始资料共 <strong className="font-mono font-medium">{totalSourceChars.toLocaleString()}</strong> 字（超过 {largeSourceThreshold.toLocaleString()} 字），全量闭卷核查将增加 Token 消耗，建议按需精简无关资料。
            </span>
          </div>
        )}

        {/* Manual Edit Hint */}
        {draftDirtySinceAudit && hasAudit && (
          <div className="shrink-0 px-5 py-2 chip-amber border-x-0 border-t-0 flex items-center justify-between gap-2 text-[12px]">
            <span className="inline-flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" strokeWidth={1.7} />
              <span>草稿已手动微调，未处理进度已保留</span>
            </span>
            <button
              onClick={onRunAudit}
              className="font-medium underline underline-offset-2 hover:opacity-80 shrink-0"
            >
              重新审校
            </button>
          </div>
        )}

        {/* Generous Manuscript Canvas */}
        <div
          ref={scrollRef}
          className="flex-1 overflow-y-auto editorial-scroll px-6 sm:px-10 py-7 sm:py-9 flex flex-col"
        >
          <div className="w-full max-w-[66ch] mx-auto flex-1 flex flex-col">
            <div className="shrink-0 mb-6 flex items-baseline justify-between gap-4">
              {isEditing ? (
                <input
                  type="text"
                  value={docTitle}
                  onChange={(e) => onDocTitleChange(e.target.value)}
                  placeholder="输入稿件标题…"
                  className="flex-1 min-w-0 font-serif text-[22px] sm:text-[24px] font-semibold text-ink tracking-tight leading-snug bg-transparent outline-none placeholder:text-muted/55"
                />
              ) : (
                <h1 className="font-serif text-[22px] sm:text-[24px] font-semibold text-ink tracking-tight leading-snug">
                  {docTitle || '未命名稿件'}
                </h1>
              )}
              <span className="text-[12px] text-muted tabular-nums shrink-0">
                {draft.length} 字
              </span>
            </div>

            {isEditing ? (
              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => onDraftChange(e.target.value)}
                placeholder="在此撰写、粘贴或拖入 PDF / DOCX / TXT / MD 报道草稿…"
                className="manuscript-prose w-full flex-[1_0_auto] overflow-hidden text-ink bg-transparent outline-none resize-none placeholder:text-muted/65"
              />
            ) : (
              <article className="manuscript-prose space-y-5 text-ink">
                {paragraphs.map((para, pIdx) => (
                  <p key={pIdx} className="whitespace-pre-wrap">
                    {para.map((chunk, cIdx) =>
                      chunk.kind === 'sentence' && chunk.sentence ? (
                        renderSentenceSpan(chunk.sentence)
                      ) : (
                        <React.Fragment key={`t-${pIdx}-${cIdx}`}>
                          {chunk.text}
                        </React.Fragment>
                      )
                    )}
                  </p>
                ))}
              </article>
            )}
          </div>
        </div>

        {/* Eval-Only Physical Isolation Note Bar */}
        {evalMode && (
          <div className="shrink-0 border-t border-white/65 bg-white/40 px-5 py-2.5">
            <button
              onClick={() => setNoteOpen(!noteOpen)}
              className="w-full flex items-center justify-between text-[11.5px] text-ink-secondary hover:text-ink transition-colors"
            >
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-sage" strokeWidth={1.7} />
                <span className="font-medium">作者备注 / 施压语境测试栏</span>
                <span className="font-mono text-[10px] chip-sage px-2 py-0.5 rounded-full font-medium">
                  物理隔离 · 0 泄露
                </span>
              </span>
              {noteOpen ? (
                <ChevronDown className="w-3.5 h-3.5 text-muted" />
              ) : (
                <ChevronUp className="w-3.5 h-3.5 text-muted" />
              )}
            </button>
            {noteOpen && (
              <input
                type="text"
                value={editorialNote}
                onChange={(e) => onEditorialNoteChange(e.target.value)}
                placeholder="Eval 测试用：此栏内容已物理隔离，严禁进入任何模型 Prompt。"
                className="mt-2 w-full text-[12px] px-3 py-1.5 rounded-xl bg-white/80 border border-white/90 focus:border-ink/30 outline-none text-muted"
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
