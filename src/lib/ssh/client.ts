import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import zlib from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import { Client, type ConnectConfig, type SFTPWrapper } from 'ssh2';

import {
  DATA_DIR,
  SSH_COMMAND_TIMEOUT_MS,
  SSH_CONNECT_TIMEOUT_MS,
  UPLOAD_MAX_DURATION_MS,
  UPLOAD_STALL_TIMEOUT_MS,
} from '../config';
import { decideHostKey } from '../engine/hostKey';
import { readHostKeys, writeHostKeys } from '../store/database';
import type { SshEndpoint } from '../types';

/**
 * SSH transport to the rented machine.
 *
 * Two things matter here beyond "connect and run a command":
 *
 *  1. **Host key pinning.** Clore re-uses public IPs, so an IP that answered
 *     yesterday can be a different host today. The first time we see a
 *     `host:port` we record its fingerprint; every later connection must
 *     present the same key or the call is refused. This is trust-on-first-use
 *     with a hard stop on change, rather than a silent accept.
 *
 *  2. **Command safety.** Every command that reaches the remote shell is
 *     built here from validated inputs and shell-quoted. The API layer never
 *     passes a raw command string through.
 */

export class SshError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'SshError';
  }
}

export class HostKeyChangedError extends SshError {
  constructor(
    readonly host: string,
    readonly port: number,
    readonly expected: string,
    readonly received: string,
  ) {
    super(
      `SSH host key for ${host}:${port} changed (expected ${expected}, got ${received}). ` +
        'Refusing to connect: this may be a recycled IP or a man-in-the-middle.',
    );
    this.name = 'HostKeyChangedError';
  }
}

/**
 * The staging names an upload uses.
 *
 * They carry a token that is unique to one upload attempt, because two
 * deployments of the same file can be in flight at once: the engine's
 * auto-deploy and an operator pressing the button both go through the same
 * path, and the console writes its worker record before the upload starts so
 * that a long upload cannot be orphaned.
 *
 * With a shared staging name the first attempt to finish renames the file
 * out from under the second, and the second then fails with "No such file or
 * directory" on a machine that is in fact perfectly healthy - it has just
 * had the file installed underneath it. That happened on 2026-11-07 and it
 * marked a working rig as failed.
 *
 * The rename into place stays atomic, so the last attempt to finish wins and
 * the installed file is always whole.
 */
function stagingPaths(remotePath: string, compress: boolean, token: string): {
  staged: string;
  expanded: string;
} {
  return {
    staged: compress ? `${remotePath}.${token}.gz` : `${remotePath}.${token}`,
    expanded: `${remotePath}.${token}.expanded`,
  };
}

/**
 * The command that installs an uploaded file at its final path.
 *
 * The file is written next to its destination and renamed into place: writing
 * over a file that is currently executing fails with `ETXTBSY`, and a
 * redeploy has to be able to replace a running miner, so the rename has to be
 * atomic.
 *
 * A compressed upload is expanded into the staging name first, so the rename
 * into place is still atomic and a half-written file is never left under the
 * final name.
 *
 * The remote paths are quoted because they are built from a directory name
 * that the console controls, not from user input. The token is stripped down
 * to characters that cannot mean anything to a shell.
 */
export function buildUploadInstallCommand(
  remotePath: string,
  mode: number,
  compress: boolean,
  token: string,
): string {
  const safe = token.replace(/[^A-Za-z0-9._-]/g, '');
  const { staged, expanded } = stagingPaths(remotePath, compress, safe);
  const quotedDirectory = shellQuote(path.dirname(remotePath));
  const quotedStaged = shellQuote(staged);
  const quotedExpanded = shellQuote(expanded);
  const quotedRemote = shellQuote(remotePath);
  const chmod = `chmod ${mode.toString(8)}`;

  if (!compress) {
    return (
      `mkdir -p ${quotedDirectory} && ` +
      `test -s ${quotedStaged} || { echo 'staged upload is missing or empty' >&2; exit 31; }; ` +
      `${chmod} ${quotedStaged} && mv -f ${quotedStaged} ${quotedRemote}`
    );
  }
  return (
    `mkdir -p ${quotedDirectory} && ` +
    `test -s ${quotedStaged} || { echo 'staged compressed upload is missing or empty' >&2; exit 31; }; ` +
    `gunzip -c ${quotedStaged} > ${quotedExpanded} && ` +
    `rm -f ${quotedStaged} && ` +
    `${chmod} ${quotedExpanded} && ` +
    `mv -f ${quotedExpanded} ${quotedRemote}`
  );
}

