import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  FileUp,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { EvidenceItem, SourceDoc } from '../adapters/types';
import {
  ACCEPTED_FILE_EXTENSIONS,
  importDocumentFile,
  ImportedDocument,
} from '../utils/fileImporter';
import { dampedScrollToElement } from '../utils/smoothScroll';
import { useAnimatedPresence } from '../utils/useAnimatedPresence';

interface SourceDrawerProps {
  open: boolean;
  sources: SourceDoc[];
  activeSourceId: string;
  evidences: EvidenceItem[];
  highlightTone: 'error' | 'navy' | 'sage';
  focusedEvidenceIndex?: number;
  highlightNonce: number;
  evalMode: boolean;
  onClose: () => void;
  onSelectSource: (sourceId: string) => void;
  onAddSource: () => void;
  onImportSources: (docs: ImportedDocument[]) => void;
  onUpdateSource: (sourceId: string, patch: Partial<SourceDoc>) => void;
  onDeleteSource: (sourceId: string) => void;
  onNotify: (message: string) => void;
}

function renderHighlightedSourceContent(
  content: string,
  evidences: EvidenceItem[],
  sourceId: string,
  tone: 'error' | 'navy' | 'sage',
  nonce: number
) {
  const ranges: Array<{ start: number; end: number; idx: number }> = [];

  evidences.forEach((ev, idx) => {
    if (
      ev.source_id === sourceId &&
      ev.guardrail_tier !== 'FAILED_HALLUCINATION' &&
      typeof ev.match_start === 'number' &&
      typeof ev.match_end === 'number' &&
      ev.match_end > ev.match_start
    ) {
      ranges.push({ start: ev.match_start, end: ev.match_end, idx });
    }
  });

  if (ranges.length === 0) {
    return <span>{content}</span>;
  }

  ranges.sort((a, b) => a.start - b.start);
  const merged: Array<{ start: number; end: number; idx: number }> = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r.start < prev.end) {
      prev.end = Math.max(prev.end, r.end);
    } else {
      merged.push({ ...r });
    }
  }

  const toneClass =
    tone === 'error'
      ? 'source-highlight source-highlight-error'
      : tone === 'navy'
        ? 'source-highlight source-highlight-navy'
        : 'source-highlight source-highlight-sage';

  const parts: React.ReactNode[] = [];
  let cursor = 0;

  merged.forEach((r, k) => {
    if (r.start > cursor) {
      parts.push(<span key={`t-${k}`}>{content.slice(cursor, r.start)}</span>);
    }
    parts.push(
      <mark
        key={`m-${nonce}-${r.start}-${k}`}
        data-evidence-idx={r.idx}
        className={`${toneClass} text-ink bg-transparent`}
      >
        {content.slice(r.start, r.end)}
      </mark>
    );
    cursor = r.end;
  });

  if (cursor < content.length) {
    parts.push(<span key="tail">{content.slice(cursor)}</span>);
  }

  return parts;
}

