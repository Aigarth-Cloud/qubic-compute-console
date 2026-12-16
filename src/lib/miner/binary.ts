import fs from 'node:fs';
import path from 'node:path';

import { shellQuote, type SshSession } from '../ssh/client';
import { QLI_POOL_ADDRESS } from '../config';
import { fetchMinerAssets, MINER_ASSET_DIR } from './image';
import { parseModeFromConfig, parseModeFromLog, type MinerMode } from './mode';
import { latestPearlRelease, type PearlRelease } from './pearlRelease';

/**
 * The miner as a standalone process.
 *
 * A Clore rental *is* a container, so there is never a Docker daemon inside
 * one and the official image cannot be run there. The image does, however,
 * ship a statically linked client binary, and that binary is what this module
 * uploads and runs.
 *
 * Three details here are the difference between "the miner started" and "the
 * miner is still mining ten minutes later":
 *
 *  1. **The process is detached.** The miner is launched through `setsid`
 *     with stdin, stdout and stderr all redirected. If the SSH channel
 *     closes - and on Clore it does, because the tunnel behind the mapped
 *     port is not permanent - a miner sharing the channel's process group
 *     would be killed with it.
 *
 *  2. **A watchdog restarts it.** The launcher is a loop. If the client
 *     exits - a transient network fault, a pool restart, a stale package -
 *     it comes back ten seconds later instead of leaving a paid-for rental
 *     idle.
 *
 *  3. **The output is captured to a file.** The client's stdout is the only
 *     diagnosis available: it is where the pool handshake, the trainer
 *     download and the hash rate all show up. Without it, a failed start
 *     looks identical to a successful one.
 *
 * The client is also run under `nice`, so the CPU trainer does not starve
 * `sshd` and the autossh tunnel that keeps the rental reachable.
 */

/** Where the miner lives on the rented machine. */
export const MINER_REMOTE_DIR = '/root/jetski';

/** The uploaded client binary. */
export const MINER_BINARY_REMOTE_PATH = `${MINER_REMOTE_DIR}/qubjetski-Client`;
export const QLI_BINARY_REMOTE_PATH = `${MINER_REMOTE_DIR}/qli-Client`;
/** Official Linux x64 release and binary digest published by QLI. */
export const QLI_CLIENT_VERSION = '3.14.1.0';
export const QLI_CLIENT_SHA256 = '0dec7a0789d70ce226abac202940414396e0a07f2e34da7a1f9920cdc72bbce0';

/** The uploaded launcher script that keeps the client running. */
export const MINER_LAUNCHER_REMOTE_PATH = `${MINER_REMOTE_DIR}/run-miner.sh`;

/**
 * The client's own configuration file.
 *
 * The client writes it from the setup flags and reads it back when it starts
 * with `-start`. The setup step keeps the pool of an existing file, so the
 * launcher deletes it before it configures the client - otherwise a rig
 * switched back to solo would stay on the shared pool.
 */
export const MINER_CONFIG_REMOTE_PATH = `${MINER_REMOTE_DIR}/appsettings.json`;

/** Captured stdout and stderr of the client. */
export const MINER_LOG_REMOTE_PATH = `${MINER_REMOTE_DIR}/miner.log`;
export const PEARL_MINER_REMOTE_DIR = '/root/pearl';
export const PEARL_MINER_BINARY_REMOTE_PATH = `${PEARL_MINER_REMOTE_DIR}/JETSKI-Miner`;
export const PEARL_MINER_LOG_REMOTE_PATH = `${PEARL_MINER_REMOTE_DIR}/miner.log`;
export const PEARL_MINER_PID_REMOTE_PATH = `${PEARL_MINER_REMOTE_DIR}/miner.pid`;
export const PEARL_POOL_ENDPOINT = 'pearlski.jetskipool.ai:6970';

/** PID of the launcher. */
export const MINER_PID_REMOTE_PATH = `${MINER_REMOTE_DIR}/miner.pid`;

/** Official release assets used to avoid pushing the client through Clore's slow SSH proxy. */
export const OFFICIAL_MINER_ARCHIVE_URLS = {
  pplns:
    'https://github.com/jtskxx/Jetski-Qubic-Pool/releases/download/latest/qubjetski.PPLNS-latest.tar.gz',
  solo:
    'https://github.com/jtskxx/Jetski-Qubic-Pool/releases/download/latest/qubjetski-latest.tar.gz',
} as const;

/** SHA-256 of the client extracted from the official latest PPLNS release. */
export const PINNED_MINER_BINARY_SHA256 =
  'c5a309631983fa4d5e396ceda655c085f7ab4028fea0cfd56ae1890ade13c9ac';

// A CDN fetch should be much faster than the old SSH upload. If a rental
// blocks GitHub, fail over quickly instead of leaving the worker looking
// stuck for ten minutes before the compressed SFTP fallback can start.
const DIRECT_DOWNLOAD_TIMEOUT_MS = 2 * 60_000;

