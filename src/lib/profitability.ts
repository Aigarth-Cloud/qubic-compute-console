import type {
  JetskiPayout,
  PoolWalletGainsEntry,
  RentalSession,
  RewardSource,
  RewardTableEntry,
  WalletPayoutEntry,
  WalletPayoutSummary,
  WalletPoolEstimate,
  Worker,
} from './types';

/**
 * Cost and revenue accounting.
 *
 * ## Costs
 * Clore quotes a price per day in the order currency, plus a one-off
 * creation fee. We normalise everything to USD because the Jetski pool
 * publishes the QUBIC price in USD and that is the unit the operator cares
 * about.
 *
 * The conversion rate for a non-USD currency is derived from the live
 * marketplace: for any listing,
 *
 *     CLORE per USD = on_demand['CLORE-Blockchain'] / on_demand['USD-Blockchain']
 *     BTC   per USD = on_demand.bitcoin          / on_demand['USD-Blockchain']
 *
 * which gives a current rate without needing a separate exchange feed.
 *
 * ## Revenue
 * The pool's payout table shows that one "SOL" is worth a *different* number
 * of QUBIC in every epoch (592,142 in epoch 103, 3,175,391 in epoch 114, and
 * PPLNS epochs use their own ratio again - 11,229 in epoch 127). We therefore
 * learn a per-epoch ratio from the payout table and never assume a constant.
 *
 *     revenue USD = SOL x QUBIC-per-SOL(epoch, pool type) x QUBIC price USD
 */

/* ------------------------------------------------------------------ */
/* Currency conversion                                                  */
/* ------------------------------------------------------------------ */

export interface CurrencyRates {
  /** How many units of the currency one USD buys. */
  unitsPerUsd: Partial<Record<string, number>>;
  /** How many USD one unit of the currency is worth. */
  usdPerUnit: Partial<Record<string, number>>;
}

/** Derive live currency rates from a marketplace price book. */
export function deriveRates(
  price: {
    on_demand?: Record<string, number>;
    spot?: Record<string, number>;
    original_usd?: Record<string, { on_demand?: number; spot?: number }>;
  },
): CurrencyRates {
  const onDemand = price.on_demand ?? {};
  const usdPerDay = onDemand['USD-Blockchain'];
  const unitsPerUsd: CurrencyRates['unitsPerUsd'] = {};
  const usdPerUnit: CurrencyRates['usdPerUnit'] = {};

  if (typeof usdPerDay === 'number' && usdPerDay > 0) {
    unitsPerUsd['USD-Blockchain'] = 1;
    usdPerUnit['USD-Blockchain'] = 1;
    for (const [currency, amount] of Object.entries(onDemand)) {
      if (typeof amount !== 'number' || amount <= 0) continue;
      const perUsd = amount / usdPerDay;
      unitsPerUsd[currency] = perUsd;
      usdPerUnit[currency] = 1 / perUsd;
    }
  } else {
    // Fall back to the original USD book when no direct USD price exists.
    const original = price.original_usd ?? {};
    for (const [currency, book] of Object.entries(original)) {
      const usd = book.on_demand;
      if (typeof usd === 'number' && usd > 0) {
        unitsPerUsd[currency] = 1;
        usdPerUnit[currency] = 1;
      }
    }
  }

  return { unitsPerUsd, usdPerUnit };
}

/** Convert an amount in `currency` to USD using the derived rates. */
export function toUsd(amount: number, currency: string, rates: CurrencyRates): number {
  const perUnit = rates.usdPerUnit[currency];
  if (typeof perUnit === 'number' && Number.isFinite(perUnit)) {
    return amount * perUnit;
  }
  // Unknown currency: assume it is already USD rather than inventing a rate.
  return currency === 'USD-Blockchain' ? amount : 0;
}

/* ------------------------------------------------------------------ */
/* Reward table                                                         */
/* ------------------------------------------------------------------ */

/** The reward table row type lives with the other shared domain types. */
export type { RewardTableEntry } from './types';

/**
 * Derive "QUBIC per SOL" for each (epoch, pool type) from the payout table.
 *
 * Within a single epoch the ratio is constant, which is a strong signal the
 * derivation is correct - the observed data shows a single value across every
 * payout row of an epoch.
 */
