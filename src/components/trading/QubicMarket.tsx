'use client';

import { useMemo, useState } from 'react';
import { Panel, Spinner } from '@/components/ui';
import { compact, usd, usdTiny, useApi } from '@/lib/client/api';
import type { DepthLevel, VenueBook } from '@/lib/trading/qubicDepth';
import { estimateBuyToPrice } from '@/lib/trading/sweep';

type Payload = { at: number; books: VenueBook[] };
type Side = 'bids' | 'asks';
const bands = [0.5, 1, 2, 5, 10];
const pct = (value: number) => `${value.toFixed(2)}%`;

function total(rows: DepthLevel[]) {
  return rows.reduce((sum, row) => sum + row.notionalUsd, 0);
}

function within(books: VenueBook[], side: Side, center: number, percent: number) {
  const edge = center * (side === 'bids' ? 1 - percent / 100 : 1 + percent / 100);
  return total(books.flatMap(book => book[side].filter(row => side === 'bids' ? row.priceUsd >= edge : row.priceUsd <= edge)));
}

function DepthCurve({ books, center }: { books: VenueBook[]; center: number }) {
  const points = [0, ...bands];
  const bidValues = points.map(p => within(books, 'bids', center, p));
  const askValues = points.map(p => within(books, 'asks', center, p));
  const max = Math.max(1, ...bidValues, ...askValues);
  const x = (i: number, side: Side) => side === 'bids' ? 400 - i * 72 : 400 + i * 72;
  const y = (v: number) => 205 - v / max * 170;
  const path = (values: number[], side: Side) => values.map((v, i) => `${i ? 'L' : 'M'}${x(i, side)},${y(v)}`).join(' ');
  return <div>
    <svg viewBox="0 0 800 235" role="img" aria-label="Cumulative QUBIC order book depth by distance from the reference price" className="w-full rounded-xl bg-ink-950/50">
      {[0, 0.25, 0.5, 0.75, 1].map(f => <line key={f} x1="30" x2="770" y1={y(max * f)} y2={y(max * f)} stroke="#334155" strokeDasharray="3 5" />)}
      <line x1="400" x2="400" y1="20" y2="210" stroke="#64748b" strokeDasharray="4 4" />
      <path d={path(bidValues, 'bids')} fill="none" stroke="#34d399" strokeWidth="3" />
      <path d={path(askValues, 'asks')} fill="none" stroke="#fb7185" strokeWidth="3" />
      {bidValues.map((v, i) => <circle key={`b${i}`} cx={x(i, 'bids')} cy={y(v)} r="4" fill="#34d399"><title>{bands[i - 1] ?? 0}% below: {usd(v)}</title></circle>)}
      {askValues.map((v, i) => <circle key={`a${i}`} cx={x(i, 'asks')} cy={y(v)} r="4" fill="#fb7185"><title>{bands[i - 1] ?? 0}% above: {usd(v)}</title></circle>)}
      <text x="35" y="225" fill="#94a3b8" fontSize="12">−10%</text><text x="385" y="225" fill="#94a3b8" fontSize="12">mid</text><text x="735" y="225" fill="#94a3b8" fontSize="12">+10%</text>
    </svg>
    <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs"><span className="text-emerald-400">● Buy orders / bids</span><span className="text-ink-400">Cumulative visible USD at each distance from reference</span><span className="text-rose-400">● Sell orders / asks</span></div>
  </div>;
}

function ladder(books: VenueBook[], center: number, side: Side) {
  const width = 0.0025; // quarter-percent USD bins across all venues and quote currencies
  const bins = new Map<number, { quantity: number; notional: number; exchanges: Set<string> }>();
  for (const book of books) for (const row of book[side]) {
    const offset = (row.priceUsd / center - 1) / width;
    if (side === 'bids' && (offset < -40 || offset >= 0)) continue;
    if (side === 'asks' && (offset < 0 || offset > 40)) continue;
    const index = Math.floor(offset);
    const bin = bins.get(index) ?? { quantity: 0, notional: 0, exchanges: new Set<string>() };
    bin.quantity += row.quantityQubic;
    bin.notional += row.notionalUsd;
    bin.exchanges.add(book.exchange);
    bins.set(index, bin);
  }
  return [...bins].sort(([a], [b]) => side === 'bids' ? b - a : a - b).slice(0, 18).map(([index, bin]) => ({
    price: center * (1 + (index + 0.5) * width),
    ...bin,
  }));
}

