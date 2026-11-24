import { afterEach, describe, expect, it, vi } from 'vitest';
import { readQubicDepth } from '../src/lib/trading/qubicDepth';

afterEach(() => vi.unstubAllGlobals());

describe('QUBIC market depth', () => {
  it('converts BTC quotes to USD and excludes failed books from live depth', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const body = url.includes('mexc.com') ? { bids: [['0.00000030', '100']], asks: [['0.00000032', '100']] }
        : url.includes('gateio.ws') ? { bids: [['0.00000029', '100']], asks: [['0.00000033', '100']] }
        : url.includes('lbank.info') ? { result: 'true', error_code: 0, data: { bids: [['0.00000028', '100']], asks: [['0.00000034', '100']] } }
        : url.includes('btcusdt') ? { bids: [['60000', '1']], asks: [['60100', '1']] }
        : { bids: [['0.000000000005', '100']], asks: [['0.000000000006', '100']] };
      return { ok: true, json: async () => body };
    }));
    const result = await readQubicDepth();
    expect(result.books).toHaveLength(4);
    expect(result.books.filter(book => book.status === 'live')).toHaveLength(4);
    const btc = result.books.find(book => book.pair === 'QUBIC/BTC')!;
    expect(btc.btcUsd).toBe(60050);
    expect(btc.bids[0].priceUsd).toBeCloseTo(0.00000030025, 15);
    expect(btc.bids[0].notionalUsd).toBeCloseTo(0.000030025, 10);
  });
});
