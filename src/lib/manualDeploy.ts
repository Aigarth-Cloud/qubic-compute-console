/**
 * When a rental needs a miner, and what the operator can do about it.
 *
 * The console can deploy a miner on its own, but there are states it will not
 * act on: a miner the operator stopped on purpose, a rental Clore has
 * suspended, a machine that is already running one. Those are all decisions
 * that belong to the operator, and the console has to be able to say so out
 * loud rather than quietly doing nothing.
 *
 * This lives apart from the page and from the service so the rule can be
 * reasoned about and tested without an SSH connection or a Clore account.
 */

import type { RentalSession, SessionView, Worker } from './types';

/**
 * What deploying a miner on this rental would mean.
 *
 * - **none**: the console must not deploy here. Either the machine cannot take
 *   one, or it already has one.
 * - **deploy**: the rental has no miner at all.
 * - **redeploy**: the rental has a worker record, but no miner is running on
 *   the machine - the upload failed, the miner was removed, or the container
 *   was recreated and came back empty.
 */
export type MinerAction = 'none' | 'deploy' | 'redeploy';

/**
 * Can a miner be deployed on this rental at all?
 *
 * Three things stop it:
 *
 * - The rental is not active. A cancelled or expired order has no machine.
 * - Clore has suspended the order. A paused container publishes no SSH port,
 *   so there is nothing to connect to.
 * - Clore has not published the SSH endpoint yet. It usually arrives a minute
 *   or two after the order starts.
 */
export function canDeployMiner(session: RentalSession): boolean {
  if (session.status !== 'active') return false;
  if (session.paused) return false;
  return Boolean(session.ssh);
}

/**
 * The worker states that mean a miner is on its way to the machine, or
 * already on it.
 *
 * A miner that is being uploaded is on its way, and a second deployment would
 * put two miners on one box - which is a known failure: they fight over the
 * summary API port, each restart cancels the other's work, and the rig looks
 * healthy while it earns nothing.
 */
const MINER_PRESENT: Worker['status'][] = ['deploying', 'starting', 'running'];

/**
 * What should the console do about the miner on this rental?
 *
 * A worker in any other state - `idle`, `failed`, `stopped`, `unknown` - means
 * there is no miner on the machine, and the operator is entitled to put one
 * there. That includes a miner the operator stopped or removed themselves: the
 * console will not undo that on its own, but it must not stand in the way
 * either.
 */
export function minerAction(session: RentalSession, worker?: Worker): MinerAction {
  if (!canDeployMiner(session)) return 'none';
  if (!worker) return 'deploy';
  if (MINER_PRESENT.includes(worker.status)) return 'none';
  return 'redeploy';
}

/**
 * The rentals on this page that the operator can put a miner on.
 *
 * Live rentals come first, because a rental that is over cannot be mined on
 * and the operator has nothing to do about it.
 */
export function rentalsNeedingMiner(views: SessionView[]): SessionView[] {
  return views
    .filter((view) => minerAction(view.session, view.worker) !== 'none')
    .sort(
      (a, b) =>
        Number(b.session.status === 'active') - Number(a.session.status === 'active') ||
        (b.session.createdAt ?? 0) - (a.session.createdAt ?? 0),
    );
}

/**
 * Why the console will not deploy on a rental by itself.
 *
 * The operator has to be told the reason, because "nothing happened" is the
 * worst possible answer to "why has my machine not got a miner on it".
 */
export function autoDeployBlockReason(session: RentalSession): string | null {
  if (session.status !== 'active') {
    return `The rental is ${session.status}, so there is no machine to mine on.`;
  }
  if (session.paused) {
    return 'Clore has suspended this rental, so it publishes no SSH port. There is nothing to connect to until it resumes.';
  }
  if (!session.ssh) {
    return 'Clore has not published the SSH details for this rental yet. They usually arrive a minute or two after the order starts.';
  }
  return null;
}
