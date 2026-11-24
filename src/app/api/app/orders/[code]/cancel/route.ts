import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { describeOrder } from '@/lib/app/describe';
import { cancelClientOrder, findClientOrderByCode } from '@/lib/app/orders';
import { assertTrustedRequest } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * The operator closes an order.
 *
 * The share stops earning and stops counting against the operator's ledger.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);

  const code = decodeURIComponent(new URL(request.url).pathname.split('/').at(-2) ?? '');
  const order = findClientOrderByCode(code);
  if (!order) {
    return jsonError('No order matches that code.', 404);
  }

  const cancelled = cancelClientOrder(code, 'Cancelled by the operator.');
  return jsonOk({ order: cancelled ? describeOrder(cancelled) : null });
});
