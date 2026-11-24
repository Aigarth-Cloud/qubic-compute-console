'use client';

import type { ReactElement, SVGProps } from 'react';

/**
 * The console's icon set.
 *
 * One grid, one stroke weight, one corner radius: the icons are drawn on a
 * 24x24 canvas with a 1.8px stroke, so they sit next to each other without
 * one looking heavier than the next. Every icon inherits `currentColor`,
 * which means a component never has to know which colour it is drawing in.
 *
 * The customer-facing app has its own icons in `components/mobile/icons.tsx`.
 * These are the operator's.
 */

export type IconName =
  | 'home'
  | 'rig'
  | 'pool'
  | 'earnings'
  | 'analytics'
  | 'flask'
  | 'settings'
  | 'support'
  | 'bell'
  | 'refresh'
  | 'chevron-down'
  | 'chevron-right'
  | 'arrow-up'
  | 'arrow-down'
  | 'trending-up'
  | 'check'
  | 'check-circle'
  | 'cpu'
  | 'chip'
  | 'wallet'
  | 'clock'
  | 'activity'
  | 'zap'
  | 'external'
  | 'more'
  | 'play'
  | 'package'
  | 'users'
  | 'search'
  | 'filter'
  | 'close'
  | 'download'
  | 'server'
  | 'globe'
  | 'menu'
  | 'alert'
  | 'terminal'
  | 'shield'
  | 'database'
  | 'link'
  | 'plus'
  | 'target';

export interface IconProps extends Omit<SVGProps<SVGSVGElement>, 'name'> {
  name: IconName;
  /** Pixel size for both dimensions. */
  size?: number;
}

/**
 * One icon, by name.
 *
 * The paths live in a single map so the set can be reviewed as a set: a new
 * icon is one entry, and nothing else has to change.
 */
