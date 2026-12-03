import { describe, expect, it } from 'vitest';

import {
  allocateWalletQubic,
  computeProfitability,
  deriveRates,
  deriveRewardTable,
  lookupReward,
  reconstructShareSeries,
  rentalHours,
  resolveReward,
  rewardKey,
  solRatePerHour,
  solRatePerHourAverage,
  toUsd,
  walletPoolShares,
} from '@/lib/profitability';
import type { JetskiPayout, RentalSession, WalletPoolEstimate } from '@/lib/types';

const rates = deriveRates({
  on_demand: {
    'USD-Blockchain': 3.6,
    'CLORE-Blockchain': 2071.42,
    bitcoin: 0.00004691,
  },
});

function session(overrides: Partial<RentalSession> = {}): RentalSession {
  return {
    id: 42,
    serverId: 123,
    status: 'active',
    label: '1x NVIDIA A10',
    type: 'on-demand',
    currency: 'USD-Blockchain',
    pricePerDay: 3.6,
    pricePerDayUsd: 3.6,
    createdAt: Date.now(),
    ...overrides,
  };
}

describe('currency conversion', () => {
  it('derives CLORE and BTC rates from the marketplace price book', () => {
    expect(rates.unitsPerUsd['USD-Blockchain']).toBe(1);
    // 2071.42 CLORE for $3.60 -> ~575.4 CLORE per USD
    expect(rates.unitsPerUsd['CLORE-Blockchain']).toBeCloseTo(2071.42 / 3.6, 4);
    expect(rates.usdPerUnit['CLORE-Blockchain']).toBeCloseTo(3.6 / 2071.42, 8);
    expect(rates.unitsPerUsd.bitcoin).toBeCloseTo(0.00004691 / 3.6, 10);
  });

  it('converts amounts back to USD', () => {
    expect(toUsd(3.6, 'USD-Blockchain', rates)).toBeCloseTo(3.6, 6);
    expect(toUsd(2071.42, 'CLORE-Blockchain', rates)).toBeCloseTo(3.6, 4);
  });

  it('does not invent a rate for an unknown currency', () => {
    expect(toUsd(100, 'made-up', rates)).toBe(0);
  });
});

describe('reward table', () => {
  const payouts: JetskiPayout[] = [
    { epoch: 103, type: 'SOLO', sols: 81, amount: 47_963_502, wallet: 'A' },
    { epoch: 103, type: 'SOLO', sols: 16, amount: 9_474_272, wallet: 'B' },
    { epoch: 114, type: 'SOLO', sols: 10, amount: 31_752_920, wallet: 'C' },
    { epoch: 127, type: 'PPLNS', sols: 5, amount: 56_145, wallet: 'D' },
  ];

  it('derives a constant QUBIC-per-SOL ratio within an epoch', () => {
    const table = deriveRewardTable(payouts);
    expect(table[rewardKey(103, 'SOLO')].qubicPerSol).toBeCloseTo(592_142, 0);
    expect(table[rewardKey(114, 'SOLO')].qubicPerSol).toBeCloseTo(3_175_292, 0);
    // PPLNS uses a completely different ratio to SOLO.
    expect(table[rewardKey(127, 'PPLNS')].qubicPerSol).toBeCloseTo(11_229, 0);
  });

  it('matches an epoch exactly and falls back to the latest known epoch', () => {
    const table = deriveRewardTable(payouts);
    const exact = lookupReward(table, 114, 'SOLO');
    expect(exact.exact).toBe(true);
    expect(exact.qubicPerSol).toBeCloseTo(3_175_292, 0);

    const fallback = lookupReward(table, 500, 'SOLO');
    expect(fallback.exact).toBe(false);
    expect(fallback.epoch).toBe(114);
  });

  it('never mixes the SOLO and PPLNS ratios', () => {
    const table = deriveRewardTable(payouts);
    const pplns = lookupReward(table, 103, 'PPLNS');
    expect(pplns.qubicPerSol).toBeCloseTo(11_229, 0);
    expect(pplns.epoch).toBe(127);
  });

  /**
   * Regression: the console carried the ratio over from the last epoch that
   * had actually been paid out. That ratio moves by an order of magnitude
   * between epochs - 50,499, then 8,719, then 2,789, then 644, then 166 - so
   * a carry-over understated the QUBIC earned by a factor of six. The pool
   * publishes a live valuation for the running epoch; that is the number to
   * use.
   */
  it('prefers the pool live rate over the carried-over epoch ratio', () => {
    const table = deriveRewardTable([
      { epoch: 235, type: 'PPLNS', sols: 100, amount: 16_600, wallet: 'A' },
    ]);
    // Without a live rate the console falls back to epoch 235.
    const carried = resolveReward(table, 237, 'PPLNS');
    expect(carried.source).toBe('history');
    expect(carried.exact).toBe(false);
    expect(carried.qubicPerSol).toBeCloseTo(166, 0);

    // With the pool's live rate the current epoch's own value is used.
    const live = resolveReward(table, 237, 'PPLNS', 997.88);
    expect(live.source).toBe('pool');
    expect(live.exact).toBe(true);
    expect(live.epoch).toBe(237);
    expect(live.qubicPerSol).toBeCloseTo(997.88, 2);
  });

  it('ignores a live rate of zero or nonsense', () => {
    const table = deriveRewardTable([
      { epoch: 235, type: 'PPLNS', sols: 100, amount: 16_600, wallet: 'A' },
    ]);
    expect(resolveReward(table, 237, 'PPLNS', 0).source).toBe('history');
    expect(resolveReward(table, 237, 'PPLNS', Number.NaN).source).toBe('history');
    expect(resolveReward(table, 237, 'PPLNS', -5).source).toBe('history');
  });
});

