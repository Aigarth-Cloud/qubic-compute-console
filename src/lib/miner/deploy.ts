import { JETSKI_FLAGS, JETSKI_IMAGE, MINER_CONTAINER_PREFIX } from '../config';
import { shellQuote, type SshSession } from '../ssh/client';
import type { MinerLogLine, Worker } from '../types';

/**
 * Lowest CUDA compute capability the miner can use.
 *
 * CUDA 13 removed support for Maxwell, Pascal and Volta, so anything below
 * Turing (7.5) cannot run the CUDA trainer. The Jetski pool only shows
 * Ampere and newer actually mining on CUDA.
 */
export const MIN_CUDA_COMPUTE_CAPABILITY = 7.5;

/**
 * Remote miner deployment.
 *
 * The miner runs as a container on the rented machine. Everything in this
 * module builds shell commands from validated inputs and quotes them with
 * `shellQuote`, so a worker alias or image reference can never inject a
 * command.
 *
 * Command shapes (all verified against the image's own entrypoint script):
 *   docker run -d --name <c> --restart unless-stopped [--gpus all]
 *       <image> --pplns --wallet <w> --workername <alias> --gpu
 */

/* ------------------------------------------------------------------ */
/* Environment detection                                                 */
/* ------------------------------------------------------------------ */

export interface RemoteGpu {
  name: string;
  memoryMb?: number;
  /** CUDA compute capability, e.g. 8.6 for an RTX 30-series card. */
  computeCap?: number;
  /**
   * Whether the CUDA trainer can run on this card.
   *
   * CUDA 13 dropped support for Maxwell, Pascal and Volta, and the Jetski
   * pool only shows Ampere (RTX 30-series) and newer actually mining on the
   * CUDA trainer. A card below compute capability 7.5 is therefore treated
   * as unusable for GPU mining rather than passed through and left to fail
   * inside the container.
   */
  cudaCapable: boolean;
}

export interface RemoteEnvironment {
  dockerPresent: boolean;
  dockerVersion?: string;
  /** nvidia-smi is present, i.e. the host exposes NVIDIA hardware. */
  gpuPresent: boolean;
  gpus: RemoteGpu[];
  cpuCount: number;
  /**
   * The CPU supports AVX-512.
   *
   * This matters more than the GPU on Qubic: the Jetski AVX512 trainer
   * produces roughly two thirds of the pool's hash rate, and the pool's
   * highest-earning rigs are all AMD Zen 4 / Zen 5 desktop parts.
   */
  avx512: boolean;
  /**
   * The CPU supports AVX-512 **and** VNNI.
   *
   * These are not the same thing. A Skylake-SP Xeon reports avx512f, avx512bw,
   * avx512dq and avx512vl but has no VNNI, and the Jetski AVX-512 trainer dies
   * on it with `signal: illegal instruction`. The client does not fall back: it
   * resets its crash counter on every restart and picks the same build again,
   * so the CPU trainer contributes nothing while the rig looks healthy.
   *
   * Linux spells the flag `avx512_vnni`; some sources spell it `avx512vnni`.
   * The detection accepts either.
   */
  avx512vnni: boolean;
  /** The CPU supports AVX2. */
  avx2: boolean;
  memoryGb?: number;
  diskFreeGb?: number;
  /** `nvidia-container-toolkit` is registered, so `docker run --gpus all` works. */
  gpuRuntimeAvailable: boolean;
  /**
   * The CUDA driver library is present.
   *
   * Inside a container that is not managed by Docker, the GPU trainer loads
   * `libcuda.so.1` directly. `nvidia-smi` can work while the library is
   * missing from the library path, so the two are checked separately.
   */
  cudaLibraryPresent: boolean;
}

async function run(
  session: SshSession,
  command: string,
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return session.exec(command);
}

/**
 * Read the CPU feature flags out of the output of the /proc/cpuinfo greps.
 *
 * The VNNI flag is spelled two ways. Linux calls it `avx512_vnni` (with an
 * underscore) - that is what Zen 4/5 and recent Xeons report in
 * /proc/cpuinfo - while some other sources spell it `avx512vnni`. Matching
 * only one of them reports "no VNNI" on a CPU that has it, and the console
 * then warns about a trainer that is in fact running.
 */
