import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export type AstryxTheme = 'Light' | 'Dark';

interface ThemeContextValue {
  theme: AstryxTheme;
  setTheme: (next: AstryxTheme) => void;
  toggleTheme: () => void;
}

const STORAGE_KEY = 'lessfile.theme';

const ThemeContext = createContext<ThemeContextValue | null>(null);

function detectInitialTheme(): AstryxTheme {
  if (typeof document !== 'undefined') {
    if (document.documentElement.getAttribute('data-astryx-colors') === 'Dark') {
      return 'Dark';
    }
  }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'Dark' || stored === 'dark') return 'Dark';
    if (stored === 'Light' || stored === 'light') return 'Light';
  } catch {
    // Ignore storage read issues
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'Dark';
  }
  return 'Light';
}

function applyThemeToDom(theme: AstryxTheme): void {
  if (typeof document === 'undefined') return;
  if (theme === 'Dark') {
    document.documentElement.setAttribute('data-astryx-colors', 'Dark');
  } else {
    document.documentElement.removeAttribute('data-astryx-colors');
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<AstryxTheme>(detectInitialTheme);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  const setTheme = useCallback((next: AstryxTheme) => {
    setThemeState(next);
    applyThemeToDom(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage write issues
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === 'Dark' ? 'Light' : 'Dark');
  }, [setTheme, theme]);

  const value = useMemo(
    () => ({ theme, setTheme, toggleTheme }),
    [theme, setTheme, toggleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