function BuyToPrice({ books, center }: { books: VenueBook[]; center: number }) {
  const [targetPrice, setTargetPrice] = useState('');
  const target = Number(targetPrice);
  const valid = targetPrice.trim() !== '' && Number.isFinite(target) && target > 0;
  const estimates = valid ? books.map(book => estimateBuyToPrice(book, target)) : [];
  const quantity = estimates.reduce((sum, row) => sum + row.quantityQubic, 0);
  const cost = estimates.reduce((sum, row) => sum + row.costUsd, 0);
  const beyond = estimates.filter(row => row.status === 'beyond-depth');
  const gaps = estimates.filter(row => row.status === 'gap-past-target');
  const covered = estimates.length > 0 && beyond.length === 0;
  return <Panel>
    <h2 className="text-lg font-semibold text-ink-100">Buy QUBIC up to a price</h2>
    <p className="mt-1 text-sm text-ink-400">How much visible sell liquidity would need to be bought to move each selected exchange’s best ask to your target.</p>
    <div className="mt-4 grid gap-4 lg:grid-cols-[1.2fr_1fr_1fr]">
      <label className="text-sm text-ink-300">Target price per QUBIC · USD<input type="number" min="0" step="any" placeholder={center ? center.toFixed(12) : '0.000000300000'} value={targetPrice} onChange={event => setTargetPrice(event.target.value)} className="mt-2 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-ink-100"/><span className="mt-1 block text-xs text-ink-500">Example: 0.00006</span></label>
      <div><p className="text-xs text-ink-400">QUBIC to buy from visible asks</p><p className="mt-2 text-xl font-semibold text-rose-400">{valid && estimates.length ? `${covered ? '' : '≥ '}${compact(quantity)}` : '—'}</p><p className="text-xs text-ink-500">Across selected exchanges</p></div>
      <div><p className="text-xs text-ink-400">Estimated purchase cost · USD</p><p className="mt-2 text-xl font-semibold text-ink-100">{valid && estimates.length ? `${covered ? '' : '≥ '}${usd(cost)}` : '—'}</p><p className="text-xs text-ink-500">Before fees; based on displayed asks</p></div>
    </div>
    {valid && estimates.length > 0 && <>
      <p role="status" className={`mt-4 rounded-lg border p-3 text-sm ${beyond.length || gaps.length ? 'border-amber-700/50 bg-amber-950/20 text-amber-300' : 'border-emerald-800/50 bg-emerald-950/20 text-emerald-300'}`}>{beyond.length ? `${beyond.length} exchange book${beyond.length === 1 ? '' : 's'} stop${beyond.length === 1 ? 's' : ''} before ${usdTiny(target)}. The totals are lower bounds; the cost to reach the target is unknown beyond the fetched levels.` : gaps.length ? `${gaps.length} exchange book${gaps.length === 1 ? ' has a' : 's have'} gap after the last ask below ${usdTiny(target)}. The next quoted ask overshoots your target by more than 5%.` : `The fetched books cover ${usdTiny(target)}. Clearing asks below that price would leave the next displayed ask at or above your target on each selected exchange.`}</p>
      <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[820px] text-left text-sm"><thead className="border-b border-ink-700 text-xs text-ink-400"><tr><th className="py-2">Exchange</th><th>Pair</th><th className="text-right">Best ask</th><th className="text-right">Next ask after sweep</th><th className="text-right">Highest fetched</th><th className="text-right">QUBIC to buy</th><th className="text-right">Cost USD</th><th className="text-right">Coverage</th></tr></thead><tbody>{estimates.map(row => <tr key={`${row.exchange}-${row.pair}`} className="border-b border-ink-800 text-ink-300"><td className="py-2 font-medium text-ink-100">{row.exchange}</td><td>{row.pair}</td><td className="text-right">{usdTiny(row.bestAskUsd)}</td><td className="text-right">{row.nextAskUsd ? usdTiny(row.nextAskUsd) : '—'}</td><td className="text-right">{usdTiny(row.highestFetchedUsd)}</td><td className="text-right">{row.status === 'beyond-depth' ? '≥ ' : ''}{compact(row.quantityQubic)}</td><td className="text-right">{row.status === 'beyond-depth' ? '≥ ' : ''}{usd(row.costUsd)}</td><td className={`text-right ${row.status === 'beyond-depth' || row.status === 'gap-past-target' ? 'text-amber-400' : 'text-emerald-400'}`}>{row.status === 'beyond-depth' ? 'Beyond book' : row.status === 'gap-past-target' ? 'Gap past target' : row.status === 'already-at-target' ? 'Already above' : 'Covered'}</td></tr>)}</tbody></table></div>
    </>}
    <p className="mt-3 text-xs text-ink-500">This sweeps asks strictly below the target. Each venue must be bought separately; the aggregate is a sum of independent books. Resting orders can change before execution.</p>
  </Panel>;
}

