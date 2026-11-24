import path from 'node:path';
import os from 'node:os';

/**
 * Central runtime configuration.
 *
 * Everything here is either an upstream constant that was verified against the
 * live services, or a local path / default. Nothing in this file may read a
 * secret at module scope - secrets are loaded lazily through the store.
 */

/** Directory holding local state: encrypted settings, snapshots, events. */
export const DATA_DIR =
  process.env.QRC_DATA_DIR ?? path.join(process.cwd(), '.data');

/** The SQLite database holding the console's state. */
export const STATE_DB_FILE = path.join(DATA_DIR, 'state.db');
/**
 * The JSON state file the console used before it moved to SQLite.
 *
 * It is read once, on first run, and then renamed so it is kept as a backup.
 * Nothing writes to it any more.
 */
export const STATE_JSON_FILE = path.join(DATA_DIR, 'state.json');
/** Kept under the old name so the rest of the code reads the same thing. */
export const DB_FILE = STATE_JSON_FILE;
export const MASTER_KEY_FILE = path.join(DATA_DIR, 'master.key');
export const HOST_KEY_FILE = path.join(DATA_DIR, 'ssh-host-keys.json');

/* ------------------------------------------------------------------ */
/* Clore.ai                                                             */
/* ------------------------------------------------------------------ */

export const CLORE_API_BASE = 'https://api.clore.ai/v1';

/**
 * Clore rejects bursts: the documented limit is 1 request/second, and the
 * live API answers a too-fast request with `{"code":3}` (the same payload it
 * uses for an invalid token), so we throttle client-side and treat any
 * non-zero `code` as a failure rather than trusting the body shape.
 */
export const CLORE_MIN_REQUEST_SPACING_MS = 1100;
export const CLORE_REQUEST_TIMEOUT_MS = 30_000;

/**
 * Timeout for the marketplace download.
 *
 * The listing is ~3.7 MB of JSON. On a slow link that regularly takes longer
 * than the normal request budget, and the console fetches it more than once
 * when it has just started.
 */
export const CLORE_MARKETPLACE_TIMEOUT_MS = 120_000;
export const CLORE_MAX_RETRIES = 3;

/** Status codes returned in the `code` field of every Clore response. */
export const CLORE_CODE = {
  NORMAL: 0,
  DATABASE_ERROR: 1,
  INVALID_INPUT: 2,
  INVALID_TOKEN: 3,
  INVALID_ENDPOINT: 4,
  RATE_LIMIT: 5,
  SPECIFIED_ERROR: 6,
} as const;

/** Currency used for cost accounting and for the Clore order itself. */
export const DEFAULT_CURRENCY = 'USD-Blockchain' as const;

/**
 * Image requested when renting. `ubuntu:22.04` is what Clore's own docs use
 * for GPU rentals and ships an SSH daemon plus `nvidia-smi` drivers.
 */
export const DEFAULT_IMAGE = 'ubuntu:22.04';

/* ------------------------------------------------------------------ */
/* Jetski miner                                                         */
/* ------------------------------------------------------------------ */

/**
 * Official Jetski Qubic miner image.
 *
 * The tag is pinned to the digest that was observed on Docker Hub on
 * 2026-11-02 (`last_pushed 2026-09-02`) so a redeploy cannot silently pull
 * different code. Override with QRC_JETSKI_IMAGE if you need a newer build.
 */
export const JETSKI_IMAGE =
  process.env.QRC_JETSKI_IMAGE ??
  'jetskipool/miner:qubjetski@sha256:5a648532b74aaf6963ffd01a75ae0aaefa6e757e94c619907553a2873e457213';

/**
 * Entrypoint contract of that image, read out of `/root/docker-entrypoint.sh`
 * inside the image itself:
 *   -w|--wallet <address>   set pool.wallet
 *   --workername <name>     set pool.alias
 *   --solo / --pplns        select pool (pplns => wss://pplns.jtskxpool.ai/ws/)
 *   --cpu / --gpu           select mining backends
 *   --threads <n>           CPU thread count
 * The script always ends with `exec ./qubjetski-Client -start "$@"`.
 *
 * These flags belong to the IMAGE's entrypoint, not to the client binary. The
 * binary has its own, different set (single dash, and no `-solo` at all):
 *   -wallet / -workername / -cpu / -threads / -gpu / -gpu-version
 *   / -gpu-cards / -pplns / -start
 * The binary's SOLO pool is its default and `-pplns` is what opts into PPLNS.
 * Passing the image's `--solo` to the binary makes it reject the whole
 * argument list, so it writes no configuration and exits with "wallet is
 * required". The container path uses these flags; the standalone binary path
 * builds its own in `lib/miner/binary.ts`.
 */
export const JETSKI_FLAGS = {
  wallet: '--wallet',
  workername: '--workername',
  pplns: '--pplns',
  solo: '--solo',
  gpu: '--gpu',
  cpu: '--cpu',
  threads: '--threads',
} as const;

