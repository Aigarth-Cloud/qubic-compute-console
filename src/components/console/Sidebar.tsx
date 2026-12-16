'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState, type FocusEvent, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';

import { apiFetch } from '@/lib/client/api';
import { Icon, type IconName } from '@/components/icons';
import { QubicLogo } from '@/components/QubicLogo';
import { CoreSupportCard } from '@/components/console/CoreSupportCard';

/**
 * The console's left rail.
 *
 * The Core rail is the small, community-safe surface: the dashboard, the
 * marketplace, the fleet, the telemetry and the BPP9000 market. Advanced operator tools still
 * exist at their routes, but are intentionally not promoted through the rail.
 *
 * The rail folds down to a column of icons on a wide screen. The words come
 * back on hover, as a tooltip, so a folded rail is still readable - it just
 * takes a moment longer to read. The drawer on a narrow screen is always
 * full width: there is no room to fold it into, and a folded drawer would
 * leave the operator guessing.
 */

interface NavLink {
  href: string;
  label: string;
  icon: IconName;
  /** A short note beside the label. */
  badge?: string;
}

const CORE_LINKS: NavLink[] = [
  { href: '/', label: 'Dashboard', icon: 'home' },
  { href: '/marketplace', label: 'Marketplace', icon: 'rig' },
  { href: '/workers', label: 'Workers', icon: 'cpu' },
  { href: '/telemetry', label: 'Telemetry', icon: 'activity' },
  { href: '/neural-observatory', label: 'Neural Observatory', icon: 'activity', badge: 'LIVE' },
  { href: '/trading', label: 'BPP9000 Trading', icon: 'analytics', badge: 'LIVE' },
  { href: '/settings?view=basic', label: 'Settings', icon: 'settings' },
];
const HOSTED_LINKS: NavLink[] = [
  { href: '/', label: 'Dashboard', icon: 'home' },
  { href: '/wallets', label: 'Pool Wallets', icon: 'wallet' },
  { href: '/marketplace', label: 'Marketplace', icon: 'rig' },
  { href: '/trading', label: 'BPP9000 Trading', icon: 'analytics', badge: 'LIVE' },
];
const HOSTED = process.env.NEXT_PUBLIC_QRC_HOSTED_VIEW_ONLY === '1';


/** Where a tooltip sits: beside the rail, at the height of the icon. */
interface RailTip {
  label: string;
  left: number;
  top: number;
}

/**
 * The tooltip is drawn on the document rather than inside the rail, because
 * the rail's column scrolls and a scroller clips anything that reaches out
 * of it. As a fixed box it sits beside the rail whatever the page is doing.
 */
function RailTooltip({ tip }: { tip: RailTip | null }) {
  if (!tip || typeof document === 'undefined') return null;
  return createPortal(
    <div
      role="tooltip"
      style={{ left: `${tip.left}px`, top: `${tip.top}px` }}
      className="pointer-events-none fixed z-[100] -translate-y-1/2 whitespace-nowrap rounded-lg border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-[12px] font-medium text-ink-100 shadow-panel"
    >
      {tip.label}
    </div>,
    document.body,
  );
}

interface SidebarProps {
  onNavigate?: () => void;
  /** The rail is folded down to its icons. */
  collapsed?: boolean;
  /** Present on the desktop rail only - the drawer is always full width. */
  onToggleCollapsed?: () => void;
}

