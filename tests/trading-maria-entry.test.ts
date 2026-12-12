import { describe, expect, it } from 'vitest';
import { evaluateMariaEntry } from '../src/lib/trading/mariaEntrySignal';
import { parseMariaBook } from '../src/lib/trading/maria';
import type { MariaEntrySample } from '../src/lib/trading/mariaEntry';

const hour = Date.UTC(2026, 11, 12, 12);
const base: MariaEntrySample = { hour, observedAt: hour + 60_000, side: 'up', ask: .61, bid: .59, askSize: 20, minShares: 5, btcOpen: 100, btcSpot: 101 };

describe('Maria entry watch', () => {
  it('reads the lowest ask and highest bid from an unsorted book', () => {
    expect(parseMariaBook({ asks: [{ price: '.8', size: '10' }, { price: '.5', size: '3' }, { price: '.5', size: '4' }], bids: [{ price: '.2' }, { price: '.48' }] }))
      .toEqual({ price: .5, bid: .48, size: 7 });
    expect(parseMariaBook({ asks: [], bids: [] })).toBeNull();
  });

  it('flags only a fresh opposite-move dip with a tight spread and enough shares', () => {
    const later = { ...base, observedAt: hour + 4 * 60_000, ask: .55, bid: .53, btcSpot: 99 };
    const now = hour + 5 * 60_000;
    expect(evaluateMariaEntry([base, later], .05, now)?.review).toBe(true);
    expect(evaluateMariaEntry([base, { ...later, btcSpot: 101 }], .05, now)?.review).toBe(false);
    expect(evaluateMariaEntry([base, { ...later, askSize: 2 }], .05, now)?.review).toBe(false);
    expect(evaluateMariaEntry([base, { ...later, bid: .40 }], .05, now)?.review).toBe(false);
    expect(evaluateMariaEntry([base, later], .05, hour + 9 * 60_000)?.review).toBe(false);
  });
});