describe('profitability', () => {
  it('accrues cost from the daily rate and compares it with revenue', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 592_142,
      rewardIsExact: true,
      qubicPriceUsd: 3.97562e-7,
      solEarned: 100,
      solPerHour: 10,
      hoursElapsed: 24,
    });

    expect(result.costUsdPerDay).toBeCloseTo(3.6, 6);
    // 100 SOL x 592,142 QUBIC x $3.97562e-7
    expect(result.revenueUsdToDate).toBeCloseTo(100 * 592_142 * 3.97562e-7, 8);
    expect(result.revenueUsdPerDay).toBeCloseTo(10 * 24 * 592_142 * 3.97562e-7, 6);
    expect(result.profitUsdPerDay).toBeCloseTo(result.revenueUsdPerDay - 3.6, 6);
    expect(result.confidence).toBe('measured');
  });

  it('reports a negative profit when the machine costs more than it earns', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 592_142,
      rewardIsExact: true,
      qubicPriceUsd: 3.97562e-7,
      solEarned: 1,
      solPerHour: 0.1,
      hoursElapsed: 24,
    });
    expect(result.profitUsdPerDay).toBeLessThan(0);
    expect(result.profitUsdToDate).toBeLessThan(0);
  });

  it('computes the break-even SOL rate from the daily price', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 592_142,
      rewardIsExact: true,
      qubicPriceUsd: 3.97562e-7,
      solEarned: 0,
      hoursElapsed: 1,
    });
    const perSolUsd = 592_142 * 3.97562e-7;
    expect(result.breakEvenSolPerDay).toBeCloseTo(3.6 / perSolUsd, 3);
  });

  it('marks figures as insufficient when the QUBIC price is unknown', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 0,
      rewardIsExact: false,
      qubicPriceUsd: 0,
      solEarned: 0,
    });
    expect(result.confidence).toBe('insufficient');
    expect(result.revenueUsdToDate).toBe(0);
  });

  it('separates the lifetime average rate from the recent rate', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 592_142,
      rewardIsExact: true,
      qubicPriceUsd: 3.97562e-7,
      solEarned: 120,
      // The rig used to mine much faster than it does now.
      solPerHour: 1,
      hoursElapsed: 40,
    });
    expect(result.solPerHour).toBe(1);
    expect(result.solPerHourAvg).toBeCloseTo(3, 6);
    expect(result.hoursElapsed).toBe(40);
  });

  it('does not divide by zero when the rental has no hours yet', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 592_142,
      rewardIsExact: true,
      qubicPriceUsd: 3.97562e-7,
      solEarned: 0,
      hoursElapsed: 0,
    });
    expect(result.solPerHourAvg).toBe(0);
  });

  /**
   * The pool's own wallet estimate is authoritative when it publishes one:
   * it values counted solutions, and a share can carry more than one
   * solution's worth of weight.
   */
  it('uses the pool wallet estimate instead of shares times rate', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 121_255,
      qubicEarnedOverride: 37_104_089,
      rewardIsExact: true,
      qubicPriceUsd: 4.2e-7,
      solEarned: 127,
      hoursElapsed: 10,
    });
    expect(result.qubicEarned).toBe(37_104_089);
    expect(result.revenueUsdToDate).toBeCloseTo(15.58, 2);
  });

  it('projects the daily revenue on the per-share rate', () => {
    const result = computeProfitability({
      session: session(),
      rates,
      qubicPerSol: 121_255,
      // A share carries 2.4 counted solutions, so it is worth more than the
      // per-solution rate.
      qubicPerShare: 292_158,
      rewardIsExact: true,
      qubicPriceUsd: 4.2e-7,
      solEarned: 127,
      solPerHour: 10,
      hoursElapsed: 10,
    });
    expect(result.revenueUsdPerDay).toBeCloseTo(10 * 24 * 292_158 * 4.2e-7, 4);
  });

  it('splits a pool estimate across workers by their shares', () => {
    const estimate = {
      estimatedQus: 33_865_758,
      estimatedGains: 14.56,
      countedSolutions: 315,
      shares: 127,
      qubicPerSolution: 107_510,
    };
    expect(allocateWalletQubic(estimate, 127, 127)).toBeCloseTo(33_865_758, 0);
    expect(allocateWalletQubic(estimate, 0, 127)).toBe(0);
    expect(allocateWalletQubic(estimate, 127, 0)).toBeUndefined();
    expect(allocateWalletQubic(undefined, 127, 127)).toBeUndefined();
  });
});

