import { describe, expect, it } from 'vitest';

import { buildFleetCumulativeSeries } from '@/lib/analytics';
import type { PoolSnapshot } from '@/lib/jetski/client';
import type { CurrencyRates } from '@/lib/profitability';
import { buildSessionViews, fleetTotals } from '@/lib/services/fleet';
import type { AppState, RentalSession, Worker } from '@/lib/types';

/**
 * The fleet's balance has to be the same in two places: the dashboard and the
 * recorded history. If the two disagree, one of them is telling the operator a
 * lie.
 *
 * The bug these tests pin down: the history used to value a raw share at the
 * pool's per-solution rate. The pool pays for counted *solutions*, and a PPLNS
 * share carries more than one solution's worth of weight, so that understated
 * the money by about 3.7 times. On top of that the history only ever held the
 * running rigs' share of the earnings, so a cancelled machine's revenue was
 * missing while its cost was still counted - which made the fleet look like it
 * was losing money.
 */

const WALLET = 'PWNOUTYMFBYKXGJDEDEUVDGDOBVCXBFIHCOTTPJCNEOJTMBKKFERGKVEYVSA';
const HOUR = 3_600_000;
const QUBIC_PRICE = 3.78e-7;

/** The pool's own figures for our wallet, as read on 2026-11-07. */
const POOL_SHARES = 41_498;
const POOL_COUNTED_SOLUTIONS = 151_724;
const POOL_ESTIMATED_QUS = 290_169_545.61;
const POOL_ESTIMATED_GAINS = 109.6;

const rates: CurrencyRates = {
  unitsPerUsd: { 'USD-Blockchain': 1 },
  usdPerUnit: { 'USD-Blockchain': 1 },
};

function poolFixture(): PoolSnapshot {
  return {
    pools: {},
    networkStats: { data: {} },
    epoch: 238,
    epochProgress: 0.45,
    qubicPriceUsd: QUBIC_PRICE,
    verified: {
      PPLNS: {
        epoch: 238,
        subUsers: [
          {
            subUser: WALLET,
            epoch: 238,
            shares: POOL_SHARES,
            countedSolutions: POOL_COUNTED_SOLUTIONS,
            estimatedQus: POOL_ESTIMATED_QUS,
            estimatedGains: POOL_ESTIMATED_GAINS,
          },
        ],
      },
    },
    fetchedAt: Date.now(),
  };
}

function session(overrides: Partial<RentalSession> = {}): RentalSession {
  const started = Date.now() - 24 * HOUR;
  return {
    id: 1,
    serverId: 100,
    status: 'active',
    label: 'RTX 2070 SUPER',
    type: 'on-demand',
    currency: 'USD-Blockchain',
    pricePerDay: 1.9,
    pricePerDayUsd: 1.9,
    creationFee: 0.1,
    createdAt: started,
    termStart: started,
    ...overrides,
  };
}

function worker(orderId: number, poolSol: number): Worker {
  return {
    id: `w_${orderId}`,
    orderId,
    alias: `qrc-${orderId}`,
    containerName: `qubic-jetski-${orderId}`,
    image: 'standalone binary',
    status: 'running',
    mode: 'pplns',
    useGpu: true,
    useCpu: true,
    poolSol,
    solutions: poolSol,
    solEarnedTotal: poolSol,
  };
}

function stateWith(sessions: RentalSession[], workers: Worker[]): AppState {
  return {
    version: 1,
    settings: { qubicWallet: WALLET } as AppState['settings'],
    sessions,
    workers,
    snapshots: [],
    events: [],
    solRewardTable: {},
    liveRewardRates: {},
    poolWalletGains: {},
    walletPayouts: [],
    clientOrders: [],
    packages: [],
    deployments: [],
  };
}

function totalsFor(sessions: RentalSession[], workers: Worker[]) {
  const state = stateWith(sessions, workers);
  const pool = poolFixture();
  const views = buildSessionViews(state, pool, rates);
  return fleetTotals(views, state, pool);
}