export function QubicMarket() {
  const { data, error, loading, refreshing, reload } = useApi<Payload>('/api/trading/qubic-depth', { intervalMs: 20_000 });
  const [pair, setPair] = useState<'All' | VenueBook['pair']>('All');
  const [exchange, setExchange] = useState('All');
  const [distance, setDistance] = useState(2);
  const books = useMemo(() => (data?.books ?? []).filter(b => b.status === 'live' && (pair === 'All' || b.pair === pair) && (exchange === 'All' || b.exchange === exchange)), [data, pair, exchange]);
  const centers = books.map(b => (b.bids[0].priceUsd + b.asks[0].priceUsd) / 2).sort((a, b) => a - b);
  const center = centers.length ? centers[Math.floor(centers.length / 2)] : 0;
  const bidDepth = center ? within(books, 'bids', center, distance) : 0;
  const askDepth = center ? within(books, 'asks', center, distance) : 0;
  const imbalance = bidDepth + askDepth ? bidDepth / (bidDepth + askDepth) * 100 : 0;
  const bids = center ? ladder(books, center, 'bids') : [];
  const asks = center ? ladder(books, center, 'asks') : [];
  const maxBin = Math.max(1, ...bids.map(b => b.notional), ...asks.map(a => a.notional));

  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-semibold text-ink-100">QUBIC market depth</h1><p className="mt-1 text-sm text-ink-400">Live spot order books · exchange by exchange · all prices and sizes shown in approximate USD</p></div><button type="button" onClick={() => void reload()} disabled={refreshing} className="rounded-lg border border-ink-700 px-3 py-2 text-sm text-ink-300 hover:border-accent-500">{refreshing ? 'Refreshing…' : 'Refresh now'}</button></div>
    <div className="flex flex-wrap gap-3 text-xs text-ink-400"><span>Snapshot {data ? new Date(data.at).toLocaleTimeString() : '—'}</span><span>Polling every 20s</span><span>USDT treated as approximate USD</span><span>Each exchange book is independent; orders cannot be routed as one book</span></div>
    {error && <p role="alert" className="rounded-lg border border-amber-700/50 bg-amber-950/30 p-3 text-sm text-amber-300">Refresh failed: {error}. The last snapshot remains visible.</p>}
    {loading && !data ? <Spinner /> : <>
      <div className="flex flex-wrap gap-2 text-sm">{(['All', 'QUBIC/USDT', 'QUBIC/BTC'] as const).map(value => <button type="button" key={value} onClick={() => { setPair(value); setExchange('All'); }} className={`rounded-lg border px-3 py-2 ${pair === value ? 'border-accent-500 bg-accent-500/10 text-accent-300' : 'border-ink-700 text-ink-400'}`}>{value === 'All' ? 'All pairs' : value}</button>)}<select aria-label="Exchange" value={exchange} onChange={e => setExchange(e.target.value)} className="rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-ink-200"><option>All</option>{data?.books.filter(b => pair === 'All' || b.pair === pair).map(b => <option key={b.exchange}>{b.exchange}</option>)}</select></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{[
        ['Reference mid', center ? usdTiny(center) : '—'],
        [`Bids within ${distance}%`, center ? usd(bidDepth) : '—'],
        [`Asks within ${distance}%`, center ? usd(askDepth) : '—'],
        ['Bid share of depth', center ? pct(imbalance) : '—'],
      ].map(([label, value]) => <div key={label} className="rounded-xl border border-ink-800 bg-ink-900/70 p-4"><p className="text-xs text-ink-400">{label}</p><p className="mt-2 text-xl font-semibold text-ink-100">{value}</p></div>)}</div>
      <div className="flex flex-wrap items-center gap-2 text-xs text-ink-400">Depth range {bands.map(value => <button key={value} type="button" onClick={() => setDistance(value)} className={`rounded-md border px-2 py-1 ${distance === value ? 'border-accent-500 text-accent-300' : 'border-ink-700'}`}>±{value}%</button>)}</div>
      <BuyToPrice books={books} center={center}/>
      {center ? <>
        <div className="grid gap-5 xl:grid-cols-[1.4fr_1fr]"><Panel><h2 className="mb-3 text-lg font-semibold text-ink-100">Cumulative depth</h2><DepthCurve books={books} center={center}/></Panel><Panel><h2 className="text-lg font-semibold text-ink-100">Price level liquidity</h2><p className="mt-1 text-xs text-ink-400">Visible USD from the reference mid through each price level</p><div className="mt-4 space-y-3">{bands.map(value => { const bid = within(books, 'bids', center, value), ask = within(books, 'asks', center, value); return <div key={value}><div className="flex justify-between text-xs"><span className="text-ink-300">±{value}%</span><span className="text-ink-400">{usdTiny(center * (1 - value / 100))} — {usdTiny(center * (1 + value / 100))}</span></div><div className="mt-1 flex h-5 overflow-hidden rounded bg-ink-800"><div className="bg-emerald-500/70" style={{ width: `${bid + ask ? bid / (bid + ask) * 100 : 0}%` }} title={`Bids ${usd(bid)}`}/><div className="bg-rose-500/70" style={{ width: `${bid + ask ? ask / (bid + ask) * 100 : 0}%` }} title={`Asks ${usd(ask)}`}/></div><div className="mt-1 flex justify-between text-xs"><span className="text-emerald-400">{usd(bid)} bids</span><span className="text-rose-400">{usd(ask)} asks</span></div></div>; })}</div></Panel></div>
        <div className="grid gap-5 lg:grid-cols-2">{([['bids', bids], ['asks', asks]] as const).map(([side, rows]) => <Panel key={side}><h2 className={`text-lg font-semibold ${side === 'bids' ? 'text-emerald-400' : 'text-rose-400'}`}>{side === 'bids' ? 'Buy side · bids' : 'Sell side · asks'}</h2><p className="mt-1 text-xs text-ink-400">Quarter-percent price bands · displayed within 10% of reference</p><div className="mt-3 grid grid-cols-[1fr_1fr_1fr] border-b border-ink-700 pb-2 text-xs text-ink-500"><span>USD price</span><span className="text-right">QUBIC</span><span className="text-right">USD available</span></div><div className="max-h-[430px] overflow-y-auto">{rows.map(row => <div key={row.price} className="relative grid grid-cols-[1fr_1fr_1fr] py-1.5 text-xs text-ink-200"><div className={`absolute inset-y-0 right-0 ${side === 'bids' ? 'bg-emerald-500/10' : 'bg-rose-500/10'}`} style={{ width: `${row.notional / maxBin * 100}%` }}/><span className="relative">{usdTiny(row.price)}</span><span className="relative text-right">{compact(row.quantity)}</span><span className="relative text-right">{usd(row.notional)}</span></div>)}</div></Panel>)}</div>
      </> : <Panel><p className="text-sm text-ink-400">No live order book for this selection. Choose another pair or exchange, or retry when the feed is available.</p></Panel>}
      <Panel><h2 className="text-lg font-semibold text-ink-100">Exchange coverage</h2><p className="mt-1 text-xs text-ink-400">Unreachable or unlisted pairs are excluded from totals. Depth is the first 100–500 levels returned by each venue, not the entire market.</p><div className="mt-3 overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm"><thead className="border-b border-ink-700 text-xs text-ink-400"><tr><th className="py-2">Exchange</th><th>Pair</th><th>Status</th><th className="text-right">Best bid USD</th><th className="text-right">Best ask USD</th><th className="text-right">Bid depth ±2%</th><th className="text-right">Ask depth ±2%</th></tr></thead><tbody>{(data?.books ?? []).filter(b => pair === 'All' || b.pair === pair).map(book => { const mid = book.status === 'live' ? (book.bids[0].priceUsd + book.asks[0].priceUsd) / 2 : 0; return <tr key={`${book.exchange}-${book.pair}`} className="border-b border-ink-800 text-ink-300"><td className="py-2 font-medium text-ink-100">{book.exchange}</td><td>{book.pair}</td><td className={book.status === 'live' ? 'text-emerald-400' : 'text-amber-400'}>{book.status === 'live' ? 'Live' : book.message ?? 'Unavailable'}</td><td className="text-right">{mid ? usdTiny(book.bids[0].priceUsd) : '—'}</td><td className="text-right">{mid ? usdTiny(book.asks[0].priceUsd) : '—'}</td><td className="text-right">{mid ? usd(within([book], 'bids', mid, 2)) : '—'}</td><td className="text-right">{mid ? usd(within([book], 'asks', mid, 2)) : '—'}</td></tr>; })}</tbody></table></div><p className="mt-3 text-xs text-ink-500">BTC quoted prices are converted using that venue’s BTC/USDT mid when its QUBIC/BTC book is available. No BTC market depth is inferred from QUBIC/USDT.</p></Panel>
    </>}
  </div>;
}