export function deriveRewardTable(
  payouts: JetskiPayout[],
): Record<string, RewardTableEntry> {
  const grouped = new Map<string, { epoch: number; type: string; sols: number; amount: number; n: number }>();

  for (const payout of payouts) {
    if (!payout || typeof payout.epoch !== 'number') continue;
    if (!payout.sols || payout.sols <= 0) continue;
    const key = `${payout.epoch}:${payout.type}`;
    const bucket = grouped.get(key) ?? {
      epoch: payout.epoch,
      type: payout.type,
      sols: 0,
      amount: 0,
      n: 0,
    };
    bucket.sols += payout.sols;
    bucket.amount += payout.amount;
    bucket.n += 1;
    grouped.set(key, bucket);
  }

  const table: Record<string, RewardTableEntry> = {};
  const now = Date.now();
  for (const [key, bucket] of grouped) {
    const qubicPerSol = bucket.amount / bucket.sols;
    if (!Number.isFinite(qubicPerSol) || qubicPerSol <= 0) continue;
    table[key] = {
      epoch: bucket.epoch,
      type: bucket.type,
      qubicPerSol,
      samples: bucket.n,
      updatedAt: now,
    };
  }
  return table;
}

/** Key format used by the reward table. */
export function rewardKey(epoch: number, type: string): string {
  return `${epoch}:${type}`;
}

/**
 * Split a pool's estimate across the workers on it.
 *
 * The pool's estimate is for the whole wallet. A worker is given the share of
 * it that matches its share count, which is exact when one worker owns the
 * pool and an estimate when several do.
 */
export function allocateWalletQubic(
  estimate: WalletPoolEstimate | undefined,
  workerShares: number,
  walletShares: number,
): number | undefined {
  if (!estimate || walletShares <= 0) return undefined;
  return (estimate.estimatedQus * workerShares) / walletShares;
}

/**
 * The share count a pool's estimate is split by.
 *
 * The pool's VERIFIED tables publish one `shares` figure for the wallet and
 * repeat it under both pools - it is the wallet's combined count - while the
 * estimate beside it is per pool. So the estimate for one pool has to be split
 * by that pool's own share count, not by the combined one.
 *
 * `poolShares` is the wallet's share count in this pool, summed from the
 * pool's own miner list. When that list is not available the wallet's
 * combined figure is the fallback, which is right for a wallet that only ever
 * ran in one pool and understates the other pool's rigs otherwise.
 */
export function walletPoolShares(input: {
  estimate?: WalletPoolEstimate;
  /** The wallet's raw share count in this pool. */
  poolShares?: number;
}): number {
  if (typeof input.poolShares === 'number' && input.poolShares > 0) return input.poolShares;
  return input.estimate?.shares ?? 0;
}

/**
 * Look up the QUBIC-per-SOL ratio for an epoch, falling back to the most
 * recent epoch we know about for the same pool type.
 *
 * The current epoch's payout is not published until the epoch ends, so the
 * fallback is what makes live estimates possible at all. `exact` tells the
 * caller whether the number is for the requested epoch or an approximation.
 */
export function lookupReward(
  table: Record<string, RewardTableEntry>,
  epoch: number | undefined,
  type: 'SOLO' | 'PPLNS',
): { qubicPerSol: number; epoch?: number; exact: boolean } {
  if (epoch !== undefined) {
    const exact = table[rewardKey(epoch, type)];
    if (exact) return { qubicPerSol: exact.qubicPerSol, epoch: exact.epoch, exact: true };
  }

  const candidates = Object.values(table)
    .filter((entry) => entry.type === type)
    .sort((a, b) => b.epoch - a.epoch);

  if (candidates.length === 0) return { qubicPerSol: 0, exact: false };
  const best = candidates[0];
  return { qubicPerSol: best.qubicPerSol, epoch: best.epoch, exact: false };
}

/**
 * Where a QUBIC-per-solution ratio came from.
 *
 * - `pool` - the pool's own live valuation of the running epoch.
 * - `history` - the payout table, which only knows settled epochs.
 */
export interface RewardResolution {
  /** QUBIC earned per counted solution. */
  qubicPerSol: number;
  /** The epoch the ratio belongs to. */
  epoch?: number;
  /** True when the ratio is the requested epoch's own value. */
  exact: boolean;
  source: RewardSource;
  /** When the rate was read from the pool, if it came from the pool. */
  updatedAt?: number;
}

