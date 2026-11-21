import { getTelegramSdk, type TelegramWebAppSdk } from './detect.js';
import type { AppearanceScheme, PlatformAdapter, SafeAreaInsets } from './types.js';

function readInsets(tg: TelegramWebAppSdk | undefined): SafeAreaInsets {
  const sys = tg?.safeAreaInset;
  const content = tg?.contentSafeAreaInset;
  return {
    top: (sys?.top ?? 0) + (content?.top ?? 0),
    bottom: (sys?.bottom ?? 0) + (content?.bottom ?? 0),
    left: (sys?.left ?? 0) + (content?.left ?? 0),
    right: (sys?.right ?? 0) + (content?.right ?? 0)
  };
}

export function createTelegramAdapter(): PlatformAdapter {
  const tg = getTelegramSdk();
  const initData = tg?.initData ?? '';

  return {
    kind: 'telegram',
    initData,

    ready() {
      try {
        tg?.ready?.();
        tg?.expand?.();
      } catch {
        // Ignore if client bridge method is unavailable.
      }
    },

    getColorScheme(): AppearanceScheme {
      return tg?.colorScheme === 'dark' ? 'dark' : 'light';
    },

    subscribeColorScheme(callback) {
      const handler = () => {
        callback(tg?.colorScheme === 'dark' ? 'dark' : 'light');
      };
      tg?.onEvent?.('themeChanged', handler);
      return () => {
        tg?.offEvent?.('themeChanged', handler);
      };
    },

    syncChromeColors(backgroundHex: string) {
      try {
        tg?.setHeaderColor?.(backgroundHex);
        tg?.setBackgroundColor?.(backgroundHex);
      } catch {
        // Older Telegram clients may reject custom hex chrome colors.
      }
    },

    getSafeAreaInsets() {
      return readInsets(tg);
    },

    subscribeSafeArea(callback) {
      const handler = () => {
        callback(readInsets(tg));
      };
      tg?.onEvent?.('safeAreaChanged', handler);
      tg?.onEvent?.('contentSafeAreaChanged', handler);
      tg?.onEvent?.('viewportChanged', handler);
      return () => {
        tg?.offEvent?.('safeAreaChanged', handler);
        tg?.offEvent?.('contentSafeAreaChanged', handler);
        tg?.offEvent?.('viewportChanged', handler);
      };
    },

    setBackButton(visible, onClick) {
      const bb = tg?.BackButton;
      if (!bb) {
        return () => {};
      }
      if (visible && onClick) {
        bb.onClick?.(onClick);
        bb.show?.();
        return () => {
          bb.offClick?.(onClick);
          bb.hide?.();
        };
      }
      bb.hide?.();
      return () => {};
    },

    openExternalLink(url: string) {
      if (tg?.openLink) {
        tg.openLink(url);
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
    },

    requestWriteAccess(): Promise<boolean> {
      return new Promise((resolve) => {
        if (!tg?.requestWriteAccess) {
          resolve(false);
          return;
        }
        try {
          tg.requestWriteAccess((granted) => resolve(Boolean(granted)));
        } catch {
          resolve(false);
        }
      });
    },

    requestContact(): Promise<{ shared: boolean; phoneNumber?: string }> {
      return new Promise((resolve) => {
        if (!tg?.requestContact) {
          resolve({ shared: false });
          return;
        }
        try {
          tg.requestContact((shared, response) => {
            const rawPhone = response?.responseUnsafe?.contact?.phone_number;
            const phoneNumber =
              typeof rawPhone === 'string' && rawPhone.trim().length > 0
                ? rawPhone.trim().startsWith('+')
                  ? rawPhone.trim()
                  : `+${rawPhone.trim()}`
                : undefined;
            resolve({ shared: Boolean(shared), phoneNumber });
          });
        } catch {
          resolve({ shared: false });
        }
      });
    },

    triggerHaptic(type) {
      try {
        if (type === 'light') {
          tg?.HapticFeedback?.impactOccurred?.('light');
        } else {
          tg?.HapticFeedback?.notificationOccurred?.(type);
        }
      } catch {
        // Ignore haptic bridge errors.
      }
    }
  };
}
