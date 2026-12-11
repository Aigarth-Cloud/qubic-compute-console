import { decryptSecret } from '../crypto';
import { QUBIC_EPOCH_HOURS } from '../config';
import { engine } from '../engine';
import { JetskiClient } from '../jetski/client';
import { epochDailyRate, resolveReward, summariseWalletPayouts } from '../profitability';
import { readState } from '../store';
import type {
  EngineEvent,
  RewardSource,
  SessionView,
  WalletPayoutSummary,
} from '../types';
import { buildSessionViews, fleetTotals } from './fleet';
import { cloreClient, isConfigured } from './shared';

/**
 * Everything the dashboard needs, assembled in one pass.
 *
 * The numbers follow one rule: only a rental that Clore lists as running
 * counts towards "active", and only a worker with observed activity counts as
 * producing revenue.
 *
 * The fleet's headline balance - what it has spent and what the pool says the
 * wallet has earned - is worked out in `services/fleet`, because the recorded
 * history reports the same two numbers and the two must not drift apart.
 */

export type { SessionView };

export interface DashboardSummary {
  configured: boolean;
  engine: { running: boolean; lastTickAt?: number; lastError?: string; ticks: number };
  pool: {
    epoch?: number;
    qubicPriceUsd?: number;
    hashrate?: number;
    workers?: number;
    usersActivePplns?: number;
    usersActiveSolo?: number;
    /** QUBIC one SOL is worth in the current epoch. */
    qubicPerSol?: number;
    /** Whether that ratio is the epoch's own or carried over from an earlier one. */
    rewardIsExact: boolean;
    /** The epoch the ratio came from. */
    rewardEpoch?: number;
    /** Whether the ratio came from the pool's live valuation or the payout table. */
    rewardSource?: RewardSource;
    /** When the live rate was read from the pool. */
    rewardUpdatedAt?: number;
    /**
     * How far through the epoch the pool is, from 0 to 1.
     *
     * The pool's `estimated_gains` for a wallet covers the epoch so far, so
     * this is what turns that figure into a rate.
     */
    epochProgress?: number;
    /**
     * What the pool says our whole wallet has earned in this epoch.
     *
     * This is the pool's own figure and it is the authority: it values
     * counted solutions, and a PPLNS share can carry more than one
     * solution's worth of weight, which a raw share count does not.
     */
    walletEstimatedGainsUsd?: number;
    /** The QUBIC behind that figure. */
    walletEstimatedQus?: number;
    /**
     * What the pool has actually paid out to this wallet.
     *
     * This is the settled money, for epochs that have finished. It is not the
     * same thing as the live estimate above: the pool pays an epoch out when
     * it ends, and it publishes the SOL count for an epoch before it values
     * it.
     */
    payouts?: WalletPayoutSummary;
  };
  totals: {
    activeRentals: number;
    runningWorkers: number;
    /**
     * What this fleet has spent, across every rental the console knows about.
     *
     * A cancelled machine's spend still counts: the money was spent. Only the
     * daily burn below is a forward-looking figure, and that is the running
     * fleet's alone.
     */
    costUsdToDate: number;
    /**
     * What the whole wallet has earned, on the pool's own accounting.
     *
     * It covers every machine that mined for solutions in the epoch,
     * including the ones that have since been cancelled, plus the earnings
     * banked in the epochs that have finished. Cancelling a machine does not
     * change this number - the money it earned is already in it.
     */
    revenueUsdToDate: number;
    /** The revenue above minus the cost above. */
    profitUsdToDate: number;
    costUsdPerDay: number;
    revenueUsdPerDay: number;
    profitUsdPerDay: number;
    pendingRentals: number;
    /**
     * What the running rigs have earned, by the console's own reckoning.
     *
     * Only part of the wallet's earnings: the running rigs hold part of the
     * wallet's epoch shares, and the rest is banked with rigs that are gone.
     */
    liveRevenueUsdToDate: number;
    /**
     * Earnings banked in epochs that have finished.
     *
     * The pool rebuilds its tables at every epoch rollover, so the console
     * keeps each epoch's last figure and adds the finished ones up.
     */
    bankedGainsUsd: number;
    /**
     * The whole wallet's QUBIC, across every epoch the console has seen.
     */
    poolQubicEarned: number;
    /** SOL mined across the active rentals. */
    solEarned: number;
    /**
     * The pool's share count for this wallet in the running epoch.
     *
     * This is the whole wallet, not just the running rigs: the cancelled
     * machines are in it too, and so are the machines this console has no
     * record of. It is the number the pool's revenue figure is built on.
     */
    walletShares: number;
    /**
     * Shares mined across the active rentals, counting every epoch.
     *
     * `solEarned` is the pool's share counter, which restarts at each epoch
     * rollover; this is the production total rebuilt across those resets.
     */
    solEarnedTotal: number;
    /** QUBIC mined across the active rentals. */
    qubicEarned: number;
    /** SOL per hour the miners are producing right now (trailing window). */
    solPerHour: number;
    /** SOL per hour averaged over the whole life of the active rentals. */
    solPerHourAvg: number;
    /** SOL per day needed to break even on the active rentals. */
    breakEvenSolPerDay: number | null;
    /**
     * What the pool says our whole wallet has earned in this epoch.
     *
     * This is the running epoch's half of `revenueUsdToDate`. It covers
     * everything the wallet mined this epoch, including rigs that have since
     * been cancelled.
     */
    poolEstimatedGainsUsd: number;
    /**
     * The daily rate implied by the pool's own figures.
     *
     * The pool's estimate covers the epoch so far, so it is scaled up by
     * how much of the epoch is left and then spread over a day. This is a
     * projection: the epoch's reward is a fixed pool of SOL, but the
     * difficulty moves through the epoch, so the split across the days is
     * not exactly even.
     */
    revenueUsdPerDayPoolBasis: number;
    accountSpentUsd?: number;
    accountStartingBalanceUsd?: number;
    accountBalanceUsd?: number;
    /** Current-epoch figures used by the dashboard; they reset at rollover. */
    currentEpochCostUsd: number;
    currentEpochRevenueUsd: number;
    currentEpochProfitUsd: number;
    currentEpochQubicEarned: number;
    currentEpochSol: number;
  };
  sessions: SessionView[];
  events: EngineEvent[];
}

