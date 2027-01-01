import { useEffect, useState } from 'react';
import { StetIconMark, StetWordmark } from './StetBrandMark';

interface LaunchSplashProps {
  theme: 'light' | 'dark';
  onComplete: () => void;
}

/**
 * Stet Launch Splash — opens with the three ink strokes interlocked as a golden-ratio square "S",
 * glides them apart along their exact seams into editorial quotation brackets 「 」 + strike bar —,
 * then pops in the three cinnabar Stet retention dots and handwritten "Stet" wordmark.
 *
 * NOTE: Do NOT apply `.morning-silk-canvas` here because its unlayered `position: relative`
 * overrides Tailwind's `fixed` layer. Use inline `position: fixed; inset: 0` cleanly.
 */
export function LaunchSplash({ theme, onComplete }: LaunchSplashProps) {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      const t = window.setTimeout(onComplete, 260);
      return () => window.clearTimeout(t);
    }

    const exitTimer = window.setTimeout(() => {
      setExiting(true);
    }, 1860);

    const doneTimer = window.setTimeout(() => {
      onComplete();
    }, 2300);

    return () => {
      window.clearTimeout(exitTimer);
      window.clearTimeout(doneTimer);
    };
  }, [onComplete]);

  const isDark = theme === 'dark';

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 120,
        backgroundColor: 'var(--canvas-bg)',
        overflow: 'hidden',
      }}
      className={`flex flex-col items-center justify-center select-none ${
        exiting ? 'animate-splash-exit pointer-events-none' : ''
      }`}
      aria-label="Stet 启动中"
    >
      {/* Matching Silk Ambient Light Field */}
      <div
        aria-hidden="true"
        className="silk-ambient-layer"
        style={{ position: 'absolute', inset: '-8%' }}
      />

      <div className="relative z-10 flex flex-col items-center gap-5">
        {/* Neutral Frosted Matte Glass Squircle Stage */}
        <div
          className="w-[120px] h-[120px] rounded-[29px] flex items-center justify-center"
          style={{
            background: isDark
              ? 'linear-gradient(180deg, rgba(39,42,50,0.88) 0%, rgba(23,25,31,0.92) 100%)'
              : 'linear-gradient(180deg, rgba(246,246,244,0.92) 0%, rgba(234,234,231,0.88) 100%)',
            backdropFilter: 'blur(32px) saturate(140%)',
            WebkitBackdropFilter: 'blur(32px) saturate(140%)',
            border: isDark
              ? '1.5px solid rgba(255,255,255,0.18)'
              : '1.5px solid rgba(255,255,255,0.94)',
            boxShadow: isDark
              ? '0 24px 60px -12px rgba(0,0,0,0.58), inset 0 1.5px 1px rgba(255,255,255,0.14)'
              : '0 24px 60px -14px rgba(29,29,31,0.16), inset 0 1.5px 1px rgba(255,255,255,0.98)',
          }}
        >
          <StetIconMark size={98} theme={theme} animated />
        </div>

        {/* Handwritten Wordmark + Whisper Subtitle */}
        <div
          className="flex flex-col items-center animate-splash-wordmark"
          style={{ animationDelay: '1160ms' }}
        >
          <StetWordmark height={36} theme={theme} />
          <div className="text-[11.5px] text-muted tracking-wide mt-0.5">
            严肃长文闭卷双轨审校台
          </div>
        </div>
      </div>
    </div>
  );
}
