import { sizePaperPosition, type SymbolFilters } from './risk';
import type { TradingSignal } from './store';

export type SourcePolicy = 'official' | 'reconstructed' | 'polymarket';
export interface PaperPosition {
  id: string; signalId: string; direction: 'LONG' | 'SHORT'; entryAt: number; exitAt: number;
  quantity: number; entryPrice: number; stopPrice: number; margin: number; entryFee: number;
  fundingAt?: number; fundingRate?: number;
}
export interface PaperTrade extends PaperPosition { closedAt: number; exitPrice: number; exitFee: number; fundingPaid: number; netPnl: number; reason: 'hourly' | 'stop' | 'risk' | 'emergency' }
export interface PaperAccount {
  cash: number; peakEquity: number; day: string; dayStartEquity: number;
  position: PaperPosition | null; processed: string[]; trades: PaperTrade[];
  sourcePolicy: SourcePolicy; policyEnabledAt: number;
}
export interface MinuteCandle { at: number; open: number; high: number; low: number; close: number }
export interface PaperInput {
  now: number; mark: number; marketAt: number; filters: SymbolFilters; minuteCandles: MinuteCandle[];
  fundingAt?: number; fundingRate?: number;
  signalAvailable?: boolean;
  signal?: TradingSignal; status: 'paused' | 'running' | 'stopped';
}
export interface PaperStep { account: PaperAccount; events: Array<{ kind: string; detail: string }>; status: PaperInput['status']; opened?: PaperPosition; closed?: PaperTrade }

const ENTRY_FEE_RATE = 0.0005; // explicit simulated taker assumption; account-specific fees unavailable
const SLIPPAGE_RATE = 0.0002;
const round = (v: number) => Number(v.toFixed(8));
const side = (direction: PaperPosition['direction']) => direction === 'LONG' ? 1 : -1;
export function paperEquity(account: PaperAccount, mark: number): number {
  const p = account.position;
  return round(account.cash + (p ? side(p.direction) * (mark - p.entryPrice) * p.quantity - mark * p.quantity * (ENTRY_FEE_RATE + SLIPPAGE_RATE) : 0));
}
export function initialPaperAccount(now: number): PaperAccount {
  return { cash: 100, peakEquity: 100, day: new Date(now).toISOString().slice(0, 10), dayStartEquity: 100,
    position: null, processed: [], trades: [], sourcePolicy: 'official', policyEnabledAt: 0 };
}

