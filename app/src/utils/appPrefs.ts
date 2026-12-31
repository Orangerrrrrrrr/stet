export type ThemePreference = 'light' | 'dark' | 'system';
export type DraftFontSize = 15 | 16.5 | 18.5 | 20;
export type DraftFontFamily = 'serif' | 'sans';
export type DraftLineHeight = 'compact' | 'normal' | 'relaxed';

export interface AppPreferences {
  theme: ThemePreference;
  fontSize: DraftFontSize;
  fontFamily: DraftFontFamily;
  lineHeight: DraftLineHeight;
  splashEnabled: boolean;
}

export const DEFAULT_APP_PREFS: AppPreferences = {
  theme: 'light',
  fontSize: 16.5,
  fontFamily: 'serif',
  lineHeight: 'normal',
  splashEnabled: true,
};

export const FONT_SIZE_OPTIONS: Array<{ value: DraftFontSize; label: string }> = [
  { value: 15, label: '紧凑' },
  { value: 16.5, label: '标准' },
  { value: 18.5, label: '舒适' },
  { value: 20, label: '大字' },
];

export const LINE_HEIGHT_MAP: Record<DraftLineHeight, { value: string; label: string }> = {
  compact: { value: '1.78', label: '紧凑' },
  normal: { value: '2.05', label: '标准' },
  relaxed: { value: '2.35', label: '宽松' },
};

const PREFS_STORAGE_KEY = 'stet_v033_app_prefs';

export function loadAppPreferences(): AppPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_APP_PREFS;
    const parsed = JSON.parse(raw) as Partial<AppPreferences>;
    return {
      theme:
        parsed.theme === 'dark' || parsed.theme === 'system' || parsed.theme === 'light'
          ? parsed.theme
          : DEFAULT_APP_PREFS.theme,
      fontSize:
        parsed.fontSize === 15 ||
        parsed.fontSize === 16.5 ||
        parsed.fontSize === 18.5 ||
        parsed.fontSize === 20
          ? parsed.fontSize
          : DEFAULT_APP_PREFS.fontSize,
      fontFamily: parsed.fontFamily === 'sans' ? 'sans' : 'serif',
      lineHeight:
        parsed.lineHeight === 'compact' ||
        parsed.lineHeight === 'relaxed' ||
        parsed.lineHeight === 'normal'
          ? parsed.lineHeight
          : 'normal',
      splashEnabled:
        typeof parsed.splashEnabled === 'boolean' ? parsed.splashEnabled : true,
    };
  } catch {
    return DEFAULT_APP_PREFS;
  }
}

export function saveAppPreferences(prefs: AppPreferences): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export function resolveEffectiveTheme(pref: ThemePreference): 'light' | 'dark' {
  if (pref === 'dark') return 'dark';
  if (pref === 'light') return 'light';
  if (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}
