import { useEffect, useState } from 'react';

interface LaunchSplashProps {
  theme: 'light' | 'dark';
  onComplete: () => void;
}

/**
 * Stet Launch Splash — draws the optically balanced Golden-Ratio "S" stroke smoothly,
 * then pops in the signature cinnabar period and three retention dots to form the 1A Logo.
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
    }, 1820);

    const doneTimer = window.setTimeout(() => {
      onComplete();
    }, 2260);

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
        {/* Glass Squircle App Icon Stage */}
        <div
          className="w-[120px] h-[120px] rounded-[29px] flex items-center justify-center"
          style={{
            background: isDark
              ? 'linear-gradient(145deg, rgba(42,48,62,0.78) 0%, rgba(22,26,35,0.88) 100%)'
              : 'linear-gradient(145deg, rgba(253,248,242,0.9) 0%, rgba(220,232,245,0.84) 100%)',
            backdropFilter: 'blur(32px) saturate(210%)',
            WebkitBackdropFilter: 'blur(32px) saturate(210%)',
            border: isDark
              ? '1.5px solid rgba(255,255,255,0.18)'
              : '1.5px solid rgba(255,255,255,0.92)',
            boxShadow: isDark
              ? '0 24px 60px -12px rgba(0,0,0,0.55), inset 0 1.5px 1px rgba(255,255,255,0.16)'
              : '0 24px 60px -14px rgba(29,29,31,0.15), inset 0 1.5px 1px rgba(255,255,255,0.98)',
          }}
        >
          <svg
            width="96"
            height="96"
            viewBox="0 0 128 128"
            fill="none"
            xmlns="http://www.w3.org/2000/svg"
          >
            {/* Optically Balanced S — Normalized pathLength="100" for exact full-stroke draw */}
            <path
              pathLength={100}
              d="M 72.7 37.2 C 69.2 31.8 63.6 29.0 56.5 29.0 C 46.0 29.0 39.0 34.9 39.0 42.8 C 39.0 50.7 45.4 54.7 56.5 57.5 C 67.6 60.3 74.4 64.4 74.4 72.6 C 74.4 80.8 67.2 86.8 56.5 86.8 C 49.0 86.8 43.0 83.9 39.4 78.4"
              stroke={isDark ? '#EFECE6' : '#1D1D1F'}
              strokeWidth="8.5"
              strokeLinecap="round"
              className="animate-splash-draw-s"
            />

            {/* Signature Cinnabar Period — Pops in after S finishes writing */}
            <circle
              cx="89.6"
              cy="84.4"
              r="6.6"
              fill={isDark ? '#EC6D5C' : '#C93B2B'}
              className="animate-splash-dot-pop"
            />

            {/* Proofreader's Three Retention Dots */}
            <circle
              cx="47.5"
              cy="105"
              r="2.9"
              fill={isDark ? '#8DB8E8' : '#1D4E89'}
              fillOpacity={isDark ? '0.52' : '0.45'}
              className="animate-splash-subdot-1"
            />
            <circle
              cx="64"
              cy="105"
              r="2.9"
              fill={isDark ? '#8DB8E8' : '#1D4E89'}
              fillOpacity={isDark ? '0.92' : '0.85'}
              className="animate-splash-subdot-2"
            />
            <circle
              cx="80.5"
              cy="105"
              r="2.9"
              fill={isDark ? '#8DB8E8' : '#1D4E89'}
              fillOpacity={isDark ? '0.52' : '0.45'}
              className="animate-splash-subdot-3"
            />
          </svg>
        </div>

        {/* Whisper Wordmark */}
        <div
          className="text-center animate-splash-subdot-2"
          style={{ animationDelay: '1080ms' }}
        >
          <div className="font-serif italic text-[22px] font-semibold tracking-tight text-ink">
            Stet<span className="text-cinnabar">.</span>
          </div>
          <div className="text-[11.5px] text-muted tracking-wide mt-0.5">
            深度报道双轨审校台
          </div>
        </div>
      </div>
    </div>
  );
}
