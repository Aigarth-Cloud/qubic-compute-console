import { assessForwardCall, type ForwardCall } from './risk';
import { readTradingState, recordSignal, runPaperCycle, tradingFailure, tradingSourceIssue, updateTradingMarket, updateTradingSignalAt, type Candle, type TradingState } from './store';

const BINANCE = 'https://fapi.binance.com';
const REPORT = 'https://report.qubic.tools/v1/btc';
const POLYMARKET = 'https://gamma-api.polymarket.com/events?slug=';
async function getJson(url: string, timeoutMs = 12_000): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} returned HTTP ${response.status}`);
  return response.json();
}

function isObject(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function number(value: unknown): number { if (value === null || value === undefined || value === '' || typeof value === 'boolean') throw new Error('Missing upstream numeric field'); const n = Number(value); if (!Number.isFinite(n)) throw new Error('Invalid upstream numeric field'); return n; }

async function _observeReport(): Promise<boolean> {
  const reportRaw = await getJson(REPORT, 25_000);
  if (!isObject(reportRaw)) throw new Error('Malformed BPP9000 relay response');
  const observedAt = Date.now();
  updateTradingSignalAt(observedAt);
  const callBlock = reportRaw.call, oracle = reportRaw.oracle;
  if (!isObject(callBlock) || !isObject(oracle)) throw new Error('Malformed BPP9000 call response');
  if (reportRaw.status !== 'live' || reportRaw.stale !== false || oracle.synced !== true) throw new Error('BPP9000 relay or oracle is stale');
  if (!isObject(callBlock.upcoming) || callBlock.available !== true) return false;
  const upcoming = callBlock.upcoming as Record<string, unknown>;
  const call: ForwardCall = { hour: number(upcoming.hour), call: number(upcoming.call), made_at: number(upcoming.made_at) };
  if (![0, 1].includes(call.call)) throw new Error('BPP9000 call is ambiguous');
  const targetAt = (number(oracle.next_at) + 3600) * 1000;
  const sourceHealthy = reportRaw.status === 'live' && reportRaw.stale === false && oracle.synced === true && callBlock.available === true && call.hour === number(oracle.next_hour) + 1;
  const relayTime = number(reportRaw.fetched_at) * 1000;
  const fresh = Math.abs(relayTime - observedAt) <= 90_000;
  const decision = !sourceHealthy || !fresh ? 'Relay is stale or inconsistent' : assessForwardCall(call, targetAt, observedAt, true) ?? 'Prospectively observed reconstructed call';
  recordSignal({ id: `qubic-report:${call.hour}`, source: REPORT, direction: call.call === 1 ? 'LONG' : 'SHORT', targetAt, publishedAt: call.made_at * 1000, firstSeenAt: observedAt, verified: false, decision, raw: JSON.stringify({ call: upcoming, oracle: { next_hour: oracle.next_hour, next_at: oracle.next_at }, fetched_at: reportRaw.fetched_at }) });
  // After the interval starts the relay still displays the already frozen call
  // for a few minutes. A previously stored, pre-interval observation may be
  // eligible even though this particular poll is late. Its immutable firstSeenAt
  // and decision settle that; a newly seen late call is rejected by paper.ts.
  if (!sourceHealthy || !fresh) throw new Error(decision);
  return true;
}

async function observePolymarket(): Promise<boolean> {
  const observedAt = Date.now();
  const hour = 3_600_000;
  const nextBoundary = Math.floor(observedAt / hour + 1) * hour;
  const targetAt = nextBoundary + hour;
  const slotStart = nextBoundary;
  const slots = await Promise.all(Array.from({ length: 4 }, (_, index) => {
    const slotAt = slotStart + index * 15 * 60_000;
    return getJson(`${POLYMARKET}btc-updown-15m-${Math.floor(slotAt / 1000)}`);
  }));
  const parsed = slots.map((raw, index) => {
    const event = Array.isArray(raw) ? raw.find(isObject) : raw;
    const markets = isObject(event) && Array.isArray(event.markets) ? event.markets : [];
    const market = markets.find(isObject);
    if (!market) throw new Error(`Malformed Polymarket BTC market at 15m slot ${index + 1}`);
    if (market.active !== true || market.closed === true) throw new Error('Polymarket BTC market is not active');
    const outcomes = JSON.parse(String(market.outcomes ?? '[]')) as unknown;
    const prices = JSON.parse(String(market.outcomePrices ?? '[]')) as unknown;
    if (!Array.isArray(outcomes) || !Array.isArray(prices) || outcomes.length !== 2 || prices.length !== 2) throw new Error('Polymarket BTC probabilities unavailable');
    if (outcomes.some(value => /don't know|unknown|idk/i.test(String(value)))) return null;
    const upIndex = outcomes.findIndex(value => String(value).toLowerCase() === 'up');
    const downIndex = outcomes.findIndex(value => String(value).toLowerCase() === 'down');
    if (upIndex < 0 || downIndex < 0) throw new Error('Polymarket BTC outcomes unavailable');
    const up = number(prices[upIndex]), down = number(prices[downIndex]);
    if (up < 0 || up > 1 || down < 0 || down > 1) throw new Error('Invalid Polymarket BTC probabilities');
    const publishedAt = Date.parse(String(market.createdAt ?? ''));
    if (!Number.isFinite(publishedAt) || publishedAt >= observedAt) throw new Error('Polymarket BTC market publication time is invalid');
    return { slotAt: slotStart + index * 15 * 60_000, publishedAt, up, down, slug: String(market.slug), question: String(market.question) };
  });
  if (parsed.some(market => market === null) || parsed.length !== 4) return false;
  const validMarkets = parsed as Array<NonNullable<(typeof parsed)[number]>>;
  const up = validMarkets.reduce((sum, market) => sum + market.up, 0) / validMarkets.length;
  const down = validMarkets.reduce((sum, market) => sum + market.down, 0) / validMarkets.length;
  const direction = up >= down ? 'LONG' : 'SHORT';
  const decision = `Polymarket hourly call: ${direction} from ${parsed.length} BTC 15m markets (Up ${(up * 100).toFixed(1)}% / Down ${(down * 100).toFixed(1)}%)`;
  const source = `${POLYMARKET}${validMarkets[0].slug}`;
  updateTradingSignalAt(observedAt);
  recordSignal({ id: `polymarket-btc-hour:${targetAt}`, source, direction, targetAt,
    publishedAt: Math.min(...validMarkets.map(market => market.publishedAt)), firstSeenAt: observedAt, verified: false,
    decision, raw: JSON.stringify({ targetAt, markets: validMarkets, aggregate: { up, down } }) });
  return true;
}

/**
 * Which surface owns the trading worker.
 *
 * In the local workspace the Core and Advanced consoles run against one
 * shared state file, so exactly one of them may tick the paper account.
 * Advanced owns it there. The published Core product is the only surface on
 * its own machine, so it owns it. `QRC_TRADING_OWNER` overrides both.
 */
function tradingOwner(): 'advanced' | 'core' | 'none' {
  const explicit = process.env.QRC_TRADING_OWNER;
  if (explicit === 'advanced' || explicit === 'core' || explicit === 'none') return explicit;
  if (process.env.QRC_SURFACE === 'advanced') return 'advanced';
  if (process.env.QRC_SURFACE === 'core') return 'none';
  return 'core';
}

export async function synchronizeTrading(): Promise<void> {
  const [timeRaw, infoRaw, markRaw, candlesRaw] = await Promise.all([
    getJson(`${BINANCE}/fapi/v1/time`), getJson(`${BINANCE}/fapi/v1/exchangeInfo`),
    getJson(`${BINANCE}/fapi/v1/premiumIndex?symbol=BTCUSDT`),
    getJson(`${BINANCE}/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=72`),
  ]);
  if (!isObject(timeRaw) || !isObject(infoRaw) || !isObject(markRaw) || !Array.isArray(candlesRaw)) throw new Error('Malformed upstream response');
  const exchangeTime = number(timeRaw.serverTime);
  if (Math.abs(exchangeTime - Date.now()) > 10_000) throw new Error('Local clock differs from Binance server by over 10 seconds');
  const symbol = (infoRaw.symbols as unknown[]).find(s => isObject(s) && s.symbol === 'BTCUSDT');
  if (!isObject(symbol) || symbol.status !== 'TRADING' || !Array.isArray(symbol.filters)) throw new Error('BTCUSDT unavailable');
  const lot = symbol.filters.find(f => isObject(f) && f.filterType === 'MARKET_LOT_SIZE');
  const min = symbol.filters.find(f => isObject(f) && f.filterType === 'MIN_NOTIONAL');
  if (!isObject(lot) || !isObject(min)) throw new Error('Missing Binance symbol filters');
  const filters: NonNullable<TradingState['filters']> = { minQty: String(lot.minQty), stepSize: String(lot.stepSize), minNotional: String(min.notional) };
  const candles: Candle[] = candlesRaw.map(row => {
    if (!Array.isArray(row) || row.length < 5) throw new Error('Malformed Binance candle');
    return { at: number(row[0]), open: number(row[1]), high: number(row[2]), low: number(row[3]), close: number(row[4]) };
  });
  const mark = number(markRaw.markPrice);
  if (Math.abs(number(markRaw.time) - exchangeTime) > 30_000) throw new Error('Binance mark price is stale');
  if (mark <= 0 || candles.some(c => c.open <= 0 || c.high < c.low)) throw new Error('Invalid market price');
  updateTradingMarket({ marketAt: Date.now(), mark, filters, candles });

  let signalAvailable = true;
  try { signalAvailable = await observePolymarket(); globalThis.__qrcTradingSourceFailures = 0; }
  catch (error) {
    signalAvailable = false;
    globalThis.__qrcTradingSourceFailures = (globalThis.__qrcTradingSourceFailures ?? 0) + 1;
    const message = error instanceof Error ? error.message : 'Polymarket BTC hourly feed unavailable';
    tradingSourceIssue(message, globalThis.__qrcTradingSourceFailures >= 3);
  }
  if (tradingOwner() !== 'none') {
    const current = readTradingState();
    let minuteCandles: Array<{ at: number; open: number; high: number; low: number; close: number }> = [];
    if (current.paper.position) {
      const start = Math.floor(current.paper.position.entryAt / 60_000) * 60_000;
      const minuteRaw = await getJson(`${BINANCE}/fapi/v1/klines?symbol=BTCUSDT&interval=1m&startTime=${start}&limit=120`);
      if (!Array.isArray(minuteRaw)) throw new Error('Minute candles unavailable for protective stop');
      minuteCandles = minuteRaw.map(row => {
        if (!Array.isArray(row) || row.length < 5) throw new Error('Malformed minute candle');
        return { at: number(row[0]), open: number(row[1]), high: number(row[2]), low: number(row[3]), close: number(row[4]) };
      });
    }
    runPaperCycle({ now: Date.now(), mark, marketAt: current.marketAt ?? 0, filters, minuteCandles, signalAvailable,
      fundingAt: number(markRaw.nextFundingTime), fundingRate: number(markRaw.lastFundingRate) });
  }
}

declare global { var __qrcTradingTimer: ReturnType<typeof setInterval> | undefined; var __qrcTradingBusy: boolean | undefined; var __qrcTradingSourceFailures: number | undefined }
export function startTradingObserver(): void {
  // The two dashboard surfaces share state.db. Only one of them may own the
  // trading worker, or the paper account would be ticked twice.
  if (tradingOwner() === 'none') return;
  if (globalThis.__qrcTradingTimer) return;
  const tick = async () => {
    if (globalThis.__qrcTradingBusy) return;
    globalThis.__qrcTradingBusy = true;
    try { await synchronizeTrading(); }
    catch (error) { tradingFailure(error instanceof Error ? error.message : 'Trading synchronization failed'); }
    finally { globalThis.__qrcTradingBusy = false; }
  };
  void tick();
  globalThis.__qrcTradingTimer = setInterval(() => void tick(), 30_000);
}
