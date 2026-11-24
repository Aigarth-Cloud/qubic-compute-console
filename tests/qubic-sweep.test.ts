import { describe, expect, it } from 'vitest';
import { estimateBuyToPrice } from '../src/lib/trading/sweep';
import type { VenueBook } from '../src/lib/trading/qubicDepth';

const book: VenueBook = {
  exchange: 'Example', pair: 'QUBIC/USDT', status: 'live', bids: [], asks: [
    { priceUsd: 0.00000030, quantityQubic: 1_000_000_000, notionalUsd: 300 },
    { priceUsd: 0.00000031, quantityQubic: 2_000_000_000, notionalUsd: 620 },
    { priceUsd: 0.00000032, quantityQubic: 3_000_000_000, notionalUsd: 960 },
  ],
};

describe('buy-up depth estimate', () => {
  it('clears only asks below the target, leaving the next ask at that price', () => {
    expect(estimateBuyToPrice(book, 0.00000032)).toMatchObject({ status: 'covered', quantityQubic: 3_000_000_000, costUsd: 920 });
  });

  it('reports a lower bound when the target lies beyond fetched depth', () => {
    expect(estimateBuyToPrice(book, 0.00006)).toMatchObject({ status: 'beyond-depth', quantityQubic: 6_000_000_000, costUsd: 1880 });
  });

  it('requires no purchase when the target is already at or below best ask', () => {
    expect(estimateBuyToPrice(book, 0.00000029)).toMatchObject({ status: 'already-at-target', quantityQubic: 0, costUsd: 0 });
  });

  it('marks a large jump to the next ask as a gap past the target', () => {
    const gapped = { ...book, asks: [book.asks[0], { priceUsd: 0.00000040, quantityQubic: 1_000_000_000, notionalUsd: 400 }] };
    expect(estimateBuyToPrice(gapped, 0.00000031)).toMatchObject({ status: 'gap-past-target', nextAskUsd: 0.00000040, quantityQubic: 1_000_000_000, costUsd: 300 });
  });
});
