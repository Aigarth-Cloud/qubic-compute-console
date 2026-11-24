import { describe, expect, it } from 'vitest';

import { epochDailyRate } from '@/lib/profitability';

describe('epochDailyRate', () => {
  it('scales the pool figure up by how much of the epoch is left', () => {
    // The pool's own figure for a wallet on 2026-11-05: $91.67 at 17.3% of a
    // seven-day epoch. That is 29.06 hours of earnings, so the daily rate is
    // 91.67 / 29.06 * 24 = $75.70.
    const rate = epochDailyRate({
      poolEstimatedGainsUsd: 91.67,
      epochProgress: 0.173,
      epochHours: 168,
    });
    expect(rate).toBeCloseTo(75.7, 1);
  });

  it('takes only the running fleet\'s share of the wallet', () => {
    // The wallet's figure covers rigs that have since been cancelled. Their
    // earnings are banked, but they cannot earn again, so the rate that
    // matters is the running fleet's part of it.
    const whole = epochDailyRate({
      poolEstimatedGainsUsd: 91.67,
      epochProgress: 0.173,
      epochHours: 168,
    });
    const fleet = epochDailyRate({
      poolEstimatedGainsUsd: 91.67,
      epochProgress: 0.173,
      fleetShare: 0.5464,
      epochHours: 168,
    });
    expect(fleet).toBeCloseTo(whole * 0.5464, 2);
  });

  it('never claims more than the whole wallet', () => {
    const rate = epochDailyRate({
      poolEstimatedGainsUsd: 91.67,
      epochProgress: 0.173,
      fleetShare: 1.4,
      epochHours: 168,
    });
    expect(rate).toBeCloseTo(75.7, 1);
  });

  it('gives nothing when the pool has not published a progress figure', () => {
    expect(
      epochDailyRate({ poolEstimatedGainsUsd: 91.67, epochHours: 168 }),
    ).toBe(0);
  });

  it('gives nothing when the epoch has not started', () => {
    expect(
      epochDailyRate({ poolEstimatedGainsUsd: 91.67, epochProgress: 0, epochHours: 168 }),
    ).toBe(0);
  });

  it('scales with the epoch length', () => {
    const sevenDays = epochDailyRate({
      poolEstimatedGainsUsd: 91.67,
      epochProgress: 0.5,
      epochHours: 168,
    });
    const oneDay = epochDailyRate({
      poolEstimatedGainsUsd: 91.67,
      epochProgress: 0.5,
      epochHours: 24,
    });
    // Half of a seven-day epoch is 3.5 days of earnings, so the daily rate
    // is a third of what half of a one-day epoch would imply.
    expect(oneDay / sevenDays).toBeCloseTo(7, 5);
  });
});
