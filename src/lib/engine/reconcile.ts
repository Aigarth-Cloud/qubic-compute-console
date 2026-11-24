import { epochMs, extractSshEndpoint } from '../clore/client';
import type { CloreOrder, RentalSession } from '../types';

/**
 * Apply what Clore says about an order to the console's record of it.
 *
 * Clore is the authority on where a rental lives. It moves the forwarded SSH
 * port when it re-publishes an order, and a console that keeps the old port
 * reports a perfectly healthy rental as unreachable. That happened: an order
 * moved from port 1244 to 1243, the console kept 1244, and the miner on that
 * machine looked dead for days.
 *
 * So the endpoint is refreshed every time Clore publishes one. When Clore
 * publishes none - which is what a paused order looks like - the existing
 * endpoint is kept, because the rental may come back on the same one.
 */
export function reconcileSessionWithOrder(
  session: RentalSession,
  order: CloreOrder | undefined,
): void {
  if (!order) return;

  session.confirmedByClore = true;
  session.status = order.expired ? 'expired' : 'active';
  session.expired = order.expired;
  session.paused = order.paused ?? false;
  session.spend = order.spend ?? session.spend;
  session.pricePerDay = order.price ?? session.pricePerDay;
  session.currency = order.currency ?? session.currency;
  session.termStart = epochMs(order.term_start) ?? session.termStart;
  session.termEnd = epochMs(order.term_end) ?? session.termEnd;
  session.rentalEnd = order.rental_end ?? session.rentalEnd;
  session.autoRenew = order.auto_renew ?? session.autoRenew;
  session.autoRenewMaxPrice = order.auto_renew_max_price ?? session.autoRenewMaxPrice;

  const ssh = extractSshEndpoint(order as unknown as Record<string, unknown>);
  if (ssh) session.ssh = ssh;
}
