import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Eye, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { isElectronDesktop } from '../adapters/desktopBridge';
import {
  CardResolution,
  CardResolutionAction,
  LeftAuditCard,
  RedTeamResult,
} from '../adapters/types';
import { useAnimatedPresence } from '../utils/useAnimatedPresence';

export interface ResolvedEntry {
  cardId: string;
  kind: 'left' | 'right';
  title: string;
  summary: string;
  resolution: CardResolution;
  leftCard?: LeftAuditCard;
  rightCard?: RedTeamResult;
}

interface ResolvedFolderDockProps {
  folderRef: React.RefObject<HTMLButtonElement>;
  entries: ResolvedEntry[];
  open: boolean;
  catching: boolean;
  onSetOpen: (next: boolean) => void;
  onUndo: (entry: ResolvedEntry) => void;
  onInspect: (entry: ResolvedEntry) => void;
}

interface CategoryBubbleConfig {
  action: CardResolutionAction;
  label: string;
  bubbleStyle: string;
  countStyle: string;
  dotColor: string;
  icon: React.ReactNode;
}

const CATEGORY_ORDER: CategoryBubbleConfig[] = [
  {
    action: 'accepted',
    label: '已采纳',
    bubbleStyle: 'chip-sage hover:opacity-95',
    countStyle: 'bg-sage text-white',
    dotColor: 'bg-sage',
    icon: <Check className="w-3.5 h-3.5" strokeWidth={2.2} />,
  },
  {
    action: 'stet',
    label: '保留原句',
    bubbleStyle: 'chip-neutral hover:opacity-95',
    countStyle: 'bg-ink text-white',
    dotColor: 'bg-ink',
    icon: <ShieldCheck className="w-3.5 h-3.5" strokeWidth={1.9} />,
  },
  {
    action: 'acknowledged',
    label: '红队已阅',
    bubbleStyle: 'chip-navy hover:opacity-95',
    countStyle: 'bg-navy text-white',
    dotColor: 'bg-navy',
    icon: <Eye className="w-3.5 h-3.5" strokeWidth={1.9} />,
  },
];

