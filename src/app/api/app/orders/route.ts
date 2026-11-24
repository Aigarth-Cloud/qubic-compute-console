import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { findChain } from '@/lib/app/chains';
import { describeOrder } from '@/lib/app/describe';
import {
  clientAppSettings,
  createClientOrder,
  listClientOrders,
  soldPoolShare,
} from '@/lib/app/orders';
import { poolEconomics } from '@/lib/app/pool';
import { amountInCurrency, quoteShare, uniqueAmount } from '@/lib/app/pricing';
import { randomToken } from '@/lib/crypto';
import { engine } from '@/lib/engine';
import { assertTrustedRequest } from '@/lib/security';
import { readState } from '@/lib/store';
import type { ChainId } from '@/lib/app/types';

export const dynamic = 'force-dynamic';

/**
 * The operator's book of client orders.
 *
 * This is the console's own view: it carries what the operator is owed and
 * what they have taken in.
 */
export const GET = withErrorHandling(async () => {
  const settings = clientAppSettings();
  const pool = poolEconomics();
  const orders = listClientOrders().map((order) => describeOrder(order));

  const running = orders.filter(
    (order) => order.status === 'active' || order.status === 'payout_requested',
  );

  const state = readState();
  const clientFundedCostUsdPerDay = state.sessions
    .filter(
      (session) =>
        (session.status === 'active' || session.status === 'pending') &&
        session.clientFundedUsdPerDay,
    )
    .reduce((total, session) => total + (session.clientFundedUsdPerDay ?? 0), 0);

  return jsonOk({
    orders,
    pool,
    soldShare: soldPoolShare(),
    summary: {
      count: orders.length,
      awaiting: orders.filter(
        (order) => order.status === 'awaiting_deposit' || order.status === 'submitted',
      ).length,
      active: running.length,
      /** QUBIC the operator owes the clients who are running. */
      owedQubic: running.reduce((total, order) => total + (order.earnedQubic ?? 0), 0),
      /** Money taken in that has not been paid back out. */
      heldUsd: running.reduce((total, order) => total + order.amountUsd, 0),
      spendCapUsdPerDay: settings.spendCapUsdPerDay,
      /** What the running client orders have paid for, per day. */
      targetCostUsdPerDay: running.reduce(
        (total, order) => total + (order.costUsdPerDay ?? 0),
        0,
      ),
      /** What client money has already bought, per day. */
      clientFundedCostUsdPerDay,
      /** Why the console did or did not rent a machine. */
      provisionReason: engine.getProvisionReason(),
    },
  });
});

/**
 * Create a client order.
 *
 * The order records the price, the share and the exact amount to send at the
 * moment it was made. Nothing is recalculated afterwards: the client is
 * quoted one number and is held to it.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);

  const settings = clientAppSettings();
  if (!settings.enabled) {
    return jsonError('The client app is not accepting orders right now.', 409);
  }

  let body: { chain?: string; share?: number; termDays?: number };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonError('Send the order as JSON.', 400);
  }

  const chainId = body.chain as ChainId | undefined;
  const chain = chainId ? findChain(chainId) : undefined;
  if (!chain) {
    return jsonError('Choose how you want to pay.', 400);
  }

  const depositAddress = settings.depositAddresses[chain.id];
  if (!depositAddress) {
    return jsonError(`We cannot take ${chain.label} yet.`, 409);
  }

  const share = Number(body.share);
  const termDays = Number(body.termDays);
  if (!Number.isFinite(share) || share <= 0 || share > 1) {
    return jsonError('Choose how much of the pool you want.', 400);
  }
  if (!settings.shares.includes(share * 100)) {
    return jsonError('That share is not on offer.', 400);
  }
  if (!settings.terms.includes(termDays)) {
    return jsonError('Choose one of the terms on offer.', 400);
  }

  const pool = poolEconomics();
  const quote = quoteShare(pool, share, termDays, settings);

  if (quote.feeUsdTotal < settings.minDepositUsd) {
    return jsonError(`The smallest order is $${settings.minDepositUsd.toFixed(2)}.`, 400);
  }
  if (quote.feeUsdTotal > settings.maxDepositUsd) {
    return jsonError(`The largest order is $${settings.maxDepositUsd.toFixed(2)}.`, 400);
  }

  const amount = amountInCurrency(quote.feeUsdTotal, chain.currency, pool.qubicPriceUsd);
  if (!(amount > 0)) {
    return jsonError('Could not work out the price. Try again in a moment.', 503);
  }

  /**
   * A deposit has to be tellable apart from any other deposit to the same
   * address. A chain with a memo or tag says which order it is; a chain
   * without one can only be told by its amount, so the amount carries a few
   * cents that make it unique.
   */
  const seed = Math.abs(Number.parseInt(randomToken(4), 16));
  const amountToSend = chain.supportsMemo
    ? amount
    : uniqueAmount(amount, seed, chain.payPrecision);

  const order = createClientOrder({
    chain: chain.id,
    amount,
    amountUsd: quote.feeUsdTotal,
    share,
    costUsdPerDay: quote.costUsdPerDay,
    termDays,
    depositAddress,
    amountToSend,
    memo: chain.supportsMemo ? `QRC${(seed % 1_000_000).toString().padStart(6, '0')}` : undefined,
  });

  return jsonOk({ order, quote });
});
