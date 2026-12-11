import { describe, expect, it } from 'vitest';

import {
  describeMode,
  detectModeFromLogLines,
  parseModeFromConfig,
  parseModeFromLog,
} from '@/lib/miner/mode';
import type { MinerLogLine } from '@/lib/types';

/**
 * The console has to know which pool a rig is really on.
 *
 * The record says which pool the rig was put on. The machine says which pool
 * it is on, and the two can differ - a switch that did not take leaves the
 * rig mining where it was while the record describes the new pool. These
 * helpers are the read-back that makes the difference visible.
 */
describe('reading the pool a miner is on', () => {
  it('reads the pool out of the client settings file', () => {
    const pplns = JSON.stringify({
      pool: { url: 'wss://pplns.jtskxpool.ai/ws/', pps: true },
    });
    const solo = JSON.stringify({
      pool: { url: 'wss://solo.jtskxpool.ai/ws/', pps: false },
    });

    expect(parseModeFromConfig(pplns)).toBe('pplns');
    expect(parseModeFromConfig(solo)).toBe('solo');
    expect(parseModeFromConfig(JSON.stringify({ ClientSettings: { poolAddress: 'wss://wps.qubic.li/ws', pps: true } }))).toBe('qli');
  });

  it('reads nothing out of a file that is missing or broken', () => {
    // A client that rejected its arguments writes no file at all, and that is
    // exactly the case worth noticing rather than guessing at.
    expect(parseModeFromConfig('')).toBeUndefined();
    expect(parseModeFromConfig('{ "pool": ')).toBeUndefined();
    expect(parseModeFromConfig('{}')).toBeUndefined();
  });

  it('reads the pool out of the client counter', () => {
    const log = [
      'QUBJETSKI 2026-11-07 20:31:00.000 [INFO]  E:238 | SOLS: 115/115 (R:0) | [CUDA] 1.47k it/s',
      'QUBJETSKI 2026-11-07 20:36:00.000 [INFO]  E:238 | SHARES: 137/137 (R:0) | [CUDA] 1.47k it/s',
    ].join('\n');

    expect(parseModeFromLog(log)).toBe('pplns');
  });

  it('reads the last counter line, not the first', () => {
    // The log holds the whole history of the pools a rig has been on, and the
    // pool it is on now is the one it last counted on.
    const log = ['E:238 | SHARES: 137/137 (R:0)', 'E:238 | SOLS: 4/4 (R:0)'].join('\n');

    expect(parseModeFromLog(log)).toBe('solo');
  });

  it('reads the pool out of lines the console has already parsed', () => {
    const lines: MinerLogLine[] = [
      { t: 1, text: 'E:238 | SHARES: 137/137 (R:0)', level: 'info' },
      { t: 2, text: 'E:238 | SOLS: 4/4 (R:0)', level: 'info' },
    ];

    expect(detectModeFromLogLines(lines)).toBe('solo');
  });

  it('has no mode when the log says nothing about a pool', () => {
    const failure = 'QUBJETSKI 2026-11-07 20:31:00.000 [ERROR] wallet is required';

    expect(parseModeFromLog(failure)).toBeUndefined();
    expect(detectModeFromLogLines([])).toBeUndefined();
  });

  it('names a mode the way the pool does', () => {
    expect(describeMode('solo')).toBe('solo');
    expect(describeMode('pplns')).toBe('PPLNS');
  });
});
