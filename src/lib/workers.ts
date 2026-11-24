/**
 * Which miners are still ours, and which are history.
 *
 * A worker outlives its rental in the console's records. Cancelling the order
 * stops the miner, but the record stays, because it is what proves what the
 * machine mined and what it cost - and the pool's own accounting keeps
 * counting that machine's earnings after it has gone. Those records used to
 * sit in the same list as the live ones, which made the live ones hard to
 * find.
 *
 * The split is derived from the rental rather than stored as a flag. A flag
 * can disagree with the truth - set while the rental was still live, or never
 * cleared afterwards - and then a dead miner hides among the live ones, or a
 * live one is buried in the archive. The rental is what decides it, and it
 * cannot disagree with itself.
 */

import type { OrderStatus, SessionView, Worker } from './types';

/**
 * Has this rental ended?
 *
 * A cancelled order has been released back to Clore and an expired one ran
 * out of its term. Either way the machine is gone, so a miner on it has
 * nothing left to run.
 */
export function isEndedRental(status: OrderStatus): boolean {
  return status === 'cancelled' || status === 'expired';
}

/**
 * Is this worker finished with?
 *
 * A worker on a live rental is never archived, whatever its own status. A
 * miner that has stopped on a machine we still pay for is something to act
 * on, not history.
 */
export function isArchivedWorker(view: SessionView): boolean {
  return isEndedRental(view.session.status);
}

export interface WorkerSplit {
  /** Workers on rentals this console still holds. */
  current: WorkerSession[];
  /** Workers whose rental has ended. */
  archived: WorkerSession[];
}

/** A session that is known to have a worker on it. */
export interface WorkerSession extends SessionView {
  worker: Worker;
}

/**
 * Split the sessions into the workers that are live and the ones that are
 * archived. Sessions with no worker are not workers at all, so they are left
 * out of both lists.
 */
export function splitWorkers(views: SessionView[]): WorkerSplit {
  const current: WorkerSession[] = [];
  const archived: WorkerSession[] = [];
  for (const view of views) {
    if (!view.worker) continue;
    (isArchivedWorker(view) ? archived : current).push(view as WorkerSession);
  }
  return { current, archived };
}
