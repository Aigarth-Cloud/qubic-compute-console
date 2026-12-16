'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

import { BarSpark, Donut, LineChart, Sparkline } from '@/components/charts';
import type { Series } from '@/components/charts';
import { DeployMinerButton } from '@/components/console/DeployMinerButton';
import { CloreDepositControl } from '@/components/console/CloreDepositControl';
import { PageHeader } from '@/components/console/PageHeader';
import { PageSkeleton } from '@/components/console/PageSkeleton';
import { StartupStatusBadge } from '@/components/console/RentalStartup';
import { StatCard } from '@/components/console/StatCard';
import { Icon } from '@/components/icons';
import { ModeTag } from '@/components/modeTag';
import {
  Badge,
  Button,
  Callout,
  Dot,
  EmptyState,
  Panel,
  Spinner,
  Table,
  Td,
  Th,
} from '@/components/ui';
import { apiFetch, compact, cpuLabel, duration, relativeTime, usd, useApi } from '@/lib/client/api';
import type { FleetPoint } from '@/lib/analytics';
import type { DashboardPayload } from '@/lib/types';
import { minerAction } from '@/lib/manualDeploy';
import { isEndedRental } from '@/lib/workers';
import { WalletMonitor } from '@/components/console/WalletMonitor';

/**
 * The dashboard.
 *
 * One screen that answers: what is running, what it is earning, what it
 * costs, and what the pool is paying. Every number here comes from the
 * console's own accounting or from the pool's - nothing is estimated twice.
 */

/** The windows the earnings chart can show. */
const RANGES = ['6h', '24h', '7d', 'all'] as const;
type Range = (typeof RANGES)[number];

/** Chart colours come from CSS variables, so they follow the theme. */
const ACCENT = 'rgb(var(--chart-accent))';
const MINT = 'rgb(var(--chart-revenue))';

/** At most this many points are drawn, so a long window stays readable. */
const MAX_POINTS = 60;

interface MariaDashboardMetric {
  call: { hour: number; side: 'up' | 'down' | 'skip' } | null;
  accuracy: { checked: number; hits: number; rate: number; resetAt: number } | null;
  confidence: { level: 'high' | 'medium' | 'low'; modelHits: number; modelChecked: number; colonyAgree: boolean; colonyShare: number } | null;
  observedAt: number;
}

/**
 * The daily figure on a rig row.
 *
 * It is that rig's own pace over the last six hours, not the pool's average
 * for the epoch - the tiles above are the epoch average, and a rig that has
 * only been running for part of the epoch earns faster than that.
 */
const RIG_PACE_NOTE = "this rig's own pace over the last six hours";

/** Format a balance in its own currency. */
function formatWalletBalance(wallet: { name: string; balance: number }): string {
  if (wallet.name === 'USD-Blockchain') return usd(wallet.balance);
  if (wallet.name === 'CLORE-Blockchain') {
    return `${wallet.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })} CLORE`;
  }
  if (wallet.name === 'bitcoin') {
    return `${wallet.balance.toFixed(8)} BTC`;
  }
  return String(wallet.balance);
}

/** Hash rate in the units an operator reads it in. */
function hashRate(value: number | undefined): string {
  if (!value || !Number.isFinite(value)) return '-';
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)} MH/s`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(2)} kH/s`;
  return `${value.toFixed(0)} H/s`;
}

/** A change, with the arrow that goes with its direction. */
function Delta({ value, suffix = '%' }: { value: number; suffix?: string }) {
  if (!Number.isFinite(value) || value === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-ink-400">
        <Icon name="chevron-right" size={12} />
        no change
      </span>
    );
  }
  const up = value > 0;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon name={up ? 'arrow-up' : 'arrow-down'} size={12} />
      {up ? '+' : ''}
      {value.toFixed(1)}
      {suffix}
    </span>
  );
}

/**
 * A segmented switch, the way the earnings panel changes its window.
 */