/** A live rate the pool published for the running epoch. */
export interface LiveReward {
  qubicPerSol: number;
  /** When the console read it from the pool. */
  updatedAt?: number;
}

/**
 * Resolve the QUBIC-per-solution ratio for the running epoch.
 *
 * The pool publishes a live valuation for the epoch it is running
 * (`VERIFIED*` -> `estimated_qus / counted_solutions`), and that is the
 * number to use. The payout table only fills in once an epoch has been paid
 * out, so falling back to the most recent settled epoch is a guess: the ratio
 * moved from 50,499 to 2,789 to 644 to 166 to 998 across five consecutive
 * epochs, so a carried-over number can be wrong by a factor of six.
 */
export function resolveReward(
  table: Record<string, RewardTableEntry>,
  epoch: number | undefined,
  type: 'SOLO' | 'PPLNS',
  live?: LiveReward | number,
): RewardResolution {
  const liveRate = typeof live === 'number' ? live : live?.qubicPerSol;
  if (
    epoch !== undefined &&
    liveRate !== undefined &&
    Number.isFinite(liveRate) &&
    liveRate > 0
  ) {
    return {
      qubicPerSol: liveRate,
      epoch,
      exact: true,
      source: 'pool',
      updatedAt: typeof live === 'number' ? undefined : live?.updatedAt,
    };
  }
  const fallback = lookupReward(table, epoch, type);
  return { ...fallback, source: 'history' };
}

/* ------------------------------------------------------------------ */
/* Profitability                                                         */
/* ------------------------------------------------------------------ */

export interface ProfitabilityInput {
  session: RentalSession;
  worker?: Worker;
  rates: CurrencyRates;
  /** QUBIC earned per counted solution for the current epoch (0 when unknown). */
  qubicPerSol: number;
  /**
   * QUBIC earned per raw share.
   *
   * The pool values counted solutions, and a PPLNS share can carry more than
   * one solution's worth of weight, so the two are not the same number. The
   * daily projection needs the per-share value; the displayed rate is the
   * per-solution one, which is what the pool publishes.
   */
  qubicPerShare?: number;
  /** Whether qubicPerSol matches the current epoch exactly. */
  rewardIsExact: boolean;
  /** Epoch the reward ratio came from. */
  rewardEpoch?: number;
  /** Whether the ratio came from the pool's live valuation or the payout table. */
  rewardSource?: RewardSource;
  /** USD price of one QUBIC. */
  qubicPriceUsd: number;
  /** Cumulative SOL mined by this worker. */
  solEarned: number;
  /**
   * The QUBIC the pool says this rental earned, when it publishes a wallet
   * estimate. This is authoritative: it accounts for the weight a PPLNS
   * share carries, which a raw share count does not. It takes precedence
   * over `solEarned x qubicPerSol`.
   */
  qubicEarnedOverride?: number;
  /** SOL per hour, measured from the pool history. */
  solPerHour?: number;
  /**
   * SOL per hour averaged over the whole life of the rental.
   *
   * Supplied by the caller when the pool's published history is available:
   * the raw share counter only covers the current epoch, so it cannot be
   * divided by the rental's age to get a lifetime average.
   */
  solPerHourAvg?: number;
  /** Hours the rental has been running. */
  hoursElapsed?: number;
}

export interface Profitability {
  /** Cumulative USD spent on the rental (price accrual + creation fee). */
  costUsdToDate: number;
  /** Cumulative USD earned, estimated. */
  revenueUsdToDate: number;
  profitUsdToDate: number;
  marginPct: number | null;
  costUsdPerDay: number;
  revenueUsdPerDay: number;
  profitUsdPerDay: number;
  /** SOL per day needed to break even. */
  breakEvenSolPerDay: number | null;
  /** SOL per hour over the recent trailing window. */
  solPerHour: number;
  /** SOL per hour averaged over the whole life of the rental. */
  solPerHourAvg: number;
  /** Hours the rental has been running. */
  hoursElapsed: number;
  qubicEarned: number;
  qubicPerSol: number;
  rewardIsExact: boolean;
  rewardEpoch?: number;
  /** Whether the ratio came from the pool's live valuation or the payout table. */
  rewardSource?: RewardSource;
  qubicPriceUsd: number;
  /** Whether the numbers are based on a real measurement or only on price. */
  confidence: 'measured' | 'price-only' | 'insufficient';
}