export function parseCpuFlags(stdout: string): {
  avx512: boolean;
  avx512vnni: boolean;
  avx2: boolean;
} {
  return {
    avx512: /\bavx512f\b/.test(stdout),
    avx512vnni: /\bavx512_?vnni\b/.test(stdout),
    avx2: /\bavx2\b/.test(stdout),
  };
}

/** Inspect the rented machine before deploying anything. */
export async function detectEnvironment(session: SshSession): Promise<RemoteEnvironment> {
  const env: RemoteEnvironment = {
    dockerPresent: false,
    gpuPresent: false,
    gpus: [],
    cpuCount: 1,
    avx512: false,
    avx512vnni: false,
    avx2: false,
    gpuRuntimeAvailable: false,
    cudaLibraryPresent: false,
  };

  const docker = await run(session, 'docker version --format {{.Server.Version}}');
  if (docker.code === 0 && docker.stdout.trim()) {
    env.dockerPresent = true;
    env.dockerVersion = docker.stdout.trim().split('\n')[0];
  }

  // `compute_cap` is not available on very old nvidia-smi builds, so fall
  // back to the two-field query rather than losing the GPU entirely.
  let gpu = await run(
    session,
    "nvidia-smi --query-gpu=name,memory.total,compute_cap --format=csv,noheader 2>/dev/null || true",
  );
  if (gpu.code === 0 && !gpu.stdout.trim()) {
    gpu = await run(
      session,
      "nvidia-smi --query-gpu=name,memory.total --format=csv,noheader 2>/dev/null || true",
    );
  }
  if (gpu.code === 0) {
    for (const line of gpu.stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const [name, memory, cap] = trimmed.split(',').map((s) => s.trim());
      const memoryMb = memory ? Number.parseInt(memory.replace(/[^0-9]/g, ''), 10) : undefined;
      const computeCap = cap ? Number.parseFloat(cap) : undefined;
      const hasCap = typeof computeCap === 'number' && Number.isFinite(computeCap);
      env.gpus.push({
        name: name || 'unknown',
        memoryMb: Number.isFinite(memoryMb) ? memoryMb : undefined,
        computeCap: hasCap ? computeCap : undefined,
        // An unknown capability is not treated as a failure - it just means we
        // cannot rule the card out.
        cudaCapable: hasCap ? computeCap >= MIN_CUDA_COMPUTE_CAPABILITY : true,
      });
    }
    env.gpuPresent = env.gpus.length > 0;
  }

  const runtime = await run(
    session,
    "docker info --format '{{json .Runtimes}}' 2>/dev/null || true",
  );
  if (runtime.code === 0 && /nvidia/i.test(runtime.stdout)) {
    env.gpuRuntimeAvailable = true;
  }

  // The CUDA driver library, as opposed to the `nvidia-smi` front end. A
  // standalone miner loads it directly to talk to the GPU.
  const cudaLib = await run(
    session,
    "ldconfig -p 2>/dev/null | grep -m1 'libcuda.so.1' || ls /usr/lib/x86_64-linux-gnu/libcuda.so.1 2>/dev/null || true",
  );
  env.cudaLibraryPresent = /libcuda\.so\.1/.test(cudaLib.stdout);

  const cpus = await run(session, 'nproc 2>/dev/null || echo 1');
  const cpuCount = Number.parseInt(cpus.stdout.trim(), 10);
  env.cpuCount = Number.isFinite(cpuCount) && cpuCount > 0 ? cpuCount : 1;

  // Which CPU trainers this machine can actually run.
  const flags = await run(
    session,
    "grep -m1 -o -w 'avx512f' /proc/cpuinfo 2>/dev/null; grep -m1 -o -E 'avx512_?vnni' /proc/cpuinfo 2>/dev/null; grep -m1 -o -w 'avx2' /proc/cpuinfo 2>/dev/null",
  );
  Object.assign(env, parseCpuFlags(flags.stdout));

  const mem = await run(session, "awk '/MemTotal/ {print $2}' /proc/meminfo 2>/dev/null || true");
  const memKb = Number.parseInt(mem.stdout.trim(), 10);
  if (Number.isFinite(memKb)) env.memoryGb = Math.round(memKb / 1024 / 1024);

  const disk = await run(session, "df -BG --output=avail / 2>/dev/null | tail -1 || true");
  const diskGb = Number.parseInt(disk.stdout.trim().replace(/[^0-9]/g, ''), 10);
  if (Number.isFinite(diskGb)) env.diskFreeGb = diskGb;

  return env;
}

