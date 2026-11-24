'use client';

/**
 * Theme switching.
 *
 * The choice is stored in `localStorage` and applied by setting `data-theme`
 * on `<html>`. Everything else - every colour, border and shadow - is a CSS
 * variable, so applying a theme is one attribute and no re-render.
 */

export type ThemeName = 'dark' | 'light' | 'system';

/** The themes the picker offers. */
export const THEMES: Array<{ id: ThemeName; label: string }> = [
  { id: 'dark', label: 'Dark' },
  { id: 'light', label: 'Light' },
  { id: 'system', label: 'System' },
];

export const THEME_STORAGE_KEY = 'qrc-theme';

/**
 * The script that runs before the first paint.
 *
 * Without it the page would render in the default theme and then jump to the
 * stored one, which is exactly the flicker a theme switcher must not have.
 */
export const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem('${THEME_STORAGE_KEY}');var t=(s==='light'||s==='dark')?s:(window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark');document.documentElement.setAttribute('data-theme',t);document.documentElement.style.colorScheme=t;}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

/** The theme that is actually on screen right now. */
export function resolveTheme(name: ThemeName): 'dark' | 'light' {
  if (name === 'system') {
    if (typeof window === 'undefined') return 'dark';
    return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  }
  return name;
}

/** Apply a theme to the document and remember it. */
export function applyTheme(name: ThemeName): void {
  const resolved = resolveTheme(name);
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.style.colorScheme = resolved;
  try {
    localStorage.setItem(THEME_STORAGE_KEY, name);
  } catch {
    /* Private browsing: the theme still applies for this page view. */
  }
}

/** The theme the visitor chose, or `system` if they never chose. */
export function readStoredTheme(): ThemeName {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === 'dark' || stored === 'light' || stored === 'system') return stored;
  } catch {
    /* ignore */
  }
  return 'system';
}
