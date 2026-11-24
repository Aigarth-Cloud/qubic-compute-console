import type { ClientAppSettings } from './types';

/**
 * Pricing a share of the mining pool.
 *
 * The pool is the fleet of machines the operator runs, mining QUBIC into one
 * pool. A client buys a share of it for a term. Their fee is the cost of the
 * compute their share uses, plus the operator's margin; what they receive is
 * the share of the QUBIC the pool actually mines.
 *
 * The fee is fixed for the term and the receipt is not: the QUBIC a solution
 * is worth changes every epoch, and the QUBIC price moves with the market.
 * The wizard says so in as many words.
 */

/** What the pool is doing right now. */
export interface PoolEconomics {
  /** What the machines cost per day, in USD. */
  costUsdPerDay: number;
  /** What the pool mines per day, in QUBIC. */
  dailyQubic: number;
  /** The USD price of one QUBIC. */
  qubicPriceUsd: number;
  /** How many machines are mining. */
  miners: number;
  /** The QUBIC one counted solution is worth in the running epoch. */
  qubicPerSolution: number;
  /** The epoch the pool is on. */
  epoch?: number;
}

/** What a client buys, and what it costs them. */
export interface ShareQuote {
  /** The share of the pool, as a fraction (0.05 is 5%). */
  share: number;
  /** How many days it runs for. */
  termDays: number;
  /** The compute the client's share uses, per day, in USD. */
  costUsdPerDay: number;
  /** What the client pays per day, in USD. */
  feeUsdPerDay: number;
  /** What the client pays for the whole term, in USD. */
  feeUsdTotal: number;
  /** What the client receives per day, in QUBIC. */
  dailyQubic: number;
  /** What that is worth right now, in USD. */
  dailyUsdValue: number;
  /** What the client receives over the whole term, in QUBIC. */
  totalQubic: number;
  /** What that is worth right now, in USD. */
  totalUsdValue: number;
}

/**
 * Price a share of the pool.
 *
 * The fee is the machine cost of the client's share plus the margin. It does
 * not depend on what the pool happens to be earning today: if the QUBIC rate
 * or the QUBIC price collapses, the client still paid for the compute, and
 * the operator still covers the machines.
 */
export function quoteShare(
  pool: PoolEconomics,
  share: number,
  termDays: number,
  settings: Pick<ClientAppSettings, 'markupPct'>,
): ShareQuote {
  const safeShare = clamp(share, 0, 1);
  const days = Math.max(1, Math.round(termDays));
  const costUsdPerDay = Math.max(0, pool.costUsdPerDay) * safeShare;
  const feeUsdPerDay = costUsdPerDay * (1 + Math.max(0, settings.markupPct) / 100);
  const dailyQubic = Math.max(0, pool.dailyQubic) * safeShare;
  const dailyUsdValue = dailyQubic * Math.max(0, pool.qubicPriceUsd);

  return {
    share: safeShare,
    termDays: days,
    costUsdPerDay,
    feeUsdPerDay,
    feeUsdTotal: feeUsdPerDay * days,
    dailyQubic,
    dailyUsdValue,
    totalQubic: dailyQubic * days,
    totalUsdValue: dailyUsdValue * days,
  };
}

/**
 * Convert a USD price into the currency the client is paying in.
 *
 * QUBIC is converted at the pool's own price, so the client sees the same
 * number the pool would value it at.
 */
export function amountInCurrency(
  usd: number,
  currency: 'USDT' | 'QUBIC',
  qubicPriceUsd: number,
): number {
  if (currency === 'USDT') return roundUsd(usd);
  if (!(qubicPriceUsd > 0)) return 0;
  return Math.round(usd / qubicPriceUsd);
}

/**
 * Make a deposit amount unique.
 *
 * Solana and BNB Chain have no memo, and Tron's is optional, so two deposits
 * to the same address can only be told apart by their amount. A few cents are
 * added so that each order asks for its own number.
 *
 * The offset is in the precision the client actually pays in, so it survives
 * being rounded to a cent on the way out. It is also capped at one percent of
 * the price, so a client never pays meaningfully more than they were quoted.
 */
export function uniqueAmount(base: number, seed: number, precision: number): number {
  if (precision <= 0) {
    // The currency has no cents, so a whole unit is added.
    return Math.round(base) + ((Math.abs(seed) % 99) + 1);
  }
  const maxCents = Math.max(1, Math.min(99, Math.round(base * 100 * 0.01)));
  const cents = (Math.abs(seed) % maxCents) + 1;
  return roundTo(base + cents / 100, precision);
}

/** Round to a currency's precision without floating point drift. */
export function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/** Round a USD amount to the cent. */
export function roundUsd(value: number): number {
  return roundTo(value, 2);
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

/**
 * How much of the pool's daily output a client has bought, summed over the
 * orders that are running.
 *
 * This is the operator's book: what has been sold, and what is still owed.
 */
export function soldShare(orders: Array<{ share: number; status: string }>): number {
  const selling = new Set(['confirmed', 'active', 'payout_requested']);
  return orders
    .filter((order) => selling.has(order.status))
    .reduce((total, order) => total + Math.max(0, order.share), 0);
}

/**
 * What a client's share has earned so far, in QUBIC.
 *
 * The share starts earning when the operator confirms the deposit and stops
 * at the end of the term. It is valued at what the pool is mining today, so
 * it moves with the pool - which is exactly what the client was told.
 */
export function earnedQubic(
  order: { share: number; activeAt?: number; termDays: number; status: string },
  pool: PoolEconomics,
  now = Date.now(),
): number {
  if (!order.activeAt) return 0;
  if (order.status === 'paid_out' || order.status === 'cancelled') return 0;
  const end = order.activeAt + order.termDays * 86_400_000;
  const elapsed = Math.min(now, end) - order.activeAt;
  if (elapsed <= 0) return 0;
  const days = elapsed / 86_400_000;
  return Math.max(0, pool.dailyQubic) * Math.max(0, order.share) * days;
}

/** How many days of the term are left. */
export function daysRemaining(
  order: { activeAt?: number; termDays: number },
  now = Date.now(),
): number {
  if (!order.activeAt) return order.termDays;
  const end = order.activeAt + order.termDays * 86_400_000;
  return Math.max(0, (end - now) / 86_400_000);
}
