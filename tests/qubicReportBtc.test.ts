import { describe, expect, it } from 'vitest';
import { parseReportBtc } from '../src/lib/trading/qubicReportBtc';

const HOUR = 3_600_000;
const current = Date.UTC(2026, 11, 14, 17);
const now = current + 20 * 60_000;
const fixture = () => ({
  status: 'live', stale: false, fetched_at: Math.floor(now / 1000),
  epoch: { epoch: 243 },
  task: { base_hour: 100, base_at: current / 1000 },
  oracle: { next_hour: 101, next_at: (current + HOUR) / 1000 },
  call: {
    running: { hour: 101, call: 1, made_at: (current - 45 * 60_000) / 1000 },
    upcoming: { hour: 102, call: 0, made_at: (current + 15 * 60_000) / 1000 },
  },
  stats: { h24: { calls: 20, hits: 12, rate: .6, baselines: { always_up: .55, repeat_last: .5 } },
    epoch: { calls: 80, hits: 42, rate: .525, baselines: { always_up: .5 } } },
});

describe('Qubic Report BTC comparison', () => {
  it('aligns report closing-hour IDs to the preceding Maria candle and keeps source timestamps', () => {
    const result = parseReportBtc(fixture(), now);
    expect(result.running).toEqual({ startAt: current, side: 'up', madeAt: current - 45 * 60_000 });
    expect(result.upcoming).toEqual({ startAt: current + HOUR, side: 'down', madeAt: current + 15 * 60_000 });
    expect(result.last24).toEqual({ calls: 20, hits: 12, rate: .6, alwaysUp: .55, repeatLast: .5 });
  });

  it('does not show a call that was made after its hour opened', () => {
    const raw = fixture();
    raw.call.running.made_at = (current + 60_000) / 1000;
    expect(parseReportBtc(raw, now).running).toBeNull();
  });

  it('refuses stale or inconsistent oracle timing', () => {
    const old = fixture();
    old.fetched_at -= 10 * 60;
    expect(() => parseReportBtc(old, now)).toThrow(/timing/);
    const shifted = fixture();
    shifted.oracle.next_at += 3600;
    expect(() => parseReportBtc(shifted, now)).toThrow(/timing/);
  });
});
