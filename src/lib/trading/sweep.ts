import type { VenueBook } from './qubicDepth';

/** Cost to clear displayed asks strictly below target, leaving the next ask at or above it. */
export function estimateBuyToPrice(book: VenueBook, targetUsd: number) {
  const asks = book.asks;
  const bestAskUsd = asks[0]?.priceUsd ?? 0;
  const highestFetchedUsd = asks.at(-1)?.priceUsd ?? 0;
  const consumed = asks.filter(level => level.priceUsd < targetUsd);
  const quantityQubic = consumed.reduce((sum, level) => sum + level.quantityQubic, 0);
  const costUsd = consumed.reduce((sum, level) => sum + level.notionalUsd, 0);
  const nextAskUsd = asks.find(level => level.priceUsd >= targetUsd)?.priceUsd ?? 0;
  const status = targetUsd <= bestAskUsd ? 'already-at-target'
    : highestFetchedUsd < targetUsd ? 'beyond-depth'
      : nextAskUsd > targetUsd * 1.05 ? 'gap-past-target' : 'covered';
  return { exchange: book.exchange, pair: book.pair, status, bestAskUsd, highestFetchedUsd, nextAskUsd, quantityQubic, costUsd,
    averagePriceUsd: quantityQubic > 0 ? costUsd / quantityQubic : 0 } as const;
}