function RangeToggle({
  value,
  options,
  onChange,
}: {
  value: string;
  options: readonly string[];
  onChange: (next: string) => void;
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-xl border border-ink-800 bg-ink-850/60 p-0.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onChange(option)}
          aria-pressed={option === value}
          className={`rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-semibold transition-colors ${
            option === value
              ? 'bg-accent-500 text-white'
              : 'text-ink-400 hover:bg-ink-800 hover:text-ink-200'
          }`}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/** A small square button for a row's actions. */
function RowAction({
  href,
  label,
  icon,
}: {
  href: string;
  label: string;
  icon: 'analytics' | 'settings' | 'more';
}) {
  return (
    <Link
      href={href}
      title={label}
      aria-label={label}
      className="grid h-7 w-7 place-items-center rounded-lg border border-ink-800 text-ink-400 transition-colors hover:border-ink-700 hover:text-ink-100"
    >
      <Icon name={icon} size={14} />
    </Link>
  );
}

function QubicDashboardPage() {
  const { data, error, loading, refreshing, reload } = useApi<DashboardPayload>(
    '/api/dashboard',
    { intervalMs: 15_000 },
  );
  const maria = useApi<MariaDashboardMetric>('/api/trading/maria/summary', { intervalMs: 15_000 });
  const mariaResetAt = maria.data?.accuracy?.resetAt;
  const mariaTrainingUntil = !maria.error && mariaResetAt && Date.now() >= mariaResetAt && Date.now() < mariaResetAt + 24 * 3_600_000
    ? mariaResetAt + 24 * 3_600_000 : null;
  const mariaSide = !maria.error && maria.data?.call?.hour === Math.floor(Date.now() / 3_600_000) * 3_600_000
    ? maria.data.call.side : null;
  const [range, setRange] = useState<Range>('24h');
  const [refreshingNow, setRefreshingNow] = useState(false);

  const analytics = useApi<{
    range: string;
    series: FleetPoint[];
    totals: {
      costUsd: number;
      revenueUsd: number;
      profitUsd: number;
      sol: number;
      costChangeUsd?: number;
      revenueChangeUsd?: number;
    };
    epochs?: Array<{
      epoch: number;
      current: boolean;
      progress?: number;
      costUsd: number;
      revenueUsd: number;
      profitUsd: number;
      sol?: number;
    }>;
    qubicPriceUsd?: number;
    note?: string;
  }>(`/api/analytics?range=${range}`, { intervalMs: 60_000 });

  async function forceRefresh() {
    setRefreshingNow(true);
    try {
      await apiFetch('/api/engine', { method: 'POST', json: {} });
      await reload();
    } catch {
      /* the polling loop will pick it up */
    } finally {
      setRefreshingNow(false);
    }
  }

  /** The recorded fleet balance, thinned out so a long window stays readable. */
  const points = useMemo(() => {
    const all = analytics.data?.series ?? [];
    if (all.length <= MAX_POINTS) return all;
    const step = (all.length - 1) / (MAX_POINTS - 1);
    return Array.from({ length: MAX_POINTS }, (_, index) => all[Math.round(index * step)]);
  }, [analytics.data]);

  const revenueSeries = useMemo(() => points.map((point) => point.revenueUsd), [points]);

  /**
   * What the fleet earned in each interval, as a rate.
   *
   * The recorded balance is cumulative, so a flat line on the chart still
   * means the fleet was earning. The rate is what says how hard.
   */
  const rateSeries = useMemo(() => {
    if (points.length < 2) return [] as number[];
    return points.map((point, index) => {
      if (index === 0) return 0;
      const previous = points[index - 1];
      const hours = Math.max((point.t - previous.t) / 3_600_000, 1 / 60);
      return Math.max(0, (point.revenueUsd - previous.revenueUsd) / hours);
    });
  }, [points]);

  const chartLabels = useMemo(
    () =>
      points.map((point) =>
        new Date(point.t).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }),
      ),
    [points],
  );

  /** The QUBIC price the pool is publishing right now. */
  const qubicPrice = data?.pool.qubicPriceUsd ?? analytics.data?.qubicPriceUsd ?? 0;

  /** What the same money is worth in QUBIC at that price. */
  const qubicSeries = useMemo(
    () => (qubicPrice > 0 ? revenueSeries.map((value) => value / qubicPrice) : []),
    [revenueSeries, qubicPrice],
  );

  const earningsSeries = useMemo<Series[]>(
    () => [
      {
        key: 'revenue',
        label: 'Revenue',
        color: ACCENT,
        values: revenueSeries,
      },
    ],
    [revenueSeries],
  );

  if (loading && !data) {
    return <PageSkeleton />;
  }

  if (error && !data) {
    return (
      <Callout tone="danger" title="Could not load the dashboard">
        {error}
      </Callout>
    );
  }

  if (!data) return null;

  const totals = data.totals;
  const pool = data.pool;

  const activeSessions = data.sessions.filter((s) => s.session.status === 'active');
  const pendingSessions = data.sessions.filter((s) => s.session.status === 'pending');
  const rigs = [...pendingSessions, ...activeSessions];
  const qliRigs = rigs.filter((view) => view.worker?.mode === 'qli');
  const jetskiRigs = rigs.filter((view) => view.worker && view.worker.mode !== 'qli');
  const qliGatewayBusy = qliRigs.some((view) => view.worker?.logLines?.some((line) => /gateway at capacity/i.test(line.text)));

  /**
   * What the running rigs add up to between them.
   *
   * These are the pool's own numbers, split across the rigs by share count, so
   * they cover the running fleet's part of the wallet - not the wallet's whole
   * figure, which also counts the machines that have since been cancelled and
   * the ones that mined with no record in this console.
   */
  const rigTotals = rigs.reduce(
    (total, view) => {
      const p = view.profitability;
      total.count += 1;
      total.hashRate += view.worker?.hashRate ?? 0;
      total.sharesPerHour += p.solPerHour;
      total.qubic += p.qubicEarned;
      total.revenue += p.revenueUsdToDate;
      total.profit += p.profitUsdToDate;
      total.revenuePerDay += p.revenueUsdPerDay;
      total.profitPerDay += p.profitUsdPerDay;
      total.costPerDay += p.costUsdPerDay;
      return total;
    },
    {
      count: 0,
      hashRate: 0,
      sharesPerHour: 0,
      qubic: 0,
      revenue: 0,
      profit: 0,
      revenuePerDay: 0,
      profitPerDay: 0,
      costPerDay: 0,
    },
  );

  /**
   * The miners this console still holds.
   *
   * A worker outlives its rental: cancelling an order stops the miner but
   * keeps the record, because it proves what the machine mined and what it
   * cost. Those records are history, not fleet, so they stay out of the
   * counts here - the dashboard answers "how is the live fleet doing".
   *
   * The money tiles are a different matter and deliberately still cover the
   * cancelled machines: the pool's figure counts every machine that mined in
   * the epoch, and cancelling one does not change it.
   */
  const knownWorkers = data.sessions
    .filter((view) => !isEndedRental(view.session.status))
    .map((view) => view.worker)
    .filter((worker): worker is NonNullable<typeof worker> => Boolean(worker));
  const runningWorkers = knownWorkers.filter((worker) => worker.status === 'running');
  const onlinePct = knownWorkers.length
    ? runningWorkers.length / knownWorkers.length
    : 0;

  /** The fleet's own hash rate, and the best it has ever managed. */
  const fleetHashRate = runningWorkers.reduce((sum, worker) => sum + (worker.hashRate ?? 0), 0);
  const fleetPeak = knownWorkers.reduce((sum, worker) => sum + (worker.hashRatePeak ?? 0), 0);
  const peakDeltaPct = fleetPeak > 0 ? ((fleetHashRate - fleetPeak) / fleetPeak) * 100 : 0;

  /** The rate at which the pool is paying, in the window's own terms. */
  const windowChange = analytics.data?.totals.revenueChangeUsd ?? 0;
  const windowStart = revenueSeries.length ? revenueSeries[0] : 0;
  const windowPct = windowStart > 0 ? (windowChange / windowStart) * 100 : 0;

  const dailyUsd = totals.revenueUsdPerDayPoolBasis;
  const currentEpoch = analytics.data?.epochs?.find((epoch) => epoch.current);

  /** What the engine wants the operator to look at. */
  const alerts = data.events.filter(
    (event) => event.severity === 'warn' || event.severity === 'error',
  ).length;
  const notificationItems = data.events
    .filter((event) => event.severity === 'warn' || event.severity === 'error')
    .map((event) => ({
      id: event.id,
      message: event.message,
      t: event.t,
      severity: event.severity as 'warn' | 'error',
    }));

  const usdWallet = data.wallets.find((wallet) => wallet.name === 'USD-Blockchain');
  const cloreWallet = data.wallets.find((wallet) => wallet.name === 'CLORE-Blockchain');
  const btcWallet = data.wallets.find((wallet) => wallet.name === 'bitcoin');

  /**
   * What the operator has in the Clore account to rent with.
   *
   * The USD wallet is the one that matters: the rental price is set in the
   * account's spending currency, so this is the number that answers "can I
   * afford the next machine". The CLORE token balance is the account's own
   * balance and sits beside it as the secondary figure.
   */
  const cloreBalance = usdWallet
    ? {
        value: usd(usdWallet.balance),
        unit: undefined,
        note:
          cloreWallet && cloreWallet.balance > 0
            ? `${cloreWallet.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })} CLORE on the account`
            : undefined,
      }
    : cloreWallet
      ? {
          value: cloreWallet.balance.toLocaleString(undefined, { maximumFractionDigits: 2 }),
          unit: 'CLORE',
          note: undefined,
        }
      : null;

  const providerUsdBalances = (data.providerBalances ?? []).filter(
    (item) => item.balanceUsd !== undefined && Number.isFinite(item.balanceUsd),
  );
  const providerBalanceTotal = providerUsdBalances.reduce(
    (sum, item) => sum + (item.balanceUsd ?? 0),
    0,
  );
  const combinedUsdBalance = (usdWallet?.balance ?? 0) + providerBalanceTotal;
  const balanceBreakdown = [
    ...(usdWallet ? [{ label: 'Clore', value: usdWallet.balance }] : []),
    ...providerUsdBalances.map((item) => ({ label: item.providerName, value: item.balanceUsd ?? 0 })),
  ];

  function BalanceBreakdown() {
    return (
      <span className="group relative inline-flex cursor-help items-center gap-1.5 text-ink-400">
        <span>{balanceBreakdown.length > 1 ? `${balanceBreakdown.length} sources` : 'Clore account'}</span>
        <Icon name="more" size={13} />
        <span className="pointer-events-none absolute left-0 top-full z-20 mt-2 hidden min-w-[210px] rounded-xl border border-ink-700 bg-ink-900 p-3 text-left shadow-panel group-hover:block group-focus-within:block">
          <span className="eyebrow">USD balance breakdown</span>
          <span className="mt-2 block space-y-1.5">
            {balanceBreakdown.map((item) => (
              <span key={item.label} className="flex items-center justify-between gap-5 text-[11.5px]">
                <span className="text-ink-300">{item.label}</span>
                <span className="tabular text-ink-50">{usd(item.value)}</span>
              </span>
            ))}
            <span className="mt-2 flex items-center justify-between gap-5 border-t border-ink-700 pt-2 text-[11.5px] font-semibold">
              <span className="text-ink-300">Combined</span>
              <span className="tabular text-mint-300">{usd(combinedUsdBalance)}</span>
            </span>
          </span>
        </span>
      </span>
    );
  }

  const payouts = pool.payouts;
  const poolIsLive = pool.rewardSource === 'pool' && pool.rewardIsExact;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Qubic Compute Console"
        subtitle="Rent compute, mine QUBIC, and monitor resources. Sharing spare GPU and memory for AI tasks is planned."
        live={totals.runningWorkers > 0}
        notifications={{ count: alerts, href: '/#activity', items: notificationItems }}
        meta={
          <span className="flex items-center gap-2 text-[11.5px] text-ink-400">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-mint-500" />
              Last updated:{' '}
              {data.engine.lastTickAt
                ? new Date(data.engine.lastTickAt).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'never'}
            </span>
            <Button variant="secondary" size="sm" onClick={forceRefresh} disabled={refreshingNow}>
              {refreshingNow ? <Spinner /> : <Icon name="refresh" size={13} />}
              Refresh
            </Button>
          </span>
        }
      />

      {!data.configured ? (
        <Callout tone="warning" title="Setup is not finished">
          The console cannot rent machines or check your orders until it has a Clore API token
          and a Qubic wallet address.{' '}
          <Link href="/setup" className="underline underline-offset-4">
            Finish setup
          </Link>
          .
        </Callout>
      ) : null}

      {data.engine.lastError ? (
        <Callout tone="danger" title="The last monitoring cycle failed">
          {data.engine.lastError}
        </Callout>
      ) : null}

      {/* The headline numbers. */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="Total balance"
          icon="wallet"
          tone="accent"
          value={compact(totals.currentEpochQubicEarned)}
          unit="QUBIC"
          delta={<Delta value={windowPct} />}
          deltaTone={windowPct >= 0 ? 'positive' : 'negative'}
          footnote={`current epoch · the pool's figure for the wallet`}
          chart={
            qubicSeries.length > 1 ? (
              <Sparkline values={qubicSeries} color={ACCENT} fill />
            ) : undefined
          }
        />
        <StatCard
          label="Combined USD balance"
          icon="chip"
          tone="violet"
          action={<CloreDepositControl wallets={data.wallets} onRefresh={reload} />}
          value={usdWallet || providerUsdBalances.length > 0 ? usd(combinedUsdBalance) : (cloreBalance?.value ?? '-')}
          unit={undefined}
          delta={<BalanceBreakdown />}
          deltaTone="neutral"
          footnote="available across connected GPU providers"
        />
        <StatCard
          label="Running miners"
          icon="play"
          tone="mint"
          value={`${totals.runningWorkers} / ${knownWorkers.length}`}
          delta={
            <span className="text-ink-400">
              ≈ {Math.round(onlinePct * 100)}% online
            </span>
          }
          deltaTone="neutral"
          footnote="bars are each rig's hash rate"
          chart={
            knownWorkers.length ? (
              <BarSpark
                values={knownWorkers.map((worker) => worker.hashRate ?? 0)}
                color={MINT}
              />
            ) : undefined
          }
        />
        <StatCard
          label="Revenue"
          icon="analytics"
          tone="mint"
          value={usd(totals.currentEpochRevenueUsd)}
          delta={<Delta value={windowPct} />}
          deltaTone={windowPct >= 0 ? 'positive' : 'negative'}
          footnote={`≈ ${compact(totals.currentEpochQubicEarned)} QUBIC · current epoch`}
          chart={
            revenueSeries.length > 1 ? (
              <Sparkline values={revenueSeries} color={MINT} fill />
            ) : undefined
          }
        />
        <Link href="/trading" className="block" aria-label="Open BPP9000 Maria prediction and accuracy chart">
          <StatCard
            label="BPP9000 · this hour"
            icon="analytics"
            tone={mariaTrainingUntil ? 'amber' : mariaSide === 'up' ? 'mint' : mariaSide === 'down' ? 'danger' : 'amber'}
            signalDirection={!mariaTrainingUntil && (mariaSide === 'up' || mariaSide === 'down') ? mariaSide : undefined}
            value={mariaTrainingUntil ? <span className="text-amber-400">TRAINING</span> : mariaSide === 'up' || mariaSide === 'down'
              ? <span className={`inline-flex items-center gap-1.5 ${mariaSide === 'up' ? 'text-mint-400' : 'text-danger-400'}`}><span aria-hidden="true" className={`inline-block ${mariaSide === 'up' ? 'bpp-arrow-up' : 'bpp-arrow-down'}`}>{mariaSide === 'up' ? '↑' : '↓'}</span>{mariaSide.toUpperCase()}</span>
              : maria.error ? 'Unavailable' : mariaSide === 'skip' ? 'SKIP' : 'Waiting'}
            delta={mariaTrainingUntil ? <span className="font-semibold text-amber-400">Training phase · calls not scored</span> : <><span className="text-lg font-bold text-ink-100">{maria.error || !maria.data?.accuracy?.checked ? '—' : `${maria.data.accuracy.rate.toFixed(1)}%`}</span><span>accuracy · {maria.data?.confidence ? `${maria.data.confidence.level} signal confidence` : 'confidence unavailable'}</span></>}
            deltaTone="neutral"
            footnote={mariaTrainingUntil ? `Expected to end ${new Date(mariaTrainingUntil).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })} · view →` : maria.data?.confidence ? `Model ${maria.data.confidence.modelHits}/${maria.data.confidence.modelChecked} recent · ${maria.data.confidence.colonyAgree ? 'colony agrees' : 'colony differs'} · view →` : maria.data?.accuracy ? `${maria.data.accuracy.hits} / ${maria.data.accuracy.checked} scored calls · view chart →` : 'Qubic Church sealed calls · view chart →'}
          />
        </Link>
      </div>

      {/* Earnings and the pool. */}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Panel
          title="Earnings overview"
          icon="analytics"
          actions={<RangeToggle value={range} options={RANGES} onChange={(next) => setRange(next as Range)} />}
        >
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <p className="tabular text-[30px] font-bold leading-none tracking-tight text-ink-50">
                  {usd(totals.currentEpochRevenueUsd)}
                </p>
                <span
                  className={`inline-flex items-center gap-1 text-[13px] font-semibold ${
                    windowPct >= 0 ? 'text-mint-500' : 'text-danger-500'
                  }`}
                >
                  <Delta value={windowPct} />
                </span>
              </div>
              <p className="mt-1.5 text-[12px] text-ink-400">
                {pool.epoch ? `the pool's figure for the current epoch · epoch ${pool.epoch}` : 'the pool has not reported yet'}
              </p>
            </div>
            <div className="text-right">
              <p className="eyebrow">Projected (30d)</p>
              <p className="tabular text-[16px] font-semibold text-ink-100">{usd(dailyUsd * 30)}</p>
              {pool.epochProgress !== undefined ? (
                <p className="text-[11.5px] text-ink-400">
                  epoch {(pool.epochProgress * 100).toFixed(1)}% through
                </p>
              ) : null}
            </div>
          </div>

          {currentEpoch ? (
            <div className="mt-4 grid gap-3 rounded-xl border border-accent-500/20 bg-accent-500/5 p-3 sm:grid-cols-4">
              <div>
                <p className="eyebrow">This epoch</p>
                <p className="tabular mt-1 text-[14px] font-semibold text-ink-100">{currentEpoch.epoch}</p>
              </div>
              <div>
                <p className="eyebrow">Rental cost</p>
                <p className="tabular mt-1 text-[14px] font-semibold text-danger-300">{usd(currentEpoch.costUsd)}</p>
              </div>
              <div>
                <p className="eyebrow">Earned</p>
                <p className="tabular mt-1 text-[14px] font-semibold text-mint-300">{usd(currentEpoch.revenueUsd)}</p>
              </div>
              <div>
                <p className="eyebrow">Profit</p>
                <p className={`tabular mt-1 text-[14px] font-semibold ${currentEpoch.profitUsd >= 0 ? 'text-mint-300' : 'text-danger-300'}`}>
                  {usd(currentEpoch.profitUsd)}
                </p>
              </div>
            </div>
          ) : null}

          <div className="mt-4">
            {points.length === 0 ? (
              <p className="py-8 text-center text-[13px] text-ink-500">
                {analytics.data?.note ??
                  'No history recorded yet. The engine records the fleet balance every few minutes.'}
              </p>
            ) : (
              <LineChart
                series={earningsSeries}
                labels={chartLabels}
                height={250}
                formatValue={(value) => `$${Math.abs(value).toFixed(0)}`}
                dots
                gradient
                legend={false}
              />
            )}
          </div>

          <p className="mt-3 text-[11.5px] leading-relaxed text-ink-500">
            Revenue is the pool&apos;s own figure for the whole wallet: everything it says
            the wallet has earned in the running epoch, plus the earnings banked in the
            epochs that have finished. It counts every machine that mined for solutions,
            including the ones that have since been cancelled - that money is banked at the
            pool, so cancelling a machine does not change it.
          </p>
        </Panel>

        <Panel title="Pool performance" icon="pool">
          <div className="flex items-center gap-3">
            <span className="grid h-11 w-11 place-items-center rounded-xl bg-accent-500/12 text-accent-400">
              <Icon name="pool" size={22} />
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[15px] font-bold text-ink-50">JetskiPool</p>
              <p className="text-[11.5px] text-ink-400">
                {pool.epoch ? `Epoch ${pool.epoch}` : 'PPLNS pool'}
              </p>
            </div>
            <Badge tone={poolIsLive ? 'positive' : 'warning'}>
              <Dot tone={poolIsLive ? 'positive' : 'warning'} />
              {poolIsLive ? 'Connected' : 'Stale rate'}
            </Badge>
          </div>

          <div className="mt-4 grid grid-cols-2 divide-x divide-ink-800">
            <div className="pr-4">
              <p className="eyebrow">Pool hash rate</p>
              <p className="tabular mt-1 text-[17px] font-bold text-ink-50">
                {hashRate(pool.hashrate)}
              </p>
            </div>
            <div className="pl-4">
              <p className="eyebrow">Our hash rate</p>
              <p className="tabular mt-1 text-[17px] font-bold text-ink-50">
                {hashRate(fleetHashRate)}
              </p>
            </div>
          </div>

          {rateSeries.length > 1 ? (
            <div className="mt-4">
              <Sparkline values={rateSeries} color={MINT} fill height={44} />
              <p className="mt-1 text-[11px] text-ink-400">the rate the pool is paying, in USD an hour</p>
            </div>
          ) : null}

          <div
            className={`mt-4 flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[12px] leading-relaxed ${
              poolIsLive
                ? 'border-mint-500/25 bg-mint-500/8 text-mint-400'
                : 'border-amber-500/25 bg-amber-500/8 text-amber-400'
            }`}
          >
            <Icon name={poolIsLive ? 'check-circle' : 'alert'} size={16} className="mt-px" />
            <span>
              {poolIsLive
                ? `The pool is publishing the live rate for epoch ${pool.epoch}.`
                : pool.rewardEpoch
                  ? `The pool has not published a live rate. The rate in use is the one from epoch ${pool.rewardEpoch}.`
                  : 'The pool has not published a rate yet.'}
            </span>
          </div>

          <div className="mt-4 space-y-1.5 border-t border-ink-800 pt-3.5">
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-ink-400">Online miners</span>
              <span className="tabular font-medium text-ink-100">
                {compact(
                  (pool.usersActiveSolo ?? 0) + (pool.usersActivePplns ?? 0),
                )}
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-ink-400">Rigs tracked at the pool</span>
              <span className="tabular font-medium text-ink-100">{pool.workers ?? '-'}</span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[12px]">
              <span className="text-ink-400">QUBIC price</span>
              <span className="tabular font-medium text-ink-100">
                {pool.qubicPriceUsd ? `$${pool.qubicPriceUsd.toFixed(8)}` : '-'}
              </span>
            </div>
          </div>

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-ink-800 pt-3.5">
            <div>
              <p className="eyebrow">Clore spent</p>
              <p className="tabular mt-1 text-[17px] font-bold text-danger-300">
                {totals.accountSpentUsd === undefined ? '—' : usd(totals.accountSpentUsd)}
              </p>
            </div>
            <div className="text-right">
              <p className="eyebrow">Balance left</p>
              <p className="tabular mt-1 text-[14px] font-semibold text-ink-100">
                {totals.accountBalanceUsd === undefined ? '—' : usd(totals.accountBalanceUsd)}
              </p>
            </div>
          </div>

          <p className="mt-2 text-[11px] leading-relaxed text-ink-500">
            {totals.accountStartingBalanceUsd !== undefined
              ? `from ${usd(totals.accountStartingBalanceUsd)} starting balance`
              : 'set a starting balance to track account spend'}
          </p>

        </Panel>
      </div>

      {qliRigs.length > 0 ? (
        <Panel title="Pool comparison" icon="pool">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-ink-800 p-4">
              <p className="text-[13px] font-semibold text-ink-100">Jetski PPLNS / SOLO</p>
              <p className="mt-2 text-[12px] text-ink-400">{jetskiRigs.length} rigs · {hashRate(jetskiRigs.reduce((sum, view) => sum + (view.worker?.hashRate ?? 0), 0))}</p>
              <p className="mt-1 text-[12px] text-ink-400">Pool-verified earnings appear in the rig rows below.</p>
            </div>
            <div className="rounded-xl border border-ink-800 p-4">
              <p className="text-[13px] font-semibold text-ink-100">QLI PPS</p>
              <p className="mt-2 text-[12px] text-ink-400">{qliRigs.length} rigs · {hashRate(qliRigs.reduce((sum, view) => sum + (view.worker?.hashRate ?? 0), 0))}</p>
              <p className="mt-1 text-[12px] text-ink-400">Rewards await QLI pool verification. <a href="https://pool.qubic.li" target="_blank" rel="noopener noreferrer" className="text-accent-400 underline">Check QLI pool</a>.</p>
              {qliGatewayBusy ? <p className="mt-2 text-[12px] text-amber-400">QLI trainer gateway is at capacity; this rig may not receive work.</p> : null}
            </div>
          </div>
          <p className="mt-3 text-[11px] text-ink-500">Wallet earnings and profit above include Jetski rewards and all rental costs. QLI rewards are excluded until verified, so profit is incomplete while QLI is mining.</p>
        </Panel>
      ) : null}

      {/* The rigs, and what each of them is earning. */}
      <Panel
        title="Your rigs"
        icon="rig"
        bodyClassName="p-0"
        actions={
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1.5 text-[11.5px] text-ink-400">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  runningWorkers.length === knownWorkers.length && knownWorkers.length > 0
                    ? 'bg-mint-500'
                    : 'bg-amber-500'
                }`}
              />
              {runningWorkers.length} of {knownWorkers.length} online
            </span>
            <Link
              href="/workers"
              className="text-[12px] font-medium text-accent-400 hover:text-accent-300"
            >
              View all →
            </Link>
          </div>
        }
      >
        {rigs.length === 0 ? (
          <EmptyState
            title="No machines yet"
            description="Pick a machine from the marketplace to start mining. The console rents it, deploys the miner, and tracks the cost against what you earn."
            action={
              <Link href="/marketplace">
                <Button size="sm">Browse machines</Button>
              </Link>
            }
          />
        ) : (
          <>
            <Table
              head={
                <>
                  <Th className="pl-5 w-[24%]">Rig</Th>
                  <Th className="whitespace-nowrap">Mode</Th>
                  <Th className="whitespace-nowrap">Hash rate</Th>
                  <Th className="whitespace-nowrap">Shares /h</Th>
                  <Th className="whitespace-nowrap text-right">QUBIC</Th>
                  <Th className="whitespace-nowrap text-right">Earned</Th>
                  <Th className="whitespace-nowrap text-right">Profit</Th>
                  <Th>Status</Th>
                  <Th className="whitespace-nowrap">Uptime</Th>
                  <Th className="pr-5 text-right">Actions</Th>
                </>
              }
              foot={
                <tr>
                  <Td className="pl-5">
                    <span className="font-semibold text-ink-100">{rigTotals.count} rigs</span>
                    <span className="mt-0.5 block text-[11px] text-ink-500">
                      {usd(rigTotals.costPerDay)}/day cost
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <span className="text-ink-500">-</span>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <span className="tabular font-medium text-ink-100">
                      {hashRate(rigTotals.hashRate)}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap">
                    <span className="tabular text-ink-300">{compact(rigTotals.sharesPerHour)}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <span className="tabular font-medium text-ink-100">
                      {compact(rigTotals.qubic)}
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <span className="tabular font-medium text-ink-100">
                      {usd(rigTotals.revenue)}
                    </span>
                    <span
                      className="mt-0.5 block text-[11px] text-ink-500"
                      title={RIG_PACE_NOTE}
                    >
                      ≈ {usd(rigTotals.revenuePerDay)}/day
                    </span>
                  </Td>
                  <Td className="whitespace-nowrap text-right">
                    <span
                      className={`tabular font-semibold ${
                        rigTotals.profit >= 0 ? 'text-mint-400' : 'text-danger-400'
                      }`}
                    >
                      {usd(rigTotals.profit)}
                    </span>
                    <span
                      className={`mt-0.5 block text-[11px] ${
                        rigTotals.profitPerDay >= 0
                          ? 'text-mint-400/70'
                          : 'text-danger-400/70'
                      }`}
                      title={RIG_PACE_NOTE}
                    >
                      ≈ {usd(rigTotals.profitPerDay)}/day
                    </span>
                  </Td>
                  <Td />
                  <Td />
                  <Td className="pr-5" />
                </tr>
              }
            >
              {rigs.map(({ session, worker, profitability }) => {
                const cpu = cpuLabel(session.specs, worker?.environment);
                const online = worker?.status === 'running';
                const throttled =
                  worker?.hashRatePeak && worker?.hashRate
                    ? worker.hashRate < worker.hashRatePeak * 0.6
                    : false;
                const mining = Boolean(worker);
                const profit = profitability.profitUsdToDate;
                return (
                  <tr key={session.id}>
                    <Td className="pl-5 max-w-[320px]">
                      <div className="flex items-center gap-3">
                        <span
                          className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${
                            online
                              ? 'bg-mint-500/12 text-mint-400'
                              : 'bg-ink-800 text-ink-400'
                          }`}
                        >
                          <Icon name="rig" size={16} />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-semibold text-ink-100">
                            {session.label}
                          </p>
                          <p className="truncate text-[11.5px] text-ink-400">
                            {session.type} · {usd(session.pricePerDayUsd)}/day
                            {cpu !== '-' ? ` · ${cpu}` : ''}
                          </p>
                        </div>
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      {worker ? (
                        <ModeTag mode={worker.mode} />
                      ) : (
                        <span className="text-ink-500">-</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            worker?.hashRate ? 'bg-mint-500' : 'bg-ink-600'
                          }`}
                        />
                        <span className="tabular font-medium">{hashRate(worker?.hashRate)}</span>
                      </span>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <span className="tabular">{worker?.mode === 'qli' ? '—' : compact(worker?.solPerHour)}</span>
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      {mining && worker?.mode !== 'qli' ? (
                        <>
                          <span className="tabular font-medium text-ink-100">
                            {compact(profitability.qubicEarned)}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-ink-500">QUBIC</span>
                        </>
                      ) : (
                        <span className="text-ink-500">-</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      {mining && worker?.mode !== 'qli' ? (
                        <>
                          <span className="tabular font-medium text-ink-100">
                            {usd(profitability.revenueUsdToDate)}
                          </span>
                          <span
                            className="mt-0.5 block text-[11px] text-ink-500"
                            title={RIG_PACE_NOTE}
                          >
                            ≈ {usd(profitability.revenueUsdPerDay)}/day
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-500">-</span>
                      )}
                    </Td>
                    <Td className="whitespace-nowrap text-right">
                      {mining && worker?.mode !== 'qli' ? (
                        <>
                          <span
                            className={`tabular font-medium ${
                              profit >= 0 ? 'text-mint-400' : 'text-danger-400'
                            }`}
                          >
                            {usd(profit)}
                          </span>
                          <span
                            className={`mt-0.5 block text-[11px] ${
                              profitability.profitUsdPerDay >= 0
                                ? 'text-mint-400/70'
                                : 'text-danger-400/70'
                            }`}
                            title={RIG_PACE_NOTE}
                          >
                            ≈ {usd(profitability.profitUsdPerDay)}/day
                          </span>
                        </>
                      ) : (
                        <span className="text-ink-500">-</span>
                      )}
                    </Td>
                    <Td>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <StartupStatusBadge session={session} worker={worker} />
                        {throttled ? <Badge tone="warning">rate down</Badge> : null}
                      </div>
                    </Td>
                    <Td className="whitespace-nowrap">
                      <span className="tabular text-ink-300">
                        {duration(worker?.deployedAt ?? session.termStart ?? session.createdAt)}
                      </span>
                    </Td>
                    <Td className="pr-5">
                      <div className="flex items-center justify-end gap-1.5">
                        {session.status === 'active' && minerAction(session, worker) !== 'none' ? (
                          <DeployMinerButton
                            orderId={session.id}
                            label={worker ? 'Redeploy miner' : 'Deploy miner'}
                            lastError={worker?.error ?? session.autoDeploy?.lastError}
                            forceSftp={Boolean(worker)}
                            onDone={reload}
                          />
                        ) : (
                          <>
                            <RowAction
                              href="/workers"
                              label={`Miner on ${session.label}`}
                              icon="settings"
                            />
                            <RowAction
                              href="/workers?tab=fleet"
                              label={`The ${session.label} rental`}
                              icon="more"
                            />
                          </>
                        )}
                      </div>
                    </Td>
                  </tr>
                );
              })}
            </Table>

            <p className="border-t border-ink-800 px-5 py-3.5 text-[11.5px] leading-relaxed text-ink-500">
              A rig&apos;s QUBIC is its share of what the pool says the wallet earned in this
              epoch, split by share count. The pool values counted solutions rather than raw
              shares, and one share can carry more than one solution&apos;s worth, so a share
              count multiplied by a rate would be wrong by a wide margin. The rows cover the
              rigs this console is running, so they add up to less than the wallet figure
              above: the pool also counts the machines that have since been cancelled, and the
              machines that mined with no record in this console, and that money is banked at
              the pool. The daily figure on each row is that rig&apos;s own pace over the last
              six hours, while the tiles above are the pool&apos;s average for the epoch so
              far - a rig that has only been running for part of the epoch earns faster than
              the epoch average.
            </p>
          </>
        )}
      </Panel>

      {/* The state of the fleet, the money, and what has happened. */}
      <div className="grid gap-4 xl:grid-cols-3">
        <Panel title="Mining stats" icon="activity">
          <div className="flex items-center gap-5">
            <Donut value={onlinePct} size={104} thickness={13}>
              <div>
                <p className="tabular text-[19px] font-bold leading-none text-ink-50">
                  {Math.round(onlinePct * 100)}%
                </p>
                <p className="mt-0.5 text-[10px] uppercase tracking-wider text-ink-400">online</p>
              </div>
            </Donut>
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex items-center justify-between gap-3 text-[12px]">
                <span className="flex items-center gap-2 text-ink-300">
                  <span className="h-2 w-2 rounded-full bg-mint-500" />
                  Online
                </span>
                <span className="tabular font-semibold text-ink-100">{runningWorkers.length}</span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[12px]">
                <span className="flex items-center gap-2 text-ink-300">
                  <span className="h-2 w-2 rounded-full bg-danger-500" />
                  Offline
                </span>
                <span className="tabular font-semibold text-ink-100">
                  {knownWorkers.length - runningWorkers.length}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3 text-[12px]">
                <span className="flex items-center gap-2 text-ink-300">
                  <span className="h-2 w-2 rounded-full bg-ink-600" />
                  Rentals
                </span>
                <span className="tabular font-semibold text-ink-100">
                  {totals.activeRentals}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 divide-x divide-ink-800 border-t border-ink-800 pt-4">
            <div className="pr-4">
              <p className="eyebrow">Total hash rate</p>
              <p className="tabular mt-1 text-[16px] font-bold text-ink-50">
                {hashRate(fleetHashRate)}
              </p>
              <p
                className={`mt-0.5 flex items-center gap-1 text-[11.5px] ${
                  peakDeltaPct >= 0 ? 'text-mint-500' : 'text-danger-500'
                }`}
              >
                <Delta value={peakDeltaPct} />
                <span className="text-ink-400">vs peak</span>
              </p>
            </div>
            <div className="pl-4">
              <p className="eyebrow">Profit / day</p>
              <p
                className={`tabular mt-1 text-[16px] font-bold ${
                  totals.profitUsdPerDay >= 0 ? 'text-mint-500' : 'text-danger-500'
                }`}
              >
                {usd(totals.profitUsdPerDay)}
              </p>
              <p className="mt-0.5 text-[11.5px] text-ink-400">
                {totals.breakEvenSolPerDay
                  ? `${compact(totals.breakEvenSolPerDay)} shares to break even`
                  : 'no break-even yet'}
              </p>
            </div>
          </div>
        </Panel>

        <Panel title="Balances" icon="wallet">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-violet-500/12 text-violet-400">
                <Icon name="chip" size={16} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-ink-400">QUBIC mined</p>
                <p className="tabular text-[14px] font-semibold text-ink-50">
                  {compact(totals.currentEpochQubicEarned)} QUBIC
                </p>
              </div>
              <p className="tabular text-right text-[12px] text-ink-400">
                ≈ {usd(totals.currentEpochRevenueUsd)}
              </p>
            </div>

            {usdWallet || providerUsdBalances.length > 0 ? (
              <div className="flex items-center gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-mint-500/12 text-mint-400">
                  <Icon name="earnings" size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] text-ink-400">Combined USD balance</p>
                  <p className="tabular text-[14px] font-semibold text-ink-50">
                    {usd(combinedUsdBalance)}
                  </p>
                </div>
                <BalanceBreakdown />
              </div>
            ) : null}

            {cloreWallet ? (
              <div className="flex items-center gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-accent-500/12 text-accent-400">
                  <Icon name="link" size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] text-ink-400">Clore CLORE balance</p>
                  <p className="tabular text-[14px] font-semibold text-ink-50">
                    {formatWalletBalance(cloreWallet)}
                  </p>
                </div>
              </div>
            ) : null}

            {btcWallet ? (
              <div className="flex items-center gap-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-amber-500/12 text-amber-400">
                  <Icon name="earnings" size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] text-ink-400">Bitcoin balance</p>
                  <p className="tabular text-[14px] font-semibold text-ink-50">
                    {formatWalletBalance(btcWallet)}
                  </p>
                </div>
              </div>
            ) : null}

            {payouts ? (
              <div className="flex items-center gap-3 border-t border-ink-800 pt-3">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-ink-800 text-ink-300">
                  <Icon name="download" size={16} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12px] text-ink-400">Paid out by the pool</p>
                  <p className="tabular text-[14px] font-semibold text-ink-50">
                    {compact(payouts.qubic)} QUBIC
                  </p>
                </div>
                <p className="tabular text-right text-[12px] text-ink-400">{usd(payouts.usd)}</p>
              </div>
            ) : null}
          </div>

          <Link href="/marketplace" className="mt-4 block">
            <Button variant="secondary" className="w-full">
              Rent compute
              <Icon name="chevron-right" size={14} />
            </Button>
          </Link>
        </Panel>

        <Panel
          title="Recent activity"
          icon="clock"
          bodyClassName="p-0"
          actions={
            <Link
              href="/workers"
              className="text-[12px] font-medium text-accent-400 hover:text-accent-300"
            >
              View all →
            </Link>
          }
        >
          {data.events.length === 0 ? (
            <p className="px-5 py-8 text-center text-[12.5px] text-ink-500">
              Nothing has happened yet.
            </p>
          ) : (
            <ul id="activity" className="max-h-[320px] divide-y divide-ink-800 overflow-y-auto">
              {data.events.slice(0, 20).map((event) => (
                <li key={event.id} className="flex items-start gap-3 px-5 py-2.5">
                  <span
                    className={`mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-lg ${
                      event.severity === 'error'
                        ? 'bg-danger-500/12 text-danger-400'
                        : event.severity === 'warn'
                          ? 'bg-amber-500/12 text-amber-400'
                          : event.severity === 'success'
                            ? 'bg-mint-500/12 text-mint-400'
                            : 'bg-accent-500/12 text-accent-400'
                    }`}
                  >
                    <Icon
                      name={
                        event.severity === 'error'
                          ? 'alert'
                          : event.severity === 'warn'
                            ? 'alert'
                            : event.severity === 'success'
                              ? 'check'
                              : 'activity'
                      }
                      size={13}
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] leading-snug text-ink-200">{event.message}</p>
                    <p className="mt-0.5 text-[11px] text-ink-500">
                      {relativeTime(event.t)} · {event.scope}
                      {event.orderId ? ` · order ${event.orderId}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {refreshing ? (
        <p className="text-center text-[11px] text-ink-500">Refreshing...</p>
      ) : null}
    </div>
  );
}

export default function DashboardPage() {
  if (process.env.NEXT_PUBLIC_QRC_HOSTED_VIEW_ONLY === '1') return <WalletMonitor dashboard />;
  return <QubicDashboardPage />;
}
