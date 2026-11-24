import {
  JETSKI_PAYOUTS,
  JETSKI_POOL_KEYS,
  JETSKI_POOLS_LATEST,
  JETSKI_RIGS,
} from '../config';
import type {
  JetskiMiner,
  JetskiNetworkStats,
  JetskiPayout,
  JetskiPool,
  JetskiRigFile,
  JetskiRigPoints,
  JetskiVerifiedPool,
  JetskiVerifiedUser,
  WalletEstimate,
  WalletPoolEstimate,
} from '../types';

/**
 * Client for the Jetski pool's public JSON endpoints.
 *
 * No authentication is involved - the pool publishes everything the dashboard
 * renders. Verified endpoints:
 *
 *   GET /pools_latest.json      -> { SOLOPOOL, PPLNSPOOL, NETWORKSTATS, ... }
 *   GET /payouts.json            -> { payouts: [{ epoch, type, sols, amount, wallet }] }
 *   GET /rigs/<wallet>.json      -> { rigs: { "<alias>|<MODE>": { points: [...] } } }
 *
 * `pools_latest.json` is ~1.7 MB uncompressed but ~180 KB gzipped, and the
 * server honours gzip, so `fetch` handles it cheaply.
 */

const REQUEST_TIMEOUT_MS = 45_000;

export class JetskiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JetskiError';
  }
}

/**
 * Fetch and parse a JSON document, retrying once.
 *
 * `pools_latest.json` is 1.8 MB and the pool rewrites it periodically, so a
 * fetch that lands mid-write comes back truncated and fails to parse. A
 * dropped connection happens the same way. Both are transient, and one retry
 * is enough to make the console's view of the pool reliable.
 */
async function fetchJson<T>(url: string, attempt = 0): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'qubic-rental-console/1.0',
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return fetchJson<T>(url, attempt + 1);
    }
    throw new JetskiError(
      `Could not reach the Jetski pool (${(error as Error)?.message ?? 'network error'}).`,
    );
  }
  if (!response.ok) {
    throw new JetskiError(`Jetski pool returned HTTP ${response.status} for ${url}.`);
  }
  try {
    return (await response.json()) as T;
  } catch {
    if (attempt === 0) {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      return fetchJson<T>(url, attempt + 1);
    }
    throw new JetskiError(`Jetski pool returned malformed JSON for ${url}.`);
  }
}

export interface PoolSnapshot {
  pools: Record<string, JetskiPool>;
  networkStats: JetskiNetworkStats;
  /** Epoch the network is currently in. */
  epoch?: number;
  /**
   * How far through the epoch the pool is, from 0 to 1.
   *
   * The pool's `estimated_gains` for a wallet covers the epoch so far, so
   * this is what turns that figure into a rate.
   */
  epochProgress?: number;
  /** USD price of one QUBIC. */
  qubicPriceUsd?: number;
  /**
   * The pool's own per-wallet accounting for the running epoch.
   *
   * `VERIFIEDSOLO` and `VERIFIEDPPLNS` are the only place the pool publishes
   * what a counted solution is worth right now. Without them the console
   * would have to carry a ratio over from the last epoch that actually paid
   * out, and that ratio moves by an order of magnitude between epochs.
   */
  verified: { SOLO?: JetskiVerifiedPool; PPLNS?: JetskiVerifiedPool };
  fetchedAt: number;
}

export interface RigActivity {
  /** Pool alias of the worker. */
  alias: string;
  /** 'PPLNS' or 'SOLO' as used in the rig key. */
  mode: string;
  points: JetskiRigPoints[];
  /** Most recent point, if any. */
  latest?: JetskiRigPoints;
  /** Cumulative SOL at the latest point. */
  sol?: number;
  /** Newest hash rate across the three trainer families. */
  hashRate?: number;
  hashRateKind?: 'avx2' | 'cuda' | 'avx512';
  /** The highest hash rate the rig has published over its whole history. */
  peakHashRate?: number;
  peakHashRateKind?: 'avx2' | 'cuda' | 'avx512';
  /** True when the newest point is recent enough to count as alive. */
  alive: boolean;
}