describe('sol rate', () => {
  it('measures SOL per hour from the pool history', () => {
    // The pool publishes epoch-second timestamps, one sample per minute.
    const base = 1_793_576_400;
    const points = [
      { t: base, sol: 100 },
      { t: base + 60, sol: 110 },
      { t: base + 120, sol: 122 },
    ];
    // 22 SOL over 2 minutes -> 660 SOL/h
    expect(solRatePerHour(points, 30)).toBeCloseTo(660, 0);
  });

  it('returns undefined when there is not enough history', () => {
    expect(solRatePerHour([{ t: 1, sol: 1 }])).toBeUndefined();
    expect(solRatePerHour([])).toBeUndefined();
  });

  it('never reports a negative rate', () => {
    const points = [
      { t: 1_000, sol: 200 },
      { t: 2_000, sol: 190 },
    ];
    expect(solRatePerHour(points)).toBe(0);
  });

  /**
   * Regression: the window was documented but never applied. The opening
   * sample was taken as the first one at or before the cutoff, which for an
   * ascending history is always the very first sample. Every rate was
   * therefore a lifetime average, and a rig whose hash rate collapsed kept
   * reporting the rate it had achieved hours before the collapse.
   */
  it('measures the trailing window, not the whole history', () => {
    const base = 1_793_576_400;
    const points: Array<{ t: number; sol: number }> = [];
    // Ten hours of history. The rig mines fast for the first hour, then
    // stalls completely.
    for (let minute = 0; minute <= 600; minute += 1) {
      points.push({ t: base + minute * 60, sol: minute <= 60 ? minute * 10 : 600 });
    }
    // Lifetime average: 600 SOL over 10 hours = 60 SOL/h.
    // Last hour: 0 SOL over 1 hour = 0 SOL/h.
    expect(solRatePerHour(points, 60)).toBe(0);
    expect(solRatePerHour(points, 600)).toBeCloseTo(60, 0);
  });

  it('uses the whole history when it is shorter than the window', () => {
    const base = 1_793_576_400;
    const points = [
      { t: base, sol: 0 },
      { t: base + 600, sol: 10 },
      { t: base + 1_200, sol: 20 },
    ];
    // 20 SOL over 20 minutes = 60 SOL/h.
    expect(solRatePerHour(points, 360)).toBeCloseTo(60, 0);
  });

  /**
   * Regression: the pool's share counter is per-epoch and restarts when the
   * epoch rolls over. A rig that had 151 shares suddenly read 4, and the plain
   * difference across that boundary - 127 at the start of the window against
   * 127 at the end - came out as zero. The console reported 0 shares/hour and
   * a fleet that was earning money looked like it was losing $3.79 a day.
   */
  it('measures the shares mined across an epoch rollover', () => {
    const base = 1_793_795_916;
    const points = [
      { t: base - 6 * 3_600, sol: 127 },
      { t: base - 3 * 3_600, sol: 151 },
      // The epoch rolls over: the counter restarts from scratch.
      { t: base, sol: 4 },
      { t: base + 3_600, sol: 26 },
      { t: base + 2 * 3_600, sol: 127 },
    ];
    // The window covers the whole series: 24 shares before the rollover, the
    // 4 already counted when the new epoch's counter restarted, and 123 more
    // after it = 151 shares over 8 hours.
    expect(solRatePerHour(points, 360)).toBeCloseTo(151 / 8, 1);
  });

  it('counts a restarted counter as shares, not as shares lost', () => {
    const base = 1_793_795_916;
    const points = [
      { t: base, sol: 151 },
      { t: base + 60, sol: 4 },
      { t: base + 120, sol: 4 },
      { t: base + 180, sol: 63 },
    ];
    const series = reconstructShareSeries(points);
    // 151 in the old epoch, then 63 counted since the rollover.
    expect(series?.cumulative).toBe(214);
    expect(series?.resets).toBe(1);
  });

  /**
   * A small downward move is the pool correcting its own number, not an epoch
   * rollover. Treating it as a rollover would count the whole previous epoch a
   * second time.
   */
  it('ignores a small downward correction', () => {
    const base = 1_793_795_916;
    const points = [
      { t: base, sol: 151 },
      { t: base + 60, sol: 149 },
      { t: base + 120, sol: 160 },
    ];
    const series = reconstructShareSeries(points);
    expect(series?.cumulative).toBe(160);
    expect(series?.resets).toBe(0);
  });

  it('averages over every epoch the rig lived through', () => {
    const base = 1_793_795_916;
    const points = [
      { t: base, sol: 0 },
      { t: base + 3_600, sol: 151 },
      { t: base + 4 * 3_600, sol: 4 },
      { t: base + 10 * 3_600, sol: 127 },
    ];
    // 151 in the old epoch plus 127 in the new one = 278 shares over 10 hours.
    expect(solRatePerHourAverage(points)).toBeCloseTo(27.8, 1);
    // With the rental's own age it divides by that instead.
    expect(solRatePerHourAverage(points, 20)).toBeCloseTo(278 / 20, 1);
  });
});

