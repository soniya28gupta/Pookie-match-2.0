import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { ThemeMode } from '../types';

interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: 'bright' | 'dark';
  setMode: (mode: ThemeMode, syncServer?: boolean) => void;
}

const STORAGE_KEY = 'pookiematch_theme';

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'system',
  resolvedTheme: 'bright',
  setMode: () => {},
});

function computeResolved(mode: ThemeMode): 'bright' | 'dark' {
  if (mode === 'dark') return 'dark';
  if (mode === 'bright') return 'bright';
  if (typeof window !== 'undefined' && window.matchMedia) {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'bright';
  }
  return 'bright';
}

function applyDomTheme(resolved: 'bright' | 'dark') {
  const root = document.documentElement;
  if (resolved === 'dark') {
    root.classList.add('dark');
    root.dataset.theme = 'dark';
  } else {
    root.classList.remove('dark');
    root.dataset.theme = 'bright';
  }
}

export function ThemeProvider({
  children,
  onPersistServer,
}: {
  children: React.ReactNode;
  onPersistServer?: (mode: ThemeMode) => void;
}) {
  const [mode, setModeState] = useState<ThemeMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'bright' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      // ignore
    }
    return 'system';
  });

  const [resolvedTheme, setResolvedTheme] = useState<'bright' | 'dark'>(() => computeResolved(mode));

  useEffect(() => {
    const resolved = computeResolved(mode);
    setResolvedTheme(resolved);
    applyDomTheme(resolved);
  }, [mode]);

  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      if (mode === 'system') {
        const next = mq.matches ? 'dark' : 'bright';
        setResolvedTheme(next);
        applyDomTheme(next);
      }
    };
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, [mode]);

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === 'bright' || e.newValue === 'dark' || e.newValue === 'system')) {
        setModeState(e.newValue);
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setMode = useCallback(
    (nextMode: ThemeMode, syncServer = true) => {
      setModeState(nextMode);
      try {
        localStorage.setItem(STORAGE_KEY, nextMode);
      } catch {
        // ignore
      }
      if (syncServer && onPersistServer) {
        onPersistServer(nextMode);
      }
    },
    [onPersistServer]
  );

  return (
    <ThemeContext.Provider value={{ mode, resolvedTheme, setMode }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  return useContext(ThemeContext);
}
