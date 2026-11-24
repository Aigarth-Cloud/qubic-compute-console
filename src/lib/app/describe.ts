import { findChain } from '@/lib/app/chains';
import { poolEconomics } from '@/lib/app/pool';
import { daysRemaining, earnedQubic } from '@/lib/app/pricing';
import type { ClientOrder } from '@/lib/app/types';

/**
 * The parts of an order the browser needs, with the live earnings worked out.
 *
 * Both the client app and the operator's console read an order through this,
 * so the two can never show different numbers for the same order.
 */
export function describeOrder(order: ClientOrder) {
  const pool = poolEconomics();
  const chain = findChain(order.chain);
  const earned = earnedQubic(order, pool);

  return {
    ...order,
    chainLabel: chain?.label ?? order.chain,
    network: chain?.network ?? '',
    explorer: chain?.explorer,
    supportsMemo: chain?.supportsMemo ?? false,
    earnedQubic: earned,
    /** What the client has earned, valued at the pool's price right now. */
    earnedUsd: earned * pool.qubicPriceUsd,
    daysRemaining: daysRemaining(order),
    dailyQubic: pool.dailyQubic * order.share,
    dailyUsdValue: pool.dailyQubic * order.share * pool.qubicPriceUsd,
  };
}
