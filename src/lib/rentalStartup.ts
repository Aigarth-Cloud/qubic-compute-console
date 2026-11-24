import type { RentalSession, Worker } from './types';

/**
 * The startup of a rental, as a list of stages.
 *
 * Renting a machine is not one action, it is four, and they happen at very
 * different speeds:
 *
 *   1. Clore accepts the order.
 *   2. Clore boots the container and publishes an SSH address.
 *   3. The console uploads the 11.8 MB miner and starts it.
 *   4. The pool confirms the rig and it starts earning.
 *
 * The operator is billed from the moment the order is accepted, so a screen
 * that only says "done" after the order is created is misleading: the machine
 * is already costing money while it is still booting.
 *
 * This module is deliberately pure - it turns the console's own state into the
 * stages a screen draws - so the logic can be tested without a server, a
 * rental or a pool.
 */

export type StartupStageState = 'done' | 'active' | 'waiting' | 'failed';

export type StartupStageKey = 'order' | 'boot' | 'deploy' | 'mining';

export interface StartupStage {
  key: StartupStageKey;
  /** Short label for the stage. */
  label: string;
  /** One line saying what is happening right now. */
  detail: string;
  state: StartupStageState;
}

export interface RentalStartup {
  stages: StartupStage[];
  /** The miner is running and the pool has confirmed the rig. */
  complete: boolean;
  /** Something stopped: the order ended, or the deployment failed. */
  failed: boolean;
  /** A short line for the top of the tracker. */
  headline: string;
  /**
   * The rental is live but has no miner, so somebody has to deploy one.
   *
   * This is the case where the console cannot finish on its own: the operator
   * either presses the button or switches auto-deploy on.
   */
  needsMiner: boolean;
}

/**
 * Work out where a rental has got to.
 *
 * The order of the checks matters. A worker in `deploying` is a worker that
 * exists but has not started, so the deployment stage is still running; and a
 * worker in `starting` has the miner on the machine but no pool activity yet,
 * so the mining stage is still running.
 */
export function rentalStartup(input: {
  session?: RentalSession;
  worker?: Worker;
}): RentalStartup {
  const session = input.session;
  const worker = input.worker;

  const orderEnded =
    session?.status === 'expired' || session?.status === 'cancelled';
  const orderFailed = session?.status === 'unknown';

  const stages: StartupStage[] = [];

  // 1. The order itself.
  stages.push({
    key: 'order',
    label: 'Order submitted',
    detail: session
      ? `Clore accepted order #${session.id} for ${session.label}.`
      : 'Waiting for Clore to accept the order.',
    state: session ? 'done' : 'active',
  });

  // 2. The container. Clore publishes the SSH address with it, so this stage
  //    is what makes the machine reachable at all.
  const booted = session?.status === 'active';
  stages.push({
    key: 'boot',
    label: 'Machine booting',
    detail: orderEnded
      ? `The order is ${session?.status}, so the machine is not coming up.`
      : booted
        ? session?.ssh
          ? `Clore is running the machine at ${session.ssh.host}:${session.ssh.port}.`
          : 'Clore is running the machine and has published its address.'
        : 'Clore is starting the container. The SSH address comes with it.',
    state: orderEnded || orderFailed ? 'failed' : booted ? 'done' : 'active',
  });

  // 3. The miner. The upload is the slow part: 11.8 MB over Clore's proxy.
  const deployState: StartupStageState = !worker
    ? 'waiting'
    : worker.status === 'failed'
      ? 'failed'
      : worker.status === 'deploying'
        ? 'active'
        : worker.status === 'starting'
          ? 'done'
          : worker.status === 'running'
            ? 'done'
            : 'waiting';

  stages.push({
    key: 'deploy',
    label: 'Miner deploying',
    detail: !worker
      ? 'The miner has not been deployed to this machine yet.'
      : worker.status === 'failed'
        ? (worker.error ?? 'The deployment failed.')
        : worker.status === 'deploying'
          ? 'Uploading the 11.8 MB client. The first upload can take a few minutes.'
          : worker.status === 'starting'
            ? 'The miner is on the machine, waiting for the pool to see it.'
            : worker.status === 'running'
              ? 'The miner is deployed and running.'
              : worker.status === 'stopped'
                ? 'The miner is stopped.'
                : 'The miner is on the machine.',
    state: deployState,
  });

  // 4. The pool. Only a confirmed rig earns, so this is the stage the whole
  //    startup is really waiting for.
  const miningState: StartupStageState = worker?.status === 'running'
    ? 'done'
    : worker?.status === 'failed'
      ? 'failed'
      : worker?.status === 'deploying' || worker?.status === 'starting'
        ? 'active'
        : 'waiting';

  stages.push({
    key: 'mining',
    label: 'Miner running',
    detail: worker?.status === 'running'
      ? 'The pool has confirmed the rig. It is mining.'
      : worker?.status === 'failed'
        ? 'The rig never reached the pool.'
        : worker?.status === 'deploying'
          ? 'Waiting for the miner to reach the pool.'
          : worker?.status === 'starting'
            ? 'Waiting for the pool to confirm the rig.'
            : 'The rig is not mining yet.',
    state: miningState,
  });

  const complete = worker?.status === 'running';
  const failed = orderEnded || orderFailed || worker?.status === 'failed';

  return {
    stages,
    complete,
    failed,
    headline: complete
      ? 'The miner is running.'
      : failed
        ? 'The startup stopped.'
        : 'Starting up.',
    needsMiner:
      session?.status === 'active' &&
      (!worker || worker.status === 'stopped' || worker.status === 'failed'),
  };
}