/**
 * Hosts the client needs to reach.
 *
 * The trainer binaries are not shipped in the image: the client asks the
 * pool for a job, receives the package location and hash, and downloads the
 * package itself. If those hosts are unreachable from the rental the client
 * registers with the pool and then sits there with no hash rate, which is
 * exactly what the first run did. Checking them before starting turns a
 * silent failure into a visible one.
 */
export const MINER_DOWNLOAD_HOSTS = [
  'mirrordl.jetskipool.ai',
  'mirrorjetski.b-cdn.net',
  'qubic.jetskipool.ai',
  'pplns.jtskxpool.ai',
  'wps.qubic.li',
];

/**
 * Pattern used to find the client process.
 *
 * The bracket keeps the pattern from matching the shell that runs it, so
 * `pkill` cannot kill the very command that is doing the killing.
 */
const CLIENT_PATTERN = 'qubjetski[-]Client|qli[-]Client';

/** Same trick for the launcher script. */
const LAUNCHER_PATTERN = 'run-miner[.]sh';

/* ------------------------------------------------------------------ */
/* Arguments                                                            */
/* ------------------------------------------------------------------ */

export interface BinaryMinerOptions {
  alias: string;
  wallet: string;
  mode: 'pplns' | 'solo' | 'qli';
  useGpu: boolean;
  useCpu: boolean;
  threads?: number;
  /** CUDA or AMD, for the GPU trainer. */
  gpuVersion?: 'CUDA' | 'AMD';
  /** Which cards to use, e.g. `all`. */
  gpuCards?: string;
  /** Logical CPUs reserved for mining, checked against the rental before upload. */
  cpuAffinity?: string;
  /** Niceness for the client, so it does not starve the SSH daemon. */
  nice?: number;
  /** Skip the rental-side CDN download and use the SSH/SFTP fallback. */
  forceSftp?: boolean;
}

export interface PearlMinerOptions { alias: string; wallet: string }

export function buildPearlInstallCommand(release: PearlRelease): string {
  const dir = shellQuote(PEARL_MINER_REMOTE_DIR);
  const archive = shellQuote(`${PEARL_MINER_REMOTE_DIR}/.JETSKI-Miner.tar.gz.part`);
  const staged = shellQuote(`${PEARL_MINER_BINARY_REMOTE_PATH}.part`);
  const binary = shellQuote(PEARL_MINER_BINARY_REMOTE_PATH);
  const url = shellQuote(release.url);
  const digest = shellQuote(release.sha256);
  return [
    'set -eu',
    `mkdir -p ${dir}`,
    `command -v tar >/dev/null 2>&1 && command -v sha256sum >/dev/null 2>&1`,
    `rm -f ${archive} ${staged}`,
    `if command -v curl >/dev/null 2>&1; then curl --fail --location --retry 2 --connect-timeout 20 --max-time 240 --silent --show-error -o ${archive} ${url}; elif command -v wget >/dev/null 2>&1; then timeout 240s wget --tries=3 --timeout=30 --no-verbose -O ${archive} ${url}; else echo 'curl and wget unavailable' >&2; exit 20; fi`,
    `actual=$(sha256sum ${archive} | awk '{print $1}')`,
    `test "$actual" = ${digest} || { echo "official Jetski archive hash mismatch: $actual" >&2; rm -f ${archive}; exit 24; }`,
    `member=$(tar -tzf ${archive} | awk '$0 ~ /(^|\\/)JETSKI-Miner$/ { print; exit }')`,
    `test -n "$member" || { echo 'JETSKI-Miner was not found in the official archive' >&2; exit 23; }`,
    `tar -xOzf ${archive} "$member" > ${staged}`,
    `test -s ${staged}`,
    `chmod 755 ${staged}`,
    `mv -f ${staged} ${binary}`,
    `rm -f ${archive}`,
    'echo verified-jetski-install',
  ].join('; ');
}

export async function deployPearlMiner(session: SshSession, options: PearlMinerOptions): Promise<{ ok: boolean; message: string; logs?: string }> {
  const release = await latestPearlRelease();
  const binary = shellQuote(PEARL_MINER_BINARY_REMOTE_PATH);
  const log = shellQuote(PEARL_MINER_LOG_REMOTE_PATH);
  const pid = shellQuote(PEARL_MINER_PID_REMOTE_PATH);
  const alias = shellQuote(options.alias);
  const wallet = shellQuote(options.wallet);
  const endpoint = shellQuote(PEARL_POOL_ENDPOINT);
  const setup = await session.exec(buildPearlInstallCommand(release), 300_000);
  if (setup.code !== 0 || !setup.stdout.includes('verified-jetski-install')) {
    return { ok: false, message: `Pearl miner download/setup failed: ${(setup.stderr || setup.stdout).trim()}` };
  }
  const launch = await session.exec(`pkill -x JETSKI-Miner 2>/dev/null || true; rm -f ${pid}; setsid nohup sh -c 'while true; do ${binary} -a pearlhash -u ${wallet} -p ${endpoint} -w ${alias} >> ${log} 2>&1; code=$?; echo "[qrc-watchdog] Pearl miner exited with code $code; restarting in 10s" >> ${log}; sleep 10; done' >/dev/null 2>&1 & echo $! > ${pid}; sleep 2; test -s ${pid}; kill -0 $(cat ${pid}) 2>/dev/null`, 30_000);
  if (launch.code !== 0) return { ok: false, message: `Pearl miner failed to start: ${(launch.stderr || launch.stdout).trim()}` };
  const logs = await session.exec(`tail -40 ${log} 2>/dev/null || true`, 15_000);
  return { ok: true, message: `Jetski ${release.version} deployed to ${PEARL_POOL_ENDPOINT} (archive SHA-256 ${release.sha256.slice(0, 12)}…).`, logs: logs.stdout };
}

