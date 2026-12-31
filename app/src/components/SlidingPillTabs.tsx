import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface SlidingPillOption<T extends string> {
  id: T;
  label: React.ReactNode;
  ariaLabel?: string;
}

interface SlidingPillTabsProps<T extends string> {
  options: Array<SlidingPillOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  tone?: 'navy' | 'surface';
  buttonClassName?: string;
}

/**
 * Tactile spring-damped sliding segmented pill control.
 * Measures active button geometry dynamically so variable-width CJK labels glide seamlessly.
 */
export function SlidingPillTabs<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  tone = 'surface',
  buttonClassName = 'px-2.5 py-1 text-[11.5px]',
}: SlidingPillTabsProps<T>) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [thumb, setThumb] = useState<{ left: number; width: number; ready: boolean }>({
    left: 0,
    width: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const activeBtn = buttonRefs.current[value];
    if (!activeBtn) return;
    setThumb({
      left: activeBtn.offsetLeft,
      width: activeBtn.offsetWidth,
      ready: true,
    });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measure());
    observer.observe(container);
    return () => observer.disconnect();
  }, [measure]);

  const thumbClass =
    tone === 'navy'
      ? 'chip-navy shadow-xs'
      : 'bg-white shadow-xs';

  const activeTextClass = tone === 'navy' ? 'text-ink font-medium' : 'text-ink font-medium';

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label={ariaLabel}
      className="relative inline-flex items-center p-0.5 rounded-full bg-white/50 border border-white/75"
    >
      {/* Animated Sliding Thumb */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-0.5 bottom-0.5 left-0 rounded-full motion-reduce:transition-none ${thumbClass}`}
        style={{
          width: `${thumb.width}px`,
          transform: `translate3d(${thumb.left}px, 0, 0)`,
          opacity: thumb.ready ? 1 : 0,
          transition: thumb.ready
            ? 'transform 280ms cubic-bezier(0.22, 1, 0.36, 1), width 280ms cubic-bezier(0.22, 1, 0.36, 1), opacity 150ms ease'
            : 'none',
          willChange: 'transform, width',
        }}
      />

      {options.map((opt) => {
        const active = opt.id === value;
        return (
          <button
            key={opt.id}
            ref={(el) => {
              buttonRefs.current[opt.id] = el;
            }}
            type="button"
            aria-label={opt.ariaLabel}
            aria-pressed={active}
            onClick={() => onChange(opt.id)}
            className={`relative z-10 inline-flex items-center justify-center gap-1 rounded-full whitespace-nowrap transition-colors duration-200 ${buttonClassName} ${
              active ? activeTextClass : 'text-muted hover:text-ink'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
