import { describe, expect, it } from 'vitest';
import { assessForwardCall, sizePaperPosition } from '../src/lib/trading/risk';

const filters = { minQty: '0.001', stepSize: '0.001', minNotional: '50' };
describe('paper futures eligibility', () => {
  it('rejects the exchange minimum if it breaches the planned loss', () => {
    expect(sizePaperPosition({ equity: 100, available: 100, entry: 60_000, stop: 59_000, risk: 0.5, leverage: 2, feeRate: 0.0005, slippageRate: 0.0002, filters })).toBeNull();
  });
  it('respects risk, margin, leverage, and exchange steps', () => {
    const sized = sizePaperPosition({ equity: 100, available: 100, entry: 60_000, stop: 59_800, risk: 0.5, leverage: 2, feeRate: 0.0005, slippageRate: 0.0002, filters });
    expect(sized?.quantity).toBe(0.001);
    expect(sized!.plannedLoss).toBeLessThanOrEqual(0.5);
    expect(sized!.margin).toBeLessThanOrEqual(100);
  });
  it('does not admit a relay call without independent publication proof', () => {
    const call = { hour: 1, call: 1, made_at: 100 };
    expect(assessForwardCall(call, 200_000, 150_000, false)).toMatch(/not independently verified/);
    expect(assessForwardCall(call, 120_000, 150_000, true)).toMatch(/not pre-published/);
  });
});
