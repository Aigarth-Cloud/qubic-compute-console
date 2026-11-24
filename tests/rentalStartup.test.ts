import { describe, expect, it } from 'vitest';

import { rentalStartup } from '@/lib/rentalStartup';
import type { RentalSession, Worker } from '@/lib/types';

const NOW = 1_793_800_000_000;

function session(overrides: Partial<RentalSession> = {}): RentalSession {
  return {
    id: 2416274,
    serverId: 100,
    label: 'RTX 5060 Ti',
    type: 'on-demand',
    currency: 'USD-Blockchain',
    pricePerDay: 2.5,
    pricePerDayUsd: 2.5,
    status: 'active',
    createdAt: NOW,
    ssh: { host: 'n1.example.com', port: 1244, username: 'root' },
    ...overrides,
  } as RentalSession;
}

function worker(overrides: Partial<Worker> = {}): Worker {
  return {
    id: 'w1',
    orderId: 2416274,
    alias: 'qrc-2416274',
    containerName: 'qrc-2416274',
    image: 'standalone binary',
    runtime: 'binary',
    status: 'running',
    mode: 'pplns',
    useGpu: true,
    useCpu: true,
    deployedAt: NOW,
    containerUp: true,
    activityConfirmed: true,
    logLines: [],
    ...overrides,
  } as Worker;
}

/** The state of one stage, by key. */
function stage(result: ReturnType<typeof rentalStartup>, key: string) {
  return result.stages.find((item) => item.key === key);
}

describe('rental startup', () => {
  it('waits for the order before anything else', () => {
    const result = rentalStartup({});
    expect(stage(result, 'order')?.state).toBe('active');
    expect(stage(result, 'boot')?.state).toBe('active');
    expect(result.complete).toBe(false);
    expect(result.failed).toBe(false);
  });

  it('treats a booted container with no miner as needing a miner', () => {
    const result = rentalStartup({ session: session() });
    expect(stage(result, 'boot')?.state).toBe('done');
    expect(stage(result, 'deploy')?.state).toBe('waiting');
    expect(result.needsMiner).toBe(true);
    expect(result.complete).toBe(false);
  });

  it('does not ask for a miner while the machine is still booting', () => {
    // The order is accepted but Clore has not published the machine yet, so
    // there is nowhere to put a miner and nothing to ask the operator for.
    const result = rentalStartup({ session: session({ status: 'pending', ssh: undefined }) });
    expect(stage(result, 'boot')?.state).toBe('active');
    expect(result.needsMiner).toBe(false);
  });

  it('shows the upload as running while it is in flight', () => {
    const result = rentalStartup({
      session: session(),
      worker: worker({ status: 'deploying', containerUp: false, activityConfirmed: false }),
    });
    expect(stage(result, 'deploy')?.state).toBe('active');
    expect(stage(result, 'mining')?.state).toBe('active');
    expect(result.complete).toBe(false);
    expect(result.needsMiner).toBe(false);
  });

  it('treats a miner on the machine without pool activity as not yet running', () => {
    // "The process is up" is not "the rig is mining". The stage only completes
    // when the pool has confirmed the worker.
    const result = rentalStartup({
      session: session(),
      worker: worker({ status: 'starting', activityConfirmed: false }),
    });
    expect(stage(result, 'deploy')?.state).toBe('done');
    expect(stage(result, 'mining')?.state).toBe('active');
    expect(result.complete).toBe(false);
  });

  it('completes when the pool has confirmed the rig', () => {
    const result = rentalStartup({ session: session(), worker: worker() });
    expect(stage(result, 'mining')?.state).toBe('done');
    expect(result.complete).toBe(true);
    expect(result.failed).toBe(false);
    expect(result.headline).toBe('The miner is running.');
  });

  it('reports a failed deployment as failed, with the reason', () => {
    const result = rentalStartup({
      session: session(),
      worker: worker({ status: 'failed', error: 'All configured authentication methods failed' }),
    });
    expect(stage(result, 'deploy')?.state).toBe('failed');
    expect(stage(result, 'deploy')?.detail).toContain('authentication methods');
    expect(result.failed).toBe(true);
    expect(result.complete).toBe(false);
  });

  it('offers another attempt after a failed deployment', () => {
    // A failed deployment left the machine with no miner and the rental is
    // still being paid for, so the next attempt is exactly what is wanted.
    const result = rentalStartup({
      session: session(),
      worker: worker({ status: 'failed', error: 'boom' }),
    });
    expect(result.needsMiner).toBe(true);
  });

  it('reports an expired order as failed rather than waiting forever', () => {
    const result = rentalStartup({ session: session({ status: 'expired' }) });
    expect(stage(result, 'boot')?.state).toBe('failed');
    expect(result.failed).toBe(true);
    expect(result.needsMiner).toBe(false);
  });

  it('reports a cancelled order as failed', () => {
    const result = rentalStartup({ session: session({ status: 'cancelled' }) });
    expect(result.failed).toBe(true);
  });

  it('does not ask for a miner that was stopped on purpose', () => {
    const result = rentalStartup({
      session: session(),
      worker: worker({ status: 'stopped', stoppedAt: NOW, activityConfirmed: false }),
    });
    expect(stage(result, 'deploy')?.state).toBe('waiting');
    expect(result.needsMiner).toBe(true);
  });
});