/**
 * Build the flags that configure the client.
 *
 * These are *setup* flags: the client writes them into `appsettings.json`
 * and exits. They use a single dash (`-wallet`, not `--wallet`); running it
 * with the wrong form makes it print its usage and exit, which looks like a
 * crash rather than a bad argument.
 */
export function buildSetupArgs(options: BinaryMinerOptions): string[] {
  const args: string[] = [];

  if (options.mode === 'qli') {
    return [
      '--ClientSettings:QubicAddress', options.wallet,
      '--ClientSettings:Alias', options.alias,
      '--ClientSettings:PoolAddress', QLI_POOL_ADDRESS,
      '--ClientSettings:Pps', 'true',
    ];
  }

  args.push('-wallet', options.wallet, '-workername', options.alias);

  // SOLO is the client's default and `-pplns` is the flag that opts into
  // PPLNS. There is no `-solo` flag on the binary: passing one makes the
  // client reject the argument list, so it writes no configuration at all and
  // exits with "wallet is required" - the wallet is in the list, the client
  // simply never got as far as reading it.
  //
  // The Docker image's entrypoint is the opposite and wants `--solo` or
  // `--pplns`; see `JETSKI_FLAGS` in `lib/config.ts`, which is used by the
  // container path only.
  if (options.mode === 'pplns') args.push('-pplns');

  if (options.useGpu) {
    args.push('-gpu');
    if (options.gpuVersion) args.push('-gpu-version', options.gpuVersion);
    if (options.gpuCards) args.push('-gpu-cards', options.gpuCards);
  }
  if (options.useCpu) {
    args.push('-cpu');
    // 0 means every available thread.
    args.push('-threads', String(options.threads && options.threads > 0 ? options.threads : 0));
  }

  return args;
}

/**
 * The flag that actually starts mining.
 *
 * It has to be passed on its own, reading `appsettings.json`. Passed together
 * with the setup flags it only works if it comes *after* them - put first,
 * the client reports "Run with -start to start mining" and exits with status
 * 0 without ever contacting the pool. That is exactly how the first rental
 * ended up billed, online, and producing no hash rate.
 *
 * The official image does the same thing: its entrypoint writes
 * `appsettings.json` and then runs `./qubjetski-Client -start`.
 */
export function buildStartArgs(): string[] {
  return ['-start'];
}

/**
 * Render the launcher script.
 *
 * The script is uploaded rather than typed into a command line so that the
 * argument list never has to survive a round of shell quoting.
 *
 * Each round of the loop writes the configuration first and then starts
 * mining, so a crash cannot leave the miner running with stale settings -
 * and so a failed configuration is retried rather than silently repeated.
 */
export function buildLauncherScript(options: BinaryMinerOptions): string {
  if (options.mode === 'qli') return buildQliLauncherScript(options);
  const setup = buildSetupArgs(options).map(shellQuote).join(' ');
  const start = buildStartArgs().map(shellQuote).join(' ');
  const nice = typeof options.nice === 'number' ? `nice -n ${options.nice} ` : '';
  const affinity = options.cpuAffinity ? `taskset -c ${shellQuote(options.cpuAffinity)} ` : '';
  const log = shellQuote(MINER_LOG_REMOTE_PATH);

  return [
    '#!/bin/sh',
    '# Launcher generated by Qubic Rental Console.',
    '# Restarts the miner if it exits, so a paid-for rental never sits idle.',
    `cd ${shellQuote(MINER_REMOTE_DIR)} || exit 1`,
    'while true; do',
    `  echo '[qrc-launcher] applying configuration' >> ${log}`,
    // The configuration is rebuilt from the flags on every pass, so a stale
    // file can never decide the pool.
    //
    // This matters for solo: the client has no `-solo` flag - solo is its
    // default, and `-pplns` is what opts into PPLNS. The setup step keeps the
    // pool URL of an existing configuration, so a launcher that switches a
    // rig from PPLNS back to solo would otherwise leave it on the shared
    // pool and write "solo" nowhere. Deleting the file first makes the
    // client's default apply, which is solo.
    `  rm -f ${shellQuote(MINER_CONFIG_REMOTE_PATH)}`,
    `  ${shellQuote(MINER_BINARY_REMOTE_PATH)} ${setup} >> ${log} 2>&1`,
    `  echo '[qrc-launcher] starting mining' >> ${log}`,
    `  ${affinity}${nice}${shellQuote(MINER_BINARY_REMOTE_PATH)} ${start}`,
    '  code=$?',
    `  printf '[qrc-watchdog] miner exited with code %s; restarting in 10s\\n' "$code" >> ${log}`,
    '  sleep 10',
    'done',
    '',
  ].join('\n');
}

