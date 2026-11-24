import { randomToken } from '../crypto';
import { mutateState, pushEvent, readState } from '../store';
import {
  defaultClientAppSettings,
  type ChainId,
  type ClientAppSettings,
  type ClientOrder,
  type ClientOrderStatus,
} from './types';

export { defaultClientAppSettings };

/**
 * Client orders: the book of who bought what.
 *
 * The state lives in the same local document as everything else, so there is
 * one source of truth and no second database to keep in step.
 */

/** The operator's client-app settings, with the defaults filled in. */
export function clientAppSettings(): ClientAppSettings {
  const stored = readState().settings.clientApp;
  const base = defaultClientAppSettings();
  return {
    ...base,
    ...stored,
    depositAddresses: { ...base.depositAddresses, ...(stored?.depositAddresses ?? {}) },
    terms: stored?.terms?.length ? stored.terms : base.terms,
    shares: stored?.shares?.length ? stored.shares : base.shares,
  };
}

/** Save a change to the client-app settings. */
export function updateClientAppSettings(patch: Partial<ClientAppSettings>): ClientAppSettings {
  let next = clientAppSettings();
  mutateState((state) => {
    const merged = { ...next, ...patch };
    state.settings.clientApp = merged;
    state.settings.updatedAt = Date.now();
    next = merged;
  });
  return next;
}

