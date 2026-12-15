'use client';

import type { ReactNode } from 'react';

import { Icon, type IconName } from '@/components/icons';

/**
 * A headline number on a card.
 *
 * The shape is fixed by the dashboard's tiles: an icon, a label, the number
 * itself, and whatever the number is doing - up, down, or flat. The trend line
 * is passed in as a child so the card does not care how the series was built.
 */

export type StatTone = 'accent' | 'mint' | 'amber' | 'violet' | 'danger';

const CHIP_TONES: Record<StatTone, string> = {
  accent: 'bg-accent-500/12 text-accent-400',
  mint: 'bg-mint-500/12 text-mint-400',
  amber: 'bg-amber-500/12 text-amber-400',
  violet: 'bg-violet-500/12 text-violet-400',
  danger: 'bg-danger-500/12 text-danger-400',
};

export function StatCard({
  label,
  value,
  unit,
  icon,
  tone = 'accent',
  signalDirection,
  action,
  delta,
  deltaTone = 'positive',
  chart,
  footnote,
}: {
  label: string;
  value: ReactNode;
  /** A small unit after the number, e.g. "QUBIC". */
  unit?: ReactNode;
  icon: IconName;
  tone?: StatTone;
  /** Highlight an active BPP9000 direction across the card. */
  signalDirection?: 'up' | 'down';
  /** An optional control in the top corner of the card. */
  action?: ReactNode;
  /** The change, with its own colour. */
  delta?: ReactNode;
  deltaTone?: 'positive' | 'negative' | 'neutral';
  /** The trend line or bar strip under the number. */
  chart?: ReactNode;
  /** Small print under the number, above the chart. */
  footnote?: ReactNode;
}) {
  const deltaClass = {
    positive: 'text-mint-500',
    negative: 'text-danger-500',
    neutral: 'text-ink-400',
  }[deltaTone];

  return (
    <div className={`panel flex flex-col justify-between overflow-visible px-4 py-4 ${signalDirection ? `bpp-signal-${signalDirection}` : ''}`}>
      <div className="flex items-start gap-3">
        <span className={`chip ${CHIP_TONES[tone]}`}>
          <Icon name={icon} size={19} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="stat-label truncate">{label}</p>
          <p className="tabular mt-1 flex items-baseline gap-1.5 text-[22px] font-bold leading-none tracking-tight text-ink-50">
            <span className="truncate">{value}</span>
            {unit ? (
              <span className="text-[12px] font-semibold uppercase tracking-wide text-ink-400">
                {unit}
              </span>
            ) : null}
          </p>
        </div>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>

      {delta ? (
        <p className={`mt-2 flex items-center gap-1 text-[12px] font-medium ${deltaClass}`}>
          {delta}
        </p>
      ) : null}

      {footnote ? <p className="mt-1 text-[11.5px] text-ink-400">{footnote}</p> : null}

      {chart ? <div className="-mb-1 mt-3">{chart}</div> : null}
    </div>
  );
}
