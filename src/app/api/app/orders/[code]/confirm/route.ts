import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { describeOrder } from '@/lib/app/describe';
import { confirmClientOrder, findClientOrderByCode } from '@/lib/app/orders';
import { assertTrustedRequest } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * The operator confirms the deposit arrived.
 *
 * This is the point where the client's share starts earning. It is the
 * operator's call, not the client's: the console cannot see the chain, so
 * somebody has to look.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);

  const code = decodeURIComponent(new URL(request.url).pathname.split('/').at(-2) ?? '');
  const order = findClientOrderByCode(code);
  if (!order) {
    return jsonError('No order matches that code.', 404);
  }

  const confirmed = confirmClientOrder(order.id);
  return jsonOk({ order: confirmed ? describeOrder(confirmed) : null });
});
