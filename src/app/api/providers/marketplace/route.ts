import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { fetchConfiguredProviderMarketplaces } from '@/lib/providers';
import { readState } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** External provider discovery is independent from the primary Clore listing. */
export const GET = withErrorHandling(async () => {
  try {
    return jsonOk({ providers: await fetchConfiguredProviderMarketplaces(readState().settings) });
  } catch (error) {
    return jsonError(`Could not load connected provider offers: ${(error as Error).message}`, 502);
  }
});
