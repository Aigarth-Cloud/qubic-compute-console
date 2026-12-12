import { describe, expect, it } from 'vitest';
import { analyzeMariaEpoch } from '../src/lib/trading/mariaPatterns';
import type { MariaHistoryCall } from '../src/lib/trading/maria';

const resetAt = Date.UTC(2026, 11, 10, 12);
function call(offsetHours: number, side: MariaHistoryCall['side'], hit: boolean | null, epoch = 243): MariaHistoryCall {
  const hour = resetAt + offsetHours * 3_600_000;
  return { hour, side, hit, epoch, went: hit === null ? null : hit ? side === 'up' ? 'up' : 'down' : side === 'up' ? 'down' : 'up',
    sealedAt: hour + 60_000, seal: 'a'.repeat(64), source: 'test', open: hit === null ? null : 100, close: hit === null ? null : 101, pmWent: null };
}

describe('Maria epoch patterns', () => {
  it('counts all published directions but scores only settled post-training calls in the chosen local timezone', () => {
    const history = [call(1, 'up', true), call(24, 'up', true), call(30, 'down', false), call(26, 'skip', null), call(27, 'up', null), call(28, 'up', true, 242)];
    const result = analyzeMariaEpoch(history, 243, resetAt, 'America/La_Paz');
    expect(result).toMatchObject({ published: 5, up: 3, down: 1, skips: 1, scored: { calls: 2, hits: 1 }, bySide: [{ calls: 1, hits: 1 }, { calls: 1, hits: 0 }] });
    expect(result?.byLocalTime.map(group => [group.calls, group.hits])).toEqual([[0, 0], [1, 1], [1, 0], [0, 0]]);
  });

  it('does not select a leading time window from tiny groups', () => {
    expect(analyzeMariaEpoch([call(24, 'up', true)], 243, resetAt, 'UTC')?.leadingWindow).toBeNull();
    expect(analyzeMariaEpoch([call(24, 'up', true)], 243, null, 'UTC')).toBeNull();
  });
});
