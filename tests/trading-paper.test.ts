import { describe, expect, it } from 'vitest';
import { advancePaper, initialPaperAccount } from '../src/lib/trading/paper';
import type { TradingSignal } from '../src/lib/trading/store';

const start = Date.UTC(2026, 10, 25, 12);
const signal: TradingSignal = { id: 'qubic-report:100', source: 'https://report.qubic.tools/v1/btc', direction: 'LONG', targetAt: start + 3_600_000,
  publishedAt: start - 3_300_000, firstSeenAt: start - 3_200_000, verified: false,
  decision: 'Prospectively observed reconstructed call', raw: '{}' };
const filters = { minQty: '0.001', stepSize: '0.001', minNotional: '50' };
function ready() { const a = initialPaperAccount(start - 4_000_000); a.sourcePolicy = 'reconstructed'; a.policyEnabledAt = start - 3_600_000; return a; }
function input(now: number) { return { now, mark: 60_000, marketAt: now, filters, minuteCandles: [], signal, status: 'running' as const }; }

describe('paper trade lifecycle', () => {
  it('only enters a prospectively observed call in the first minute, once', () => {
    expect(advancePaper(ready(), input(start - 1)).opened).toBeUndefined();
    const step = advancePaper(ready(), input(start + 20_000));
    expect(step.opened?.quantity).toBe(0.001);
    expect(step.opened?.stopPrice).toBeLessThan(step.opened!.entryPrice);
    expect(advancePaper(step.account, input(start + 30_000)).opened).toBeUndefined();
    const late = ready(); late.policyEnabledAt = start - 3_100_000;
    expect(advancePaper(late, input(start + 20_000)).opened).toBeUndefined();
  });
  it('blocks unverified official calls and missed windows', () => {
    expect(advancePaper(initialPaperAccount(start - 4_000_000), input(start + 20_000)).opened).toBeUndefined();
    expect(advancePaper(ready(), input(start + 90_000)).opened).toBeUndefined();
    expect(advancePaper(ready(), { ...input(start + 20_000), signal: { ...signal, firstSeenAt: start + 1 } }).opened).toBeUndefined();
    expect(advancePaper(ready(), { ...input(start + 20_000), signalAvailable: false }).opened).toBeUndefined();
  });
  it('settles the protective stop and cannot reopen after restart', () => {
    const entry = advancePaper(ready(), input(start + 20_000));
    const exit = advancePaper(entry.account, { ...input(start + 120_000), mark: 60_000,
      minuteCandles: [{ at: start + 60_000, open: 59_650, high: 59_800, low: 59_600, close: 59_700 }] });
    expect(exit.closed?.reason).toBe('stop');
    expect(exit.closed!.netPnl).toBeLessThan(0);
    expect(exit.account.position).toBeNull();
    expect(advancePaper(exit.account, input(start + 30_000)).opened).toBeUndefined();
  });
  it('uses the hourly boundary open for exit and records net costs', () => {
    const entry = advancePaper(ready(), input(start + 20_000));
    const exit = advancePaper(entry.account, { ...input(start + 3_600_100), mark: 60_300,
      minuteCandles: [{ at: start + 3_600_000, open: 60_300, high: 60_310, low: 60_290, close: 60_305 }] });
    expect(exit.closed?.reason).toBe('hourly');
    expect(exit.closed!.netPnl).toBeCloseTo(exit.account.cash - 100, 5);
  });
  it('charges estimated funding only when the position spans its boundary', () => {
    const entry = advancePaper(ready(), { ...input(start + 20_000), fundingAt: start + 3_600_000, fundingRate: 0.0001 });
    const exit = advancePaper(entry.account, { ...input(start + 3_600_100), mark: 60_100,
      minuteCandles: [{ at: start + 3_600_000, open: 60_100, high: 60_100, low: 60_100, close: 60_100 }] });
    expect(exit.closed?.fundingPaid).toBeGreaterThan(0);
    const early = advancePaper(entry.account, { ...input(start + 120_000), mark: 59_000 });
    expect(early.closed?.fundingPaid).toBe(0);
  });
  it('pauses on stale prices and drawdown', () => {
    expect(advancePaper(ready(), { ...input(start + 20_000), marketAt: start - 60_000 }).status).toBe('paused');
    const account = ready(); account.cash = 89;
    expect(advancePaper(account, input(start + 20_000)).status).toBe('paused');
  });
});
