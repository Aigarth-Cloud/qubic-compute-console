'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/console/PageHeader';
import { LineChart } from '@/components/charts';
import { Callout, Panel, Spinner } from '@/components/ui';
import { apiFetch, useApi } from '@/lib/client/api';
import type { TradingState } from '@/lib/trading/store';
import { QubicMarket } from '@/components/trading/QubicMarket';
import { MariaDashboard } from '@/components/trading/MariaDashboard';

type Payload = TradingState & { environment: string; executionEnabled: boolean; signalVerification: string; testnetEnabled: boolean; liveEnabled: boolean };
const money = (v: number | null | undefined) => v == null ? '—' : `${v.toFixed(2)} USDT`;
const when = (v: number | null | undefined) => v == null ? '—' : new Date(v).toLocaleString();

function Candles({ candles }: { candles: TradingState['candles'] }) {
  const [count, setCount] = useState(48);
  const rows = candles.slice(-count);
  if (!rows.length) return <p className="text-sm text-ink-400">Awaiting Binance BTCUSDT candles.</p>;
  const high = Math.max(...rows.map(c => c.high)), low = Math.min(...rows.map(c => c.low));
  const y = (p: number) => 240 - (p - low) / Math.max(1, high - low) * 220;
  return <div>
    <div className="mb-3 flex gap-2 text-xs">{[24, 48, 72].map(n => <button type="button" key={n} onClick={() => setCount(n)} className={`rounded-lg border px-3 py-1 ${count === n ? 'border-accent-500 text-accent-400' : 'border-ink-700 text-ink-400'}`}>{n}h</button>)}</div>
    <svg viewBox="0 0 900 260" role="img" aria-label="Hourly BTCUSDT candlesticks" className="w-full rounded-lg bg-ink-950/40">
      {[0, 1, 2, 3, 4].map(i => <g key={i}><line x1="0" x2="900" y1={20 + i * 55} y2={20 + i * 55} stroke="#334155" opacity=".5"/><text x="5" y={17 + i * 55} fill="#94a3b8" fontSize="10">{(high - (high-low)*i/4).toFixed(0)}</text></g>)}
      {rows.map((c, i) => { const x = 65 + i * 825 / rows.length, color = c.close >= c.open ? '#34d399' : '#fb7185'; const top = y(Math.max(c.open, c.close)); return <g key={c.at}><title>{new Date(c.at).toLocaleString()} O {c.open} H {c.high} L {c.low} C {c.close}</title><line x1={x} x2={x} y1={y(c.high)} y2={y(c.low)} stroke={color} strokeWidth="2"/><rect x={x-3} y={top} width="6" height={Math.max(2, Math.abs(y(c.open)-y(c.close)))} fill={color}/></g>; })}
    </svg>
    <p className="mt-2 text-xs text-ink-500">Binance USDⓈ-M hourly candles · your local time · no trades or prediction overlays while signals are unverified</p>
  </div>;
}

