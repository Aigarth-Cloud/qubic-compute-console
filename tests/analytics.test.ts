import { describe, expect, it } from 'vitest';

import { buildEpochPerformance, buildFleetCumulativeSeries } from '@/lib/analytics';
import type { AnalyticsSnapshot } from '@/lib/types';

/**
 * The engine records the fleet's balance once per cycle, and each record is
 * already fleet-level: what the console has spent across every rental, and
 * what the pool says the whole wallet has earned.
 *
 * An earlier version recorded one snapshot per rental and summed them here.
 * That was wrong twice over. It valued a raw share at the pool's
 * per-solution rate, which understates the money by about 3.7 times because a
 * PPLNS share carries more than one solution's worth of weight; and a
 * cancelled rental's snapshots stopped at the moment it was cancelled, so its
 * earnings left the chart while its cost stayed on it.
 */
function fleet(
  t: number,
  costUsd: number,
  revenueUsd: number,
  sol = 0,
  orders = 3,
): AnalyticsSnapshot {
  return {
    t,
    scope: 'fleet',
    costUsd,
    revenueUsd,
    sol,
    orders,
    qubicPriceUsd: 0.0000004,
  };
}

describe('fleet-cumulative series', () => {
  it('plots the recorded fleet balance', () => {
    const series = buildFleetCumulativeSeries([
      fleet(1_000, 3, 30),
      fleet(2_000, 6, 40),
    ]);

    expect(series).toHaveLength(2);
    expect(series[0]).toMatchObject({
      t: 1_000,
      costUsd: 3,
      revenueUsd: 30,
      orders: 3,
    });
    expect(series[1]).toMatchObject({
      t: 2_000,
      costUsd: 6,
      revenueUsd: 40,
      orders: 3,
    });
  });

  it('sorts the records by time', () => {
    const series = buildFleetCumulativeSeries([
      fleet(2_000, 2, 20),
      fleet(1_000, 1, 10),
    ]);

    expect(series.map((point) => point.t)).toEqual([1_000, 2_000]);
    expect(series[1].costUsd).toBe(2);
  });

  it('skips a cycle where nothing moved', () => {
    const series = buildFleetCumulativeSeries([
      fleet(1_000, 1, 10),
      fleet(2_000, 1, 10),
    ]);

    expect(series).toHaveLength(1);
  });

  it('keeps a cancelled machine in the total', () => {
    // The pool's figure covers the cancelled machine's earnings and the
    // console's covers its spend, so neither side shrinks when it goes.
    const series = buildFleetCumulativeSeries([
      fleet(1_000, 5, 50),
      fleet(2_000, 6, 60),
    ]);

    expect(series[1].costUsd).toBe(6);
    expect(series[1].revenueUsd).toBe(60);
  });

  it('carries the wallet share count', () => {
    const series = buildFleetCumulativeSeries([fleet(1_000, 0, 0, 41_498)]);

    expect(series[0].sol).toBe(41_498);
  });

  it('ignores the old per-rental records', () => {
    // They valued revenue by a different method, so a window that mixed the
    // two would show a curve that was never true.
    const series = buildFleetCumulativeSeries([
      { t: 1_000, orderId: 1, costUsd: 1, revenueUsd: 6.37, sol: 8_808 },
      { t: 1_000, orderId: 2, costUsd: 1, revenueUsd: 3.88, sol: 5_359 },
    ]);

    expect(series).toEqual([]);
  });

  it('returns nothing when there are no snapshots', () => {
    expect(buildFleetCumulativeSeries([])).toEqual([]);
  });
});