/** QLI's native client reads a JSON/.NET configuration and has no Jetski
 * `-start`/`-pplns` flags. */
export function buildQliLauncherScript(options: BinaryMinerOptions): string {
  const config = shellQuote(MINER_CONFIG_REMOTE_PATH);
  const stagedConfig = shellQuote(`${MINER_CONFIG_REMOTE_PATH}.part`);
  const log = shellQuote(MINER_LOG_REMOTE_PATH);
  const binary = shellQuote(QLI_BINARY_REMOTE_PATH);
  const configJson = JSON.stringify({
    ClientSettings: {
      poolAddress: QLI_POOL_ADDRESS,
      qubicAddress: options.wallet,
      alias: options.alias,
      pps: true,
      trainer: {
        cpu: options.useCpu,
        cpuThreads: options.threads && options.threads > 0 ? options.threads : 0,
        gpu: options.useGpu,
        gpuVersion: 'CUDA',
      },
    },
  });
  return [
    '#!/bin/sh',
    `cd ${shellQuote(MINER_REMOTE_DIR)} || exit 1`,
    'while true; do',
    `  printf '%s\\n' ${shellQuote(configJson)} > ${stagedConfig} && mv -f ${stagedConfig} ${config}`,
    `  ${binary} >> ${log} 2>&1`,
    '  code=$?',
    `  printf '[qrc-watchdog] QLI exited with code %s; restarting in 10s\\n' "$code" >> ${log}`,
    '  sleep 10',
    'done',
    '',
  ].join('\n');
}

/* ------------------------------------------------------------------ */
/* Remote commands                                                      */
/* ------------------------------------------------------------------ */

/**
 * The start command.
 *
 * `setsid` puts the launcher in its own session, so it survives the SSH
 * channel closing. The output is appended to the log file from the first
 * moment, and the PID is recorded so the console can find the process again.
 *
 * This command does not stop anything that is already running, and it must
 * not: it names the client and the launcher by their real paths, so a
 * `pkill -f` in the same command line would match this very shell and kill
 * the command halfway through. Stopping is a separate command, and the
 * deploy path runs it before the upload.
 */
export function buildStartCommand(): string {
  const prepare = [
    `mkdir -p ${shellQuote(MINER_REMOTE_DIR)}`,
    `chmod 755 ${shellQuote(MINER_LAUNCHER_REMOTE_PATH)}`,
    `: > ${shellQuote(MINER_LOG_REMOTE_PATH)}`,
  ].join(' && ');

  // The launch block is a brace group, not an `&&` chain: the background
  // operator has to be followed by a plain separator, and `cmd & && next` is
  // a syntax error in every shell.
  const launch = [
    `setsid nohup ${shellQuote(MINER_LAUNCHER_REMOTE_PATH)} </dev/null >>${shellQuote(MINER_LOG_REMOTE_PATH)} 2>&1 &`,
    `echo $! > ${shellQuote(MINER_PID_REMOTE_PATH)};`,
  ].join(' ');

  return `${prepare} && { ${launch} }`;
}

/**
 * The steps that end the client and the launcher.
 *
 * The launcher goes first: it is a watchdog that restarts the client ten
 * seconds after it exits, so killing the client alone would only make it
 * come straight back.
 */
function stopSteps(): string[] {
  return [
    `pkill -f ${shellQuote(LAUNCHER_PATTERN)} 2>/dev/null || true`,
    `pkill -f ${shellQuote(CLIENT_PATTERN)} 2>/dev/null || true`,
    'sleep 1',
    `pkill -9 -f ${shellQuote(CLIENT_PATTERN)} 2>/dev/null || true`,
    `rm -f ${shellQuote(MINER_PID_REMOTE_PATH)}`,
  ];
}

/** The stop command: end the client and the launcher. */
export function buildStopCommand(): string {
  return [...stopSteps(), 'true'].join('; ');
}

/* ------------------------------------------------------------------ */
/* Deploy lock                                                        */
/* ------------------------------------------------------------------ */

/**
 * The lock that stops two deployments of the same machine overlapping.
 *
 * The console's deploy path already stops the miner before it uploads and
 * starts it again afterwards. That is enough for one deployment. It is not
 * enough for two: the engine's auto-deploy and an operator pressing the
 * button can both be in flight on the same order, and they interleave as
 * stop, stop, upload, upload, start, start. The machine is then left with
 * two launchers, and the two clients fight over the summary API port and
 * cancel each other's work in progress - the rig reports a healthy hash rate
 * and never earns a share.
 *
 * That happened on 2026-11-07 on order 2415724, and the same overlap also
 * made both deployments write to the same staging file.
 *
 * The lock is a directory, because `mkdir` is atomic on POSIX: exactly one
 * deploy can create it, and the loser is told to wait. It carries a stamp so
 * a deploy that died mid-flight does not lock the machine for ever.
 */
