import { jsonOk, withErrorHandling } from '@/lib/api';
import { CHAINS, type ChainDefinition } from '@/lib/app/chains';
import { clientAppSettings, soldPoolShare } from '@/lib/app/orders';
import { poolEconomics } from '@/lib/app/pool';

export const dynamic = 'force-dynamic';

/**
 * What the client app needs to show its wizard.
 *
 * Only public information goes out: the chains that can be paid on, the
 * prices, and the state of the pool. Nothing about the operator's account,
 * their wallet or their other clients.
 */
export const GET = withErrorHandling(async () => {
  const settings = clientAppSettings();
  const pool = poolEconomics();

  const chains: ChainDefinition[] = CHAINS.filter((chain) =>
    Boolean(settings.depositAddresses[chain.id]),
  );

  return jsonOk({
    enabled: settings.enabled,
    chains,
    terms: settings.terms,
    shares: settings.shares,
    minDepositUsd: settings.minDepositUsd,
    maxDepositUsd: settings.maxDepositUsd,
    markupPct: settings.markupPct,
    pool,
    /**
     * How much of the pool has been sold already. A client should be able to
     * see that the pool is not infinite.
     */
    soldShare: soldPoolShare(),
    updatedAt: Date.now(),
  });
});