interface Scenario { capital: number; winRate: number; winMove: number; lossMove: number; trades: number; risk: number; leverage: number; costs: number; drawdown: number; deposit: number }
const initial: Scenario = { capital: 100, winRate: 50, winMove: 0.6, lossMove: 0.6, trades: 1, risk: 0.5, leverage: 2, costs: 0.12, drawdown: 10, deposit: 0 };
const DAYS = Math.round((Date.UTC(2027, 3, 30) - Date.UTC(2026, 10, 25)) / 86400_000);
function simulate(s: Scenario) {
  let seed = 81621;
  const random = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  const outcomes: number[] = []; let breaches = 0, targets = 0;
  const daily: number[][] = Array.from({ length: DAYS }, () => []);
  for (let run = 0; run < 500; run++) {
    let equity = s.capital, peak = equity, breached = false;
    for (let day = 0; day < DAYS; day++) {
      equity += s.deposit;
      for (let trade = 0; trade < s.trades; trade++) {
        if (equity <= 0 || breached) break;
        const notional = Math.min(equity * s.leverage, s.risk / Math.max(0.000001, (s.lossMove + s.costs) / 100));
        const win = random() * 100 < s.winRate;
        equity += notional * ((win ? s.winMove : -s.lossMove) - s.costs) / 100;
        peak = Math.max(peak, equity);
        if (peak - equity >= s.drawdown || equity <= 0) breached = true;
      }
      daily[day].push(equity);
    }
    if (breached) breaches++;
    if (!breached && equity >= 1_000_000) targets++;
    outcomes.push(equity);
  }
  outcomes.sort((a,b) => a-b);
  return { p10: outcomes[50], median: outcomes[250], p90: outcomes[450], breaches: breaches / 5, targets: targets / 5,
    curve: daily.map(values => values.sort((a,b) => a-b)[250]) };
}
function Laboratory() {
  const [s, set] = useState(initial);
  const [logScale, setLogScale] = useState(false);
  const result = useMemo(() => simulate(s), [s]);
  const fields: Array<[keyof Scenario, string, number, number]> = [['capital','Starting USDT',1,1000000],['winRate','Assumed win rate %',0,100],['winMove','Average winning BTC move %',0,20],['lossMove','Average losing BTC move %',0.01,20],['trades','Trades per day',0,24],['risk','Planned loss per trade USDT',0.01,1000],['leverage','Maximum leverage',1,2],['costs','Round-trip fees + slippage %',0,5],['drawdown','Drawdown cutoff USDT',1,100000],['deposit','Daily deposit USDT',0,100000]];
  const breakEven = (s.lossMove + s.costs) / Math.max(0.000001, s.winMove + s.lossMove) * 100;
  const required = (Math.pow(1_000_000 / Math.max(1, s.capital), 1 / DAYS) - 1) * 100;
  const values = result.curve.map(v => logScale ? Math.log10(Math.max(1, v)) : v);
  const vMin = Math.min(...values), vMax = Math.max(...values);
  const line = values.map((v,i) => `${i ? 'L' : 'M'}${(i/(values.length-1)*800).toFixed(1)},${(200 - (v-vMin)/Math.max(0.001,vMax-vMin)*180).toFixed(1)}`).join(' ');
  return <Panel><h2 className="text-lg font-semibold text-ink-100">April 30, 2027 compounding laboratory</h2><p className="mt-1 text-sm text-ink-400">Hypothetical futures scenarios from Nov 25, 2026. Monte Carlo: 500 seeded paths. Assumptions are editable; these are not observed results.</p>
    <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{fields.map(([key,label,min,max]) => <label key={key} className="text-xs text-ink-400">{label}<input type="number" min={min} max={max} step={key === 'trades' || key === 'leverage' ? 1 : 0.01} value={s[key]} onChange={e => set(old => ({ ...old, [key]: Math.min(max, Math.max(min, Number(e.target.value) || 0)) }))} className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-ink-100"/></label>)}</div>
    <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{[['Median',money(result.median)],['10th percentile',money(result.p10)],['90th percentile',money(result.p90)],['Drawdown breach',`${result.breaches.toFixed(1)}%`],['Reach 1m',`${result.targets.toFixed(1)}%`]].map(([label,value]) => <div key={label} className="rounded-lg border border-ink-800 p-3"><div className="text-xs text-ink-400">{label}</div><div className="mt-1 font-semibold text-ink-100">{value}</div></div>)}</div>
    <div className="mt-5"><button type="button" onClick={() => setLogScale(!logScale)} className="mb-2 rounded-lg border border-ink-700 px-3 py-1 text-xs text-ink-300">{logScale ? 'Logarithmic' : 'Linear'} equity scale · toggle</button><svg viewBox="0 0 800 210" role="img" aria-label="Hypothetical median equity curve" className="w-full rounded-lg bg-ink-950/40"><line x1="0" x2="800" y1="200" y2="200" stroke="#475569"/><path d={line} fill="none" stroke="#2dd4bf" strokeWidth="3"/></svg><div className="flex justify-between text-xs text-ink-500"><span>Nov 25, 2026</span><span>Apr 30, 2027</span></div></div>
    <p className="mt-4 text-xs text-ink-400">Break-even assumed win rate: {breakEven.toFixed(1)}% · Required compounded daily return: {required.toFixed(2)}% · Position notional is capped by available equity × leverage and the planned stop loss. Costs apply on both wins and losses. Funding is excluded because no future funding path is known.</p>
  </Panel>;
}

function ResearchPage() {
  const { data, loading, error, reload } = useApi<Payload>('/api/trading', { intervalMs: 15_000 });
  const [filter, setFilter] = useState('');
  const [actionError, setActionError] = useState('');
  const act = async (action: string, approved = false) => { try { await apiFetch('/api/trading', { method: 'POST', json: { action, approved } }); setActionError(''); reload(); } catch (e) { setActionError(e instanceof Error ? e.message : 'Control failed'); } };
  const csv = () => { if (!data) return; const rows = [['time','kind','detail'],...data.events.map(e => [new Date(e.at).toISOString(),e.kind,e.detail])]; const blob = new Blob([rows.map(row => row.map(v => `"${String(v).replaceAll('"','""')}"`).join(',')).join('\n')],{type:'text/csv'}); const a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='bpp9000-journal.csv'; a.click(); URL.revokeObjectURL(a.href); };
  if (loading && !data) return <Spinner/>;
  if (error && !data) return <Callout tone="danger" title="Trading data unavailable">{error}</Callout>;
  if (!data) return null;
  const latest = data.signals[0];
  const trades = data.paper.trades;
  const wins = trades.filter(t => t.netPnl > 0);
  const losses = trades.filter(t => t.netPnl < 0);
  const realized = trades.reduce((sum,t) => sum + t.netPnl, 0);
  const grossWins = wins.reduce((sum,t) => sum + t.netPnl, 0);
  const grossLoss = -losses.reduce((sum,t) => sum + t.netPnl, 0);
  const position = data.paper.position;
  const equity = data.equity;
  const unrealized = equity - data.paper.cash;
  const available = equity - (position?.margin ?? 0);
  let peak = 100, drawdown = 0;
  for (const point of data.equityHistory) { peak = Math.max(peak, point.equity); drawdown = Math.max(drawdown, peak - point.equity); }
  return <div className="space-y-5"><PageHeader title="BPP9000 Trading" subtitle="Maria hourly Polymarket ticket and separate Binance futures paper research"/>
    <Callout tone="warning" title={data.paper.sourcePolicy === 'official' ? 'SELECT A PAPER SIGNAL SOURCE' : data.paper.sourcePolicy === 'polymarket' ? 'POLYMARKET PRICE SIGNAL · PAPER ONLY' : 'RECONSTRUCTED CALLS · PAPER ONLY'}>{data.paper.sourcePolicy === 'official' ? 'The Binance futures paper engine needs a separate signal source. Its Polymarket option aggregates four 15-minute market prices; it does not use Maria’s sealed BPP9000 prediction.' : data.paper.sourcePolicy === 'polymarket' ? 'This separate paper strategy derives a direction from four upcoming Polymarket BTC 15-minute market prices and tracks a Binance futures position. It does not copy Maria and sends no orders.' : 'Paper decisions use only calls this console observed before the forecast interval. These are reconstructed Qubic calls, not official predictions. No real orders are sent.'}</Callout>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[['Paper equity',money(equity)],['Available margin',money(available)],['Realized / unrealized P&L',`${money(realized)} / ${money(unrealized)}`],['Current signal',latest ? `${latest.direction} · ${latest.verified ? 'VERIFIED' : 'RECONSTRUCTED'}` : 'Awaiting observation'],['Forecast window',latest ? `${when(latest.targetAt-3_600_000)} → ${when(latest.targetAt)}` : '—'],['Signal age',latest ? `${Math.max(0,Math.floor((Date.now()-latest.firstSeenAt)/60_000))} min since first seen` : '—'],['Engine',`${data.status.toUpperCase()} · PAPER`],['Market sync',when(data.marketAt)],['Signal sync',when(data.signalAt)],['BTC mark',data.mark ? money(data.mark) : '—']].map(([label,value]) => <div key={label} className="rounded-xl border border-ink-800 bg-ink-900/70 p-4"><p className="text-xs text-ink-400">{label}</p><p className="mt-2 text-lg font-semibold text-ink-100">{value}</p></div>)}</div>
    {data.lastError && <Callout tone="danger" title="Synchronization failed">{data.lastError}</Callout>}
    <div className="flex flex-wrap gap-2 text-sm">{data.paper.sourcePolicy !== 'polymarket' && <button type="button" onClick={() => act('select-polymarket-paper-source', true)} className="rounded-lg border border-amber-700 px-3 py-2 text-amber-300">Use 15m market-price paper signal</button>}{data.paper.sourcePolicy === 'official' ? <button type="button" onClick={() => act('select-reconstructed-paper-source', true)} className="rounded-lg border border-ink-700 px-3 py-2 text-ink-300">Use Qubic reconstructed calls</button> : <button type="button" onClick={() => act('select-official-only')} className="rounded-lg border border-ink-700 px-3 py-2 text-ink-300">Require official calls</button>}<button type="button" onClick={() => act('start')} className="rounded-lg border border-ink-700 px-3 py-2 text-ink-300">Start / Resume</button><button type="button" onClick={() => act('pause')} className="rounded-lg border border-ink-700 px-3 py-2 text-ink-300">Pause</button><button type="button" onClick={() => act('emergency-stop')} className="rounded-lg border border-rose-700 px-3 py-2 text-rose-400">Emergency Stop</button><span className="self-center text-xs text-ink-500">Testnet and Live execution disabled</span></div>
    {actionError && <p className="text-sm text-amber-400">{actionError}</p>}
    <Panel><h2 className="mb-4 text-lg font-semibold text-ink-100">BTCUSDT · hourly</h2><Candles candles={data.candles}/></Panel>
    <div className="grid gap-5 lg:grid-cols-2"><Panel><h2 className="text-lg font-semibold text-ink-100">Forward call observations</h2><p className="mt-1 text-xs text-ink-400">{data.paper.sourcePolicy === 'polymarket' ? 'Polymarket BTC Up/Down contracts aggregated into hourly BPP calls · recorded on first sight' : 'Qubic Report relay · source claims, recorded on first sight · no retroactive entry'}</p><div className="mt-4 max-h-72 overflow-auto text-sm">{data.signals.length ? data.signals.slice(0,30).map(s => <div key={s.id} className="border-t border-ink-800 py-2"><b className="text-ink-100">{s.direction}</b> <span className="text-ink-400">target {when(s.targetAt)} · published {when(s.publishedAt)} · first seen {when(s.firstSeenAt)}</span><div className="text-amber-400">{s.decision}</div></div>) : <p className="text-ink-400">No call observed yet.</p>}</div></Panel>
      <Panel><h2 className="text-lg font-semibold text-ink-100">Paper position</h2>{position ? <div className="mt-3 space-y-2 text-sm text-ink-300"><p>{position.direction} · {position.quantity} BTC · 2× isolated</p><p>Entry {money(position.entryPrice)} · Mark {money(data.mark)} · Stop {money(position.stopPrice)}</p><p>Margin {money(position.margin)} · Unrealized net {money(unrealized)}</p><p>Hourly exit {when(position.exitAt)} · estimated closing costs included in unrealized P&L</p>{position.fundingAt && <p>Funding boundary {when(position.fundingAt)} · assumed rate {((position.fundingRate ?? 0)*100).toFixed(4)}%</p>}<button type="button" onClick={() => act('manual-close')} className="rounded-lg border border-rose-700 px-3 py-2 text-rose-400">Close paper position</button></div> : <p className="mt-3 text-sm text-ink-400">No open paper position.</p>}<div className="mt-4 rounded-lg border border-ink-800 p-3 text-sm text-ink-300">Market order minimum: {data.filters ? `${data.filters.minQty} BTC and ${data.filters.minNotional} USDT notional · ${data.filters.stepSize} BTC step` : 'awaiting exchange filters'}</div></Panel></div>
    <Panel><h2 className="text-lg font-semibold text-ink-100">Observed paper performance</h2><div className="mt-3 grid gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">{[['Closed trades',String(trades.length)],['Win rate',trades.length ? `${(100*wins.length/trades.length).toFixed(1)}%` : '—'],['Profit factor',grossLoss ? (grossWins/grossLoss).toFixed(2) : '—'],['Maximum drawdown',money(drawdown)],['Average winner',wins.length ? money(grossWins/wins.length) : '—'],['Average loser',losses.length ? money(-grossLoss/losses.length) : '—']].map(([label,value])=><div key={label} className="rounded-lg border border-ink-800 p-3"><p className="text-xs text-ink-400">{label}</p><p className="mt-1 text-ink-100">{value}</p></div>)}</div>{data.equityHistory.length > 1 && <div className="mt-4"><LineChart series={[{key:'equity',label:'Paper equity',color:'#2dd4bf',values:data.equityHistory.map(p=>p.equity)}]} labels={data.equityHistory.map(p=>new Date(p.at).toLocaleTimeString())} height={190} formatValue={v=>`${v.toFixed(2)} USDT`}/></div>}<p className="mt-2 text-xs text-ink-500">Actual paper results only. Simulated fee: 0.05% per side; slippage: 0.02% per side. Funding uses the rate observed at entry when a funding boundary falls inside the position; it is an estimate. Buy-and-hold comparison waits for a settled forward-test period.</p></Panel>
    {trades.length > 0 && <Panel><h2 className="text-lg font-semibold text-ink-100">Trade journal</h2><div className="mt-3 max-h-64 overflow-auto text-sm">{trades.slice().reverse().map(t=><div key={t.id} className="border-t border-ink-800 py-2 text-ink-300">{when(t.entryAt)} · {t.direction} {t.quantity} BTC · {money(t.entryPrice)} → {money(t.exitPrice)} · {t.reason} · net {money(t.netPnl)} · funding {money(t.fundingPaid)}</div>)}</div></Panel>}
    <Panel><div className="flex items-center justify-between"><h2 className="text-lg font-semibold text-ink-100">Audit journal</h2><button type="button" onClick={csv} className="rounded-lg border border-ink-700 px-3 py-1 text-xs text-ink-300">Export CSV</button></div><input type="search" aria-label="Search journal" placeholder="Filter events" value={filter} onChange={e=>setFilter(e.target.value)} className="my-3 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-ink-100"/><div className="max-h-60 overflow-auto text-sm">{data.events.filter(e=>`${e.kind} ${e.detail}`.toLowerCase().includes(filter.toLowerCase())).map(e=><div key={e.id} className="border-t border-ink-800 py-2 text-ink-300"><span className="text-ink-500">{when(e.at)} · </span>{e.kind}: {e.detail}</div>)}</div></Panel>
    <Laboratory/>
  </div>;
}

export default function TradingPage() {
  const [tab, setTab] = useState<'maria' | 'paper' | 'qubic'>('maria');
  const tabs = [['maria', 'BPP9000 / Maria'], ['paper', 'Paper research'], ['qubic', 'QUBIC market']] as const;
  return <div className="space-y-5"><div className="flex flex-wrap gap-2 border-b border-ink-800 pb-3" role="tablist" aria-label="Trading views">{tabs.map(([key,label]) => <button key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => setTab(key)} className={`rounded-lg px-4 py-2 text-sm ${tab === key ? 'bg-accent-500/15 text-accent-300' : 'text-ink-400 hover:text-ink-100'}`}>{label}</button>)}</div>{tab === 'qubic' ? <QubicMarket/> : tab === 'maria' ? <MariaDashboard/> : <ResearchPage/>}</div>;
}
