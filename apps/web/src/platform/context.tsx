import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from 'react';
import { detectPlatformKind } from './detect.js';
import { createTelegramAdapter } from './telegram.js';
import type { AppearanceScheme, PlatformAdapter, SafeAreaInsets } from './types.js';
import { createWebAdapter } from './web.js';

interface PlatformContextValue {
  adapter: PlatformAdapter;
  isTelegram: boolean;
  colorScheme: AppearanceScheme;
  safeArea: SafeAreaInsets;
}

const PlatformContext = createContext<PlatformContextValue | null>(null);

export function PlatformProvider({
  children,
  overrideAdapter
}: {
  children: ReactNode;
  overrideAdapter?: PlatformAdapter;
}) {
  const adapter = useMemo<PlatformAdapter>(() => {
    if (overrideAdapter) {
      return overrideAdapter;
    }
    return detectPlatformKind() === 'telegram' ? createTelegramAdapter() : createWebAdapter();
  }, [overrideAdapter]);

  const [colorScheme, setColorScheme] = useState<AppearanceScheme>(() =>
    adapter.getColorScheme()
  );
  const [safeArea, setSafeArea] = useState<SafeAreaInsets>(() => adapter.getSafeAreaInsets());

  useEffect(() => {
    adapter.ready();
    setColorScheme(adapter.getColorScheme());
    setSafeArea(adapter.getSafeAreaInsets());

    const raf =
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => {
            setSafeArea(adapter.getSafeAreaInsets());
          })
        : null;

    const unsubColor = adapter.subscribeColorScheme(setColorScheme);
    const unsubSafe = adapter.subscribeSafeArea(setSafeArea);
    return () => {
      if (raf !== null) {
        window.cancelAnimationFrame(raf);
      }
      unsubColor();
      unsubSafe();
    };
  }, [adapter]);

  useEffect(() => {
    document.documentElement.dataset.theme = colorScheme;
    adapter.syncChromeColors(colorScheme === 'dark' ? '#151C18' : '#F9FAF8');
  }, [adapter, colorScheme]);

  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--tg-safe-top', `${safeArea.top}px`);
    root.setProperty('--tg-safe-bottom', `${safeArea.bottom}px`);
    root.setProperty('--tg-safe-left', `${safeArea.left}px`);
    root.setProperty('--tg-safe-right', `${safeArea.right}px`);
    root.setProperty('--tg-content-safe-top', `${safeArea.contentTop ?? 0}px`);
    root.setProperty('--tg-content-safe-bottom', `${safeArea.contentBottom ?? 0}px`);
  }, [safeArea]);

  const value = useMemo<PlatformContextValue>(
    () => ({
      adapter,
      isTelegram: adapter.kind === 'telegram',
      colorScheme,
      safeArea
    }),
    [adapter, colorScheme, safeArea]
  );

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
}

export function usePlatform(): PlatformContextValue {
  const ctx = useContext(PlatformContext);
  if (!ctx) {
    throw new Error('usePlatform must be used within a PlatformProvider');
  }
  return ctx;
}

export function usePlatformBackButton(visible: boolean, onBack: () => void): void {
  const { adapter } = usePlatform();
  const callbackRef = useRef(onBack);
  callbackRef.current = onBack;

  useEffect(() => {
    if (!visible) {
      return adapter.setBackButton(false);
    }
    const handler = () => callbackRef.current();
    return adapter.setBackButton(true, handler);
  }, [adapter, visible]);
}
