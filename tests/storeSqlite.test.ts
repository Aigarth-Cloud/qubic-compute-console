import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import type { AppState } from '@/lib/types';

/**
 * The store moved from one JSON document to a SQLite database. The move has to
 * be exact: this is the fleet - six rentals, their miners, the encrypted token
 * and the event log. Losing any of it means re-renting machines or losing the
 * wallet.
 */
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qrc-sqlite-'));
process.env.QRC_DATA_DIR = dataDir;

const { readStateFromDatabase, saveStateToDatabase, closeDatabase } = await import(
  '@/lib/store/database'
);

const JSON_FILE = path.join(dataDir, 'state.json');
const DB_FILE = path.join(dataDir, 'state.db');
const HOST_KEY_FILE = path.join(dataDir, 'ssh-host-keys.json');

/**
 * The pinned host keys, written before the database is opened so the
 * migration can pick them up.
 */
const PINNED_HOST_KEYS = {
  'n1.us.clorecloud.net:1746': 'SHA256:iThDGsJ8NVszZbZ3ejA6iajyOaAbc10GxI1IfOkl/rk',
  '178.156.156.94:1243': 'SHA256:unB09k8NUEOmAdleT0skPnIXLZUErkwk+EyVCwBIiQU',
};
fs.writeFileSync(HOST_KEY_FILE, JSON.stringify(PINNED_HOST_KEYS), 'utf8');

/** A state with one of everything, so a round trip touches every table. */
function sampleState(): AppState {
  return {
    version: 1,
    settings: {
      currency: 'USD-Blockchain',
      image: 'ubuntu:22.04',
      workerAliasPrefix: 'qrc',
      pollIntervalMs: 30_000,
      autoDeployMiner: true,
      autoTerminateUnprofitable: false,
      minProfitUsdPerDay: 0,
      stopMinerOnExpiry: true,
      pinHostKeys: true,
      clientApp: {
        enabled: false,
        depositAddresses: { qubic: 'PWNOUT' },
        spendCapUsdPerDay: 0,
        markupPct: 40,
        minDepositUsd: 5,
        maxDepositUsd: 5000,
        depositExpiryMs: 86_400_000,
        terms: [7, 30, 90],
        shares: [1, 2, 5, 10],
      },
      createdAt: 1_793_800_000_000,
      updatedAt: 1_793_800_000_000,
      cloreApiKey: 'v1:abc:def:ghi',
      qubicWallet: 'PWNOUT',
    },
    sessions: [
      {
        id: 2408889,
        serverId: 34826,
        status: 'active',
        label: 'RTX 2070',
        type: 'on-demand',
        currency: 'USD-Blockchain',
        pricePerDay: 1.7,
        pricePerDayUsd: 1.7,
        createdAt: 1_793_900_000_000,
        termStart: 1_793_900_000_000,
        termEnd: 1_793_900_000_000 + 720 * 3_600_000,
        ssh: { host: 'n1.msk.cloreai.ru', port: 1339, user: 'root' },
      },
    ],
    workers: [
      {
        id: 'w_2408889',
        orderId: 2408889,
        alias: 'qrc-2408889',
        status: 'running',
        mode: 'pplns',
        containerName: 'qubic-jetski-qrc-2408889',
        image: 'ubuntu:22.04',
        useGpu: true,
        useCpu: true,
        poolSol: 92,
        hashRate: 8314,
        hashRatePeak: 8393,
        environment: {
          dockerPresent: false,
          gpuPresent: true,
          gpus: [],
          cpuCount: 32,
          avx512: false,
          avx512vnni: false,
          avx2: true,
          gpuRuntimeAvailable: false,
          cudaLibraryPresent: true,
        },
      },
    ],
    snapshots: [
      {
        t: 1_793_900_000_000,
        orderId: 2408889,
        costUsd: 1.7,
        revenueUsd: 2.5,
        sol: 10,
        hashRate: 8314,
      },
    ],
    events: [
      {
        id: 'ev_1',
        t: 1_793_900_000_000,
        severity: 'info',
        scope: 'engine',
        message: 'Order created',
      },
    ],
    solRewardTable: {
      '237:PPLNS': {
        epoch: 237,
        type: 'PPLNS',
        qubicPerSol: 998.48,
        samples: 12,
        updatedAt: 1_793_900_000_000,
      },
    },
    liveRewardRates: {
      '238:PPLNS': { epoch: 238, type: 'PPLNS', qubicPerSol: 6523.91, updatedAt: 1_793_900_000_000 },
    },
    poolWalletGains: {
      '238': {
        epoch: 238,
        gainsUsd: 134.29,
        qubic: 348_635_316.4,
        updatedAt: 1_793_900_000_000,
      },
    },
    walletPayouts: [
      { epoch: 237, type: 'PPLNS', sols: 151, amount: 250_000 },
    ],
    clientOrders: [
      {
        id: 'co_1',
        code: 'QRC-1',
        chain: 'qubic',
        currency: 'QUBIC',
        amount: 10,
        amountUsd: 5,
        share: 0.05,
        costUsdPerDay: 2,
        termDays: 7,
        depositAddress: 'PWNOUT',
        createdAt: 1_793_900_000_000,
        status: 'awaiting_deposit',
        amountToSend: 10,
        expiresAt: 1_793_900_000_000 + 86_400_000,
      },
    ],
    packages: [
      {
        id: 'openmm-md',
        name: 'OpenMM Molecular Dynamics',
        summary: 'Molecular dynamics only, on the GPU.',
        status: 'available',
        requirements: {
          requiresGpu: true,
          minVramMiB: 6144,
          minCores: 4,
          minRamGiB: 8,
          minComputeCap: 6.1,
        },
        engines: ['openmm'],
        priceUsdPerHour: 3,
        createdAt: 1_793_900_000_000,
        updatedAt: 1_793_900_000_000,
      },
    ],
    deployments: [
      {
        id: 'dep_openmm-md_2408889',
        packageId: 'openmm-md',
        orderId: 2408889,
        status: 'running',
        deployedAt: 1_793_900_000_000,
        checkedAt: 1_793_900_000_000,
      },
    ],
  };
}