export const MINER_DEPLOY_LOCK_PATH = `${MINER_REMOTE_DIR}/.deploy.lock`;

/** How long a lock is honoured before it is treated as abandoned. */
const DEPLOY_LOCK_STALE_SECONDS = 3600;

/**
 * Take the deploy lock, breaking it if the previous holder abandoned it.
 *
 * Prints `acquired` or `busy` so the caller can tell the two apart.
 */
export function buildDeployLockCommand(): string {
  const lock = shellQuote(MINER_DEPLOY_LOCK_PATH);
  const now = '$(date +%s)';
  return [
    `d=${lock};`,
    `if mkdir "$d" 2>/dev/null; then`,
    `  ${now} > "$d/started";`,
    '  echo acquired;',
    'else',
    `  s=$(cat "$d/started" 2>/dev/null || echo 0);`,
    `  if [ $(( ${now} - s )) -gt ${DEPLOY_LOCK_STALE_SECONDS} ]; then`,
    '    rm -rf "$d" 2>/dev/null;',
    `    if mkdir "$d" 2>/dev/null; then`,
    `      ${now} > "$d/started";`,
    '      echo acquired;',
    '    else',
    '      echo busy;',
    '    fi;',
    '  else',
    '    echo busy;',
    '  fi;',
    'fi',
  ].join(' ');
}

/** Release the deploy lock. */
export function buildDeployUnlockCommand(): string {
  return `rm -rf ${shellQuote(MINER_DEPLOY_LOCK_PATH)} 2>/dev/null; true`;
}

/**
 * Connectivity check for everything the client needs.
 *
 * Reports, per host, whether the name resolves and whether TCP 443 accepts a
 * connection. A DNS failure and a blocked port look the same from the
 * client's point of view, and both end in a miner that registers and never
 * hashes.
 */
export function buildPreflightCommand(mode: BinaryMinerOptions['mode'] = 'pplns'): string {
  const hosts = mode === 'qli' ? ['github.com', 'wps.qubic.li'] : MINER_DOWNLOAD_HOSTS;
  return [
    `for h in ${hosts.join(' ')}; do`,
    '  ip=$(getent ahostsv4 "$h" 2>/dev/null | head -1 | cut -d" " -f1)',
    '  if timeout 8 bash -c "exec 3<>/dev/tcp/$h/443" 2>/dev/null; then t=open; else t=closed; fi',
    '  echo "$h dns=${ip:-none} tcp443=$t"',
    'done',
  ].join('\n');
}

/**
 * Download and verify the official client on the rental itself.
 *
 * The archive is fetched over the rental's normal outbound network, avoiding
 * the deliberately slow SSH/SFTP path. Temporary names and a final rename
 * keep an interrupted download from replacing a working miner.
 */
export function buildDirectBinaryDownloadCommand(mode: BinaryMinerOptions['mode']): string {
  if (mode === 'qli') return buildDirectQliDownloadCommand();
  const archive = `${MINER_REMOTE_DIR}/.qubjetski-${mode}.tar.gz.part`;
  const binary = `${MINER_REMOTE_DIR}/.qubjetski-Client.download`;
  const url = OFFICIAL_MINER_ARCHIVE_URLS[mode];
  const archivePath = shellQuote(archive);
  const binaryPath = shellQuote(binary);
  const finalPath = shellQuote(MINER_BINARY_REMOTE_PATH);
  const urlPath = shellQuote(url);
  const timeoutSeconds = Math.ceil(DIRECT_DOWNLOAD_TIMEOUT_MS / 1000);
  // Clore's minimal Ubuntu image has wget but not curl. Prefer curl when it
  // exists, then use wget before falling back to the slow SFTP path. This
  // keeps the 11.8 MB client on the machine's outbound network instead of
  // pushing it through the SSH proxy.
  const download =
    `if command -v curl >/dev/null 2>&1; then ` +
    `curl --fail --location --retry 2 --retry-delay 2 --connect-timeout 20 --max-time ${timeoutSeconds} --silent --show-error ${urlPath} -o ${archivePath}; ` +
    `elif command -v wget >/dev/null 2>&1; then ` +
    `timeout ${timeoutSeconds}s wget --tries=3 --timeout=20 --read-timeout=${timeoutSeconds} --no-verbose --output-document=${archivePath} ${urlPath}; ` +
    `else echo 'curl and wget unavailable' >&2; exit 20; fi`;

  return [
    'set -eu',
    `command -v tar >/dev/null 2>&1 || { echo 'tar unavailable' >&2; exit 21; }`,
    `command -v sha256sum >/dev/null 2>&1 || { echo 'sha256sum unavailable' >&2; exit 22; }`,
    `rm -f ${archivePath} ${binaryPath}`,
    download,
    `member=$(tar -tzf ${archivePath} | awk '\$0 ~ /(^|\\/)qubjetski-Client$/ { print; exit }')`,
    `test -n "$member" || { echo 'qubjetski-Client was not found in the official archive' >&2; exit 23; }`,
    `tar -xOzf ${archivePath} "$member" > ${binaryPath}`,
    `actual=$(sha256sum ${binaryPath} | awk '{print $1}')`,
    `test "$actual" = ${shellQuote(PINNED_MINER_BINARY_SHA256)} || { echo "official binary hash mismatch: $actual" >&2; rm -f ${archivePath} ${binaryPath}; exit 24; }`,
    `chmod 755 ${binaryPath}`,
    `mv -f ${binaryPath} ${finalPath}`,
    `rm -f ${archivePath}`,
    'echo direct-download-ok',
  ].join('; ');
}