const PATHS: Record<IconName, ReactElement> = {
  home: (
    <>
      <path d="M3.6 10.4 12 3.8l8.4 6.6" />
      <path d="M5.8 9.6V19a1.4 1.4 0 0 0 1.4 1.4h9.6A1.4 1.4 0 0 0 18.2 19V9.6" />
      <path d="M9.8 20.4v-5.2h4.4v5.2" />
    </>
  ),
  rig: (
    <>
      <rect x="3.2" y="4.4" width="17.6" height="6" rx="1.8" />
      <rect x="3.2" y="13.6" width="17.6" height="6" rx="1.8" />
      <path d="M7 7.4h.01M7 16.6h.01" />
      <path d="M11 7.4h6M11 16.6h6" />
    </>
  ),
  pool: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <path d="M12 3.4v3.2M12 17.4v3.2M3.4 12h3.2M17.4 12h3.2" />
      <path d="M6 6l2.2 2.2M15.8 15.8 18 18M18 6l-2.2 2.2M8.2 15.8 6 18" />
    </>
  ),
  earnings: (
    <>
      <path d="M12 3.6v16.8" />
      <path d="M16.4 7.4H9.6a2.8 2.8 0 0 0 0 5.6h4.8a2.8 2.8 0 0 1 0 5.6H7" />
    </>
  ),
  analytics: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
    </>
  ),
  flask: (
    <>
      <path d="M9.6 3.4h4.8" />
      <path d="M10.6 3.4v5.2L5.4 17.4a2 2 0 0 0 1.8 3h9.6a2 2 0 0 0 1.8-3l-5.2-8.8V3.4" />
      <path d="M8 14.4h8" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.2 14.6a1.5 1.5 0 0 0 .3 1.7l.1.1a1.8 1.8 0 1 1-2.6 2.6l-.1-.1a1.5 1.5 0 0 0-2.6 1.1v.3a1.8 1.8 0 1 1-3.6 0v-.2a1.5 1.5 0 0 0-2.7-1 1.8 1.8 0 1 1-2.6-2.6l.1-.1a1.5 1.5 0 0 0-1.1-2.6h-.3a1.8 1.8 0 1 1 0-3.6h.2a1.5 1.5 0 0 0 1-2.7 1.8 1.8 0 1 1 2.6-2.6l.1.1a1.5 1.5 0 0 0 1.7.3h.1a1.5 1.5 0 0 0 .9-1.4v-.3a1.8 1.8 0 1 1 3.6 0v.2a1.5 1.5 0 0 0 2.6 1 1.8 1.8 0 1 1 2.6 2.6l-.1.1a1.5 1.5 0 0 0-.3 1.7v.1a1.5 1.5 0 0 0 1.4.9h.3a1.8 1.8 0 1 1 0 3.6h-.2a1.5 1.5 0 0 0-1.4.9Z" />
    </>
  ),
  support: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M9.6 9.4a2.5 2.5 0 0 1 4.9.8c0 1.7-2.5 2.4-2.5 4" />
      <path d="M12 17.6h.01" />
    </>
  ),
  bell: (
    <>
      <path d="M18 8.6a6 6 0 0 0-12 0c0 6-2.4 7.4-2.4 7.4h16.8S18 14.6 18 8.6" />
      <path d="M13.7 19.6a2 2 0 0 1-3.4 0" />
    </>
  ),
  refresh: (
    <>
      <path d="M20.6 11a8.6 8.6 0 0 0-14.8-4.3L3.4 9" />
      <path d="M3.4 13a8.6 8.6 0 0 0 14.8 4.3l2.4-2.3" />
      <path d="M3.4 4.4V9h4.6M20.6 19.6V15H16" />
    </>
  ),
  'chevron-down': <path d="m6.4 9.4 5.6 5.4 5.6-5.4" />,
  'chevron-right': <path d="m9.4 5.8 6 6.2-6 6.2" />,
  'arrow-up': (
    <>
      <path d="M12 19.4V5" />
      <path d="m6.4 10.6 5.6-5.6 5.6 5.6" />
    </>
  ),
  'arrow-down': (
    <>
      <path d="M12 4.6V19" />
      <path d="m6.4 13.4 5.6 5.6 5.6-5.6" />
    </>
  ),
  'trending-up': (
    <>
      <path d="m3.4 16.6 5.4-5.4 3.6 3.6 6.6-6.6" />
      <path d="M14.4 8.2h5v5" />
    </>
  ),
  check: <path d="m4.8 12.4 4.6 4.6L19.2 7.2" />,
  'check-circle': (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="m8.2 12.2 2.6 2.6 5-5.2" />
    </>
  ),
  cpu: (
    <>
      <rect x="7.2" y="7.2" width="9.6" height="9.6" rx="1.6" />
      <path d="M10.4 3.6v3.6M13.6 3.6v3.6M10.4 16.8v3.6M13.6 16.8v3.6M3.6 10.4h3.6M3.6 13.6h3.6M16.8 10.4h3.6M16.8 13.6h3.6" />
    </>
  ),
  chip: (
    <>
      <rect x="6.4" y="6.4" width="11.2" height="11.2" rx="2" />
      <rect x="10" y="10" width="4" height="4" rx="1" />
    </>
  ),
  wallet: (
    <>
      <path d="M3.6 8.2a2 2 0 0 1 2-2h11.6a2 2 0 0 1 2 2v8.6a2 2 0 0 1-2 2H5.6a2 2 0 0 1-2-2Z" />
      <path d="M3.6 10.4h13.4a2.2 2.2 0 0 1 2.2 2.2v1.2a2.2 2.2 0 0 1-2.2 2.2H3.6" />
      <path d="M16.4 12.4h.01" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 7.2V12l3.2 2" />
    </>
  ),
  activity: <path d="M2.8 12.4h4l2.6-7.2 4.2 14 2.6-6.8h5" />,
  zap: <path d="M13.4 2.8 4.8 13.6h6l-1.2 7.6 8.6-10.8h-6Z" />,
  external: (
    <>
      <path d="M14.4 4.6h5v5" />
      <path d="M19.4 4.6 10.6 13.4" />
      <path d="M18.2 14v4.4a1.6 1.6 0 0 1-1.6 1.6H5.8a1.6 1.6 0 0 1-1.6-1.6V7.4A1.6 1.6 0 0 1 5.8 5.8h4.4" />
    </>
  ),
  more: (
    <>
      <path d="M6 12h.01M12 12h.01M18 12h.01" />
    </>
  ),
  play: <path d="M8 5.4 18.6 12 8 18.6Z" />,
  package: (
    <>
      <path d="M20.4 8.2 12 3.6 3.6 8.2v7.6L12 20.4l8.4-4.6Z" />
      <path d="m3.6 8.2 8.4 4.6 8.4-4.6M12 12.8v7.6" />
    </>
  ),
  users: (
    <>
      <path d="M16.4 20v-1.8a3.6 3.6 0 0 0-3.6-3.6H6.6A3.6 3.6 0 0 0 3 18.2V20" />
      <circle cx="9.7" cy="7.4" r="3.6" />
      <path d="M21 20v-1.8a3.6 3.6 0 0 0-2.7-3.5" />
      <path d="M15.6 4.1a3.6 3.6 0 0 1 0 7" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.8" />
      <path d="m16.2 16.2 4.2 4.2" />
    </>
  ),
  filter: <path d="M3.6 5.4h16.8l-6.6 7.8v5.6l-3.6 1.8v-7.4Z" />,
  close: <path d="M6 6l12 12M18 6 6 18" />,
  download: (
    <>
      <path d="M12 3.6v11.6" />
      <path d="m7.4 10.6 4.6 4.6 4.6-4.6" />
      <path d="M4.4 19.4h15.2" />
    </>
  ),
  server: (
    <>
      <rect x="3.4" y="4" width="17.2" height="6.4" rx="1.8" />
      <rect x="3.4" y="13.6" width="17.2" height="6.4" rx="1.8" />
      <path d="M7.2 7.2h.01M7.2 16.8h.01" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M3.4 12h17.2" />
      <path d="M12 3.4a13 13 0 0 1 0 17.2 13 13 0 0 1 0-17.2Z" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h16" />,
  alert: (
    <>
      <path d="M10.3 4.2 2.9 17.4a1.9 1.9 0 0 0 1.7 2.9h14.8a1.9 1.9 0 0 0 1.7-2.9L13.7 4.2a1.9 1.9 0 0 0-3.4 0Z" />
      <path d="M12 9.6v4M12 17h.01" />
    </>
  ),
  terminal: (
    <>
      <path d="m5 7.6 4.4 4.4L5 16.4" />
      <path d="M12.4 16.8H19" />
    </>
  ),
  shield: (
    <>
      <path d="M12 3.2 4.8 6v5.6c0 4.2 3 7.4 7.2 9.2 4.2-1.8 7.2-5 7.2-9.2V6Z" />
      <path d="m9.2 11.8 2 2 3.6-3.8" />
    </>
  ),
  database: (
    <>
      <ellipse cx="12" cy="6" rx="7.6" ry="3" />
      <path d="M4.4 6v12c0 1.7 3.4 3 7.6 3s7.6-1.3 7.6-3V6" />
      <path d="M4.4 12c0 1.7 3.4 3 7.6 3s7.6-1.3 7.6-3" />
    </>
  ),
  link: (
    <>
      <path d="M10.2 13.8a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.7 1.7" />
      <path d="M13.8 10.2a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.7-1.7" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  target: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <circle cx="12" cy="12" r="4.6" />
      <circle cx="12" cy="12" r="1" />
    </>
  ),
};

export function Icon({ name, size = 18, className = '', ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      {...rest}
    >
      {PATHS[name]}
    </svg>
  );
}
