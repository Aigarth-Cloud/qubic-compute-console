import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrc-trading-'));
const original = process.env.QRC_DATA_DIR;
beforeAll(() => { process.env.QRC_DATA_DIR = dir; });
afterAll(async () => { (await import('../src/lib/trading/store')).closeTradingStore(); if (original === undefined) delete process.env.QRC_DATA_DIR; else process.env.QRC_DATA_DIR = original; fs.rmSync(dir, { recursive: true, force: true }); });

/**
 * These two tests do real SQLite work and reload the module to prove the
 * paper account survives a restart. On a loaded machine the file-level lock
 * and the module re-transform together take longer than the default five
 * second bound, so the bound is set explicitly. The assertions are unchanged.
 */
const SQLITE_TIMEOUT_MS = 30_000;

describe('paper account persistence and signal deduplication', () => {
  it('keeps the initial balance and first observation across module reloads', async () => {
    vi.resetModules();
    const first = await import('../src/lib/trading/store');
    expect(first.readTradingState().bankroll).toBe(100);
    const signal = { id: 'relay:42', source: 'test', direction: 'LONG' as const, targetAt: 200_000, publishedAt: 100_000, firstSeenAt: 150_000, verified: false, decision: 'Unverified', raw: '{}' };
    expect(first.recordSignal(signal)).toBe(true);
    expect(first.recordSignal({ ...signal, direction: 'SHORT', firstSeenAt: 180_000 })).toBe(false);
    expect(first.readTradingState().lastError).toMatch(/changed after first observation/);
    first.closeTradingStore();
    vi.resetModules();
    const again = await import('../src/lib/trading/store');
    expect(again.readTradingState().bankroll).toBe(100);
    expect(again.readTradingState().signals).toHaveLength(1);
    expect(again.readTradingState().signals[0].direction).toBe('LONG');
  }, SQLITE_TIMEOUT_MS);
  it('commits one paper entry and recovers it after restart', async () => {
    const store = await import('../src/lib/trading/store');
    const start = Date.UTC(2026, 10, 25, 12);
    store.setPaperSourcePolicy('reconstructed', start - 20 * 60_000);
    store.setTradingStatus('running');
    store.recordSignal({ id: 'qubic-report:200', source: 'https://report.qubic.tools/v1/btc', direction: 'LONG', targetAt: start + 3_600_000,
      publishedAt: start - 15 * 60_000, firstSeenAt: start - 10 * 60_000, verified: false,
      decision: 'Prospectively observed reconstructed call', raw: '{}' });
    const now = start + 20_000;
    const input = { now, marketAt: now, mark: 60_000, filters: { minQty: '0.001', stepSize: '0.001', minNotional: '50' }, minuteCandles: [] };
    store.runPaperCycle(input);
    const first = store.readTradingState().paper.position;
    expect(first?.quantity).toBe(0.001);
    store.closeTradingStore();
    vi.resetModules();
    const restarted = await import('../src/lib/trading/store');
    expect(restarted.readTradingState().paper.position?.id).toBe(first?.id);
    restarted.runPaperCycle({ ...input, now: now + 10_000, marketAt: now + 10_000 });
    expect(restarted.readTradingState().paper.position?.id).toBe(first?.id);
    expect(restarted.readTradingState().paper.processed).toContain('qubic-report:200');
  }, SQLITE_TIMEOUT_MS);
});
