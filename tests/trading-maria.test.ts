import { describe, expect, it } from 'vitest';
import { assessMariaTicket, parseMariaAccuracy, parseMariaCall, parseMariaConfidence, parseMariaHistory } from '../src/lib/trading/maria';

const hour = Date.UTC(2026, 11, 10, 19);
const now = hour + 90_000;
const row = { hour: hour / 1000, side: 'up', sealedAt: new Date(hour + 70_000).toISOString(), seal: 'a'.repeat(64), epoch: 243 };
const feed = (current: unknown) => ({ ok: true, chain: { ok: true }, hours: [current] });
const market = { slug: `btc-updown-1h-${hour / 1000}`, active: true, closed: false, acceptingOrders: true, negRisk: false,
  endDate: new Date(hour + 3_600_000).toISOString(), outcomes: '["Up","Down"]', clobTokenIds: JSON.stringify(['1'.repeat(70), '2'.repeat(70)]), orderMinSize: 5 };

describe('Maria hourly ticket', () => {
  it('accepts only the current sealed call, never a future or changed-hour call', () => {
    const call = parseMariaCall(feed(row), now);
    expect(call?.side).toBe('up');
    expect(parseMariaCall(feed(row), hour - 1)).toBeNull();
    expect(() => parseMariaCall(feed({ ...row, sealedAt: new Date(now + 1).toISOString() }), now)).toThrow(/seal/);
    expect(() => parseMariaCall(feed({ ...row, side: 'maybe' }), now)).toThrow(/side/);
  });

  it('keeps the ten percent cap including fees and respects Polymarket minimum shares', () => {
    const call = parseMariaCall(feed(row), now)!;
    const affordable = assessMariaTicket(call, market, { price: '0.49' }, now);
    expect(affordable.ready).toBe(true);
    expect(affordable.stakeCap).toBe(5);
    expect(affordable.estimatedCost).toBeLessThanOrEqual(5);
    expect(affordable.tokenId).toBe('1'.repeat(70));
    const thinBook = assessMariaTicket(call, market, { price: .49, bid: .47, size: 5 }, now);
    expect(thinBook.ready).toBe(true);
    expect(thinBook.shares).toBe(5);
    expect(thinBook.estimatedCost).toBeLessThan(affordable.estimatedCost!);
    const tooSmall = assessMariaTicket(call, market, { price: '0.95' }, now, 40);
    expect(tooSmall.ready).toBe(false);
    expect(tooSmall.reason).toMatch(/minimum/);
    expect(assessMariaTicket(call, { ...market, endDate: new Date(hour + 2 * 3_600_000).toISOString() }, { price: '0.49' }, now).ready).toBe(false);
    expect(assessMariaTicket(call, { ...market, negRisk: true }, { price: '0.49' }, now).ready).toBe(false);
    expect(assessMariaTicket(call, market, { price: '0.49' }, hour + 6 * 60_000).ready).toBe(true);
    expect(assessMariaTicket(call, market, { price: '0.49' }, hour + 3_600_000 - 30_000).ready).toBe(false);
  });

  it('never makes a ticket for a skip call', () => {
    const call = parseMariaCall(feed({ ...row, side: 'skip' }), now)!;
    expect(assessMariaTicket(call, market, { price: '0.4' }, now).ready).toBe(false);
  });

  it('maps settled source results to the sealed hour without marking an open candle', () => {
    const prior = { ...row, hour: (hour - 3_600_000) / 1000, sealedAt: new Date(hour - 3_600_000 + 70_000).toISOString(), side: 'down', went: 'up', open: 100, close: 101, hit: false };
    const open = { ...row, went: 'up', open: 100, close: 101, hit: true };
    const history = parseMariaHistory({ ok: true, chain: { ok: true }, hours: [prior, open] }, now);
    expect(history.map(call => call.hour)).toEqual([hour, hour - 3_600_000]);
    expect(history[0].hit).toBeNull();
    expect(history[1]).toMatchObject({ side: 'down', went: 'up', hit: false, open: 100, close: 101 });
  });

  it('uses the source scored counts for accuracy, excluding training from the denominator', () => {
    const accuracy = parseMariaAccuracy({ ok: true, chain: { ok: true }, reset: { at: hour / 1000 }, stats: { checked: 30, hits: 17, last24: { checked: 23, hits: 12 } } });
    expect(accuracy).toMatchObject({ checked: 30, hits: 17, rate: 17 / 30 * 100, last24Checked: 23, last24Hits: 12, resetAt: hour });
    expect(parseMariaAccuracy({ ok: true, chain: { ok: true }, reset: { at: hour / 1000 }, stats: { checked: 2, hits: 3, last24: { checked: 1, hits: 1 } } })).toBeNull();
  });

  it('rates the published model record and colony alignment without treating it as win probability', () => {
    const call = parseMariaCall(feed(row), now)!;
    const aligned = feed({ ...row, net: 'colony 390 up / 210 down (65.0%) of 600 qualified; the call is the answer of the most accurate of the last 24 hours: MODEL, 20 of 24 right, its answer up;' });
    expect(parseMariaConfidence(aligned, call)).toMatchObject({ level: 'high', modelHits: 20, modelChecked: 24, colonyAgree: true, colonyShare: 65 });
    const split = feed({ ...row, net: 'colony 210 up / 390 down (65.0%) of 600 qualified; the call is the answer of the most accurate of the last 24 hours: MODEL, 20 of 24 right, its answer up;' });
    expect(parseMariaConfidence(split, call)?.level).toBe('low');
    expect(parseMariaConfidence(feed({ ...row, net: 'colony 390 up / 210 down; 20 of 24 right, its answer down' }), call)).toBeNull();
  });
});
