import { buildDashboard } from '../services/dashboard';
import type { PoolEconomics } from './pricing';

/**
 * What the mining pool is doing right now.
 *
 * Everything the client app shows about the pool comes from here, so the
 * wizard and the operator's console can never quote different numbers.
 */
export function poolEconomics(): PoolEconomics {
  const dashboard = buildDashboard();
  const qubicPriceUsd = dashboard.pool.qubicPriceUsd ?? 0;

  /**
   * The pool's daily output is derived from the revenue the dashboard already
   * shows, because that figure is the one the pool's own wallet estimate
   * produces. Working from the same number keeps the price the client is
   * quoted and the revenue the operator books in step.
   */
  const dailyQubic =
    qubicPriceUsd > 0 ? dashboard.totals.revenueUsdPerDay / qubicPriceUsd : 0;

  return {
    costUsdPerDay: dashboard.totals.costUsdPerDay,
    dailyQubic,
    qubicPriceUsd,
    miners: dashboard.totals.runningWorkers,
    qubicPerSolution: dashboard.pool.qubicPerSol ?? 0,
    epoch: dashboard.pool.epoch,
  };
}
