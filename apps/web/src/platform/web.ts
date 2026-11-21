import type { AppearanceScheme, PlatformAdapter } from './types.js';

function getBrowserColorScheme(): AppearanceScheme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'light';
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function createWebAdapter(): PlatformAdapter {
  return {
    kind: 'web',
    initData: '',

    ready() {
      // No-op in standard browsers.
    },

    getColorScheme() {
      return getBrowserColorScheme();
    },

    subscribeColorScheme(callback) {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return () => {};
      }
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const handler = (e: MediaQueryListEvent) => {
        callback(e.matches ? 'dark' : 'light');
      };
      mq.addEventListener('change', handler);
      return () => {
        mq.removeEventListener('change', handler);
      };
    },

    syncChromeColors(backgroundHex: string) {
      if (typeof document === 'undefined') {
        return;
      }
      let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
      if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'theme-color';
        document.head.appendChild(meta);
      }
      meta.content = backgroundHex;
    },

    getSafeAreaInsets() {
      return { top: 0, bottom: 0, left: 0, right: 0 };
    },

    subscribeSafeArea() {
      return () => {};
    },

    setBackButton() {
      return () => {};
    },

    openExternalLink(url: string) {
      window.open(url, '_blank', 'noopener,noreferrer');
    },

    async requestWriteAccess() {
      return false;
    },

    async requestContact() {
      return { shared: false };
    },

    triggerHaptic() {
      // No-op on standard desktop/web browsers.
    }
  };
}