/** Pure state transition. The caller commits the returned account, fills and events in one SQLite transaction. */
export function advancePaper(previous: PaperAccount, input: PaperInput): PaperStep {
  const a: PaperAccount = { ...previous, processed: [...previous.processed], trades: [...previous.trades], position: previous.position ? { ...previous.position } : null };
  const events: PaperStep['events'] = [];
  let status = input.status;
  const result: PaperStep = { account: a, events, status };
  if (!Number.isFinite(input.mark) || input.mark <= 0 || input.marketAt > input.now || input.now - input.marketAt > 20_000) {
    if (status === 'running') { status = 'paused'; events.push({ kind: 'risk', detail: 'Market data stale or invalid; paper entries paused' }); }
    result.status = status;
    return result;
  }
  let equity = paperEquity(a, input.mark);
  const today = new Date(input.now).toISOString().slice(0, 10);
  if (a.day !== today) { a.day = today; a.dayStartEquity = equity; }
  a.peakEquity = Math.max(a.peakEquity, equity);
  const riskBreach = a.dayStartEquity - equity >= 3 || a.peakEquity - equity >= 10;
  const p = a.position;
  if (p) {
    // Treat a stop touch in the entry minute as a fill. That minute's low/high
    // may predate our fill, so this is conservative rather than optimistic.
    const bars = input.minuteCandles.filter(c => c.at >= Math.floor(p.entryAt / 60_000) * 60_000 && c.at < p.exitAt && c.at < input.now);
    const stopBar = bars.find(c => p.direction === 'LONG' ? c.low <= p.stopPrice : c.high >= p.stopPrice);
    let rawExit: number | null = null;
    let reason: PaperTrade['reason'] | null = null;
    if (stopBar || (p.direction === 'LONG' ? input.mark <= p.stopPrice : input.mark >= p.stopPrice)) {
      rawExit = stopBar ? (p.direction === 'LONG' ? Math.min(p.stopPrice, stopBar.open) : Math.max(p.stopPrice, stopBar.open)) : input.mark;
      reason = 'stop';
    } else if (riskBreach) { rawExit = input.mark; reason = 'risk'; status = 'paused'; }
    else if (status === 'stopped') { rawExit = input.mark; reason = 'emergency'; }
    else if (input.now >= p.exitAt) {
      const boundary = input.minuteCandles.find(c => c.at === p.exitAt);
      if (boundary) { rawExit = boundary.open; reason = 'hourly'; }
      else { status = 'paused'; events.push({ kind: 'risk', detail: `Hourly exit price unavailable for ${p.id}; position remains open` }); }
    }
    if (rawExit !== null && reason) {
      const closedAt = reason === 'stop' && stopBar ? Math.max(p.entryAt, stopBar.at) : reason === 'hourly' ? p.exitAt : input.now;
      const exitPrice = round(rawExit * (1 - side(p.direction) * SLIPPAGE_RATE));
      const exitFee = round(exitPrice * p.quantity * ENTRY_FEE_RATE);
      const gross = side(p.direction) * (exitPrice - p.entryPrice) * p.quantity;
      const fundingPaid = p.fundingAt && p.fundingAt > p.entryAt && p.fundingAt <= closedAt && p.fundingRate ? round(side(p.direction) * p.quantity * exitPrice * p.fundingRate) : 0;
      const netPnl = round(gross - p.entryFee - exitFee - fundingPaid);
      a.cash = round(a.cash + gross - exitFee - fundingPaid);
      const trade: PaperTrade = { ...p, closedAt, exitPrice, exitFee, fundingPaid, netPnl, reason };
      a.trades.push(trade);
      a.position = null;
      result.closed = trade;
      events.push({ kind: 'fill', detail: `${p.id} closed ${reason} at ${exitPrice}; net ${netPnl.toFixed(4)} USDT; estimated funding ${fundingPaid.toFixed(4)} USDT` });
      equity = a.cash;
      if ((a.dayStartEquity - equity >= 3 || a.peakEquity - equity >= 10) && status !== 'stopped') status = 'paused';
    }
  }
  if (riskBreach) {
    if (status !== 'paused' && status !== 'stopped') events.push({ kind: 'risk', detail: 'Daily or overall drawdown cutoff reached' });
    if (status !== 'stopped') status = 'paused';
  }
  result.status = status;
  if (status !== 'running' || a.position || input.signalAvailable === false || !input.signal || a.processed.includes(input.signal.id)) return result;
  const signal = input.signal;
  const entryAt = signal.targetAt - 3_600_000;
  if (input.now < entryAt || input.now >= entryAt + 60_000) return result;
  a.processed.push(signal.id);
  const reject = (why: string) => { events.push({ kind: 'decision', detail: `${signal.id} skipped: ${why}` }); return result; };
  if (signal.firstSeenAt >= entryAt || signal.publishedAt >= entryAt || signal.firstSeenAt < a.policyEnabledAt) return reject('not observed and fixed before the interval under the current policy');
  if (signal.targetAt !== entryAt + 3_600_000) return reject('invalid forecast window');
  if (a.sourcePolicy === 'official' && !signal.verified) return reject('official prediction proof unavailable');
  if (a.sourcePolicy === 'reconstructed' && (signal.source !== 'https://report.qubic.tools/v1/btc' || signal.decision !== 'Prospectively observed reconstructed call')) return reject('reconstructed source unavailable or inconsistent');
  if (a.sourcePolicy === 'polymarket' && (!signal.source.startsWith('https://gamma-api.polymarket.com/events?slug=') || !signal.decision.startsWith('Polymarket hourly call'))) return reject('Polymarket hourly source unavailable or inconsistent');
  if (a.dayStartEquity - equity >= 3 || a.peakEquity - equity >= 10) return reject('risk cutoff');
  const entryPrice = round(input.mark * (1 + side(signal.direction) * SLIPPAGE_RATE));
  const stopPrice = round(entryPrice * (1 - side(signal.direction) * 0.005));
  const fundingRate = Number.isFinite(input.fundingRate) && Math.abs(input.fundingRate ?? 0) <= 0.01 ? input.fundingRate : undefined;
  const fundingAt = input.fundingAt && input.fundingAt > input.now && input.fundingAt <= signal.targetAt ? input.fundingAt : undefined;
  const positionMargin = round(equity * (a.sourcePolicy === 'polymarket' ? 0.2 : 1));
  // Polymarket mode is a virtual account. Do not let Binance's live minimum
  // order size turn a requested 20% paper allocation into a 25%+ allocation.
  const sizingFilters = a.sourcePolicy === 'polymarket'
    ? { minQty: '0.000001', stepSize: '0.000001', minNotional: '0.000001' }
    : input.filters;
  const sized = sizePaperPosition({ equity, available: Math.max(0, a.cash), entry: entryPrice, stop: stopPrice,
    risk: a.sourcePolicy === 'polymarket' ? Math.max(positionMargin, equity) : 0.5, maxMargin: positionMargin, leverage: 2, feeRate: ENTRY_FEE_RATE,
    slippageRate: SLIPPAGE_RATE + (fundingAt ? Math.abs(fundingRate ?? 0) / 2 : 0), filters: sizingFilters });
  if (!sized) return reject('exchange minimum or 20% paper-position margin cannot be met');
  const entryFee = round(sized.quantity * entryPrice * ENTRY_FEE_RATE);
  a.cash = round(a.cash - entryFee);
  const opened: PaperPosition = { id: `paper:${signal.id}`, signalId: signal.id, direction: signal.direction, entryAt: input.now,
    exitAt: signal.targetAt, quantity: sized.quantity, entryPrice, stopPrice, margin: sized.margin, entryFee };
  if (fundingAt) { opened.fundingAt = fundingAt; opened.fundingRate = fundingRate ?? 0; }
  a.position = opened;
  result.opened = opened;
  events.push({ kind: 'fill', detail: `${opened.id} opened ${opened.direction} ${opened.quantity} BTC at ${entryPrice}; stop ${stopPrice}; fee ${entryFee.toFixed(4)} USDT` });
  return result;
}
