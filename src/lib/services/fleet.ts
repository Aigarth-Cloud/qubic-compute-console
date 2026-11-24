import { JetskiClient, type PoolSnapshot } from '../jetski/client';
import {
  allocateWalletQubic,
  computeProfitability,
  resolveReward,
  rentalHours,
  walletEarnings,
  walletPoolShares,
  type CurrencyRates,
  type LiveReward,
} from '../profitability';
import { epochBounds } from '../epoch';
import type { AppState, SessionView } from '../types';

/**
 * The fleet's balance, in one place.
 *
 * The dashboard and the recorded history both report the same two numbers, and
 * they have to be the same numbers. A revenue figure that counted only the
 * running rigs, set against a cost figure that counted every rental, makes a
 * cancelled machine look like it lost money - and that is exactly the bug this
 * module exists to prevent.
 *
 * The two sides are deliberately drawn from different places, because that is
 * what the pool itself does:
 *
 * - **Revenue** is the pool's own figure for the whole wallet. It counts every
 *   machine that mined for solutions in the epoch, including the ones that
 *   have since been cancelled, because that money is banked at the pool. The
 *   earnings of finished epochs are added on top, so a rollover does not wipe
 *   the balance.
 * - **Cost** is what this console has ever spent, across every rental it knows
 *   about, cancelled ones included. A cancelled rental's cost stops growing at
 *   the moment it was cancelled, but it does not disappear.
 *
 * Both sides therefore cover the same ground, and cancelling a machine moves
 * neither of them.
 */

/** One rental, with its cost and revenue worked out. */
export type { SessionView };

/**
 * The live QUBIC-per-solution rate for the running epoch.
 *
 * The pool publishes this in its VERIFIED tables, which it only fills while its
 * own upstream feed is healthy and zeroes when it is not. The console
 * remembers the last rate the pool published for the epoch, so a pool-side
 * outage leaves the earnings figure alone instead of dropping it back to a
 * carried-over epoch ratio that can be wrong by a factor of six.
 */
export function liveRewardFor(
  pool: PoolSnapshot | undefined,
  state: AppState,
  epoch: number | undefined,
  type: 'SOLO' | 'PPLNS',
): LiveReward | undefined {
  if (pool?.epoch !== undefined && pool.epoch === epoch) {
    const fromPool = JetskiClient.liveRewardRate(pool.verified[type]);
    if (fromPool !== undefined) {
      return { qubicPerSol: fromPool, updatedAt: pool.fetchedAt };
    }
  }
  if (epoch === undefined) return undefined;
  const stored = state.liveRewardRates[`${epoch}:${type}`];
  if (!stored || !Number.isFinite(stored.qubicPerSol) || stored.qubicPerSol <= 0) {
    return undefined;
  }
  return { qubicPerSol: stored.qubicPerSol, updatedAt: stored.updatedAt };
}

/**
 * Work out the cost and revenue of every rental the console knows about.
 */
export function buildSessionViews(
  state: AppState,
  pool: PoolSnapshot | undefined,
  rates: CurrencyRates,
): SessionView[] {
  /**
   * The wallet's share count in each pool.
   *
   * The pool publishes one combined share count for the wallet and a separate
   * estimate for each pool, so a worker's share of its pool's estimate has to
   * be worked out against that pool's own share count.
   */
  const walletShares = JetskiClient.readWalletPoolShares(pool, state.settings.qubicWallet);

  return state.sessions.map((session) => {
    const worker = state.workers.find((w) => w.orderId === session.id);
    if (worker?.mode === 'qli') {
      const profitability = computeProfitability({
        session,
        worker,
        rates,
        qubicPerSol: 0,
        qubicPerShare: undefined,
        rewardIsExact: false,
        rewardEpoch: undefined,
        rewardSource: undefined,
        qubicPriceUsd: pool?.qubicPriceUsd ?? 0,
        solEarned: worker.poolSol ?? worker.solutions ?? 0,
        qubicEarnedOverride: 0,
        solPerHour: worker.solPerHour,
        solPerHourAvg: worker.solPerHourAvg,
        hoursElapsed: rentalHours(session),
      });
      return { session, worker, profitability };
    }
    const poolType = worker?.mode === 'solo' ? 'SOLO' : 'PPLNS';
    const reward = resolveReward(
      state.solRewardTable,
      pool?.epoch,
      poolType,
      liveRewardFor(pool, state, pool?.epoch, poolType),
    );

    /**
     * The pool's own wallet estimate wins when it publishes one. It values
     * counted solutions, which is not the same as the raw share count the rig
     * files report, so the estimate is split per pool: the pool reports the
     * same raw share count under SOLO and PPLNS, so a worker takes its share
     * of its own pool's estimate rather than of the combined one.
     */
    const walletEstimate = JetskiClient.readWalletEstimate(
      pool?.verified ?? {},
      state.settings.qubicWallet,
    );
    const poolEstimate = poolType === 'PPLNS' ? walletEstimate?.PPLNS : walletEstimate?.SOLO;
    const workerShares = worker?.poolSol ?? worker?.solutions ?? 0;

    /**
     * The estimate is split by the wallet's share count *in this pool*.
     *
     * The pool's VERIFIED tables publish one combined share count for the
     * wallet and repeat it under both pools, while the estimate beside it is
     * per pool - so dividing by the combined count would hand the SOLO rigs a
     * seventeenth of what they earned.
     */
    const poolShares = walletPoolShares({
      estimate: poolEstimate,
      poolShares: poolType === 'PPLNS' ? walletShares.PPLNS : walletShares.SOLO,
    });
    const qubicEarnedOverride = allocateWalletQubic(poolEstimate, workerShares, poolShares);
    const qubicPerShare =
      poolEstimate && poolShares > 0 ? poolEstimate.estimatedQus / poolShares : undefined;

    const profitability = computeProfitability({
      session,
      worker,
      rates,
      qubicPerSol: poolEstimate?.qubicPerSolution ?? reward.qubicPerSol,
      qubicPerShare,
      rewardIsExact: reward.exact,
      rewardEpoch: reward.epoch,
      rewardSource: reward.source,
      qubicPriceUsd: pool?.qubicPriceUsd ?? 0,
      solEarned: workerShares,
      qubicEarnedOverride,
      solPerHour: worker?.solPerHour,
      solPerHourAvg: worker?.solPerHourAvg,
      hoursElapsed: rentalHours(session),
    });

    return { session, worker, profitability };
  });
}