/**
 * Hours a rental has actually been running.
 *
 * Cost accrues while Clore is charging for the machine, so a rental that has
 * been cancelled stops accruing at the moment it was cancelled. Measuring to
 * "now" instead would keep billing the operator for a machine they no longer
 * have - for a $0.81/day rental left behind overnight that is a visible
 * error, not a rounding difference.
 */
export function rentalHours(session: RentalSession, now = Date.now()): number {
  const start = session.termStart ?? session.createdAt;
  if (!start) return 0;

  const ended = session.status === 'cancelled' || session.status === 'expired';
  // A provider-expired rental may not have a local `cancelledAt`, but Clore
  // still gives us the actual billing end. Falling back straight to `now`
  // would keep charging an expired order forever and make lifetime analytics
  // disagree with the epoch cost allocation.
  const end = ended
    ? Math.min(now, session.cancelledAt ?? session.rentalEnd ?? session.termEnd ?? now)
    : now;

  return Math.max(0, (end - start) / 3_600_000);
}

/**
 * The daily rate implied by the pool's own epoch figures.
 *
 * The pool publishes `estimated_gains` for a wallet: what that wallet has
 * earned in the running epoch, valued at the epoch's current rate. It is the
 * pool's own number and it is the authority.
 *
 * It is not a daily figure. A Qubic epoch runs for seven days, so the pool
 * also publishes how far through it is, and the rate has to be scaled by
 * however much of the epoch is left before it means anything per day.
 *
 * The epoch's reward is a fixed pool of SOL, so this is an average across
 * the epoch. The instantaneous rate can sit several times higher or lower as
 * the difficulty moves, which is why both are worth showing.
 *
 * `fleetShare` is the running fleet's part of the wallet's epoch shares. The
 * wallet's figure covers rigs that have since been cancelled, and their
 * earnings are already banked - they cannot earn again.
 */
export function epochDailyRate(input: {
  /** What the pool says the whole wallet has earned in this epoch. */
  poolEstimatedGainsUsd: number;
  /** How far through the epoch the pool is, from 0 to 1. */
  epochProgress?: number;
  /** The running fleet's share of the wallet's epoch shares. */
  fleetShare?: number;
  /** Length of an epoch in hours. */
  epochHours?: number;
}): number {
  const hours = input.epochHours ?? 168;
  if (!input.epochProgress || input.epochProgress <= 0) return 0;
  const elapsedHours = input.epochProgress * hours;
  if (elapsedHours <= 0) return 0;
  const walletPerDay = (input.poolEstimatedGainsUsd / elapsedHours) * 24;
  const share = input.fleetShare ?? 1;
  return walletPerDay * Math.min(1, Math.max(0, share));
}

/**
 * What the wallet has earned, across the epochs the console has seen.
 *
 * The pool's figure for a wallet is per epoch: it covers the epoch so far,
 * and the pool rebuilds its tables at every rollover. So the console keeps
 * the last figure it saw for each epoch and adds the finished ones to the
 * running one - otherwise the earnings already banked would vanish at the
 * rollover and the balance would drop by everything that was earned.
 *
 * A pool-side outage must not knock the earnings back to zero either: the
 * pool zeroes its VERIFIED tables when its own feed breaks, so the running
 * epoch falls back to the last figure the pool published for it.
 *
 * The figure covers every machine that mined for solutions in the epoch,
 * including the ones that have since been cancelled. That is the point: the
 * money a cancelled rig earned is banked at the pool, and the operator's
 * balance must not shrink when the rig is cancelled.
 */
export interface WalletEarnings {
  /** Earnings banked in epochs that have finished. */
  bankedGainsUsd: number;
  /** The QUBIC behind them. */
  bankedQubic: number;
  /** The running epoch's earnings. */
  currentGainsUsd: number;
  /** The QUBIC behind them. */
  currentQubic: number;
  /** Everything, which is what the dashboard shows. */
  totalGainsUsd: number;
  /** The QUBIC behind the total. */
  totalQubic: number;
}

