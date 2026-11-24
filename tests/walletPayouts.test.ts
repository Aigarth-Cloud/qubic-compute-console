import { describe, expect, it } from 'vitest';

import { summariseWalletPayouts } from '@/lib/profitability';
import type { WalletPayoutEntry } from '@/lib/types';

/**
 * Payouts are the settled money: what the pool has actually paid out for
 * epochs that have finished, as opposed to the live estimate of what the
 * running epoch has earned.
 */
describe('summariseWalletPayouts', () => {
  it('adds up what the pool has paid out', () => {
    const rows: WalletPayoutEntry[] = [
      { epoch: 236, type: 'PPLNS', sols: 900, amount: 1_000_000 },
      { epoch: 237, type: 'PPLNS', sols: 151, amount: 250_000 },
    ];
    const summary = summariseWalletPayouts({ rows, qubicPriceUsd: 4e-7 });
    expect(summary.qubic).toBe(1_250_000);
    expect(summary.usd).toBeCloseTo(0.5, 6);
    expect(summary.sols).toBe(1051);
    expect(summary.epochs).toBe(2);
    expect(summary.pendingEpochs).toEqual([]);
  });

  it('counts an epoch the pool has not valued as pending, not as nothing', () => {
    // The pool publishes the SOL count for an epoch and values it later, so
    // the amount sits at zero for a while. That is not a lost payout.
    const rows: WalletPayoutEntry[] = [{ epoch: 237, type: 'PPLNS', sols: 151, amount: 0 }];
    const summary = summariseWalletPayouts({ rows, qubicPriceUsd: 4e-7 });
    expect(summary.qubic).toBe(0);
    expect(summary.sols).toBe(151);
    expect(summary.epochs).toBe(1);
    expect(summary.pendingEpochs).toEqual([237]);
  });

  it('sorts the rows oldest first', () => {
    const rows: WalletPayoutEntry[] = [
      { epoch: 237, type: 'SOLO', sols: 1, amount: 10 },
      { epoch: 236, type: 'PPLNS', sols: 2, amount: 20 },
      { epoch: 237, type: 'PPLNS', sols: 3, amount: 30 },
    ];
    const summary = summariseWalletPayouts({ rows });
    expect(summary.rows.map((r) => `${r.epoch}:${r.type}`)).toEqual([
      '236:PPLNS',
      '237:PPLNS',
      '237:SOLO',
    ]);
  });

  it('says nothing has been published when there are no rows', () => {
    const summary = summariseWalletPayouts({});
    expect(summary.qubic).toBe(0);
    expect(summary.usd).toBe(0);
    expect(summary.sols).toBe(0);
    expect(summary.epochs).toBe(0);
    expect(summary.pendingEpochs).toEqual([]);
    expect(summary.rows).toEqual([]);
  });
});
