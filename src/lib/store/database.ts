import fs from 'node:fs';

import { DATA_DIR, HOST_KEY_FILE, STATE_DB_FILE, STATE_JSON_FILE } from '../config';
import { defaultPackages } from '../cluster/catalogue';
import { defaultClientAppSettings } from '../app/types';
import { defaultEvolutionLab, hydrateEvolutionLab } from '../evolution/state';
import type {
  AppSettings,
  AppState,
  EngineEvent,
  GpuPackage,
  PackageDeployment,
  RentalSession,
  WalletPayoutEntry,
} from '../types';

/**
 * SQLite-backed local persistence.
 *
 * The console used to keep everything in one JSON document written atomically.
 * That works, but it means every read parses the whole file, every write
 * rewrites the whole file, and a crash mid-write loses the lot. It also means
 * there is nowhere to ask a question of the data without loading all of it.
 *
 * SQLite fixes all three and costs nothing to install: `node:sqlite` is part
 * of Node itself, so `npm install` still cannot fail on a missing build
 * toolchain - which matters for the "one command to first run" requirement.
 *
 * The shape of `AppState` does not change. Callers still see the same plain
 * object; it is only the storage underneath that moved. That is deliberate:
 * the state is a small, local, single-writer document, and the point of the
 * change is durability and queryability, not a new data model.
 *
 * The tables keep the identifying columns as real columns so they can be
 * indexed and queried, and the rest of each record as JSON. Half the records
 * here are nested and evolve with the code, and mapping every field into
 * columns would mean a migration for every new field; a JSON column with a
 * typed key column gets the best of both.
 */

/* ------------------------------------------------------------------ */
/* The driver                                                          */
/* ------------------------------------------------------------------ */

/**
 * `node:sqlite` is still marked experimental in Node 22, so its types are
 * not guaranteed to be in every `@types/node`. The surface used here is small
 * and stable, so it is declared here rather than depended upon.
 */
interface SqliteStatement {
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  get(...params: unknown[]): unknown;
  all(...params: unknown[]): unknown[];
}

interface SqliteDatabase {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (path: string, options?: { readOnly?: boolean }) => SqliteDatabase;
}

function loadSqlite(): SqliteModule {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('node:sqlite') as SqliteModule;
    if (!mod?.DatabaseSync) throw new Error('node:sqlite has no DatabaseSync');
    return mod;
  } catch (error) {
    throw new Error(
      'This console needs SQLite from Node itself (node:sqlite). ' +
        `Node ${process.version} does not provide it. Install Node 22.13 or newer. ` +
        `Original error: ${(error as Error).message}`,
    );
  }
}

/* ------------------------------------------------------------------ */
/* Schema                                                              */
/* ------------------------------------------------------------------ */