export function walletEarnings(input: {
  /** What the console recorded for each epoch, keyed by epoch. */
  entries?: Record<string, PoolWalletGainsEntry>;
  /** The epoch the network is in now. */
  currentEpoch?: number;
  /** What the pool is publishing for the running epoch right now. */
  liveGainsUsd?: number;
  /** The QUBIC behind the live figure. */
  liveQubic?: number;
}): WalletEarnings {
  const entries = input.entries ?? {};

  // The running epoch. When the pool has not said which epoch it is in, the
  // highest epoch the console has recorded is the running one - it is the
  // one the last figure was read for.
  let currentEpoch = input.currentEpoch;
  if (currentEpoch === undefined) {
    for (const entry of Object.values(entries)) {
      if (currentEpoch === undefined || entry.epoch > currentEpoch) currentEpoch = entry.epoch;
    }
  }

  let bankedGainsUsd = 0;
  let bankedQubic = 0;
  for (const entry of Object.values(entries)) {
    // Only epochs that have finished are banked. The running epoch is added
    // from the live figure below, so counting it here would double it.
    if (currentEpoch !== undefined && entry.epoch >= currentEpoch) continue;
    if (Number.isFinite(entry.gainsUsd)) bankedGainsUsd += entry.gainsUsd;
    if (Number.isFinite(entry.qubic)) bankedQubic += entry.qubic ?? 0;
  }

  const remembered = currentEpoch !== undefined ? entries[String(currentEpoch)] : undefined;

  // The pool's live figure wins, but a pool-side outage zeroes its tables,
  // so the last figure it published for this epoch stands in for it.
  const currentGainsUsd = input.liveGainsUsd || remembered?.gainsUsd || 0;
  const currentQubic = input.liveQubic || remembered?.qubic || 0;

  return {
    bankedGainsUsd,
    bankedQubic,
    currentGainsUsd,
    currentQubic,
    totalGainsUsd: bankedGainsUsd + currentGainsUsd,
    totalQubic: bankedQubic + currentQubic,
  };
}

/**
 * Summarise what the pool has actually paid out to our wallet.
 *
 * The pool settles an epoch when it ends and publishes one payout row per
 * wallet for it. It publishes the SOL count first and values the epoch later,
 * so the QUBIC can sit at zero for a while - that means "not valued yet", not
 * "nothing earned", and the two are reported separately here.
 */
export function summariseWalletPayouts(input: {
  rows?: WalletPayoutEntry[];
  qubicPriceUsd?: number;
  updatedAt?: number;
}): WalletPayoutSummary {
  const rows = [...(input.rows ?? [])].sort(
    (a, b) => a.epoch - b.epoch || a.type.localeCompare(b.type),
  );

  let qubic = 0;
  let sols = 0;
  let updatedAt = input.updatedAt ?? 0;
  const epochs = new Set<number>();
  const pendingEpochs = new Set<number>();
  for (const row of rows) {
    epochs.add(row.epoch);
    sols += row.sols;
    updatedAt = Math.max(updatedAt, row.updatedAt ?? 0);
    if (row.amount > 0) {
      qubic += row.amount;
    } else {
      pendingEpochs.add(row.epoch);
    }
  }

  return {
    qubic,
    usd: qubic * (input.qubicPriceUsd ?? 0),
    sols,
    epochs: epochs.size,
    pendingEpochs: [...pendingEpochs].sort((a, b) => a - b),
    rows,
    updatedAt: updatedAt || undefined,
  };
}

/**
 * Compute the cost/revenue picture for one rental.
 *
 * Cost accrues with wall-clock time at the quoted daily rate, which is how
 * Clore bills on-demand orders.
 */