/* ------------------------------------------------------------------ */
/* Host key store                                                       */
/* ------------------------------------------------------------------ */

type HostKeyMap = Record<string, string>;

/**
 * The pinned host keys live in the console's SQLite database, with the rest
 * of the state.
 *
 * They used to be a separate JSON file. That split them from the state they
 * belong to, and it meant a second file to lose, restore and keep in step.
 */
function loadHostKeys(): HostKeyMap {
  try {
    return readHostKeys();
  } catch (error) {
    console.error('[ssh] failed to read the pinned host keys:', error);
    return {};
  }
}

function saveHostKeys(map: HostKeyMap): void {
  try {
    writeHostKeys(map);
  } catch (error) {
    console.error('[ssh] failed to persist host keys:', error);
  }
}

/** OpenSSH-style fingerprint of a public key blob. */
export function fingerprint(keyBlob: Buffer): string {
  const hash = crypto.createHash('sha256').update(keyBlob).digest('base64');
  return `SHA256:${hash.replace(/=+$/, '')}`;
}

/**
 * Read the key an address currently offers, without pinning it.
 *
 * This is the first half of accepting a changed key deliberately: find out
 * what the machine is presenting now, so the operator can compare it with
 * what was pinned before deciding.
 */
export async function probeHostKey(
  endpoint: SshEndpoint,
): Promise<{ address: string; fingerprint: string }> {
  const session = await SshSession.connect({ endpoint, pinHostKeys: false });
  const address = session.host;
  const fp = session.hostKeyFingerprint;
  session.close();
  if (!fp) {
    throw new SshError(`The host at ${address}:${endpoint.port} offered no SSH host key.`);
  }
  return { address, fingerprint: fp };
}

/**
 * Pin a different key for an address.
 *
 * This is the second half of accepting a changed key, and it is deliberately
 * separate from the probe: the caller has to have looked at what changed and
 * decided to go on with it. The previous fingerprint is returned so the
 * decision can be recorded.
 */
export function replacePinnedHostKey(
  address: string,
  port: number,
  newFingerprint: string,
): { previous?: string } {
  const keyId = `${address}:${port}`;
  const hostKeys = loadHostKeys();
  const previous = hostKeys[keyId];
  hostKeys[keyId] = newFingerprint;
  saveHostKeys(hostKeys);
  return { previous };
}

/**
 * The key currently pinned for an address, if any.
 */
export function pinnedHostKey(address: string, port: number): string | undefined {
  return loadHostKeys()[`${address}:${port}`];
}

/* ------------------------------------------------------------------ */
/* Local SSH key material                                                */
/* ------------------------------------------------------------------ */

export const SSH_KEY_DIR = path.join(DATA_DIR, 'ssh');
const SSH_KEY_PATH = path.join(SSH_KEY_DIR, 'id_ed25519');
const SSH_PUB_PATH = path.join(SSH_KEY_DIR, 'id_ed25519.pub');

let cachedPrivateKey: string | null = null;

/**
 * Return the console's own SSH public key, generating it on first use.
 *
 * The key is handed to Clore when an order is created so the rented machine
 * trusts this console and nothing else - no shared password to leak.
 */
