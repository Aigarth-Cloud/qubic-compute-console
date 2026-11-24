import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { describeOrder } from '@/lib/app/describe';
import { findClientOrderByCode, markOrderPaid } from '@/lib/app/orders';
import { assertTrustedRequest } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * The operator pays a client out.
 *
 * The amount is what the order has earned. The operator sends it themselves:
 * the console has no way to move money.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);

  const code = decodeURIComponent(new URL(request.url).pathname.split('/').at(-2) ?? '');
  const order = findClientOrderByCode(code);
  if (!order) {
    return jsonError('No order matches that code.', 404);
  }

  const described = describeOrder(order);
  const paid = markOrderPaid(order.id, described.earnedQubic);
  return jsonOk({
    order: paid ? describeOrder(paid) : null,
    paidQubic: described.earnedQubic,
    message: `Pay ${Math.round(described.earnedQubic)} QUBIC to ${order.payoutAddress ?? 'the client'} and mark it paid here.`,
  });
});