export function SourceDrawer({
  open,
  sources,
  activeSourceId,
  evidences,
  highlightTone,
  focusedEvidenceIndex,
  highlightNonce,
  evalMode,
  onClose,
  onSelectSource,
  onAddSource,
  onImportSources,
  onUpdateSource,
  onDeleteSource,
  onNotify,
}: SourceDrawerProps) {
  const [editing, setEditing] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
    page?: number;
    totalPages?: number;
  } | null>(null);
  const [dragging, setDragging] = useState(false);
  const { rendered, exiting } = useAnimatedPresence(open, 230);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const activeSource = useMemo(
    () => sources.find((s) => s.source_id === activeSourceId) ?? sources[0],
    [sources, activeSourceId]
  );

  const evidenceSourceSet = useMemo(() => {
    const set = new Set<string>();
    evidences.forEach((ev) => {
      if (ev.guardrail_tier !== 'FAILED_HALLUCINATION') {
        set.add(ev.source_id);
      }
    });
    return set;
  }, [evidences]);

  useEffect(() => {
    if (!open || editing) return;
    const timer = window.setTimeout(() => {
      if (!scrollRef.current) return;
      let mark: HTMLElement | null = null;
      if (typeof focusedEvidenceIndex === 'number') {
        mark = scrollRef.current.querySelector(
          `mark[data-evidence-idx="${focusedEvidenceIndex}"]`
        );
      }
      if (!mark) {
        mark = scrollRef.current.querySelector('mark');
      }
      if (mark) {
        dampedScrollToElement(scrollRef.current, mark, 460);
      }
    }, 90);
    return () => window.clearTimeout(timer);
  }, [open, editing, activeSourceId, focusedEvidenceIndex, highlightNonce]);

  useEffect(() => {
    if (!open) {
      setEditing(false);
      setDragging(false);
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const handleFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    setImporting(true);
    setImportProgress({ current: 0, total: files.length, fileName: files[0].name });
    try {
      const imported: ImportedDocument[] = [];
      const errors: string[] = [];

      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        setImportProgress({ current: i + 1, total: files.length, fileName: f.name });
        // Yield to the main thread between files so progress bar & UI remain responsive for 20-50 PDFs
        await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        try {
          const doc = await importDocumentFile(f, {
            onProgress: (page, totalPages) => {
              setImportProgress({
                current: i + 1,
                total: files.length,
                fileName: f.name,
                page,
                totalPages,
              });
            },
          });
          imported.push(doc);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : `无法解析 ${f.name}`);
        }
      }

      if (imported.length > 0) {
        onImportSources(imported);
        setEditing(false);
        onNotify(
          imported.length === 1
            ? `已导入资料「${imported[0].title}」(${imported[0].format.toUpperCase()})`
            : errors.length > 0
              ? `已导入 ${imported.length} 份资料，${errors.length} 份跳过`
              : `已批量导入 ${imported.length} 份原始资料`
        );
      }
      if (errors.length > 0 && imported.length === 0) {
        onNotify(errors[0]);
      }
    } finally {
      setImporting(false);
      setImportProgress(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  if (!rendered) return null;

  return (
    <div className="titlebar-no-drag fixed inset-0 z-50 flex justify-start p-3 sm:p-4 pointer-events-none">
      <div
        className={`titlebar-no-drag fixed inset-0 bg-ink/12 backdrop-blur-[4px] ${
          exiting ? 'animate-scrim-out pointer-events-none' : 'animate-scrim-in pointer-events-auto'
        }`}
        onClick={onClose}
      />

      <aside
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={`titlebar-no-drag relative z-10 w-full max-w-[580px] h-full liquid-glass-drawer rounded-[26px] flex flex-col overflow-hidden ${
          exiting ? 'animate-drawer-left-out pointer-events-none' : 'animate-drawer-left pointer-events-auto'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_FILE_EXTENSIONS}
          onChange={(e) => handleFiles(e.target.files)}
          className="hidden"
        />

        {/* Drag-and-drop Overlay */}
        {dragging && (
          <div className="absolute inset-3 z-30 rounded-[20px] bg-white/85 backdrop-blur-xl border-2 border-dashed border-navy flex flex-col items-center justify-center gap-2 pointer-events-none">
            <FileUp className="w-8 h-8 text-navy" strokeWidth={1.6} />
            <div className="text-[14px] font-semibold text-ink">
              松手即可导入为原始资料
            </div>
            <div className="text-[12px] text-muted">
              支持 PDF · DOCX · TXT · Markdown
            </div>
          </div>
        )}

        {/* Header */}
        <div className="shrink-0 px-5 py-4 border-b border-hairline flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white/70 border border-white/80 flex items-center justify-center text-navy shadow-xs">
              <BookOpen className="w-4 h-4" strokeWidth={1.7} />
            </div>
            <div>
              <h2 className="text-[14.5px] font-semibold text-ink tracking-tight">
                原始资料
              </h2>
              <p className="text-[11.5px] text-muted">
                共 {sources.length} 份 · 支持拖入 PDF / DOCX / TXT / MD
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importing}
              className="inline-flex items-center gap-1.5 text-[12px] font-medium px-3 py-1.5 rounded-full bg-navy text-white hover:bg-navy/90 shadow-xs transition-all"
              title="导入 PDF / DOCX / TXT / MD 文档"
            >
              {importing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileUp className="w-3.5 h-3.5" strokeWidth={1.8} />
              )}
              <span>
                {importProgress
                  ? `解析 ${importProgress.current}/${importProgress.total}`
                  : importing
                    ? '解析中…'
                    : '导入文档'}
              </span>
            </button>

            <button
              onClick={() => setEditing(!editing)}
              className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                editing
                  ? 'bg-ink text-white'
                  : 'bg-white/65 text-ink-secondary hover:bg-white hover:text-ink border border-white/80'
              }`}
              title={editing ? '完成编辑' : '手动编辑'}
              aria-label={editing ? '完成编辑' : '手动编辑'}
            >
              <Pencil className="w-3.5 h-3.5" strokeWidth={1.7} />
            </button>

            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-white/70 transition-colors"
              aria-label="关闭"
            >
              <X className="w-4 h-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>

        {/* Batch Import Progress Strip */}
        {importProgress && (() => {
          const fileFraction =
            importProgress.totalPages && importProgress.page
              ? importProgress.page / importProgress.totalPages
              : 1;
          const pct = Math.min(
            100,
            Math.round(
              ((Math.max(importProgress.current - 1, 0) + fileFraction) /
                Math.max(importProgress.total, 1)) *
                100
            )
          );
          return (
            <div className="shrink-0 px-5 py-2.5 border-b border-hairline bg-white/40 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11.5px] text-ink-secondary">
                <span className="truncate">
                  正在解析资料 {importProgress.current}/{importProgress.total}：{importProgress.fileName}
                  {importProgress.totalPages
                    ? `（第 ${importProgress.page ?? 1}/${importProgress.totalPages} 页）`
                    : ''}
                </span>
                <span className="font-mono text-[11px] text-muted tabular-nums shrink-0">
                  {pct}%
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-ink/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-navy transition-all duration-200"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })()}

        {/* Source Pills */}
        <div className="shrink-0 px-5 py-3 border-b border-hairline bg-white/30 flex items-center gap-1.5 overflow-x-auto editorial-scroll">
          {sources.map((src) => {
            const active = src.source_id === activeSource?.source_id;
            const hasHit = evidenceSourceSet.has(src.source_id);
            return (
              <button
                key={src.source_id}
                onClick={() => onSelectSource(src.source_id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] shrink-0 transition-all ${
                  active
                    ? 'bg-ink text-white font-medium shadow-sm'
                    : 'bg-white/70 text-ink-secondary hover:bg-white hover:text-ink border border-white/80'
                }`}
              >
                {evalMode && (
                  <span className="font-mono text-[10px] opacity-75">
                    {src.source_id}
                  </span>
                )}
                <span className="max-w-[140px] truncate">{src.title}</span>
                {hasHit && (
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      active
                        ? 'bg-white'
                        : highlightTone === 'error'
                          ? 'bg-cinnabar'
                          : highlightTone === 'navy'
                            ? 'bg-navy'
                            : 'bg-sage'
                    }`}
                  />
                )}
              </button>
            );
          })}

          <button
            onClick={() => {
              onAddSource();
              setEditing(true);
            }}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[12px] text-muted hover:text-ink border border-dashed border-ink/20 hover:border-ink/40 shrink-0 transition-colors"
            title="新建空白资料"
          >
            <Plus className="w-3.5 h-3.5" strokeWidth={1.7} />
          </button>
        </div>

        {/* Body */}
        {activeSource && (
          <div
            ref={scrollRef}
            className="flex-1 overflow-y-auto editorial-scroll px-6 py-5"
          >
            {editing ? (
              <div className="space-y-3 h-full flex flex-col">
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={activeSource.title}
                    onChange={(e) =>
                      onUpdateSource(activeSource.source_id, {
                        title: e.target.value,
                      })
                    }
                    placeholder="资料标题"
                    className="flex-1 text-[14px] font-medium px-3.5 py-2 rounded-xl bg-white/85 border border-white/90 focus:border-ink/35 outline-none"
                  />
                  {sources.length > 1 && (
                    <button
                      onClick={() => onDeleteSource(activeSource.source_id)}
                      className="p-2 rounded-xl text-muted hover:text-cinnabar hover:bg-cinnabar-soft transition-colors"
                      title="删除当前资料"
                    >
                      <Trash2 className="w-4 h-4" strokeWidth={1.7} />
                    </button>
                  )}
                </div>
                <textarea
                  value={activeSource.content}
                  onChange={(e) =>
                    onUpdateSource(activeSource.source_id, {
                      content: e.target.value,
                    })
                  }
                  placeholder="粘贴原始资料正文，或直接将 PDF / DOCX / TXT / MD 拖入此窗口…"
                  className="flex-1 min-h-[280px] w-full text-[14.5px] leading-[1.9] p-4 rounded-2xl bg-white/85 border border-white/90 focus:border-ink/35 outline-none resize-none"
                />
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between gap-2 mb-4">
                  <div className="flex items-center gap-2">
                    <h3 className="text-[16px] font-semibold text-ink">
                      {activeSource.title}
                    </h3>
                    {activeSource.tag && (
                      <span className="font-mono text-[10px] text-muted bg-white/75 px-2 py-0.5 rounded-full border border-white/90">
                        {activeSource.tag}
                      </span>
                    )}
                  </div>
                  <span className="text-[12px] text-muted tabular-nums">
                    {activeSource.content.length} 字
                  </span>
                </div>

                <div className="text-[15px] leading-[1.95] text-ink-secondary whitespace-pre-wrap font-serif">
                  {renderHighlightedSourceContent(
                    activeSource.content,
                    evidences,
                    activeSource.source_id,
                    highlightTone,
                    highlightNonce
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
