import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { CloreClient } from '@/lib/clore/client';
import { fetchMarketplace, filterMarketplace } from '@/lib/services/marketplace';
import { cloreClient } from '@/lib/services/shared';
import { marketplaceQuerySchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/**
 * The live Clore marketplace.
 *
 * The listing is public, so this works even before a token is stored - which
 * is what lets the operator browse machines during setup.
 */
export const GET = withErrorHandling(async (request: Request) => {
  const url = new URL(request.url);
  const parsed = marketplaceQuerySchema.safeParse(
    Object.fromEntries(url.searchParams.entries()),
  );
  if (!parsed.success) {
    return jsonError('The marketplace filters were not valid.', 422);
  }

  // A client without a token can still read the public listing.
  const client = process.env.QRC_HOSTED_VIEW_ONLY === '1' ? new CloreClient(null) : cloreClient() ?? new CloreClient(null);

  try {
    const servers = await fetchMarketplace(client);
    return jsonOk(filterMarketplace(servers, parsed.data));
  } catch (error) {
    return jsonError(
      `Could not load the Clore marketplace: ${(error as Error).message}`,
      502,
    );
  }
});