export function buildDashboard(): DashboardSummary {
  const state = readState();
  const pool = engine.getPoolSnapshot();
  const poolData = pool?.networkStats?.data ?? {};
  const rates = engine.getRatesForDashboard();

  const sessions: SessionView[] = buildSessionViews(state, pool ?? undefined, rates);

  const active = sessions.filter((s) => s.session.status === 'active');
  /**
   * The rentals this console still holds.
   *
   * A worker outlives its rental - cancelling an order stops the miner but
   * keeps the record - so the running-miner count has to be taken from the
   * live rentals. A rig on a cancelled rental is history, not a miner that is
   * down, and counting it would make the fleet look broken.
   */
  const activeOrderIds = new Set(active.map((s) => s.session.id));
  const totals = active.reduce(
    (acc, item) => {
      acc.costUsdToDate += item.profitability.costUsdToDate;
      acc.revenueUsdToDate += item.profitability.revenueUsdToDate;
      acc.profitUsdToDate += item.profitability.profitUsdToDate;
      acc.costUsdPerDay += item.profitability.costUsdPerDay;
      acc.revenueUsdPerDay += item.profitability.revenueUsdPerDay;
      acc.profitUsdPerDay += item.profitability.profitUsdPerDay;
      acc.solEarned += item.worker?.poolSol ?? item.worker?.solutions ?? 0;
      acc.solEarnedTotal +=
        item.worker?.solEarnedTotal ?? item.worker?.poolSol ?? item.worker?.solutions ?? 0;
      acc.qubicEarned += item.profitability.qubicEarned;
      acc.solPerHour += item.worker?.solPerHour ?? 0;
      return acc;
    },
    {
      activeRentals: active.length,
      // There should be one headline miner per active rental. A worker record
      // can be duplicated after adoption or recovery, so count unique order
      // ids rather than raw worker rows; history remains available below.
      runningWorkers: new Set(
        state.workers
          .filter((w) => w.status === 'running' && activeOrderIds.has(w.orderId))
          .map((w) => w.orderId),
      ).size,
      costUsdToDate: 0,
      revenueUsdToDate: 0,
      profitUsdToDate: 0,
      costUsdPerDay: 0,
      revenueUsdPerDay: 0,
      profitUsdPerDay: 0,
      solEarned: 0,
      solEarnedTotal: 0,
      walletShares: 0,
      qubicEarned: 0,
      solPerHour: 0,
      solPerHourAvg: 0,
      breakEvenSolPerDay: null as number | null,
      poolEstimatedGainsUsd: 0,
      revenueUsdPerDayPoolBasis: 0,
      currentEpochCostUsd: 0,
      currentEpochRevenueUsd: 0,
      currentEpochProfitUsd: 0,
      currentEpochQubicEarned: 0,
      currentEpochSol: 0,
      pendingRentals: state.sessions.filter((s) => s.status === 'pending').length,
      liveRevenueUsdToDate: 0,
      bankedGainsUsd: 0,
      poolQubicEarned: 0,
    },
  );

  // The lifetime average is the fleet's own total divided by the hours the
  // fleet has been rented. It is not the sum of the per-rental averages,
  // which would weight a short rental as heavily as a long one.
  //
  // The total is the production count rebuilt across epoch rollovers, not
  // the pool's share counter, which only covers the current epoch.
  const totalHours = active.reduce((sum, item) => sum + item.profitability.hoursElapsed, 0);
  totals.solPerHourAvg = totalHours > 0 ? totals.solEarnedTotal / totalHours : 0;

  // Break-even is a property of the whole fleet, so it is computed once
  // rather than summed from the individual rentals.
  const liveRate = engine.getLiveReward(pool?.epoch, 'PPLNS');
  const walletEstimate = JetskiClient.readWalletEstimate(
    pool?.verified ?? {},
    state.settings.qubicWallet,
  );
  const activeReward = resolveReward(state.solRewardTable, pool?.epoch, 'PPLNS', liveRate);
  // QUBIC per raw share, which is what the daily projection is measured in.
  const pplnsEstimate = walletEstimate?.PPLNS;
  const fleetPerShare =
    pplnsEstimate && pplnsEstimate.shares > 0
      ? pplnsEstimate.estimatedQus / pplnsEstimate.shares
      : undefined;
  const fleetRate = fleetPerShare ?? activeReward.qubicPerSol;

  // The pool's own figure for our wallet, and the rate it implies.
  //
  // The pool's estimate covers the epoch so far, so the daily rate has to be
  // scaled by how much of the epoch is left. The epoch's reward is a fixed
  // pool of SOL, so this is an average across the epoch rather than the
  // instantaneous rate - and the instantaneous rate can run several times
  // higher or lower as the difficulty moves, which is why both are shown.
  const poolEstimatedGainsUsd = walletEstimate?.estimatedGains ?? 0;
  const epochProgress = pool?.epochProgress;

  // The pool's figure covers the whole wallet, including rigs that have since
  // been cancelled. The running fleet holds part of the wallet's epoch
  // shares, and that part is what can still earn.
  const walletShares = pplnsEstimate?.shares ?? 0;
  const fleetShare =
    walletShares > 0 ? Math.min(1, Math.max(0, totals.solEarned / walletShares)) : 0;

  totals.poolEstimatedGainsUsd = poolEstimatedGainsUsd;
  totals.revenueUsdPerDayPoolBasis = epochDailyRate({
    poolEstimatedGainsUsd,
    epochProgress,
    fleetShare,
    epochHours: QUBIC_EPOCH_HOURS,
  });

  // The headline balance.
  //
  // Revenue is the pool's own figure for the whole wallet: it counts every
  // machine that mined for solutions in the epoch, including the ones that
  // have since been cancelled, and the earnings banked in the epochs that
  // have finished are added on top. The money a cancelled rig earned is in
  // the pool's number, and it stays there.
  //
  // Cost is what this console has ever spent, across every rental it knows
  // about - including the cancelled ones, because that money was spent too.
  //
  // Both sides therefore cover the same ground, and cancelling a machine
  // moves neither of them: the balance does not drop when a rig that has
  // already earned its money is switched off.
  /**
   * The headline balance.
   *
   * Revenue is the pool's own figure for the whole wallet: it counts every
   * machine that mined for solutions in the epoch, including the ones that
   * have since been cancelled, and the earnings banked in the epochs that
   * have finished are added on top. The money a cancelled rig earned is in
   * the pool's number, and it stays there.
   *
   * Cost is what this console has ever spent, across every rental it knows
   * about - including the cancelled ones, because that money was spent too.
   *
   * Both sides therefore cover the same ground, and cancelling a machine
   * moves neither of them: the balance does not drop when a rig that has
   * already earned its money is switched off.
   *
   * The numbers come from `services/fleet`, which is also what the recorded
   * history uses, so the two can never disagree.
   */
  const balance = fleetTotals(sessions, state, pool ?? undefined);

  totals.revenueUsdToDate = balance.revenueUsd;
  totals.costUsdToDate = balance.costUsd;
  totals.profitUsdToDate = balance.profitUsd;
  totals.liveRevenueUsdToDate = balance.liveRevenueUsd;
  totals.bankedGainsUsd = balance.bankedGainsUsd;
  totals.poolQubicEarned = balance.poolQubicEarned;
  totals.walletShares = balance.sol;
  totals.currentEpochCostUsd = balance.currentCostUsd;
  totals.currentEpochRevenueUsd = balance.currentRevenueUsd;
  totals.currentEpochProfitUsd = balance.currentRevenueUsd - balance.currentCostUsd;
  totals.currentEpochQubicEarned = balance.currentQubic;
  totals.currentEpochSol = balance.sol;

  if (totals.costUsdPerDay > 0 && pool?.qubicPriceUsd) {
    if (fleetRate > 0) {
      totals.breakEvenSolPerDay = totals.costUsdPerDay / (fleetRate * pool.qubicPriceUsd);
    }
  }

  const engineStatus = engine.getStatus();

  return {
    configured: isConfigured(),
    engine: engineStatus,
    pool: {
      epoch: pool?.epoch,
      qubicPriceUsd: pool?.qubicPriceUsd,
      hashrate: poolData.jetskiPoolsHashrate,
      workers: poolData.jetskiPoolsWorkers,
      usersActivePplns: poolData.usersActivePPLNS,
      usersActiveSolo: poolData.usersActiveSolo,
      qubicPerSol: walletEstimate?.PPLNS?.qubicPerSolution ?? activeReward.qubicPerSol,
      rewardIsExact: activeReward.exact,
      rewardEpoch: activeReward.epoch,
      rewardSource: activeReward.source,
      rewardUpdatedAt: activeReward.updatedAt,
      epochProgress,
      walletEstimatedGainsUsd: poolEstimatedGainsUsd || undefined,
      walletEstimatedQus: walletEstimate?.estimatedQus || undefined,
      // What the pool has actually paid out, for the epochs it has settled.
      payouts: summariseWalletPayouts({
        rows: state.walletPayouts,
        qubicPriceUsd: pool?.qubicPriceUsd,
      }),
    },
    totals,
    sessions: sessions.slice().reverse(),
    events: state.events.slice(-60).reverse(),
  };
}

