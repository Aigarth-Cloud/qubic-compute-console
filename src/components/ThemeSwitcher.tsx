'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';

import {
  THEMES,
  applyTheme,
  readStoredTheme,
  resolveTheme,
  type ThemeName,
} from '@/lib/client/theme';

/**
 * The theme picker.
 *
 * Three choices, not two: "System" follows the operating system, which is the
 * right default on a laptop that travels between a bright office and a dark
 * desk. The pick is remembered in `localStorage` and applied by setting
 * `data-theme` on <html>, so switching never re-renders the page.
 */

const ICONS: Record<ThemeName, ReactNode> = {
  dark: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </svg>
  ),
  light: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="4.2" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.2 5.2l1.6 1.6M17.2 17.2l1.6 1.6M18.8 5.2l-1.6 1.6M6.8 17.2l-1.6 1.6"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  ),
  system: (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="2.8" y="4" width="18.4" height="12.4" rx="1.6" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8.5 20h7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  ),
};

const LABELS: Record<ThemeName, string> = {
  dark: 'Dark',
  light: 'Light',
  system: 'System',
};

export function ThemeSwitcher({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useState<ThemeName>('system');

  /**
   * The init script in the document head has already painted the right
   * theme. Reading the stored choice here only tells the picker which button
   * to mark as active.
   */
  useEffect(() => {
    setTheme(readStoredTheme());
  }, []);

  /**
   * In "System" mode the page follows the OS, so the browser changing its
   * appearance has to repaint the page too. In the other two modes it must
   * not.
   */
  useEffect(() => {
    if (theme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: light)');
    const onChange = () => applyTheme('system');
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, [theme]);

  const choose = useCallback((next: ThemeName) => {
    setTheme(next);
    applyTheme(next);
  }, []);

  return (
    <div
      role="radiogroup"
      aria-label="Colour theme"
      className={`flex items-center gap-0.5 rounded-lg border border-ink-700 bg-ink-900/60 p-0.5 ${className}`}
    >
      {THEMES.map((option) => {
        const active = theme === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={active}
            title={`${LABELS[option.id]} theme`}
            onClick={() => choose(option.id)}
            className={`flex h-7 w-7 items-center justify-center rounded-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-500 ${
              active
                ? 'bg-accent-500/15 text-accent-400 ring-1 ring-inset ring-accent-500/35'
                : 'text-ink-400 hover:bg-ink-800 hover:text-ink-200'
            }`}
          >
            {ICONS[option.id]}
            <span className="sr-only">{LABELS[option.id]}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The theme actually on screen, for the rare component that needs to draw
 * something that CSS cannot reach (an SVG computed from a colour).
 */
export function useResolvedTheme(): 'dark' | 'light' {
  const [resolved, setResolved] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const update = () => setResolved(resolveTheme(readStoredTheme()));
    update();
    const query = window.matchMedia('(prefers-color-scheme: light)');
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);

  return resolved;
}
