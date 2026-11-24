import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

import {
  NAV_COLLAPSED_ATTRIBUTE,
  NAV_COLLAPSED_COOKIE,
  NAV_INIT_SCRIPT,
  isNavCollapsed,
  setNavCollapsed,
} from '@/lib/client/nav';

/**
 * The rail's fold is the one piece of the console chrome that the browser
 * owns: the script that runs before the first paint reads a cookie and
 * writes an attribute, and the stylesheet reads the attribute. So the tests
 * here stub the document the way the theme tests do, and check the
 * stylesheet for the rules that depend on the attribute.
 */

function readSource(relative: string): string {
  return fs.readFileSync(path.join(process.cwd(), relative), 'utf8');
}

interface FakeDocument {
  attributes: Record<string, string>;
  cookie: string;
}

function stubDocument(): FakeDocument {
  const attributes: Record<string, string> = {};
  const fake: FakeDocument = {
    attributes,
    cookie: '',
  };

  (globalThis as Record<string, unknown>).document = {
    get cookie() {
      return fake.cookie;
    },
    set cookie(value: string) {
      fake.cookie = value;
    },
    documentElement: {
      getAttribute: (name: string) => (name in attributes ? attributes[name] : null),
      setAttribute: (name: string, value: string) => {
        attributes[name] = value;
      },
    },
  };

  return fake;
}

afterEach(() => {
  delete (globalThis as Record<string, unknown>).document;
});

describe('the collapsed rail', () => {
  it('keeps the choice in a cookie the first-paint script can read', () => {
    expect(NAV_COLLAPSED_COOKIE).toBe('qrc-nav-collapsed');
    expect(NAV_INIT_SCRIPT).toContain(NAV_COLLAPSED_COOKIE);
    expect(NAV_INIT_SCRIPT).toContain(NAV_COLLAPSED_ATTRIBUTE);
  });

  it('survives a browser that refuses to give up its cookies', () => {
    expect(NAV_INIT_SCRIPT).toContain('try');
    expect(NAV_INIT_SCRIPT).toContain('catch');
  });

  it('folds from one attribute on the document', () => {
    const fake = stubDocument();

    expect(isNavCollapsed()).toBe(false);

    setNavCollapsed(true);

    expect(fake.attributes[NAV_COLLAPSED_ATTRIBUTE]).toBe('true');
    expect(isNavCollapsed()).toBe(true);
    expect(fake.cookie).toContain(`${NAV_COLLAPSED_COOKIE}=1`);
  });

  it('opens again, and remembers that too', () => {
    const fake = stubDocument();

    setNavCollapsed(true);
    setNavCollapsed(false);

    expect(fake.attributes[NAV_COLLAPSED_ATTRIBUTE]).toBe('false');
    expect(isNavCollapsed()).toBe(false);
    expect(fake.cookie).toContain(`${NAV_COLLAPSED_COOKIE}=0`);
  });

  it('is not folded when there is no browser to ask', () => {
    expect(isNavCollapsed()).toBe(false);
  });
});

describe('the stylesheet', () => {
  const css = readSource('src/app/globals.css');

  /**
   * The body of one of Tailwind's layers, by brace matching.
   *
   * A rule inside a layer loses to the utilities in the layers above it, so
   * the fold has to sit outside all of them.
   */
  function layerBody(name: string): string {
    const start = css.indexOf(`@layer ${name} {`);
    if (start < 0) return '';
    let depth = 0;
    for (let i = css.indexOf('{', start); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      else if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) return css.slice(start, i + 1);
      }
    }
    return '';
  }

  it('keeps the rail width in a variable the fold can change', () => {
    expect(css).toContain('--console-rail-width: 248px');
    expect(css).toContain('--console-rail-width: 68px');
    expect(css).toContain(`html[data-nav-collapsed='true']`);
  });

  it('takes the words away and centres the icons when the rail folds', () => {
    expect(css).toContain(
      `html[data-nav-collapsed='true'] .console-rail .rail-text`
    );
    expect(css).toContain(
      `html[data-nav-collapsed='true'] .console-rail .rail-link`
    );
    expect(css).toContain('justify-content: center');
  });

  it('keeps the fold outside the layers, where it can beat the utilities', () => {
    // Inside @layer components the fold would lose to the links' own px-3,
    // and the icons would not centre when the rail folds.
    expect(layerBody('components')).not.toContain('data-nav-collapsed');
    expect(layerBody('utilities')).not.toContain('data-nav-collapsed');
    expect(layerBody('base')).not.toContain('data-nav-collapsed');
  });

  it('moves the content with the rail, and only on a wide screen', () => {
    expect(css).toContain('.console-rail');
    expect(css).toContain('padding-left: var(--console-rail-width)');
    expect(css).toContain('@media (min-width: 1024px)');
  });
});

describe('the rail itself', () => {
  const sidebar = readSource('src/components/console/Sidebar.tsx');
  const shell = readSource('src/components/Shell.tsx');

  it('draws the tooltip on the document, because the rail scrolls', () => {
    // A tooltip inside the rail would be clipped by the rail's own scroller.
    expect(sidebar).toContain('createPortal');
    expect(sidebar).toContain('document.body');
    expect(sidebar).toContain('role="tooltip"');
  });

  it('folds the desktop rail only', () => {
    // The drawer is always full width: there is no room to fold it into.
    const foldButtons = shell.split('onToggleCollapsed').length - 1;
    expect(foldButtons).toBe(1);
    expect(shell).toContain('console-rail');
    expect(shell).toContain('console-main');
  });

  it('keeps the words reachable when they are hidden', () => {
    // Every link carries its own name, so a folded rail is still readable
    // by a screen reader as well as by a pointer.
    expect(sidebar).toContain('aria-label={link.label}');
    expect(sidebar).toContain('aria-expanded={!collapsed}');
  });
});
