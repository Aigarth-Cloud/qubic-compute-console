import { describe, expect, it } from 'vitest';

import {
  autoDeployBlockReason,
  canDeployMiner,
  minerAction,
  rentalsNeedingMiner,
} from '@/lib/manualDeploy';
import type { ProfitabilityView, RentalSession, SessionView, Worker } from '@/lib/types';

const NOW = 1_793_800_000_000;

function session(overrides: Partial<RentalSession> = {}): RentalSession {
  return {
    id: 2419687,
    serverId: 123516,
    label: 'AMD Ryzen 9 7950X3D',
    type: 'on-demand',
    currency: 'USD-Blockchain',
    pricePerDay: 6.5,
    pricePerDayUsd: 6.5,
    status: 'active',
    createdAt: NOW,
    ssh: { host: 'n1.example.com', port: 1435, username: 'root' },
    ...overrides,
  } as RentalSession;
}

function worker(overrides: Partial<Worker> = {}): Worker {
  return {
    id: 'w_2419687',
    orderId: 2419687,
    alias: 'qrc-2419687',
    containerName: 'qrc-2419687',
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

function view(
  sessionOverrides: Partial<RentalSession> = {},
  workerOverrides?: Partial<Worker>,
): SessionView {
  return {
    session: session(sessionOverrides),
    worker: workerOverrides ? worker(workerOverrides) : undefined,
    profitability: {} as ProfitabilityView,
  };
}

describe('can a rental take a miner', () => {
  it('allows a live rental with SSH details', () => {
    expect(canDeployMiner(session())).toBe(true);
  });

  it('refuses a rental that is over', () => {
    expect(canDeployMiner(session({ status: 'cancelled' }))).toBe(false);
    expect(canDeployMiner(session({ status: 'expired' }))).toBe(false);
  });

  it('refuses a paused rental, because Clore publishes no port for it', () => {
    expect(canDeployMiner(session({ paused: true }))).toBe(false);
  });

  it('refuses a rental that has no SSH endpoint yet', () => {
    expect(canDeployMiner(session({ ssh: undefined }))).toBe(false);
  });
});

describe('what the console does about the miner on a rental', () => {
  it('deploys when the rental has no worker at all', () => {
    expect(minerAction(session())).toBe('deploy');
  });

  it('leaves a running miner alone', () => {
    expect(minerAction(session(), worker({ status: 'running' }))).toBe('none');
  });

  it('leaves a miner that is on its way alone', () => {
    expect(minerAction(session(), worker({ status: 'starting' }))).toBe('none');
    expect(minerAction(session(), worker({ status: 'deploying' }))).toBe('none');
  });

  it('redeploys after a failed deployment', () => {
    expect(minerAction(session(), worker({ status: 'failed' }))).toBe('redeploy');
  });

  it('redeploys after the operator removed the miner', () => {
    // The operator stopped it on purpose, so the console will not undo that by
    // itself - but it must not stand in the way of putting it back either.
    expect(minerAction(session(), worker({ status: 'stopped', stoppedAt: NOW }))).toBe(
      'redeploy',
    );
  });

  it('redeploys after the miner vanished on its own', () => {
    expect(minerAction(session(), worker({ status: 'stopped' }))).toBe('redeploy');
  });

  it('redeploys a worker that never got going', () => {
    expect(minerAction(session(), worker({ status: 'idle' }))).toBe('redeploy');
  });

  it('does nothing on a rental that cannot take a miner', () => {
    expect(minerAction(session({ status: 'cancelled' }), worker({ status: 'failed' }))).toBe(
      'none',
    );
    expect(minerAction(session({ paused: true }), worker({ status: 'failed' }))).toBe('none');
    expect(minerAction(session({ ssh: undefined }))).toBe('none');
  });
});

describe('the rentals waiting for a miner', () => {
  it('lists only the rentals that can take one', () => {
    const views = [
      view({ id: 1 }, { status: 'failed' }),
      view({ id: 2 }, { status: 'running' }),
      view({ id: 3 }),
      view({ id: 4, status: 'cancelled' }, { status: 'failed' }),
    ];
    expect(rentalsNeedingMiner(views).map((item) => item.session.id)).toEqual([1, 3]);
  });

  it('puts the live rentals first, newest of them at the top', () => {
    const views = [
      view({ id: 10, createdAt: NOW }, { status: 'failed' }),
      view({ id: 11, createdAt: NOW + 60_000 }, { status: 'failed' }),
    ];
    expect(rentalsNeedingMiner(views).map((item) => item.session.id)).toEqual([11, 10]);
  });

  it('is empty when every rental has a miner on it', () => {
    expect(rentalsNeedingMiner([view({}, { status: 'running' })])).toEqual([]);
  });
});

describe('why the console will not deploy by itself', () => {
  it('says nothing when the rental is ready', () => {
    expect(autoDeployBlockReason(session())).toBeNull();
  });

  it('explains a paused rental', () => {
    expect(autoDeployBlockReason(session({ paused: true }))).toMatch(/suspended/i);
  });

  it('explains a rental with no SSH details yet', () => {
    expect(autoDeployBlockReason(session({ ssh: undefined }))).toMatch(/SSH/i);
  });

  it('explains a rental that is over', () => {
    expect(autoDeployBlockReason(session({ status: 'expired' }))).toMatch(/expired/i);
  });
});
