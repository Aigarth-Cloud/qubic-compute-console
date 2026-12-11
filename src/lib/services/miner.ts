import { containerNameFor, deployMiner, detectEnvironment, parseMinerLogs, removeContainer, startContainer, stopContainer, tailLogs } from '../miner/deploy';
import { cpuTrainerWarning } from '../engine/cpuTrainer';
import {
  buildDeployLockCommand,
  buildDeployUnlockCommand,
  buildDirectBinaryDownloadCommand,
  buildStartCommand,
  buildStopCommand,
  deployBinaryMiner,
  inspectMinerProcess,
  MINER_LAUNCHER_REMOTE_PATH,
  MINER_BINARY_REMOTE_PATH,
  QLI_BINARY_REMOTE_PATH,
  prepareLocalAssets,
  readMinerMode,
  tailMinerLog,
  stopMinerProcess,
  writeLauncherScript,
  deployPearlMiner,
  type BinaryMinerOptions,
} from '../miner/binary';
import { describeMode } from '../miner/mode';
import { collectTelemetry } from '../miner/telemetry';
import { pushEvent, mutateState, readState } from '../store';
import {
  SshSession,
  shellQuote,
  pinnedHostKey,
  probeHostKey,
  replacePinnedHostKey,
} from '../ssh/client';
import { decideHostKey } from '../engine/hostKey';
import type { RentalSession, Worker } from '../types';
import type { DeployMinerInput } from '../validation';
import { cloreClient, currentSettings } from './shared';

/**
 * Miner lifecycle: deploy, stop, start and inspect the Jetski miner that runs
 * on a rented machine.
 *
 * The container is driven over SSH. There is no management API on the Jetski
 * image - its entrypoint starts the client and the container's stdout is the
 * only log - so `docker logs` is the log source and `docker start/stop` is the
 * control surface.
 */

export class MinerError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'MinerError';
    this.status = status;
  }
}

/** Build a pool-unique worker alias. */
export function buildAlias(prefix: string, orderId: number, taken: string[]): string {
  const base = `${prefix}-${orderId}`.replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 28);
  if (!taken.includes(base)) return base;
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const suffix = Math.random().toString(36).slice(2, 6);
    const candidate = `${base}-${suffix}`.slice(0, 32);
    if (!taken.includes(candidate)) return candidate;
  }
  return `${base}-${Date.now().toString(36).slice(-4)}`.slice(0, 32);
}

/**
 * Work out the pool alias a deployment should use.
 *
 * The pool identifies a rig by its alias and the console matches a rig to its
 * share history by that same alias, so a redeploy of a rental that already
 * has a worker has to keep the alias that worker was using. Minting a new one
 * orphans the shares earned under the old alias and restarts the rig at zero.
 */
export function resolveWorkerAlias(input: {
  prefix: string;
  orderId: number;
  /** An alias the operator asked for by name. */
  requestedAlias?: string;
  /** The alias the rental's existing worker was using, if it has one. */
  existingAlias?: string;
  /** Aliases already used by other rentals. */
  takenAliases: string[];
}): string {
  const alias =
    input.requestedAlias ||
    input.existingAlias ||
    buildAlias(input.prefix, input.orderId, input.takenAliases);
  if (input.takenAliases.includes(alias)) {
    throw new MinerError(`The alias "${alias}" is already used by another rental.`, 409);
  }
  return alias;
}

export interface DeployResult {
  worker: Worker;
  message: string;
  warnings: string[];
}

