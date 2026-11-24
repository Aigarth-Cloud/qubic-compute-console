import { describe, expect, it } from 'vitest';

import {
  defaultAliasForOrder,
  selectAdoptableRentals,
  selectAutoDeployTargets,
  selectStaleDeployments,
} from '@/lib/engine/autoDeploy';
import type { RentalSession, Worker } from '@/lib/types';

const NOW = 1_793_800_000_000;

function session(overrides: Partial<RentalSession> = {}): RentalSession {
  return {
    id: 1,
    serverId: 100,
    label: '1x test',
    type: 'on-demand',
    pricePerDayUsd: 2,
    status: 'active',
    ssh: { host: 'n1.example.com', port: 22, username: 'root', password: 'x' },
    termStart: NOW,
    ...overrides,
  } as RentalSession;
}

function worker(overrides: Partial<Worker> = {}): Worker {
  return {
    id: 'w1',
    orderId: 1,
    alias: 'qrc-1',
    containerName: 'qrc-1',
    image: 'x',
    runtime: 'binary',
    status: 'running',
    mode: 'pplns',
    useGpu: true,
    useCpu: true,
    deployedAt: NOW,
    lastCheckedAt: NOW,
    containerUp: true,
    activityConfirmed: true,
    logLines: [],
    environment: {
      dockerPresent: false,
      gpuPresent: false,
      gpus: [],
      cpuCount: 0,
      avx512: false,
      avx2: false,
      memoryGb: 0,
      gpuRuntimeAvailable: false,
    },
    ...overrides,
  } as Worker;
}

const OPTIONS = { maxAttempts: 3, retryMs: 120_000 };

describe('auto-deploy targets', () => {
  it('picks an active rental that has a worker yet to start', () => {
    const targets = selectAutoDeployTargets([session()], [], NOW, OPTIONS);
    expect(targets.map((s) => s.id)).toEqual([1]);
  });

  it('skips a rental that already has a worker', () => {
    const targets = selectAutoDeployTargets([session()], [worker()], NOW, OPTIONS);
    expect(targets).toHaveLength(0);
  });

  it('skips a rental Clore has not published SSH details for yet', () => {
    const targets = selectAutoDeployTargets(
      [session({ ssh: undefined })],
      [],
      NOW,
      OPTIONS,
    );
    expect(targets).toHaveLength(0);
  });

  it('skips a rental that is not active', () => {
    const targets = selectAutoDeployTargets(
      [session({ status: 'cancelled' })],
      [],
      NOW,
      OPTIONS,
    );
    expect(targets).toHaveLength(0);
  });

  it('gives up after the attempt limit', () => {
    const tired = session({
      autoDeploy: { attempts: 3, lastAttemptAt: NOW - 600_000 },
    });
    expect(selectAutoDeployTargets([tired], [], NOW, OPTIONS)).toHaveLength(0);
  });

  it('waits between attempts so a booting machine is not hammered', () => {
    const recent = session({ autoDeploy: { attempts: 1, lastAttemptAt: NOW - 30_000 } });
    expect(selectAutoDeployTargets([recent], [], NOW, OPTIONS)).toHaveLength(0);
  });

  it('retries after the delay has passed', () => {
    const stale = session({ autoDeploy: { attempts: 1, lastAttemptAt: NOW - 200_000 } });
    expect(selectAutoDeployTargets([stale], [], NOW, OPTIONS).map((s) => s.id)).toEqual([1]);
  });

  /**
   * A deployment that failed left the machine without a miner and the rental
   * is still being paid for, so the next attempt is exactly what is wanted.
   * The rental used to be blocked by the failed worker record forever.
   */
  it('retries a rental whose deployment failed', () => {
    const failed = worker({ status: 'failed', containerUp: false, activityConfirmed: false });
    const targets = selectAutoDeployTargets([session()], [failed], NOW, OPTIONS);
    expect(targets.map((s) => s.id)).toEqual([1]);
  });

  it('does not retry a rental whose miner was stopped on purpose', () => {
    const stopped = worker({
      status: 'stopped',
      containerUp: false,
      activityConfirmed: false,
      stoppedAt: NOW,
    });
    expect(selectAutoDeployTargets([session()], [stopped], NOW, OPTIONS)).toHaveLength(0);
  });

  /**
   * Regression: Clore recreates containers, and the replacement starts with an
   * empty filesystem, so the miner process simply disappears. The console
   * reached the machine, saw it missing and marked the worker stopped - which
   * used to be the same state the operator's own "stop" produced, so the
   * rental could never get a miner back and the operator had to notice and
   * press the button on a machine they were still paying for.
   */
  it('redeploys a rental whose miner vanished with the container', () => {
    const vanished = worker({ status: 'stopped', containerUp: false, activityConfirmed: false });
    expect(vanished.stoppedAt).toBeUndefined();
    const targets = selectAutoDeployTargets([session()], [vanished], NOW, OPTIONS);
    expect(targets.map((s) => s.id)).toEqual([1]);
  });

  it('does not block a rental that has never had a miner', () => {
    const idle = worker({ status: 'idle', containerUp: false, activityConfirmed: false });
    expect(selectAutoDeployTargets([session()], [idle], NOW, OPTIONS).map((s) => s.id)).toEqual([1]);
  });

  it('blocks a rental whose miner was removed on purpose', () => {
    const removed = worker({
      status: 'stopped',
      containerUp: false,
      activityConfirmed: false,
      stoppedAt: NOW,
    });
    expect(selectAutoDeployTargets([session()], [removed], NOW, OPTIONS)).toHaveLength(0);
  });

  it('does not start a second upload while one is still in flight', () => {
    const deploying = worker({ status: 'deploying', containerUp: false, activityConfirmed: false });
    expect(selectAutoDeployTargets([session()], [deploying], NOW, OPTIONS)).toHaveLength(0);
  });

  /**
   * Clore suspends the container of a paused order and publishes no port.
   * Trying to deploy to it spends one of three attempts on a machine that
   * cannot answer, and the budget is gone by the time Clore resumes it -
   * which is the moment the miner is actually needed.
   */
  it('does not spend an attempt on a rental Clore has paused', () => {
    const paused = session({ paused: true });
    expect(selectAutoDeployTargets([paused], [], NOW, OPTIONS)).toHaveLength(0);
  });

  it('deploys to a rental again once Clore resumes it', () => {
    const resumed = session({ paused: false });
    expect(selectAutoDeployTargets([resumed], [], NOW, OPTIONS).map((s) => s.id)).toEqual([1]);
  });
});

