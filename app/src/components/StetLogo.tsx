import { StetWordmark } from './StetBrandMark';

interface StetLogoProps {
  className?: string;
  onDoubleClick?: () => void;
}

/**
 * Stet In-App Brand Wordmark — Handwritten editorial "Stet" SVG path + three cinnabar Stet dots
 * finished in Neutral Translucent Liquid Glass. Double-click to open About & Preferences.
 */
export function StetLogo({ className = '', onDoubleClick }: StetLogoProps) {
  return (
    <button
      type="button"
      onDoubleClick={onDoubleClick}
      className={`inline-flex items-center justify-center px-3 h-[42px] rounded-[15px] liquid-glass-pill select-none cursor-pointer transition-transform active:scale-[0.97] hover:scale-[1.02] ${className}`}
      title="双击查看制作人声明与更多设置"
      aria-label="Stet（双击打开制作人声明与更多设置）"
    >
      <StetWordmark height={34} theme="css" />
    </button>
  );
}