export function computeProfitability(input: ProfitabilityInput): Profitability {
  const { session, rates, qubicPerSol, qubicPriceUsd, solEarned } = input;

  const costPerDayUsd = toUsd(session.pricePerDay, session.currency, rates);
  const creationFeeUsd = toUsd(session.creationFee ?? 0, session.currency, rates);

  const hoursElapsed = input.hoursElapsed ?? rentalHours(session);

  // Clore reports `spend` for the order; when it is present it is the
  // authoritative figure, otherwise accrue from the daily price.
  const spendUsd =
    typeof session.spentUsd === 'number' && Number.isFinite(session.spentUsd)
      ? session.spentUsd
      : toUsd(session.spend ?? 0, session.currency, rates);

  const costUsdToDate = Math.max(spendUsd, costPerDayUsd * (hoursElapsed / 24)) + creationFeeUsd;

  // The pool's own wallet estimate wins when it is available: it values
  // counted solutions, which is not the same as the raw share count.
  const qubicEarned =
    input.qubicEarnedOverride !== undefined
      ? input.qubicEarnedOverride
      : solEarned * qubicPerSol;
  const revenueUsdToDate = qubicEarned * qubicPriceUsd;

  const solPerHour = input.solPerHour ?? 0;
  // The lifetime average comes from the pool's published history when the
  // caller has it: the raw share counter only covers the current epoch, so
  // dividing it by the rental's age would understate the rate.
  const solPerHourAvg =
    input.solPerHourAvg ?? (hoursElapsed > 0 ? solEarned / hoursElapsed : 0);
  const revenueUsdPerDay = solPerHour * 24 * (input.qubicPerShare ?? qubicPerSol) * qubicPriceUsd;
  const profitUsdPerDay = revenueUsdPerDay - costPerDayUsd;
  const costUsdPerDay = costPerDayUsd;

  const breakEvenSolPerDay =
    costPerDayUsd > 0 && (input.qubicPerShare ?? qubicPerSol) > 0 && qubicPriceUsd > 0
      ? costPerDayUsd / ((input.qubicPerShare ?? qubicPerSol) * qubicPriceUsd)
      : null;

  const profitUsdToDate = revenueUsdToDate - costUsdToDate;
  const marginPct =
    revenueUsdToDate > 0 ? (profitUsdToDate / revenueUsdToDate) * 100 : null;

  let confidence: Profitability['confidence'] = 'insufficient';
  if (qubicPerSol > 0 && qubicPriceUsd > 0) {
    confidence = solPerHour > 0 || solEarned > 0 ? 'measured' : 'price-only';
  }

  return {
    costUsdToDate,
    revenueUsdToDate,
    profitUsdToDate,
    marginPct,
    costUsdPerDay,
    revenueUsdPerDay,
    profitUsdPerDay,
    breakEvenSolPerDay,
    solPerHour,
    solPerHourAvg,
    hoursElapsed,
    qubicEarned,
    qubicPerSol,
    rewardIsExact: input.rewardIsExact,
    rewardEpoch: input.rewardEpoch,
    rewardSource: input.rewardSource,
    qubicPriceUsd,
    confidence,
  };
}

/**
 * A rig's share counter, rebuilt so that it only ever goes up.
 *
 * The pool's `sol` field is a *per-epoch* counter: when an epoch rolls over the
 * pool restarts it, and a rig that had 151 shares suddenly reads 4. Taking a
 * plain difference across that boundary produces a number that is either
 * negative or, worse, accidentally zero - a rig that earned 123 shares since
 * the reset reads as 0 shares/hour, and the console then reports the fleet as
 * losing money.
 *
 * So the counter is rebuilt into a cumulative total: every increase counts,
 * and a drop is read as the pool restarting, with the post-reset reading
 * being the number of shares counted since the restart.
 */
export interface ShareSeries {
  /** Cumulative shares, rebuilt across epoch resets. */
  cumulative: number;
  /**
   * Shares counted during the observed window.
   *
   * This is `cumulative` without the offset the counter already carried when
   * the rig was first seen, so it measures the window rather than the rig's
   * whole life.
   */
  span: number;
  /** Timestamp of the first sample in the series. */
  firstT: number;
  /** Timestamp of the last sample in the series. */
  lastT: number;
  /** How many times the pool restarted its counter inside the series. */
  resets: number;
}

/** One point of a rig's published history. */
export interface SharePoint {
  t: number;
  sol?: number;
}

/**
 * Is a falling share counter the pool restarting at an epoch boundary, or just
 * the pool correcting its own number?
 *
 * The two look the same in the data, but they must be handled differently: a
 * restart means the shares before it still count, while a correction means
 * they never did.
 *
 * A restart is recognised by the counter collapsing - after a rollover it is
 * back near zero, because it is counting the new epoch from scratch. A
 * correction moves the number by a little. So the counter has to lose more
 * than half of its value before the drop is treated as a restart.
 *
 * Getting this wrong in the "restart" direction would double-count a whole
 * epoch; getting it wrong in the "correction" direction only undercounts the
 * shares between the two readings. The rule is deliberately biased towards the
 * second.
 */
function isCounterRestart(previous: number, current: number): boolean {
  return current < previous && current * 2 < previous;
}