export function buildDirectQliDownloadCommand(): string {
  const archive = shellQuote(`${MINER_REMOTE_DIR}/.qli.tar.gz.part`);
  const binary = shellQuote(`${QLI_BINARY_REMOTE_PATH}.download`);
  const finalPath = shellQuote(QLI_BINARY_REMOTE_PATH);
  const url = shellQuote(`https://github.com/qubic-li/client/releases/download/v${QLI_CLIENT_VERSION}/qli-Client-${QLI_CLIENT_VERSION}-Linux-x64.tar.gz`);
  return [
    'set -eu',
    `mkdir -p ${shellQuote(MINER_REMOTE_DIR)}`,
    `rm -f ${archive} ${binary}`,
    `if command -v curl >/dev/null 2>&1; then curl --fail --location --retry 2 --connect-timeout 20 --max-time 180 -o ${archive} ${url}; elif command -v wget >/dev/null 2>&1; then timeout 180s wget --tries=3 --timeout=20 --read-timeout=180 --no-verbose --output-document=${archive} ${url}; else echo 'curl and wget unavailable' >&2; exit 20; fi`,
    `member=$(tar -tzf ${archive} | awk '\$0 ~ /(^|\\/)qli-Client$/ { print; exit }')`,
    `test -n "$member"`,
    `tar -xOzf ${archive} "$member" > ${binary}`,
    `test -s ${binary}`,
    `actual=$(sha256sum ${binary} | awk '{print $1}')`,
    `test "$actual" = ${shellQuote(QLI_CLIENT_SHA256)} || { echo "QLI binary hash mismatch: $actual" >&2; exit 24; }`,
    `chmod 755 ${binary}`,
    `mv -f ${binary} ${finalPath}`,
    `rm -f ${archive}`,
    'echo direct-download-ok',
  ].join('; ');
}

/* ------------------------------------------------------------------ */
/* Deployment                                                           */
/* ------------------------------------------------------------------ */

export interface BinaryDeployResult {
  ok: boolean;
  message: string;
  /** Connectivity findings from the preflight check. */
  preflight?: string[];
  /** The tail of the client log right after starting. */
  logs?: string;
  /** How the client reached the rental. */
  transferMethod?: 'direct' | 'sftp';
}

export interface BinaryProcessStatus {
  running: boolean;
  pid?: number;
  /** How many client processes are running. */
  processes: number;
}

export interface BinaryDeployInput extends BinaryMinerOptions {
  /** Local path of the client binary to upload. */
  localBinaryPath: string;
  /** Local path of the launcher script to upload. */
  localLauncherPath: string;
}

/**
 * Put the miner on the machine and start it.
 *
 * The order matters: the preflight runs first so a blocked download host is
 * reported as such, rather than as a miner that mysteriously produces no
 * hash rate.
 */
