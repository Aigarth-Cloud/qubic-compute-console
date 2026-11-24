import { describe, expect, it } from 'vitest';

import { reconcileSessionWithOrder } from '../src/lib/engine/reconcile';
import type { CloreOrder, RentalSession } from '../src/lib/types';

/**
 * A rental session as the console records it.
 */
function session(overrides: Partial<RentalSession> = {}): RentalSession {
  return {
    id: 2402913,
    status: 'active',
    hostname: 'n1.us.clorecloud.net',
    createdAt: 0,
    confirmedByClore: false,
    expired: false,
    spend: 0,
    pricePerDay: 2.8,
    currency: 'USD-Blockchain',
    ssh: { host: 'n1.us.clorecloud.net', port: 1244, user: 'root' },
    ...overrides,
  } as RentalSession;
}

/**
 * A Clore order as the API returns it.
 */
function order(overrides: Partial<CloreOrder> = {}): CloreOrder {
  return {
    id: 2402913,
    price: 2.8,
    spend: 1.87,
    currency: 'USD-Blockchain',
    expired: false,
    online: true,
    tcp_ports: ['22:1243'],
    pub_cluster: ['n1.us.clorecloud.net'],
    ...overrides,
  } as CloreOrder;
}

describe('reconcileSessionWithOrder', () => {
  it('takes the SSH endpoint Clore publishes', () => {
    const target = session();
    reconcileSessionWithOrder(target, order());
    expect(target.ssh).toEqual({ host: 'n1.us.clorecloud.net', port: 1243, user: 'root' });
  });

  it('refreshes the endpoint when Clore moves the forwarded port', () => {
    // This is the bug it fixes. Clore re-published the order on a new port and
    // the console kept the old one, so a healthy rental looked unreachable and
    // its miner looked dead.
    const target = session({
      ssh: { host: 'n1.us.clorecloud.net', port: 1244, user: 'root' },
    });
    reconcileSessionWithOrder(target, order({ tcp_ports: ['22:1243'] }));
    expect(target.ssh?.port).toBe(1243);
  });

  it('keeps the endpoint when Clore publishes none', () => {
    // A paused order publishes no port. The rental may come back on the same
    // one, so the console must not forget where it was.
    const target = session();
    reconcileSessionWithOrder(
      target,
      order({ tcp_ports: [], pub_cluster: [] }),
    );
    expect(target.ssh?.port).toBe(1244);
  });

  it('marks an expired order expired', () => {
    const target = session();
    reconcileSessionWithOrder(target, order({ expired: true }));
    expect(target.status).toBe('expired');
    expect(target.expired).toBe(true);
  });

  it('records what the order cost', () => {
    const target = session();
    reconcileSessionWithOrder(target, order({ spend: 1.87, price: 2.8 }));
    expect(target.spend).toBe(1.87);
    expect(target.pricePerDay).toBe(2.8);
  });

  it('records that Clore has paused the order', () => {
    const target = session();
    reconcileSessionWithOrder(target, order({ paused: true }));
    expect(target.paused).toBe(true);
  });

  it('records that Clore has resumed the order', () => {
    const target = session({ paused: true });
    reconcileSessionWithOrder(target, order({ paused: false }));
    expect(target.paused).toBe(false);
  });

  it('does nothing without an order', () => {
    const target = session();
    reconcileSessionWithOrder(target, undefined);
    expect(target.confirmedByClore).toBe(false);
    expect(target.ssh?.port).toBe(1244);
  });
});