export async function deployMinerToRental(
  input: DeployMinerInput,
): Promise<DeployResult> {
  const state = readState();
  const session = state.sessions.find((s) => s.id === input.orderId);
  if (!session) {
    throw new MinerError(`Order ${input.orderId} is not tracked by this console.`, 404);
  }
  if (session.status !== 'active') {
    throw new MinerError(
      `Order ${input.orderId} is ${session.status}. Clore has to confirm the rental before a miner can be deployed.`,
      409,
    );
  }
  if (!session.ssh) {
    throw new MinerError(
      'The SSH details for this rental are not available yet. Clore usually provides them a minute or two after the order starts.',
      409,
    );
  }

  const existing = state.workers.find((w) => w.orderId === input.orderId);
  if (existing && (existing.status === 'running' || existing.status === 'starting')) {
    throw new MinerError('A miner is already deployed for this rental.', 409);
  }
  // A miner that is still being uploaded is on its way to the machine. A
  // second deployment on top of it would leave two miners fighting over the
  // summary API port on one box: each restart cancels the other's work and the
  // rig looks healthy while it earns nothing. The manual button and the
  // engine's automatic deployment both come through here, so the check has to
  // be here too.
  if (existing && existing.status === 'deploying') {
    throw new MinerError(
      'A miner is already being deployed for this rental. Wait for that one to finish.',
      409,
    );
  }

  // The pool identifies a rig by its alias, and the console recognises a rig
  // across a redeploy by the same alias. A rental that already has a worker
  // therefore keeps that worker's alias: a container that was recreated and
  // has to be deployed again must not mint a new name, or the shares earned
  // under the old alias are orphaned and the rig starts from zero.
  const taken = state.workers.filter((w) => w.orderId !== input.orderId).map((w) => w.alias);
  const alias = resolveWorkerAlias({
    prefix: currentSettings().workerAliasPrefix,
    orderId: input.orderId,
    requestedAlias: input.alias,
    existingAlias: existing?.alias,
    takenAliases: taken,
  });

  const warnings: string[] = [];
  const containerName = containerNameFor(input.orderId);
  const settings = currentSettings();

  let ssh: SshSession | null = null;
  try {
    ssh = await SshSession.connect({
      endpoint: session.ssh,
      pinHostKeys: settings.pinHostKeys,
    });

    const environment = await detectEnvironment(ssh);

    // A Clore rental is itself a container: there is never a Docker daemon
    // inside one, so the official image cannot be run there. The miner ships
    // a standalone client binary in that same image, and that is what gets
    // uploaded and started instead. A host that does provide a daemon and an
    // NVIDIA container runtime still uses the image path.
    const runtime: 'docker' | 'binary' =
      environment.dockerPresent && environment.gpuRuntimeAvailable ? 'docker' : 'binary';

    if (input.gpuCards || input.cpuAffinity) {
      if (runtime !== 'binary' || input.mode === 'qli' || input.network === 'pearl') {
        throw new MinerError('Explicit GPU and CPU reservations currently require the standalone Jetski miner.', 400);
      }
      if (input.gpuCards) {
        if (input.useGpu !== true) throw new MinerError('Select GPU mining when reserving miner GPU indices.', 400);
        const cards = input.gpuCards.split(',').map(Number);
        if (new Set(cards).size !== cards.length || cards.some((card) => card >= environment.gpus.length)) {
          throw new MinerError(`GPU reservation must name distinct indices from 0 to ${environment.gpus.length - 1}.`, 400);
        }
      }
      if (input.cpuAffinity) {
        if (input.useCpu !== true || !input.threads) {
          throw new MinerError('CPU reservation requires CPU mining and an explicit mining thread count.', 400);
        }
        const cpus = input.cpuAffinity.split(',').flatMap((part) => {
          const [first, last = first] = part.split('-').map(Number);
          if (last < first || last - first >= environment.cpuCount) {
            throw new MinerError('CPU affinity range is outside this rental.', 400);
          }
          return Array.from({ length: last - first + 1 }, (_, offset) => first + offset);
        });
        if (cpus.length === 0 || cpus.length > environment.cpuCount || new Set(cpus).size !== cpus.length ||
            cpus.some((cpu) => cpu >= environment.cpuCount)) {
          throw new MinerError('CPU affinity must name distinct logical CPUs available on the rental.', 400);
        }
        if (input.threads && input.threads > cpus.length) {
          throw new MinerError('Mining thread count cannot exceed the reserved CPU affinity.', 400);
        }
        const available = await ssh.exec(`command -v taskset >/dev/null 2>&1 && taskset -c ${shellQuote(input.cpuAffinity)} true`);
        if (available.code !== 0) throw new MinerError('This rental cannot apply the requested CPU affinity with taskset.', 409);
        const reading = await collectTelemetry(ssh);
        if (reading?.cpu?.limitCores && input.threads && input.threads * 2 > reading.cpu.limitCores) {
          throw new MinerError('The container CPU quota is too small to reserve half its cores for mining and half for jobs.', 409);
        }
      }
    }

    if (runtime === 'binary' && environment.dockerPresent) {
      warnings.push(
        'The machine has Docker but no NVIDIA container runtime, so the GPU cannot be passed into a container. ' +
          'Running the miner as a standalone process instead, which drives the GPU directly.',
      );
    }

    // Omitted backend flags use the operator's saved default. Explicit flags
    // remain available for a one-off deployment from an API client.
    const network = input.network ?? 'qubic';
    let useGpu = network === 'pearl' ? true : input.useGpu ?? settings.miningMode === 'cpu-gpu';
    // `null` means the operator did not choose: the console decides from what
    // the machine actually supports.
    let useCpu: boolean | null = network === 'pearl' ? false : input.useCpu ?? null;

    // A GPU the CUDA trainer cannot use is worse than no GPU at all: passing
    // it through would fail inside the container and could take the whole
    // client down with it.
    const usableGpus = environment.gpus.filter(
      (gpu) => gpu.cudaCapable && (runtime === 'docker' || environment.cudaLibraryPresent),
    );
    if (useGpu && environment.gpuPresent && usableGpus.length === 0) {
      const names = environment.gpus.map((g) => `${g.name} (capability ${g.computeCap ?? 'unknown'})`);
      const reason =
        runtime === 'binary' && !environment.cudaLibraryPresent
          ? 'the CUDA driver library is not reachable from the container'
          : 'the CUDA trainer does not support it';
      warnings.push(
        `The GPU on this machine cannot run the CUDA trainer: ${names.join(', ')} (${reason}). Mining on the CPU instead.`,
      );
      useGpu = false;
      useCpu = true;
    }

    if (useGpu && !environment.gpuPresent) {
      if (environment.cpuCount < 2) {
        throw new MinerError(
          'This machine has no NVIDIA GPU and too few CPU cores to mine with. Pick a GPU machine.',
          409,
        );
      }
      warnings.push('No GPU detected on this machine; the miner will use the CPU instead.');
      useGpu = false;
      useCpu = true;
    }

    // The CPU trainer is the bigger earner on Qubic - the Jetski AVX512
    // trainer carries roughly two thirds of the pool's hash rate - so turn it
    // on whenever the machine's CPU supports it, unless the operator
    // explicitly turned it off.
    if (network === 'qubic' && useCpu === null) {
      if (environment.avx512 || environment.avx2) {
        useCpu = true;
        warnings.push(
          environment.avx512
            ? 'Enabled the CPU trainer as well: this CPU supports AVX-512, which is where most of the pool hash rate comes from.'
            : 'Enabled the CPU trainer as well: this CPU supports AVX2.',
        );
      } else {
        useCpu = false;
      }
    }

    // A CPU with AVX-512 but no VNNI is a trap: the client picks the AVX-512
    // trainer, the trainer dies with an illegal instruction, and the client
    // never falls back to AVX2 - it resets its crash counter and picks the
    // same build again. The rig looks healthy and the CPU trainer contributes
    // nothing, so this is worth saying out loud.
    const trainerWarning = cpuTrainerWarning({
      avx512: environment.avx512,
      avx512vnni: environment.avx512vnni,
    });
    if (trainerWarning) warnings.push(trainerWarning);

    const cpuEnabled = useCpu === true;

    if (!useGpu && !cpuEnabled) {
      throw new MinerError(
        'This machine has no GPU the CUDA trainer can use, and its CPU does not support AVX2 or AVX-512, so it cannot mine.',
        400,
      );
    }

    const wallet = network === 'pearl' ? settings.pearlWallet : settings.qubicWallet;
    if (!wallet) throw new MinerError(network === 'pearl' ? 'Save a Pearl PRL address before deploying.' : 'Save a QUBIC wallet before deploying.', 400);

    // Another deployment for this rental may have started while this one was
    // connecting and reading the machine. Two miners on one box fight over the
    // summary API port and cancel each other's work, and the rig looks healthy
    // while it earns nothing - so the check is repeated here, where the record
    // is about to be written. A record that was written by another deployment
    // carries a newer `deployedAt` than the one this call read.
    const inFlight = readState().workers.find((w) => w.orderId === input.orderId);
    if (inFlight && inFlight.status === 'deploying' && inFlight.deployedAt !== existing?.deployedAt) {
      throw new MinerError(
        'A miner is already being deployed for this rental. Wait for that one to finish.',
        409,
      );
    }

    // The worker record is written BEFORE the upload starts.
    //
    // Uploading the 12 MB client to a slow uplink takes minutes, and a client
    // that gives up waiting (a browser tab closed, a proxy timeout) will tear
    // the request down. If the record were only written at the end, the miner
    // would be running on the machine with nothing in the console tracking
    // it - an invisible miner on a machine the operator is still paying for.
    const worker: Worker = {
      id: existing?.id ?? `w_${input.orderId}_${Date.now().toString(36)}`,
      orderId: input.orderId,
      network,
      alias,
      containerName,
      image: network === 'pearl' ? 'standalone Pearl JETSKI-Miner' : runtime === 'binary' ? 'standalone binary (jetskipool/miner@digest)' : existing?.image ?? '',
      runtime,
      status: 'deploying',
      mode: input.mode,
      useGpu,
      useCpu: cpuEnabled,
      threads: input.threads,
      gpuCards: input.gpuCards,
      cpuAffinity: input.cpuAffinity,
      deployedAt: Date.now(),
      lastCheckedAt: Date.now(),
      containerUp: false,
      activityConfirmed: false,
      logLines: [],
      environment: {
        dockerPresent: environment.dockerPresent,
        dockerVersion: environment.dockerVersion,
        gpuPresent: environment.gpuPresent,
        gpus: environment.gpus,
        cpuCount: environment.cpuCount,
        avx512: environment.avx512,
        avx512vnni: environment.avx512vnni,
        avx2: environment.avx2,
        memoryGb: environment.memoryGb,
        gpuRuntimeAvailable: environment.gpuRuntimeAvailable,
        cudaLibraryPresent: environment.cudaLibraryPresent,
      },
    };

    mutateState((s) => {
      const index = s.workers.findIndex((w) => w.id === worker.id);
      if (index >= 0) s.workers[index] = worker;
      else s.workers.push(worker);
    });

    pushEvent({
      severity: 'info',
      scope: 'miner',
      message: `Deploying miner "${alias}" to order ${input.orderId}. The upload can take a few minutes.`,
      orderId: input.orderId,
      workerId: worker.id,
    });

    let result: { ok: boolean; message: string; logs?: string };
    try {
      if (runtime === 'binary') {
        if (network === 'pearl') {
          result = await deployPearlMiner(ssh, { alias, wallet });
        } else {
        const binaryOptions: BinaryMinerOptions = {
          alias,
          wallet,
          mode: input.mode,
          useGpu,
          useCpu: cpuEnabled,
          threads: input.threads,
          gpuVersion: 'CUDA',
          gpuCards: input.gpuCards ?? 'all',
          cpuAffinity: input.cpuAffinity,
          forceSftp: input.forceSftp,
          // Keep the CPU trainer from starving `sshd` and the autossh tunnel
          // that keeps the rental reachable.
          nice: 5,
        };
        const assets = await prepareLocalAssets(binaryOptions);
        const deployed = await deployBinaryMiner(ssh, {
          ...binaryOptions,
          localBinaryPath: assets.binaryPath,
          localLauncherPath: assets.launcherPath,
        });
        result = { ok: deployed.ok, message: deployed.message, logs: deployed.logs };
        if (deployed.preflight) {
          for (const line of deployed.preflight) {
            pushEvent({
              severity: 'info',
              scope: 'miner',
              message: `Connectivity check: ${line}`,
              orderId: input.orderId,
              workerId: worker.id,
            });
          }
        }
        }
      } else {
        result = await deployMiner(ssh, {
          containerName,
          alias,
          wallet,
          mode: input.mode,
          useGpu,
          useCpu: cpuEnabled,
          threads: input.threads,
          forceCpu: input.forceCpu,
        });
      }
    } catch (error) {
      const message = (error as Error).message;
      mutateState((s) => {
        const target = s.workers.find((w) => w.id === worker.id);
        if (target) {
          target.status = 'failed';
          target.error = message;
        }
      });
      pushEvent({
        severity: 'error',
        scope: 'miner',
        message: `Miner deployment failed for order ${input.orderId}: ${message}`,
        orderId: input.orderId,
        workerId: worker.id,
      });
      throw error;
    }

    if (!result.ok) {
      mutateState((s) => {
        const target = s.workers.find((w) => w.id === worker.id);
        if (target) {
          target.status = 'failed';
          target.error = result.message;
        }
      });
      pushEvent({
        severity: 'error',
        scope: 'miner',
        message: `Miner deployment failed for order ${input.orderId}: ${result.message}`,
        orderId: input.orderId,
        workerId: worker.id,
      });
      throw new MinerError(result.message, 502);
    }

    mutateState((s) => {
      const target = s.workers.find((w) => w.id === worker.id);
      if (target) {
        target.status = 'starting';
        target.containerUp = true;
        target.error = undefined;
        // The miner is on the machine now, so a deliberate stop no longer
        // applies: if this machine loses the miner again it should be put
        // back, not left alone.
        target.stoppedAt = undefined;
      }
      // The attempt budget is for one deployment, not for the life of the
      // rental. Without this the counter only ever climbs, and a rental that
      // had been deployed once could never be redeployed after its container
      // was recreated.
      const session = s.sessions.find((x) => x.id === input.orderId);
      if (session) session.autoDeploy = { attempts: 0 };
    });

    pushEvent({
      severity: 'success',
      scope: 'miner',
      message: `Miner "${alias}" deployed to order ${input.orderId} as ${containerName}. Waiting for pool activity.`,
      orderId: input.orderId,
      workerId: worker.id,
    });

    return { worker: { ...worker, status: 'starting', containerUp: true }, message: `Miner ${alias} deployed.`, warnings };
  } finally {
    ssh?.close();
  }
}

