import type { PlatformKind } from './types.js';

export interface TelegramInsetBox {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
}

export interface TelegramWebAppSdk {
  initData?: string;
  colorScheme?: 'light' | 'dark';
  isExpanded?: boolean;
  isFullscreen?: boolean;
  viewportHeight?: number;
  viewportStableHeight?: number;
  safeAreaInset?: TelegramInsetBox;
  contentSafeAreaInset?: TelegramInsetBox;
  ready?: () => void;
  expand?: () => void;
  disableVerticalSwipes?: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  setBottomBarColor?: (color: string) => void;
  openLink?: (url: string) => void;
  requestWriteAccess?: (callback?: (granted: boolean) => void) => void;
  requestContact?: (
    callback?: (
      shared: boolean,
      response?: { responseUnsafe?: { contact?: { phone_number?: string } } }
    ) => void
  ) => void;
  onEvent?: (eventType: string, callback: () => void) => void;
  offEvent?: (eventType: string, callback: () => void) => void;
  BackButton?: {
    show?: () => void;
    hide?: () => void;
    onClick?: (cb: () => void) => void;
    offClick?: (cb: () => void) => void;
  };
  HapticFeedback?: {
    impactOccurred?: (style: 'light' | 'medium' | 'heavy') => void;
    notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
  };
}

export interface TelegramWindow extends Window {
  Telegram?: {
    WebApp?: TelegramWebAppSdk;
  };
}

/**
 * Only classify as 'telegram' when Telegram WebApp exists AND provides non-empty initData.
 * Standalone browsers (even with telegram-web-app.js script loaded) always resolve to 'web'.
 */
export function detectPlatformKind(
  win: TelegramWindow | undefined = typeof window !== 'undefined' ? (window as TelegramWindow) : undefined
): PlatformKind {
  const initData = win?.Telegram?.WebApp?.initData;
  if (typeof initData === 'string' && initData.trim().length > 0) {
    return 'telegram';
  }
  return 'web';
}

export function getTelegramSdk(
  win: TelegramWindow | undefined = typeof window !== 'undefined' ? (window as TelegramWindow) : undefined
): TelegramWebAppSdk | undefined {
  return win?.Telegram?.WebApp;
}