export function Sidebar({ onNavigate, collapsed = false, onToggleCollapsed }: SidebarProps) {
  const pathname = usePathname();
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [tip, setTip] = useState<RailTip | null>(null);


  /**
   * The console cannot rent anything until it has a Clore token and a wallet.
   * That is worth saying from every page, not only the dashboard.
   */
  useEffect(() => {
    if (HOSTED) return;
    let cancelled = false;
    apiFetch<{ configured: boolean }>('/api/setup')
      .then((data) => {
        if (!cancelled) setConfigured(data.configured);
      })
      .catch(() => {
        if (!cancelled) setConfigured(null);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * A folded rail has no words on it, so the words move to a tooltip that
   * follows the pointer and the keyboard. It is anchored to the rail's own
   * edge, so it never covers the icon it belongs to.
   */
  const showTip =
    (label: string) =>
    (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
      if (!collapsed) return;
      const el = event.currentTarget;
      const rect = el.getBoundingClientRect();
      const rail = el.closest('aside');
      const edge = rail ? rail.getBoundingClientRect().right : rect.right;
      setTip({
        label,
        left: edge + 8,
        top: Math.min(Math.max(rect.top + rect.height / 2, 24), window.innerHeight - 24),
      });
    };

  const hideTip = () => setTip(null);

  return (
    <div className="flex h-full flex-col gap-5 px-3 py-4">
      <Link
        href="/"
        onClick={onNavigate}
        onMouseEnter={showTip('Aigarth Cloud')}
        onMouseLeave={hideTip}
        onFocus={showTip('Aigarth Cloud')}
        onBlur={hideTip}
        aria-label="Aigarth Cloud - Qubic Compute Console"
        className="rail-brand flex items-center gap-2.5 rounded-xl px-2 py-1"
      >
        <span className="grid h-[34px] w-[34px] shrink-0 place-items-center rounded-[10px] bg-accent-500/15 text-accent-400">
          <QubicLogo size={20} />
        </span>
        <span className="rail-text text-[14px] font-bold leading-tight tracking-tight text-ink-50">
          Aigarth Cloud
          <span className="block text-[10px] font-medium tracking-wide text-accent-300">Qubic Compute Console</span>
        </span>
      </Link>

      {configured === false && !HOSTED ? (
        <Link
          href="/setup"
          onClick={onNavigate}
          onMouseEnter={showTip('Setup needed')}
          onMouseLeave={hideTip}
          onFocus={showTip('Setup needed')}
          onBlur={hideTip}
          aria-label="Setup needed"
          className="rail-link flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12px] font-medium text-amber-400"
        >
          <Icon name="alert" size={15} />
          <span className="rail-text">Setup needed</span>
        </Link>
      ) : null}

      <nav className="min-h-0 flex-1 overflow-y-auto">
        <ul className="space-y-0.5">
          {(HOSTED ? HOSTED_LINKS : CORE_LINKS).map((link) => {
            const active =
              link.href === '/' ? pathname === '/' : pathname.startsWith(link.href);
            return (
              <li key={link.href}>
                <Link
                  href={link.href}
                  onClick={onNavigate}
                  onMouseEnter={showTip(link.label)}
                  onMouseLeave={hideTip}
                  onFocus={showTip(link.label)}
                  onBlur={hideTip}
                  aria-current={active ? 'page' : undefined}
                  aria-label={link.label}
                  className={`rail-link group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium transition-colors ${
                    active
                      ? 'bg-accent-500/12 text-accent-400'
                      : 'text-ink-400 hover:bg-ink-850 hover:text-ink-100'
                  }`}
                >
                  {active ? (
                    <span className="absolute -left-3 top-1/2 h-5 w-1 -translate-y-1/2 rounded-r-full bg-accent-500" />
                  ) : null}
                  <Icon name={link.icon} size={18} />
                  <span className="rail-text truncate">{link.label}</span>
                  {link.badge ? (
                    <span className="rail-text ml-auto rounded-full bg-accent-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-accent-400">
                      {link.badge}
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      {process.env.NEXT_PUBLIC_QRC_SURFACE !== 'advanced' && !HOSTED &&
        process.env.NEXT_PUBLIC_QRC_SURFACE !== 'reastudio' ? (
          <CoreSupportCard collapsed={collapsed} onExpand={onToggleCollapsed} />
        ) : null}

      {onToggleCollapsed ? (
        <div className="border-t border-ink-800 pt-3">
          <button
            type="button"
            onClick={onToggleCollapsed}
            onMouseEnter={showTip(collapsed ? 'Expand sidebar' : 'Collapse sidebar')}
            onMouseLeave={hideTip}
            onFocus={showTip(collapsed ? 'Expand sidebar' : 'Collapse sidebar')}
            onBlur={hideTip}
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="rail-link flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] font-medium text-ink-400 transition-colors hover:bg-ink-850 hover:text-ink-100"
          >
            <Icon
              name="chevron-right"
              size={18}
              className="rail-toggle-icon transition-transform duration-200"
            />
            <span className="rail-text truncate">
              {collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            </span>
          </button>
        </div>
      ) : null}

      <RailTooltip tip={tip} />
    </div>
  );
}