/* ------------------------------------------------------------------ */
/* Worker actions                                                        */
/* ------------------------------------------------------------------ */

export interface WorkerActionResult {
  message: string;
  worker: Worker;
}

/**
 * Accept a changed SSH host key for a rental, deliberately.
 *
 * Clore recreates a container when it loses one, and the replacement has a new
 * SSH host key. The console refuses to connect to an address whose key
 * changed - that is the whole point of pinning - but a recreated container is
 * a routine event on this fleet, not an attack, and the refusal leaves a
 * paid-for rental unreachable with nothing the operator can do about it.
 *
 * So the change is accepted only when the operator asks for it, only for a
 * rental this account still holds a live Clore order for, and the old and new
 * fingerprints are both recorded in the event log.
 */
async function acceptChangedHostKey(
  worker: Worker,
  session: RentalSession,
): Promise<WorkerActionResult> {
  const endpoint = session.ssh!;

  // The order must still be live with Clore. Otherwise there is no rental to
  // connect to, and nothing whose identity is worth trusting.
  const clore = cloreClient();
  if (!clore) {
    throw new MinerError('Add your Clore API key in Settings before accepting a host key.', 401);
  }
  const orders = await clore.getMyOrders();
  const live = orders.find((o) => o.id === session.id && !o.expired);
  if (!live) {
    throw new MinerError(
      `Order ${session.id} is not an active Clore order any more, so there is no rental to accept a host key for.`,
      409,
    );
  }

  const probed = await probeHostKey(endpoint);
  const decision = decideHostKey({
    pinned: pinnedHostKey(probed.address, endpoint.port),
    observed: probed.fingerprint,
    orderIsLive: true,
    operatorAsked: true,
  });
  if (decision.action !== 'accept') {
    throw new MinerError(decision.reason, 409);
  }
  const { previous } = replacePinnedHostKey(probed.address, endpoint.port, probed.fingerprint);

  pushEvent({
    severity: 'warn',
    scope: 'ssh',
    message:
      `Accepted a changed SSH host key for order ${session.id} at ${probed.address}:${endpoint.port}: ` +
      `${previous ?? 'nothing pinned'} -> ${probed.fingerprint}. Clore gives a recreated container a new key; ` +
      'confirm the machine is the expected one.',
    orderId: session.id,
    workerId: worker.id,
  });

  return {
    message: `The host key for ${probed.address}:${endpoint.port} is now pinned as ${probed.fingerprint}.`,
    worker,
  };
}

