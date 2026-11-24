import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { describeOrder } from '@/lib/app/describe';
import { findClientOrderByCode, requestPayout } from '@/lib/app/orders';
import { assertTrustedRequest } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * The client asks for what their share has earned.
 *
 * The share keeps earning until it is paid out, so the amount the operator
 * pays is the amount that is due when they pay it.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);

  const code = decodeURIComponent(new URL(request.url).pathname.split('/').at(-2) ?? '');
  const order = findClientOrderByCode(code);
  if (!order) {
    return jsonError('No order matches that code.', 404);
  }

  const updated = requestPayout(code);
  return jsonOk({ order: updated ? describeOrder(updated) : null });
});
