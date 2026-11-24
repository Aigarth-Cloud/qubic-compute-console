import { describe, expect, it } from 'vitest';

import { JetskiClient } from '@/lib/jetski/client';

describe('jetski rig activity', () => {
  const now = Math.floor(Date.now() / 1000);

  it('finds the rig key by alias and pool mode', () => {
    const file = {
      rigs: {
        'BS-17-02|SOLO': { points: [] },
        'BS-17-02|PPLNS': {
          points: [
            { t: now - 120, avx2: 200, sol: 500 },
            { t: now - 60, avx2: 250, sol: 510 },
            { t: now, avx2: 300, sol: 525 },
          ],
        },
      },
    };

    const activity = JetskiClient.readRigActivity(file, 'BS-17-02', 'pplns');
    expect(activity).toBeDefined();
    expect(activity?.mode).toBe('PPLNS');
    expect(activity?.sol).toBe(525);
    expect(activity?.hashRate).toBe(300);
    expect(activity?.hashRateKind).toBe('avx2');
    expect(activity?.alive).toBe(true);
  });

  it('marks a rig stale when the newest sample is old', () => {
    const file = {
      rigs: {
        'worker|PPLNS': { points: [{ t: now - 3600, sol: 10 }] },
      },
    };
    const activity = JetskiClient.readRigActivity(file, 'worker', 'pplns');
    expect(activity?.alive).toBe(false);
  });

  it('adds up every trainer the rig is running', () => {
    const file = {
      rigs: {
        'w|PPLNS': { points: [{ t: now, avx2: 5_770, cuda: 299 }] },
      },
    };
    const activity = JetskiClient.readRigActivity(file, 'w', 'pplns');
    // The machine is doing both, so the rate is the sum.
    expect(activity?.hashRate).toBe(6_069);
    // The label is the trainer doing most of the work.
    expect(activity?.hashRateKind).toBe('avx2');
  });

  it('keeps the peak measured across all trainers', () => {
    const file = {
      rigs: {
        'w|PPLNS': {
          points: [
            { t: now - 120, avx2: 1_000, cuda: 100 },
            { t: now - 60, avx2: 5_000, cuda: 500 },
            { t: now, avx2: 4_000, cuda: 300 },
          ],
        },
      },
    };
    const activity = JetskiClient.readRigActivity(file, 'w', 'pplns');
    expect(activity?.peakHashRate).toBe(5_500);
    expect(activity?.hashRate).toBe(4_300);
  });

  it('prefers the strongest trainer family for the hash rate', () => {
    const file = {
      rigs: {
        'w|PPLNS': { points: [{ t: now, avx2: 100, avx512: 900, cuda: 400 }] },
      },
    };
    const activity = JetskiClient.readRigActivity(file, 'w', 'pplns');
    expect(activity?.hashRate).toBe(1_400);
    expect(activity?.hashRateKind).toBe('avx512');
  });

  it('falls back to a cuda rate when there is no avx512 sample', () => {
    const file = {
      rigs: { 'w|PPLNS': { points: [{ t: now, avx2: 0, cuda: 750 }] } },
    };
    const activity = JetskiClient.readRigActivity(file, 'w', 'pplns');
    expect(activity?.hashRate).toBe(750);
    expect(activity?.hashRateKind).toBe('cuda');
  });

  it('returns undefined when there is no rig file at all', () => {
    expect(JetskiClient.readRigActivity(undefined, 'x', 'pplns')).toBeUndefined();
  });

  it('reports a known wallet with no matching rig as not alive', () => {
    const activity = JetskiClient.readRigActivity({ rigs: {} }, 'x', 'pplns');
    expect(activity).toBeDefined();
    expect(activity?.alive).toBe(false);
    expect(activity?.points).toEqual([]);
  });

  /**
   * A shared host that gets oversubscribed keeps the miner alive but drops
   * its rate to a fraction of the original, and the live reading alone does
   * not show that anything went wrong.
   */
  it('keeps the peak hash rate across the rig history', () => {
    const file = {
      rigs: {
        'w|PPLNS': {
          points: [
            { t: now - 180, avx512: 13_100 },
            { t: now - 120, avx512: 12_900 },
            { t: now - 60, avx512: 2_700 },
            { t: now, avx512: 2_665 },
          ],
        },
      },
    };
    const activity = JetskiClient.readRigActivity(file, 'w', 'pplns');
    expect(activity?.hashRate).toBe(2_665);
    expect(activity?.peakHashRate).toBe(13_100);
    expect(activity?.peakHashRateKind).toBe('avx512');
  });

  it('has no peak when the rig has never published a rate', () => {
    const file = { rigs: { 'w|PPLNS': { points: [{ t: now, sol: 1 }] } } };
    const activity = JetskiClient.readRigActivity(file, 'w', 'pplns');
    expect(activity?.peakHashRate).toBeUndefined();
    expect(activity?.hashRate).toBeUndefined();
  });
});

