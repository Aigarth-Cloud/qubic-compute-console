'use client';

import { useState, type ReactNode } from 'react';

import { Icon, type IconName } from '@/components/icons';

/**
 * The console's small design system.
 *
 * Dark, dense, and quiet: the numbers are the interface. Every component
 * here is a thin wrapper over plain elements so the pages stay readable.
 */

export function Panel({
  title,
  eyebrow,
  icon,
  actions,
  children,
  className = '',
  bodyClassName = 'p-5',
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  /** A small icon beside the title. */
  icon?: IconName;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={`panel ${className}`}>
      {(title || actions) && (
        <header className="panel-header">
          <div className="flex min-w-0 items-center gap-2.5">
            {icon ? (
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-500/12 text-accent-400">
                <Icon name={icon} size={16} />
              </span>
            ) : null}
            <div className="min-w-0">
              {eyebrow ? <p className="eyebrow">{eyebrow}</p> : null}
              {title ? <h2 className="panel-title truncate">{title}</h2> : null}
            </div>
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/**
 * A collapsible panel.
 *
 * The header is the button, so the thing you can see is the thing you click.
 * A long listing is scanned, not read, so it starts folded and each row opens
 * on its own.
 *
 * Interactive controls belong in the body, never in the header: a button
 * inside a button is invalid HTML, and a screen reader announces the whole
 * header as one control. The header therefore carries badges and figures -
 * spans, not buttons.
 */
export function Accordion({
  title,
  eyebrow,
  icon,
  meta,
  children,
  defaultOpen = false,
  className = '',
  bodyClassName = 'p-5',
}: {
  title?: ReactNode;
  eyebrow?: ReactNode;
  /** A small icon beside the title. */
  icon?: IconName;
  /** Badges and figures on the right of the header. Not interactive. */
  meta?: ReactNode;
  children: ReactNode;
  /** Start open. Off by default - a collapsed list is one you can scan. */
  defaultOpen?: boolean;
  className?: string;
  bodyClassName?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={`panel ${className}`}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="panel-header w-full text-left transition-colors hover:bg-ink-850/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500/60"
      >
        {icon ? (
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-500/12 text-accent-400">
            <Icon name={icon} size={16} />
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          {eyebrow ? <span className="eyebrow block">{eyebrow}</span> : null}
          {title ? <span className="panel-title block truncate">{title}</span> : null}
        </span>
        {meta ? <span className="flex shrink-0 items-center gap-2">{meta}</span> : null}
        <Icon
          name={open ? 'chevron-down' : 'chevron-right'}
          size={15}
          className="shrink-0 text-ink-400"
        />
      </button>
      {open ? <div className={bodyClassName}>{children}</div> : null}
    </section>
  );
}

export function StatTile({
  label,
  value,
  sub,
  tone = 'neutral',
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'neutral' | 'positive' | 'negative' | 'warning' | 'accent';
}) {
  const toneClass = {
    neutral: 'text-ink-50',
    positive: 'text-mint-500',
    negative: 'text-danger-500',
    warning: 'text-amber-500',
    accent: 'text-accent-400',
  }[tone];

  return (
    <div className="panel px-4 py-4">
      <p className="stat-label">{label}</p>
      <p className={`tabular mt-1.5 text-[22px] font-bold leading-none tracking-tight ${toneClass}`}>
        {value}
      </p>
      {sub ? <div className="mt-1.5 text-[12px] leading-snug text-ink-400">{sub}</div> : null}
    </div>
  );
}

const BADGE_TONES = {
  neutral: 'border-ink-700 bg-ink-800 text-ink-200',
  positive: 'border-mint-500/30 bg-mint-500/10 text-mint-400',
  negative: 'border-danger-500/30 bg-danger-500/10 text-danger-400',
  warning: 'border-amber-500/30 bg-amber-500/10 text-amber-400',
  accent: 'border-accent-500/30 bg-accent-500/10 text-accent-400',
  info: 'border-ink-600 bg-ink-750 text-ink-200',
} as const;

export function Badge({
  children,
  tone = 'neutral',
  className = '',
}: {
  children: ReactNode;
  tone?: keyof typeof BADGE_TONES;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${BADGE_TONES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Dot({ tone = 'neutral' }: { tone?: keyof typeof BADGE_TONES }) {
  const color = {
    neutral: 'bg-ink-500',
    positive: 'bg-mint-500',
    negative: 'bg-danger-500',
    warning: 'bg-amber-500',
    accent: 'bg-accent-500',
    info: 'bg-ink-400',
  }[tone];
  return <span className={`inline-block h-1.5 w-1.5 rounded-full ${color}`} />;
}

export function Button({
  children,
  type = 'button',
  variant = 'primary',
  size = 'md',
  className = '',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500';
  const sizes = {
    sm: 'px-2.5 py-1.5 text-[12px]',
    md: 'px-3.5 py-2 text-[13px]',
  };
  const variants = {
    primary: 'bg-accent-500 text-white hover:bg-accent-400',
    secondary: 'border border-ink-700 bg-ink-800 text-ink-100 hover:bg-ink-750',
    ghost: 'text-ink-300 hover:bg-ink-800 hover:text-ink-100',
    danger: 'bg-danger-500 text-white hover:bg-danger-400',
  };
  return (
    <button type={type} className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} {...rest}>
      {children}
    </button>
  );
}

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div>
      <label className="field-label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <p className="mt-1.5 text-[12px] text-danger-400">{error}</p>
      ) : hint ? (
        <p className="hint mt-1.5">{hint}</p>
      ) : null}
    </div>
  );
}

const INPUT_BASE =
  'w-full rounded-lg border border-ink-700 bg-ink-950/70 px-3 py-2 text-[13px] text-ink-100 placeholder:text-ink-500 outline-none transition-colors focus:border-accent-500/70 focus:ring-1 focus:ring-accent-500/30 disabled:opacity-50';

export function TextInput({
  className = '',
  ...rest
}: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`${INPUT_BASE} ${className}`} {...rest} />;
}

export function Select({
  className = '',
  children,
  ...rest
}: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={`${INPUT_BASE} ${className}`} {...rest}>
      {children}
    </select>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full transition-colors ${
          checked ? 'bg-accent-500' : 'bg-ink-700'
        } disabled:opacity-50`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-[left] ${
            checked ? 'left-[18px]' : 'left-0.5'
          }`}
        />
      </button>
      <div className="min-w-0">
        <label
          htmlFor={id}
          className="block cursor-pointer text-[13px] font-medium text-ink-100"
        >
          {label}
        </label>
        {description ? <p className="hint mt-0.5">{description}</p> : null}
      </div>
    </div>
  );
}

export interface TabItem {
  id: string;
  label: string;
  /** How many things are on this tab. Shown next to the label. */
  count?: number;
}

/**
 * A row of tabs.
 *
 * For a page that holds two views of the same thing - the live one and the
 * kept-for-the-record one - so that the second can be put out of the way
 * without being thrown away.
 */
export function Tabs({
  tabs,
  value,
  onChange,
  className = '',
}: {
  tabs: TabItem[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
}) {
  return (
    <div role="tablist" className={`flex items-center gap-1 border-b border-ink-800 ${className}`}>
      {tabs.map((tab) => {
        const active = tab.id === value;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`-mb-px border-b-2 px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-500 ${
              active
                ? 'border-accent-500 text-ink-50'
                : 'border-transparent text-ink-400 hover:text-ink-100'
            }`}
          >
            {tab.label}
            {typeof tab.count === 'number' ? (
              <span className="tabular ml-1.5 text-[12px] text-ink-500">{tab.count}</span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

export function Table({
  head,
  foot,
  children,
  className = '',
}: {
  head: ReactNode;
  /** An optional totals row, drawn under the body. */
  foot?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`overflow-x-auto ${className}`}>
      <table className="w-full border-collapse text-[13px]">
        <thead>
          <tr className="border-b border-ink-800 text-left">{head}</tr>
        </thead>
        <tbody className="divide-y divide-ink-800/70">{children}</tbody>
        {foot ? <tfoot className="border-t border-ink-700 bg-ink-850/40">{foot}</tfoot> : null}
      </table>
    </div>
  );
}

export function Th({
  children,
  className = '',
}: {
  children?: ReactNode;
  className?: string;
}) {
  return (
    <th
      className={`whitespace-nowrap px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-400 ${className}`}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  className = '',
  colSpan,
}: {
  children?: ReactNode;
  className?: string;
  colSpan?: number;
}) {
  return (
    <td colSpan={colSpan} className={`px-3 py-2.5 align-middle text-ink-200 ${className}`}>
      {children}
    </td>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon = '○',
}: {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-12 text-center">
      <div className="mb-1 text-2xl text-ink-600">{icon}</div>
      <p className="text-[14px] font-medium text-ink-200">{title}</p>
      {description ? <div className="max-w-md text-[13px] text-ink-400">{description}</div> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

/**
 * The spinner.
 *
 * Two arcs rather than one: the head of the stroke and a shorter, fainter one
 * behind it, so the spin reads as a line trailing off instead of a solid
 * wedge going round. It is kept decorative - whatever is being waited for
 * says so in words - so it carries no label of its own.
 */
export function Spinner({ className = '', size = 14 }: { className?: string; size?: number }) {
  return (
    <svg
      className={`animate-spin [animation-duration:0.7s] ${className}`}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
    >
      <circle
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="3"
        className="opacity-[0.15]"
      />
      {/* The head of the stroke. */}
      <path
        d="M22 12a10 10 0 0 0-10-10"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {/* The tail, fading out behind it. */}
      <path
        d="M22 12a10 10 0 0 1-7.1 7.1"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        className="opacity-40"
      />
    </svg>
  );
}

/**
 * A block that stands in for something that has not arrived yet.
 *
 * The shimmer is a sweep rather than a pulse: a pulse makes every block on the
 * page blink at once, which reads as noise, while one slow sweep reads as a
 * surface being filled in. The sweep moves the background rather than the
 * block, so the page does not shimmer around the edges.
 */
export function Skeleton({
  className = '',
  rounded = 'rounded-lg',
}: {
  className?: string;
  /** The shape of the block's corners. */
  rounded?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={`block animate-shimmer bg-gradient-to-r from-ink-800 via-ink-750 to-ink-800 bg-[length:200%_100%] ${rounded} ${className}`}
    />
  );
}

export function Callout({
  tone = 'info',
  title,
  children,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success';
  title?: string;
  children: ReactNode;
}) {
  const tones = {
    info: 'border-accent-500/25 bg-accent-500/8 text-ink-200',
    warning: 'border-amber-500/25 bg-amber-500/8 text-ink-200',
    danger: 'border-danger-500/25 bg-danger-500/8 text-ink-200',
    success: 'border-mint-500/25 bg-mint-500/8 text-ink-200',
  };
  return (
    <div className={`rounded-lg border px-3.5 py-3 text-[13px] leading-relaxed ${tones[tone]}`}>
      {title ? <p className="mb-1 font-semibold">{title}</p> : null}
      {children}
    </div>
  );
}

export function KeyValue({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-ink-800/60 py-1.5 last:border-0">
      <span className="shrink-0 text-[12px] text-ink-400">{label}</span>
      <span className="tabular min-w-0 truncate text-right text-[13px] text-ink-100">{children}</span>
    </div>
  );
}
