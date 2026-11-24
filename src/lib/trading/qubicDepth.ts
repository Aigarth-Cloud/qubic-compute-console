export interface DepthLevel { priceUsd: number; quantityQubic: number; notionalUsd: number }
export interface VenueBook {
  exchange: string;
  pair: 'QUBIC/USDT' | 'QUBIC/BTC';
  status: 'live' | 'unavailable';
  message?: string;
  updatedAt?: number;
  btcUsd?: number;
  bids: DepthLevel[];
  asks: DepthLevel[];
}

const sources = [
  { exchange: 'MEXC', pair: 'QUBIC/USDT' as const, url: 'https://api.mexc.com/api/v3/depth?symbol=QUBICUSDT&limit=500' },
  { exchange: 'Gate', pair: 'QUBIC/USDT' as const, url: 'https://api.gateio.ws/api/v4/spot/order_book?currency_pair=QUBIC_USDT&limit=100' },
  { exchange: 'LBank', pair: 'QUBIC/USDT' as const, url: 'https://api.lbank.info/v2/depth.do?symbol=qubic_usdt&size=200' },
  { exchange: 'SafeTrade', pair: 'QUBIC/BTC' as const, url: 'https://safe.trade/api/v2/trade/public/markets/qubicbtc/depth', conversionUrl: 'https://safe.trade/api/v2/trade/public/markets/btcusdt/depth' },
];

function levels(value: unknown, multiplier: number, side: 'bids' | 'asks'): DepthLevel[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row): DepthLevel[] => {
    const raw = Array.isArray(row) ? row : row && typeof row === 'object' ? [((row as Record<string, unknown>).price), ((row as Record<string, unknown>).amount)] : [];
    const priceUsd = Number(raw[0]) * multiplier;
    const quantityQubic = Number(raw[1]);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0 || !Number.isFinite(quantityQubic) || quantityQubic <= 0) return [];
    return [{ priceUsd, quantityQubic, notionalUsd: priceUsd * quantityQubic }];
  }).sort((a, b) => side === 'bids' ? b.priceUsd - a.priceUsd : a.priceUsd - b.priceUsd);
}

async function getJson(url: string): Promise<Record<string, unknown>> {
  const response = await fetch(url, { signal: AbortSignal.timeout(7_000), cache: 'no-store', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const body: unknown = await response.json();
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid response');
  return body as Record<string, unknown>;
}

function extract(body: Record<string, unknown>, exchange: string): Record<string, unknown> {
  if (exchange === 'LBank') {
    if (body.result !== 'true' || body.error_code !== 0 || !body.data || typeof body.data !== 'object') throw new Error('Pair unavailable');
    return body.data as Record<string, unknown>;
  }
  if (exchange === 'SafeTrade') {
    if (body.error || body.status === 'error') throw new Error('Pair unavailable');
    return body;
  }
  if (!Array.isArray(body.bids) || !Array.isArray(body.asks)) throw new Error('Pair unavailable');
  return body;
}

async function readSource(source: typeof sources[number]): Promise<VenueBook> {
  const base: VenueBook = { exchange: source.exchange, pair: source.pair, status: 'unavailable', bids: [], asks: [] };
  try {
    let btcUsd: number | undefined;
    if ('conversionUrl' in source && source.conversionUrl) {
      const conversion = extract(await getJson(source.conversionUrl), source.exchange);
      const bid = levels(conversion.bids, 1, 'bids')[0]?.priceUsd;
      const ask = levels(conversion.asks, 1, 'asks')[0]?.priceUsd;
      if (!bid || !ask || bid >= ask * 1.1) throw new Error('BTC/USD conversion unavailable');
      btcUsd = (bid + ask) / 2;
    }
    const raw = extract(await getJson(source.url), source.exchange);
    const bids = levels(raw.bids, btcUsd ?? 1, 'bids');
    const asks = levels(raw.asks, btcUsd ?? 1, 'asks');
    if (!bids.length || !asks.length || bids[0].priceUsd >= asks[0].priceUsd) throw new Error('Empty or crossed order book');
    const timestamp = Number(raw.update ?? raw.timestamp ?? raw.updated_at ?? raw.ts);
    return { ...base, status: 'live', updatedAt: Number.isFinite(timestamp) && timestamp > 0 ? timestamp : Date.now(), btcUsd, bids, asks };
  } catch (error) {
    return { ...base, message: error instanceof Error ? error.message : 'Feed unavailable' };
  }
}

let cached: { at: number; books: VenueBook[] } | null = null;
let pending: Promise<{ at: number; books: VenueBook[] }> | null = null;

export async function readQubicDepth(): Promise<{ at: number; books: VenueBook[] }> {
  if (cached && Date.now() - cached.at < 15_000) return cached;
  if (!pending) pending = Promise.all(sources.map(readSource)).then(books => {
    cached = { at: Date.now(), books };
    return cached;
  }).finally(() => { pending = null; });
  return pending;
}