describe('adopting a running miner', () => {
  it('adopts a rental whose rig is running on the pool', () => {
    const targets = selectAdoptableRentals(
      [session()],
      [],
      new Set([defaultAliasForOrder(1)]),
    );
    expect(targets.map((s) => s.id)).toEqual([1]);
  });

  it('does not adopt a rental with no live rig', () => {
    const targets = selectAdoptableRentals([session()], [], new Set());
    expect(targets).toHaveLength(0);
  });

  it('does not adopt a rental that already has a worker', () => {
    const targets = selectAdoptableRentals(
      [session()],
      [worker()],
      new Set([defaultAliasForOrder(1)]),
    );
    expect(targets).toHaveLength(0);
  });

  it('derives the alias the pool keys rigs by', () => {
    expect(defaultAliasForOrder(2401981)).toBe('qrc-2401981');
  });
});

describe('stale deployments', () => {
  const TIMEOUT = 50 * 60_000;

  /**
   * Regression: a deployment that died with its worker record still saying
   * `deploying` was never settled by anything. The per-worker check skips
   * `deploying` workers, and the auto-deploy skips any rental that has a
   * worker record, so the rental was left with no miner and no way back.
   */
  it('finds a deployment that has outlived the timeout', () => {
    const stuck = worker({ status: 'deploying', deployedAt: NOW - TIMEOUT - 60_000 });
    expect(selectStaleDeployments([stuck], NOW, TIMEOUT)).toHaveLength(1);
  });

  it('leaves a deployment that is still within the timeout alone', () => {
    const inFlight = worker({ status: 'deploying', deployedAt: NOW - 16 * 60_000 });
    expect(selectStaleDeployments([inFlight], NOW, TIMEOUT)).toHaveLength(0);
  });

  it('ignores workers that are not deploying', () => {
    const running = worker({ status: 'running', deployedAt: NOW - TIMEOUT - 60_000 });
    const stopped = worker({ status: 'stopped', deployedAt: NOW - TIMEOUT - 60_000 });
    expect(selectStaleDeployments([running, stopped], NOW, TIMEOUT)).toHaveLength(0);
  });
});