/** Every client order, newest first. */
export function listClientOrders(): ClientOrder[] {
  return readState()
    .clientOrders.slice()
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Find an order by the code the client holds. */
export function findClientOrderByCode(code: string): ClientOrder | undefined {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return undefined;
  return readState().clientOrders.find((order) => order.code === wanted);
}

export function findClientOrderById(id: string): ClientOrder | undefined {
  return readState().clientOrders.find((order) => order.id === id);
}

/** The chains the client can actually pay on right now. */
export function availableChains(settings = clientAppSettings()): ChainId[] {
  const all: ChainId[] = ['usdt-sol', 'usdt-tron', 'usdt-bnb', 'qubic'];
  return all.filter((chain) => Boolean(settings.depositAddresses[chain]));
}

/**
 * A code the client can read out and type back.
 *
 * It is the only thing that gets somebody's balance, so it is long enough
 * that it cannot be guessed.
 */
export function newOrderCode(): string {
  const raw = randomToken(10).toUpperCase();
  return raw.match(/.{1,5}/g)?.join('-') ?? raw;
}

/** Create an order and work out exactly what the client has to send. */
export function createClientOrder(input: {
  chain: ChainId;
  amount: number;
  amountUsd: number;
  share: number;
  costUsdPerDay: number;
  termDays: number;
  depositAddress: string;
  /** The exact amount to send, which may differ from the price by a fraction. */
  amountToSend: number;
  /** The memo to attach, for chains that have one. */
  memo?: string;
}): ClientOrder {
  const settings = clientAppSettings();
  const code = newOrderCode();
  const id = `co_${Date.now().toString(36)}_${randomToken(4)}`;
  const now = Date.now();

  const order: ClientOrder = {
    id,
    code,
    chain: input.chain,
    currency: input.chain === 'qubic' ? 'QUBIC' : 'USDT',
    amount: input.amount,
    amountUsd: input.amountUsd,
    share: input.share,
    costUsdPerDay: input.costUsdPerDay,
    termDays: input.termDays,
    depositAddress: input.depositAddress,
    amountToSend: input.amountToSend,
    memo: input.memo,
    status: 'awaiting_deposit',
    createdAt: now,
    expiresAt: now + settings.depositExpiryMs,
  };

  mutateState((state) => {
    state.clientOrders.push(order);
  });

  pushEvent({
    severity: 'info',
    scope: 'engine',
    message: `Client order ${code} created for ${(input.share * 100).toFixed(1)}% of the pool over ${input.termDays} days.`,
  });

  return order;
}

/** The client says the money has been sent. */
export function markOrderSubmitted(code: string): ClientOrder | undefined {
  const order = findClientOrderByCode(code);
  if (!order) return undefined;
  if (order.status !== 'awaiting_deposit') return order;

  mutateState((state) => {
    const target = state.clientOrders.find((item) => item.id === order.id);
    if (!target) return;
    target.status = 'submitted';
    target.submittedAt = Date.now();
  });

  pushEvent({
    severity: 'info',
    scope: 'engine',
    message: `Client order ${order.code} marked as sent. Waiting for the deposit to arrive.`,
  });

  return findClientOrderByCode(code);
}

/**
 * The operator has seen the money and the pool is funded.
 *
 * The share starts accruing here.
 */
export function confirmClientOrder(id: string): ClientOrder | undefined {
  const order = findClientOrderById(id);
  if (!order) return undefined;
  if (order.status !== 'awaiting_deposit' && order.status !== 'submitted') {
    return order;
  }

  const now = Date.now();
  mutateState((state) => {
    const target = state.clientOrders.find((item) => item.id === id);
    if (!target) return;
    target.status = 'active';
    target.confirmedAt = now;
    target.activeAt = now;
    target.endsAt = now + target.termDays * 24 * 60 * 60_000;
  });

  pushEvent({
    severity: 'success',
    scope: 'engine',
    message: `Client order ${order.code} funded. ${(order.share * 100).toFixed(1)}% of the pool for ${order.termDays} days.`,
  });

  return findClientOrderById(id);
}

/**
 * The client asks for what they have earned.
 *
 * The share keeps earning until it is paid, so the operator pays the amount
 * that is due at the moment they pay it.
 */
export function requestPayout(code: string): ClientOrder | undefined {
  const order = findClientOrderByCode(code);
  if (!order) return undefined;
  if (order.status !== 'active') return order;

  mutateState((state) => {
    const target = state.clientOrders.find((item) => item.id === order.id);
    if (target) target.status = 'payout_requested';
  });

  pushEvent({
    severity: 'info',
    scope: 'engine',
    message: `Client order ${order.code} asked for a payout.`,
  });

  return findClientOrderByCode(code);
}

/**
 * The operator cancels an order.
 *
 * A deposit that arrives for an order the operator does not want to serve -
 * a mistaken amount, or an order that was made against the wrong address -
 * has to be closable.
 */
export function cancelClientOrder(code: string, reason: string): ClientOrder | undefined {
  const order = findClientOrderByCode(code);
  if (!order) return undefined;
  if (order.status === 'paid_out' || order.status === 'cancelled') return order;

  mutateState((state) => {
    const target = state.clientOrders.find((item) => item.id === order.id);
    if (!target) return;
    target.status = 'cancelled';
    target.cancelReason = reason;
  });

  pushEvent({
    severity: 'warn',
    scope: 'engine',
    message: `Client order ${order.code} cancelled: ${reason}`,
  });

  return findClientOrderByCode(code);
}

/** Mark an order as paid out. */
export function markOrderPaid(id: string, paidQubic: number): ClientOrder | undefined {
  const order = findClientOrderById(id);
  if (!order) return undefined;

  mutateState((state) => {
    const target = state.clientOrders.find((item) => item.id === id);
    if (!target) return;
    target.status = 'paid_out';
    target.paidQubic = (target.paidQubic ?? 0) + paidQubic;
    target.paidAt = Date.now();
  });

  pushEvent({
    severity: 'success',
    scope: 'engine',
    message: `Client order ${order.code} paid out: ${Math.round(paidQubic)} QUBIC.`,
  });

  return findClientOrderById(id);
}

/**
 * Expire the deposits that never arrived.
 *
 * An expired order is not a loss: the client simply has to start again, and
 * the address they were given is still the operator's own, so nothing is at
 * risk either way.
 */
export function expireStaleOrders(now = Date.now()): number {
  const stale = readState().clientOrders.filter(
    (order) =>
      (order.status === 'awaiting_deposit' || order.status === 'submitted') &&
      order.expiresAt < now,
  );
  if (stale.length === 0) return 0;

  mutateState((state) => {
    for (const order of stale) {
      const target = state.clientOrders.find((item) => item.id === order.id);
      if (target) {
        target.status = 'expired';
        target.cancelReason = 'The deposit did not arrive in time.';
      }
    }
  });

  pushEvent({
    severity: 'warn',
    scope: 'engine',
    message: `Expired ${stale.length} client order(s) whose deposit never arrived.`,
  });

  return stale.length;
}

/** How much of the pool's daily output has been sold. */
export function soldPoolShare(): number {
  const selling: ClientOrderStatus[] = ['confirmed', 'active', 'payout_requested'];
  return readState()
    .clientOrders.filter((order) => selling.includes(order.status))
    .reduce((total, order) => total + Math.max(0, order.share), 0);
}
