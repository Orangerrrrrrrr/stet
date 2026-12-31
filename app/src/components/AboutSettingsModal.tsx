import { useEffect, useState } from 'react';
import { Monitor, Moon, Play, ShieldCheck, Sun, X } from 'lucide-react';
import {
  AppPreferences,
  DraftFontFamily,
  DraftLineHeight,
  FONT_SIZE_OPTIONS,
  LINE_HEIGHT_MAP,
  ThemePreference,
} from '../utils/appPrefs';
import { useAnimatedPresence } from '../utils/useAnimatedPresence';

interface AboutSettingsModalProps {
  open: boolean;
  prefs: AppPreferences;
  effectiveTheme: 'light' | 'dark';
  onChangePrefs: (next: AppPreferences) => void;
  onReplaySplash: () => void;
  onClose: () => void;
}

export function AboutSettingsModal({
  open,
  prefs,
  effectiveTheme,
  onChangePrefs,
  onReplaySplash,
  onClose,
}: AboutSettingsModalProps) {
  const [tab, setTab] = useState<'settings' | 'about'>('settings');
  const { rendered, exiting } = useAnimatedPresence(open, 220);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!rendered) return null;

  const isDark = effectiveTheme === 'dark';

  return (
    <div className="titlebar-no-drag fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div
        className={`titlebar-no-drag fixed inset-0 backdrop-blur-[5px] ${
          exiting ? 'animate-scrim-out pointer-events-none' : 'animate-scrim-in pointer-events-auto'
        }`}
        style={{ backgroundColor: 'var(--scrim-bg)' }}
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-label="Stet 更多设置与制作人声明"
        className={`titlebar-no-drag relative z-10 w-full max-w-[460px] liquid-glass-drawer rounded-[28px] overflow-hidden ${
          exiting ? 'animate-modal-out pointer-events-none' : 'animate-modal-in pointer-events-auto'
        }`}
      >
        {/* Header with Segmented Tabs */}
        <div className="px-5 pt-4 pb-3 border-b border-hairline flex items-center justify-between gap-3">
          <div className="inline-flex p-1 rounded-full bg-ink/[0.06] border border-hairline">
            <button
              onClick={() => setTab('settings')}
              className={`px-3.5 py-1 text-[12px] rounded-full transition-all ${
                tab === 'settings'
                  ? 'bg-white text-ink font-medium shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              更多设置
            </button>
            <button
              onClick={() => setTab('about')}
              className={`px-3.5 py-1 text-[12px] rounded-full transition-all ${
                tab === 'about'
                  ? 'bg-white text-ink font-medium shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              制作人声明
            </button>
          </div>

          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted hover:text-ink hover:bg-white/60 transition-colors"
            aria-label="关闭窗口"
          >
            <X className="w-4 h-4" strokeWidth={1.8} />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 max-h-[75vh] overflow-y-auto editorial-scroll">
          {tab === 'settings' ? (
            <div className="space-y-5">
              {/* Theme Switcher */}
              <div>
                <div className="text-[12px] font-medium text-ink-secondary mb-2">
                  外观主题
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'light', label: '浅色晨光', icon: Sun },
                      { id: 'dark', label: '烟熏深色', icon: Moon },
                      { id: 'system', label: '跟随系统', icon: Monitor },
                    ] as Array<{ id: ThemePreference; label: string; icon: typeof Sun }>
                  ).map(({ id, label, icon: Icon }) => {
                    const active = prefs.theme === id;
                    return (
                      <button
                        key={id}
                        onClick={() => onChangePrefs({ ...prefs, theme: id })}
                        className={`flex flex-col items-center gap-1.5 py-3 px-2 rounded-2xl border text-[12px] transition-all ${
                          active
                            ? 'chip-navy font-semibold shadow-xs'
                            : 'bg-white/50 hover:bg-white/80 border-hairline text-ink-secondary'
                        }`}
                      >
                        <Icon className="w-4 h-4" strokeWidth={1.8} />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Font Size */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[12px] font-medium text-ink-secondary">
                    稿纸正文字号
                  </span>
                  <span className="font-mono text-[11px] text-muted tabular-nums">
                    {prefs.fontSize}px
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-ink/[0.05] border border-hairline">
                  {FONT_SIZE_OPTIONS.map((opt) => {
                    const active = prefs.fontSize === opt.value;
                    return (
                      <button
                        key={opt.value}
                        onClick={() =>
                          onChangePrefs({ ...prefs, fontSize: opt.value })
                        }
                        className={`py-1.5 text-[12px] rounded-xl transition-all ${
                          active
                            ? 'bg-white text-ink font-semibold shadow-xs'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Font Family */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-[12px] font-medium text-ink-secondary mb-2">
                    正文字体
                  </div>
                  <div className="grid grid-cols-2 gap-1 p-1 rounded-2xl bg-ink/[0.05] border border-hairline">
                    {(
                      [
                        { id: 'serif', label: '衬线体' },
                        { id: 'sans', label: '无衬线' },
                      ] as Array<{ id: DraftFontFamily; label: string }>
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        onClick={() =>
                          onChangePrefs({ ...prefs, fontFamily: opt.id })
                        }
                        className={`py-1.5 text-[12px] rounded-xl transition-all ${
                          prefs.fontFamily === opt.id
                            ? 'bg-white text-ink font-semibold shadow-xs'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Line Height */}
                <div>
                  <div className="text-[12px] font-medium text-ink-secondary mb-2">
                    稿纸行距
                  </div>
                  <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-ink/[0.05] border border-hairline">
                    {(
                      Object.keys(LINE_HEIGHT_MAP) as DraftLineHeight[]
                    ).map((key) => (
                      <button
                        key={key}
                        onClick={() =>
                          onChangePrefs({ ...prefs, lineHeight: key })
                        }
                        className={`py-1.5 text-[12px] rounded-xl transition-all ${
                          prefs.lineHeight === key
                            ? 'bg-white text-ink font-semibold shadow-xs'
                            : 'text-muted hover:text-ink'
                        }`}
                      >
                        {LINE_HEIGHT_MAP[key].label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Live Preview Line */}
              <div className="rounded-2xl p-3.5 bg-ink/[0.04] border border-hairline">
                <div className="text-[11px] text-muted mb-1">实时排版预览</div>
                <p
                  className="text-ink"
                  style={{
                    fontSize: `${prefs.fontSize}px`,
                    lineHeight: LINE_HEIGHT_MAP[prefs.lineHeight].value,
                    fontFamily:
                      prefs.fontFamily === 'serif'
                        ? '"Newsreader", "Noto Serif SC", "Songti SC", Georgia, serif'
                        : '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", "Noto Sans SC", sans-serif',
                  }}
                >
                  深度报道始于克制的核查，每一处引用都应经得起原文回溯。
                </p>
              </div>

              {/* Splash Toggle & Replay */}
              <div className="flex items-center justify-between gap-3 pt-2 border-t border-hairline">
                <label className="flex items-center gap-2.5 cursor-pointer text-[12.5px] text-ink">
                  <input
                    type="checkbox"
                    checked={prefs.splashEnabled}
                    onChange={(e) =>
                      onChangePrefs({
                        ...prefs,
                        splashEnabled: e.target.checked,
                      })
                    }
                    className="accent-[#1D4E89] w-4 h-4 rounded"
                  />
                  <span>启动时播放 S 书写开启动画</span>
                </label>

                <button
                  onClick={() => {
                    onClose();
                    window.setTimeout(onReplaySplash, 160);
                  }}
                  className="inline-flex items-center gap-1 text-[12px] font-medium px-3 py-1.5 rounded-full chip-navy hover:opacity-90 transition-opacity shrink-0"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>立即重播</span>
                </button>
              </div>
            </div>
          ) : (
            /* About & Producer Statement */
            <div className="flex flex-col items-center text-center space-y-4 py-2">
              <div
                className="w-[72px] h-[72px] rounded-[20px] flex items-center justify-center shadow-glass-md"
                style={{
                  background: isDark
                    ? 'linear-gradient(145deg, rgba(42,48,62,0.8) 0%, rgba(22,26,35,0.92) 100%)'
                    : 'linear-gradient(145deg, #FDF8F2 0%, #F2EFEA 50%, #DCE8F5 100%)',
                  border: isDark
                    ? '1.5px solid rgba(255,255,255,0.18)'
                    : '1.5px solid rgba(255,255,255,0.95)',
                }}
              >
                <svg width="56" height="56" viewBox="0 0 128 128" fill="none">
                  <path
                    d="M 72.7 37.2 C 69.2 31.8 63.6 29.0 56.5 29.0 C 46.0 29.0 39.0 34.9 39.0 42.8 C 39.0 50.7 45.4 54.7 56.5 57.5 C 67.6 60.3 74.4 64.4 74.4 72.6 C 74.4 80.8 67.2 86.8 56.5 86.8 C 49.0 86.8 43.0 83.9 39.4 78.4"
                    stroke={isDark ? '#EFECE6' : '#1D1D1F'}
                    strokeWidth="8.5"
                    strokeLinecap="round"
                  />
                  <circle
                    cx="89.6"
                    cy="84.4"
                    r="6.6"
                    fill={isDark ? '#EC6D5C' : '#C93B2B'}
                  />
                  <circle
                    cx="47.5"
                    cy="105"
                    r="2.9"
                    fill={isDark ? '#8DB8E8' : '#1D4E89'}
                    fillOpacity="0.5"
                  />
                  <circle
                    cx="64"
                    cy="105"
                    r="2.9"
                    fill={isDark ? '#8DB8E8' : '#1D4E89'}
                    fillOpacity="0.9"
                  />
                  <circle
                    cx="80.5"
                    cy="105"
                    r="2.9"
                    fill={isDark ? '#8DB8E8' : '#1D4E89'}
                    fillOpacity="0.5"
                  />
                </svg>
              </div>

              <div>
                <h2 className="font-serif italic text-[26px] font-semibold text-ink leading-none">
                  Stet<span className="text-cinnabar">.</span>
                </h2>
                <div className="mt-1.5 flex items-center justify-center gap-2">
                  <span className="text-[12.5px] text-muted">
                    深度报道双轨审校台
                  </span>
                  <span className="font-mono text-[10.5px] px-2 py-0.5 rounded-full chip-neutral">
                    v0.4.0
                  </span>
                </div>
              </div>

              <div className="w-full rounded-2xl p-4 bg-ink/[0.04] border border-hairline text-left space-y-2.5 text-[12.5px] leading-relaxed text-ink-secondary">
                <div className="flex items-center justify-between border-b border-hairline pb-2">
                  <span className="text-muted">制作人</span>
                  <span className="font-semibold text-ink">W1cheng</span>
                </div>
                <p>
                  <strong className="text-ink font-medium">Stet</strong> 取自传统报刊校对符号「照原样保留」。工具结合纯代码直接引语比对、双层逐字子串校验与隔离式红队审稿，将最终判断权交还给写作者与编辑。
                </p>
              </div>

              <div className="w-full flex items-start gap-2.5 text-left text-[11.5px] text-muted rounded-2xl chip-sage p-3">
                <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5 text-sage" strokeWidth={1.8} />
                <p className="leading-relaxed">
                  本地优先隐私声明：全部项目、稿件、原始资料与审校记录仅保存于本机；桌面端 API 密钥经系统 safeStorage 加密存储。
                </p>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