/** Setup state for the wizard. */
export function buildSetupStatus(): {
  configured: boolean;
  hasApiKey: boolean;
  hasWallet: boolean;
  wallet?: string;
  pearlWallet?: string;
  apiKeyFingerprint?: string;
  currency: string;
  pollIntervalMs: number;
  workerAliasPrefix: string;
  image: string;
  autoDeployMiner: boolean;
  miningMode: 'cpu' | 'cpu-gpu';
  autoTerminateUnprofitable: boolean;
  minProfitUsdPerDay: number;
  stopMinerOnExpiry: boolean;
  pinHostKeys: boolean;
  /** The compute coordinator's URL. The keys are never sent to the browser. */
  coordinatorUrl?: string;
  /** The rental that hosts the coordinator, when it is reached through it. */
  coordinatorOrderId?: number;
  hasClusterKeys: boolean;
  providerKeys: Record<string, string | undefined>;
} {
  const state = readState();
  const apiKey = decryptSecret(state.settings.cloreApiKey);
  const providerKeys = Object.fromEntries(
    Object.entries(state.settings.providerApiKeys ?? {}).map(([provider, value]) => {
      const key = decryptSecret(value);
      return [provider, key ? `${key.slice(0, 4)}...${key.slice(-4)}` : undefined];
    }),
  );
  return {
    configured: Boolean(apiKey && state.settings.qubicWallet),
    hasApiKey: Boolean(apiKey),
    hasWallet: Boolean(state.settings.qubicWallet),
    wallet: state.settings.qubicWallet,
    pearlWallet: state.settings.pearlWallet,
    apiKeyFingerprint: apiKey ? `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}` : undefined,
    currency: state.settings.currency,
    pollIntervalMs: state.settings.pollIntervalMs,
    workerAliasPrefix: state.settings.workerAliasPrefix,
    image: state.settings.image,
    autoDeployMiner: state.settings.autoDeployMiner,
    miningMode: state.settings.miningMode ?? 'cpu',
    autoTerminateUnprofitable: state.settings.autoTerminateUnprofitable,
    minProfitUsdPerDay: state.settings.minProfitUsdPerDay,
    stopMinerOnExpiry: state.settings.stopMinerOnExpiry,
    pinHostKeys: state.settings.pinHostKeys,
    coordinatorUrl: state.settings.cluster?.coordinatorUrl,
    coordinatorOrderId: state.settings.cluster?.coordinatorOrderId,
    hasClusterKeys: Boolean(
      state.settings.cluster?.clientKey && state.settings.cluster?.workerKey,
    ),
    providerKeys,
  };
}

/** Clore wallet balances, when a token is configured. */
export async function fetchWalletBalances(): Promise<
  Array<{ name: string; deposit: string; balance: number; withdrawalFee?: number }>
> {
  const client = cloreClient();
  if (!client) return [];
  try {
    return await client.getWallets();
  } catch {
    return [];
  }
}
