/**
 * Can this account rent this machine?
 *
 * The marketplace listing carries a `rented` flag, and it is not a reliable
 * statement about who holds the machine:
 *
 * - On this account our own live on-demand rental reports `rented: true`
 *   while our own live spot rental on the same account reports `rented: false`.
 * - A machine we have just cancelled keeps reporting `rented: true` long after
 *   Clore gave it back. Clore's own order list marks the order expired and
 *   drops it from the live list, but the listing never changes.
 *
 * Treating that flag as a hard veto refused a re-rent of a machine Clore had
 * already released, and the refusal was invisible: it looked like a race for
 * the machine rather than a stale field. Clore is the authority on whether an
 * order is accepted, so the listing is not used to refuse an order.
 *
 * The one case refused locally is the one that actually costs money: a second
 * order on a machine this account already holds.
 */
export interface MachineAvailability {
  /** What the marketplace listing claims. Recorded for the operator, not trusted. */
  listedAsRented: boolean;
  /** A live order this account already holds on the machine, if any. */
  liveOrder?: { id: number };
}

export type RentDecision =
  | { allowed: true; note?: string }
  | { allowed: false; status: number; message: string };

export function assessMachineAvailability(input: MachineAvailability): RentDecision {
  if (input.liveOrder) {
    return {
      allowed: false,
      status: 409,
      message:
        `This account already has an active rental (order ${input.liveOrder.id}) on this machine. ` +
        'Terminate it before renting this machine again.',
    };
  }

  if (input.listedAsRented) {
    return {
      allowed: true,
      note:
        'The listing still shows this machine as rented, but this account does not hold it. ' +
        'Clore decides whether the order is accepted.',
    };
  }

  return { allowed: true };
}
