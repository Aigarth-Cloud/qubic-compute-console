import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { JetskiClient, type PoolSnapshot } from '@/lib/jetski/client';
import { JETSKI_POOL_KEYS } from '@/lib/config';

export const dynamic = 'force-dynamic';

let cached: { at: number; value: PoolSnapshot } | null = null;
let pending: Promise<PoolSnapshot> | null = null;
async function snapshot(): Promise<PoolSnapshot> {
  if (cached && Date.now() - cached.at < 30_000) return cached.value;
  pending ??= new JetskiClient().getPoolSnapshot().then(value => {
    cached = { at: Date.now(), value };
    return value;
  }).finally(() => { pending = null; });
  return pending;
}

/** Public Jetski accounting for a wallet; no token, session, or server record. */
export const GET = withErrorHandling(async (request: Request) => {
  const wallet = new URL(request.url).searchParams.get('wallet')?.trim().toUpperCase() ?? '';
  if (!/^[A-Z]{60}$/.test(wallet)) return jsonError('Enter a 60-letter QUBIC wallet.', 422);
  const feed = await snapshot();
  const estimate = JetskiClient.readWalletEstimate(feed.verified, wallet);
  const miners = [
    ...((feed.pools[JETSKI_POOL_KEYS.pplns]?.miners ?? []).filter(row => row.wallet === wallet).map(row => ({ ...row, mode: 'PPLNS' as const }))),
    ...((feed.pools[JETSKI_POOL_KEYS.solo]?.miners ?? []).filter(row => row.wallet === wallet).map(row => ({ ...row, mode: 'SOLO' as const }))),
  ];
  return jsonOk({
    pool: 'Jetski', wallet, epoch: feed.epoch, epochProgress: feed.epochProgress,
    qubicPriceUsd: feed.qubicPriceUsd, observedAt: feed.fetchedAt,
    estimate: estimate ? {
      estimatedQubic: estimate.estimatedQus,
      estimatedUsd: estimate.estimatedGains,
      pplnsShares: estimate.PPLNS?.shares ?? 0,
      soloShares: estimate.SOLO?.shares ?? 0,
      countedSolutions: (estimate.PPLNS?.countedSolutions ?? 0) + (estimate.SOLO?.countedSolutions ?? 0),
      epochAverageUsdPerDay: feed.epochProgress && feed.epochProgress > 0 ? estimate.estimatedGains / (7 * feed.epochProgress) : null,
    } : null,
    miners: miners.map(row => ({
      alias: row.alias, mode: row.mode, shares: row.sol,
      hashRate: (row.avx2_hashrate ?? 0) + (row.avx512_hashrate ?? 0) + (row.cuda_hashrate ?? 0),
      lastSeen: row.last_seen ?? null,
    })).sort((a,b) => b.shares - a.shares).slice(0,100),
  });
});
