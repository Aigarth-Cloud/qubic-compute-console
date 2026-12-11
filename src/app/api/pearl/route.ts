import { jsonOk, withErrorHandling } from '@/lib/api';
import { readState } from '@/lib/store';

export const dynamic = 'force-dynamic';

const PEARLSKI = 'https://pearl.jetskipool.ai/api/stats/';
const GRAINS = 100_000_000;

export const GET = withErrorHandling(async () => {
  const wallet = readState().settings.pearlWallet;
  if (!wallet) return jsonOk({ wallet: null, stats: null, priceUsd: null });

  const response = await fetch(`${PEARLSKI}${encodeURIComponent(wallet)}`, {
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Pearlski stats returned HTTP ${response.status}.`);
  const stats = await response.json() as Record<string, unknown>;

  let priceUsd: number | null = null;
  try {
    const priceResponse = await fetch(
      'https://api.coingecko.com/api/v3/simple/price?ids=pearl-2&vs_currencies=usd',
      { cache: 'no-store', signal: AbortSignal.timeout(5_000) },
    );
    const price = await priceResponse.json() as { 'pearl-2'?: { usd?: number } };
    priceUsd = price['pearl-2']?.usd ?? null;
  } catch {
    // PRL figures remain useful when the price provider is unavailable.
  }

  const grains = (key: string) => Number(stats[key] ?? 0) || 0;
  const prl = (key: string) => grains(key) / GRAINS;
  const rolling24hPrl = prl('rolling_24h_mined_grains');
  return jsonOk({
    wallet,
    priceUsd,
    updatedAt: Number(stats.stats_as_of ?? 0) * 1000,
    hashrate: Number(stats.hashrate_5m ?? stats.hashrate ?? 0) || 0,
    connectedWorkers: Number(stats.connected_workers ?? 0) || 0,
    acceptedShares: Number(stats.accepted_shares ?? 0) || 0,
    rejectedShares: Number(stats.rejected_shares ?? 0) || 0,
    currentPrl: prl('current_balance_grains'),
    pendingPrl: prl('pending_balance_grains'),
    paidPrl: prl('total_paid_grains'),
    dailyPrl: prl('daily_mined_grains'),
    rolling24hPrl,
    dailyUsd: priceUsd === null ? null : prl('daily_mined_grains') * priceUsd,
    rolling24hUsd: priceUsd === null ? null : rolling24hPrl * priceUsd,
    currentUsd: priceUsd === null ? null : prl('current_balance_grains') * priceUsd,
    pendingUsd: priceUsd === null ? null : prl('pending_balance_grains') * priceUsd,
    paidUsd: priceUsd === null ? null : prl('total_paid_grains') * priceUsd,
    workers: Array.isArray(stats.workers) ? stats.workers : [],
  });
});
