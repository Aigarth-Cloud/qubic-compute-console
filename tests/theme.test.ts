import { afterEach, describe, expect, it } from 'vitest';

import {
  THEMES,
  THEME_INIT_SCRIPT,
  THEME_STORAGE_KEY,
  applyTheme,
  readStoredTheme,
  resolveTheme,
} from '@/lib/client/theme';

/**
 * The theme is the one piece of the interface that the browser owns, so the
 * tests here stub the two browser APIs the code touches: `matchMedia` (what
 * "system" means) and `localStorage` (what the visitor chose).
 */

interface FakeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
}

function stubStorage(initial: Record<string, string> = {}): FakeStorage {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}

function stubBrowser(options: { prefersLight?: boolean; storage?: FakeStorage } = {}) {
  const attributes: Record<string, string> = {};
  const style: Record<string, string> = {};

  (globalThis as Record<string, unknown>).window = {
    matchMedia: (query: string) => ({
      matches: options.prefersLight === true && query.includes('light'),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }),
  };

  (globalThis as Record<string, unknown>).document = {
    documentElement: {
      attributes,
      style,
      setAttribute: (name: string, value: string) => {
        attributes[name] = value;
      },
    },
  };

  if (options.storage) {
    (globalThis as Record<string, unknown>).localStorage = options.storage;
  }

  return { attributes, style };
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).window;
  delete (globalThis as Record<string, unknown>).document;
  delete (globalThis as Record<string, unknown>).localStorage;
});

describe('theme resolution', () => {
  it('uses the named theme when it is not "system"', () => {
    stubBrowser({ prefersLight: true });
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('light')).toBe('light');
  });

  it('follows the operating system in "system" mode', () => {
    stubBrowser({ prefersLight: true });
    expect(resolveTheme('system')).toBe('light');

    stubBrowser({ prefersLight: false });
    expect(resolveTheme('system')).toBe('dark');
  });

  it('falls back to dark when there is no browser to ask', () => {
    expect(resolveTheme('system')).toBe('dark');
  });

  it('offers dark, light and system', () => {
    expect(THEMES.map((t) => t.id)).toEqual(['dark', 'light', 'system']);
  });
});

describe('stored theme', () => {
  it('returns the theme the visitor chose', () => {
    stubBrowser({ storage: stubStorage({ [THEME_STORAGE_KEY]: 'light' }) });
    expect(readStoredTheme()).toBe('light');
  });

  it('returns "system" when nothing was chosen', () => {
    stubBrowser({ storage: stubStorage() });
    expect(readStoredTheme()).toBe('system');
  });

  it('ignores a stored value that is not a theme', () => {
    stubBrowser({ storage: stubStorage({ [THEME_STORAGE_KEY]: 'purple' }) });
    expect(readStoredTheme()).toBe('system');
  });
});

describe('applying a theme', () => {
  it('sets the attribute on the document and remembers the choice', () => {
    const storage = stubStorage();
    const { attributes, style } = stubBrowser({ storage });

    applyTheme('light');

    expect(attributes['data-theme']).toBe('light');
    expect(style.colorScheme).toBe('light');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('remembers "system" while showing the theme the OS asks for', () => {
    const storage = stubStorage();
    const { attributes } = stubBrowser({ storage, prefersLight: true });

    applyTheme('system');

    expect(attributes['data-theme']).toBe('light');
    expect(storage.getItem(THEME_STORAGE_KEY)).toBe('system');
  });
});

describe('the first-paint script', () => {
  it('reads the stored theme and writes it to the document', () => {
    expect(THEME_INIT_SCRIPT).toContain(THEME_STORAGE_KEY);
    expect(THEME_INIT_SCRIPT).toContain('data-theme');
    expect(THEME_INIT_SCRIPT).toContain('prefers-color-scheme');
  });

  it('does not blow up when the browser refuses to store anything', () => {
    // A private-mode browser throws on localStorage access. The script has to
    // survive that, or the page renders with no theme at all.
    expect(THEME_INIT_SCRIPT).toContain('try');
    expect(THEME_INIT_SCRIPT).toContain('catch');
  });
});