/* ------------------------------------------------------------------ */
/* Deployment                                                           */
/* ------------------------------------------------------------------ */

export interface DeployOptions {
  containerName: string;
  alias: string;
  wallet: string;
  image?: string;
  mode?: 'pplns' | 'solo' | 'qli';
  useGpu?: boolean;
  useCpu?: boolean;
  threads?: number;
  /** Force CPU-only even if a GPU is present. */
  forceCpu?: boolean;
}

export interface DeployResult {
  ok: boolean;
  message: string;
  containerName: string;
  /** Present when the container was created but immediately exited. */
  exitCode?: number;
  logs?: string;
}

/** Build the `docker run` argument list for a worker. */
export function buildRunArgs(options: DeployOptions): string[] {
  const args: string[] = [
    'run',
    '-d',
    '--name',
    options.containerName,
    '--restart',
    'unless-stopped',
  ];

  const wantGpu = options.useGpu !== false && !options.forceCpu;
  if (wantGpu) args.push('--gpus', 'all');

  args.push(options.image ?? JETSKI_IMAGE);

  if (options.mode === 'qli') {
    throw new Error('QLI uses the standalone qli-Client path, not the Jetski Docker image.');
  }
  args.push(options.mode === 'solo' ? JETSKI_FLAGS.solo : JETSKI_FLAGS.pplns);
  args.push(JETSKI_FLAGS.wallet, options.wallet);
  args.push(JETSKI_FLAGS.workername, options.alias);

  if (wantGpu) args.push(JETSKI_FLAGS.gpu);
  if (options.useCpu) args.push(JETSKI_FLAGS.cpu);
  if (options.threads && options.threads > 0) {
    args.push(JETSKI_FLAGS.threads, String(options.threads));
  }

  return args;
}

/** Render a docker argument list into a quoted shell command. */
export function buildRunCommand(options: DeployOptions): string {
  const args = buildRunArgs(options).map(shellQuote);
  return `docker ${args.join(' ')}`;
}

/**
 * Pull the miner image and start the container.
 *
 * The image is pinned by digest, so a redeploy cannot silently change the
 * miner binary underneath a running session.
 */
export async function deployMiner(
  session: SshSession,
  options: DeployOptions,
): Promise<DeployResult> {
  const image = options.image ?? JETSKI_IMAGE;

  // Remove any previous container with this name so redeploys are clean.
  await run(session, `docker rm -f ${shellQuote(options.containerName)} 2>/dev/null || true`);

  const pull = await run(session, `docker pull ${shellQuote(image)}`);
  if (pull.code !== 0) {
    return {
      ok: false,
      message: `Could not pull ${image}: ${(pull.stderr || pull.stdout).trim().slice(0, 400)}`,
      containerName: options.containerName,
    };
  }

  const runResult = await run(session, buildRunCommand(options));
  if (runResult.code !== 0) {
    return {
      ok: false,
      message: `docker run failed: ${(runResult.stderr || runResult.stdout).trim().slice(0, 400)}`,
      containerName: options.containerName,
    };
  }

  // Give the container a moment, then check whether it stayed up. A GPU
  // runtime problem shows up here as an immediate exit.
  await new Promise((resolve) => setTimeout(resolve, 4000));

  const status = await inspectContainer(session, options.containerName);
  if (!status.running && status.exitCode !== 0) {
    const logs = await tailLogs(session, options.containerName, 60);
    return {
      ok: false,
      message:
        'The miner container exited immediately. ' +
        (status.exitCode !== null ? `Exit code ${status.exitCode}. ` : '') +
        'The most common cause is a missing NVIDIA container runtime.',
      containerName: options.containerName,
      exitCode: status.exitCode ?? undefined,
      logs,
    };
  }

  return {
    ok: true,
    message: 'Miner container started.',
    containerName: options.containerName,
  };
}

/* ------------------------------------------------------------------ */
/* Lifecycle                                                            */
/* ------------------------------------------------------------------ */

export interface ContainerStatus {
  exists: boolean;
  running: boolean;
  exitCode?: number;
  startedAt?: string;
  image?: string;
}

