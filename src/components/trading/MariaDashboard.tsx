'use client';

import { useEffect, useMemo, useState } from 'react';
import { PageHeader } from '@/components/console/PageHeader';
import { Spinner } from '@/components/ui';
import { apiFetch, useApi } from '@/lib/client/api';
import type { MariaAccuracy, MariaCandle, MariaHistoryCall, MariaTicket } from '@/lib/trading/maria';

type DashboardData = MariaTicket & {
  account: { connected: boolean; balanceUsd: number | null; buyApproved: boolean | null; error: string | null } | null;
  order: { state: string; orderId: string | null } | null;
  history: MariaHistoryCall[];
  candles: MariaCandle[];
  accuracy: MariaAccuracy | null;
};

const hourLabel = (value: number) => new Date(value).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC', hour12: false });
const price = (value: number | null | undefined) => value == null ? '—' : `$${value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const duration = (ms: number) => {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
};

function SignalChart({ candles, history, selected, currentHour, onSelect }: { candles: MariaCandle[]; history: MariaHistoryCall[]; selected: number | null; currentHour: number; onSelect: (hour: number) => void }) {
  const rows = candles.slice(-38);
  const calls = useMemo(() => new Map(history.map(call => [call.hour, call])), [history]);
  if (!rows.length) return <div className="flex h-80 items-center justify-center rounded-xl border border-ink-800 bg-ink-950/50 text-sm text-ink-400">BTC spot candles are temporarily unavailable. Recent sealed calls remain below.</div>;
  const high = Math.max(...rows.map(row => row.high));
  const low = Math.min(...rows.map(row => row.low));
  const top = 35, bottom = 282, left = 56, right = 946;
  const y = (value: number) => bottom - (value - low) / Math.max(1, high - low) * (bottom - top);
  const spacing = (right - left) / rows.length;
  const candleWidth = Math.max(5, Math.min(13, spacing * .46));
  const ticks = [0, 1, 2, 3, 4];
  return <div className="overflow-x-auto rounded-xl border border-ink-800 bg-ink-950/60">
    <svg viewBox="0 0 1000 335" role="img" aria-label="BTC spot hourly candles with Maria UP and DOWN predictions and HIT or MISS results" className="min-w-[720px] w-full">
      {ticks.map(index => { const level = high - (high - low) * index / 4; const axisY = y(level); return <g key={index}><line x1={left} x2={right} y1={axisY} y2={axisY} stroke="rgb(var(--ink-700))" strokeDasharray="3 7" opacity=".8"/><text x="988" y={axisY + 4} textAnchor="end" fill="rgb(var(--ink-400))" fontSize="12">${Math.round(level).toLocaleString()}</text></g>; })}
      {rows.map((row, index) => {
        const call = calls.get(row.hour);
        const x = left + (index + .5) * spacing;
        const up = row.close >= row.open;
        const color = up ? '#2fd4a3' : '#f26c79';
        const bodyTop = y(Math.max(row.open, row.close));
        const bodyHeight = Math.max(2, Math.abs(y(row.open) - y(row.close)));
        const active = selected === row.hour;
        const current = currentHour === row.hour;
        const marked = call?.side === 'up' || call?.side === 'down';
        const signalY = call?.side === 'up' ? 306 : 15;
        return <g key={row.hour} onClick={() => onSelect(row.hour)} className="cursor-pointer" tabIndex={0} role="button" aria-label={`${hourLabel(row.hour)} UTC candle. ${call ? `${call.side.toUpperCase()} call, ${call.hit === null ? 'pending' : call.hit ? 'hit' : 'miss'}` : 'no sealed call'}`} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onSelect(row.hour); } }}>
          <title>{`${hourLabel(row.hour)} UTC · open ${price(row.open)} · close ${price(row.close)}${call ? ` · Maria ${call.side.toUpperCase()} · ${call.hit === null ? 'pending' : call.hit ? 'HIT' : 'MISS'}` : ''}`}</title>
          {current && <g><rect x={x - spacing / 2 + 1} y="2" width={spacing - 2} height="313" rx="5" fill="#f5b13d" fillOpacity=".13" stroke="#f5b13d" strokeWidth="2"/><text x={x} y="71" fill="#ffd48b" fontSize="10" fontWeight="800" textAnchor="middle">LIVE</text></g>}
          {active && <rect x={x - spacing / 2 + 1} y="0" width={spacing - 2} height="335" fill="rgb(var(--accent-500))" opacity=".11"/>}
          <line x1={x} x2={x} y1={y(row.high)} y2={y(row.low)} stroke={color} strokeWidth="2"/>
          <rect x={x - candleWidth / 2} y={bodyTop} width={candleWidth} height={bodyHeight} rx="2" fill={color}/>
          {marked && <g><circle cx={x} cy={signalY} r="10" fill={call.hit === null ? '#d7a34a' : call.hit ? '#2fd4a3' : '#f26c79'} opacity=".95"/><text x={x} y={signalY + 4} fill="#071019" fontSize="12" fontWeight="800" textAnchor="middle">{call.side === 'up' ? '↑' : '↓'}</text>{call.hit !== null && <circle cx={x + 9} cy={signalY - 8} r="3.5" fill={call.hit ? '#9ef5d5' : '#ffbdc5'}/>}</g>}
          {index % 6 === 0 && <text x={x} y="329" textAnchor="middle" fill="rgb(var(--ink-400))" fontSize="11">{new Date(row.hour).toLocaleString(undefined, { day: 'numeric', hour: '2-digit', timeZone: 'UTC', hour12: false })}</text>}
          <rect x={x - spacing / 2} y="0" width={spacing} height="335" fill="transparent"/>
        </g>;
      })}
    </svg>
  </div>;
}

export function MariaDashboard() {
  const advanced = process.env.NEXT_PUBLIC_QRC_SURFACE === 'advanced';
  const { data, loading, error, reload, refreshing } = useApi<DashboardData>('/api/trading/maria', { intervalMs: 15_000 });
  const [selectedHour, setSelectedHour] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [orderError, setOrderError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const call = data?.call;
  const accuracy = data?.accuracy;
  const training = data?.history.filter(item => accuracy && item.hour >= accuracy.resetAt && item.hour < accuracy.resetAt + 24 * 3_600_000 && item.side !== 'skip' && item.hit !== null) ?? [];
  const trainingHits = training.filter(item => item.hit).length;
  const currentCandle = call ? data?.candles.find(item => item.hour === call.hour) : null;
  const selected = data?.history.find(item => item.hour === selectedHour) ?? data?.history[0] ?? null;
  const windowOpen = !!call && now < call.hour + 5 * 60_000;
  const canSubmit = advanced && !!data?.ready && !!data.account?.buyApproved && !data.order && windowOpen && !submitting;
  const submit = async () => {
    if (!canSubmit || !data?.call || !data.ask || !data.tokenId) return;
    const maxSpendUsd = Math.floor(data.stakeCap * 100) / 100;
    const confirmed = window.confirm(`Place one REAL Polymarket ${data.call.side.toUpperCase()} order?\n\nHour: ${hourLabel(data.call.hour)} UTC\nMaximum spend: ${price(maxSpendUsd)} pUSD, including fees\nMaximum price: ${data.ask.toFixed(3)} pUSD per share\nMarket: ${data.marketSlug}\n\nThis uses your wallet funds. Confirm this specific hourly order.`);
    if (!confirmed) return;
    setSubmitting(true);
    setOrderError('');
    try {
      await apiFetch('/api/trading/maria', { method: 'POST', json: { action: 'confirm-order', approved: true, hour: data.call.hour, seal: data.call.seal, tokenId: data.tokenId, maxPrice: data.ask, maxSpendUsd } });
      await reload();
    } catch (issue) { setOrderError(issue instanceof Error ? issue.message : 'Order status is unknown. Check Polymarket before retrying.'); await reload(); }
    finally { setSubmitting(false); }
  };

  return <div className="space-y-5">
    <PageHeader title="BPP9000 / Maria" subtitle={advanced ? 'Hourly BTC prediction · sealed by Qubic Church · manual Polymarket execution' : 'Hourly BTC prediction · sealed by Qubic Church · read-only Core view'}/>
    {loading && !data ? <div className="flex min-h-80 items-center justify-center"><Spinner/></div> : error && !data ? <div className="rounded-2xl border border-danger-500/40 bg-danger-500/10 p-6 text-danger-400">Maria is unavailable: {error}</div> : data && <>
      <section className={`grid gap-4 ${advanced ? 'lg:grid-cols-[minmax(0,1fr)_340px]' : ''}`}>
        <div className="overflow-hidden rounded-2xl border border-ink-700 bg-gradient-to-br from-ink-900 via-ink-900 to-ink-850 p-5 sm:p-7">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div><p className="text-xs font-semibold uppercase tracking-[.2em] text-accent-300">Current sealed call</p><p className="mt-2 text-sm text-ink-400">{call ? `${hourLabel(call.hour)}–${hourLabel(call.hour + 3_600_000)} UTC` : 'Waiting for this hour’s seal'}</p></div>
            <div className="rounded-full border border-ink-700 px-3 py-1.5 text-xs text-ink-300">{refreshing ? 'Syncing…' : `Updated ${new Date(data.observedAt).toLocaleTimeString()}`}</div>
          </div>
          <div className="mt-7 flex flex-wrap items-end justify-between gap-5">
            <div className="flex flex-wrap items-end gap-x-5 gap-y-2"><span className={`text-6xl font-black tracking-tight sm:text-7xl ${call?.side === 'up' ? 'text-mint-400' : call?.side === 'down' ? 'text-danger-400' : 'text-ink-300'}`}>{call?.side === 'up' ? '↑ UP' : call?.side === 'down' ? '↓ DOWN' : call?.side === 'skip' ? 'SKIP' : 'WAIT'}</span><span className="pb-2 text-sm text-ink-400">{call ? windowOpen ? `Entry closes in ${duration(call.hour + 5 * 60_000 - now)}` : now < call.hour + 3_600_000 ? `Candle closes in ${duration(call.hour + 3_600_000 - now)}` : 'Hour closed' : 'Maria seals shortly after the hour opens'}</span></div>
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3" aria-label={`Maria scored accuracy ${accuracy?.checked ? `${(accuracy.rate).toFixed(1)} percent, ${accuracy.hits} of ${accuracy.checked} calls right` : 'unavailable'}`}><p className="text-xs font-semibold uppercase tracking-widest text-amber-400">Maria accuracy</p><p className="mt-1 text-3xl font-bold text-ink-100">{accuracy?.checked ? `${accuracy.rate.toFixed(1)}%` : '—'}</p><p className="text-xs text-ink-300">{accuracy?.checked ? `${accuracy.hits} / ${accuracy.checked} scored calls` : 'Awaiting scored calls'}</p></div>
          </div>
          <div className="mt-7 grid gap-3 border-t border-ink-700 pt-5 sm:grid-cols-3">
            <div><p className="text-xs text-ink-400">Seal time</p><p className="mt-1 font-medium text-ink-100">{call ? new Date(call.sealedAt).toLocaleTimeString(undefined, { timeZone: 'UTC', hour12: false }) + ' UTC' : '—'}</p></div>
            <div><p className="text-xs text-ink-400">Qubic epoch</p><p className="mt-1 font-medium text-ink-100">{call?.epoch ?? '—'}</p></div>
            <div><p className="text-xs text-ink-400">Seal record</p><p className="mt-1 font-mono text-xs text-ink-300">{call ? `${call.seal.slice(0, 12)}…${call.seal.slice(-8)}` : '—'}</p></div>
          </div>
          {currentCandle && <div className="mt-7 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-700 bg-ink-950/40 px-4 py-3"><div><p className="text-xs text-ink-400">This hour’s BTC spot candle</p><p className="mt-1 text-lg font-semibold text-ink-100">{price(currentCandle.open)} <span className="font-normal text-ink-400">→</span> {price(currentCandle.close)}</p></div><span className={`rounded-full px-3 py-1 text-xs font-semibold ${currentCandle.close >= currentCandle.open ? 'bg-mint-500/15 text-mint-300' : 'bg-danger-500/15 text-danger-400'}`}>{currentCandle.close >= currentCandle.open ? '↑' : '↓'} {Math.abs((currentCandle.close / currentCandle.open - 1) * 100).toFixed(2)}% so far</span></div>}
        </div>
        {advanced && <div className="rounded-2xl border border-ink-700 bg-ink-900 p-5 sm:p-6">
          <div className="flex items-center justify-between"><p className="text-xs font-semibold uppercase tracking-[.18em] text-ink-400">Polymarket ticket</p><span className={`rounded-full px-2.5 py-1 text-xs ${data.account?.connected ? 'bg-mint-500/15 text-mint-300' : 'bg-danger-500/15 text-danger-400'}`}>{data.account?.connected ? 'Connected' : 'Unavailable'}</span></div>
          <p className="mt-5 text-3xl font-bold text-ink-100">{price(data.account?.balanceUsd)} <span className="text-sm font-normal text-ink-400">pUSD available</span></p>
          <div className="mt-5 divide-y divide-ink-800 border-y border-ink-800 text-sm">
            <div className="flex justify-between py-2.5"><span className="text-ink-400">Stake · 10% of wallet</span><b className="text-ink-100">{price(data.stakeCap)}</b></div>
            <div className="flex justify-between py-2.5"><span className="text-ink-400">{call?.side?.toUpperCase() ?? 'Outcome'} ask</span><b className="text-ink-100">{data.ask == null ? '—' : `${data.ask.toFixed(3)} pUSD`}</b></div>
            <div className="flex justify-between py-2.5"><span className="text-ink-400">Estimated shares</span><b className="text-ink-100">{data.shares ?? '—'}</b></div>
            <div className="flex justify-between py-2.5"><span className="text-ink-400">Estimated cost + fee</span><b className="text-ink-100">{price(data.estimatedCost)}</b></div>
          </div>
          <p className={`mt-4 text-sm ${canSubmit ? 'text-mint-300' : 'text-amber-400'}`}>{data.order ? `Order ${data.order.state}; another order is blocked for this hour.` : !data.account?.buyApproved && data.account?.connected ? 'Wallet buy approval is needed before placing an order.' : data.reason}</p>
          {data.account?.error && <p className="mt-2 text-xs text-danger-400">{data.account.error}</p>}
          <button type="button" onClick={() => void submit()} disabled={!canSubmit} className="mt-5 w-full rounded-xl bg-accent-500 px-4 py-3 font-semibold text-white transition hover:bg-accent-400 disabled:cursor-not-allowed disabled:bg-ink-700 disabled:text-ink-400">{submitting ? 'Submitting…' : 'Review & confirm real order'}</button>
          {orderError && <p className="mt-3 text-sm text-danger-400">{orderError}</p>}
          <div className="mt-3 flex justify-between gap-3 text-xs"><a href={data.marketUrl ?? 'https://polymarket.com'} target="_blank" rel="noopener noreferrer" className="text-accent-300 underline">View Polymarket market ↗</a><a href="https://docs.polymarket.com/trading/wallets-auth.md#set-up-trading-approvals" target="_blank" rel="noopener noreferrer" className="text-ink-400 underline">Trading approval help ↗</a></div>
        </div>}
      </section>

      <section className="rounded-2xl border border-ink-700 bg-ink-900 p-4 sm:p-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-xl font-semibold text-ink-100">Prediction on the candle</h2><p className="mt-1 text-sm text-ink-400">BTC/USDT spot · 1 hour · UTC · arrows show Maria’s sealed direction</p></div><div className="flex items-center gap-4 text-xs text-ink-400"><span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-amber-400"/>Live hour</span><span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-mint-400"/>Hit</span><span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full bg-danger-400"/>Miss</span></div></div>
        <SignalChart candles={data.candles} history={data.history} selected={selected?.hour ?? null} currentHour={Math.floor(now / 3_600_000) * 3_600_000} onSelect={setSelectedHour}/>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-ink-850 px-4 py-3 text-sm">
          {selected ? <><div><span className="font-semibold text-ink-100">{hourLabel(selected.hour)} UTC</span><span className={`ml-3 font-bold ${selected.side === 'up' ? 'text-mint-300' : selected.side === 'down' ? 'text-danger-400' : 'text-ink-400'}`}>{selected.side.toUpperCase()}</span><span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-semibold ${selected.hit === null ? 'bg-amber-500/15 text-amber-400' : selected.hit ? 'bg-mint-500/15 text-mint-300' : 'bg-danger-500/15 text-danger-400'}`}>{selected.side === 'skip' ? 'NO CALL' : selected.hit === null ? 'PENDING' : selected.hit ? 'HIT' : 'MISS'}</span></div><div className="text-ink-400">{price(selected.open)} → {price(selected.close)}{selected.went && ` · BTC ${selected.went.toUpperCase()}`}</div></> : <span className="text-ink-400">Select a candle or a recent call for details.</span>}
        </div>
      </section>

      <section className="rounded-2xl border border-ink-700 bg-ink-900 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-xl font-semibold text-ink-100">Recent sealed calls</h2><p className="mt-1 text-xs text-ink-400">Qubic Church scored record · training hours 1–24 excluded · skips and pending excluded</p></div><a href="https://qubic.church/bpp9000/maria" target="_blank" rel="noopener noreferrer" className="text-sm text-accent-300 underline">Qubic Church source ↗</a></div>
        <div className="mt-4 grid gap-2 sm:grid-cols-3"><div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3"><p className="text-xs text-ink-400">Scored accuracy</p><p className="mt-1 text-2xl font-bold text-ink-100">{accuracy?.checked ? `${accuracy.rate.toFixed(1)}%` : '—'}</p><p className="text-xs text-ink-300">{accuracy ? `${accuracy.hits} right / ${accuracy.checked} checked` : 'Source score unavailable'}</p></div><div className="rounded-xl border border-ink-800 bg-ink-850 p-3"><p className="text-xs text-ink-400">Last 24 hours</p><p className="mt-1 text-2xl font-bold text-ink-100">{accuracy?.last24Checked ? `${(accuracy.last24Hits / accuracy.last24Checked * 100).toFixed(1)}%` : '—'}</p><p className="text-xs text-ink-300">{accuracy ? `${accuracy.last24Hits} right / ${accuracy.last24Checked} checked` : 'Source score unavailable'}</p></div><div className="rounded-xl border border-ink-800 bg-ink-850 p-3"><p className="text-xs text-ink-400">Training · not scored</p><p className="mt-1 text-2xl font-bold text-ink-100">{training.length ? `${(trainingHits / training.length * 100).toFixed(1)}%` : '—'}</p><p className="text-xs text-ink-300">{trainingHits} right / {training.length} checked</p></div></div>
        <div className="mt-4 grid max-h-72 grid-cols-2 gap-2 overflow-auto sm:grid-cols-3 lg:grid-cols-6">{data.history.slice(0, 30).map(item => <button key={item.hour} type="button" onClick={() => setSelectedHour(item.hour)} className={`rounded-xl border p-3 text-left transition hover:border-accent-500 ${selected?.hour === item.hour ? 'border-accent-500 bg-accent-500/10' : 'border-ink-800 bg-ink-850'}`}><span className="block text-xs text-ink-400">{hourLabel(item.hour)} UTC</span><span className={`mt-2 block text-lg font-bold ${item.side === 'up' ? 'text-mint-300' : item.side === 'down' ? 'text-danger-400' : 'text-ink-400'}`}>{item.side === 'up' ? '↑ UP' : item.side === 'down' ? '↓ DOWN' : 'SKIP'}</span><span className={`mt-1 block text-xs font-semibold ${item.hit === null ? 'text-amber-400' : item.hit ? 'text-mint-300' : 'text-danger-400'}`}>{item.side === 'skip' ? 'NO CALL' : item.hit === null ? 'PENDING' : item.hit ? 'HIT' : 'MISS'}</span></button>)}</div>
        <p className="mt-4 text-xs text-ink-500">Hit/miss is Qubic Church’s BTC spot result for the sealed hour. A Polymarket contract can settle differently on very small moves. {advanced ? 'The ticket requires your confirmation each hour; no order is automatic.' : 'Core is read-only and cannot place orders.'}</p>
      </section>
    </>}
  </div>;
}