export async function deployBinaryMiner(
  session: SshSession,
  input: BinaryDeployInput,
): Promise<BinaryDeployResult> {
  const preflight = await runPreflight(session, input.mode);

  const failed = preflight.filter((line) => /tcp443=closed/.test(line));
  const poolUnavailable = failed.filter((line) =>
    /(?:qubic\.jetskipool\.ai|pplns\.jtskxpool\.ai)/.test(line),
  );
  const alternateMirrorAvailable = preflight.some(
    (line) => /(?:mirrordl\.jetskipool\.ai|mirrorjetski\.b-cdn\.net).*tcp443=open/.test(line),
  );
  const fallbackCanProceed = Boolean(input.forceSftp && poolUnavailable.length === 0 && alternateMirrorAvailable);
  if (failed.length && !fallbackCanProceed) {
    return {
      ok: false,
      message:
        'The rented machine cannot reach every host the miner needs: ' +
        failed.join('; ') +
        '. The client would register with the pool and then never hash.',
      preflight,
    };
  }

  const mkdir = await session.exec(`mkdir -p ${shellQuote(MINER_REMOTE_DIR)}`);
  if (mkdir.code !== 0) {
    return {
      ok: false,
      message: `Could not create ${MINER_REMOTE_DIR}: ${(mkdir.stderr || mkdir.stdout).trim().slice(0, 300)}`,
      preflight,
    };
  }

  // Take the deploy lock before anything is written. Two deployments of the
  // same machine that overlap leave two launchers running, and two clients
  // on one box cancel each other's work until the rig never earns a share.
  const lock = await session.exec(buildDeployLockCommand());
  if (!lock.stdout.trim().includes('acquired')) {
    return {
      ok: false,
      message:
        'Another deployment of this machine is already running. ' +
        'Wait for it to finish before deploying again - two miners on one box ' +
        'fight over the same port and neither of them earns.',
      preflight,
    };
  }

  let transferMethod: BinaryDeployResult['transferMethod'];

  try {
    // The client is 11.8 MB and the path to the machine goes through Clore's
    // SSH proxy, which was measured at about 12 KB/s on a busy host - sixteen
    // minutes for one file. Gzipping the payload takes 44% of the bytes off the
    // wire, so it is worth checking whether the machine can expand it again.
    //
    // The launcher is a few hundred bytes, so it is never worth compressing.
    const direct = input.forceSftp && input.mode !== 'qli'
      ? { code: 1, stdout: '', stderr: 'SSH/SFTP fallback requested.' }
      : await session.exec(buildDirectBinaryDownloadCommand(input.mode), DIRECT_DOWNLOAD_TIMEOUT_MS);
    if (direct.code === 0 && direct.stdout.includes('direct-download-ok')) {
      transferMethod = 'direct';
    } else {
      if (input.mode === 'qli') {
        return {
          ok: false,
          message: `Could not download the QLI client: ${(direct.stderr || direct.stdout).trim().slice(0, 300)}`,
          preflight,
        };
      }
      // Keep the old path as a safe fallback for hosts without curl/tar, or
      // while an official release is being rotated. It is still compressed.
      const gunzip = await session.exec('command -v gunzip 2>/dev/null || true');
      const canCompress = gunzip.code === 0 && gunzip.stdout.trim().length > 0;

      try {
        await session.uploadFile(input.localBinaryPath, MINER_BINARY_REMOTE_PATH, 0o755, {
          compress: canCompress,
        });
        transferMethod = 'sftp';
      } catch (error) {
        // Some Clore images expose gunzip but fail while expanding a staged
        // gzip stream. Retry once uncompressed before declaring the rental
        // unusable; the upload watchdog still bounds this slower path.
        if (!canCompress) {
          return {
            ok: false,
            message: `Could not download or upload the miner: ${(error as Error).message}`,
            preflight,
          };
        }
        await session.exec(`mkdir -p ${shellQuote(MINER_REMOTE_DIR)}`);
        try {
          await session.uploadFile(input.localBinaryPath, MINER_BINARY_REMOTE_PATH, 0o755, {
            compress: false,
          });
          transferMethod = 'sftp';
        } catch (retryError) {
          return {
            ok: false,
            message: `Could not download or upload the miner: ${(retryError as Error).message}`,
            preflight,
          };
        }
      }
    }

    try {
      await session.uploadFile(input.localLauncherPath, MINER_LAUNCHER_REMOTE_PATH, 0o755);
    } catch (error) {
      return {
        ok: false,
        message: `Could not upload the miner launcher: ${(error as Error).message}`,
        preflight,
        transferMethod,
      };
    }

    // A redeploy must not leave a second copy of the client running: two
    // clients with the same alias would both claim the same pool identity.
    // The Docker path removes the old container for the same reason.
    await session.exec(buildStopCommand());

    const start = await session.exec(buildStartCommand());
    if (start.code !== 0) {
      return {
        ok: false,
        message: `Could not start the miner: ${(start.stderr || start.stdout).trim().slice(0, 400)}`,
        preflight,
        transferMethod,
      };
    }
  } finally {
    // The lock is released whatever happened, so a failed deploy does not
    // lock the machine.
    await session.exec(buildDeployUnlockCommand());
  }

  // Give the client a moment to write its first lines, then read them back.
  await new Promise((resolve) => setTimeout(resolve, 5000));

  const status = await inspectMinerProcess(session);
  const logs = await tailMinerLog(session, 60);

  if (!status.running) {
    return {
      ok: false,
      message:
        'The miner did not stay running. ' +
        (logs.trim() ? `Last output: ${logs.trim().slice(-600)}` : 'It produced no output at all.'),
      preflight,
      logs,
      transferMethod,
    };
  }

  return {
    ok: true,
    message:
      transferMethod === 'direct'
        ? 'Miner started as a standalone process (downloaded from the official release CDN).'
        : 'Miner started as a standalone process.',
    preflight,
    logs,
    transferMethod,
  };
}

