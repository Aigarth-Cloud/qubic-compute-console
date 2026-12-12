const CHURCH = 'https://qubic.church/api/bpp/ahead';
const GAMMA = 'https://gamma-api.polymarket.com/events?slug=';
const CLOB = 'https://clob.polymarket.com/book';
const HOUR = 3_600_000;
export const MARIA_ORDER_CLOSE_BUFFER_MS = 30_000;

type RecordValue = Record<string, unknown>;
const object = (value: unknown): value is RecordValue => !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value: unknown): number | null => {
  const result = typeof value === 'number' || typeof value === 'string' && value.trim() ? Number(value) : NaN;
  return Number.isFinite(result) ? result : null;
};
const strings = (value: unknown): string[] | null => {
  try {
    const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value;
    return Array.isArray(parsed) && parsed.every(item => typeof item === 'string') ? parsed : null;
  } catch { return null; }
};

export interface MariaCall {
  hour: number;
  side: 'up' | 'down' | 'skip';
  sealedAt: number;
  seal: string;
  epoch: number;
  source: string;
}

export interface MariaHistoryCall extends MariaCall {
  went: 'up' | 'down' | null;
  hit: boolean | null;
  open: number | null;
  close: number | null;
  pmWent: 'up' | 'down' | null;
}

export interface MariaCandle {
  hour: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface MariaAccuracy {
  checked: number;
  hits: number;
  rate: number;
  last24Checked: number;
  last24Hits: number;
  resetAt: number;
}

/** A transparent strength indicator, not a calibrated chance of winning. */
export interface MariaConfidence {
  level: 'high' | 'medium' | 'low';
  modelHits: number;
  modelChecked: number;
  colonyAgree: boolean;
  colonyShare: number;
}

export function parseMariaConfidence(raw: unknown, call: MariaCall | null): MariaConfidence | null {
  if (!call || call.side === 'skip' || !object(raw) || !Array.isArray(raw.hours)) return null;
  const row = raw.hours.find(value => object(value) && number(value.hour) === call.hour / 1000);
  if (!object(row) || row.side !== call.side || typeof row.net !== 'string') return null;
  const record = row.net.match(/\b(\d+) of (\d+) right\b/);
  const votes = row.net.match(/\bcolony (\d+) up \/ (\d+) down\b/);
  const modelSide = row.net.match(/\bits answer (up|down)\b/);
  if (!record || !votes || !modelSide || modelSide[1] !== call.side) return null;
  const hits = Number(record[1]), checked = Number(record[2]);
  const up = Number(votes[1]), down = Number(votes[2]);
  if (!checked || hits > checked || up + down < 1) return null;
  const matching = call.side === 'up' ? up : down;
  const colonyShare = matching / (up + down) * 100;
  const colonyAgree = matching > (call.side === 'up' ? down : up);
  const rate = hits / checked;
  const level = checked >= 20 && rate >= .75 && colonyShare >= 60 ? 'high'
    : checked >= 12 && rate >= .6 && colonyAgree ? 'medium' : 'low';
  return { level, modelHits: hits, modelChecked: checked, colonyAgree, colonyShare };
}

export function parseMariaAccuracy(raw: unknown): MariaAccuracy | null {
  if (!object(raw) || raw.ok !== true || !object(raw.chain) || raw.chain.ok !== true || !object(raw.stats) || !object(raw.stats.last24) || !object(raw.reset)) return null;
  const checked = number(raw.stats.checked), hits = number(raw.stats.hits);
  const last24Checked = number(raw.stats.last24.checked), last24Hits = number(raw.stats.last24.hits);
  const resetAt = number(raw.reset.at);
  if ([checked, hits, last24Checked, last24Hits, resetAt].some(value => value === null || !Number.isInteger(value)) || checked! < 0 || hits! < 0 || hits! > checked! || last24Checked! < 0 || last24Hits! < 0 || last24Hits! > last24Checked! || resetAt! <= 0) return null;
  return { checked: checked!, hits: hits!, rate: checked ? hits! / checked * 100 : 0, last24Checked: last24Checked!, last24Hits: last24Hits!, resetAt: resetAt! * 1000 };
}

export function parseMariaHistory(raw: unknown, now: number): MariaHistoryCall[] {
  if (!object(raw) || raw.ok !== true || !object(raw.chain) || raw.chain.ok !== true || !Array.isArray(raw.hours)) throw new Error('Maria call feed is malformed or its chain is unhealthy');
  const seen = new Set<number>();
  return raw.hours.flatMap((value): MariaHistoryCall[] => {
    if (!object(value)) return [];
    const seconds = number(value.hour);
    const hour = seconds === null ? NaN : seconds * 1000;
    const sealedAt = Date.parse(String(value.sealedAt ?? ''));
    const epoch = number(value.epoch);
    if (!Number.isInteger(seconds) || hour % HOUR !== 0 || hour > now || !Number.isFinite(sealedAt) || sealedAt < hour || sealedAt >= hour + 5 * 60_000 || sealedAt > now || typeof value.seal !== 'string' || !/^[a-f0-9]{64}$/.test(value.seal) || !Number.isInteger(epoch) || !['up', 'down', 'skip'].includes(String(value.side)) || seen.has(hour)) return [];
    seen.add(hour);
    const went = value.went === 'up' || value.went === 'down' ? value.went : null;
    const pmWent = value.pmWent === 'up' || value.pmWent === 'down' ? value.pmWent : null;
    const open = number(value.open), close = number(value.close);
    const settled = hour + HOUR <= now && went !== null && typeof value.hit === 'boolean' && open !== null && close !== null;
    return [{ hour, side: value.side as MariaCall['side'], sealedAt, seal: value.seal, epoch: epoch!, source: CHURCH,
      went: settled ? went : null, hit: settled ? value.hit as boolean : null, open: settled ? open : null, close: settled ? close : null, pmWent }];
  }).sort((a, b) => b.hour - a.hour);
}

export async function readMariaFeed(): Promise<unknown> { return json(CHURCH); }

export async function readMariaCandles(): Promise<MariaCandle[]> {
  const raw = await json('https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1h&limit=60');
  if (!Array.isArray(raw)) throw new Error('BTC spot candles unavailable');
  return raw.flatMap((row): MariaCandle[] => {
    if (!Array.isArray(row)) return [];
    const [hour, open, high, low, close] = row.map(number);
    return hour !== null && hour % HOUR === 0 && [open, high, low, close].every(value => value !== null && value > 0)
      ? [{ hour, open: open!, high: high!, low: low!, close: close! }] : [];
  });
}

export interface MariaTicket {
  call: MariaCall | null;
  marketUrl: string | null;
  marketSlug: string | null;
  tokenId: string | null;
  ask: number | null;
  bid: number | null;
  askSize: number | null;
  spread: number | null;
  minShares: number | null;
  stakeCap: number;
  shares: number | null;
  estimatedCost: number | null;
  estimatedFee: number | null;
  ready: boolean;
  reason: string;
  observedAt: number;
}

export function parseMariaCall(raw: unknown, now: number): MariaCall | null {
  if (!object(raw) || raw.ok !== true || !object(raw.chain) || raw.chain.ok !== true || !Array.isArray(raw.hours)) throw new Error('Maria call feed is malformed or its chain is unhealthy');
  const hour = Math.floor(now / HOUR) * HOUR;
  const matches = raw.hours.filter(row => object(row) && number(row.hour) === hour / 1000);
  if (!matches.length) return null;
  if (matches.length !== 1 || !object(matches[0])) throw new Error('Maria feed has conflicting current-hour calls');
  const row = matches[0];
  if (row.side !== 'up' && row.side !== 'down' && row.side !== 'skip') throw new Error('Maria call has an unknown side');
  const sealedAt = Date.parse(String(row.sealedAt ?? ''));
  if (!Number.isFinite(sealedAt) || sealedAt < hour || sealedAt > now || sealedAt >= hour + 5 * 60_000) throw new Error('Maria call seal is outside the entry window');
  if (typeof row.seal !== 'string' || !/^[a-f0-9]{64}$/.test(row.seal)) throw new Error('Maria call seal is invalid');
  const epoch = number(row.epoch);
  if (epoch === null || !Number.isInteger(epoch)) throw new Error('Maria call epoch is invalid');
  return { hour, side: row.side, sealedAt, seal: row.seal, epoch, source: CHURCH };
}

export function assessMariaTicket(call: MariaCall | null, market: unknown, askRaw: unknown, now: number, balance = 50): MariaTicket {
  const slug = call && call.side !== 'skip' ? `btc-updown-1h-${call.hour / 1000}` : null;
  const base: MariaTicket = { call, marketUrl: slug ? `https://polymarket.com/event/${slug}` : null, marketSlug: slug, tokenId: null, ask: null, bid: null, askSize: null, spread: null, minShares: null, stakeCap: Math.max(0, balance * 0.1), shares: null, estimatedCost: null, estimatedFee: null, ready: false, reason: '', observedAt: now };
  if (!call) return { ...base, reason: 'No current-hour sealed call yet' };
  if (call.side === 'skip') return { ...base, reason: 'Maria skipped this hour' };
  if (now >= call.hour + HOUR - MARIA_ORDER_CLOSE_BUFFER_MS) return { ...base, reason: 'This hourly market is closing or has ended' };
  if (!object(market)) return { ...base, reason: 'Matching Polymarket hourly market unavailable' };
  const marketSlug = String(market.slug ?? '');
  const expectedSlug = `btc-updown-1h-${call.hour / 1000}`;
  const outcomes = strings(market.outcomes), tokens = strings(market.clobTokenIds);
  const index = outcomes?.findIndex(value => value.toLowerCase() === call.side) ?? -1;
  if (marketSlug !== expectedSlug || market.active !== true || market.closed !== false || market.acceptingOrders !== true || market.negRisk !== false || Date.parse(String(market.endDate ?? '')) !== call.hour + HOUR || index < 0 || !tokens?.[index]) {
    return { ...base, reason: 'Polymarket market identity, outcome, or trading state did not match the call' };
  }
  const tokenId = tokens[index];
  if (!/^\d{20,}$/.test(tokenId)) return { ...base, reason: 'Polymarket outcome token is invalid' };
  const ask = object(askRaw) ? number(askRaw.price) : null;
  const bid = object(askRaw) ? number(askRaw.bid) : null;
  const askSize = object(askRaw) ? number(askRaw.size) : null;
  const minShares = number(market.orderMinSize);
  const details = { ...base, marketUrl: `https://polymarket.com/event/${marketSlug}`, marketSlug, tokenId, ask, bid, askSize, spread: ask !== null && bid !== null ? ask - bid : null, minShares };
  if (ask === null || ask <= 0 || ask >= 1 || minShares === null || minShares <= 0) return { ...details, reason: 'Current ask or minimum order size unavailable' };
  if (askSize !== null && askSize < minShares) return { ...details, reason: 'Best ask does not have enough shares for Polymarket’s minimum order' };
  // Hourly BTC is in Polymarket's "other crypto" fee class. Include the
  // published 1% taker fee formula in the budget, then round down to cents.
  const unitCost = ask + 0.01 * ask * (1 - ask);
  let shares = Math.floor(base.stakeCap / unitCost * 100) / 100;
  if (askSize !== null) shares = Math.min(shares, Math.floor(askSize * 100) / 100);
  const feeFor = (size: number) => Math.ceil(size * 0.01 * ask * (1 - ask) * 100) / 100;
  const costFor = (size: number) => Math.ceil(size * ask * 100) / 100 + feeFor(size);
  while (shares > 0 && costFor(shares) > base.stakeCap) shares = Math.round((shares - 0.01) * 100) / 100;
  const estimatedFee = feeFor(shares);
  const estimatedCost = costFor(shares);
  if (shares < minShares || estimatedCost > base.stakeCap) return { ...details, shares, estimatedCost, estimatedFee, reason: `10% stake cap is below Polymarket's ${minShares}-share minimum at this ask, including estimated fees` };
  return { ...details, shares, estimatedCost, estimatedFee, ready: true, reason: 'Order preview only; no order has been placed' };
}

async function json(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(12_000) });
  if (!response.ok) throw new Error(`${new URL(url).hostname} returned HTTP ${response.status}`);
  return response.json();
}