export class JetskiClient {
  /**
   * Fetch the pool snapshot: both pools plus network statistics.
   * `NETWORKSTATS.data.qubic_price_usd` is the price of one QUBIC in USD and
   * drives every USD figure in the console.
   */
  async getPoolSnapshot(): Promise<PoolSnapshot> {
    const body = await fetchJson<Record<string, unknown>>(JETSKI_POOLS_LATEST);
    const pools: Record<string, JetskiPool> = {};
    for (const key of [JETSKI_POOL_KEYS.solo, JETSKI_POOL_KEYS.pplns]) {
      const value = body[key];
      if (value && typeof value === 'object') {
        pools[key] = value as JetskiPool;
      }
    }
    const networkStats = (body.NETWORKSTATS ?? {}) as JetskiNetworkStats;
    const data = networkStats.data ?? {};
    // How far through the epoch the pool is, as a fraction from 0 to 1.
    //
    // The pool publishes this as a string like "17.3%" in the PPLNS pool
    // summary. It matters because the pool's own `estimated_gains` for a
    // wallet covers the epoch *so far*: without the progress figure that
    // number cannot be turned into a rate, and reading it as a daily figure
    // understates it by however much of the epoch is left.
    const rawProgress = (pools[JETSKI_POOL_KEYS.pplns] as { summary?: Record<string, unknown> })
      ?.summary?.epoch_progress;
    const parsedProgress = Number(String(rawProgress ?? '').replace('%', ''));
    return {
      pools,
      networkStats,
      epoch: typeof data.epoch === 'number' ? data.epoch : undefined,
      epochProgress:
        Number.isFinite(parsedProgress) && parsedProgress > 0 ? parsedProgress / 100 : undefined,
      qubicPriceUsd:
        typeof data.qubic_price_usd === 'number' ? data.qubic_price_usd : undefined,
      verified: {
        SOLO: JetskiClient.readVerifiedPool(body.VERIFIEDSOLO),
        PPLNS: JetskiClient.readVerifiedPool(body.VERIFIEDPPLNS),
      },
      fetchedAt: Date.now(),
    };
  }

