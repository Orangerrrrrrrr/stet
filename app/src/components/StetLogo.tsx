interface StetLogoProps {
  className?: string;
  onDoubleClick?: () => void;
}

/**
 * Stet In-App Brand Wordmark — Scheme D (Editorial Italic Serif "Stet." + three retention dots)
 * finished in Translucent Liquid Glass. Double-click to open About & Preferences.
 */
export function StetLogo({ className = '', onDoubleClick }: StetLogoProps) {
  return (
    <button
      type="button"
      onDoubleClick={onDoubleClick}
      className={`inline-flex items-center justify-center px-3.5 h-[42px] rounded-[15px] liquid-glass-pill select-none cursor-pointer transition-transform active:scale-[0.97] hover:scale-[1.02] ${className}`}
      title="双击查看制作人声明与更多设置"
      aria-label="Stet（双击打开制作人声明与更多设置）"
    >
      <svg
        width="64"
        height="34"
        viewBox="0 0 78 44"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <text
          x="3"
          y="28"
          fill="var(--ink-primary)"
          fontFamily='"Newsreader", Georgia, "Times New Roman", "Songti SC", serif'
          fontSize="26"
          fontWeight="600"
          fontStyle="italic"
          letterSpacing="-0.5"
        >
          Stet
        </text>
        {/* Signature Cinnabar Proofreader Period */}
        <circle cx="64.5" cy="25.5" r="3.1" fill="var(--accent-cinnabar)" />
        {/* Proofreader's "Stet" three subtle retention dots */}
        <circle cx="11.5" cy="36.5" r="1.45" fill="var(--ink-primary)" fillOpacity="0.4" />
        <circle cx="18" cy="36.5" r="1.45" fill="var(--ink-primary)" fillOpacity="0.65" />
        <circle cx="24.5" cy="36.5" r="1.45" fill="var(--ink-primary)" fillOpacity="0.4" />
      </svg>
    </button>
  );
}