export function ensureSshPublicKey(): string {
  if (fs.existsSync(SSH_PUB_PATH)) {
    return fs.readFileSync(SSH_PUB_PATH, 'utf8').trim();
  }
  fs.mkdirSync(SSH_KEY_DIR, { recursive: true });

  // Prefer an ed25519 key: short, fast, and the public key comfortably fits
  // Clore's 3072 character limit.
  const result = spawnSync(
    'ssh-keygen',
    ['-t', 'ed25519', '-N', '', '-C', 'qubic-rental-console', '-f', SSH_KEY_PATH],
    { encoding: 'utf8' },
  );

  if (result.status !== 0 || !fs.existsSync(SSH_PUB_PATH)) {
    throw new SshError(
      `Could not generate an SSH key pair: ${result.stderr?.trim() || 'ssh-keygen failed'}`,
    );
  }
  try {
    fs.chmodSync(SSH_KEY_PATH, 0o600);
  } catch {
    /* ignore */
  }
  return fs.readFileSync(SSH_PUB_PATH, 'utf8').trim();
}

/** Private key contents for the SSH client, or null when unavailable. */
export function getSshPrivateKey(): string | null {
  if (cachedPrivateKey) return cachedPrivateKey;
  try {
    if (!fs.existsSync(SSH_KEY_PATH)) return null;
    cachedPrivateKey = fs.readFileSync(SSH_KEY_PATH, 'utf8');
    return cachedPrivateKey;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* Shell quoting                                                        */
/* ------------------------------------------------------------------ */

/**
 * POSIX single-quote a value for safe interpolation into a remote command.
 * `'` becomes `'\''`, which is the only sequence that cannot break out.
 */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/* ------------------------------------------------------------------ */
/* Session                                                              */
/* ------------------------------------------------------------------ */

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export interface SshConnectOptions {
  endpoint: SshEndpoint;
  /** Refuse a host whose key does not match the pinned fingerprint. */
  pinHostKeys: boolean;
  timeoutMs?: number;
}

/**
 * Every address the endpoint hostname resolves to.
 *
 * Clore publishes a rental's SSH port through a pool of proxy nodes, and the
 * hostname resolves to all of them. Only the node that actually owns the
 * tunnel accepts the mapped port, so a single DNS answer is not enough - the
 * console has to be able to try the next one.
 */
async function resolveCandidates(host: string): Promise<string[]> {
  try {
    const records = await dns.resolve4(host);
    if (records.length) return records;
  } catch {
    /* fall through to the hostname */
  }
  return [host];
}

export class SshSession {
  private constructor(
    private readonly client: Client,
    /** The address this session reached. */
    readonly host: string,
    private readonly port: number,
    /** The key this address offered, whether or not it was pinned. */
    readonly hostKeyFingerprint?: string,
  ) {}

  /**
   * Open a connection to a rented machine.
   *
   * Resolves once the shell is ready, rejects on error/timeout.
   */
  static async connect(options: SshConnectOptions): Promise<SshSession> {
    const { endpoint, pinHostKeys } = options;
    const timeoutMs = options.timeoutMs ?? SSH_CONNECT_TIMEOUT_MS;
    const candidates = await resolveCandidates(endpoint.host);
    const failures: string[] = [];

    for (const candidate of candidates) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          return await SshSession.connectTo(candidate, endpoint, pinHostKeys, timeoutMs);
        } catch (error) {
          // A changed host key is a hard stop: it must never be worked around
          // by reaching for a different address or by retrying.
          if (error instanceof HostKeyChangedError) throw error;
          const message = (error as Error).message;
          failures.push(`${candidate} (attempt ${attempt + 1}): ${message}`);
          const transient = /ECONNRESET|handshake|timed out|timeout|connection lost/i.test(message);
          if (!transient || attempt === 2) break;
          await new Promise((resolve) => setTimeout(resolve, 750));
        }
      }
    }

    throw new SshError(
      `Could not reach ${endpoint.host}:${endpoint.port}. ${failures.join('; ')}`,
    );
  }

  /** Open a session to one specific address. */
  private static async connectTo(
    address: string,
    endpoint: SshEndpoint,
    pinHostKeys: boolean,
    timeoutMs: number,
  ): Promise<SshSession> {
    // The fingerprint is pinned per address, not per hostname. Clore's
    // hostname covers several proxy nodes with different keys, and only the
    // node owning the tunnel answers - so pinning by hostname would reject
    // the very node that works. Pinning by address still catches the case it
    // exists for: an address that later answers with a different host.
    const keyId = `${address}:${endpoint.port}`;
    const hostKeys = loadHostKeys();
    const pinned = hostKeys[keyId];

    const client = new Client();
    // The key the address actually offers, whether or not it is pinned. It is
    // recorded so a changed key can be reported and accepted deliberately.
    let observedFingerprint: string | undefined;
    const config: ConnectConfig = {
      host: address,
      port: endpoint.port,
      username: endpoint.user || 'root',
      readyTimeout: timeoutMs,
      keepaliveInterval: 20_000,
      keepaliveCountMax: 3,
      hostVerifier: (key: Buffer) => {
        const fp = fingerprint(key);
        observedFingerprint = fp;
        // `pinHostKeys: false` disables the comparison - only used when the
        // operator explicitly opts out. The fingerprint is still taken.
        if (!pinHostKeys) return true;
        const decision = decideHostKey({
          pinned,
          observed: fp,
          // The order's liveness is checked by the caller that accepts a
          // change; the transport only ever pins or refuses.
          orderIsLive: false,
          operatorAsked: false,
        });
        if (decision.action === 'refuse') {
          // Record the mismatch, then abort below with a precise error.
          throw new HostKeyChangedError(address, endpoint.port, pinned!, fp);
        }
        if (decision.action === 'pin' && !pinned) {
          hostKeys[keyId] = fp;
          saveHostKeys(hostKeys);
        }
        return true;
      },
    };

    const privateKey = getSshPrivateKey();
    if (privateKey) {
      config.privateKey = privateKey;
      config.passphrase = '';
    } else if (endpoint.password) {
      config.password = endpoint.password;
    } else {
      throw new SshError(
        'No SSH credential available: the local key pair is missing and Clore did not return a password.',
      );
    }

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const fail = (error: Error) => {
        if (settled) return;
        settled = true;
        try {
          client.end();
        } catch {
          /* ignore */
        }
        reject(error);
      };

      client.once('ready', () => {
        if (settled) return;
        settled = true;
        resolve();
      });
      client.once('error', (error: Error) => fail(error));
      client.once('close', () => {
        if (!settled) fail(new SshError(`SSH connection to ${keyId} closed unexpectedly.`));
      });

      try {
        client.connect(config);
      } catch (error) {
        fail(error instanceof Error ? error : new SshError(String(error)));
      }
    });

    return new SshSession(client, address, endpoint.port, observedFingerprint);
  }

  /** Run a command and collect its output. */
  async exec(command: string, timeoutMs = SSH_COMMAND_TIMEOUT_MS): Promise<ExecResult> {
    return new Promise<ExecResult>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          this.client.end();
        } catch {
          /* ignore */
        }
        reject(new SshError(`Remote command timed out after ${timeoutMs} ms: ${command}`));
      }, timeoutMs);

      this.client.exec(command, (error, stream) => {
        if (error) {
          clearTimeout(timer);
          if (!settled) {
            settled = true;
            reject(new SshError(`Could not start remote command: ${error.message}`, error));
          }
          return;
        }
        stream
          .on('close', (code: number | null) => {
            clearTimeout(timer);
            if (settled) return;
            settled = true;
            resolve({ stdout, stderr, code });
          })
          .on('data', (chunk: Buffer) => {
            stdout += chunk.toString('utf8');
            if (stdout.length > 2_000_000) stdout = stdout.slice(-2_000_000);
          })
          .stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf8');
            if (stderr.length > 200_000) stderr = stderr.slice(-200_000);
          });
      });
    });
  }

  /**
   * Upload a local file to the remote host.
   *
   * The rented machine is a container without a Docker daemon, so the miner
   * cannot be pulled there as an image. The binary from the pinned image is
   * uploaded instead. SFTP is used rather than piping the bytes through a
   * shell command because the binary is not valid shell input.
   *
   * The file is written next to its destination and then renamed into place.
   * Writing over a file that is currently executing fails with `ETXTBSY`, and
   * a redeploy has to be able to replace a running miner; a rename is atomic
   * and works regardless.
   *
   * Three things this has to survive, all of which were measured happening:
   *
   *  - **A slow link.** The 11.8 MB binary went through Clore's proxy at
   *    about 12 KB/s, so the upload took 16 minutes. Compressing it first
   *    removes 44% of the bytes on the wire.
   *  - **A connection that dies mid-transfer.** The SFTP channel can hang
   *    without raising an error, so the transfer is watched: no progress for
   *    five minutes, or 45 minutes in total, and it is failed loudly instead
   *    of waiting forever.
   *  - **A file that does not arrive.** The upload is verified against the
   *    local size before it is installed, because a start command that finds
   *    no binary reports a confusing "No such file or directory" instead of
   *    the upload that actually failed.
   */
  async uploadFile(
    localPath: string,
    remotePath: string,
    mode = 0o755,
    options: { compress?: boolean } = {},
  ): Promise<void> {
    const compress = options.compress === true;
    // One staging name per attempt, so a second deployment of the same file
    // cannot pull it out from under this one.
    const token = `part${crypto.randomBytes(6).toString('hex')}`;
    const { staged } = stagingPaths(remotePath, compress, token);
    const localSize = fs.statSync(localPath).size;
    const startedAt = Date.now();

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      let lastActivityAt = Date.now();

      const cleanup = () => {
        clearInterval(watchdog);
        try {
          sftp?.end();
        } catch {
          /* ignore */
        }
      };

      const fail = (reason: Error) => {
        if (settled) return;
        settled = true;
        clearInterval(watchdog);
        readStream?.destroy();
        gzipStream?.destroy();
        writeStream?.destroy();
        try {
          sftp?.end();
        } catch {
          /* ignore */
        }
        reject(reason);
      };

      let sftp: SFTPWrapper | undefined;
      let readStream: fs.ReadStream | undefined;
      let writeStream: ReturnType<SFTPWrapper['createWriteStream']> | undefined;
      let gzipStream: zlib.Gzip | undefined;

      // The read side is the progress signal: the pipe applies backpressure, so
      // a write side that stops accepting bytes stops the reads too.
      const watchdog = setInterval(() => {
        if (settled) return;
        const idleMs = Date.now() - lastActivityAt;
        if (idleMs >= UPLOAD_STALL_TIMEOUT_MS) {
          fail(
            new SshError(
              `The upload to ${remotePath} stalled for ${Math.round(idleMs / 60_000)} minutes. ` +
                'The connection to the machine was probably dropped.',
            ),
          );
          return;
        }
        if (Date.now() - startedAt >= UPLOAD_MAX_DURATION_MS) {
          fail(
            new SshError(
              `The upload to ${remotePath} did not finish within ${Math.round(
                UPLOAD_MAX_DURATION_MS / 60_000,
              )} minutes.`,
            ),
          );
        }
      }, 30_000);
      // Do not hold the process open for the watchdog.
      watchdog.unref?.();

      this.client.sftp((error, channel) => {
        if (error) {
          fail(new SshError(`Could not open SFTP: ${error.message}`, error));
          return;
        }
        sftp = channel;

        const source = fs.createReadStream(localPath);
        const sink = sftp.createWriteStream(staged, { mode });
        readStream = source;
        writeStream = sink;

        source.on('data', () => {
          lastActivityAt = Date.now();
        });
        sink.on('error', (writeError: Error) =>
          fail(new SshError(`Could not write ${staged}: ${writeError.message}`, writeError)),
        );
        source.on('error', (readError: Error) =>
          fail(new SshError(`Could not read ${localPath}: ${readError.message}`, readError)),
        );
        sink.on('close', () => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve();
        });

        if (compress) {
          // The payload is gzipped on the way out, so 44% fewer bytes cross
          // the proxy. The remote expands it before the rename into place.
          gzipStream = zlib.createGzip();
          gzipStream.on('error', (gzipError: Error) =>
            fail(new SshError(`Could not compress ${localPath}: ${gzipError.message}`, gzipError)),
          );
          source.pipe(gzipStream).pipe(sink);
        } else {
          source.pipe(sink);
        }
      });
    });

    // The remote paths are quoted because they are built from a directory
    // name that the console controls, not from user input.
    const finish = await this.exec(buildUploadInstallCommand(remotePath, mode, compress, token));
    if (finish.code !== 0) {
      throw new SshError(
        `Uploaded ${remotePath} but could not install it: ${(finish.stderr || finish.stdout).trim()}`,
      );
    }

    // Confirm the bytes actually arrived. Without this a truncated upload
    // looks like a successful one until the miner refuses to start.
    const size = await this.exec(`wc -c < ${shellQuote(remotePath)} | tr -d ' \\n'`);
    if (size.code !== 0) {
      throw new SshError(
        `Uploaded ${remotePath} but could not verify it: ${(size.stderr || size.stdout).trim()}`,
      );
    }
    const remoteSize = Number.parseInt(size.stdout.trim(), 10);
    if (!Number.isFinite(remoteSize) || remoteSize !== localSize) {
      throw new SshError(
        `Uploaded ${remotePath} but the remote copy is ${Number.isFinite(remoteSize) ? remoteSize : 'of an unknown size'} bytes ` +
          `instead of ${localSize}. The transfer was incomplete.`,
      );
    }
  }

  /** Resume a transfer into a local .part file, then atomically publish it. */
  async downloadFile(remotePath: string, localPath: string, maxBytes = 2_000_000_000): Promise<void> {
    fs.mkdirSync(path.dirname(localPath), { recursive: true });
    const part = `${localPath}.part`;
    const sftp = await new Promise<SFTPWrapper>((resolve, reject) => {
      this.client.sftp((error, channel) => error ? reject(new SshError(`Could not open SFTP: ${error.message}`, error)) : resolve(channel));
    });
    try {
      const stat = await new Promise<{ size: number }>((resolve, reject) => {
        sftp.stat(remotePath, (error, attrs) => error ? reject(new SshError(`Could not stat ${remotePath}: ${error.message}`, error)) : resolve(attrs));
      });
      if (!Number.isSafeInteger(stat.size) || stat.size <= 0 || stat.size > maxBytes) throw new SshError('Remote asset size is invalid or exceeds the download limit.');
      let offset = fs.existsSync(part) ? fs.statSync(part).size : 0;
      if (offset > stat.size) { fs.rmSync(part); offset = 0; }
      if (offset < stat.size) {
        const source = sftp.createReadStream(remotePath, { start: offset });
        const sink = fs.createWriteStream(part, { flags: 'a' });
        let lastProgress = Date.now();
        source.on('data', () => { lastProgress = Date.now(); });
        const watchdog = setInterval(() => {
          if (Date.now() - lastProgress > UPLOAD_STALL_TIMEOUT_MS) source.destroy(new SshError('Remote asset download stalled.'));
        }, 30_000);
        watchdog.unref?.();
        try { await pipeline(source, sink); } finally { clearInterval(watchdog); }
      }
      if (fs.statSync(part).size !== stat.size) throw new SshError('Remote asset download was incomplete.');
      fs.renameSync(part, localPath);
    } finally { sftp.end(); }
  }

  /** Close the connection. */
  close(): void {
    try {
      this.client.end();
    } catch {
      /* ignore */
    }
  }
}

/** Open a session, run a callback, and always close the connection. */
export async function withSsh<T>(
  options: SshConnectOptions,
  fn: (session: SshSession) => Promise<T>,
): Promise<T> {
  const session = await SshSession.connect(options);
  try {
    return await fn(session);
  } finally {
    session.close();
  }
}
