import { describe, expect, it } from 'vitest';

import type { OrderStatus, SessionView, Worker } from '@/lib/types';
import { isArchivedWorker, isEndedRental, splitWorkers } from '@/lib/workers';

/**
 * The workers page keeps two lists: the miners on rentals this console still
 * holds, and the archive of the ones whose rental has ended.
 *
 * The split is derived from the rental rather than stored, so it cannot
 * disagree with the truth. These tests pin that rule down, because getting it
 * wrong is quiet: a dead miner sitting among the live ones is a miner nobody
 * is watching, and a live one buried in the archive is a rental earning
 * nothing that looks like it was dealt with.
 */

function worker(orderId: number, status: Worker['status'] = 'running'): Worker {
  return {
    id: `w_${orderId}`,
    orderId,
    alias: `qrc-${orderId}`,
    containerName: `qubic-jetski-${orderId}`,
    image: 'standalone binary',
    status,
    mode: 'pplns',
    useGpu: true,
    useCpu: true,
  };
}

function view(
  orderId: number,
  rentalStatus: OrderStatus,
  workerStatus: Worker['status'] = 'running',
): SessionView {
  return {
    session: { id: orderId, serverId: orderId, status: rentalStatus, label: 'machine' },
    worker: worker(orderId, workerStatus),
    profitability: {},
  } as unknown as SessionView;
}

describe('ending a rental', () => {
  it('treats a cancelled rental as over', () => {
    expect(isEndedRental('cancelled')).toBe(true);
  });

  it('treats an expired rental as over', () => {
    expect(isEndedRental('expired')).toBe(true);
  });

  it('treats a live rental as not over', () => {
    expect(isEndedRental('active')).toBe(false);
    expect(isEndedRental('pending')).toBe(false);
    expect(isEndedRental('unknown')).toBe(false);
  });
});

describe('archiving a worker', () => {
  it('archives the worker of a cancelled rental', () => {
    expect(isArchivedWorker(view(2410959, 'cancelled', 'stopped'))).toBe(true);
  });

  it('archives the worker of an expired rental', () => {
    expect(isArchivedWorker(view(2402913, 'expired', 'stopped'))).toBe(true);
  });

  /**
   * A worker whose rental is still live is never archived, whatever its own
   * status says. A miner that has stopped on a machine we still pay for is
   * something to act on - restarting it, or replacing the machine - and
   * archiving it would hide a live cost.
   */
  it('never archives a worker on a live rental, even a stopped one', () => {
    expect(isArchivedWorker(view(2407120, 'active', 'stopped'))).toBe(false);
    expect(isArchivedWorker(view(2407120, 'active', 'failed'))).toBe(false);
    expect(isArchivedWorker(view(2407120, 'active', 'unknown'))).toBe(false);
  });

  it('archives a worker on a cancelled rental even if the record still says running', () => {
    // The machine has gone back to Clore, so the miner cannot be running. A
    // stale status must not keep it in the live list.
    expect(isArchivedWorker(view(2412423, 'cancelled', 'running'))).toBe(true);
  });
});

describe('splitting the workers', () => {
  it('puts live workers in current and finished ones in archived', () => {
    const { current, archived } = splitWorkers([
      view(2408282, 'active'),
      view(2410795, 'active'),
      view(2410959, 'cancelled', 'stopped'),
      view(2412423, 'cancelled', 'stopped'),
    ]);

    expect(current.map((v) => v.session.id)).toEqual([2408282, 2410795]);
    expect(archived.map((v) => v.session.id)).toEqual([2410959, 2412423]);
  });

  it('leaves out a session that never had a miner', () => {
    const bare = {
      session: { id: 1, serverId: 1, status: 'active', label: 'machine' },
      profitability: {},
    } as unknown as SessionView;

    const { current, archived } = splitWorkers([bare, view(2, 'active')]);

    expect(current).toHaveLength(1);
    expect(archived).toHaveLength(0);
  });

  it('handles an empty list', () => {
    expect(splitWorkers([])).toEqual({ current: [], archived: [] });
  });
});
