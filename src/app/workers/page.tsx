'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';

import { BarSpark } from '@/components/charts';
import { DeployMinerButton } from '@/components/console/DeployMinerButton';
import { PageHeader } from '@/components/console/PageHeader';
import { PageSkeleton } from '@/components/console/PageSkeleton';
import { RentalList } from '@/components/console/RentalList';
import { StatCard } from '@/components/console/StatCard';
import { Icon } from '@/components/icons';
import { ModeTag } from '@/components/modeTag';
import {
  Accordion,
  Badge,
  Button,
  Callout,
  Dot,
  EmptyState,
  Field,
  KeyValue,
  Panel,
  Select,
  Spinner,
  Tabs,
  TextInput,
  Toggle,
} from '@/components/ui';
import { apiFetch, compact, cpuLabel, duration, relativeTime, usd, useApi } from '@/lib/client/api';
import { minerAction, rentalsNeedingMiner } from '@/lib/manualDeploy';
import type { DashboardPayload, SessionView, Worker } from '@/lib/types';
import { isEndedRental, splitWorkers, type WorkerSession } from '@/lib/workers';

/**
 * Workers and rentals.
 *
 * Deploys the Jetski miner onto a rental and shows what it is actually
 * doing. The status shown is not "the container exists" - it is "the pool
 * sees this worker, or the miner reported a hash rate".
 *
 * A worker whose rental has ended is not thrown away - it is archived, so the
 * live miners are the first thing on the page and the dead ones are one click
 * away. The rule that decides it lives in `src/lib/workers.ts`.
 *
 * The rentals live here too. A rental is the machine and a worker is the
 * miner on it: they are different things with different lifetimes, and the
 * operator needs both - what it costs to keep a machine, and what the miner
 * on it is doing. Splitting them across two pages meant the answer to "what
 * am I paying for" was never on the same screen as the answer to "is it
 * working", so they are one page now with a tab for each.
 */

type WorkerTab = 'fleet' | 'archived';

/** Chart colours come from CSS variables, so they follow the theme. */
const MINT = 'rgb(var(--chart-revenue))';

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