/** Check that the hosts the client needs are reachable. */
export async function runPreflight(session: SshSession, mode: BinaryMinerOptions['mode'] = 'pplns'): Promise<string[]> {
  const result = await session.exec(buildPreflightCommand(mode));
  return result.stdout
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

/** Whether the client is running, and how many copies of it there are. */
export async function inspectMinerProcess(
  session: SshSession,
): Promise<BinaryProcessStatus> {
  const result = await session.exec(
    `echo "pid=$(cat ${shellQuote(MINER_PID_REMOTE_PATH)} 2>/dev/null || echo 0)"; ` +
      `echo "count=$(pgrep -f ${shellQuote(CLIENT_PATTERN)} 2>/dev/null | wc -l)"`,
  );
  const stdout = result.stdout;
  const pid = Number.parseInt(/pid=(\d+)/.exec(stdout)?.[1] ?? '0', 10);
  const count = Number.parseInt(/count=(\d+)/.exec(stdout)?.[1] ?? '0', 10);
  return {
    running: Number.isFinite(count) && count > 0,
    pid: Number.isFinite(pid) && pid > 0 ? pid : undefined,
    processes: Number.isFinite(count) ? count : 0,
  };
}

/** Stop the miner and its launcher. */
export async function stopMinerProcess(
  session: SshSession,
): Promise<{ ok: boolean; message: string }> {
  const result = await session.exec(buildStopCommand());
  if (result.code !== 0) {
    return {
      ok: false,
      message: `Could not stop the miner: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
    };
  }
  return { ok: true, message: 'Miner stopped.' };
}

/** Read the tail of the captured client log. */
export async function tailMinerLog(
  session: SshSession,
  lines = 200,
): Promise<string> {
  const count = Math.max(1, Math.min(lines, 2000));
  const result = await session.exec(
    `tail -n ${count} ${shellQuote(MINER_LOG_REMOTE_PATH)} 2>/dev/null || true`,
  );
  return result.stdout;
}

/**
 * Read the pool the miner is on from the machine.
 *
 * The settings file is the primary source: it is what the client's setup step
 * wrote from the launcher's flags, and the launcher deletes it before every
 * pass, so a file that is there was written by the launcher that is running
 * now. The log is the fallback, for a client whose setup step failed and left
 * no file behind.
 *
 * The read is repeated because the launcher deletes the file before it writes
 * the new one, and the two are not atomic - reading in the middle of that
 * window finds nothing at all.
 */
export async function readMinerMode(session: SshSession): Promise<MinerMode | undefined> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const config = await session.exec(
      `cat ${shellQuote(MINER_CONFIG_REMOTE_PATH)} 2>/dev/null || true`,
    );
    const fromConfig = parseModeFromConfig(config.stdout);
    if (fromConfig) return fromConfig;

    const log = await tailMinerLog(session, 60);
    const fromLog = parseModeFromLog(log);
    if (fromLog) return fromLog;

    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Local assets                                                         */
/* ------------------------------------------------------------------ */

/**
 * Make sure the client binary and the launcher exist locally, and return
 * their paths.
 *
 * The binary is taken from the pinned image on first use and cached under
 * `.data/miner`, so it is never re-downloaded for every rental.
 */
export async function prepareLocalAssets(
  options: BinaryMinerOptions,
): Promise<{ binaryPath: string; launcherPath: string }> {
  fs.mkdirSync(MINER_ASSET_DIR, { recursive: true });

  if (options.mode === 'qli') {
    // QLI is downloaded on the rental from its official release. Keep a
    // placeholder only because the common deploy contract also supports the
    // SFTP fallback; the normal path never uploads this file.
    const binaryPath = path.join(MINER_ASSET_DIR, 'qli-Client-placeholder');
    if (!fs.existsSync(binaryPath)) fs.writeFileSync(binaryPath, '');
    const launcherPath = path.join(MINER_ASSET_DIR, `run-miner-${options.alias}-qli.sh`);
    fs.writeFileSync(launcherPath, buildLauncherScript(options), 'utf8');
    return { binaryPath, launcherPath };
  }

  const assets = await fetchMinerAssets();

  const binaryPath = path.join(MINER_ASSET_DIR, 'qubjetski-Client');
  const launcherPath = path.join(MINER_ASSET_DIR, `run-miner-${options.alias}.sh`);

  // Rewrite the binary only when its contents differ, so an unchanged cache
  // is not rewritten on every deployment.
  const existing = fs.existsSync(binaryPath) ? fs.readFileSync(binaryPath) : null;
  if (!existing || !existing.equals(assets.binary)) {
    fs.writeFileSync(binaryPath, assets.binary);
  }
  fs.writeFileSync(launcherPath, buildLauncherScript(options), 'utf8');

  return { binaryPath, launcherPath };
}

/**
 * Write only the launcher script and return its path.
 *
 * Switching a running miner between the shared pool and solo mining does not
 * need the client binary: the binary is already on the machine, and the pool
 * is chosen by a flag inside the launcher. The launcher is a few hundred
 * bytes, so switching pools is a second's work instead of the nine minutes a
 * full upload takes over Clore's slow SSH proxy.
 *
 * The file name carries the mode, so a switch never overwrites the launcher
 * that a deployment in flight is about to upload.
 */
export function writeLauncherScript(options: BinaryMinerOptions): string {
  fs.mkdirSync(MINER_ASSET_DIR, { recursive: true });
  const launcherPath = path.join(
    MINER_ASSET_DIR,
    `run-miner-${options.alias}-${options.mode}.sh`,
  );
  fs.writeFileSync(launcherPath, buildLauncherScript(options), 'utf8');
  return launcherPath;
}