/** Name of the container we run on the rented machine. */
export const MINER_CONTAINER_PREFIX = 'qubic-jetski';

/* ------------------------------------------------------------------ */
/* Jetski pool (public, unauthenticated JSON)                           */
/* ------------------------------------------------------------------ */

export const JETSKI_POOL_BASE = 'https://qubic.jetskipool.ai';
export const JETSKI_POOLS_LATEST = `${JETSKI_POOL_BASE}/pools_latest.json`;
export const JETSKI_PAYOUTS = `${JETSKI_POOL_BASE}/payouts.json`;
export const JETSKI_POOL_PERFORMANCE = `${JETSKI_POOL_BASE}/pool_performance_history.json`;
export const JETSKI_TRAINER_VERSIONS = `${JETSKI_POOL_BASE}/trainer_versions.json`;
export const JETSKI_RIGS = (wallet: string) =>
  `${JETSKI_POOL_BASE}/rigs/${encodeURIComponent(wallet)}.json`;

/**
 * How long a Qubic epoch lasts: seven days, Wednesday 12:00 UTC to the
 * following Wednesday 12:00 UTC.
 *
 * This matters because the pool's `estimated_gains` for a wallet covers the
 * epoch *so far*, and the pool publishes how far through the epoch it is as
 * a percentage. Without the epoch's length that figure cannot be turned into
 * a rate at all, and read as a daily figure it understates the earnings by
 * however much of the epoch is left.
 *
 * Sources: qubic.org/faq ("one epoch = seven days ... Wednesday 12:00 UTC to
 * the following Wednesday 12:00 UTC"), docs.qubic.org tokenomics, and the
 * network-guardians repository. Verified against the pool on 2026-11-05:
 * epoch 238 started 2026-11-04T12:00Z and the pool reported 17.3% at
 * 17:15Z, which is 29.25 hours into a 168-hour epoch.
 */
export const QUBIC_EPOCH_HOURS = 168;

export const JETSKI_POOL_KEYS = {
  solo: 'SOLOPOOL',
  pplns: 'PPLNSPOOL',
} as const;

/** QLI's official pool client endpoint. QLI uses its own client and is not
 * represented in Jetski's public JSON snapshot. */
export const QLI_POOL_ADDRESS = 'wss://wps.qubic.li/ws';
export const QLI_CLIENT_RELEASES = 'https://github.com/qubic-li/client/releases/latest';

/* ------------------------------------------------------------------ */
/* Engine                                                               */
/* ------------------------------------------------------------------ */

export const DEFAULT_POLL_INTERVAL_MS = 30_000;
export const MIN_POLL_INTERVAL_MS = 10_000;
export const MAX_POLL_INTERVAL_MS = 300_000;

/**
 * How many analytics snapshots to keep.
 *
 * Snapshots are recorded every `SNAPSHOT_INTERVAL_MS`, so this is roughly
 * how many hours of history the console holds.
 */
export const MAX_SNAPSHOTS = 20_000;
/**
 * How often an analytics snapshot is recorded.
 *
 * The engine polls every 30 seconds, but a snapshot per poll per rental is
 * far more history than anyone reads: at 30 seconds a day of fleet history is
 * thousands of rows, and the store can only keep a few thousand, which works
 * out to less than a day. Every five minutes keeps the curve just as smooth
 * and holds weeks of history instead.
 */
export const SNAPSHOT_INTERVAL_MS = 5 * 60_000;
/** How many engine events to keep. */
export const MAX_EVENTS = 500;
/** How many log lines to retain per worker. */
export const MAX_LOG_LINES = 400;

/** SSH connection timeout. */
export const SSH_CONNECT_TIMEOUT_MS = 20_000;
export const SSH_COMMAND_TIMEOUT_MS = 45_000;

/**
 * How long an upload may make no progress before it is treated as dead.
 *
 * The miner binary is 11.8 MB and goes through Clore's SSH proxy. A slow link
 * was measured at about 12 KB/s, which is 16 minutes for the binary - so the
 * ceiling has to be generous. But a transfer that stops moving entirely is
 * dead: the SFTP channel can hang without ever raising an error, and the
 * deployment would then wait forever.
 */
export const UPLOAD_STALL_TIMEOUT_MS = 5 * 60_000;

/**
 * The longest an upload may run in total, however slowly it is progressing.
 *
 * A trickle of bytes is still progress, but a deployment that takes longer
 * than this is worth failing and retrying rather than leaving the operator
 * watching a spinner.
 */
export const UPLOAD_MAX_DURATION_MS = 45 * 60_000;

/* ------------------------------------------------------------------ */
/* Local server                                                         */
/* ------------------------------------------------------------------ */

/**
 * The console holds a spendable API key and remote shell access, so it binds
 * to loopback by default. Override only if you understand the exposure.
 */
export const DEFAULT_HOST = process.env.QRC_HOST ?? '127.0.0.1';
export const DEFAULT_PORT = Number(process.env.QRC_PORT ?? 3000);

export const HOSTNAME = os.hostname();
