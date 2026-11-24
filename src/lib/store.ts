import fs from 'node:fs';

import {
  DEFAULT_CURRENCY,
  DEFAULT_IMAGE,
  DEFAULT_POLL_INTERVAL_MS,
  MAX_EVENTS,
  MAX_SNAPSHOTS,
  STATE_DB_FILE,
} from './config';
import {
  readStateFromDatabase,
  saveStateToDatabase,
} from './store/database';
import { defaultClientAppSettings } from './app/types';
import type { AppSettings, AppState, EngineEvent } from './types';
import { defaultEvolutionLab } from './evolution/state';

/**
 * Local persistence.
 *
 * The state lives in a SQLite database (see `store/database.ts`). The shape
 * of `AppState` has not changed - everything still goes through `readState` /
 * `mutateState`, and the callers see the same plain object they always did.
 * What changed is the storage underneath: writes are transactional, only the
 * rows that changed are touched, and the data can be queried without loading
 * all of it.
 *
 * There is no native database dependency - `node:sqlite` is part of Node
 * itself - so `npm install` can never fail on a missing build toolchain,
 * which matters for the "one command to first run" requirement.
 */

const STATE_VERSION = 1;

/**
 * The store cache lives on `globalThis` on purpose.
 *
 * Next.js compiles `instrumentation.js` and the API routes into separate
 * webpack bundles. A plain module-level cache would give each bundle its own
 * copy of the state, so the monitoring engine could write a snapshot that the
 * dashboard never sees - and, worse, the two copies would overwrite each
 * other's file. Keying the cache off `globalThis` makes one store per
 * process, which is what a single local console wants.
 */
type GlobalWithStore = typeof globalThis & {
  __qrcStore?: {
    cache: AppState | null;
    listeners: Set<(state: AppState) => void>;
    writeScheduled: boolean;
    dirty: boolean;
    databaseMtimeMs: number;
  };
};

const globalStore = globalThis as GlobalWithStore;

const registry: NonNullable<GlobalWithStore['__qrcStore']> = (globalStore.__qrcStore ??=
  {
    cache: null,
    listeners: new Set(),
    writeScheduled: false,
    dirty: false,
    databaseMtimeMs: 0,
  });

export function defaultSettings(): AppSettings {
  const now = Date.now();
  return {
    currency: DEFAULT_CURRENCY,
    image: DEFAULT_IMAGE,
    workerAliasPrefix: 'qrc',
    pollIntervalMs: DEFAULT_POLL_INTERVAL_MS,
    autoDeployMiner: false,
    miningMode: 'cpu',
    autoTerminateUnprofitable: false,
    minProfitUsdPerDay: 0,
    stopMinerOnExpiry: true,
    pinHostKeys: true,
    clientApp: defaultClientAppSettings(),
    createdAt: now,
    updatedAt: now,
  };
}

function emptyState(): AppState {
  return {
    version: STATE_VERSION,
    settings: defaultSettings(),
    sessions: [],
    workers: [],
    snapshots: [],
    events: [],
    solRewardTable: {},
    liveRewardRates: {},
    poolWalletGains: {},
    walletPayouts: [],
    clientOrders: [],
    packages: [],
    deployments: [],
    evolutionLab: defaultEvolutionLab(),
  };
}

/**
 * Read the state.
 *
 * The in-memory cache is kept because the engine mutates the state on every
 * cycle and the dashboard reads it on every request. The database is the
 * authority; the cache is what the caller works with.
 */
export function readState(): AppState {
  // Core and Advanced are separate Next processes but deliberately share one
  // SQLite state file. Reload a cached state when the other surface writes it;
  // otherwise one port can show a deployment as running while the other still
  // has an older stopped/failed copy in memory.
  if (registry.cache) {
    try {
      const mtimeMs = fs.statSync(STATE_DB_FILE).mtimeMs;
      if (mtimeMs <= registry.databaseMtimeMs) return registry.cache;
    } catch {
      return registry.cache;
    }
  }
  try {
    registry.cache = readStateFromDatabase();
    try {
      registry.databaseMtimeMs = fs.statSync(STATE_DB_FILE).mtimeMs;
    } catch {
      registry.databaseMtimeMs = 0;
    }
    return registry.cache;
  } catch (error) {
    // A broken database must not brick the console. Keep a copy so the
    // operator can inspect it, and continue with defaults.
    console.error('[store] failed to read the state, starting fresh:', error);
  }
  registry.cache = emptyState();
  registry.databaseMtimeMs = 0;
  return registry.cache;
}

function persistNow(): void {
  if (!registry.cache) return;
  try {
    saveStateToDatabase(registry.cache);
    registry.dirty = false;
  } catch (error) {
    console.error('[store] failed to persist state:', error);
  }
}

function schedulePersist(): void {
  registry.dirty = true;
  if (registry.writeScheduled) return;
  registry.writeScheduled = true;
  // Coalesce bursts of mutations into one write.
  setTimeout(() => {
    registry.writeScheduled = false;
    if (registry.dirty) persistNow();
  }, 120);
}

/**
 * Apply a mutation to the state and persist it.
 * The callback receives a mutable draft; return value is ignored.
 */
export function mutateState<T>(fn: (state: AppState) => T): T {
  const state = readState();
  const result = fn(state);
  schedulePersist();
  emit();
  return result;
}

/** Subscribe to state changes (used to push updates to the UI). */
export function subscribe(listener: (state: AppState) => void): () => void {
  registry.listeners.add(listener);
  return () => registry.listeners.delete(listener);
}

function emit(): void {
  const state = readState();
  for (const listener of registry.listeners) {
    try {
      listener(state);
    } catch (error) {
      console.error('[store] listener failed:', error);
    }
  }
}

/** Force an immediate write (used before shutdown). */
export function flush(): void {
  if (registry.dirty) persistNow();
}

/* ------------------------------------------------------------------ */
/* Event log                                                            */
/* ------------------------------------------------------------------ */

let eventCounter = 0;

export function pushEvent(
  event: Omit<EngineEvent, 'id' | 't'> & { t?: number },
): EngineEvent {
  return mutateState((state) => {
    const full: EngineEvent = {
      ...event,
      id: `ev_${Date.now().toString(36)}_${(eventCounter++).toString(36)}`,
      t: event.t ?? Date.now(),
    };
    state.events.push(full);
    if (state.events.length > MAX_EVENTS) {
      state.events.splice(0, state.events.length - MAX_EVENTS);
    }
    return full;
  });
}

export function trimSnapshots(state: AppState): void {
  if (state.snapshots.length > MAX_SNAPSHOTS) {
    state.snapshots.splice(0, state.snapshots.length - MAX_SNAPSHOTS);
  }
}

/** Test helper: drop the in-memory cache so the next read hits disk. */
export function __resetStoreCache(): void {
  registry.cache = null;
}