describe('fleetTotals', () => {
  it('reports the pool\'s figure for the whole wallet, not just the running rigs', () => {
    const totals = totalsFor(
      [session({ id: 1 }), session({ id: 2 })],
      [worker(1, 8_808), worker(2, 5_359)],
    );

    // The pool says the wallet earned this, and that is the number.
    expect(totals.revenueUsd).toBeCloseTo(POOL_ESTIMATED_GAINS, 6);

    // What the running rigs earned on their own is only a part of it, and the
    // two figures must not be confused with each other.
    expect(totals.liveRevenueUsd).toBeLessThan(totals.revenueUsd);
    expect(totals.liveRevenueUsd).toBeGreaterThan(0);
  });

  it('values a share by the weight it carries, not by the per-solution rate', () => {
    const totals = totalsFor(
      [session({ id: 1 })],
      [worker(1, POOL_SHARES)],
    );

    // One rig holding every share the wallet has is entitled to the whole of
    // the pool's figure - which is far more than the share count multiplied by
    // the per-solution rate would give.
    const perSolutionRate = POOL_ESTIMATED_QUS / POOL_COUNTED_SOLUTIONS;
    const naive = POOL_SHARES * perSolutionRate * QUBIC_PRICE;
    expect(naive).toBeLessThan(totals.liveRevenueUsd / 2);
    expect(totals.liveRevenueUsd).toBeCloseTo(POOL_ESTIMATED_QUS * QUBIC_PRICE, 6);
  });

  it('keeps a cancelled machine in the revenue and in the cost', () => {
    const totals = totalsFor(
      [session({ id: 1 }), session({ id: 2, status: 'cancelled', cancelledAt: Date.now() })],
      [worker(1, 8_808), worker(2, 6_821)],
    );

    // The cancelled machine's earnings are banked at the pool.
    expect(totals.revenueUsd).toBeCloseTo(POOL_ESTIMATED_GAINS, 6);

    // And the money it cost is still money that was spent.
    expect(totals.costUsd).toBeGreaterThan(1.9 + 0.1);
  });

  it('moves neither side when a machine is cancelled', () => {
    const running = totalsFor(
      [session({ id: 1 }), session({ id: 2 })],
      [worker(1, 8_808), worker(2, 6_821)],
    );

    const cancelled = totalsFor(
      [
        session({ id: 1 }),
        // Cancelled halfway through the day it would otherwise have run.
        session({
          id: 2,
          status: 'cancelled',
          cancelledAt: Date.now() - 12 * HOUR,
        }),
      ],
      [worker(1, 8_808), worker(2, 6_821)],
    );

    // The revenue does not move at all: the pool's figure covers the cancelled
    // machine either way.
    expect(cancelled.revenueUsd).toBeCloseTo(running.revenueUsd, 6);

    // The cost stops burning, but it does not go back to zero.
    expect(cancelled.costUsd).toBeLessThan(running.costUsd);
    expect(cancelled.costUsd).toBeGreaterThan(0);
  });

  it('does not count a rental Clore never started', () => {
    const totals = totalsFor(
      [session({ id: 1 }), session({ id: 2, status: 'pending' })],
      [worker(1, 8_808)],
    );

    const withPending = totalsFor(
      [session({ id: 1 }), session({ id: 2 })],
      [worker(1, 8_808), worker(2, 5_359)],
    );

    expect(totals.costUsd).toBeCloseTo(withPending.costUsd - (1.9 + 0.1), 3);
  });
});

describe('buildFleetCumulativeSeries', () => {
  it('plots the fleet records in time order', () => {
    const series = buildFleetCumulativeSeries([
      { t: 2_000, scope: 'fleet', costUsd: 46.7, revenueUsd: 109.6, sol: 41_498 },
      { t: 1_000, scope: 'fleet', costUsd: 46.6, revenueUsd: 108.2, sol: 41_000 },
    ]);

    expect(series.map((point) => point.t)).toEqual([1_000, 2_000]);
    expect(series[1].revenueUsd).toBeCloseTo(109.6, 6);
    expect(series[1].costUsd).toBeCloseTo(46.7, 6);
  });

  it('collapses records written at the same instant into one point', () => {
    const series = buildFleetCumulativeSeries([
      { t: 1_000, scope: 'fleet', costUsd: 1, revenueUsd: 10, sol: 1 },
      { t: 1_000, scope: 'fleet', costUsd: 2, revenueUsd: 20, sol: 2 },
    ]);

    expect(series).toHaveLength(1);
    expect(series[0].revenueUsd).toBe(20);
    expect(series[0].costUsd).toBe(2);
  });
});
