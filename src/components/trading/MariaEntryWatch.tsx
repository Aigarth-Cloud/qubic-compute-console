'use client';

import { useState } from 'react';
import { useApi } from '@/lib/client/api';
import { formatBppTime } from '@/lib/client/bppTimeZone';
import type { MariaCall } from '@/lib/trading/maria';
import type { MariaEntrySample } from '@/lib/trading/mariaEntry';
import { evaluateMariaEntry } from '@/lib/trading/mariaEntrySignal';

interface EntryResponse { hour: number; samples: MariaEntrySample[]; intervalMs: number; observedAt: number }
const quote = (value: number | null) => value === null ? '—' : `${(value * 100).toFixed(1)}¢`;

function AskLine({ samples, timeZone }: { samples: MariaEntrySample[]; timeZone: string }) {
  if (samples.length < 2) return null;
  const low = Math.min(...samples.map(item => item.ask));
  const high = Math.max(...samples.map(item => item.ask));
  const first = samples[0].observedAt;
  const span = Math.max(1, samples[samples.length - 1].observedAt - first);
  const points = samples.map(item => `${16 + (item.observedAt - first) / span * 268},${80 - (item.ask - low) / Math.max(.01, high - low) * 60}`).join(' ');
  return <div className="mt-4 rounded-xl border border-ink-800 bg-ink-950/40 p-3">
    <svg viewBox="0 0 300 100" role="img" aria-label={`Predicted outcome buy ask across ${samples.length} observations. First ${quote(samples[0].ask)}, latest ${quote(samples[samples.length - 1].ask)}.`} className="h-28 w-full">
      <line x1="16" x2="284" y1="80" y2="80" stroke="rgb(var(--ink-700))" strokeDasharray="3 5"/>
      <polyline points={points} fill="none" stroke="rgb(var(--accent-400))" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
      {samples.map((item, index) => <circle key={item.observedAt} cx={16 + (item.observedAt - first) / span * 268} cy={80 - (item.ask - low) / Math.max(.01, high - low) * 60} r={index === samples.length - 1 ? 4 : 2} fill="rgb(var(--accent-400))"><title>{formatBppTime(item.observedAt, timeZone)} · ask {quote(item.ask)}</title></circle>)}
    </svg>
    <div className="flex justify-between gap-3 text-[11px] text-ink-400"><span>{formatBppTime(first, timeZone)}</span><span>Observed ask · every ~3 min</span><span>{formatBppTime(samples[samples.length - 1].observedAt, timeZone)}</span></div>
  </div>;
}

export function MariaEntryWatch({ call, timeZone, advanced }: { call: MariaCall | null; timeZone: string; advanced: boolean }) {
  const [targetDrop, setTargetDrop] = useState(.05);
  const active = !!call && call.side !== 'skip' && Date.now() < call.hour + 3_600_000;
  const { data, error, loading } = useApi<EntryResponse>(active ? `/api/trading/maria/entry?hour=${call.hour}` : null, { intervalMs: 30_000 });
  const samples = data && data.hour === call?.hour ? data.samples : [];
  const signal = evaluateMariaEntry(samples, targetDrop, Date.now());
  const latest = signal?.latest;
  const spread = latest?.bid === null || latest?.bid === undefined ? null : latest.ask - latest.bid;
  const spotMove = latest?.btcOpen && latest.btcSpot ? (latest.btcSpot / latest.btcOpen - 1) * 100 : null;

  return <section className="rounded-2xl border border-ink-700 bg-ink-900 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold text-ink-100">Entry watch · this hour</h2><p className="mt-1 text-sm text-ink-400">Maria’s predicted outcome ask and BTC spot, sampled about every three minutes</p></div><span className="rounded-full border border-ink-700 px-3 py-1.5 text-xs text-ink-300">{samples.length} observations</span></div>
    {!call || call.side === 'skip' ? <p className="mt-4 text-sm text-ink-400">{call?.side === 'skip' ? 'Maria skipped this hour, so there is no entry to watch.' : 'Waiting for this hour’s sealed prediction.'}</p>
      : error && !samples.length ? <p className="mt-4 text-sm text-danger-400">Entry quotes are unavailable: {error}</p>
        : !signal ? <p className="mt-4 text-sm text-ink-400">{loading ? 'Looking for the first market quote…' : 'Waiting for a valid order book and BTC spot observation.'} Monitoring begins with the first quote this console sees.</p>
          : <>
            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-xl bg-ink-850 p-3"><p className="text-xs text-ink-400">Current buy ask</p><p className="mt-1 text-xl font-bold text-ink-100">{quote(latest!.ask)}</p></div>
              <div className="rounded-xl bg-ink-850 p-3"><p className="text-xs text-ink-400">Lowest observed</p><p className="mt-1 text-xl font-bold text-mint-300">{quote(signal.lowestAsk)}</p></div>
              <div className="rounded-xl bg-ink-850 p-3"><p className="text-xs text-ink-400">Since first quote</p><p className={`mt-1 text-xl font-bold ${signal.dip > 0 ? 'text-mint-300' : 'text-ink-100'}`}>{signal.dip >= 0 ? '−' : '+'}{quote(Math.abs(signal.dip))}</p></div>
              <div className="rounded-xl bg-ink-850 p-3"><p className="text-xs text-ink-400">BTC vs hour open</p><p className="mt-1 text-xl font-bold text-ink-100">{spotMove === null ? '—' : `${spotMove >= 0 ? '+' : ''}${spotMove.toFixed(2)}%`}</p></div>
            </div>
            <AskLine samples={samples} timeZone={timeZone}/>
            <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
              <label className="text-xs text-ink-300">Ask drop to flag for review <span className="block text-ink-500">Compared with the first quote this console observed</span><span className="mt-1 flex items-center gap-2"><input type="number" min="1" max="30" step="1" value={Math.round(targetDrop * 100)} onChange={event => setTargetDrop(Math.max(.01, Math.min(.30, Number(event.target.value || 5) / 100)))} className="w-20 rounded-lg border border-ink-700 bg-ink-850 px-2 py-1.5 text-sm text-ink-100"/>¢</span></label>
              <p className="text-xs text-ink-400">Bid {quote(latest!.bid)} · spread {quote(spread)} · best ask size {latest!.askSize?.toFixed(2) ?? '—'} shares</p>
            </div>
            <div role="status" className={`mt-4 rounded-xl border p-3 text-sm ${signal.review ? 'border-mint-500/40 bg-mint-500/10 text-mint-300' : 'border-ink-700 bg-ink-850 text-ink-300'}`}><b>{signal.review ? 'Price dip: review candidate' : 'Watching'}</b><p className="mt-1 text-xs leading-relaxed">{signal.reason}</p>{signal.review && advanced && <a href="#maria-ticket" className="mt-2 inline-block font-semibold underline">Review live ticket ↑</a>}</div>
          </>}
    <p className="mt-3 text-xs leading-relaxed text-ink-500">The ask is what a buy pays; the bid is what a sale receives. “Lowest observed” is retrospective, not a prediction of the hour’s best price. Quotes can change between samples and before confirmation. This watch never places an order.</p>
  </section>;
}