/**
 * Rebuild a rig's share history into a cumulative total that survives the
 * pool's per-epoch counter resets.
 */
export function reconstructShareSeries(points: SharePoint[]): ShareSeries | undefined {
  const series = buildCumulative(points);
  if (!series) return undefined;

  return {
    cumulative: series[series.length - 1].cumulative,
    span: series[series.length - 1].cumulative - series[0].cumulative,
    firstT: series[0].t,
    lastT: series[series.length - 1].t,
    resets: series.filter((point) => point.restarted).length,
  };
}

/**
 * Turn a raw SOL delta into an hourly rate.
 *
 * The pool publishes one sample per minute and credits SOL in chunks rather
 * than smoothly, so a window of at least ten minutes gives a stable number
 * without overreacting to a single sample.
 *
 * The window is trailing: the rate is measured from the sample closest to the
 * cutoff (at or before it) up to the newest sample. The sample that opens the
 * window has to be the LAST one at or before the cutoff - taking the first
 * such sample instead silently turns every window into a lifetime average,
 * which hides the fact that a rig has slowed down.
 *
 * The counter is rebuilt first, so a window that straddles an epoch rollover
 * still measures the shares that were actually mined.
 */
export function solRatePerHour(
  points: Array<{ t: number; sol?: number }>,
  windowMinutes = 30,
): number | undefined {
  const series = buildCumulative(points);
  if (!series || series.length < 2) return undefined;

  const newest = series[series.length - 1];
  const cutoff = newest.t - windowMinutes * 60;

  // Walk forward and keep the last sample that is at or before the cutoff.
  let older = series[0];
  for (const point of series) {
    if (point.t > cutoff) break;
    older = point;
  }

  const deltaSol = newest.cumulative - older.cumulative;
  const deltaHours = (newest.t - older.t) / 3600;
  if (deltaHours <= 0) return undefined;
  return Math.max(0, deltaSol / deltaHours);
}

/**
 * The average rate over everything the pool has published for a rig.
 *
 * `hoursElapsed` is the age of the rental; when the pool's history does not
 * reach back that far the observed span is used instead, so the average never
 * claims more hours than there is evidence for.
 */
export function solRatePerHourAverage(
  points: Array<{ t: number; sol?: number }>,
  hoursElapsed?: number,
): number | undefined {
  const series = reconstructShareSeries(points);
  if (!series) return undefined;

  const observedHours = (series.lastT - series.firstT) / 3600;
  const hours =
    hoursElapsed !== undefined && Number.isFinite(hoursElapsed) && hoursElapsed > 0
      ? hoursElapsed
      : observedHours;
  if (hours <= 0) return undefined;

  return Math.max(0, series.span / hours);
}

/** Cumulative share counts, aligned to the timestamps they were read at. */
function buildCumulative(
  points: SharePoint[],
): Array<{ t: number; cumulative: number; restarted: boolean }> | undefined {
  const usable = points
    .filter((p) => typeof p.sol === 'number' && Number.isFinite(p.sol) && (p.sol ?? 0) >= 0)
    .slice()
    .sort((a, b) => a.t - b.t);
  if (usable.length < 2) return undefined;

  const series: Array<{ t: number; cumulative: number; restarted: boolean }> = [];
  let cumulative = usable[0].sol ?? 0;
  // The raw counter value the cumulative currently reflects. Later increases
  // are measured against this, not against the raw counter, so a correction
  // that was ignored does not inflate the next step.
  let baseline = usable[0].sol ?? 0;
  series.push({ t: usable[0].t, cumulative, restarted: false });

  for (let i = 1; i < usable.length; i++) {
    const current = usable[i].sol ?? 0;
    const previous = usable[i - 1].sol ?? 0;
    const restarted = isCounterRestart(previous, current);
    if (restarted) {
      // The pool restarted its per-epoch counter. The reading after the reset
      // is the number of shares counted since the restart, so it is added on
      // top of everything counted before it.
      cumulative += current;
      baseline = current;
    } else if (current >= baseline) {
      cumulative += current - baseline;
      baseline = current;
    }
    // A small downward correction is ignored: the shares it removed were
    // never real, and the cumulative must not go backwards.
    series.push({ t: usable[i].t, cumulative, restarted });
  }

  return series;
}
