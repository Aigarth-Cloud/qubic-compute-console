import { epochBounds, epochForTimestamp } from './epoch';
import type {
  AnalyticsSnapshot,
  CloreSpendEntry,
  EpochPerformance,
  PoolWalletGainsEntry,
  RentalSession,
  WalletPayoutEntry,
} from './types';

/**
 * The fleet's balance over time.
 *
 * The engine records one snapshot per cycle, and each snapshot is the fleet's
 * cumulative balance: what the console has spent across every rental it knows
 * about, and what the pool says the whole wallet has earned.
 *
 * Both figures are fleet-level on purpose. The pool's revenue covers every
 * machine that mined for solutions in the epoch, including the ones that have
 * since been cancelled, and the cost covers every rental, so the two sides
 * describe the same ground and cancelling a machine moves neither of them.
 *
 * An earlier version recorded one snapshot per rental and plotted their sum.
 * Two things were wrong with it. The per-rental revenue valued a raw share at
 * the pool's per-solution rate, which understates the money by about 3.7
 * times because a PPLNS share carries more than one solution's worth of
 * weight. And a cancelled rental's snapshots stopped at the moment it was
 * cancelled, so its earnings left the chart while its cost stayed on it.
 */

/** One point on the fleet-cumulative line. */
export interface FleetPoint {
  /** When the value was recorded. */
  t: number;
  /** Cumulative spend across every rental the console knows about. */
  costUsd: number;
  /** Cumulative revenue, on the pool's own accounting. */
  revenueUsd: number;
  /** Cumulative shares across the wallet. */
  sol: number;
  /** How many rentals the console knows about. */
  orders: number;
}

export function cloreSpendAt(entries: CloreSpendEntry[], at: number): number {
  return entries.reduce((sum, entry) => {
    const overlap = Math.max(0, Math.min(entry.endAt, at) - entry.startAt);
    const duration = Math.max(1, entry.endAt - entry.startAt);
    return sum + entry.amountUsd * (overlap / duration);
  }, 0);
}

export function cloreSpendTotal(entries: CloreSpendEntry[], at = Date.now()): number {
  return cloreSpendAt(entries, at);
}

/**
 * Rebuild the fleet-cumulative line from the recorded snapshots.
 *
 * Only the fleet-level records are used. The older per-rental records valued
 * revenue by a different method, and a window that mixed the two methods would
 * show a curve that was never true.
 */
function sessionCostAt(session: RentalSession, at: number): number {
  if (session.status === 'pending') return 0;
  const startedAt = session.termStart ?? session.createdAt;
  if (at <= startedAt) return 0;
  const ended = session.status === 'cancelled' || session.status === 'expired';
  const endedAt = ended
    ? Math.min(at, session.cancelledAt ?? session.rentalEnd ?? session.termEnd ?? at)
    : at;
  const endAt = Math.min(at, endedAt);
  if (endAt <= startedAt) return 0;
  const creationFeeUsd =
    session.creationFeeUsd ??
    (session.currency === 'USD-Blockchain' ? session.creationFee ?? 0 : 0);
  return (
    (session.pricePerDayUsd ?? 0) * ((endAt - startedAt) / 86_400_000) +
    creationFeeUsd
  );
}

export function buildFleetCumulativeSeries(
  snapshots: AnalyticsSnapshot[],
  sessions?: RentalSession[],
): FleetPoint[] {
  const ordered = snapshots
    .filter((snapshot) => (snapshot.scope ?? 'rental') === 'fleet')
    .slice()
    .sort((a, b) => a.t - b.t);

  const points: FleetPoint[] = [];
  let lastCost = 0;
  let lastRevenue = 0;
  let lastSol = 0;

  for (const snapshot of ordered) {
    // Nothing moved for the fleet: the totals cannot have changed.
    if (
      points.length > 0 &&
      snapshot.costUsd === lastCost &&
      snapshot.revenueUsd === lastRevenue &&
      snapshot.sol === lastSol
    ) {
      continue;
    }

    const point: FleetPoint = {
      t: snapshot.t,
      costUsd: sessions
        ? sessions.reduce((sum, session) => sum + sessionCostAt(session, snapshot.t), 0)
        : snapshot.costUsd,
      revenueUsd: snapshot.revenueUsd,
      sol: snapshot.sol,
      orders: snapshot.orders ?? 0,
    };

    lastCost = point.costUsd;
    lastRevenue = point.revenueUsd;
    lastSol = point.sol;

    /**
     * The engine records every rental of a cycle with the same timestamp, so
     * the fleet total for that instant is only complete once the last of them
     * has been added. The point is replaced rather than appended.
     */
    const previousPoint = points[points.length - 1];
    if (previousPoint && previousPoint.t === point.t) {
      points[points.length - 1] = point;
    } else {
      points.push(point);
    }
  }

  return points;
}

