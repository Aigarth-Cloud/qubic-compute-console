'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';

import { Icon } from '@/components/icons';
import { QubicLogo } from '@/components/QubicLogo';
import { ThemeSwitcher } from '@/components/ThemeSwitcher';

/**
 * The header every console page opens with.
 *
 * Three things live here: the name of the page and what it is for, the
 * operator's own controls, and whatever the page wants next to them. The
 * console is a local tool for one operator, so the "account" is a link to the
 * settings page rather than a menu that signs anybody out.
 */

export function LivePill({ label = 'Live' }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-mint-500/12 px-2.5 py-1 text-[11px] font-semibold text-mint-500 ring-1 ring-inset ring-mint-500/25">
      <span className="relative flex h-1.5 w-1.5">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-mint-500 opacity-60" />
        <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-mint-500" />
      </span>
      {label}
    </span>
  );
}

/**
 * A badge that counts the things that want the operator's attention.
 *
 * It counts the engine's warnings and errors, which is the only thing in the
 * console that is genuinely an alert. Everything else the engine records is
 * a note.
 */
export function NotificationBell({
  count,
  href = '/#activity',
  label = 'Warnings and errors',
  items = [],
}: {
  count: number;
  href?: string;
  label?: string;
  items?: Array<{ id: string; message: string; t: number; severity: 'warn' | 'error' }>;
}) {
  const [open, setOpen] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem('qrc-dismissed-notifications');
      if (saved) setDismissedIds(JSON.parse(saved) as string[]);
    } catch {
      // A blocked or malformed local storage value should not break the bell.
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    function close(event: MouseEvent) {
      if (root.current && !root.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const visibleItems = items.filter((item) => !dismissedIds.includes(item.id));
  const visibleCount = Math.max(0, count - (items.length - visibleItems.length));

  function persistDismissed(next: string[]) {
    setDismissedIds(next);
    try {
      window.localStorage.setItem('qrc-dismissed-notifications', JSON.stringify(next));
    } catch {
      // Persistence is a convenience; the in-memory state still works.
    }
  }

  function markRead(id: string) {
    persistDismissed([...dismissedIds, id]);
  }

  function clearNotifications() {
    persistDismissed([...new Set([...dismissedIds, ...items.map((item) => item.id)])]);
  }

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        title={label}
        aria-label={`${label}: ${visibleCount}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`relative grid h-9 w-9 place-items-center rounded-xl border border-ink-800 bg-ink-900 text-ink-400 transition-colors hover:text-ink-100 ${open ? 'border-accent-500/60 text-ink-100' : ''}`}
      >
        <Icon name="bell" size={17} />
        {visibleCount > 0 ? (
          <span className="tabular absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-danger-500 px-1 text-[10px] font-bold text-white">
            {visibleCount > 9 ? '9+' : visibleCount}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="absolute right-0 top-full z-30 mt-2 w-[360px] max-w-[calc(100vw-1rem)] overflow-hidden rounded-2xl border border-ink-700 bg-ink-900 p-3 shadow-panel">
          <div className="flex items-center justify-between gap-3 border-b border-ink-800 pb-2">
            <div>
              <p className="eyebrow">Notifications</p>
              <p className="mt-1 text-[13px] font-semibold text-ink-50">
                {visibleCount ? `${visibleCount} item${visibleCount === 1 ? '' : 's'} need attention` : 'All clear'}
              </p>
            </div>
            <button
              type="button"
              onClick={clearNotifications}
              disabled={visibleItems.length === 0}
              className="text-[10.5px] font-medium text-accent-300 transition-colors hover:text-accent-200 disabled:cursor-not-allowed disabled:text-ink-600"
            >
              Clear all
            </button>
          </div>
          {visibleItems.length > 0 ? (
            <div className="mt-2 max-h-[min(65vh,520px)] space-y-1 overflow-y-auto pr-1">
              {visibleItems.map((item) => (
                <div key={item.id} className="flex gap-2 rounded-xl px-2 py-2 hover:bg-ink-850">
                  <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${item.severity === 'error' ? 'bg-danger-500' : 'bg-amber-500'}`} />
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-[12px] leading-relaxed text-ink-200 [overflow-wrap:anywhere]">{item.message}</p>
                    <p className="mt-0.5 text-[10.5px] text-ink-500">
                      {new Date(item.t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Mark notification as read"
                    title="Mark as read"
                    onClick={() => markRead(item.id)}
                    className="mt-1 h-6 w-6 shrink-0 rounded-md text-ink-500 transition-colors hover:bg-ink-700 hover:text-ink-100"
                  >
                    <Icon name="check" size={13} className="mx-auto" />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="py-4 text-center text-[12px] text-ink-400">
              {visibleCount ? 'Open the activity log to review these items.' : 'No unread warnings or errors.'}
            </p>
          )}
          <Link
            href={href}
            onClick={() => setOpen(false)}
            className="mt-2 block border-t border-ink-800 pt-2 text-[11.5px] font-medium text-accent-300 hover:text-accent-200"
          >
            View activity log <span aria-hidden="true">→</span>
          </Link>
        </div>
      ) : null}
    </div>
  );
}

/** The operator's chip. It goes to the settings page - there is no account. */
export function OperatorChip() {
  return (
    <Link
      href="/settings"
      className="flex items-center gap-2 rounded-xl border border-ink-800 bg-ink-900 py-1 pl-1 pr-2.5 transition-colors hover:border-ink-700"
    >
      <span className="grid h-7 w-7 place-items-center rounded-lg bg-accent-500/15 text-accent-400">
        <QubicLogo size={15} />
      </span>
      <span className="text-[12.5px] font-medium text-ink-200">Operator</span>
      <Icon name="chevron-down" size={14} className="text-ink-500" />
    </Link>
  );
}

export function PageHeader({
  title,
  subtitle,
  live,
  notifications,
  actions,
  meta,
}: {
  title: string;
  subtitle?: ReactNode;
  /** Show the "Live" pill next to the title. */
  live?: boolean;
  /** The count of warnings and errors, if this page knows about them. */
  notifications?: {
    count: number;
    href?: string;
    items?: Array<{ id: string; message: string; t: number; severity: 'warn' | 'error' }>;
  };
  /** The page's own controls: a range switch, a refresh, a link out. */
  actions?: ReactNode;
  /** Small print under the controls - when the data was last read. */
  meta?: ReactNode;
}) {
  return (
    <header className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[25px] font-bold leading-tight tracking-tight text-ink-50">
            {title}
          </h1>
          {live ? <LivePill /> : null}
        </div>
        {subtitle ? (
          <p className="mt-1.5 text-[13px] leading-relaxed text-ink-400">{subtitle}</p>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-col items-end gap-2">
        <div className="flex items-center gap-2">
          {notifications ? (
            <NotificationBell
              count={notifications.count}
              href={notifications.href}
              items={notifications.items}
            />
          ) : null}
          <ThemeSwitcher />
          {process.env.NEXT_PUBLIC_QRC_HOSTED_VIEW_ONLY === '1' ? <span className="rounded-lg border border-accent-500/30 px-2.5 py-1 text-xs font-semibold text-accent-300">VIEW ONLY</span> : <OperatorChip />}
        </div>
        {actions || meta ? (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {actions}
            {meta}
          </div>
        ) : null}
      </div>
    </header>
  );
}