/** The fleet's headline balance. */
export interface FleetTotals {
  /**
   * What the console has ever spent, across every rental it knows about.
   *
   * A rental Clore never started is not charged, so it does not count. Every
   * other rental did: the machine was rented, and the money was spent.
   */
  costUsd: number;
  /**
   * What the whole wallet has earned, on the pool's own accounting, plus the
   * earnings banked in the epochs that have finished.
   */
  revenueUsd: number;
  /** The revenue above minus the cost above. */
  profitUsd: number;
  /** The pool's share count for this wallet in the running epoch. */
  sol: number;
  /** What the running rigs have earned, by the console's own reckoning. */
  liveRevenueUsd: number;
  /** Earnings banked in epochs that have finished. */
  bankedGainsUsd: number;
  /** The whole wallet's QUBIC, across every epoch the console has seen. */
  poolQubicEarned: number;
  /** Earnings from the currently running epoch only. */
  currentRevenueUsd: number;
  /** QUBIC from the currently running epoch only. */
  currentQubic: number;
  /** Cost incurred during the currently running epoch only. */
  currentCostUsd: number;
}

/**
 * The fleet's balance.
 *
 * This is the one place the two numbers are worked out, so the dashboard and
 * the recorded history cannot disagree about them.
 */
export function fleetTotals(
  views: SessionView[],
  state: AppState,
  pool: PoolSnapshot | undefined,
): FleetTotals {
  const walletEstimate = JetskiClient.readWalletEstimate(
    pool?.verified ?? {},
    state.settings.qubicWallet,
  );
  const poolEstimatedGainsUsd = walletEstimate?.estimatedGains ?? 0;

  const earnings = walletEarnings({
    entries: state.poolWalletGains,
    currentEpoch: pool?.epoch,
    liveGainsUsd: poolEstimatedGainsUsd,
    liveQubic: walletEstimate?.estimatedQus,
  });

  const costUsd = views
    .filter((view) => view.session.status !== 'pending')
    .reduce((sum, view) => sum + view.profitability.costUsdToDate, 0);

  const currentEpoch = pool?.epoch;
  const currentEpochStart = currentEpoch === undefined ? undefined : epochBounds(currentEpoch).startAt;
  const currentEpochEnd =
    currentEpoch === undefined
      ? Date.now()
      : Math.min(Date.now(), epochBounds(currentEpoch).endAt);
  const currentCostUsd = views
    .filter((view) => view.session.status !== 'pending')
    .reduce((sum, view) => {
      if (currentEpochStart === undefined) return sum + view.profitability.costUsdToDate;
      const startedAt = view.session.termStart ?? view.session.createdAt;
      const endedAt =
        view.session.cancelledAt ?? view.session.rentalEnd ?? view.session.termEnd ?? currentEpochEnd;
      const startAt = Math.max(startedAt, currentEpochStart);
      const endAt = Math.min(endedAt, currentEpochEnd);
      if (endAt <= startAt) return sum;
      const runningCost = view.profitability.costUsdPerDay * ((endAt - startAt) / 86_400_000);
      const creationFee = startedAt >= currentEpochStart ? view.session.creationFeeUsd ?? 0 : 0;
      return sum + runningCost + creationFee;
    }, 0);

  const liveRevenueUsd = views
    .filter((view) => view.session.status === 'active')
    .reduce((sum, view) => sum + view.profitability.revenueUsdToDate, 0);

  return {
    costUsd,
    revenueUsd: earnings.totalGainsUsd,
    profitUsd: earnings.totalGainsUsd - costUsd,
    sol: walletEstimate?.PPLNS?.shares ?? 0,
    liveRevenueUsd,
    bankedGainsUsd: earnings.bankedGainsUsd,
    poolQubicEarned: earnings.totalQubic,
    currentRevenueUsd: earnings.currentGainsUsd,
    currentQubic: earnings.currentQubic,
    currentCostUsd,
  };
}
