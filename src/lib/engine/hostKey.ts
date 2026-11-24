/**
 * What to do about an SSH host key that is not the one we pinned.
 *
 * These are decisions, not I/O, so they live apart from the SSH transport and
 * can be reasoned about without a live machine.
 *
 * The policy is deliberately asymmetric. Trust on first use is fine: a machine
 * we have never spoken to is pinned as it presents itself. A key that *changes*
 * is refused, because that is the case the check exists for. Clore recreates a
 * container when it loses one, and the replacement has a new key - so refusing
 * forever would leave a paid-for rental unreachable with nothing the operator
 * can do about it. That is why accepting a changed key is a separate,
 * deliberate act rather than something the console does on its own.
 */

/** What the console should do with the key an address just offered. */
export type HostKeyDecision =
  | { action: 'pin'; reason: string }
  | { action: 'refuse'; reason: string }
  | { action: 'accept'; reason: string };

export interface HostKeyDecisionInput {
  /** The fingerprint currently pinned for this address, if any. */
  pinned?: string;
  /** The fingerprint the address is offering now. */
  observed: string;
  /**
   * Whether this account still holds a live Clore order for the machine.
   *
   * Only a machine we are actually renting is worth connecting to, and only
   * for that machine is a changed key explainable.
   */
  orderIsLive: boolean;
  /**
   * Whether the operator asked for the change to be accepted.
   *
   * Nothing accepts a changed key without this.
   */
  operatorAsked: boolean;
}

export function decideHostKey(input: HostKeyDecisionInput): HostKeyDecision {
  if (!input.pinned) {
    return {
      action: 'pin',
      reason: 'First time this address has been seen; pin the key it presents.',
    };
  }

  if (input.pinned === input.observed) {
    return { action: 'pin', reason: 'The key matches the one already pinned.' };
  }

  if (!input.operatorAsked) {
    return {
      action: 'refuse',
      reason:
        `The host key changed (pinned ${input.pinned}, offered ${input.observed}). ` +
        'Refusing to connect. Clore gives a recreated container a new key, so this can be a ' +
        'recreation rather than an attack - but it is the operator\'s call, not the console\'s.',
    };
  }

  if (!input.orderIsLive) {
    return {
      action: 'refuse',
      reason:
        'The host key changed and accepting it was asked for, but this account no longer holds a ' +
        'live order for the machine, so there is no rental to connect to.',
    };
  }

  return {
    action: 'accept',
    reason:
      `The host key changed (pinned ${input.pinned}, offered ${input.observed}) and the operator ` +
      'asked for it to be accepted for a rental that is still live.',
  };
}
