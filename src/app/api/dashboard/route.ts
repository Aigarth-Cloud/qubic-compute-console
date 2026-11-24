import { jsonOk, withErrorHandling } from '@/lib/api';
import { ensureEngineStarted } from '@/lib/engine';
import { buildDashboard, fetchWalletBalances } from '@/lib/services/dashboard';
import { fetchConfiguredProviderBalances } from '@/lib/providers';
import { mutateState, readState } from '@/lib/store';

export const dynamic = 'force-dynamic';

/** The full dashboard payload. */
export const GET = withErrorHandling(async () => {
  ensureEngineStarted();
  const [dashboard, wallets, providerBalances] = await Promise.all([
    Promise.resolve(buildDashboard()),
    fetchWalletBalances(),
    fetchConfiguredProviderBalances(readState().settings),
  ]);
  const startingBalanceUsd = readState().settings.cloreStartingBalanceUsd;
  const currentBalanceUsd = wallets.find((wallet) => wallet.name === 'USD-Blockchain')?.balance;
  if (currentBalanceUsd !== undefined) {
    const previousBalanceUsd = readState().settings.cloreLastBalanceUsd;
    if (previousBalanceUsd === undefined || Math.abs(previousBalanceUsd - currentBalanceUsd) > 1e-9) {
      mutateState((state) => {
        state.settings.cloreLastBalanceUsd = currentBalanceUsd;
      });
    }
  }
  const accountSpentUsd =
    startingBalanceUsd !== undefined && currentBalanceUsd !== undefined
      ? Math.max(0, startingBalanceUsd - currentBalanceUsd)
      : undefined;

  return jsonOk({
    ...dashboard,
    totals: {
      ...dashboard.totals,
      accountSpentUsd,
      accountStartingBalanceUsd: startingBalanceUsd,
      accountBalanceUsd: currentBalanceUsd,
    },
    wallets,
    providerBalances,
  });
});