export async function inspectContainer(
  session: SshSession,
  containerName: string,
): Promise<ContainerStatus> {
  const result = await run(
    session,
    `docker inspect --format '{{.State.Status}}|{{.State.Running}}|{{.State.ExitCode}}|{{.State.StartedAt}}|{{.Config.Image}}' ${shellQuote(containerName)} 2>/dev/null || true`,
  );
  const line = result.stdout.trim();
  if (!line) return { exists: false, running: false };

  const [status, running, exitCode, startedAt, image] = line.split('|');
  return {
    exists: true,
    running: running === 'true' || status === 'running',
    exitCode: exitCode !== undefined && exitCode !== '' ? Number.parseInt(exitCode, 10) : undefined,
    startedAt: startedAt || undefined,
    image: image || undefined,
  };
}

/** Stop the container without removing it, so it can be restarted. */
export async function stopContainer(
  session: SshSession,
  containerName: string,
): Promise<{ ok: boolean; message: string }> {
  const result = await run(session, `docker stop ${shellQuote(containerName)}`);
  if (result.code !== 0) {
    return {
      ok: false,
      message: `Could not stop the container: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
    };
  }
  return { ok: true, message: 'Miner stopped.' };
}

/** Restart a stopped container. */
export async function startContainer(
  session: SshSession,
  containerName: string,
): Promise<{ ok: boolean; message: string }> {
  const result = await run(session, `docker start ${shellQuote(containerName)}`);
  if (result.code !== 0) {
    return {
      ok: false,
      message: `Could not start the container: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
    };
  }
  return { ok: true, message: 'Miner started.' };
}

/** Stop and remove the container entirely. */
export async function removeContainer(
  session: SshSession,
  containerName: string,
): Promise<{ ok: boolean; message: string }> {
  const result = await run(session, `docker rm -f ${shellQuote(containerName)}`);
  if (result.code !== 0) {
    return {
      ok: false,
      message: `Could not remove the container: ${(result.stderr || result.stdout).trim().slice(0, 300)}`,
    };
  }
  return { ok: true, message: 'Miner container removed.' };
}

/** Recent container logs, oldest first. */
export async function tailLogs(
  session: SshSession,
  containerName: string,
  lines = 200,
): Promise<string> {
  const result = await run(
    session,
    `docker logs --timestamps --tail ${Math.max(1, Math.min(lines, 2000))} ${shellQuote(containerName)} 2>&1 || true`,
  );
  return result.stdout;
}

/** Container name for an order. */
export function containerNameFor(orderId: number): string {
  return `${MINER_CONTAINER_PREFIX}-${orderId}`;
}

/* ------------------------------------------------------------------ */
/* Log parsing                                                          */
/* ------------------------------------------------------------------ */

const HASH_RATE_RE = /([\d.]+)\s*(K|M|G|T)?\s*(?:i?H\/s|it\/s|H\/s)/i;
/**
 * The standalone client reports one rate per trainer, for example
 * `[AVX2] 5.82k it/s | [CUDA] 330 it/s`. The machine is doing all of them at
 * once, so they are added up rather than taking the first one found.
 */
const TRAINER_RATE_RE =
  /\[(AVX512|AVX2|CUDA|SKYLAKE)\]\s*([\d.]+)\s*(K|M|G|T)?\s*(?:i?H\/s|it\/s|H\/s)/gi;
const SOLUTION_RE = /(?:solution|sols?)\D{0,12}(\d[\d,]*)/i;
const EPOCH_RE = /epoch\D{0,8}(\d+)/i;

/** Add up every trainer rate on a log line. */
function sumTrainerRates(text: string): number | undefined {
  TRAINER_RATE_RE.lastIndex = 0;
  let total = 0;
  let found = false;
  let match: RegExpExecArray | null;
  while ((match = TRAINER_RATE_RE.exec(text)) !== null) {
    const value = Number.parseFloat(match[2]);
    if (!Number.isFinite(value)) continue;
    const unit = match[3]?.toUpperCase();
    const multiplier =
      unit === 'K' ? 1e3 : unit === 'M' ? 1e6 : unit === 'G' ? 1e9 : unit === 'T' ? 1e12 : 1;
    total += value * multiplier;
    found = true;
  }
  return found ? total : undefined;
}

