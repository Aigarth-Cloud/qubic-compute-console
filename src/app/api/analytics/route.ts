import { jsonOk, withErrorHandling } from '@/lib/api';
import { buildEpochPerformance, buildFleetCumulativeSeries, cloreSpendAt, cloreSpendTotal } from '@/lib/analytics';
import { assertTrustedRequest } from '@/lib/security';
import { buildDashboard, fetchWalletBalances } from '@/lib/services/dashboard';
import { mutateState, pushEvent, readState } from '@/lib/store';

export const dynamic = 'force-dynamic';

/**
 * Analytics history.
 *
 * `?range=1h|6h|24h|7d|all` limits the window; the raw snapshots are stored
 * locally so the window is a filter, not a re-fetch.
 *
 * The recorded snapshots are fleet-level: each one is the console's cumulative
 * spend across every rental it knows about, and the pool's figure for what the
 * whole wallet has earned. Those are the same two numbers the dashboard
 * shows, so the two pages cannot disagree.
 *
 * The totals come from the dashboard's own figures rather than from the last
 * recorded snapshot. A snapshot is up to five minutes old, and the pool
 * re-values the epoch continuously, so a tile read off the history would sit
 * a little behind the dashboard - which is exactly the kind of drift that
 * makes a reader think the two are counting different things.
 */
export const GET = withErrorHandling(async (request: Request) => {
  const url = new URL(request.url);
  const range = url.searchParams.get('range') ?? '24h';

  const windows: Record<string, number> = {
    '1h': 60 * 60_000,
    '6h': 6 * 60 * 60_000,
    '24h': 24 * 60 * 60_000,
    '7d': 7 * 24 * 60 * 60_000,
  };
  const span = windows[range];
  const since = span ? Date.now() - span : 0;

  let state = readState();
  const dashboard = buildDashboard();
  const totals = dashboard.totals;
  let wallets = await fetchWalletBalances();
  // Clore throttles wallet reads to roughly one request per second. If the
  // engine or dashboard just used the slot, retry once so the historical cost
  // row does not silently fall back to modeled rental accrual.
  if (!wallets.some((wallet) => wallet.name === 'USD-Blockchain')) {
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    wallets = await fetchWalletBalances();
  }
  const liveBalanceUsd = wallets.find((wallet) => wallet.name === 'USD-Blockchain')?.balance;
  if (liveBalanceUsd !== undefined) {
    mutateState((current) => {
      current.settings.cloreLastBalanceUsd = liveBalanceUsd;
    });
    state = readState();
  }
  const startingBalanceUsd = state.settings.cloreStartingBalanceUsd;
  const currentBalanceUsd =
    wallets.find((wallet) => wallet.name === 'USD-Blockchain')?.balance ??
    state.settings.cloreLastBalanceUsd;
  const accountSpentUsd =
    startingBalanceUsd !== undefined && currentBalanceUsd !== undefined
      ? Math.max(0, startingBalanceUsd - currentBalanceUsd)
      : undefined;
  const currentEpoch = dashboard.pool.epoch;
  let liveEpochSpentUsd: number | undefined;
  if (currentEpoch !== undefined && currentBalanceUsd !== undefined) {
    const epochBalanceEpoch = state.settings.cloreEpochBalanceEpoch;
    const epochStartingBalance = state.settings.cloreEpochStartingBalanceUsd;
    if (epochBalanceEpoch === currentEpoch && epochStartingBalance !== undefined) {
      liveEpochSpentUsd = Math.max(0, epochStartingBalance - currentBalanceUsd);
    } else if (epochBalanceEpoch === undefined || epochBalanceEpoch !== currentEpoch) {
      mutateState((current) => {
        current.settings.cloreEpochBalanceEpoch = currentEpoch;
        current.settings.cloreEpochStartingBalanceUsd = currentBalanceUsd;
      });
      state = readState();
      liveEpochSpentUsd = 0;
    }
  }

  /**
   * The fleet-cumulative line is rebuilt over the whole history and only then
   * cut to the window, so the line starts at the value the fleet had reached
   * rather than at zero.
   */
  const providerSpend = state.settings.cloreSpendHistory;
  const series = buildFleetCumulativeSeries(state.snapshots, state.sessions);
  const providerSeries = providerSpend
    ? series.map((point) => ({ ...point, costUsd: cloreSpendAt(providerSpend, point.t) }))
    : series;
  const points = providerSeries.filter((point) => point.t >= since);

  const qubicPriceUsd = state.snapshots.length
    ? state.snapshots[state.snapshots.length - 1].qubicPriceUsd
    : undefined;
  const epochs = buildEpochPerformance({
    snapshots: state.snapshots,
    poolWalletGains: state.poolWalletGains,
    walletPayouts: state.walletPayouts,
    currentEpoch: dashboard.pool.epoch,
    currentProgress: dashboard.pool.epochProgress,
    currentCostUsd: liveEpochSpentUsd ?? totals.currentEpochCostUsd,
    currentRevenueUsd: totals.currentEpochRevenueUsd,
    currentQubic: totals.currentEpochQubicEarned,
    currentSol: totals.currentEpochSol,
    sessions: state.sessions,
    accountSpentUsd,
    cloreSpendHistory: state.settings.cloreSpendHistory,
  });

  const analyticsCostUsd = providerSpend ? cloreSpendTotal(providerSpend) : totals.costUsdToDate;
  if (!points.length) {
    return jsonOk({
      range,
      series: [],
      snapshots: [],
      totals: {
        costUsd: analyticsCostUsd,
        revenueUsd: totals.revenueUsdToDate,
        profitUsd: totals.profitUsdToDate,
        sol: totals.walletShares,
      },
      qubicPriceUsd,
      epochs,
      note:
        'No history recorded yet. The engine records the fleet balance every few minutes, and the chart starts from the first record after the history is cleared.',
    });
  }

  const first = points[0];
  const last = points[points.length - 1];

  return jsonOk({
    range,
    series: points,
    snapshots: points.map((point) => ({
      t: point.t,
      scope: 'fleet' as const,
      costUsd: point.costUsd,
      revenueUsd: point.revenueUsd,
      sol: point.sol,
      orders: point.orders,
    })),
    totals: {
      costUsd: analyticsCostUsd,
      revenueUsd: totals.revenueUsdToDate,
      profitUsd: totals.profitUsdToDate,
      sol: totals.walletShares,
      // How much moved inside the window, read off the recorded history.
      costChangeUsd: last.costUsd - first.costUsd,
      revenueChangeUsd: last.revenueUsd - first.revenueUsd,
    },
    qubicPriceUsd,
    epochs,
  });
});

/**
 * Throw the recorded history away.
 *
 * The history is worth throwing away when the method behind it changes. The
 * revenue in a snapshot is valued at the pool's rate for the epoch that was
 * running when it was written, and that rate is not stable - it has moved by a
 * factor of fifty between epochs. The console has also corrected how it reads
 * that rate since this history was first recorded, so the older records are
 * not comparable with the newer ones and a window that mixed them would show a
 * curve that was never true.
 *
 * Clearing the history does not touch the rental record: the dashboard and
 * the sessions page work from the rentals themselves.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const removed = mutateState((state) => {
    const count = state.snapshots.length;
    state.snapshots = [];
    return count;
  });
  pushEvent({
    severity: 'info',
    scope: 'profitability',
    message: `Cleared ${removed} analytics snapshot(s).`,
  });
  return jsonOk({ ok: true, removed });
});