describe('jetski live reward rate', () => {
  /**
   * The pool values every counted solution at the same rate within an epoch
   * and publishes it per wallet. Reading it live is the only way to value a
   * running epoch: the payout table only fills in once the epoch has settled.
   */
  it('derives the epoch rate from a verified wallet', () => {
    const verified = {
      epoch: 237,
      subUsers: [
        { subUser: 'AAA', shares: 0, countedSolutions: 0, estimatedQus: 0 },
        { subUser: 'BBB', shares: 151, countedSolutions: 151, estimatedQus: 150_710.54 },
      ],
    };
    expect(JetskiClient.liveRewardRate(verified)).toBeCloseTo(998.083, 3);
  });

  it('returns undefined when nothing has been counted yet', () => {
    const verified = {
      epoch: 237,
      subUsers: [{ subUser: 'AAA', shares: 0, countedSolutions: 0, estimatedQus: 0 }],
    };
    expect(JetskiClient.liveRewardRate(verified)).toBeUndefined();
    expect(JetskiClient.liveRewardRate(undefined)).toBeUndefined();
  });

  /**
   * At an epoch rollover the pool rebuilds its VERIFIED tables, and a wallet
   * that has just been credited a handful of solutions can briefly carry a
   * stale `estimated_qus` from the epoch before. That wallet then reports a
   * rate thousands of times too high, and the console values every share at
   * it - one five-second window showed $3,210 of revenue on a rental that
   * earns about two dollars a day.
   */
  it('ignores a wallet whose ratio is wildly out of line with the rest', () => {
    const verified = {
      epoch: 238,
      subUsers: [
        { subUser: 'STALE', shares: 1, countedSolutions: 1, estimatedQus: 49_676_000 },
        { subUser: 'A', shares: 100, countedSolutions: 100, estimatedQus: 2_888_198 },
        { subUser: 'B', shares: 200, countedSolutions: 200, estimatedQus: 5_776_396 },
        { subUser: 'C', shares: 300, countedSolutions: 300, estimatedQus: 8_664_594 },
      ],
    };
    expect(JetskiClient.liveRewardRate(verified)).toBeCloseTo(28_881.98, 4);
  });

  it('averages the middle two rates when the wallet count is even', () => {
    const verified = {
      epoch: 238,
      subUsers: [
        { subUser: 'A', shares: 10, countedSolutions: 10, estimatedQus: 100 },
        { subUser: 'B', shares: 10, countedSolutions: 10, estimatedQus: 200 },
      ],
    };
    expect(JetskiClient.liveRewardRate(verified)).toBeCloseTo(15, 6);
  });

  it('finds a wallet by address', () => {
    const verified = {
      epoch: 237,
      subUsers: [
        { subUser: 'WALLET_A', shares: 10, countedSolutions: 10, estimatedQus: 9_980.83 },
        { subUser: 'WALLET_B', shares: 5, countedSolutions: 5, estimatedQus: 4_990.41 },
      ],
    };
    const user = JetskiClient.readVerifiedUser(verified, 'WALLET_B');
    expect(user?.countedSolutions).toBe(5);
    expect(JetskiClient.readVerifiedUser(verified, 'NOPE')).toBeUndefined();
    expect(JetskiClient.readVerifiedUser(undefined, 'WALLET_A')).toBeUndefined();
  });

  /**
   * Regression: the pool publishes snake_case keys (`sub_user`,
   * `counted_solutions`, `estimated_qus`). Reading camelCase names off the
   * raw JSON silently produced an empty rate, and the console fell back to a
   * carried-over epoch ratio that understated QUBIC earned sixfold.
   */
  it('reads the snake_case keys the pool actually publishes', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          NETWORKSTATS: { data: { epoch: 237, qubic_price_usd: 4.2e-7 } },
          VERIFIEDPPLNS: {
            summary: {
              epoch: 237,
              total_shares: 29_826_603,
              total_solutions: 9_136_460,
              total_estimated_qus: 29_763_010_575.2,
              total_estimated_gains: 12_495.32,
            },
            sub_users: [
              {
                sub_user: 'WALLET_A',
                epoch: 237,
                shares: 151,
                counted_solutions: 151,
                estimated_qus: 150_710.54,
                estimated_gains: 0.063,
              },
            ],
          },
        }),
        { headers: { 'content-type': 'application/json' } },
      )) as typeof fetch;

    try {
      const snapshot = await new JetskiClient().getPoolSnapshot();
      const rate = JetskiClient.liveRewardRate(snapshot.verified.PPLNS);
      expect(rate).toBeCloseTo(998.083, 3);

      const user = JetskiClient.readVerifiedUser(snapshot.verified.PPLNS, 'WALLET_A');
      expect(user?.countedSolutions).toBe(151);
      expect(user?.estimatedQus).toBeCloseTo(150_710.54, 2);
      expect(snapshot.verified.PPLNS?.totalShares).toBe(29_826_603);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('jetski wallet estimate', () => {
  /**
   * The pool values counted solutions, not raw shares. A wallet with 127
   * shares had 315 counted solutions, so multiplying the share count by the
   * rate understated the QUBIC.
   *
   * The pool also reports the same raw share count under both SOLO and
   * PPLNS, so the estimate has to be kept per pool or every share is
   * counted twice.
   */
  it('reads the pool estimate for a whole wallet', () => {
    const verified = {
      PPLNS: {
        epoch: 238,
        subUsers: [
          {
            subUser: 'WALLET_A',
            shares: 127,
            countedSolutions: 315,
            estimatedQus: 33_865_758.4,
            estimatedGains: 14.56,
          },
        ],
      },
    };
    const estimate = JetskiClient.readWalletEstimate(verified, 'WALLET_A');
    expect(estimate?.estimatedQus).toBeCloseTo(33_865_758.4, 2);
    expect(estimate?.PPLNS?.countedSolutions).toBe(315);
    expect(estimate?.PPLNS?.shares).toBe(127);
    expect(estimate?.PPLNS?.qubicPerSolution).toBeCloseTo(107_510.34, 2);
    expect(estimate?.SOLO).toBeUndefined();
  });

  it('does not count a pool with no counted solutions twice', () => {
    const verified = {
      SOLO: {
        epoch: 238,
        subUsers: [
          {
            subUser: 'WALLET_A',
            shares: 127,
            countedSolutions: 0,
            estimatedQus: 0,
            estimatedGains: 0,
          },
        ],
      },
      PPLNS: {
        epoch: 238,
        subUsers: [
          {
            subUser: 'WALLET_A',
            shares: 127,
            countedSolutions: 315,
            estimatedQus: 33_865_758.4,
            estimatedGains: 14.56,
          },
        ],
      },
    };
    const estimate = JetskiClient.readWalletEstimate(verified, 'WALLET_A');
    // The SOLO side reported the same raw share count but earned nothing.
    expect(estimate?.SOLO).toBeUndefined();
    expect(estimate?.PPLNS?.shares).toBe(127);
    expect(estimate?.estimatedQus).toBeCloseTo(33_865_758.4, 2);
  });

  it('adds the SOLO and PPLNS sides together', () => {
    const verified = {
      SOLO: {
        epoch: 238,
        subUsers: [
          { subUser: 'WALLET_A', shares: 4, countedSolutions: 4, estimatedQus: 400 },
        ],
      },
      PPLNS: {
        epoch: 238,
        subUsers: [
          { subUser: 'WALLET_A', shares: 10, countedSolutions: 10, estimatedQus: 1_000 },
        ],
      },
    };
    const estimate = JetskiClient.readWalletEstimate(verified, 'WALLET_A');
    expect(estimate?.estimatedQus).toBe(1_400);
    expect(estimate?.SOLO?.countedSolutions).toBe(4);
    expect(estimate?.PPLNS?.countedSolutions).toBe(10);
  });

  it('returns undefined for a wallet the pool does not know', () => {
    const verified = {
      PPLNS: {
        epoch: 238,
        subUsers: [
          { subUser: 'OTHER', shares: 10, countedSolutions: 10, estimatedQus: 1_000 },
        ],
      },
    };
    expect(JetskiClient.readWalletEstimate(verified, 'WALLET_A')).toBeUndefined();
    expect(JetskiClient.readWalletEstimate(verified, undefined)).toBeUndefined();
  });
});

describe('jetski wallet pool shares', () => {
  /**
   * The pool's VERIFIED tables publish one share count for the wallet and
   * repeat it under both pools - it is the wallet's *combined* count - while
   * the estimate beside it is per pool. The per-pool totals are not published,
   * so they are summed from the pool's own miner list.
   */
  it('sums the wallet shares in each pool from the miner list', () => {
    const snapshot = {
      pools: {
        PPLNSPOOL: {
          miners: [
            { alias: 'a', wallet: 'WALLET_A', sol: 100 },
            { alias: 'b', wallet: 'WALLET_A', sol: 200 },
            { alias: 'c', wallet: 'OTHER', sol: 999 },
          ],
        },
        SOLOPOOL: {
          miners: [{ alias: 'a', wallet: 'WALLET_A', sol: 7 }],
        },
      },
    } as unknown as Parameters<typeof JetskiClient.readWalletPoolShares>[0];

    const totals = JetskiClient.readWalletPoolShares(snapshot, 'WALLET_A');
    expect(totals.PPLNS).toBe(300);
    expect(totals.SOLO).toBe(7);
  });

  it('returns nothing for a wallet with no rigs', () => {
    const snapshot = {
      pools: { PPLNSPOOL: { miners: [{ alias: 'c', wallet: 'OTHER', sol: 5 }] } },
    } as unknown as Parameters<typeof JetskiClient.readWalletPoolShares>[0];
    const totals = JetskiClient.readWalletPoolShares(snapshot, 'WALLET_A');
    expect(totals.PPLNS).toBe(0);
    expect(totals.SOLO).toBe(0);
  });

  it('copes with no snapshot and no wallet', () => {
    expect(JetskiClient.readWalletPoolShares(undefined, 'WALLET_A')).toEqual({
      SOLO: 0,
      PPLNS: 0,
    });
    expect(
      JetskiClient.readWalletPoolShares({ pools: {} } as never, 'WALLET_A'),
    ).toEqual({ SOLO: 0, PPLNS: 0 });
  });
});
