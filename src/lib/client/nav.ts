'use client';

/**
 * The collapsible left rail.
 *
 * The rail is the operator's only permanent chrome. On a wide screen the
 * words take up more room than they earn - the icons are read all day and the
 * labels once - so the rail folds down to a column of icons and gives the
 * words back as tooltips.
 *
 * The choice lives in a cookie rather than in localStorage, because the rail's
 * width is a layout decision and a script running before the first paint can
 * read a cookie. That script writes one attribute on <html>, and the CSS
 * reads it: the width, the hidden labels and the centred icons all follow
 * from it, so folding the rail costs one attribute and no re-render.
 */

/** The cookie the first-paint script reads and the button writes. */
export const NAV_COLLAPSED_COOKIE = 'qrc-nav-collapsed';

/** The attribute on <html> that the CSS reads. */
export const NAV_COLLAPSED_ATTRIBUTE = 'data-nav-collapsed';

/**
 * The script that runs before the first paint.
 *
 * Without it the page would paint the rail open and then fold it, which is
 * the one flicker this whole arrangement exists to avoid.
 */
export const NAV_INIT_SCRIPT = `(function(){try{var m=document.cookie.match(/(?:^|; )${NAV_COLLAPSED_COOKIE}=([^;]*)/);var c=m?decodeURIComponent(m[1]):null;document.documentElement.setAttribute('${NAV_COLLAPSED_ATTRIBUTE}',c==='1'?'true':'false');}catch(e){document.documentElement.setAttribute('${NAV_COLLAPSED_ATTRIBUTE}','false');}})();`;

/** Whether the rail is folded right now. */
export function isNavCollapsed(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute(NAV_COLLAPSED_ATTRIBUTE) === 'true';
}

/**
 * Fold the rail, or open it, and remember the choice.
 *
 * The attribute is what the CSS reads, so the rail moves before React has
 * even heard about it.
 */
export function setNavCollapsed(collapsed: boolean): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute(NAV_COLLAPSED_ATTRIBUTE, collapsed ? 'true' : 'false');
  try {
    document.cookie = `${NAV_COLLAPSED_COOKIE}=${collapsed ? '1' : '0'}; path=/; max-age=31536000; samesite=lax`;
  } catch {
    /* Private browsing: the rail still folds for this page view. */
  }
}
