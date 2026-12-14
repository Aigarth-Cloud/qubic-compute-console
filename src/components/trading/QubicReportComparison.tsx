'use client';

import { useApi } from '@/lib/client/api';
import { formatBppHour, formatBppTime } from '@/lib/client/bppTimeZone';
import type { MariaCall } from '@/lib/trading/maria';
import type { ReportBtcCall, ReportBtcSnapshot } from '@/lib/trading/qubicReportBtc';

const HOUR = 3_600_000;
const rate = (value: number | null | undefined) => value == null ? '—' : `${(value * 100).toFixed(1)}%`;

function CallCard({ title, call, timeZone }: { title: string; call: ReportBtcCall | null; timeZone: string }) {
  return <div className="rounded-xl border border-ink-800 bg-ink-950/40 p-3">
    <p className="text-xs font-semibold uppercase tracking-wider text-ink-400">{title}</p>
    <p className={`mt-2 text-2xl font-bold ${call?.side === 'up' ? 'text-mint-300' : call?.side === 'down' ? 'text-danger-400' : 'text-ink-300'}`}>{call ? `${call.side === 'up' ? '↑' : '↓'} ${call.side.toUpperCase()}` : '—'}</p>
    <p className="mt-1 text-xs text-ink-400">{call ? `${formatBppHour(call.startAt, timeZone)}–${formatBppHour(call.startAt + HOUR, timeZone)} ${timeZone}` : 'No verified early call'}</p>
    {call && <p className="mt-2 text-xs text-ink-300">Fixed {formatBppTime(call.madeAt, timeZone)} · {Math.round((call.startAt - call.madeAt) / 60_000)} min before open</p>}
  </div>;
}

export function QubicReportComparison({ mariaCall, timeZone }: { mariaCall: MariaCall | null; timeZone: string }) {
  const { data, error, loading } = useApi<ReportBtcSnapshot>('/api/trading/report-btc', { intervalMs: 30_000 });
  const currentHour = Math.floor(Date.now() / HOUR) * HOUR;
  const running = data?.running?.startAt === currentHour ? data.running : null;
  const upcoming = data?.upcoming?.startAt === currentHour + HOUR ? data.upcoming : null;
  const comparable = !!running && !!mariaCall && mariaCall.hour === running.startAt && mariaCall.side !== 'skip';
  return <section className="rounded-2xl border border-ink-700 bg-ink-900 p-4 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-xl font-semibold text-ink-100">Earlier colony call · Qubic Report</h2><p className="mt-1 max-w-2xl text-sm leading-relaxed text-ink-400">A separate public Qubic node view fixes its colony call before the hour opens. Compare it with Maria’s later sealed call; the two methods share Qubic network data.</p></div><a href="https://report.qubic.tools/dashboard/btc.html" target="_blank" rel="noopener noreferrer" className="text-sm text-accent-300 underline">View source ↗</a></div>
    {error && !data ? <p className="mt-4 text-sm text-ink-400">Qubic Report is unavailable: {error}. Maria’s call above is unaffected.</p> : loading && !data ? <p className="mt-4 text-sm text-ink-400">Reading the independent report…</p> : data ? <>
      <div className="mt-4 grid gap-3 sm:grid-cols-2"><CallCard title="This hour · report" call={running} timeZone={timeZone}/><CallCard title="Next hour · report only" call={upcoming} timeZone={timeZone}/></div>
      <p className="mt-3 rounded-xl border border-ink-800 bg-ink-850/50 px-3 py-2 text-sm text-ink-300">{comparable ? `This hour: Maria ${mariaCall!.side.toUpperCase()} · Report ${running!.side.toUpperCase()} · ${mariaCall!.side === running!.side ? 'same direction' : 'different directions'}.` : 'This hour: wait for both source calls before comparing them.'} Agreement is an observation, not an extra independent vote.</p>
      <div className="mt-4 grid gap-2 sm:grid-cols-3"><div className="rounded-xl border border-ink-800 p-3"><p className="text-xs text-ink-400">Report · last 24 calls</p><p className="mt-1 text-lg font-semibold text-ink-100">{data.last24 ? `${data.last24.hits}/${data.last24.calls} · ${rate(data.last24.rate)}` : '—'}</p></div><div className="rounded-xl border border-ink-800 p-3"><p className="text-xs text-ink-400">Always UP · same hours</p><p className="mt-1 text-lg font-semibold text-ink-100">{rate(data.last24?.alwaysUp)}</p></div><div className="rounded-xl border border-ink-800 p-3"><p className="text-xs text-ink-400">Report · epoch {data.epoch}</p><p className="mt-1 text-lg font-semibold text-ink-100">{data.epochScore ? `${data.epochScore.hits}/${data.epochScore.calls} · ${rate(data.epochScore.rate)}` : '—'}</p></div></div>
      <p className="mt-3 text-xs leading-relaxed text-ink-500">Qubic Report’s colony uses its own network-selection rule and on-chain BTC oracle. Its hit rates are separate from Maria’s Binance-candle score and from Polymarket P&amp;L. The next-hour call is not a Maria ticket. No order is placed or approved here. Feed checked at {formatBppTime(data.fetchedAt, timeZone)} {timeZone}.</p>
    </> : null}
  </section>;
}
