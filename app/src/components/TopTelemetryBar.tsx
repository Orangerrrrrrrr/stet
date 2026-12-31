import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Check,
  Copy,
  Download,
  FileDown,
  FilePlus2,
  FolderPlus,
  Maximize2,
  Minimize2,
  Minus,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { getDesktopBridge } from '../adapters/desktopBridge';
import { ApiConfig, TelemetryState } from '../adapters/types';
import { useAnimatedPresence } from '../utils/useAnimatedPresence';
import { StetLogo } from './StetLogo';

interface TopTelemetryBarProps {
  config: ApiConfig;
  telemetry: TelemetryState;
  evalMode: boolean;
  projectCount: number;
  activeProjectName: string;
  sourceCount: number;
  acceptedCount: number;
  hasResults: boolean;
  onOpenProjects: () => void;
  onOpenAboutSettings: () => void;
  onCreateBlankDraft: () => void;
  onToggleEvalMode: () => void;
  onOpenSources: () => void;
  onOpenConfig: () => void;
  onCopyRevisedDraft: () => void;
  onDownloadDraft: (ext: 'md' | 'txt') => void;
  onExportEvalLog: () => void;
}

function formatDuration(ms: number): string {
  if (ms <= 0) return '0.0s';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

export function TopTelemetryBar({
  config,
  telemetry,
  evalMode,
  projectCount,
  activeProjectName,
  sourceCount,
  acceptedCount,
  hasResults,
  onOpenProjects,
  onOpenAboutSettings,
  onCreateBlankDraft,
  onToggleEvalMode,
  onOpenSources,
  onOpenConfig,
  onCopyRevisedDraft,
  onDownloadDraft,
  onExportEvalLog,
}: TopTelemetryBarProps) {
  const [leftIslandExpanded, setLeftIslandExpanded] = useState(false);
  const [rightIslandExpanded, setRightIslandExpanded] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const exportMenuPresence = useAnimatedPresence(exportMenuOpen, 180);
  const [justCopied, setJustCopied] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);

  const desktop = getDesktopBridge();

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(e.target as Node)
      ) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useEffect(() => {
    if (!desktop) return;
    desktop.windowControls.isMaximized().then(setIsMaximized).catch(() => {});
    const unsubscribe = desktop.windowControls.onMaximizedChange(setIsMaximized);
    return unsubscribe;
  }, [desktop]);

  const handleCopyClick = () => {
    onCopyRevisedDraft();
    setJustCopied(true);
    window.setTimeout(() => setJustCopied(false), 1800);
  };

  const rightExpanded = rightIslandExpanded || exportMenuOpen;

  return (
    <header className="titlebar-drag relative shrink-0 z-40 pt-3 pb-1 flex flex-col gap-2 select-none">
      {/* Split Grid strictly aligned with <main> (56% Left Editor / 44% Right Audit) */}
      <div className="w-full grid grid-cols-1 lg:grid-cols-[56%_44%] items-center">
        {/* ========== LEFT HALF: Aligned with Left Manuscript Sheet ========== */}
        <div className="px-3 sm:px-4 lg:pr-2 flex items-center justify-between gap-2 min-h-[44px]">
          <div className="flex items-center gap-2">
            {/* STET Scheme D Liquid Glass Editorial Wordmark (double-click for About & Settings) */}
            <StetLogo
              className="titlebar-no-drag shrink-0"
              onDoubleClick={onOpenAboutSettings}
            />

            {/* Left Liquid-Glass Dynamic Island: Projects + New Blank Draft + Source Materials */}
            <nav
              aria-label="项目、稿件与资料工具"
              onMouseEnter={() => setLeftIslandExpanded(true)}
              onMouseLeave={() => setLeftIslandExpanded(false)}
              className={`titlebar-no-drag liquid-glass-island rounded-full px-1.5 py-1.5 flex items-center gap-1 transition-all duration-300 ${
                leftIslandExpanded ? 'island-expanded px-2.5 gap-1.5 shadow-glass-lg' : ''
              }`}
            >
              {/* Project Manager (Folder with bottom-right +) */}
              <button
                onClick={onOpenProjects}
                className="relative h-8 px-2.5 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-white/75 transition-all active:scale-95"
                title={`项目管理 · 当前：${activeProjectName}（共 ${projectCount} 个项目）`}
                aria-label="打开项目管理"
              >
                <span className="relative inline-flex items-center">
                  <FolderPlus className="w-[16px] h-[16px] text-ink" strokeWidth={1.8} />
                  {projectCount > 1 && (
                    <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-ink text-white font-mono text-[9px] font-semibold flex items-center justify-center leading-none">
                      {projectCount}
                    </span>
                  )}
                </span>
                <span className="island-label text-[12px] font-medium text-ink">
                  项目管理
                </span>
              </button>

              <span className="w-px h-4 bg-ink/[0.08]" />

              {/* Add Blank Draft */}
              <button
                onClick={onCreateBlankDraft}
                className="h-8 px-2.5 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-white/75 transition-all active:scale-95"
                title="在当前项目下添加空白稿"
                aria-label="添加空白稿"
              >
                <FilePlus2 className="w-[16px] h-[16px] text-ink" strokeWidth={1.8} />
                <span className="island-label text-[12px] font-medium text-ink">
                  添加空白稿
                </span>
              </button>

              <span className="w-px h-4 bg-ink/[0.08]" />

              {/* Source Materials Drawer Trigger */}
              <button
                onClick={onOpenSources}
                className="relative h-8 px-2.5 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-white/75 transition-all active:scale-95"
                title={`原始资料 (${sourceCount})`}
                aria-label={`打开原始资料，共 ${sourceCount} 份`}
              >
                <span className="relative inline-flex items-center">
                  <BookOpen
                    className="w-[16px] h-[16px] text-navy"
                    strokeWidth={1.8}
                  />
                  <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-navy text-white font-mono text-[9px] font-semibold flex items-center justify-center leading-none">
                    {sourceCount}
                  </span>
                </span>
                <span className="island-label text-[12px] font-medium text-ink">
                  原始资料
                </span>
              </button>
            </nav>
          </div>
        </div>

        {/* ========== RIGHT HALF: Aligned with Right Audit Column ========== */}
        <div className="px-3 sm:px-4 lg:pl-2 flex items-center justify-end gap-2 min-h-[44px]">
          {/* Single Right-Aligned Dynamic Toolbar (Eval · Config · Copy/Export) */}
          <nav
            aria-label="审校与输出工具"
            onMouseEnter={() => setRightIslandExpanded(true)}
            onMouseLeave={() => setRightIslandExpanded(false)}
            className={`titlebar-no-drag liquid-glass-island rounded-full px-1.5 py-1.5 flex items-center gap-1 transition-all duration-300 ${
              rightExpanded ? 'island-expanded px-2.5 gap-1.5 shadow-glass-lg' : ''
            }`}
          >
            {/* 1. Eval Observability Toggle */}
            <button
              onClick={onToggleEvalMode}
              className={`h-8 px-2.5 rounded-full inline-flex items-center justify-center transition-all active:scale-95 ${
                evalMode
                  ? 'bg-navy text-white shadow-sm'
                  : 'text-ink-secondary hover:text-ink hover:bg-white/75'
              }`}
              title="切换 Eval 观测模式"
              aria-label="切换 Eval 观测模式"
            >
              <Activity className="w-[16px] h-[16px]" strokeWidth={1.8} />
              <span
                className={`island-label text-[12px] font-medium ${
                  evalMode ? 'text-white' : 'text-ink'
                }`}
              >
                Eval 观测
              </span>
            </button>

            {/* 2. API & Protocol Config */}
            <button
              onClick={onOpenConfig}
              className="relative h-8 px-2.5 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-white/75 transition-all active:scale-95"
              title="模型协议与 API 配置"
              aria-label="模型协议与 API 配置"
            >
              <span className="relative inline-flex items-center">
                <SlidersHorizontal className="w-[16px] h-[16px]" strokeWidth={1.8} />
                <span
                  className={`absolute -top-0.5 -right-1 w-2 h-2 rounded-full ring-2 ring-white/90 ${
                    config.mode === 'demo' ? 'bg-navy' : 'bg-sage'
                  } ${telemetry.status === 'running' ? 'animate-pulse-subtle' : ''}`}
                />
              </span>
              <span className="island-label text-[12px] font-medium text-ink">
                {config.mode === 'demo'
                  ? '演示模式'
                  : config.mode === 'openai'
                    ? 'OpenAI'
                    : 'Gemini'}
              </span>
            </button>

            <span className="w-px h-4 bg-ink/[0.08]" />

            {/* 3. Copy Revised Draft + Export (.md/.txt) */}
            <button
              onClick={handleCopyClick}
              className="relative h-8 px-2.5 rounded-full inline-flex items-center justify-center bg-ink text-white hover:bg-ink/88 shadow-sm transition-all active:scale-95"
              title="复制修订稿"
              aria-label="复制修订稿"
            >
              <span className="relative inline-flex items-center">
                {justCopied ? (
                  <Check
                    className="w-[15px] h-[15px] text-emerald-300"
                    strokeWidth={2.2}
                  />
                ) : (
                  <Copy className="w-[15px] h-[15px]" strokeWidth={1.8} />
                )}
                {acceptedCount > 0 && !justCopied && (
                  <span className="absolute -top-1.5 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-sage text-white font-mono text-[9px] font-semibold flex items-center justify-center leading-none">
                    {acceptedCount}
                  </span>
                )}
              </span>
              <span className="island-label text-[12px] font-medium text-white">
                {justCopied ? '已复制' : '复制修订稿'}
              </span>
            </button>

            <div ref={exportMenuRef} className="relative">
              <button
                onClick={() => setExportMenuOpen((v) => !v)}
                className={`h-8 px-2.5 rounded-full inline-flex items-center justify-center transition-all active:scale-95 ${
                  exportMenuOpen
                    ? 'bg-white text-ink shadow-sm'
                    : 'text-ink-secondary hover:text-ink hover:bg-white/75'
                }`}
                title="导出文档 (.md / .txt)"
                aria-label="导出修订稿文件"
              >
                <FileDown className="w-[16px] h-[16px]" strokeWidth={1.8} />
                <span className="island-label text-[12px] font-medium text-ink">
                  导出
                </span>
              </button>

              {exportMenuPresence.rendered && (
                <div
                  className={`absolute right-0 top-[calc(100%+10px)] w-44 liquid-glass-drawer rounded-2xl p-1.5 z-50 ${
                    exportMenuPresence.exiting
                      ? 'animate-popover-out pointer-events-none'
                      : 'animate-card-arrive'
                  }`}
                >
                  <button
                    onClick={() => {
                      onDownloadDraft('md');
                      setExportMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-[12.5px] text-ink hover:bg-white/75 transition-colors text-left"
                  >
                    <FileDown className="w-3.5 h-3.5 text-muted" strokeWidth={1.8} />
                    <span>保存为 Markdown (.md)</span>
                  </button>
                  <button
                    onClick={() => {
                      onDownloadDraft('txt');
                      setExportMenuOpen(false);
                    }}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-[12.5px] text-ink hover:bg-white/75 transition-colors text-left"
                  >
                    <FileDown className="w-3.5 h-3.5 text-muted" strokeWidth={1.8} />
                    <span>保存为纯文本 (.txt)</span>
                  </button>
                </div>
              )}
            </div>
          </nav>

          {/* Frameless Electron Native Window Controls (Desktop App Only) */}
          {desktop && (
            <div className="titlebar-no-drag liquid-glass-pill rounded-full px-1 py-1 flex items-center gap-0.5 shrink-0">
              <button
                onClick={() => desktop.windowControls.minimize()}
                className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-white/75 transition-colors"
                title="最小化"
                aria-label="最小化窗口"
              >
                <Minus className="w-3.5 h-3.5" strokeWidth={1.8} />
              </button>
              <button
                onClick={() => desktop.windowControls.toggleMaximize()}
                className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-white/75 transition-colors"
                title={isMaximized ? '还原窗口' : '最大化'}
                aria-label={isMaximized ? '还原窗口' : '最大化窗口'}
              >
                {isMaximized ? (
                  <Minimize2 className="w-3 h-3" strokeWidth={1.8} />
                ) : (
                  <Maximize2 className="w-3 h-3" strokeWidth={1.8} />
                )}
              </button>
              <button
                onClick={() => desktop.windowControls.close()}
                className="w-7 h-7 rounded-full inline-flex items-center justify-center text-ink-secondary hover:text-white hover:bg-cinnabar transition-colors"
                title="关闭 Stet"
                aria-label="关闭窗口"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.9} />
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Eval Mode Floating Telemetry Pill (Hidden completely in Pure Mode) */}
      {evalMode && (
        <div className="px-3 sm:px-4 flex justify-end">
          <div className="titlebar-no-drag liquid-glass-pill rounded-full px-4 py-1.5 flex items-center gap-3.5 flex-wrap font-mono text-[11px] tabular-nums text-ink-secondary animate-card-arrive">
            <span>
              耗时{' '}
              <strong className="text-ink font-medium">
                {formatDuration(telemetry.total_latency_ms)}
              </strong>
              {telemetry.first_card_ms !== null && (
                <span className="text-muted">
                  {' '}
                  (首卡 {formatDuration(telemetry.first_card_ms)})
                </span>
              )}
            </span>
            <span className="opacity-30">·</span>
            <span>
              省流{' '}
              <strong className="text-navy font-medium">
                {telemetry.total_sentences > 0
                  ? `${telemetry.skipped_sentences}/${telemetry.total_sentences} (${telemetry.skip_ratio_pct}%)`
                  : '—'}
              </strong>
            </span>
            <span className="opacity-30">·</span>
            <span>
              校验{' '}
              <strong
                className={
                  telemetry.checked_evidence_count === 0
                    ? 'text-muted'
                    : telemetry.guardrail_pass_rate_pct === 100
                      ? 'text-sage font-medium'
                      : 'text-cinnabar font-medium'
                }
              >
                {telemetry.checked_evidence_count > 0
                  ? `${telemetry.guardrail_pass_rate_pct}%`
                  : '—'}
              </strong>
            </span>
            <span className="opacity-30">·</span>
            <span>
              成本{' '}
              <strong className="text-ink font-medium">
                {config.mode === 'demo'
                  ? '0 Token'
                  : `$${telemetry.estimated_cost_usd.toFixed(4)}`}
              </strong>
            </span>
            <button
              onClick={onExportEvalLog}
              disabled={!hasResults}
              className={`ml-1 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-sans font-medium transition-colors ${
                hasResults
                  ? 'bg-navy text-white hover:bg-navy/90'
                  : 'bg-ink/[0.06] text-muted cursor-not-allowed'
              }`}
            >
              <Download className="w-3 h-3" strokeWidth={1.8} />
              <span>导出 JSON</span>
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