describe('rental hours', () => {
  /**
   * Regression: a cancelled rental kept accruing cost because the accrual
   * window ran to "now". A $0.81/day machine left behind overnight showed a
   * cost of $0.43 against Clore's actual charge of $0.012.
   */
  it('stops accruing when a rental is cancelled', () => {
    const start = Date.UTC(2026, 10, 4, 1, 20, 0);
    const cancelled = start + 45 * 60_000;
    const hours = rentalHours(
      session({
        status: 'cancelled',
        termStart: start,
        cancelledAt: cancelled,
      }),
      cancelled + 60 * 60_000,
    );
    expect(hours).toBeCloseTo(0.75, 5);
  });

  it('stops at the provider rental end when an order expires', () => {
    const start = Date.UTC(2026, 10, 4, 1, 0, 0);
    const rentalEnd = start + 2 * 3_600_000;
    const hours = rentalHours(
      session({ status: 'expired', termStart: start, rentalEnd }),
      rentalEnd + 24 * 3_600_000,
    );
    expect(hours).toBeCloseTo(2, 5);
  });

  it('keeps accruing for a rental that is still active', () => {
    const start = Date.UTC(2026, 10, 4, 1, 0, 0);
    const hours = rentalHours(
      session({ status: 'active', termStart: start }),
      start + 10 * 3_600_000,
    );
    expect(hours).toBeCloseTo(10, 5);
  });

  it('falls back to the creation time when there is no term start', () => {
    const created = Date.UTC(2026, 10, 4, 1, 0, 0);
    const hours = rentalHours(
      session({ createdAt: created, termStart: undefined }),
      created + 2 * 3_600_000,
    );
    expect(hours).toBeCloseTo(2, 5);
  });

  it('never reports negative hours', () => {
    const start = Date.UTC(2026, 10, 4, 1, 0, 0);
    expect(
      rentalHours(session({ status: 'cancelled', termStart: start, cancelledAt: start - 1000 })),
    ).toBe(0);
  });
});

describe('the pool estimate split by pool', () => {
  /**
   * The pool publishes one combined share count for the wallet and repeats it
   * under both SOLO and PPLNS, while the estimate beside it is per pool. A
   * wallet with 2,612 shares in SOLO and 43,321 in PPLNS had its SOLO estimate
   * divided by the combined 45,810, which understated the SOLO rigs
   * seventeen-fold.
   */
  const soloEstimate: WalletPoolEstimate = {
    estimatedQus: 12_233_624,
    estimatedGains: 4.56,
    countedSolutions: 7_209,
    // The wallet's combined count, the same under both pools.
    shares: 45_810,
    qubicPerSolution: 1_696.99,
  };

  it('splits a pool estimate by the share count of that pool alone', () => {
    const denominator = walletPoolShares({ estimate: soloEstimate, poolShares: 2_612 });
    expect(denominator).toBe(2_612);
    // 565 of 2,612 SOLO shares.
    expect(allocateWalletQubic(soloEstimate, 565, denominator)).toBeCloseTo(2_646_247, 0);
    // The combined count would have given the same rig a seventeenth of it.
    expect(allocateWalletQubic(soloEstimate, 565, 45_810)).toBeCloseTo(150_884, 0);
  });

  it('falls back to the wallet combined count when the miner list is missing', () => {
    expect(walletPoolShares({ estimate: soloEstimate })).toBe(45_810);
    expect(walletPoolShares({ estimate: soloEstimate, poolShares: 0 })).toBe(45_810);
  });

  it('has no denominator without an estimate', () => {
    expect(walletPoolShares({})).toBe(0);
    expect(allocateWalletQubic(undefined, 10, 100)).toBeUndefined();
  });

  it('gives a rig nothing when the pool has published no estimate', () => {
    expect(allocateWalletQubic(soloEstimate, 0, 2_612)).toBe(0);
    expect(allocateWalletQubic(soloEstimate, 100, 0)).toBeUndefined();
  });
});