afterAll(() => {
  closeDatabase();
});

describe('the SQLite store', () => {
  it('migrates an existing JSON state and keeps the old file as a backup', () => {
    fs.writeFileSync(JSON_FILE, JSON.stringify(sampleState()), 'utf8');

    const state = readStateFromDatabase();

    expect(fs.existsSync(DB_FILE)).toBe(true);
    expect(state.sessions).toHaveLength(1);
    expect(state.sessions[0].id).toBe(2408889);
    expect(state.sessions[0].ssh?.port).toBe(1339);
    expect(state.workers[0].alias).toBe('qrc-2408889');
    expect(state.events[0].message).toBe('Order created');
    expect(state.settings.cloreApiKey).toBe('v1:abc:def:ghi');
    expect(state.settings.clientApp.depositAddresses.qubic).toBe('PWNOUT');
    expect(state.solRewardTable['237:PPLNS'].qubicPerSol).toBeCloseTo(998.48, 2);
    expect(state.liveRewardRates['238:PPLNS'].qubicPerSol).toBeCloseTo(6523.91, 2);
    expect(state.poolWalletGains['238'].gainsUsd).toBeCloseTo(134.29, 2);

    // The JSON file is renamed, not deleted: it is the only copy of the state
    // that existed before this change.
    const backups = fs.readdirSync(dataDir).filter((f) => f.startsWith('state.json.migrated-'));
    expect(backups).toHaveLength(1);
    expect(fs.existsSync(JSON_FILE)).toBe(false);
  });

  it('round-trips every collection', () => {
    const state = sampleState();
    saveStateToDatabase(state);
    const read = readStateFromDatabase();

    expect(read.sessions).toEqual(state.sessions);
    expect(read.workers).toEqual(state.workers);
    expect(read.events).toEqual(state.events);
    expect(read.snapshots).toEqual(state.snapshots);
    expect(read.clientOrders).toEqual(state.clientOrders);
    expect(read.packages).toEqual(state.packages);
    expect(read.deployments).toEqual(state.deployments);
    expect(read.solRewardTable).toEqual(state.solRewardTable);
    expect(read.liveRewardRates).toEqual(state.liveRewardRates);
    expect(read.poolWalletGains).toEqual(state.poolWalletGains);
    expect(read.walletPayouts).toEqual(state.walletPayouts);
    expect(read.settings.cloreApiKey).toBe('v1:abc:def:ghi');
    expect(read.settings.clientApp.terms).toEqual([7, 30, 90]);
  });

  it('removes a row that is no longer in the state', () => {
    const state = sampleState();
    saveStateToDatabase(state);
    state.workers = [];
    saveStateToDatabase(state);

    expect(readStateFromDatabase().workers).toEqual([]);
  });

  it('updates a row that changed', () => {
    const state = sampleState();
    saveStateToDatabase(state);
    state.workers[0].status = 'stopped';
    state.workers[0].hashRate = 0;
    saveStateToDatabase(state);

    const worker = readStateFromDatabase().workers[0];
    expect(worker.status).toBe('stopped');
    expect(worker.hashRate).toBe(0);
  });

  it('keeps the pinned host keys with the rest of the state', async () => {
    const { readHostKeys, writeHostKeys } = await import('@/lib/store/database');

    // The keys pinned before the move are in the database, not lost with the
    // file. Losing them would not break anything visibly - the next
    // connection would simply pin whatever the machine offered - but it would
    // throw away the protection for every machine the operator has ever
    // connected to.
    expect(readHostKeys()).toEqual(PINNED_HOST_KEYS);

    writeHostKeys({ 'host:22': 'SHA256:abc', 'other:22': 'SHA256:def' });
    expect(readHostKeys()).toEqual({ 'host:22': 'SHA256:abc', 'other:22': 'SHA256:def' });

    writeHostKeys({ 'host:22': 'SHA256:xyz' });
    expect(readHostKeys()).toEqual({ 'host:22': 'SHA256:xyz' });
  });
});
