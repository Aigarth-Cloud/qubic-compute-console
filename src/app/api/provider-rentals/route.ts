import { jsonOk, withErrorHandling } from '@/lib/api';
import { assertTrustedRequest } from '@/lib/security';
import { createExternalRental } from '@/lib/services/provider-rental';
import { createProviderRentalSchema, parseBody } from '@/lib/validation';

export const dynamic = 'force-dynamic';

export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const input = await parseBody(request, createProviderRentalSchema);
  return jsonOk(await createExternalRental(input), 201);
});