/** Build a durable cost/revenue view for the current and completed epochs. */
export function buildEpochPerformance(input: {
  snapshots: AnalyticsSnapshot[];
  poolWalletGains?: Record<string, PoolWalletGainsEntry>;
  walletPayouts?: WalletPayoutEntry[];
  currentEpoch?: number;
  currentProgress?: number;
  currentCostUsd?: number;
  currentRevenueUsd?: number;
  currentQubic?: number;
  currentSol?: number;
  /** Rental records used to allocate spend across exact epoch boundaries. */
  sessions?: RentalSession[];
  /** Actual provider spend from the tracked USD-Blockchain balance. */
  accountSpentUsd?: number;
  /** Provider-exported daily spend intervals, when available. */
  cloreSpendHistory?: CloreSpendEntry[];
}): EpochPerformance[] {
  const points = buildFleetCumulativeSeries(input.snapshots, input.sessions);
  const byEpoch = new Map<number, FleetPoint[]>();
  for (const point of points) {
    const epoch = epochForTimestamp(point.t);
    const values = byEpoch.get(epoch) ?? [];
    values.push(point);
    byEpoch.set(epoch, values);
  }

  const known = new Set<number>(byEpoch.keys());
  for (const entry of Object.values(input.poolWalletGains ?? {})) known.add(entry.epoch);
  for (const payout of input.walletPayouts ?? []) known.add(payout.epoch);
  if (input.currentEpoch !== undefined) known.add(input.currentEpoch);
  for (const session of input.sessions ?? []) {
    if (session.status === 'pending') continue;
    const start = session.termStart ?? session.createdAt;
    const ended = session.status === 'cancelled' || session.status === 'expired';
    const end = ended
      ? session.cancelledAt ?? session.rentalEnd ?? session.termEnd ?? Date.now()
      : Date.now();
    if (!start || end <= start) continue;
    for (let epoch = epochForTimestamp(start); epoch <= epochForTimestamp(end - 1); epoch += 1) {
      known.add(epoch);
    }
  }

  const epochs = [...known].sort((a, b) => b - a).slice(0, 12);
  return epochs.map((epoch): EpochPerformance => {
    const pointsForEpoch = byEpoch.get(epoch) ?? [];
    const firstPoint = pointsForEpoch[0];
    const lastPoint = pointsForEpoch[pointsForEpoch.length - 1];
    const previous = points
      .filter((point) => point.t < (firstPoint?.t ?? epochBounds(epoch).startAt))
      .at(-1);
    const costFromSnapshots = Math.max(0, (lastPoint?.costUsd ?? 0) - (previous?.costUsd ?? 0));
    const revenueFromSnapshots = Math.max(0, (lastPoint?.revenueUsd ?? 0) - (previous?.revenueUsd ?? 0));
    const current = input.currentEpoch === epoch;
    const poolGain = input.poolWalletGains?.[String(epoch)];
    const payoutRows = (input.walletPayouts ?? []).filter((row) => row.epoch === epoch);
    const payoutSol = payoutRows.reduce((sum, row) => sum + (row.sols ?? 0), 0);
    const payoutQubic = payoutRows.reduce((sum, row) => sum + (row.amount ?? 0), 0);
    const hasPayoutRecord = payoutRows.length > 0;
    const bounds = epochBounds(epoch);
    const endPrice = input.snapshots
      .filter((snapshot) =>
        (snapshot.scope ?? 'rental') === 'fleet' &&
        snapshot.t >= bounds.startAt &&
        snapshot.t < bounds.endAt &&
        (snapshot.qubicPriceUsd ?? 0) > 0,
      )
      .sort((a, b) => b.t - a.t)[0]?.qubicPriceUsd;
    // The payout may arrive after the mining window closes, but the cost must
    // remain attached to the epoch in which the rental actually ran. Keep the
    // active and completed rows on their own epoch boundaries.
    const spendBounds = bounds;
    const providerEndAt = current ? Math.min(spendBounds.endAt, Date.now()) : spendBounds.endAt;
    const providerCost = input.cloreSpendHistory?.reduce((sum, entry) => {
      const overlap = Math.max(0, Math.min(entry.endAt, providerEndAt) - Math.max(entry.startAt, spendBounds.startAt));
      const duration = Math.max(1, entry.endAt - entry.startAt);
      return sum + entry.amountUsd * (overlap / duration);
    }, 0);
    const settledQubic = hasPayoutRecord ? payoutQubic : poolGain?.qubic;
    const revenueUsd = current
      ? input.currentRevenueUsd ?? poolGain?.gainsUsd ?? revenueFromSnapshots
      : hasPayoutRecord
        ? settledQubic && endPrice
          ? settledQubic * endPrice
          : 0
        : poolGain?.qubic && poolGain.qubic > 0 && endPrice
          ? poolGain.qubic * endPrice
          : poolGain?.gainsUsd ?? revenueFromSnapshots;
    // The live dashboard supplies a value already scoped to the current
    // epoch. Do not subtract the previous cumulative snapshot again.
    // The provider ledger is the authoritative spend figure. When the
    // tracked starting balance covers the previous epoch, allocate the
    // lifetime spend left after the current epoch to that completed epoch.
    // This matters when analytics history was cleared during the rollover:
    // the first cumulative snapshot otherwise makes the entire lifetime look
    // like epoch 238's cost and understates what was actually spent.
    const previousEpochAccountCost =
      !current &&
      input.accountSpentUsd !== undefined &&
      input.currentEpoch !== undefined &&
      epoch === input.currentEpoch - 1 &&
      input.currentCostUsd !== undefined
        ? Math.max(0, input.accountSpentUsd - input.currentCostUsd)
        : undefined;
    const sessionCost = input.sessions
      ? input.sessions.reduce((sum, session) => {
          if (session.status === 'pending') return sum;
          const startedAt = session.termStart ?? session.createdAt;
          const ended = session.status === 'cancelled' || session.status === 'expired';
          const endedAt = ended
            ? Math.min(
                Date.now(),
                session.cancelledAt ?? session.rentalEnd ?? session.termEnd ?? Date.now(),
              )
            : Date.now();
          const startAt = Math.max(startedAt, bounds.startAt);
          const endAt = Math.min(endedAt, bounds.endAt);
          if (endAt <= startAt) return sum;
          const dailyRate = session.pricePerDayUsd ?? 0;
          const runningCost = dailyRate * ((endAt - startAt) / 86_400_000);
          const creationFeeUsd =
            session.creationFeeUsd ??
            (session.currency === 'USD-Blockchain' ? session.creationFee ?? 0 : 0);
          const creationFee =
            startedAt >= bounds.startAt && startedAt < bounds.endAt
              ? creationFeeUsd
              : 0;
          const modeledCost = runningCost + creationFee;
          // For finished orders Clore gives us the actual amount charged.
          // Use it as a ceiling: a rental that expired early must not be
          // charged for the unused remainder of its advertised term.
          const actualSpend =
            ended && session.currency === 'USD-Blockchain' &&
            typeof session.spend === 'number' && Number.isFinite(session.spend) &&
            session.spend >= 0
              ? session.spend
              : undefined;
          return sum + (actualSpend === undefined ? modeledCost : Math.min(modeledCost, actualSpend));
        }, 0)
      : undefined;
    // The exported Clore spend ledger can lag the live order records.  When
    // it only covers a small fraction of a completed epoch, using it would
    // make a full rental look like a few dollars of spend.  The epoch-scoped
    // rental calculation is the better fallback in that case.
    const providerLedgerLooksIncomplete =
      providerCost !== undefined &&
      sessionCost !== undefined &&
      sessionCost > 0 &&
      providerCost < sessionCost * 0.75;
    const costUsd = current
      ? input.currentCostUsd ?? sessionCost ?? providerCost ?? costFromSnapshots
      : providerCost !== undefined && providerCost > 0 && !providerLedgerLooksIncomplete
        ? providerCost
        : sessionCost !== undefined
          ? sessionCost
          : previousEpochAccountCost ?? costFromSnapshots;
    return {
      epoch,
      startAt: bounds.startAt,
      endAt: bounds.endAt,
      current,
      progress: current ? input.currentProgress : undefined,
      costUsd,
      revenueUsd,
      profitUsd: revenueUsd - costUsd,
      qubic: current ? input.currentQubic ?? poolGain?.qubic : settledQubic,
      sol: current ? input.currentSol ?? payoutSol : payoutSol,
      settled: !current && epoch < (input.currentEpoch ?? epoch),
    };
  });
}
