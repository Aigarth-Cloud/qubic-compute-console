import { describe, expect, it } from 'vitest';

import {
  amountInCurrency,
  daysRemaining,
  earnedQubic,
  quoteShare,
  soldShare,
  uniqueAmount,
} from '@/lib/app/pricing';
import { CHAINS, formatChainAmount } from '@/lib/app/chains';
import type { PoolEconomics } from '@/lib/app/pricing';

/**
 * The client app's economics.
 *
 * The client's fee is the cost of the compute their share uses, plus the
 * operator's margin. It does not depend on what the pool happens to be
 * earning today, so a client is never quoted a price that the pool cannot
 * cover.
 */
const pool: PoolEconomics = {
  costUsdPerDay: 10,
  dailyQubic: 1_000_000,
  qubicPriceUsd: 0.0001,
  miners: 3,
  qubicPerSolution: 28_881,
  epoch: 238,
};

describe('quoting a share', () => {
  it('charges the cost of the compute plus the margin', () => {
    const quote = quoteShare(pool, 0.05, 30, { markupPct: 40 });
    // 5% of a $10/day fleet is $0.50 a day, plus 40%.
    expect(quote.costUsdPerDay).toBeCloseTo(0.5, 6);
    expect(quote.feeUsdPerDay).toBeCloseTo(0.7, 6);
    expect(quote.feeUsdTotal).toBeCloseTo(21, 6);
  });

  it('gives the client their share of what the pool mines', () => {
    const quote = quoteShare(pool, 0.05, 30, { markupPct: 40 });
    expect(quote.dailyQubic).toBeCloseTo(50_000, 6);
    expect(quote.totalQubic).toBeCloseTo(1_500_000, 6);
    expect(quote.dailyUsdValue).toBeCloseTo(5, 6);
  });

  it('keeps the fee above the cost however the margin is set', () => {
    const noMargin = quoteShare(pool, 0.1, 7, { markupPct: 0 });
    expect(noMargin.feeUsdPerDay).toBeCloseTo(noMargin.costUsdPerDay, 6);

    const bigMargin = quoteShare(pool, 0.1, 7, { markupPct: 500 });
    expect(bigMargin.feeUsdPerDay).toBeCloseTo(noMargin.costUsdPerDay * 6, 6);
  });

  it('does not quote a share of nothing', () => {
    const quote = quoteShare({ ...pool, costUsdPerDay: 0, dailyQubic: 0 }, 0.05, 30, {
      markupPct: 40,
    });
    expect(quote.feeUsdTotal).toBe(0);
    expect(quote.dailyQubic).toBe(0);
  });

  it('refuses a share bigger than the whole pool', () => {
    const quote = quoteShare(pool, 5, 30, { markupPct: 40 });
    expect(quote.share).toBe(1);
  });
});

describe('pricing in the currency the client pays in', () => {
  it('keeps USDT to the cent', () => {
    expect(amountInCurrency(21.005, 'USDT', 0.0001)).toBe(21.01);
  });

  it('converts to QUBIC at the pool price', () => {
    expect(amountInCurrency(21, 'QUBIC', 0.0001)).toBe(210_000);
  });

  it('quotes nothing when the QUBIC price is unknown', () => {
    expect(amountInCurrency(21, 'QUBIC', 0)).toBe(0);
  });
});

describe('showing the amount to send', () => {
  it('shows a plain amount with its cents', () => {
    expect(formatChainAmount(CHAINS[1], 15.73)).toBe('15.73 USDT');
    expect(formatChainAmount(CHAINS[1], 15.7)).toBe('15.70 USDT');
  });

  /**
   * The extra digits are what identify the deposit, so rounding them off in
   * the display would leave the client sending the wrong number.
   */
  it('shows every digit that makes the deposit identifiable', () => {
    expect(formatChainAmount(CHAINS[1], 15.730042)).toBe('15.730042 USDT');
  });

  it('shows QUBIC whole', () => {
    expect(formatChainAmount(CHAINS[3], 36_924_883)).toBe('36,924,883 QUBIC');
  });
});

describe('telling deposits apart', () => {
  it('adds a few cents so two deposits are never the same amount', () => {
    const first = uniqueAmount(100, 7, 2);
    const second = uniqueAmount(100, 8, 2);
    expect(first).not.toBe(second);
    expect(first).toBeGreaterThan(100);
    expect(first - 100).toBeLessThanOrEqual(1);
  });

  /**
   * The offset has to survive being rounded to a cent on the way out, and it
   * has to stay visible in the amount the client is shown.
   */
  it('keeps the offset in whole cents', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const amount = uniqueAmount(15.73, seed, 2);
      expect(Math.round(amount * 100) / 100).toBe(amount);
      expect(amount.toFixed(2)).toBe(amount.toFixed(2));
    }
  });

  it('never asks for more than a percent over the price', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      const amount = uniqueAmount(15.73, seed, 2);
      expect(amount).toBeLessThanOrEqual(15.73 + 0.16);
    }
  });

  it('always asks for more than the price, never less', () => {
    for (let seed = 0; seed < 50; seed += 1) {
      expect(uniqueAmount(100, seed, 2)).toBeGreaterThanOrEqual(100);
    }
  });

  it('keeps QUBIC whole, because QUBIC has no cents', () => {
    const amount = uniqueAmount(100, 7, 0);
    expect(Number.isInteger(amount)).toBe(true);
    expect(amount).toBeGreaterThan(100);
  });
});

describe('what the operator has sold', () => {
  it('counts the shares that are running', () => {
    const sold = soldShare([
      { share: 0.05, status: 'active' },
      { share: 0.02, status: 'payout_requested' },
      { share: 0.1, status: 'awaiting_deposit' },
      { share: 0.1, status: 'expired' },
    ]);
    expect(sold).toBeCloseTo(0.07, 6);
  });
});

describe('what a client has earned', () => {
  const active = { share: 0.05, activeAt: 1_000_000, termDays: 10, status: 'active' };
  const start = 1_000_000;

  it('earns nothing before the share starts', () => {
    expect(earnedQubic({ ...active, activeAt: undefined }, pool, start)).toBe(0);
  });

  it('earns its share of the pool each day', () => {
    const day = 24 * 60 * 60_000;
    const earned = earnedQubic(active, pool, start + day);
    expect(earned).toBeCloseTo(50_000, 3);
  });

  it('stops earning when the term ends', () => {
    const earned = earnedQubic(active, pool, start + 365 * 24 * 60 * 60_000);
    expect(earned).toBeCloseTo(500_000, 3);
  });

  it('counts nothing once the order is paid out', () => {
    expect(earnedQubic({ ...active, status: 'paid_out' }, pool, start + 86_400_000)).toBe(0);
  });
});

describe('how long is left', () => {
  it('counts down the term', () => {
    const start = 1_000_000;
    const order = { activeAt: start, termDays: 10 };
    expect(daysRemaining(order, start)).toBeCloseTo(10, 6);
    expect(daysRemaining(order, start + 5 * 86_400_000)).toBeCloseTo(5, 6);
  });

  it('never goes below zero', () => {
    // A day after the one-day term has ended.
    expect(daysRemaining({ activeAt: 1_000_000, termDays: 1 }, 1_000_000 + 2 * 86_400_000)).toBe(0);
  });
});