  /** Parse one of the two VERIFIED* blocks. */
  private static readVerifiedPool(value: unknown): JetskiVerifiedPool | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const block = value as {
      summary?: Record<string, unknown>;
      sub_users?: Array<Record<string, unknown>>;
    };
    const summary = block.summary ?? {};
    // The pool publishes snake_case keys; the console uses camelCase.
    const subUsers: JetskiVerifiedUser[] = Array.isArray(block.sub_users)
      ? block.sub_users.map((raw) => ({
          subUser: typeof raw.sub_user === 'string' ? raw.sub_user : '',
          epoch: typeof raw.epoch === 'number' ? raw.epoch : undefined,
          shares: typeof raw.shares === 'number' ? raw.shares : undefined,
          countedSolutions:
            typeof raw.counted_solutions === 'number' ? raw.counted_solutions : undefined,
          estimatedQus:
            typeof raw.estimated_qus === 'number' ? raw.estimated_qus : undefined,
          estimatedGains:
            typeof raw.estimated_gains === 'number' ? raw.estimated_gains : undefined,
          timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : undefined,
        }))
      : [];
    return {
      epoch: typeof summary.epoch === 'number' ? summary.epoch : undefined,
      totalShares: typeof summary.total_shares === 'number' ? summary.total_shares : undefined,
      totalSolutions:
        typeof summary.total_solutions === 'number' ? summary.total_solutions : undefined,
      totalEstimatedQus:
        typeof summary.total_estimated_qus === 'number' ? summary.total_estimated_qus : undefined,
      totalEstimatedGains:
        typeof summary.total_estimated_gains === 'number'
          ? summary.total_estimated_gains
          : undefined,
      subUsers,
    };
  }

  /**
   * The pool's live value of one counted solution in the running epoch.
   *
   * Every verified wallet is valued at the same rate, so the pool-wide number
   * can be read from any wallet - but not reliably from the *first* one. The
   * pool rebuilds its VERIFIED tables at every epoch rollover, and a wallet
   * that has just been credited with a handful of solutions can briefly carry
   * a stale `estimated_qus` from the previous epoch. That single wallet then
   * reports a rate thousands of times too high, and the console values every
   * share at that rate: one five-second window showed $3,210 of revenue on a
   * rental that earns about two dollars a day.
   *
   * The median across wallets is immune to that. With 199 wallets all valued
   * at the same rate it is exactly that rate, and a handful of outliers cannot
   * move it.
   */
  static liveRewardRate(verified: JetskiVerifiedPool | undefined): number | undefined {
    if (!verified) return undefined;
    const ratios: number[] = [];
    for (const user of verified.subUsers) {
      const counted = user.countedSolutions;
      const qus = user.estimatedQus;
      if (!counted || counted <= 0) continue;
      if (typeof qus !== 'number' || !Number.isFinite(qus) || qus <= 0) continue;
      ratios.push(qus / counted);
    }
    if (ratios.length === 0) return undefined;
    ratios.sort((a, b) => a - b);
    const middle = Math.floor(ratios.length / 2);
    const rate =
      ratios.length % 2 === 1
        ? ratios[middle]
        : (ratios[middle - 1] + ratios[middle]) / 2;
    return Number.isFinite(rate) && rate > 0 ? rate : undefined;
  }

  /** One verified wallet's entry, if the pool knows the wallet. */
  static readVerifiedUser(
    verified: JetskiVerifiedPool | undefined,
    wallet: string | undefined,
  ): JetskiVerifiedUser | undefined {
    if (!verified || !wallet) return undefined;
    return verified.subUsers.find((user) => user.subUser === wallet);
  }

  /**
   * What the pool says one pool of a wallet has earned in the running epoch.
   */
  static readPoolEstimate(
    pool: JetskiVerifiedPool | undefined,
    wallet: string | undefined,
  ): WalletPoolEstimate | undefined {
    const user = JetskiClient.readVerifiedUser(pool, wallet);
    if (!user) return undefined;
    const countedSolutions = user.countedSolutions ?? 0;
    if (countedSolutions <= 0) return undefined;
    const estimatedQus = user.estimatedQus ?? 0;
    return {
      estimatedQus,
      estimatedGains: user.estimatedGains ?? 0,
      countedSolutions,
      shares: user.shares ?? 0,
      qubicPerSolution: estimatedQus / countedSolutions,
    };
  }

  /**
   * What the pool says a whole wallet has earned in the running epoch.
   *
   * This is the pool's own figure, summed across the SOLO and PPLNS pools
   * exactly the way the pool's dashboard sums it. It is the number to show,
   * because the pool values counted solutions rather than raw shares, and a
   * PPLNS share can carry more than one solution's worth of weight.
   *
   * The split by pool is kept because the pool reports the same raw share
   * count under both, so a worker is given its share of its own pool's
   * estimate rather than of the combined one.
   */
  static readWalletEstimate(
    verified: { SOLO?: JetskiVerifiedPool; PPLNS?: JetskiVerifiedPool },
    wallet: string | undefined,
  ): WalletEstimate | undefined {
    if (!wallet) return undefined;

    const solo = JetskiClient.readPoolEstimate(verified.SOLO, wallet);
    const pplns = JetskiClient.readPoolEstimate(verified.PPLNS, wallet);
    if (!solo && !pplns) return undefined;

    return {
      SOLO: solo,
      PPLNS: pplns,
      estimatedQus: (solo?.estimatedQus ?? 0) + (pplns?.estimatedQus ?? 0),
      estimatedGains: (solo?.estimatedGains ?? 0) + (pplns?.estimatedGains ?? 0),
    };
  }

  /**
   * The wallet's raw share count in each pool.
   *
   * The VERIFIED tables publish one `shares` figure for the wallet and repeat
   * it under both SOLO and PPLNS - it is the wallet's *combined* count - while
   * the estimate beside it is per pool. An estimate for one pool therefore has
   * to be split by that pool's own share count. Dividing a pool's estimate by
   * the combined count makes every rig in the smaller pool look like it earned
   * a fraction of what it did: measured on 2026-11-07, a wallet with 2,612
   * shares in SOLO and 43,321 in PPLNS had its SOLO estimate split by 45,810,
   * which understated the SOLO rigs seventeen-fold.
   *
   * The pool does not publish the per-pool totals, but it lists every miner in
   * every pool, so they can be summed from the miner list - which comes from
   * the same fetch as the estimates, so the two agree.
   */
  static readWalletPoolShares(
    snapshot: PoolSnapshot | undefined,
    wallet: string | undefined,
  ): { SOLO: number; PPLNS: number } {
    const totals = { SOLO: 0, PPLNS: 0 };
    if (!snapshot || !wallet) return totals;
    for (const [poolKey, pool] of Object.entries(snapshot.pools)) {
      let sum = 0;
      for (const miner of pool.miners ?? []) {
        if (miner.wallet === wallet) sum += miner.sol ?? 0;
      }
      if (poolKey === JETSKI_POOL_KEYS.solo) totals.SOLO = sum;
      if (poolKey === JETSKI_POOL_KEYS.pplns) totals.PPLNS = sum;
    }
    return totals;
  }

  /** Find a miner row by pool alias across both pools. */
  static findMiner(
    snapshot: PoolSnapshot,
    alias: string,
    poolType?: 'SOLO' | 'PPLNS',
  ): { miner: JetskiMiner; poolKey: string } | undefined {
    const wanted = poolType
      ? [poolType === 'PPLNS' ? JETSKI_POOL_KEYS.pplns : JETSKI_POOL_KEYS.solo]
      : [JETSKI_POOL_KEYS.pplns, JETSKI_POOL_KEYS.solo];

    for (const poolKey of wanted) {
      const pool = snapshot.pools[poolKey];
      if (!pool) continue;
      const miner = pool.miners?.find((m) => m.alias === alias);
      if (miner) return { miner, poolKey };
    }
    return undefined;
  }

  /** Per-wallet rig history. Keyed by "<alias>|<MODE>". */
  async getRigFile(wallet: string): Promise<JetskiRigFile> {
    return fetchJson<JetskiRigFile>(JETSKI_RIGS(wallet));
  }

  /**
   * Extract live activity for one worker alias.
   *
   * A rig counts as alive only when the newest sample is inside
   * `staleAfterMs`; the pool publishes on a 60 second cadence.
   */
  static readRigActivity(
    file: JetskiRigFile | undefined,
    alias: string,
    mode: 'pplns' | 'solo' | 'qli',
    staleAfterMs = 5 * 60_000,
  ): RigActivity | undefined {
    if (!file?.rigs) return undefined;
    const key = `${alias}|${mode === 'pplns' ? 'PPLNS' : mode === 'solo' ? 'SOLO' : 'QLI'}`;
    const entry = file.rigs[key] ?? file.rigs[alias];
    const points = entry?.points ?? [];
    const latest = points.length ? points[points.length - 1] : undefined;

    /**
     * A rig can run several trainers at once - an AVX-512 or AVX2 CPU trainer
     * plus a CUDA trainer for the GPU. The pool publishes each one separately,
     * so the work the machine is really doing is the sum.
     *
     * Picking only one of them badly understates the rate: a Zen 3 with a
     * modest GPU was reported as its 299 H/s CUDA rate while the CPU trainer
     * was doing 5,770 H/s alongside it.
     */
    const total = (point: JetskiRigPoints | undefined) => {
      if (!point) return undefined;
      const parts: Array<{ value: number; kind: RigActivity['hashRateKind'] }> = [];
      if (typeof point.avx512 === 'number' && point.avx512 > 0) {
        parts.push({ value: point.avx512, kind: 'avx512' });
      }
      if (typeof point.avx2 === 'number' && point.avx2 > 0) {
        parts.push({ value: point.avx2, kind: 'avx2' });
      }
      if (typeof point.cuda === 'number' && point.cuda > 0) {
        parts.push({ value: point.cuda, kind: 'cuda' });
      }
      if (parts.length === 0) return undefined;
      // The label is the trainer doing most of the work; the number is all
      // of them together.
      const dominant = parts.reduce((best, part) => (part.value > best.value ? part : best));
      return {
        value: parts.reduce((sum, part) => sum + part.value, 0),
        kind: dominant.kind,
      };
    };

    const current = total(latest);

    // The peak over the rig's whole published history.
    //
    // A shared host that gets oversubscribed keeps the miner running but
    // delivers a fraction of its original rate, and nothing in the live
    // reading says so. Comparing against the peak does, and the pool keeps
    // up to a day of history, so the peak is known even for a rig the
    // console only started watching after the degradation.
    let peakHashRate: number | undefined;
    let peakHashRateKind: RigActivity['hashRateKind'];
    for (const point of points) {
      const value = total(point);
      if (!value) continue;
      if (peakHashRate === undefined || value.value > peakHashRate) {
        peakHashRate = value.value;
        peakHashRateKind = value.kind;
      }
    }

    const alive = Boolean(
      latest && Date.now() - latest.t * 1000 <= staleAfterMs,
    );

    return {
      alias,
      mode: mode === 'pplns' ? 'PPLNS' : mode === 'solo' ? 'SOLO' : 'QLI',
      points,
      latest,
      sol: typeof latest?.sol === 'number' ? latest.sol : undefined,
      hashRate: current?.value,
      hashRateKind: current?.kind,
      peakHashRate,
      peakHashRateKind,
      alive,
    };
  }

  /**
   * The full payout table. This file is ~11 MB, so the caller is expected to
   * cache the derived reward table rather than fetch it on every poll.
   */
  async getPayouts(): Promise<{ payouts: JetskiPayout[]; timestamp?: string }> {
    const body = await fetchJson<{
      payouts?: JetskiPayout[];
      timestamp?: string;
      total_payouts?: number;
    }>(JETSKI_PAYOUTS);
    return { payouts: body.payouts ?? [], timestamp: body.timestamp };
  }
}
