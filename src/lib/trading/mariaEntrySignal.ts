import type { MariaEntrySample } from './mariaEntry';

export interface MariaEntrySignal {
  firstAsk: number;
  lowestAsk: number;
  latest: MariaEntrySample;
  dip: number;
  oppositeMove: boolean;
  review: boolean;
  reason: string;
}

/** A transparent watch condition, never an automatic trading instruction. */
export function evaluateMariaEntry(samples: MariaEntrySample[], targetDrop: number, now: number): MariaEntrySignal | null {
  if (!samples.length || !Number.isFinite(targetDrop) || targetDrop <= 0) return null;
  const ordered = [...samples].sort((a, b) => a.observedAt - b.observedAt);
  const firstAsk = ordered[0].ask;
  const latest = ordered[ordered.length - 1];
  const lowestAsk = Math.min(...ordered.map(item => item.ask));
  const dip = firstAsk - latest.ask;
  const oppositeMove = latest.btcOpen !== null && latest.btcSpot !== null &&
    (latest.side === 'up' ? latest.btcSpot < latest.btcOpen : latest.btcSpot > latest.btcOpen);
  const fresh = now - latest.observedAt <= 4 * 60_000;
  const active = now < latest.hour + 3_600_000 - 30_000;
  const enoughSize = latest.askSize !== null && latest.minShares !== null && latest.askSize >= latest.minShares;
  const spread = latest.bid === null ? null : latest.ask - latest.bid;
  const tightSpread = spread !== null && spread >= 0 && spread <= 0.05;
  const atLow = latest.ask <= lowestAsk + 0.01;
  const review = fresh && active && dip >= targetDrop && oppositeMove && enoughSize && tightSpread && atLow;
  const reason = !active ? 'This market is closing.'
    : !fresh ? 'Latest quote is stale. Waiting for a fresh sample.'
      : ordered.length < 2 ? 'Collecting another quote to compare with the first observation.'
        : !oppositeMove ? 'BTC has not moved against Maria’s direction.'
          : dip < targetDrop ? `Waiting for an ask at least ${(targetDrop * 100).toFixed(0)}¢ below the first observed ask.`
            : !atLow ? 'The ask has bounced above the lowest observed price.'
              : !tightSpread ? 'The current bid–ask spread is too wide or unavailable.'
                : !enoughSize ? 'The best ask has fewer shares than the market minimum.'
                  : 'Ask has dipped while BTC moved against the call. Review the live ticket before any buy.';
  return { firstAsk, lowestAsk, latest, dip, oppositeMove, review, reason };
}