export async function performWorkerAction(
  workerId: string,
  action:
    | 'stop'
    | 'start'
    | 'restart'
    | 'remove'
    | 'refresh'
    | 'accept-host-key'
    | 'switch-mode'
    | 'switch-backends',
  mode?: 'pplns' | 'solo' | 'qli',
  backend?: 'cpu' | 'cpu-gpu',
): Promise<WorkerActionResult> {
  const state = readState();
  const worker = state.workers.find((w) => w.id === workerId);
  if (!worker) {
    throw new MinerError('Unknown worker.', 404);
  }
  const session = state.sessions.find((s) => s.id === worker.orderId);
  if (!session) {
    throw new MinerError('The rental for this worker is unknown.', 404);
  }

  if (action === 'refresh') {
    return { message: 'The engine refreshes worker state every cycle.', worker };
  }

  if (!session.ssh) {
    throw new MinerError('No SSH details are available for this rental.', 409);
  }

  // Accepting a changed key is handled before the pinned connection is
  // attempted, because that connection is exactly what fails.
  if (action === 'accept-host-key') {
    return await acceptChangedHostKey(worker, session);
  }

  const settings = currentSettings();
  let ssh: SshSession | null = null;
  try {
    ssh = await SshSession.connect({
      endpoint: session.ssh,
      pinHostKeys: settings.pinHostKeys,
    });

    let message: string;
    /** The mode the miner was switched to, when this action switched it. */
    let switchedMode: 'pplns' | 'solo' | 'qli' | undefined;
    let switchedBackend: 'cpu' | 'cpu-gpu' | undefined;
    const isBinary = worker.runtime === 'binary';
    switch (action) {
      case 'stop': {
        const result = isBinary
          ? await stopMinerProcess(ssh)
          : await stopContainer(ssh, worker.containerName);
        if (!result.ok) throw new MinerError(result.message, 502);
        message = result.message;
        break;
      }
      case 'start': {
        if (isBinary) {
          // Anything already running is stopped first. Starting a second
          // client on the same box leaves two of them fighting over the
          // summary API port, and each restart cancels the other's work.
          await stopMinerProcess(ssh);
          const started = await ssh.exec(buildStartCommand());
          if (started.code !== 0) {
            throw new MinerError(
              `Could not start the miner: ${(started.stderr || started.stdout).trim().slice(0, 300)}`,
              502,
            );
          }
          message = 'Miner started.';
        } else {
          const result = await startContainer(ssh, worker.containerName);
          if (!result.ok) throw new MinerError(result.message, 502);
          message = result.message;
        }
        break;
      }
      case 'restart': {
        if (isBinary) {
          await stopMinerProcess(ssh);
          const started = await ssh.exec(buildStartCommand());
          if (started.code !== 0) {
            throw new MinerError(
              `Could not restart the miner: ${(started.stderr || started.stdout).trim().slice(0, 300)}`,
              502,
            );
          }
          message = 'Miner restarted.';
        } else {
          await stopContainer(ssh, worker.containerName);
          const result = await startContainer(ssh, worker.containerName);
          if (!result.ok) throw new MinerError(result.message, 502);
          message = 'Miner restarted.';
        }
        break;
      }
      case 'switch-mode': {
        if (!isBinary) {
          throw new MinerError(
            'This miner runs as a container, so its pool is fixed when it is deployed. ' +
              'Deploy it again with the other mode to switch it.',
            400,
          );
        }
        const target = mode ?? (worker.mode === 'solo' ? 'pplns' : worker.mode === 'pplns' ? 'solo' : 'qli');
        if (target === 'qli' && (worker.gpuCards || worker.cpuAffinity)) {
          throw new MinerError('This miner has reserved GPUs or CPUs. QLI mode has not been verified to preserve that split.', 409);
        }
        const wallet = settings.qubicWallet;
        if (!wallet) {
          throw new MinerError(
            'No Qubic wallet is configured, so the miner cannot be restarted.',
            409,
          );
        }

        // What the machine is doing, not what the record says. The record can
        // be wrong - a switch that did not take leaves it describing a mode
        // the rig is not in - and the control has to act on the machine.
        const before = await readMinerMode(ssh);
        if (before === target) {
          if (worker.mode !== target) {
            // The record was wrong and the machine was already right.
            mutateState((s) => {
              const t = s.workers.find((w) => w.id === worker.id);
              if (t) t.mode = target;
            });
          }
          message = `The miner is already mining in ${describeMode(target)} mode.`;
          break;
        }

        // The launcher carries the pool flag, so only that file is rewritten.
        // The client binary is already on the machine and does not change,
        // which is why a switch takes a second instead of a full upload.
        const launcherPath = writeLauncherScript({
          alias: worker.alias,
          wallet,
          mode: target,
          useGpu: worker.useGpu,
          useCpu: worker.useCpu,
          threads: worker.threads,
          gpuVersion: 'CUDA',
          gpuCards: worker.gpuCards ?? 'all',
          cpuAffinity: worker.cpuAffinity,
          nice: 5,
        });

        // The deploy lock, for the same reason the deploy path takes it: a
        // switch that overlaps a deployment would leave two launchers on the
        // box, and two clients on one machine cancel each other's work.
        const lock = await ssh.exec(buildDeployLockCommand());
        if (!lock.stdout.trim().includes('acquired')) {
          throw new MinerError(
            'Another deployment of this machine is already running. ' +
              'Wait for it to finish before switching the pool - two miners on one box ' +
              'fight over the same port and neither of them earns.',
            409,
          );
        }

        try {
          const binaryPath = target === 'qli' ? QLI_BINARY_REMOTE_PATH : MINER_BINARY_REMOTE_PATH;
          const available = await ssh.exec(`test -x ${shellQuote(binaryPath)}`);
          if (available.code !== 0) {
            const downloaded = await ssh.exec(buildDirectBinaryDownloadCommand(target), 240_000);
            if (downloaded.code !== 0 || !downloaded.stdout.includes('direct-download-ok')) {
              throw new MinerError(
                `Could not prepare the ${describeMode(target)} client: ${(downloaded.stderr || downloaded.stdout).trim().slice(0, 300)}`,
                502,
              );
            }
          }
          // The upload renames into place, so the launcher that is running at
          // this moment keeps reading the old file until it is stopped below.
          await ssh.uploadFile(launcherPath, MINER_LAUNCHER_REMOTE_PATH, 0o755);
          await ssh.exec(buildStopCommand());
          const started = await ssh.exec(buildStartCommand());
          if (started.code !== 0) {
            throw new MinerError(
              `Could not restart the miner in the new mode: ${(started.stderr || started.stdout).trim().slice(0, 300)}`,
              502,
            );
          }
        } finally {
          await ssh.exec(buildDeployUnlockCommand());
        }

        await new Promise((resolve) => setTimeout(resolve, 5000));
        const status = await inspectMinerProcess(ssh);
        if (!status.running) {
          const output = await tailMinerLog(ssh, 40);
          throw new MinerError(
            'The miner did not stay running in the new mode. ' +
              (output.trim()
                ? `Last output: ${output.trim().slice(-400)}`
                : 'It produced no output at all.'),
            502,
          );
        }
        if (status.processes > 1) {
          throw new MinerError(
            `There are ${status.processes} miner processes on this machine. ` +
              'Two clients on one box fight over the same port and neither of them earns.',
            502,
          );
        }

        // The switch is only done when the machine says so. A miner left on
        // its old pool looks perfectly healthy - it connects, hashes and counts
        // shares - so nothing else would ever notice that the switch did
        // nothing at all.
        const observed = await readMinerMode(ssh);
        if (!observed) {
          const output = await tailMinerLog(ssh, 40);
          throw new MinerError(
            'The miner restarted but did not report which pool it joined. ' +
              (output.trim()
                ? `Last output: ${output.trim().slice(-400)}`
                : 'It produced no output at all.'),
            502,
          );
        }
        if (observed !== target) {
          // The record follows the machine, so the control shows the truth
          // even when the switch failed.
          mutateState((s) => {
            const t = s.workers.find((w) => w.id === worker.id);
            if (t) t.mode = observed;
          });
          throw new MinerError(
            `The miner restarted but is still mining in ${describeMode(observed)} mode, ` +
              `not ${describeMode(target)}. The machine was left as it was, so nothing was lost.`,
            502,
          );
        }

        switchedMode = target;
        message =
          `The miner is now mining in ${describeMode(target)} mode. ` +
          'It was restarted, so it takes a moment to register with the new pool.';
        break;
      }
      case 'switch-backends': {
        if (!isBinary) {
          throw new MinerError(
            'This miner runs as a container, so its CPU/GPU selection is fixed when it is deployed. Deploy it again to change it.',
            400,
          );
        }
        const target = backend ?? (worker.useGpu ? 'cpu' : 'cpu-gpu');
        const wallet = settings.qubicWallet;
        if (!wallet) {
          throw new MinerError('No Qubic wallet is configured, so the miner cannot be restarted.', 409);
        }
        if (target === 'cpu' && !worker.useGpu && worker.useCpu) {
          message = 'The miner is already using CPU-only mining.';
          break;
        }
        if (target === 'cpu-gpu' && worker.useGpu && worker.useCpu) {
          message = 'The miner is already using CPU + GPU mining.';
          break;
        }

        const launcherPath = writeLauncherScript({
          alias: worker.alias,
          wallet,
          mode: worker.mode,
          useGpu: target === 'cpu-gpu',
          useCpu: true,
          threads: worker.threads,
          gpuVersion: 'CUDA',
          gpuCards: worker.gpuCards ?? 'all',
          cpuAffinity: worker.cpuAffinity,
          nice: 5,
        });
        const lock = await ssh.exec(buildDeployLockCommand());
        if (!lock.stdout.trim().includes('acquired')) {
          throw new MinerError('Another deployment of this machine is already running. Wait for it to finish before changing mining backends.', 409);
        }
        try {
          await ssh.uploadFile(launcherPath, MINER_LAUNCHER_REMOTE_PATH, 0o755);
          await ssh.exec(buildStopCommand());
          const started = await ssh.exec(buildStartCommand());
          if (started.code !== 0) {
            throw new MinerError(`Could not restart the miner with the new backends: ${(started.stderr || started.stdout).trim().slice(0, 300)}`, 502);
          }
        } finally {
          await ssh.exec(buildDeployUnlockCommand());
        }
        switchedBackend = target;
        message = `The miner is now using ${target === 'cpu' ? 'CPU-only' : 'CPU + GPU'} mining.`;
        break;
      }
      case 'remove': {
        if (isBinary) {
          const result = await stopMinerProcess(ssh);
          if (!result.ok) throw new MinerError(result.message, 502);
          await ssh.exec('rm -rf /root/jetski 2>/dev/null || true');
          message = 'Miner stopped and its files removed.';
        } else {
          const result = await removeContainer(ssh, worker.containerName);
          if (!result.ok) throw new MinerError(result.message, 502);
          message = result.message;
        }
        break;
      }
    }

    let logs = worker.logLines;
    if (action === 'stop' || action === 'start' || action === 'switch-mode' || action === 'switch-backends') {
      const raw = isBinary
        ? await tailMinerLog(ssh, 120)
        : await tailLogs(ssh, worker.containerName, 120);
      logs = parseMinerLogs(raw, 400);
    }

    mutateState((s) => {
      const target = s.workers.find((w) => w.id === worker.id);
      if (!target) return;
      target.logLines = logs;
      target.lastCheckedAt = Date.now();
      if (action === 'stop') {
        target.status = 'stopped';
        target.containerUp = false;
        target.activityConfirmed = false;
        target.stoppedAt = Date.now();
      } else if (action === 'start') {
        target.status = 'starting';
        target.containerUp = true;
      } else if (action === 'switch-mode' && switchedMode) {
        target.mode = switchedMode;
        // The client is up but the pool has not seen it yet, so this is
        // "starting" until the next cycle observes real activity.
        target.status = 'starting';
        target.containerUp = true;
        target.activityConfirmed = false;
        target.lastActivityAt = undefined;
        // The other pool's counters do not carry over: the pool keys a rig
        // by alias and mode, so the new pool starts counting from zero.
        target.hashRate = undefined;
        target.poolSol = undefined;
        target.solutions = undefined;
        target.solPerHour = undefined;
      } else if (action === 'switch-backends' && switchedBackend) {
        target.useGpu = switchedBackend === 'cpu-gpu';
        target.useCpu = true;
        target.status = 'starting';
        target.containerUp = true;
        target.activityConfirmed = false;
        target.lastActivityAt = undefined;
        target.hashRate = undefined;
        target.solPerHour = undefined;
      } else if (action === 'remove') {
        target.status = 'stopped';
        target.containerUp = false;
        target.activityConfirmed = false;
        // Removing the miner is a deliberate act, so it must block an
        // automatic redeploy the same way stopping it does.
        target.stoppedAt = Date.now();
      }
    });

    pushEvent({
      severity: action === 'remove' ? 'warn' : 'info',
      scope: 'miner',
      message: `${worker.alias}: ${message}`,
      orderId: worker.orderId,
      workerId: worker.id,
    });

    const updated = readState().workers.find((w) => w.id === worker.id) as Worker;
    return { message, worker: updated };
  } finally {
    ssh?.close();
  }
}

/** Read the current log lines for a worker from the remote container. */
export async function fetchWorkerLogs(
  workerId: string,
  limit = 200,
): Promise<Worker['logLines']> {
  const state = readState();
  const worker = state.workers.find((w) => w.id === workerId);
  if (!worker) throw new MinerError('Unknown worker.', 404);
  const session = state.sessions.find((s) => s.id === worker.orderId);
  if (!session?.ssh) {
    return worker.logLines ?? [];
  }

  const settings = currentSettings();
  let ssh: SshSession | null = null;
  try {
    ssh = await SshSession.connect({
      endpoint: session.ssh,
      pinHostKeys: settings.pinHostKeys,
    });
    const raw =
      worker.runtime === 'binary'
        ? await tailMinerLog(ssh, limit)
        : await tailLogs(ssh, worker.containerName, limit);
    const lines = parseMinerLogs(raw, 400);
    mutateState((s) => {
      const target = s.workers.find((w) => w.id === workerId);
      if (target) {
        target.logLines = lines;
        target.lastCheckedAt = Date.now();
      }
    });
    return lines;
  } finally {
    ssh?.close();
  }
}