export function ResolvedFolderDock({
  folderRef,
  entries,
  open,
  catching,
  onSetOpen,
  onUndo,
  onInspect,
}: ResolvedFolderDockProps) {
  const [selectedCategory, setSelectedCategory] =
    useState<CardResolutionAction | null>(null);
  const [hoverDwelling, setHoverDwelling] = useState(false);

  const bubblesPresence = useAnimatedPresence(open && entries.length > 0, 210);
  const popoverPresence = useAnimatedPresence(
    open && Boolean(selectedCategory) && entries.length > 0,
    190
  );

  const dockContainerRef = useRef<HTMLDivElement | null>(null);
  const dwellTimerRef = useRef<number | null>(null);

  const grouped = useMemo(() => {
    const map: Record<CardResolutionAction, ResolvedEntry[]> = {
      accepted: [],
      stet: [],
      acknowledged: [],
    };
    entries.forEach((e) => {
      map[e.resolution.action].push(e);
    });
    return map;
  }, [entries]);

  const visibleCategories = useMemo(
    () => CATEGORY_ORDER.filter((cfg) => grouped[cfg.action].length > 0),
    [grouped]
  );

  // Close when clicking anywhere outside the dock & its floating bubbles/popover
  useEffect(() => {
    if (!open) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        dockContainerRef.current &&
        !dockContainerRef.current.contains(e.target as Node)
      ) {
        onSetOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [open, onSetOpen]);

  useEffect(() => {
    if (!open) {
      const t = window.setTimeout(() => setSelectedCategory(null), 210);
      return () => window.clearTimeout(t);
    }
    if (selectedCategory && grouped[selectedCategory].length === 0) {
      setSelectedCategory(null);
    }
  }, [open, selectedCategory, grouped]);

  useEffect(() => {
    return () => {
      if (dwellTimerRef.current !== null) {
        window.clearTimeout(dwellTimerRef.current);
      }
    };
  }, []);

  const totalCount = entries.length;
  const activeList = selectedCategory ? grouped[selectedCategory] : [];
  const activeConfig = CATEGORY_ORDER.find((c) => c.action === selectedCategory);

  const clearDwell = () => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
    setHoverDwelling(false);
  };

  // Hover for 1 second -> automatically open the floating bubbles!
  const handleTileMouseEnter = () => {
    if (totalCount === 0 || open) return;
    clearDwell();
    setHoverDwelling(true);
    dwellTimerRef.current = window.setTimeout(() => {
      setHoverDwelling(false);
      dwellTimerRef.current = null;
      onSetOpen(true);
    }, 1000);
  };

  const handleTileMouseLeave = () => {
    clearDwell();
  };

  const handleTileClick = () => {
    if (totalCount === 0) return;
    clearDwell();
    onSetOpen(!open);
  };

  const isDesktop = isElectronDesktop();

  return (
    <div
      ref={dockContainerRef}
      className={`pointer-events-none fixed right-5 z-40 flex flex-col items-end gap-2.5 ${
        isDesktop ? 'bottom-5' : 'bottom-[68px]'
      }`}
    >
      {/* Expanded Category Detail Popover */}
      {popoverPresence.rendered && activeList.length > 0 && activeConfig && (
        <div
          className={`w-[330px] max-w-[calc(100vw-40px)] max-h-[280px] liquid-glass-drawer rounded-[22px] flex flex-col overflow-hidden mb-1 ${
            popoverPresence.exiting
              ? 'animate-popover-out pointer-events-none'
              : 'animate-card-arrive pointer-events-auto'
          }`}
        >
          <div className="shrink-0 px-4 py-2.5 border-b border-hairline flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className={`w-2 h-2 rounded-full ${activeConfig.dotColor}`} />
              <span className="text-[12.5px] font-semibold text-ink">
                {activeConfig.label}
              </span>
              <span className="font-mono text-[10.5px] text-muted">
                {activeList.length}
              </span>
            </div>
            <button
              onClick={() => setSelectedCategory(null)}
              className="w-6 h-6 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-white/70 transition-colors"
              aria-label="关闭分类列表"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.8} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto editorial-scroll p-2.5 space-y-2">
            {activeList.map((entry) => (
              <div
                key={entry.cardId}
                onClick={() => onInspect(entry)}
                className="flex items-start justify-between gap-2.5 p-2.5 rounded-2xl bg-white/70 hover:bg-white/95 border border-white/85 cursor-pointer transition-all"
              >
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-ink truncate">
                    {entry.title}
                  </div>
                  <p className="text-[11.5px] text-muted line-clamp-2 mt-0.5 leading-relaxed">
                    {entry.summary}
                  </p>
                </div>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    onUndo(entry);
                  }}
                  className="shrink-0 inline-flex items-center gap-1 text-[11px] font-medium text-ink-secondary hover:text-ink bg-ink/[0.06] hover:bg-ink/[0.12] px-2.5 py-1 rounded-full transition-colors"
                  title="撤销并放回待处理"
                >
                  <RotateCcw className="w-3 h-3" strokeWidth={1.8} />
                  <span>撤销</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Layered Floating Category Bubbles */}
      {bubblesPresence.rendered && visibleCategories.length > 0 && (
        <div
          className={`flex flex-col items-end gap-2 mb-0.5 ${
            bubblesPresence.exiting ? 'pointer-events-none' : 'pointer-events-auto'
          }`}
        >
          {visibleCategories.map((cfg, idx) => {
            const count = grouped[cfg.action].length;
            const isSelected = selectedCategory === cfg.action;
            const staggerMs = bubblesPresence.exiting
              ? idx * 30
              : (visibleCategories.length - 1 - idx) * 55;
            return (
              <button
                key={cfg.action}
                onClick={() =>
                  setSelectedCategory((curr) =>
                    curr === cfg.action ? null : cfg.action
                  )
                }
                style={{ animationDelay: `${staggerMs}ms` }}
                className={`${
                  bubblesPresence.exiting ? 'animate-bubble-out' : 'animate-bubble-up'
                } backdrop-blur-2xl border rounded-full pl-3 pr-2 py-1.5 shadow-glass-md flex items-center gap-2 transition-transform active:scale-95 ${
                  cfg.bubbleStyle
                } ${isSelected ? 'ring-2 ring-ink/15 scale-[1.03]' : ''}`}
              >
                {cfg.icon}
                <span className="text-[12.5px] font-medium whitespace-nowrap">
                  {cfg.label}
                </span>
                <span
                  className={`min-w-[20px] h-[20px] px-1.5 rounded-full font-mono text-[11px] font-semibold flex items-center justify-center tabular-nums ${cfg.countStyle}`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      )}

      {/* Compact Rounded-Square Folder Tile (Hover 1s or Click to open; Click outside to close) */}
      <button
        ref={folderRef}
        onMouseEnter={handleTileMouseEnter}
        onMouseLeave={handleTileMouseLeave}
        onClick={handleTileClick}
        disabled={totalCount === 0}
        aria-label={
          totalCount > 0
            ? `已收纳 ${totalCount} 项，悬停1秒或点击展开`
            : '审校收纳夹为空'
        }
        className={`pointer-events-auto group relative w-[54px] h-[54px] rounded-[18px] liquid-glass-tile flex items-center justify-center transition-all ${
          catching ? 'animate-folder-catch' : ''
        } ${
          totalCount > 0
            ? 'cursor-pointer hover:-translate-y-0.5 hover:scale-[1.03] active:scale-95'
            : 'opacity-70 cursor-default'
        }`}
      >
        {/* Subtle 1-second hover dwell progress ring */}
        {hoverDwelling && !open && (
          <svg
            className="pointer-events-none absolute -inset-[2px] w-[58px] h-[58px] z-10"
            viewBox="0 0 58 58"
            fill="none"
          >
            <rect
              x="2"
              y="2"
              width="54"
              height="54"
              rx="18"
              stroke="rgba(29, 78, 137, 0.55)"
              strokeWidth="2"
              strokeLinecap="round"
              className="animate-dwell-ring"
            />
          </svg>
        )}

        {/* Top-Right Circular Count Badge */}
        {totalCount > 0 && (
          <span className="absolute -top-1.5 -right-1.5 z-20 min-w-[21px] h-[21px] px-1.5 rounded-full bg-ink text-white font-mono text-[11px] font-semibold tabular-nums flex items-center justify-center shadow-md ring-2 ring-white/90">
            {totalCount}
          </span>
        )}

        {/* Crafted Miniature Layered Folder Artwork */}
        <div className="relative w-8 h-6 flex items-end justify-center">
          <div className="absolute top-0 left-0 w-3.5 h-2 rounded-t-[4px] bg-[#C9C3B5] border border-b-0 border-black/[0.08]" />
          <div className="absolute top-[4px] inset-x-0 bottom-0 rounded-[6px] bg-[#D6D0C4] border border-black/[0.08]" />

          {totalCount >= 1 && (
            <div
              className={`absolute left-[3px] right-[3px] h-3.5 rounded-[3px] bg-white border border-black/[0.07] shadow-2xs transition-transform duration-300 ${
                open
                  ? '-translate-y-2.5 -rotate-6'
                  : 'group-hover:-translate-y-1.5 -translate-y-0.5'
              }`}
              style={{ bottom: '5px' }}
            />
          )}
          {totalCount >= 2 && (
            <div
              className={`absolute left-[5px] right-[2px] h-3.5 rounded-[3px] bg-[#F8F6F1] border border-black/[0.07] shadow-2xs transition-transform duration-300 ${
                open
                  ? '-translate-y-3 rotate-6'
                  : 'group-hover:-translate-y-2 -translate-y-1'
              }`}
              style={{ bottom: '6px' }}
            />
          )}

          <div
            className="relative z-10 w-full h-[16px] rounded-[6px] flex items-center justify-center border border-white/85 shadow-xs"
            style={{
              background:
                totalCount > 0
                  ? 'linear-gradient(180deg, rgba(252,250,246,0.94) 0%, rgba(226,221,210,0.95) 100%)'
                  : 'rgba(238,235,228,0.85)',
            }}
          >
            {totalCount > 0 && (
              <div className="w-3 h-[2px] rounded-full bg-ink/25" />
            )}
          </div>
        </div>
      </button>
    </div>
  );
}