/** Read the actual buy side from the book; a bid is the price a seller receives. */
export function parseMariaBook(raw: unknown): { price: number; bid: number | null; size: number } | null {
  if (!object(raw) || !Array.isArray(raw.asks) || !Array.isArray(raw.bids)) return null;
  const asks = raw.asks.flatMap(row => object(row) && number(row.price) !== null && number(row.size) !== null ? [{ price: number(row.price)!, size: number(row.size)! }] : [])
    .filter(row => row.price > 0 && row.price < 1 && row.size > 0).sort((a, b) => a.price - b.price);
  const bids = raw.bids.flatMap(row => object(row) && number(row.price) !== null ? [number(row.price)!] : [])
    .filter(price => price > 0 && price < 1).sort((a, b) => b - a);
  if (!asks.length) return null;
  const best = asks[0];
  return { price: best.price, bid: bids[0] ?? null, size: asks.filter(row => row.price === best.price).reduce((sum, row) => sum + row.size, 0) };
}

export async function readMariaTicket(now = Date.now(), balance = 50, feed?: unknown): Promise<MariaTicket> {
  const call = parseMariaCall(feed ?? await readMariaFeed(), now);
  if (!call || call.side === 'skip' || now >= call.hour + HOUR - MARIA_ORDER_CLOSE_BUFFER_MS) return assessMariaTicket(call, null, null, now, balance);
  const slug = `btc-updown-1h-${call.hour / 1000}`;
  const events = await json(`${GAMMA}${encodeURIComponent(slug)}`);
  const event = Array.isArray(events) ? events.find(object) : null;
  const market = object(event) && Array.isArray(event.markets) ? event.markets.find(object) : null;
  const preliminary = assessMariaTicket(call, market, null, now, balance);
  if (!preliminary.tokenId) return preliminary;
  const book = parseMariaBook(await json(`${CLOB}?token_id=${encodeURIComponent(preliminary.tokenId)}`));
  return assessMariaTicket(call, market, book, now, balance);
}