describe('epoch performance', () => {
  it('keeps completed epochs and isolates current-epoch spend', () => {
    const start = Date.UTC(2026, 10, 4, 12);
    const week = 7 * 24 * 60 * 60_000;
    const reports = buildEpochPerformance({
      snapshots: [
        fleet(start + 60 * 60_000, 10, 5),
        fleet(start + week + 60 * 60_000, 15, 8),
      ],
      poolWalletGains: {
        '238': { epoch: 238, gainsUsd: 10, qubic: 25_000_000, updatedAt: start + week },
      },
      currentEpoch: 239,
      currentProgress: 0.1,
      currentCostUsd: 15,
      currentRevenueUsd: 3,
      currentQubic: 7,
      currentSol: 22,
      accountSpentUsd: 110,
    });

    expect(reports[0]).toMatchObject({ epoch: 239, current: true, costUsd: 15, revenueUsd: 3, sol: 22 });
    expect(reports[1]).toMatchObject({ epoch: 238, current: false, costUsd: 95, revenueUsd: 10, qubic: 25_000_000 });
  });

  it('allocates rental spend across epoch boundaries from rental dates', () => {
    const start = Date.UTC(2026, 10, 4, 12);
    const sessionStart = start + 6 * 24 * 60 * 60_000;
    const sessionEnd = start + 8 * 24 * 60 * 60_000;
    const reports = buildEpochPerformance({
      snapshots: [],
      currentEpoch: 239,
      sessions: [{
        id: 1,
        serverId: 1,
        status: 'cancelled',
        label: 'test',
        type: 'on-demand',
        currency: 'USD-Blockchain',
        pricePerDay: 2,
        pricePerDayUsd: 2,
        createdAt: sessionStart,
        termStart: sessionStart,
        cancelledAt: sessionEnd,
      }],
    });

    expect(reports.find((report) => report.epoch === 238)?.costUsd).toBeCloseTo(2, 6);
    expect(reports.find((report) => report.epoch === 239)?.costUsd).toBeCloseTo(2, 6);
  });

  it('uses provider spend intervals and the last epoch price', () => {
    const start = Date.UTC(2026, 10, 4, 12);
    const week = 7 * 24 * 60 * 60_000;
    const reports = buildEpochPerformance({
      snapshots: [fleet(start + week - 1, 12, 0)],
      poolWalletGains: {
        '238': { epoch: 238, gainsUsd: 999, qubic: 100_000_000, updatedAt: start + week },
      },
      cloreSpendHistory: [{
        startAt: start + 1 * 24 * 60 * 60_000,
        endAt: start + 3 * 24 * 60 * 60_000,
        amountUsd: 4,
      }],
    });

    expect(reports.find((report) => report.epoch === 238)).toMatchObject({
      costUsd: 4,
      revenueUsd: 40,
    });
  });

  it('uses settled Jetski payout rows instead of cached live estimates', () => {
    const start = Date.UTC(2026, 10, 4, 12);
    const week = 7 * 24 * 60 * 60_000;
    const reports = buildEpochPerformance({
      snapshots: [fleet(start + week - 1, 0, 0)],
      poolWalletGains: {
        '238': { epoch: 238, gainsUsd: 999, qubic: 999_000_000, updatedAt: start + week },
      },
      walletPayouts: [{
        epoch: 238,
        type: 'PPLNS',
        sols: 100,
        amount: 100_000_000,
        updatedAt: start + week,
      }],
    });

    expect(reports.find((report) => report.epoch === 238)).toMatchObject({
      qubic: 100_000_000,
      revenueUsd: 40,
    });
  });

  it('uses live rental accrual for the current epoch after the spend export ends', () => {
    const start = Date.UTC(2026, 10, 4, 12);
    const reports = buildEpochPerformance({
      snapshots: [],
      currentEpoch: 242,
      currentCostUsd: 24.01,
      currentRevenueUsd: 3,
      cloreSpendHistory: [{
        startAt: Date.UTC(2026, 11, 2, 4),
        endAt: Date.UTC(2026, 11, 4, 4),
        amountUsd: 3.84,
      }],
      sessions: [{
        id: 1,
        serverId: 1,
        status: 'active',
        label: 'live',
        type: 'on-demand',
        currency: 'USD-Blockchain',
        pricePerDay: 2.85,
        pricePerDayUsd: 2.85,
        createdAt: start,
        termStart: start,
      }],
    });

    expect(reports.find((report) => report.epoch === 242)).toMatchObject({ costUsd: 24.01 });
  });
});