export default function WorkersPage() {
  const { data, error, loading, refreshing, reload } = useApi<DashboardPayload>('/api/dashboard', {
    intervalMs: 15_000,
  });

  const [tab, setTab] = useState<WorkerTab>('fleet');
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  /**
   * A tab can be linked to.
   *
   * The dashboard sends the operator to the rental for a given machine, so
   * that link has to open the Fleet tab rather than the archive. The tab is
   * read from the query once on arrival and written back to it whenever it
   * changes, so the address bar always says what the page is showing. The
   * query is read on the client rather than through `useSearchParams`, which
   * would force the whole page behind a suspense boundary for one parameter.
   */
  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('tab');
    if (requested === 'fleet' || requested === 'archived') {
      setTab(requested);
    }
  }, []);

  function changeTab(next: WorkerTab) {
    setTab(next);
    window.history.replaceState(window.history.state, '', `/workers?tab=${next}`);
  }

  const sessions = useMemo(() => data?.sessions ?? [], [data?.sessions]);

  const { current } = useMemo(() => splitWorkers(sessions), [sessions]);
  const archivedSessions = useMemo(
    () => sessions.filter((view) => isEndedRental(view.session.status) || view.session.expired),
    [sessions],
  );
  const activeSessions = useMemo(
    () => sessions.filter((view) => !isEndedRental(view.session.status) && !view.session.expired),
    [sessions],
  );

  /**
   * Rentals that are waiting for a miner.
   *
   * This used to mean "a rental with no worker record at all", which quietly
   * hid the case the operator actually runs into: a rental whose miner failed,
   * was removed, or whose container came back empty. Those rentals were not
   * deployable from the UI either, so a machine that was being paid for could
   * not be given a miner without going around the console.
   */
  const deployable = useMemo(() => rentalsNeedingMiner(activeSessions), [activeSessions]);

  /**
   * The miners this console still holds.
   *
   * A miner on an ended rental is archived rather than deleted - the record
   * proves what the machine mined and what it cost - but it is history, not
   * fleet, so it stays out of the counts on this page.
   */
  const knownWorkers = useMemo(() => current.map((view) => view.worker), [current]);
  const runningWorkers = useMemo(
    () => knownWorkers.filter((worker) => worker.status === 'running'),
    [knownWorkers],
  );

  /** The fleet's own hash rate, and the best it has ever managed. */
  const fleetHashRate = runningWorkers.reduce((sum, worker) => sum + (worker.hashRate ?? 0), 0);
  const fleetPeak = knownWorkers.reduce((sum, worker) => sum + (worker.hashRatePeak ?? 0), 0);
  const peakDeltaPct = fleetPeak > 0 ? ((fleetHashRate - fleetPeak) / fleetPeak) * 100 : 0;
  /** What the engine wants the operator to look at. */
  const alerts = useMemo(
    () =>
      (data?.events ?? []).filter(
        (event) => event.severity === 'warn' || event.severity === 'error',
      ).length,
    [data?.events],
  );

  const totals = data?.totals;
  const qubicPrice = data?.pool.qubicPriceUsd ?? 0;
  const dailyUsd = totals?.revenueUsdPerDayPoolBasis ?? 0;
  const dailyQubic = qubicPrice > 0 ? dailyUsd / qubicPrice : 0;

  const archivedCount = archivedSessions.length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Workers and rentals"
        subtitle="The miners this console runs, the machines they run on, and what each of them costs."
        live={Boolean(totals && totals.runningWorkers > 0)}
        notifications={{ count: alerts, href: '/#activity' }}
        actions={
          <Link href="/marketplace">
            <Button size="sm" variant="secondary">
              <Icon name="server" size={14} />
              Rent a machine
            </Button>
          </Link>
        }
        meta={
          <span className="flex items-center gap-2 text-[11.5px] text-ink-400">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-mint-500" />
              Last updated:{' '}
              {data?.engine.lastTickAt
                ? new Date(data.engine.lastTickAt).toLocaleTimeString(undefined, {
                    hour: '2-digit',
                    minute: '2-digit',
                  })
                : 'never'}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void reload()}
              disabled={loading || refreshing}
            >
              {loading || refreshing ? <Spinner /> : <Icon name="refresh" size={13} />}
              Refresh
            </Button>
          </span>
        }
      />

      {error ? (
        <Callout tone="danger" title="Could not load the workers">
          {error}
        </Callout>
      ) : null}

      {loading && !data ? (
        <PageSkeleton header={false} tiles={4} layout="cards" side={false} />
      ) : null}

      {data && !data.configured ? (
        <Callout tone="warning" title="Setup is not finished">
          Add your Clore API token and Qubic wallet address before deploying a miner.{' '}
          <Link href="/setup" className="underline underline-offset-4">
            Finish setup
          </Link>
          .
        </Callout>
      ) : null}

      {/* The headline numbers, taken from the same dashboard payload the
          dashboard itself reads, so the two pages cannot disagree. */}
      {data && totals ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5">
          <StatCard
            label="Running miners"
            icon="play"
            tone="mint"
            value={`${totals.runningWorkers} / ${activeSessions.length}`}
            delta={
              <span className="text-ink-400">≈ {Math.round((activeSessions.length ? totals.runningWorkers / activeSessions.length : 0) * 100)}% mining</span>
            }
            deltaTone="neutral"
            footnote="Jetski pool activity or measured QLI mining rate"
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
            label="Active hash rate"
            icon="zap"
            tone="accent"
            value={`${compact(fleetHashRate)} H/s`}
            delta={
              <span className="inline-flex items-center gap-1.5">
                <Delta value={peakDeltaPct} />
                <span className="text-ink-400">vs peak</span>
              </span>
            }
            deltaTone={peakDeltaPct >= 0 ? 'positive' : 'negative'}
            footnote="sum of the running miners' reported rates"
          />
          <StatCard
            label="Active rentals"
            icon="server"
            tone="violet"
            value={totals.activeRentals}
            delta={
              <span className="text-ink-400">
                {archivedCount} archived
                {totals.pendingRentals > 0 ? ` · ${totals.pendingRentals} pending` : ''}
              </span>
            }
            deltaTone="neutral"
            footnote="machines this console still holds"
          />
          <StatCard
            label="Total profit"
            icon="earnings"
            tone={totals.profitUsdToDate > 0 ? 'mint' : totals.profitUsdToDate < 0 ? 'danger' : 'accent'}
            value={
              <span
                className={
                  totals.profitUsdToDate >= 0 ? 'text-mint-500' : 'text-danger-500'
                }
              >
                {usd(totals.profitUsdToDate)}
              </span>
            }
            delta={
              <span className="text-ink-400">{usd(totals.costUsdToDate)} spent</span>
            }
            deltaTone="neutral"
            footnote="the pool's figure for the wallet, less what was spent"
          />
          <StatCard
            label="Est. daily earnings"
            icon="earnings"
            tone="amber"
            value={usd(dailyUsd)}
            delta={
              dailyQubic > 0 ? (
                <span className="text-ink-400">≈ {compact(dailyQubic)} QUBIC</span>
              ) : undefined
            }
            deltaTone="neutral"
            footnote="the pool's rate for the running epoch"
          />
        </div>
      ) : null}

      {actionMessage ? (
        <Callout tone="success" title="Done">
          {actionMessage}
        </Callout>
      ) : null}

      <div>
        <Tabs
          tabs={[
            { id: 'fleet', label: 'Fleet', count: activeSessions.length },
            { id: 'archived', label: 'Archived', count: archivedCount },
          ]}
          value={tab}
          onChange={(id) => changeTab(id as WorkerTab)}
        />
        <p className="mt-3 text-[12.5px] leading-relaxed text-ink-500">
          {tab === 'fleet'
            ? 'Every active or pending rental appears once here, with its miner status, cost, earnings, and controls.'
            : 'Cancelled, ended, expired, and other historical rentals stay here for cost and mining history.'}
        </p>
      </div>

      {data && tab === 'fleet' && activeSessions.length === 0 ? (
        <Panel title="Your fleet" icon="rig" bodyClassName="p-0">
          <EmptyState
            icon={<Icon name="rig" size={24} />}
            title="No active rentals"
            description="Rent a machine first, then deploy the miner onto it. Every active rental will appear here with its miner status."
            action={
              <Link href="/marketplace">
                <Button size="sm">Browse machines</Button>
              </Link>
            }
          />
        </Panel>
      ) : null}

      {data && tab === 'archived' && archivedSessions.length === 0 ? (
        <Panel title="Archived rentals" icon="clock" bodyClassName="p-0">
          <EmptyState
            icon={<Icon name="clock" size={24} />}
            title="Nothing archived yet"
            description="Cancelled and expired rentals will stay here with their cost and mining history."
          />
        </Panel>
      ) : null}

      {tab === 'fleet' ? (
        <RentalList
          views={activeSessions}
          onChanged={async (message) => {
            setActionMessage(message);
            await reload();
          }}
        />
      ) : null}

      {tab === 'archived' ? (
        <RentalList
          views={archivedSessions}
          onChanged={async (message) => {
            setActionMessage(message);
            await reload();
          }}
        />
      ) : null}

      {tab === 'fleet' && deployable.length > 0 ? (
        <Panel title="Deploy a miner" eyebrow="Rentals waiting for a miner" icon="package">
          <DeployForm views={deployable} onDone={reload} />
        </Panel>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Deployment                                                           */
/* ------------------------------------------------------------------ */

function DeployForm({
  views,
  onDone,
}: {
  views: SessionView[];
  onDone: () => void;
}) {
  const [orderId, setOrderId] = useState(String(views[0]?.session.id ?? ''));
  const [alias, setAlias] = useState('');
  const [mode, setMode] = useState<'pplns' | 'solo' | 'qli'>('pplns');
  const [useGpu, setUseGpu] = useState(true);
  const [useCpu, setUseCpu] = useState(true);
  const [gpuCards, setGpuCards] = useState('');
  const [cpuAffinity, setCpuAffinity] = useState('');
  const [threads, setThreads] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);

  /**
   * Keep the selection pointing at a rental that is still on the list.
   *
   * The list is the rentals that need a miner, so a rental drops out of it the
   * moment it gets one. Without this, the form would keep the id of a rental
   * that is no longer listed and would deploy onto the wrong machine.
   */
  useEffect(() => {
    if (views.length === 0) return;
    if (!views.some((view) => view.session.id === Number(orderId))) {
      setOrderId(String(views[0].session.id));
    }
  }, [views, orderId]);

  /** The rental the form is pointed at, and what deploying there means. */
  const selected = views.find((view) => view.session.id === Number(orderId));
  const action = selected ? minerAction(selected.session, selected.worker) : 'none';

  async function deploy() {
    setBusy(true);
    setError(null);
    setWarnings([]);
    try {
      const result = await apiFetch<{ message: string; warnings?: string[] }>('/api/workers', {
        method: 'POST',
        headers: { 'X-QRC-Async-Deploy': '1' },
        json: {
          orderId: Number(orderId),
          alias: alias.trim() || undefined,
          mode,
          useGpu,
          useCpu,
          gpuCards: gpuCards.trim() || undefined,
          cpuAffinity: cpuAffinity.trim() || undefined,
          threads: threads.trim() ? Number(threads) : undefined,
          approved: true,
        },
      });
      setWarnings(result.warnings ?? []);
      // The server has accepted the background job. Clear the form's busy
      // state before refreshing the dashboard so a slow pool/API refresh
      // cannot make a successful click look like it did nothing.
      setBusy(false);
      void onDone();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Rental" htmlFor="orderId">
          <Select id="orderId" value={orderId} onChange={(event) => setOrderId(event.target.value)}>
            {views.map((view) => (
              <option key={view.session.id} value={view.session.id}>
                {view.session.id} - {view.session.label}
                {view.worker ? ' (has a worker record)' : ''}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Worker name" htmlFor="alias" hint="Leave blank to use the default.">
          <TextInput
            id="alias"
            placeholder="auto"
            value={alias}
            onChange={(event) => setAlias(event.target.value)}
            className="font-mono text-[12px]"
          />
        </Field>
        <Field label="Pool mode" htmlFor="mode">
          <Select
            id="mode"
            value={mode}
            onChange={(event) => setMode(event.target.value as 'pplns' | 'solo' | 'qli')}
          >
            <option value="pplns">PPLNS (shared pool)</option>
            <option value="solo">Solo (own block)</option>
            <option value="qli">QLI (PPS pool)</option>
          </Select>
        </Field>
        <Field label="Backends">
          <div className="space-y-2.5 rounded-xl border border-ink-800 bg-ink-950/40 p-3">
            <Toggle
              id="useGpu"
              checked={useGpu}
              onChange={setUseGpu}
              label="GPU"
              description="Run the GPU trainer on the machine."
            />
            <Toggle
              id="useCpu"
              checked={useCpu}
              onChange={setUseCpu}
              label="CPU"
              description="The CPU trainer (AVX-512 or AVX2) earns more on Qubic than the GPU trainer, so leave it on."
            />
            <p className="text-[11.5px] leading-relaxed text-ink-500">
              The console checks what the machine actually supports before it starts the miner.
            </p>
          </div>
        </Field>
      </div>

      <div className="rounded-xl border border-ink-800 bg-ink-950/40 p-3">
        <p className="text-[11px] font-semibold text-ink-200">Optional hybrid reservation · Jetski standalone miner</p>
        <p className="mt-1 text-[11px] text-ink-500">On a two-GPU rental, reserve one card and half the logical CPUs for mining. The other card and CPUs are available for compute jobs after the worker passes its own resource checks.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <Field label="Miner GPU indices" htmlFor="gpuCards" hint="Example: 0 (leave 1 for jobs)"><TextInput id="gpuCards" value={gpuCards} onChange={(event) => setGpuCards(event.target.value)} placeholder="All GPUs" /></Field>
          <Field label="Miner CPU affinity" htmlFor="cpuAffinity" hint="Example: 0-15"><TextInput id="cpuAffinity" value={cpuAffinity} onChange={(event) => setCpuAffinity(event.target.value)} placeholder="No pin" /></Field>
          <Field label="Miner CPU threads" htmlFor="minerThreads" hint="No more than reserved CPUs"><TextInput id="minerThreads" type="number" min="1" value={threads} onChange={(event) => setThreads(event.target.value)} placeholder="Auto" /></Field>
        </div>
      </div>

      {warnings.map((warning) => (
        <Callout key={warning} tone="warning">
          {warning}
        </Callout>
      ))}

      {error ? <Callout tone="danger">{error}</Callout> : null}

      {action === 'redeploy' ? (
        <Callout tone="warning" title="This rental already has a worker record">
          Deploying over it puts a fresh miner on the machine and keeps the same pool alias, so
          the shares the rig earned under it stay attached to it. Whatever is on the machine now
          is stopped first.
        </Callout>
      ) : null}

      <Button onClick={deploy} disabled={busy || !orderId}>
        {busy ? (
          <>
            <Spinner /> Deploying over SSH...
          </>
        ) : action === 'redeploy' ? (
          'Redeploy the miner'
        ) : (
          'Deploy the miner'
        )}
      </Button>
      <p className="text-[11.5px] leading-relaxed text-ink-500">
        The first deploy uploads the miner over SFTP. On a slow uplink that
        takes several minutes - the file is 12 MB and some hosts offer less
        than 10 Mbps.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Worker detail                                                        */
/* ------------------------------------------------------------------ */

/* eslint-disable react-hooks/rules-of-hooks */
function _WorkerPanel({
  view,
  onChanged,
}: {
  view: WorkerSession;
  onChanged: () => void;
}) {
  const { worker } = view;
  const { session, profitability } = view;
  const sessionLabel = session.label;
  const sessionStatus = session.status;
  const sessionSpecs = session.specs;
  const pricePerDayUsd = session.pricePerDayUsd;
  const solPerHourAvg = profitability.solPerHourAvg;

  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showLogs, setShowLogs] = useState(false);
  const [logs, setLogs] = useState(worker.logLines ?? []);
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [confirmMode, setConfirmMode] = useState<'pplns' | 'solo' | 'qli' | null>(null);

  useEffect(() => {
    setLogs(worker.logLines ?? []);
  }, [worker.logLines]);

  /**
   * A rig can only be switched while its rental is live and the miner runs as
   * a standalone process. The container runtime picks its pool when the
   * container is created, so a containerised miner has to be deployed again.
   */
  const rentalEnded = sessionStatus ? isEndedRental(sessionStatus) : false;
  const switchable = worker.runtime === 'binary' && !rentalEnded;

  async function switchMode(next: 'pplns' | 'solo' | 'qli') {
    setBusy('switch-mode');
    setError(null);
    try {
      await apiFetch('/api/workers', {
        method: 'PATCH',
        json: { workerId: worker.id, action: 'switch-mode', mode: next },
      });
      setConfirmMode(null);
      onChanged();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function act(action: 'stop' | 'start' | 'restart' | 'remove' | 'accept-host-key') {
    setBusy(action);
    setError(null);
    try {
      await apiFetch('/api/workers', {
        method: 'PATCH',
        json: { workerId: worker.id, action },
      });
      onChanged();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function loadLogs() {
    setLoadingLogs(true);
    try {
      const result = await apiFetch<{ lines: Worker['logLines'] }>(
        `/api/logs?workerId=${encodeURIComponent(worker.id)}&limit=300`,
      );
      setLogs(result.lines ?? []);
      setShowLogs(true);
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setLoadingLogs(false);
    }
  }

  const statusTone =
    worker.status === 'running'
      ? 'positive'
      : worker.status === 'starting' || worker.status === 'deploying'
        ? 'warning'
        : worker.status === 'failed'
          ? 'negative'
          : 'info';

  /**
   * A shared host that gets oversubscribed keeps the miner alive but halves
   * or quarters its hash rate. Nothing looks broken, so it has to be called
   * out explicitly.
   */
  const degraded =
    Boolean(worker.hashRate) &&
    Boolean(worker.hashRatePeak) &&
    (worker.hashRate as number) < (worker.hashRatePeak as number) * 0.6;

  /**
   * A changed SSH host key blocks every other action, so it gets its own
   * button. Clore gives a recreated container a new key, and the console pins
   * keys - accepting the new one is the operator's decision, not the
   * console's.
   */
  const hostKeyBlocked = /host key/i.test(worker.error ?? '');

  return (
    <Accordion
      title={worker.alias}
      eyebrow={`Order ${worker.orderId}${sessionLabel ? ` - ${sessionLabel}` : ''}`}
      icon="rig"
      meta={
        <>
          <ModeTag mode={worker.mode} />
          <Badge tone={statusTone}>
            <Dot tone={statusTone} />
            {worker.status}
          </Badge>
          <span className="tabular hidden text-ink-300 sm:inline">
            {worker.hashRate ? `${compact(worker.hashRate)} H/s` : 'no rate'}
          </span>
        </>
      }
    >
      <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <div>
            <p className="eyebrow">Miner</p>
            <div className="mt-1.5">
              <KeyValue label="Backends">
                {[worker.useGpu && 'GPU', worker.useCpu && 'CPU'].filter(Boolean).join(' + ') || '-'}
              </KeyValue>
              <KeyValue label="Runtime">
                <span className="font-mono text-[11.5px]">
                  {worker.runtime === 'binary' ? 'standalone process' : worker.containerName}
                </span>
              </KeyValue>
              <KeyValue label="Hash rate">
                {worker.hashRate ? `${compact(worker.hashRate)} H/s` : '-'}
                {worker.hashRateKind ? <span className="ml-1 text-ink-500">{worker.hashRateKind}</span> : null}
                {degraded ? (
                  <span className="ml-1 text-amber-400">peak {compact(worker.hashRatePeak)}</span>
                ) : null}
              </KeyValue>
              <KeyValue label="Pool shares">
                {worker.mode === 'qli' ? 'Awaiting QLI pool data' : compact(worker.poolSol ?? worker.solutions)}
              </KeyValue>
              <KeyValue label="Shares mined (all epochs)">
                {worker.mode === 'qli' ? '—' : compact(worker.solEarnedTotal ?? worker.poolSol ?? worker.solutions)}
              </KeyValue>
              <KeyValue label="QUBIC mined">{worker.mode === 'qli' ? 'Awaiting QLI pool data' : compact(worker.qubicEarned)}</KeyValue>
              <KeyValue label="Shares / hour (recent)">{worker.mode === 'qli' ? '—' : compact(worker.solPerHour)}</KeyValue>
              <KeyValue label="Shares / hour (average)">{worker.mode === 'qli' ? '—' : compact(solPerHourAvg)}</KeyValue>
            </div>

            {/* The pool a rig mines on. Switching it restarts the client with
                the other pool's flag, so the rig's share counter starts from
                zero and the pool it leaves stops counting it. */}
            <div className="mt-3 rounded-xl border border-ink-800 bg-ink-950/40 p-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[13px] font-semibold text-ink-100">Pool mode</p>
                  <p className="mt-0.5 text-[11.5px] leading-relaxed text-ink-400">
                    {switchable
                      ? worker.mode === 'pplns'
                        ? 'The shared Jetski pool. The rig is paid a share of what the pool finds.'
                        : worker.mode === 'qli'
                          ? 'QLI PPS. QLI pays the rig through its Pay Per Share pool.'
                          : 'Jetski solo. The rig registers on its own and hunts the block by itself.'
                      : 'This rental has ended, so the rig cannot be switched.'}
                  </p>
                </div>
                <div className="flex shrink-0 rounded-lg border border-ink-800 p-0.5">
                  {(['pplns', 'solo', 'qli'] as const).map((option) => {
                    const active = worker.mode === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        disabled={active || !switchable || Boolean(busy)}
                        onClick={() => setConfirmMode(option)}
                        className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${
                          active
                            ? 'bg-accent-500 text-white'
                            : 'text-ink-300 hover:bg-ink-800 hover:text-ink-100'
                        } disabled:cursor-default disabled:hover:bg-transparent disabled:hover:text-ink-300`}
                      >
                        {option === 'pplns' ? 'PPLNS' : option === 'qli' ? 'QLI' : 'Solo'}
                      </button>
                    );
                  })}
                </div>
              </div>

              {confirmMode ? (
                <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/8 p-3">
                  <p className="text-[12.5px] leading-relaxed text-ink-200">
                    Switch {worker.alias} to {confirmMode === 'pplns' ? 'the shared PPLNS pool' : confirmMode === 'qli' ? 'the QLI PPS pool' : 'solo'}?
                    The miner restarts and registers with the other pool. Its share counter
                    starts from zero, and the pool it leaves stops counting it.
                  </p>
                  <div className="mt-2.5 flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setConfirmMode(null)}
                      disabled={Boolean(busy)}
                    >
                    Keep {worker.mode === 'pplns' ? 'PPLNS' : worker.mode === 'qli' ? 'QLI' : 'solo'}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      onClick={() => void switchMode(confirmMode)}
                      disabled={Boolean(busy)}
                    >
                      {busy === 'switch-mode' ? <Spinner /> : null} Switch to{' '}
                      {confirmMode === 'pplns' ? 'PPLNS' : confirmMode === 'qli' ? 'QLI' : 'solo'}
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {worker.environment ? (
            <div>
              <p className="eyebrow">Machine</p>
              <div className="mt-1.5">
                <KeyValue label="Machine CPU">
                  {cpuLabel(sessionSpecs, worker.environment)}
                </KeyValue>
                <KeyValue label="Machine GPU">
                  {worker.environment.gpus.length
                    ? worker.environment.gpus
                        .map(
                          (gpu) =>
                            `${gpu.name}${gpu.computeCap ? ` (capability ${gpu.computeCap})` : ''}`,
                        )
                        .join(', ')
                    : 'none'}
                </KeyValue>
                <KeyValue label="Machine memory">
                  {worker.environment.memoryGb ? `${worker.environment.memoryGb} GB` : '-'}
                </KeyValue>
              </div>
            </div>
          ) : null}

          <div>
            <p className="eyebrow">Pool &amp; rental</p>
            <div className="mt-1.5">
              <KeyValue label="Last pool contact">
                {worker.lastPoolSeen ? relativeTime(Date.parse(worker.lastPoolSeen)) : '-'}
              </KeyValue>
              <KeyValue label="Last checked">{relativeTime(worker.lastCheckedAt)}</KeyValue>
              <KeyValue label="Rental">{usd(pricePerDayUsd)}/day</KeyValue>
            </div>
          </div>
        </div>

        <div>
          <div className="rounded-xl border border-ink-800 bg-ink-950/60 p-4">
            <div className="flex items-center gap-2.5">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-accent-500/12 text-accent-400">
                <Icon name="activity" size={15} />
              </span>
              <p className="eyebrow">Activity</p>
            </div>
            <p className="mt-2.5 text-[13px] leading-relaxed text-ink-300">
              {worker.status === 'deploying'
                ? `Deploying. The miner binary is 11.8 MB and goes through Clore's proxy, so this can take a while on a slow link.`
                : worker.activityConfirmed
                  ? 'The pool has seen this worker. It is mining.'
                  : worker.containerUp
                    ? 'The miner is running, but the pool has not reported any work yet.'
                    : worker.error
                      ? `Last check failed: ${worker.error}`
                      : 'The miner is not running.'}
            </p>
            {worker.status === 'deploying' && worker.deployedAt ? (
              <p className="mt-1.5 text-[12px] text-ink-500">
                Started {duration(worker.deployedAt)}. The deployment is abandoned if it
                is interrupted; the console will mark it failed after 50 minutes if it does not
                finish.
              </p>
            ) : null}
            {sessionStatus && sessionStatus !== 'active' ? (
              <p className="mt-2 text-[12px] text-amber-400">
                The rental is {sessionStatus}, so the miner cannot keep running.
              </p>
            ) : null}
            {degraded ? (
              <p className="mt-2 text-[12px] leading-relaxed text-amber-400">
                Running at {Math.round(((worker.hashRate ?? 0) / (worker.hashRatePeak ?? 1)) * 100)}%
                of the {compact(worker.hashRatePeak)} H/s it reached earlier. The miner is
                alive; the machine underneath it is shared and oversubscribed.
              </p>
            ) : null}
          </div>

          <div className="mt-4 flex flex-wrap gap-2 border-t border-ink-800 pt-4">
            {hostKeyBlocked ? (
              <Button
                size="sm"
                variant="primary"
                onClick={() => act('accept-host-key')}
                disabled={Boolean(busy)}
                title="Clore gives a recreated container a new SSH host key. Accept the new key so the console can reach the rental again."
              >
                {busy === 'accept-host-key' ? <Spinner /> : null} Accept new host key
              </Button>
            ) : null}
            {/* A miner that is not on the machine has to go back on it. The
                "Start miner" button cannot do this: the client is gone with
                the files that were removed, so it has to be uploaded again. */}
            {minerAction(session, worker) === 'redeploy' ? (
              <DeployMinerButton
                orderId={worker.orderId}
                label="Redeploy miner"
                forceSftp
                onDone={() => onChanged()}
              />
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => act('stop')} disabled={Boolean(busy)}>
              {busy === 'stop' ? <Spinner /> : null} Stop miner
            </Button>
            <Button size="sm" variant="secondary" onClick={() => act('start')} disabled={Boolean(busy)}>
              {busy === 'start' ? <Spinner /> : null} Start miner
            </Button>
            <Button size="sm" variant="secondary" onClick={() => act('restart')} disabled={Boolean(busy)}>
              {busy === 'restart' ? <Spinner /> : null} Restart
            </Button>
            <Button size="sm" variant="ghost" onClick={loadLogs} disabled={loadingLogs}>
              {loadingLogs ? <Spinner /> : null} Read logs
            </Button>
            <Button size="sm" variant="danger" onClick={() => act('remove')} disabled={Boolean(busy)}>
              {busy === 'remove' ? <Spinner /> : null} Remove
            </Button>
          </div>

          {error ? (
            <div className="mt-3">
              <Callout tone="danger">{error}</Callout>
            </div>
          ) : null}
        </div>
      </div>

      {showLogs ? (
        <div className="mt-4 border-t border-ink-800 pt-4">
          <div className="mb-2.5 flex items-center justify-between">
            <p className="flex items-center gap-2 text-[13px] font-semibold text-ink-100">
              <Icon name="terminal" size={15} className="text-ink-400" />
              Miner log
            </p>
            <Button size="sm" variant="ghost" onClick={() => setShowLogs(false)}>
              Hide
            </Button>
          </div>
          <div className="max-h-[380px] overflow-y-auto rounded-xl border border-ink-800 bg-ink-950/80 p-3 font-mono text-[11.5px] leading-relaxed">
            {logs.length === 0 ? (
              <p className="text-ink-500">No log output yet.</p>
            ) : (
              logs.map((line, index) => (
                <div key={index} className="flex gap-3">
                  <span className="shrink-0 text-ink-600">
                    {new Date(line.t).toLocaleTimeString()}
                  </span>
                  <span
                    className={
                      line.level === 'error'
                        ? 'text-danger-400'
                        : line.level === 'warn'
                          ? 'text-amber-400'
                          : line.level === 'success'
                            ? 'text-mint-400'
                            : 'text-ink-300'
                    }
                  >
                    {line.text}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </Accordion>
  );
}
