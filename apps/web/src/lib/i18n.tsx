import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';
import { translateUi, type SupportedLocale } from '@coffee/shared';
import { setClientLocale } from './apiClient.js';
import {
  disableKhmerDomTranslation,
  enableKhmerDomTranslation
} from './khmerDomTranslator.js';

const LOCALE_STORAGE_KEY = 'kampot_saas_locale';

interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
  toggleLocale: () => void;
  t: (key: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

function readInitialLocale(): SupportedLocale {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = window.localStorage.getItem(LOCALE_STORAGE_KEY);
    if (saved === 'kh' || saved === 'km') {
      if (saved === 'km') {
        window.localStorage.setItem(LOCALE_STORAGE_KEY, 'kh');
      }
      return 'kh';
    }
    if (saved === 'en') {
      return 'en';
    }
  } catch {
    // Ignore storage access errors in constrained WebViews.
  }
  return 'en';
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<SupportedLocale>(() => readInitialLocale());

  const setLocale = useCallback((next: SupportedLocale) => {
    setLocaleState(next);
    setClientLocale(next);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = next;
    }
    try {
      window.localStorage.setItem(LOCALE_STORAGE_KEY, next);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  useEffect(() => {
    setClientLocale(locale);
    if (typeof document !== 'undefined') {
      document.documentElement.lang = locale;
    }
    if (locale === 'kh') {
      enableKhmerDomTranslation();
    } else {
      disableKhmerDomTranslation();
    }
    return () => {
      if (locale === 'kh') {
        disableKhmerDomTranslation();
      }
    };
  }, [locale]);

  const toggleLocale = useCallback(() => {
    setLocale(locale === 'en' ? 'kh' : 'en');
  }, [locale, setLocale]);

  const t = useCallback((key: string) => translateUi(locale, key), [locale]);

  const value = useMemo(
    () => ({
      locale,
      setLocale,
      toggleLocale,
      t
    }),
    [locale, setLocale, toggleLocale, t]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: 'en',
      setLocale: () => {},
      toggleLocale: () => {},
      t: (key: string) => translateUi('en', key)
    };
  }
  return ctx;
}
