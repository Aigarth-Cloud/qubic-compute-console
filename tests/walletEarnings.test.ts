import { describe, expect, it } from 'vitest';

import { walletEarnings } from '@/lib/profitability';
import type { PoolWalletGainsEntry } from '@/lib/types';

/**
 * The headline revenue is the pool's own figure for the whole wallet.
 *
 * The pool counts every machine that mined for solutions in the epoch,
 * including the ones that have since been cancelled, so cancelling a machine
 * does not take its earnings off the balance.
 */
describe('walletEarnings', () => {
  it('counts the running epoch the pool is publishing now', () => {
    const earnings = walletEarnings({
      currentEpoch: 238,
      liveGainsUsd: 134.29,
      liveQubic: 348_635_316,
    });
    expect(earnings.currentGainsUsd).toBeCloseTo(134.29, 2);
    expect(earnings.bankedGainsUsd).toBe(0);
    expect(earnings.totalGainsUsd).toBeCloseTo(134.29, 2);
  });

  it('keeps what a finished epoch earned when the next one starts', () => {
    const entries: Record<string, PoolWalletGainsEntry> = {
      '237': { epoch: 237, gainsUsd: 41.2, qubic: 100_000, updatedAt: 1 },
    };
    const earnings = walletEarnings({
      entries,
      currentEpoch: 238,
      liveGainsUsd: 134.29,
      liveQubic: 348_635_316,
    });
    // The epoch 237 earnings are banked; the running epoch is added on top.
    expect(earnings.bankedGainsUsd).toBeCloseTo(41.2, 2);
    expect(earnings.bankedQubic).toBe(100_000);
    expect(earnings.totalGainsUsd).toBeCloseTo(175.49, 2);
    expect(earnings.totalQubic).toBe(100_000 + 348_635_316);
  });

  it('never counts the running epoch twice', () => {
    const entries: Record<string, PoolWalletGainsEntry> = {
      '238': { epoch: 238, gainsUsd: 100, qubic: 1_000, updatedAt: 1 },
    };
    const earnings = walletEarnings({
      entries,
      currentEpoch: 238,
      liveGainsUsd: 134.29,
    });
    expect(earnings.bankedGainsUsd).toBe(0);
    expect(earnings.totalGainsUsd).toBeCloseTo(134.29, 2);
  });

  it('falls back to the last figure the pool published for the epoch', () => {
    // The pool zeroes its VERIFIED tables when its own feed breaks. A zero
    // would look like a wallet that had earned nothing.
    const entries: Record<string, PoolWalletGainsEntry> = {
      '238': { epoch: 238, gainsUsd: 134.29, qubic: 348_635_316, updatedAt: 1 },
    };
    const earnings = walletEarnings({
      entries,
      currentEpoch: 238,
      liveGainsUsd: 0,
      liveQubic: 0,
    });
    expect(earnings.currentGainsUsd).toBeCloseTo(134.29, 2);
    expect(earnings.currentQubic).toBe(348_635_316);
  });

  it('gives nothing when the pool has never published a figure', () => {
    const earnings = walletEarnings({ currentEpoch: 238 });
    expect(earnings.totalGainsUsd).toBe(0);
    expect(earnings.totalQubic).toBe(0);
  });

  it('keeps the last figure it read when the pool names no epoch', () => {
    const entries: Record<string, PoolWalletGainsEntry> = {
      '237': { epoch: 237, gainsUsd: 41.2, updatedAt: 1 },
    };
    const earnings = walletEarnings({ entries });
    // The highest epoch the console has recorded is the running one, so its
    // figure is the running figure and not a banked one.
    expect(earnings.bankedGainsUsd).toBe(0);
    expect(earnings.currentGainsUsd).toBeCloseTo(41.2, 2);
    expect(earnings.totalGainsUsd).toBeCloseTo(41.2, 2);
  });
});
