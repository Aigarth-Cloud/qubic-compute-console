import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { beforeEach, describe, expect, it } from 'vitest';

/**
 * The store's job on load is to hand back a state the rest of the console can
 * trust. One thing it has to repair is Clore's timestamps: the API reports
 * them in seconds, and the console works in milliseconds.
 */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrc-store-'));
process.env.QRC_DATA_DIR = dataDir;

const { readState, __resetStoreCache } = await import('@/lib/store');
const { saveStateToDatabase } = await import('@/lib/store/database');

/**
 * Write a state into the database.
 *
 * The store used to keep its state in a JSON file that the test wrote
 * directly. It is a SQLite database now, and the JSON file is only read once,
 * when the database is first created - so the test writes the database.
 */
function writeState(raw: unknown): void {
  const base = {
    version: 1,
    settings: {},
    sessions: [],
    workers: [],
    snapshots: [],
    events: [],
    solRewardTable: {},
    liveRewardRates: {},
    clientOrders: [],
    packages: [],
    deployments: [],
  };
  saveStateToDatabase({ ...base, ...(raw as object) } as never);
  __resetStoreCache();
}

describe('store hydration', () => {
  beforeEach(() => {
    writeState({ version: 1, sessions: [], workers: [] });
  });

  /**
   * Regression: sessions written before the seconds-to-milliseconds
   * conversion kept their second-based term start. Reading that as
   * milliseconds put the rental's start in 1970, and the accrued cost of a
   * $2.89/day order came out as $59,940.
   */
  it('converts a second-based term start to milliseconds', () => {
    writeState({
      version: 1,
      sessions: [
        {
          id: 1,
          serverId: 2,
          status: 'cancelled',
          label: 'x',
          type: 'on-demand',
          currency: 'USD-Blockchain',
          pricePerDay: 2.89,
          pricePerDayUsd: 2.89,
          createdAt: 1_793_749_995_646,
          termStart: 1_793_749_994,
          termEnd: 1_797_349_994,
        },
      ],
    });

    const state = readState();
    expect(state.sessions[0].termStart).toBe(1_793_749_994_000);
    expect(state.sessions[0].termEnd).toBe(1_797_349_994_000);
  });

  it('leaves an already-converted term start alone', () => {
    writeState({
      version: 1,
      sessions: [
        {
          id: 1,
          serverId: 2,
          status: 'active',
          label: 'x',
          type: 'on-demand',
          currency: 'USD-Blockchain',
          pricePerDay: 2.19,
          pricePerDayUsd: 2.19,
          createdAt: 1_793_752_349_366,
          termStart: 1_793_752_347_000,
        },
      ],
    });

    const state = readState();
    expect(state.sessions[0].termStart).toBe(1_793_752_347_000);
  });

  it('does not invent a term start that was never set', () => {
    writeState({
      version: 1,
      sessions: [
        {
          id: 1,
          serverId: 2,
          status: 'pending',
          label: 'x',
          type: 'on-demand',
          currency: 'USD-Blockchain',
          pricePerDay: 2.19,
          pricePerDayUsd: 2.19,
          createdAt: 1_793_752_349_366,
        },
      ],
    });

    const state = readState();
    expect(state.sessions[0].termStart).toBeUndefined();
  });

  it('survives a state file with no sessions at all', () => {
    writeState({ version: 1 });
    const state = readState();
    expect(state.sessions).toEqual([]);
    expect(state.workers).toEqual([]);
  });

  /**
   * The console remembers the live QUBIC-per-share rate the pool published for
   * the running epoch, because the pool zeroes its VERIFIED tables whenever
   * its own upstream feed fails. A state file written before that field
   * existed must still load, and the remembered rate must survive a restart.
   */
  it('keeps the live reward rates and defaults them when missing', () => {
    writeState({ version: 1 });
    expect(readState().liveRewardRates).toEqual({});

    writeState({
      version: 1,
      liveRewardRates: {
        '237:PPLNS': { epoch: 237, type: 'PPLNS', qubicPerSol: 998.48, updatedAt: 1_793_794_000_000 },
      },
    });
    const state = readState();
    expect(state.liveRewardRates['237:PPLNS'].qubicPerSol).toBeCloseTo(998.48, 2);
    expect(state.liveRewardRates['237:PPLNS'].updatedAt).toBe(1_793_794_000_000);
  });

  /**
   * The console remembers what the pool said the whole wallet had earned in
   * each epoch, so the earnings banked in a finished epoch survive both a
   * restart and the epoch rollover. A state written before that field existed
   * must still load.
   */
  it('keeps the pool wallet figures and defaults them when missing', () => {
    writeState({ version: 1 });
    expect(readState().poolWalletGains).toEqual({});

    writeState({
      version: 1,
      poolWalletGains: {
        '238': { epoch: 238, gainsUsd: 134.29, qubic: 348_635_316.4, updatedAt: 1_793_794_000_000 },
      },
    });
    const state = readState();
    expect(state.poolWalletGains['238'].gainsUsd).toBeCloseTo(134.29, 2);
    expect(state.poolWalletGains['238'].qubic).toBeCloseTo(348_635_316.4, 1);
  });
});
