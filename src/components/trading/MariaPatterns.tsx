'use client';

import { useMemo } from 'react';
import type { MariaHistoryCall } from '@/lib/trading/maria';
import { analyzeMariaEpoch, type PatternGroup } from '@/lib/trading/mariaPatterns';

const score = (group: PatternGroup) => group.calls ? `${group.hits}/${group.calls} · ${group.rate!.toFixed(0)}%` : 'No scored calls';

function PatternRow({ group }: { group: PatternGroup }) {
  return <div className="space-y-1.5">
    <div className="flex items-center justify-between gap-3 text-xs"><span className="font-medium text-ink-200">{group.label}</span><span className="tabular text-ink-300">{score(group)}</span></div>
    <div className="h-1.5 overflow-hidden rounded-full bg-ink-800" role="img" aria-label={`${group.label}: ${score(group)}`}>
      <div className="h-full rounded-full bg-accent-400/80 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${group.rate ?? 0}%` }}/>
    </div>
  </div>;
}

export function MariaPatterns({ history, epoch, resetAt, sourceChecked, sourceHits, timeZone }: {
  history: MariaHistoryCall[];
  epoch: number | null;
  resetAt: number | null;
  sourceChecked: number | null;
  sourceHits: number | null;
  timeZone: string;
}) {
  const patterns = useMemo(() => timeZone === 'local time' ? null : analyzeMariaEpoch(history, epoch, resetAt, timeZone), [history, epoch, resetAt, timeZone]);
  if (!patterns) return null;
  const complete = sourceChecked === patterns.scored.calls && sourceHits === patterns.scored.hits;
  const leader = patterns.leadingWindow;
  const notableWindow = leader && patterns.scored.rate !== null && leader.rate !== null && leader.rate - patterns.scored.rate >= 20;

  return <section className="rounded-2xl border border-ink-700 bg-ink-900 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-semibold text-ink-100">Patterns this epoch</h2><p className="mt-1 text-sm text-ink-400">Epoch {patterns.epoch} · {patterns.published} published hours · time windows in {timeZone}</p></div>
      <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-400">Exploratory</span>
    </div>
    <p className="mt-4 text-sm leading-relaxed text-ink-300">{!complete ? 'The source summary and available call history differ, so these patterns may be incomplete.' : notableWindow ? `${leader.label} has led so far with ${leader.hits} hits in ${leader.calls} calls (${leader.rate!.toFixed(0)}%). This is a small group selected from four time windows, not evidence of a repeatable edge.` : 'No clear time-window edge has emerged from the scored calls so far. Keep watching as this epoch fills in.'}</p>
    <div className="mt-5 grid gap-4 lg:grid-cols-2">
      <div className="rounded-xl border border-ink-800 bg-ink-850/60 p-4">
        <h3 className="text-sm font-semibold text-ink-100">Prediction mix and results</h3>
        <p className="mt-1 text-xs text-ink-400">All published: {patterns.up} UP · {patterns.down} DOWN · {patterns.skips} SKIP</p>
        <p className="mt-2 text-xs text-ink-400">Scored after the first 24 training hours: {score(patterns.scored)}</p>
        <div className="mt-4 space-y-4">{patterns.bySide.map(group => <PatternRow key={group.label} group={group}/>)}</div>
      </div>
      <div className="rounded-xl border border-ink-800 bg-ink-850/60 p-4">
        <h3 className="text-sm font-semibold text-ink-100">By local time of day</h3>
        <p className="mt-1 text-xs text-ink-400">Four fixed six-hour windows · {timeZone}</p>
        <div className="mt-4 space-y-3">{patterns.byLocalTime.map(group => <PatternRow key={group.label} group={group}/>)}</div>
      </div>
    </div>
    {patterns.recent && <p className="mt-4 text-xs text-ink-300">Recent form: latest 12 scored calls {score(patterns.recent)}{patterns.previous ? ` · previous 12 ${score(patterns.previous)}` : ''}.</p>}
    <p className="mt-2 text-xs leading-relaxed text-ink-500">Hit/miss follows Qubic Church’s BTC spot scoring. Small groups and patterns noticed after the fact can reverse; this panel does not change the manual order rules.</p>
  </section>;
}