const SCHEMA_VERSION = 3;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- The operator's settings, one row per top-level key.
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- The fleet: one row per rental.
CREATE TABLE IF NOT EXISTS sessions (
  id         INTEGER PRIMARY KEY,
  status     TEXT,
  server_id  INTEGER,
  type       TEXT,
  data       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_status ON sessions(status);
CREATE INDEX IF NOT EXISTS sessions_server ON sessions(server_id);

-- One row per miner on a rental.
CREATE TABLE IF NOT EXISTS workers (
  id       TEXT PRIMARY KEY,
  order_id INTEGER,
  status   TEXT,
  data     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS workers_order ON workers(order_id);

-- The event log.
CREATE TABLE IF NOT EXISTS events (
  id       TEXT PRIMARY KEY,
  t        INTEGER NOT NULL,
  severity TEXT,
  scope    TEXT,
  message  TEXT,
  data     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_t ON events(t);

-- Profitability history.
CREATE TABLE IF NOT EXISTS snapshots (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  t    INTEGER,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS snapshots_t ON snapshots(t);

-- Computor feasibility observations. These are intentionally separate from
-- mining profitability snapshots because ranking data can be unavailable.
CREATE TABLE IF NOT EXISTS feasibility_snapshots (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  t INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS feasibility_snapshots_t ON feasibility_snapshots(t);

-- Free-form tables: the SOL reward table and the live reward rates.
CREATE TABLE IF NOT EXISTS key_values (
  scope TEXT NOT NULL,
  key   TEXT NOT NULL,
  value TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);

-- Orders placed by the client app.
CREATE TABLE IF NOT EXISTS client_orders (
  id   TEXT PRIMARY KEY,
  data TEXT NOT NULL
);

-- The pinned SSH host keys, so a machine whose key changed is noticed.
CREATE TABLE IF NOT EXISTS host_keys (
  key_id      TEXT PRIMARY KEY,
  fingerprint TEXT NOT NULL
);

-- The GPU compute packages we offer: the internal catalogue of what can be
-- deployed onto a rented machine.
CREATE TABLE IF NOT EXISTS packages (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  summary         TEXT NOT NULL,
  description     TEXT,
  -- 'available' can be deployed now, 'planned' is a package still being built.
  status          TEXT NOT NULL,
  -- What it needs from the machine it runs on.
  requires_gpu    INTEGER NOT NULL DEFAULT 1,
  min_vram_mib    INTEGER NOT NULL DEFAULT 0,
  min_cores       INTEGER NOT NULL DEFAULT 0,
  min_ram_gib     INTEGER NOT NULL DEFAULT 0,
  min_compute_cap REAL,
  -- The engines it exposes: openmm, lammps, pytorch.
  engines         TEXT NOT NULL DEFAULT '[]',
  -- What it costs to run, per hour, in USD.
  price_usd_per_hour REAL NOT NULL DEFAULT 0,
  -- How it is deployed: a JSON list of steps.
  deploy_steps    TEXT,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  -- The whole package as JSON. The columns above are the ones worth querying
  -- on; this is the record itself.
  data            TEXT NOT NULL DEFAULT '{}'
);

-- A package running on a particular rental.
CREATE TABLE IF NOT EXISTS deployments (
  id           TEXT PRIMARY KEY,
  package_id   TEXT NOT NULL,
  order_id     INTEGER NOT NULL,
  -- 'deploying' | 'running' | 'stopped' | 'failed'
  status       TEXT NOT NULL,
  message      TEXT,
  deployed_at  INTEGER,
  checked_at   INTEGER,
  -- The whole deployment as JSON.
  data         TEXT NOT NULL DEFAULT '{}',
  FOREIGN KEY (package_id) REFERENCES packages(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS deployments_package ON deployments(package_id);
CREATE INDEX IF NOT EXISTS deployments_order ON deployments(order_id);

-- A payout the pool has made to the operator's wallet, for one epoch and pool.
-- The pool publishes one row per wallet when an epoch ends; the amount sits at
-- zero until the pool values the epoch.
CREATE TABLE IF NOT EXISTS wallet_payouts (
  id         TEXT PRIMARY KEY,
  epoch      INTEGER NOT NULL,
  type       TEXT NOT NULL,
  sols       REAL NOT NULL DEFAULT 0,
  amount     REAL NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  data       TEXT NOT NULL DEFAULT '{}'
);
CREATE INDEX IF NOT EXISTS wallet_payouts_epoch ON wallet_payouts(epoch);

-- The persisted Evolution Lab document. Research records are intentionally
-- isolated from production rental and worker rows.
CREATE TABLE IF NOT EXISTS evolution_lab (
  id   INTEGER PRIMARY KEY CHECK (id = 1),
  data TEXT NOT NULL
);
`;

/* ------------------------------------------------------------------ */
/* The connection                                                      */
/* ------------------------------------------------------------------ */

/**
 * The connection lives on `globalThis` for the same reason the store cache
 * does: Next.js compiles the API routes and the engine into separate webpack
 * bundles, and a module-level variable would give each bundle its own
 * connection to the same file.
 */
type GlobalWithDatabase = typeof globalThis & {
  __qrcDatabase?: SqliteDatabase;
};

const globalDatabase = globalThis as GlobalWithDatabase;

function openDatabase(): SqliteDatabase {
  if (globalDatabase.__qrcDatabase) return globalDatabase.__qrcDatabase;

  fs.mkdirSync(DATA_DIR, { recursive: true });
  const { DatabaseSync } = loadSqlite();
  const db = new DatabaseSync(STATE_DB_FILE);

  // Write-ahead logging keeps the writes fast and the reads from blocking.
  db.exec('PRAGMA journal_mode = WAL');
  // Core and Advanced are separate Node processes that share this database.
  // Let a writer wait briefly for the other surface instead of surfacing a
  // transient `database is locked` error during a deployment or poll.
  db.exec('PRAGMA busy_timeout = 10000');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec(SCHEMA);
  ensureColumn(db, 'packages', 'data', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn(db, 'deployments', 'data', "TEXT NOT NULL DEFAULT '{}'");

  globalDatabase.__qrcDatabase = db;
  migrateIfNeeded(db);
  migrateHostKeys(db);
  return db;
}

/**
 * Add a column to a table that does not have it yet.
 *
 * `CREATE TABLE IF NOT EXISTS` does not change a table that already exists,
 * so a database created by an earlier build keeps the shape it had. This is
 * how a column added in a later release reaches those databases.
 */
function ensureColumn(
  db: SqliteDatabase,
  table: string,
  column: string,
  definition: string,
): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (columns.some((c) => c.name === column)) return;
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

/* ------------------------------------------------------------------ */
/* Migration                                                           */
/* ------------------------------------------------------------------ */

/**
 * Move an existing JSON state into the database, once.
 *
 * The JSON file is kept, renamed, after the import. The old store wrote it
 * atomically, so it is a good backup, and a first-run console that finds one
 * should not lose it.
 */
function migrateIfNeeded(db: SqliteDatabase): void {
  const version = db
    .prepare("SELECT value FROM meta WHERE key = 'schema_version'")
    .get() as { value?: string } | undefined;
  const current = Number(version?.value ?? 0);

  if (current === 0) {
    if (fs.existsSync(STATE_JSON_FILE)) {
      try {
        const raw = JSON.parse(fs.readFileSync(STATE_JSON_FILE, 'utf8')) as AppState;
        writeStateTo(db, raw);
        const backup = `${STATE_JSON_FILE}.migrated-${Date.now()}`;
        fs.renameSync(STATE_JSON_FILE, backup);
        console.log(`[store] migrated the JSON state into SQLite; the old file is ${backup}`);
      } catch (error) {
        console.error('[store] failed to migrate the JSON state:', error);
      }
    }
  }

  if (current < 2) {
    seedPackages(db);
  }

  db.prepare("INSERT OR REPLACE INTO meta(key, value) VALUES ('schema_version', ?)").run(
    String(SCHEMA_VERSION),
  );
}

/**
 * Put the package catalogue in place, once.
 *
 * The catalogue is seeded rather than migrated: it is ours, and a console
 * that has never seen it should still have one. An existing catalogue is
 * left alone, so a price the operator changed is not reset.
 */
function seedPackages(db: SqliteDatabase): void {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM packages').get() as { n?: number };
  if ((existing?.n ?? 0) > 0) return;

  const packages = defaultPackages();
  const insert = db.prepare(
    `INSERT INTO packages (id, name, summary, status, requires_gpu, min_vram_mib,
                           min_cores, min_ram_gib, min_compute_cap, engines,
                           price_usd_per_hour, deploy_steps, created_at, updated_at, data)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const pkg of packages) {
    insert.run(
      pkg.id,
      pkg.name,
      pkg.summary,
      pkg.status,
      pkg.requirements.requiresGpu ? 1 : 0,
      pkg.requirements.minVramMiB,
      pkg.requirements.minCores,
      pkg.requirements.minRamGiB,
      pkg.requirements.minComputeCap ?? null,
      JSON.stringify(pkg.engines),
      pkg.priceUsdPerHour,
      pkg.deploySteps ? JSON.stringify(pkg.deploySteps) : null,
      pkg.createdAt,
      pkg.updatedAt,
      JSON.stringify(pkg),
    );
  }
  console.log(`[store] seeded ${packages.length} GPU packages into the catalogue`);
}

/**
 * Move the pinned SSH host keys into the database, once.
 *
 * These are the fingerprints the console refuses to deviate from. Losing them
 * would not break anything visibly - the next connection would simply pin
 * whatever key the machine offered - but it would throw away the protection
 * for every machine the operator has ever connected to, which is the one
 * thing the pinning is for.
 */
function migrateHostKeys(db: SqliteDatabase): void {
  const existing = db.prepare('SELECT COUNT(*) AS n FROM host_keys').get() as { n?: number };
  if ((existing?.n ?? 0) > 0) return;
  if (!fs.existsSync(HOST_KEY_FILE)) return;

  try {
    const parsed = JSON.parse(fs.readFileSync(HOST_KEY_FILE, 'utf8')) as Record<string, string>;
    const insert = db.prepare('INSERT OR REPLACE INTO host_keys (key_id, fingerprint) VALUES (?, ?)');
    let count = 0;
    for (const [key, fingerprint] of Object.entries(parsed)) {
      if (typeof fingerprint !== 'string') continue;
      insert.run(key, fingerprint);
      count++;
    }
    if (count > 0) {
      console.log(`[store] migrated ${count} pinned SSH host keys into SQLite`);
    }
  } catch (error) {
    console.error('[store] failed to migrate the pinned host keys:', error);
  }
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

function defaultSettings(): AppSettings {
  const now = Date.now();
  return {
    currency: 'USD-Blockchain',
    image: 'ubuntu:22.04',
    workerAliasPrefix: 'qrc',
    pollIntervalMs: 30_000,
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
    version: SCHEMA_VERSION,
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
  };
}

export function readStateFromDatabase(): AppState {
  const db = openDatabase();
  const state = emptyState();

  for (const row of db.prepare('SELECT key, value FROM settings').all() as {
    key: string;
    value: string;
  }[]) {
    try {
      (state.settings as unknown as Record<string, unknown>)[row.key] = JSON.parse(row.value);
    } catch {
      /* ignore a single unreadable setting rather than losing the whole state */
    }
  }
  // A settings row written before a field existed must not lose the whole
  // block, so the client-app settings are merged field by field.
  const defaults = defaultSettings();
  state.settings = {
    ...defaults,
    ...state.settings,
    clientApp: {
      ...defaults.clientApp,
      ...(state.settings.clientApp ?? {}),
      depositAddresses: {
        ...defaults.clientApp.depositAddresses,
        ...(state.settings.clientApp?.depositAddresses ?? {}),
      },
    },
  };

  state.sessions = (
    db.prepare('SELECT data FROM sessions ORDER BY id').all() as { data: string }[]
  ).map((row) => normaliseSessionTimestamps(JSON.parse(row.data) as RentalSession));

  state.workers = (
    db.prepare('SELECT data FROM workers ORDER BY order_id').all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as AppState['workers'][number]);

  state.events = (
    db.prepare('SELECT data FROM events ORDER BY t').all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as EngineEvent);

  state.snapshots = (
    db.prepare('SELECT data FROM snapshots ORDER BY t').all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as AppState['snapshots'][number]);

  // The scoped key-value tables. Each one is a record keyed by a string, so
  // they are read the same way.
  const scopedTables: Record<string, Record<string, unknown>> = {
    solRewardTable: state.solRewardTable,
    liveRewardRates: state.liveRewardRates,
    poolWalletGains: state.poolWalletGains,
  };
  for (const [scope, table] of Object.entries(scopedTables)) {
    for (const row of db
      .prepare('SELECT key, value FROM key_values WHERE scope = ?')
      .all(scope) as { key: string; value: string }[]) {
      try {
        table[row.key] = JSON.parse(row.value);
      } catch {
        /* ignore */
      }
    }
  }

  state.clientOrders = (
    db.prepare('SELECT data FROM client_orders ORDER BY id').all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as AppState['clientOrders'][number]);

  state.packages = (
    db.prepare('SELECT data FROM packages ORDER BY id').all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as GpuPackage);

  state.deployments = (
    db.prepare('SELECT data FROM deployments ORDER BY order_id').all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as PackageDeployment);

  state.walletPayouts = (
    db.prepare('SELECT data FROM wallet_payouts ORDER BY epoch, type').all() as { data: string }[]
  ).map((row) => JSON.parse(row.data) as WalletPayoutEntry);

  const evolutionRow = db.prepare('SELECT data FROM evolution_lab WHERE id = 1').get() as
    | { data?: string }
    | undefined;
  if (evolutionRow?.data) {
    try {
      state.evolutionLab = hydrateEvolutionLab(
        JSON.parse(evolutionRow.data) as AppState['evolutionLab'],
      );
    } catch {
      /* keep the safe default if a research record is unreadable */
    }
  }

  return state;
}

/**
 * Clore reports order timestamps in seconds; the console works in
 * milliseconds.
 *
 * Sessions written before the conversion was added still hold second-based
 * values, and reading them as milliseconds makes a rental's start read as
 * 1970 - which showed up as $59,940 of spend on a $2.89/day order that had
 * actually cost 6 cents. Normalising on load repairs the old records without
 * needing a migration step.
 */
function normaliseSessionTimestamps(session: RentalSession): RentalSession {
  const fix = (value: number | undefined): number | undefined => {
    if (value === undefined || value === null) return undefined;
    if (!Number.isFinite(value) || value <= 0) return value;
    // A millisecond timestamp today is ~1.8e12; a second-based one is ~1.8e9.
    return value < 1e11 ? value * 1000 : value;
  };

  return {
    ...session,
    termStart: fix(session.termStart),
    termEnd: fix(session.termEnd),
  };
}

/* ------------------------------------------------------------------ */
/* Writing                                                             */
/* ------------------------------------------------------------------ */

/**
 * Write the state, changing only what changed.
 *
 * Every write is one transaction, so the database is never left half-written,
 * and only the rows that actually differ are touched. The rows in the
 * database are the authority on what is stored, so this stays correct even
 * if the in-memory state was edited behind the store's back.
 */
export function saveStateToDatabase(state: AppState): void {
  const db = openDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    writeStateTo(db, state);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function writeStateTo(db: SqliteDatabase, state: AppState): void {
  syncKeyValueTable(db, 'settings', state.settings as unknown as Record<string, unknown>);
  syncRows(
    db,
    'sessions',
    'id',
    state.sessions.map((session) => ({
      id: session.id,
      status: session.status ?? null,
      server_id: session.serverId ?? null,
      type: session.type ?? null,
      data: session,
    })),
    { columns: ['status', 'server_id', 'type'] },
  );
  syncRows(
    db,
    'workers',
    'id',
    state.workers.map((worker) => ({
      id: worker.id,
      order_id: worker.orderId ?? null,
      status: worker.status ?? null,
      data: worker,
    })),
    { columns: ['order_id', 'status'] },
  );
  syncRows(
    db,
    'events',
    'id',
    state.events.map((event) => ({
      id: event.id,
      t: event.t ?? 0,
      severity: event.severity ?? null,
      scope: event.scope ?? null,
      message: event.message ?? null,
      data: event,
    })),
    { columns: ['t', 'severity', 'scope', 'message'] },
  );
  syncRows(
    db,
    'snapshots',
    'id',
    state.snapshots.map((snapshot, index) => ({
      id: index,
      t: snapshot.t ?? 0,
      data: snapshot,
    })),
    { positional: true, columns: ['t'] },
  );
  syncScopedKeyValues(db, 'solRewardTable', state.solRewardTable ?? {});
  syncScopedKeyValues(db, 'liveRewardRates', state.liveRewardRates ?? {});
  syncScopedKeyValues(db, 'poolWalletGains', state.poolWalletGains ?? {});
  syncRows(
    db,
    'client_orders',
    'id',
    state.clientOrders.map((order) => ({
      id: String((order as { id?: string | number }).id ?? ''),
      data: order,
    })),
  );
  syncRows(
    db,
    'packages',
    'id',
    state.packages.map((pkg) => ({
      id: pkg.id,
      status: pkg.status,
      price_usd_per_hour: pkg.priceUsdPerHour,
      name: pkg.name,
      summary: pkg.summary,
      created_at: pkg.createdAt,
      updated_at: pkg.updatedAt,
      data: pkg,
    })),
    { columns: ['status', 'price_usd_per_hour', 'name', 'summary', 'created_at', 'updated_at'] },
  );
  syncRows(
    db,
    'deployments',
    'id',
    state.deployments.map((deployment) => ({
      id: deployment.id,
      package_id: deployment.packageId,
      order_id: deployment.orderId,
      status: deployment.status,
      data: deployment,
    })),
    { columns: ['package_id', 'order_id', 'status'] },
  );
  syncRows(
    db,
    'wallet_payouts',
    'id',
    (state.walletPayouts ?? []).map((payout) => ({
      id: `${payout.epoch}:${payout.type}`,
      epoch: payout.epoch,
      type: payout.type,
      sols: payout.sols,
      amount: payout.amount,
      updated_at: payout.updatedAt ?? 0,
      data: payout,
    })),
    { columns: ['epoch', 'type', 'sols', 'amount', 'updated_at'] },
  );
  syncRows(db, 'evolution_lab', 'id', [
    { id: 1, data: state.evolutionLab ?? defaultEvolutionLab() },
  ]);
}

/**
 * A table of rows keyed by a single column, with the record as JSON.
 *
 * `id` is an integer for the collections that have a natural number (a
 * snapshot's position) and a text one for the rest. The extra columns are
 * the ones worth indexing or filtering on - a worker's order id, an event's
 * time - and they are written alongside the JSON so the database can answer a
 * question without parsing everything.
 */
function syncRows(
  db: SqliteDatabase,
  table: string,
  keyColumn: string,
  rows: { id: number | string; data: unknown; [key: string]: unknown }[],
  options: { positional?: boolean; columns?: string[] } = {},
): void {
  const { positional = false, columns = [] } = options;
  const columnNames = [keyColumn, ...columns];
  const insert = db.prepare(
    `INSERT INTO ${table} (${columnNames.join(', ')}, data) VALUES (${columnNames
      .map(() => '?')
      .join(', ')}, ?)`,
  );
  const update = db.prepare(
    `UPDATE ${table} SET ${columns.map((c) => `${c} = ?`).join(', ')}${
      columns.length ? ', ' : ''
    }data = ? WHERE ${keyColumn} = ?`,
  );
  const remove = db.prepare(`DELETE FROM ${table} WHERE ${keyColumn} = ?`);

  const existing = new Map<string, string>();
  for (const row of db.prepare(`SELECT ${keyColumn} AS k, data FROM ${table}`).all() as {
    k: number | string;
    data: string;
  }[]) {
    existing.set(String(row.k), row.data);
  }

  const wanted = new Set<string>();
  for (const row of rows) {
    const key = String(row.id);
    wanted.add(key);
    const serialised = JSON.stringify(row.data);
    const keyValue = positional ? Number(row.id) : row.id;
    const extra = columns.map((column) => row[column] ?? null);
    const previous = existing.get(key);
    if (previous === undefined) {
      insert.run(keyValue, ...extra, serialised);
    } else if (previous !== serialised) {
      update.run(...extra, serialised, keyValue);
    }
  }

  for (const key of existing.keys()) {
    if (!wanted.has(key)) remove.run(positional ? Number(key) : key);
  }
}

/**
 * A table of JSON values keyed by a string, one row per top-level key.
 */
function syncKeyValueTable(
  db: SqliteDatabase,
  table: string,
  values: Record<string, unknown>,
): void {
  const existing = new Map<string, string>();
  for (const row of db.prepare(`SELECT key, value FROM ${table}`).all() as {
    key: string;
    value: string;
  }[]) {
    existing.set(row.key, row.value);
  }

  const insert = db.prepare(`INSERT INTO ${table} (key, value) VALUES (?, ?)`);
  const update = db.prepare(`UPDATE ${table} SET value = ? WHERE key = ?`);
  const remove = db.prepare(`DELETE FROM ${table} WHERE key = ?`);

  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const serialised = JSON.stringify(value);
    const previous = existing.get(key);
    if (previous === undefined) insert.run(key, serialised);
    else if (previous !== serialised) update.run(serialised, key);
  }
  for (const key of existing.keys()) {
    if (!(key in values)) remove.run(key);
  }
}

/**
 * A named set of JSON values, in the shared `key_values` table.
 *
 * The reward table, the live reward rates and the pool's per-epoch wallet
 * figures are all maps keyed by a string such as "238:PPLNS" or "238". They
 * share one table with a `scope` column rather than each having a table of
 * their own.
 */
function syncScopedKeyValues(
  db: SqliteDatabase,
  scope: string,
  values: Record<string, unknown>,
): void {
  const existing = new Map<string, string>();
  for (const row of db
    .prepare('SELECT key, value FROM key_values WHERE scope = ?')
    .all(scope) as { key: string; value: string }[]) {
    existing.set(row.key, row.value);
  }

  const insert = db.prepare('INSERT INTO key_values (scope, key, value) VALUES (?, ?, ?)');
  const update = db.prepare('UPDATE key_values SET value = ? WHERE scope = ? AND key = ?');
  const remove = db.prepare('DELETE FROM key_values WHERE scope = ? AND key = ?');

  for (const [key, value] of Object.entries(values)) {
    if (value === undefined) continue;
    const serialised = JSON.stringify(value);
    const previous = existing.get(key);
    if (previous === undefined) insert.run(scope, key, serialised);
    else if (previous !== serialised) update.run(serialised, scope, key);
  }
  for (const key of existing.keys()) {
    if (!(key in values)) remove.run(scope, key);
  }
}

/* ------------------------------------------------------------------ */
/* Host keys                                                           */
/* ------------------------------------------------------------------ */

/**
 * The pinned SSH host keys.
 *
 * A machine whose key changes is refused: that is the whole point of pinning
 * it. Clore gives a recreated container a new key, so this has to be
 * readable from the same place as everything else.
 */
export function readHostKeys(): Record<string, string> {
  const db = openDatabase();
  const out: Record<string, string> = {};
  for (const row of db.prepare('SELECT key_id, fingerprint FROM host_keys').all() as {
    key_id: string;
    fingerprint: string;
  }[]) {
    out[row.key_id] = row.fingerprint;
  }
  return out;
}

export function appendFeasibilitySnapshot(snapshot: unknown, t = Date.now()): void {
  const db = openDatabase();
  db.prepare('INSERT INTO feasibility_snapshots (t, data) VALUES (?, ?)').run(
    t,
    JSON.stringify(snapshot),
  );
  // Keep the local history bounded just like the analytics history.
  db.prepare(
    'DELETE FROM feasibility_snapshots WHERE id NOT IN (SELECT id FROM feasibility_snapshots ORDER BY t DESC LIMIT 720)',
  ).run();
}

export function readFeasibilitySnapshots(limit = 168): Array<{ t: number; data: unknown }> {
  const db = openDatabase();
  return db
    .prepare('SELECT t, data FROM feasibility_snapshots ORDER BY t DESC LIMIT ?')
    .all(limit)
    .map((row) => {
      const value = row as { t: number; data: string };
      return { t: value.t, data: JSON.parse(value.data) as unknown };
    })
    .reverse();
}

export function writeHostKeys(map: Record<string, string>): void {
  const db = openDatabase();
  db.exec('BEGIN IMMEDIATE');
  try {
    const insert = db.prepare('INSERT OR REPLACE INTO host_keys (key_id, fingerprint) VALUES (?, ?)');
    const remove = db.prepare('DELETE FROM host_keys WHERE key_id = ?');
    for (const [key, fingerprint] of Object.entries(map)) insert.run(key, fingerprint);
    const current = db.prepare('SELECT key_id FROM host_keys').all() as { key_id: string }[];
    for (const row of current) {
      if (!(row.key_id in map)) remove.run(row.key_id);
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Close the connection. Used by the tests and on shutdown. */
export function closeDatabase(): void {
  if (!globalDatabase.__qrcDatabase) return;
  try {
    globalDatabase.__qrcDatabase.close();
  } catch {
    /* ignore */
  }
  globalDatabase.__qrcDatabase = undefined;
}