/**
 * The client's own log line.
 *
 *   QUBJETSKI 2026-11-04 01:03:50.684 [INFO] E:237 | SHARES: 0/0 | [AVX512] 13.4k it/s
 *
 * The level is in brackets and the timestamp is not RFC3339, so the Docker
 * timestamp shape does not apply.
 */
const CLIENT_LINE_RE =
  /^QUBJETSKI\s+(\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+\[(\w+)\]\s*(.*)$/;

/**
 * Parse miner log output into structured lines.
 *
 * The Jetski client is a closed-source binary, so this parser is deliberately
 * tolerant: it looks for well-known shapes and ignores everything else rather
 * than guessing. The authoritative "is the worker actually mining?" signal is
 * the pool's own heartbeat, not this parser.
 */
export function parseMinerLogs(raw: string, limit = 200): MinerLogLine[] {
  const out: MinerLogLine[] = [];
  const now = Date.now();

  for (const rawLine of raw.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;

    // Docker prefixes each line with an RFC3339 timestamp.
    const timestampMatch = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\s+(.*)$/.exec(line);
    let t = now;
    let text = line;
    let taggedLevel: string | undefined;

    if (timestampMatch) {
      const parsed = Date.parse(timestampMatch[1]);
      if (Number.isFinite(parsed)) t = parsed;
      text = timestampMatch[2];
    } else {
      // The standalone client prints its own timestamp and level.
      const clientMatch = CLIENT_LINE_RE.exec(line);
      if (clientMatch) {
        // The client writes UTC but does not say so, and `Date.parse` would
        // read a zoneless timestamp as local time - which is hours out.
        const parsed = Date.parse(`${clientMatch[1].replace(' ', 'T')}Z`);
        if (Number.isFinite(parsed)) t = parsed;
        taggedLevel = clientMatch[2].toLowerCase();
        text = clientMatch[3];
      }
    }

    const hashMatch = HASH_RATE_RE.exec(text);
    const solMatch = SOLUTION_RE.exec(text);

    let level: MinerLogLine['level'] = 'info';
    if (taggedLevel === 'error' || taggedLevel === 'fatal' || taggedLevel === 'panic') {
      level = 'error';
    } else if (taggedLevel === 'warn' || taggedLevel === 'warning') {
      level = 'warn';
    } else if (/\b(error|fatal|panic|exception|failed)\b/i.test(text)) {
      level = 'error';
    } else if (/\b(warn|warning|deprecated)\b/i.test(text)) {
      level = 'warn';
    } else if (/\b(success|connected|started|mining|running|ready|loaded)\b/i.test(text)) {
      level = 'success';
    }

    const parsedHashRate = hashMatch ? Number.parseFloat(hashMatch[1]) : NaN;
    const unit = hashMatch?.[2]?.toUpperCase();
    const multiplier = unit === 'K' ? 1e3 : unit === 'M' ? 1e6 : unit === 'G' ? 1e9 : unit === 'T' ? 1e12 : 1;
    const trainerTotal = sumTrainerRates(text);

    out.push({
      t,
      text: text.slice(0, 600),
      level,
      hashRate:
        trainerTotal !== undefined
          ? trainerTotal
          : Number.isFinite(parsedHashRate)
            ? parsedHashRate * multiplier
            : undefined,
      solutions: solMatch ? Number.parseInt(solMatch[1].replace(/,/g, ''), 10) : undefined,
    });

    if (out.length >= limit) break;
  }

  return out;
}

/**
 * Decide whether a worker shows real activity.
 *
 * A container that is merely "running" is not evidence of mining: the miner
 * can be alive but disconnected from the pool. Activity requires either
 * observed pool traffic or a log line showing a hash rate.
 */
export function hasActivityEvidence(
  worker: Pick<Worker, 'activityConfirmed' | 'hashRate' | 'logLines'>,
): boolean {
  if (worker.activityConfirmed) return true;
  if (typeof worker.hashRate === 'number' && worker.hashRate > 0) return true;
  return Boolean(worker.logLines?.some((line) => (line.hashRate ?? 0) > 0));
}

/** Extract the epoch number mentioned in recent logs, if any. */
export function detectEpoch(lines: MinerLogLine[]): number | undefined {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const match = EPOCH_RE.exec(lines[i].text);
    if (match) return Number.parseInt(match[1], 10);
  }
  return undefined;
}
