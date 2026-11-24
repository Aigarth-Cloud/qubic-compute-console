import type { RentalSession, Worker } from '../types';

/**
 * Decisions about starting a miner on a rental.
 *
 * These live apart from the engine so they can be reasoned about and tested
 * without a running monitor, an SSH connection or the Clore API.
 */

export interface AutoDeployOptions {
  /** How many times to try before giving up on a rental. */
  maxAttempts: number;
  /** How long to wait between attempts. */
  retryMs: number;
}

/**
 * The alias the console gives a miner on an order.
 *
 * The pool keys its rigs by alias, so the alias is also how a miner that the
 * console lost track of is found again.
 */
export function defaultAliasForOrder(orderId: number): string {
  return `qrc-${orderId}`;
}

/**
 * Does this worker stop its rental from getting a miner?
 *
 * Three states do not block, and all three mean the same thing: the machine
 * has no miner on it and the rental is still being paid for.
 *
 * - **failed**: the upload failed. The next attempt is exactly what is wanted.
 * - **idle**: no miner has ever been deployed here.
 * - **stopped with no `stoppedAt`**: the miner is *gone*, not stopped on
 *   purpose. Clore recreates containers and the replacement starts with an
 *   empty filesystem, so the process simply disappears. The console reached
 *   the machine and saw it missing, which is what sets this state.
 *
 * Everything else blocks: a miner that is running, starting or being
 * uploaded, and a miner the operator stopped or removed on purpose. The
 * operator's own actions set `stoppedAt`, which is what separates the two
 * meanings of "stopped".
 */
export function blocksAutoDeploy(worker: Worker): boolean {
  if (worker.status === 'failed') return false;
  if (worker.status === 'idle') return false;
  if (worker.status === 'stopped') return typeof worker.stoppedAt === 'number';
  return true;
}

/**
 * The rentals that should get a miner deployed right now.
 *
 * A rental qualifies when it is active, Clore has published its SSH details,
 * no live worker exists for it yet, and it has not exhausted its attempts.
 * The retry delay keeps a machine that is still booting from being hammered
 * with upload attempts.
 *
 * A worker that **failed** does not block the rental. A failed deployment
 * left the machine without a miner, and the rental is still being paid for,
 * so the next attempt is exactly what is wanted. A worker whose miner has
 * **vanished** does not block it either - see `blocksAutoDeploy`. A worker
 * that was stopped on purpose does block it: the operator asked for it to be
 * stopped.
 *
 * A **paused** rental is skipped. Clore has suspended the container and
 * publishes no SSH port, so there is nothing to connect to. Trying anyway
 * would spend an attempt on a machine that cannot answer, and the budget
 * would be gone by the time Clore resumes the rental - which is exactly when
 * the miner is needed.
 */
export function selectAutoDeployTargets(
  sessions: RentalSession[],
  workers: Worker[],
  now: number,
  options: AutoDeployOptions,
): RentalSession[] {
  const workerOrders = new Set(
    workers.filter(blocksAutoDeploy).map((worker) => worker.orderId),
  );

  return sessions.filter((session) => {
    if (session.status !== 'active') return false;
    // Clore has suspended the container. There is nothing to deploy to yet.
    if (session.paused) return false;
    // Clore publishes the SSH endpoint a moment after the order starts.
    if (!session.ssh) return false;
    if (workerOrders.has(session.id)) return false;

    const attempts = session.autoDeploy?.attempts ?? 0;
    if (attempts >= options.maxAttempts) return false;

    const lastAttemptAt = session.autoDeploy?.lastAttemptAt ?? 0;
    if (now - lastAttemptAt < options.retryMs) return false;

    return true;
  });
}

/**
 * The rentals whose miner is already running on the pool but which the
 * console has no worker record for.
 *
 * A deployment can be interrupted after the miner is already running - a
 * browser tab closed, a proxy gave up waiting for the upload. The miner keeps
 * mining and the operator keeps paying, but nothing in the console tracks it.
 */
export function selectAdoptableRentals(
  sessions: RentalSession[],
  workers: Worker[],
  runningAliases: Set<string>,
): RentalSession[] {
  const workerOrders = new Set(workers.map((w) => w.orderId));

  return sessions.filter(
    (session) =>
      session.status === 'active' &&
      !workerOrders.has(session.id) &&
      runningAliases.has(defaultAliasForOrder(session.id)),
  );
}

/**
 * The deployments that have clearly died.
 *
 * The worker record is written before the upload starts, so a deployment that
 * dies with the record still saying `deploying` leaves a worker the console
 * believes is on its way. The per-worker check skips `deploying` workers -
 * correctly, because an upload in flight has no miner on the machine yet - so
 * nothing would ever settle it.
 *
 * The upload fails loudly when it stalls, but a console that is restarted
 * mid-deploy loses that promise entirely. This is the backstop.
 */
export function selectStaleDeployments(workers: Worker[], now: number, timeoutMs: number): Worker[] {
  return workers.filter(
    (worker) =>
      worker.status === 'deploying' &&
      typeof worker.deployedAt === 'number' &&
      now - worker.deployedAt > timeoutMs,
  );
}
