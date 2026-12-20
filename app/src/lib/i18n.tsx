import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import idDict from '@/i18n/id.json';
import enDict from '@/i18n/en.json';

export type Locale = 'id' | 'en';

type DictNode = string | { [key: string]: DictNode };

const DICTIONARIES: Record<Locale, Record<string, DictNode>> = {
  id: idDict as unknown as Record<string, DictNode>,
  en: enDict as unknown as Record<string, DictNode>,
};

const LANG_STORAGE_KEY = 'lessfile.lang';

function resolveNestedKey(dict: Record<string, DictNode>, path: string): string | null {
  const parts = path.split('.');
  let cur: DictNode | undefined = dict;
  for (const part of parts) {
    if (!cur || typeof cur === 'string') return null;
    cur = cur[part];
  }
  return typeof cur === 'string' ? cur : null;
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const v = params[key];
    return v !== undefined && v !== null ? String(v) : `{${key}}`;
  });
}

function detectInitialLocale(): Locale {
  if (typeof window !== 'undefined') {
    try {
      const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (stored === 'en' || stored === 'id') return stored;
    } catch {
      // Ignore storage read issues
    }
  }
  return 'id';
}

export interface I18nContextValue {
  locale: Locale;
  setLocale: (next: Locale) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  tc: (rawText: string) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(detectInitialLocale);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('lang', locale);
    }
  }, [locale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('lang', next);
    }
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // Ignore storage write issues
    }
  }, []);

  const t = useCallback(
    (key: string, params?: Record<string, string | number>): string => {
      const found =
        resolveNestedKey(DICTIONARIES[locale], key) ?? resolveNestedKey(DICTIONARIES.id, key);
      if (found === null) return key;
      return interpolate(found, params);
    },
    [locale],
  );

  const tc = useCallback(
    (rawText: string): string => {
      if (!rawText) return '';
      const trimmed = rawText.trim();
      const contentDict = DICTIONARIES[locale].content;
      if (contentDict && typeof contentDict === 'object') {
        const direct = contentDict[trimmed];
        if (typeof direct === 'string') return direct;
      }
      if (trimmed.includes(' · ')) {
        return trimmed
          .split(' · ')
          .map((part) => {
            const c = DICTIONARIES[locale].content;
            const hit = c && typeof c === 'object' ? c[part.trim()] : undefined;
            return typeof hit === 'string' ? hit : part;
          })
          .join(' · ');
      }
      return rawText;
    },
    [locale],
  );

  const value = useMemo(() => ({ locale, setLocale, t, tc }), [locale, setLocale, t, tc]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
}
