export interface DesktopFetchResult {
  ok: boolean;
  status: number;
  text: string;
}

export interface DesktopSaveResult {
  canceled: boolean;
  filePath?: string;
}

export interface StetDesktopBridge {
  isElectron: true;
  platform: string;
  windowControls: {
    minimize: () => Promise<void>;
    toggleMaximize: () => Promise<boolean>;
    close: () => Promise<void>;
    isMaximized: () => Promise<boolean>;
    setBackgroundColor: (color: string) => Promise<void>;
    onMaximizedChange: (cb: (isMaximized: boolean) => void) => () => void;
  };
  llmFetch: (payload: {
    targetUrl: string;
    headers: Record<string, string>;
    body: unknown;
  }) => Promise<DesktopFetchResult>;
  saveFile: (options: {
    defaultName: string;
    content: string;
    filters?: Array<{ name: string; extensions: string[] }>;
  }) => Promise<DesktopSaveResult>;
  secrets: {
    save: (key: string, value: string) => Promise<{ ok: boolean; encrypted?: boolean }>;
    loadAll: () => Promise<Record<string, string>>;
  };
}

declare global {
  interface Window {
    stetDesktop?: StetDesktopBridge;
  }
}

export function getDesktopBridge(): StetDesktopBridge | null {
  if (typeof window !== 'undefined' && window.stetDesktop?.isElectron) {
    return window.stetDesktop;
  }
  return null;
}

export function isElectronDesktop(): boolean {
  return getDesktopBridge() !== null;
}
