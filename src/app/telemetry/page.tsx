'use client';

import { useEffect, useMemo, useState, type ReactNode } from 'react';

import { BarChart, Donut, LineChart, Sparkline } from '@/components/charts';
import type { Series } from '@/components/charts';
import { PageHeader } from '@/components/console/PageHeader';
import { PageSkeleton } from '@/components/console/PageSkeleton';
import { Icon } from '@/components/icons';
import { ModeTag } from '@/components/modeTag';
import { Badge, Button, Callout, EmptyState, Panel, Spinner } from '@/components/ui';
import { apiFetch, relativeTime, usd, useApi } from '@/lib/client/api';
import type {
  DashboardPayload,
  ResourceTelemetry,
  TelemetrySample,
  Worker,
} from '@/lib/types';
import { isEndedRental } from '@/lib/workers';

/**
 * Telemetry.
 *
 * The marketplace says what a machine has. The rig list says what the miner
 * is earning. Neither says what the machine is *doing* - how hard the GPU is
 * working, how much of its memory is in use, how much of the box is still
 * free for something else.
 *
 * These readings come from the rented machine itself, taken on the SSH
 * session the console already opens for every live rental on every
 * monitoring cycle, so they are as fresh as the rest of the console and cost
 * no extra connection.
 *
 * Every visual on this page answers the same question - **how much is free**.
 * A ring or a bar is filled with the capacity that is *available*, so a full
 * bar is spare capacity and an empty one is a machine with nothing left.
 */

/** Chart colours come from CSS variables, so they follow the theme. */
const ACCENT = 'rgb(var(--chart-accent))';
const MINT = 'rgb(var(--chart-revenue))';
const AMBER = 'rgb(var(--amber-500))';
const VIOLET = 'rgb(var(--violet-500))';

interface Rig {
  alias: string;
  orderId: number;
  label: string;
  pricePerDayUsd: number;
  mode: 'pplns' | 'solo' | 'qli';
  status: Worker['status'];
  telemetry: ResourceTelemetry;
  history: TelemetrySample[];
  hashRate?: number;
  hashRatePeak?: number;
  solPerHour?: number;
  solutions?: number;
  lastActivityAt?: number;
  country?: string;
  gpuEnergyKwh?: number;
  gpuEnergyObservedHours?: number;
}

function ElectricityRate({ country, savedRate, onSaved }: {
  country: string;
  savedRate?: number;
  onSaved: () => Promise<void>;
}) {
  const [draft, setDraft] = useState(savedRate?.toString() ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setDraft(savedRate?.toString() ?? ''), [savedRate]);

  async function save() {
    const value = draft.trim() === '' ? null : Number(draft);
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > 10)) {
      setError('Enter a rate from 0 to 10 USD/kWh.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch('/api/telemetry/electricity', {
        method: 'PATCH', json: { country, usdPerKwh: value },
      });
      await onSaved();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="rounded-lg border border-ink-800 p-3">
      <label htmlFor={`electricity-${country}`} className="block text-[11px] font-medium text-ink-300">
        {country} electricity rate · USD/kWh
      </label>
      <div className="mt-1.5 flex gap-2">
        <input id={`electricity-${country}`} type="number" min="0" max="10" step="0.001"
          value={draft} onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') void save(); }}
          placeholder="Enter host rate" className="min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-950 px-2.5 py-1.5 text-[12px] text-ink-100" />
        <Button onClick={() => void save()} disabled={saving}>{saving ? 'Saving' : 'Save'}</Button>
      </div>
      {error ? <p className="mt-1 text-[11px] text-rose-400">{error}</p> : null}
    </div>
  );
}

type RigHealth = 'healthy' | 'idle' | 'throttled' | 'stale' | 'attention';

function rigHealth(rig: Rig): RigHealth {
  const age = Date.now() - rig.telemetry.at;
  if (age > 5 * 60_000) return 'stale';
  if (rig.telemetry.cpu?.throttledPct !== undefined && rig.telemetry.cpu.throttledPct >= 5) {
    return 'throttled';
  }
  if (rig.telemetry.gpus.length === 0) return 'attention';
  const gpuUsed = average(rig.telemetry.gpus.map((gpu) => gpu.utilisationPct));
  if (gpuUsed !== undefined && gpuUsed < 20) return 'idle';
  if (rig.hashRate === undefined && rig.solPerHour === undefined) return 'attention';
  return 'healthy';
}

const HEALTH_LABEL: Record<RigHealth, string> = {
  healthy: 'Healthy',
  idle: 'GPU idle',
  throttled: 'CPU throttled',
  stale: 'Reading stale',
  attention: 'Needs attention',
};

const HEALTH_TONE: Record<RigHealth, 'positive' | 'warning' | 'negative' | 'neutral'> = {
  healthy: 'positive',
  idle: 'warning',
  throttled: 'warning',
  stale: 'negative',
  attention: 'negative',
};

/** Megabytes to gigabytes, one decimal. */
function gb(mb: number): string {
  return (mb / 1024).toFixed(1);
}

/** The average of the numbers that were actually reported. */
function average(values: Array<number | undefined>): number | undefined {
  const reported = values.filter((value): value is number => value !== undefined);
  if (reported.length === 0) return undefined;
  return reported.reduce((total, value) => total + value, 0) / reported.length;
}

function totalGpuPower(telemetry: ResourceTelemetry): number | undefined {
  if (!telemetry.gpus.length || telemetry.gpus.some((gpu) => gpu.powerW === undefined)) return undefined;
  return telemetry.gpus.reduce((total, gpu) => total + (gpu.powerW ?? 0), 0);
}

/** A share of a whole, as a percentage. */
function percent(part: number, whole: number): number | undefined {
  if (!whole) return undefined;
  return (part / whole) * 100;
}

/**
 * A ring showing one share of a whole.
 *
 * The fill is the capacity that is **free**, and the number in the middle is
 * the same share, so the ring and the figure always agree.
 */
function Gauge({
  label,
  freePct,
  value,
  footnote,
  color,
}: {
  label: string;
  /** The free share, from 0 to 100. */
  freePct?: number;
  /** What the number in the middle says. */
  value: string;
  footnote: string;
  color: string;
}) {
  const free = freePct === undefined ? undefined : Math.max(0, Math.min(100, freePct));
  // Plenty of headroom reads mint; a machine with nothing left reads amber.
  const ring = free === undefined ? 'rgb(var(--ink-700))' : free < 10 ? AMBER : color;
  return (
    <div className="flex flex-1 flex-col items-center gap-2 px-3 py-4">
      <Donut value={(free ?? 0) / 100} size={116} thickness={12} color={ring}>
        <div className="text-center">
          <p className="tabular text-[21px] font-bold leading-none text-ink-50">{value}</p>
          <p className="mt-1 text-[9.5px] uppercase tracking-wider text-ink-400">free</p>
        </div>
      </Donut>
      <p className="text-center text-[12.5px] font-medium text-ink-200">{label}</p>
      <p className="text-center text-[11px] leading-snug text-ink-500">{footnote}</p>
    </div>
  );
}

/**
 * A bar showing how much of a resource is still free.
 *
 * The fill is the free share. A bar with no fill is a machine that is fully
 * busy, which is exactly what the operator wants to see at a glance.
 */
function FreeBar({
  label,
  freePct,
  right,
  note,
}: {
  label: string;
  /** The free share, from 0 to 100. */
  freePct?: number;
  right: ReactNode;
  note?: string;
}) {
  const free = freePct === undefined ? undefined : Math.max(0, Math.min(100, freePct));
  const fill = free === undefined ? 'bg-ink-700' : free < 10 ? 'bg-amber-500' : 'bg-mint-500';
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[10.5px] uppercase tracking-wider text-ink-400">{label}</span>
        <span className="tabular text-[12.5px] font-medium text-ink-100">{right}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-ink-800">
        <div className={`h-full rounded-full ${fill}`} style={{ width: `${free ?? 0}%` }} />
      </div>
      {note ? <p className="mt-0.5 text-[11px] text-ink-500">{note}</p> : null}
    </div>
  );
}

export default function TelemetryPage() {
  const { data, error, loading, refreshing, reload } = useApi<DashboardPayload>(
    '/api/dashboard',
    { intervalMs: 15_000 },
  );
  const electricity = useApi<{ rates: Record<string, number> }>('/api/telemetry/electricity');

  /**
   * The rigs that are still rented and have reported in.
   *
   * A rental that has ended is history: its machine is gone and its reading
   * is a snapshot of a box nobody holds any more.
   */
  const rigs = useMemo<Rig[]>(() => {
    const out: Rig[] = [];
    for (const view of data?.sessions ?? []) {
      if (isEndedRental(view.session.status)) continue;
      const worker = view.worker;
      if (!worker?.telemetry) continue;
      out.push({
        alias: worker.alias,
        orderId: view.session.id,
        label: view.session.label,
        pricePerDayUsd: view.session.pricePerDayUsd,
        mode: worker.mode,
        status: worker.status,
        telemetry: worker.telemetry,
        history: worker.telemetryHistory ?? [],
        hashRate: worker.hashRate,
        hashRatePeak: worker.hashRatePeak,
        solPerHour: worker.solPerHour,
        solutions: worker.solutions,
        lastActivityAt: worker.lastActivityAt,
        country: view.session.specs?.net?.cc?.toUpperCase(),
        gpuEnergyKwh: worker.gpuEnergyKwh,
        gpuEnergyObservedHours: worker.gpuEnergyObservedHours,
      });
    }
    return out;
  }, [data]);
  const countries = [...new Set(rigs.map((rig) => rig.country).filter((country): country is string => Boolean(country)))].sort();

  /** The fleet's capacity, and how much of it is free. */
  const fleet = useMemo(() => {
    let gpus = 0;
    let gpuMeasured = 0;
    let gpuBusy = 0;
    let gpuIdle = 0;
    let vramTotal = 0;
    let vramUsed = 0;
    let cpuCores = 0;
    let cpuBusy = 0;
    let cpuMeasured = 0;
    let cpuLimitCores = 0;
    let ramTotal = 0;
    let ramAvailable = 0;

    for (const rig of rigs) {
      const t = rig.telemetry;
      for (const gpu of t.gpus) {
        gpus += 1;
        if (gpu.utilisationPct !== undefined) {
          gpuMeasured += 1;
          gpuBusy += gpu.utilisationPct;
          if (gpu.utilisationPct < 20) gpuIdle += 1;
        }
        vramTotal += gpu.memoryTotalMb ?? 0;
        vramUsed += gpu.memoryUsedMb ?? 0;
      }
      if (t.cpu) {
        cpuCores += t.cpu.cores;
        if (t.cpu.limitCores) cpuLimitCores += t.cpu.limitCores;
        if (t.cpu.machineUsagePct !== undefined) {
          cpuMeasured += 1;
          cpuBusy += t.cpu.machineUsagePct;
        }
      }
      if (t.memory) {
        ramTotal += t.memory.totalMb;
        ramAvailable += t.memory.availableMb;
      }
    }

    const gpuUsage = gpuMeasured > 0 ? gpuBusy / gpuMeasured : undefined;
    const cpuUsage = cpuMeasured > 0 ? cpuBusy / cpuMeasured : undefined;

    return {
      gpus,
      idleGpus: gpuIdle,
      gpuUsage,
      gpuFreePct: gpuUsage === undefined ? undefined : Math.max(0, 100 - gpuUsage),
      vramTotalMb: vramTotal,
      vramFreeMb: Math.max(0, vramTotal - vramUsed),
      vramFreePct: percent(Math.max(0, vramTotal - vramUsed), vramTotal),
      cpuCores,
      cpuLimitCores,
      cpuUsage,
      cpuFreePct: cpuUsage === undefined ? undefined : Math.max(0, 100 - cpuUsage),
      cpuFreeCores: cpuUsage === undefined ? undefined : (cpuCores * (100 - cpuUsage)) / 100,
      ramTotalMb: ramTotal,
      ramFreeMb: ramAvailable,
      ramFreePct: percent(ramAvailable, ramTotal),
    };
  }, [rigs]);

  /**
   * The fleet's trend line.
   *
   * Every rig is sampled inside the same cycle, so the samples are bucketed by
   * the minute and averaged across the machines. A rig that missed a reading
   * carries its last value forward, so one gap does not break the line.
   */
  const trend = useMemo(() => {
    const buckets = new Map<number, { t: number; gpu: number[]; cpu: number[]; ram: number[] }>();
    for (const rig of rigs) {
      for (const sample of rig.history) {
        const key = Math.floor(sample.t / 60_000) * 60_000;
        const bucket = buckets.get(key) ?? { t: key, gpu: [], cpu: [], ram: [] };
        if (sample.gpuPct !== undefined) bucket.gpu.push(sample.gpuPct);
        if (sample.cpuPct !== undefined) bucket.cpu.push(sample.cpuPct);
        if (sample.ramPct !== undefined) bucket.ram.push(sample.ramPct);
        buckets.set(key, bucket);
      }
    }

    const mean = (values: number[]) =>
      values.length > 0 ? values.reduce((total, value) => total + value, 0) / values.length : undefined;

    const points = [...buckets.values()].sort((a, b) => a.t - b.t);
    const gpu: number[] = [];
    const cpu: number[] = [];
    const ram: number[] = [];
    const labels: string[] = [];
    let lastGpu: number | undefined;
    let lastCpu: number | undefined;
    let lastRam: number | undefined;

    for (const point of points) {
      lastGpu = mean(point.gpu) ?? lastGpu;
      lastCpu = mean(point.cpu) ?? lastCpu;
      lastRam = mean(point.ram) ?? lastRam;
      if (lastGpu === undefined && lastCpu === undefined && lastRam === undefined) continue;
      gpu.push(lastGpu ?? 0);
      cpu.push(lastCpu ?? 0);
      ram.push(lastRam ?? 0);
      labels.push(
        new Date(point.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      );
    }

    return { gpu, cpu, ram, labels };
  }, [rigs]);

  const trendSeries: Series[] = [
    { key: 'gpu', label: 'GPU compute', color: ACCENT, values: trend.gpu },
    { key: 'cpu', label: 'CPU', color: AMBER, values: trend.cpu },
    { key: 'ram', label: 'RAM', color: VIOLET, values: trend.ram },
  ];

  /** Each rig's GPU load, busiest first, so an idle card is easy to spot. */
  const gpuByRig = useMemo(() => {
    return rigs
      .map((rig) => {
        const used = average(rig.telemetry.gpus.map((gpu) => gpu.utilisationPct));
        return {
          label: rig.alias,
          value: used ?? 0,
          color: used !== undefined && used < 20 ? AMBER : MINT,
        };
      })
      .sort((a, b) => b.value - a.value);
  }, [rigs]);

  const lastSample = rigs.reduce<number>(
    (latest, rig) => Math.max(latest, rig.telemetry.at),
    0,
  );

  const health = useMemo(() => {
    const counts: Record<RigHealth, number> = {
      healthy: 0,
      idle: 0,
      throttled: 0,
      stale: 0,
      attention: 0,
    };
    for (const rig of rigs) counts[rigHealth(rig)] += 1;
    return counts;
  }, [rigs]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Telemetry"
        subtitle="What the rented machines are doing with their CPU, memory and GPUs right now."
        live={rigs.length > 0}
        meta={
          <span className="flex items-center gap-2 text-[11.5px] text-ink-400">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  rigs.length > 0 ? 'bg-mint-500' : 'bg-ink-600'
                }`}
              />
              Last reading:{' '}
              {lastSample ? relativeTime(lastSample) : 'waiting for the first cycle'}
            </span>
            <button
              type="button"
              onClick={() => void reload()}
              disabled={loading || refreshing}
              className="rounded-lg border border-ink-700 px-2.5 py-1 text-[12px] font-medium text-ink-300 hover:border-ink-600 hover:text-ink-100 disabled:opacity-50"
            >
              {loading || refreshing ? <Spinner /> : null}
              Refresh
            </button>
          </span>
        }
      />

      <Panel title="Aigarth Cloud network" icon="globe" eyebrow="coming soon" bodyClassName="p-5">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[13px] font-medium text-ink-100">See compute across the network</p>
            <p className="mt-1 max-w-[68ch] text-[12px] leading-relaxed text-ink-400">
              A future connection will show the combined GPU, memory, and compute resources shared by participating users. This page currently shows only your own rentals.
            </p>
          </div>
          <Button disabled aria-describedby="cloud-network-status" className="shrink-0 whitespace-nowrap">
            <Icon name="link" size={15} /> Connect to cloud network
          </Button>
        </div>
        <p id="cloud-network-status" className="mt-3 text-[11px] font-medium text-accent-300">Coming soon · network access is not available yet</p>
      </Panel>

      {error ? (
        <Callout tone="danger" title="Could not load the telemetry">
          {error}
        </Callout>
      ) : null}

      {loading && !data ? (
        <PageSkeleton header={false} tiles={4} layout="cards" side={false} />
      ) : null}

      {data && rigs.length === 0 ? (
        <Panel title="No readings yet" icon="activity">
          <EmptyState
            title="Nothing to report"
            description="The console reads each rented machine during its monitoring cycle. The first readings arrive as soon as a cycle has run with a live rental on it."
          />
        </Panel>
      ) : null}

      {rigs.length > 0 ? (
        <>
          <Panel title="Fleet health" icon="activity" eyebrow="operator view" bodyClassName="p-4">
            <div className="grid gap-3 sm:grid-cols-5">
              {(Object.keys(HEALTH_LABEL) as RigHealth[]).map((kind) => (
                <div key={kind} className="rounded-xl border border-ink-800 bg-ink-950/40 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] uppercase tracking-wider text-ink-500">
                      {HEALTH_LABEL[kind]}
                    </span>
                    <Badge tone={HEALTH_TONE[kind]}>{health[kind]}</Badge>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11.5px] text-ink-500">
              Idle means the GPU is below 20%. Stale means the last reading is more than five minutes old.
            </p>
          </Panel>

          {/* How much of the fleet is free. */}
          <Panel
            title="Fleet capacity"
            icon="activity"
            bodyClassName="p-0"
            eyebrow={`${rigs.length} machine${rigs.length === 1 ? '' : 's'}`}
          >
            <div className="flex flex-col divide-y divide-ink-800 sm:flex-row sm:divide-x sm:divide-y-0">
              <Gauge
                label="GPU compute"
                freePct={fleet.gpuFreePct}
                value={fleet.gpuFreePct === undefined ? '-' : `${Math.round(fleet.gpuFreePct)}%`}
                footnote={`${fleet.gpus} card${fleet.gpus === 1 ? '' : 's'}${
                  fleet.idleGpus > 0 ? ` · ${fleet.idleGpus} idle` : ''
                }`}
                color={MINT}
              />
              <Gauge
                label="VRAM"
                freePct={fleet.vramFreePct}
                value={`${gb(fleet.vramFreeMb)} GB`}
                footnote={`of ${gb(fleet.vramTotalMb)} GB on the cards`}
                color={VIOLET}
              />
              <Gauge
                label="CPU"
                freePct={fleet.cpuFreePct}
                value={`${Math.round(fleet.cpuFreeCores ?? 0)} cores`}
                footnote={`of ${fleet.cpuCores} cores${
                  fleet.cpuLimitCores > 0 && fleet.cpuLimitCores < fleet.cpuCores
                    ? ` · capped to ${fleet.cpuLimitCores}`
                    : ''
                }`}
                color={AMBER}
              />
              <Gauge
                label="RAM"
                freePct={fleet.ramFreePct}
                value={`${gb(fleet.ramFreeMb)} GB`}
                footnote={`of ${gb(fleet.ramTotalMb)} GB on the machines`}
                color={ACCENT}
              />
            </div>
          </Panel>

          <Panel title="GPU temperature and energy" icon="activity" eyebrow="measured at the rentals">
            <div className="grid gap-3 sm:grid-cols-3">
              <div><p className="text-[11px] text-ink-500">Reported GPU power now</p><p className="tabular mt-1 text-xl font-semibold text-ink-100">
                {rigs.some((rig) => totalGpuPower(rig.telemetry) !== undefined)
                  ? `${Math.round(rigs.reduce((sum, rig) => sum + (totalGpuPower(rig.telemetry) ?? 0), 0))} W`
                  : 'Not reported'}
              </p></div>
              <div><p className="text-[11px] text-ink-500">Measured GPU energy</p><p className="tabular mt-1 text-xl font-semibold text-ink-100">
                {rigs.reduce((sum, rig) => sum + (rig.gpuEnergyKwh ?? 0), 0).toFixed(3)} kWh
              </p></div>
              <div><p className="text-[11px] text-ink-500">Estimated GPU electricity cost</p><p className="tabular mt-1 text-xl font-semibold text-ink-100">
                {rigs.every((rig) => rig.gpuEnergyKwh === undefined || (rig.country && electricity.data?.rates[rig.country] !== undefined))
                  ? usd(rigs.reduce((sum, rig) => sum + (rig.gpuEnergyKwh ?? 0) * (rig.country ? electricity.data?.rates[rig.country] ?? 0 : 0), 0))
                  : 'Set all rates'}
              </p></div>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
              Energy starts accumulating from the first two power readings and excludes gaps over 10 minutes. NVIDIA reports GPU board power only; CPU, memory, cooling and power supply losses are not measured. Clore rental charges are separate. Enter the host&apos;s actual electricity rate for a cost estimate.
            </p>
            {countries.length ? <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {countries.map((country) => <ElectricityRate key={country} country={country}
                savedRate={electricity.data?.rates[country]} onSaved={electricity.reload} />)}
            </div> : <p className="mt-2 text-[11px] text-ink-500">Rental country unavailable; an electricity rate cannot be assigned.</p>}
          </Panel>

          {/* The fleet over time, and the one rig that is sitting idle. */}
          <div className="grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Panel
              title="Fleet utilisation over time"
              icon="analytics"
              eyebrow="every monitoring cycle"
            >
              {trend.labels.length < 2 ? (
                <p className="py-10 text-center text-[13px] text-ink-500">
                  Collecting readings. The trend appears after the next cycle.
                </p>
              ) : (
                <LineChart
                  series={trendSeries}
                  labels={trend.labels}
                  height={230}
                  formatValue={(value) => `${Math.round(value)}%`}
                  gradient
                />
              )}
            </Panel>

            <Panel title="GPU load by rig" icon="chip" eyebrow="busiest first">
              <BarChart
                data={gpuByRig}
                formatValue={(value) => `${Math.round(value)}%`}
              />
              <p className="mt-3 text-[11.5px] leading-relaxed text-ink-500">
                A card under 20% is spare capacity. The number is the share of the
                card&apos;s compute that is in use.
              </p>
            </Panel>
          </div>

          {/* One card per machine. */}
          <Panel
            title="Per machine"
            icon="server"
            bodyClassName="p-4"
            eyebrow={`${rigs.length} live rental${rigs.length === 1 ? '' : 's'}`}
          >
            <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
              {rigs.map((rig) => {
                const t = rig.telemetry;
                const gpu = t.gpus[0];
                const gpuUsed = average(t.gpus.map((card) => card.utilisationPct));
                const gpuFree = gpuUsed === undefined ? undefined : 100 - gpuUsed;
                const vramTotal = t.gpus.reduce((sum, card) => sum + (card.memoryTotalMb ?? 0), 0);
                const vramUsed = t.gpus.reduce((sum, card) => sum + (card.memoryUsedMb ?? 0), 0);
                const vramFree = percent(Math.max(0, vramTotal - vramUsed), vramTotal);
                const cpuUsed = t.cpu?.machineUsagePct;
                const cpuFree = cpuUsed === undefined ? undefined : 100 - cpuUsed;
                const capped =
                  t.cpu?.limitCores !== undefined &&
                  t.cpu.limitCores > 0 &&
                  t.cpu.limitCores < t.cpu.cores;
                const freeCores =
                  t.cpu && cpuFree !== undefined
                    ? Math.round((t.cpu.cores * cpuFree) / 100)
                    : undefined;
                const ramFree = t.memory
                  ? percent(t.memory.availableMb, t.memory.totalMb)
                  : undefined;
                const spark = rig.history
                  .map((sample) => sample.gpuPct)
                  .filter((value): value is number => value !== undefined);
                const idle = gpuUsed !== undefined && gpuUsed < 20;
                const status = rigHealth(rig);
                const diskUsedPct = t.disk?.totalMb
                  ? (t.disk.usedMb / t.disk.totalMb) * 100
                  : undefined;
                const gpuPowerW = totalGpuPower(t);
                const hottestGpuC = t.gpus.length
                  ? Math.max(...t.gpus.map((card) => card.temperatureC ?? Number.NEGATIVE_INFINITY))
                  : Number.NEGATIVE_INFINITY;
                const rate = rig.country ? electricity.data?.rates[rig.country] : undefined;
                const temperatureHistory = rig.history.map((sample) => sample.gpuTempC)
                  .filter((value): value is number => value !== undefined);
                const powerHistory = rig.history.map((sample) => sample.gpuPowerW)
                  .filter((value): value is number => value !== undefined);

                return (
                  <div key={rig.orderId} className="panel p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-semibold text-ink-100">
                            {rig.alias}
                          </span>
                          <ModeTag mode={rig.mode} />
                        </div>
                        <p className="mt-0.5 truncate text-[11.5px] text-ink-400">
                          {rig.label} · {usd(rig.pricePerDayUsd)}/day
                        </p>
                      </div>
                      <Badge tone={HEALTH_TONE[status]} className="shrink-0 whitespace-nowrap">
                        {HEALTH_LABEL[status]}
                      </Badge>
                    </div>

                    <div className="mt-3 flex items-baseline justify-between gap-3">
                      <p className="truncate text-[12.5px] font-medium text-ink-200">
                        {gpu ? gpu.name : 'no GPU reported'}
                      </p>
                      {Number.isFinite(hottestGpuC) || gpuPowerW !== undefined ? (
                        <p className="tabular shrink-0 text-[11.5px] text-ink-400">
                          {Number.isFinite(hottestGpuC) ? `${hottestGpuC}°C max` : 'Temperature unavailable'}
                          {gpuPowerW !== undefined ? ` · ${gpuPowerW.toFixed(1)} W GPU` : ''}
                        </p>
                      ) : null}
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-ink-800 bg-ink-950/40 p-2.5 text-[11px]">
                      <div><p className="text-ink-500">GPU energy measured</p><p className="tabular mt-0.5 text-ink-100">{(rig.gpuEnergyKwh ?? 0).toFixed(3)} kWh</p></div>
                      <div><p className="text-ink-500">Electricity estimate</p><p className="tabular mt-0.5 text-ink-100">{rate === undefined ? 'Set country rate' : usd((rig.gpuEnergyKwh ?? 0) * rate)}</p></div>
                      <div><p className="text-ink-500">At current GPU draw</p><p className="tabular mt-0.5 text-ink-100">{gpuPowerW === undefined ? 'Not reported' : `${(gpuPowerW * 24 / 1000).toFixed(2)} kWh/day`}</p></div>
                      <div><p className="text-ink-500">GPU cost at current draw</p><p className="tabular mt-0.5 text-ink-100">{gpuPowerW === undefined || rate === undefined ? 'Unavailable' : `${usd(gpuPowerW * 24 / 1000 * rate)}/day`}</p></div>
                    </div>
                    <p className="mt-1 text-[10px] text-ink-500">{rig.country ?? 'Country unknown'} · {rig.gpuEnergyObservedHours?.toFixed(2) ?? '0.00'} h of measured GPU power</p>
                    {t.gpus.length > 1 ? <p className="mt-1 text-[10px] text-ink-500">{t.gpus.map((card) => `GPU ${card.index}: ${card.temperatureC ?? '—'}°C, ${card.powerW ?? '—'} W`).join(' · ')}</p> : null}
                    {temperatureHistory.length > 1 || powerHistory.length > 1 ? <div className="mt-2 grid grid-cols-2 gap-2">
                      <div>{temperatureHistory.length > 1 ? <Sparkline values={temperatureHistory} color={AMBER} height={32} /> : null}<p className="text-[10px] text-ink-500">Hottest GPU · °C</p></div>
                      <div>{powerHistory.length > 1 ? <Sparkline values={powerHistory} color={VIOLET} height={32} /> : null}<p className="text-[10px] text-ink-500">All GPUs · W</p></div>
                    </div> : null}

                    <div className="mt-3 space-y-2.5">
                      <FreeBar
                        label="GPU compute"
                        freePct={gpuFree}
                        right={
                          gpuUsed === undefined ? (
                            '-'
                          ) : (
                            <span className={idle ? 'text-amber-400' : undefined}>
                              {Math.round(gpuFree ?? 0)}% free
                              {idle ? ' · idle' : ''}
                            </span>
                          )
                        }
                        note={
                          gpuUsed === undefined
                            ? undefined
                            : `${Math.round(gpuUsed)}% of the card's compute in use`
                        }
                      />
                      <FreeBar
                        label="VRAM"
                        freePct={vramFree}
                        right={
                          vramTotal ? (
                            <>
                              {gb(Math.max(0, vramTotal - vramUsed))} / {gb(vramTotal)} GB free
                            </>
                          ) : (
                            '-'
                          )
                        }
                      />
                      <FreeBar
                        label="CPU"
                        freePct={cpuFree}
                        right={
                          freeCores === undefined ? (
                            '-'
                          ) : (
                            <>
                              {freeCores} of {t.cpu?.cores} cores free
                            </>
                          )
                        }
                        note={
                          t.cpu?.containerUsagePct === undefined
                            ? undefined
                            : `${
                                t.cpu.containerUsagePct >= 100
                                  ? 'our container is at its CPU allowance'
                                  : `our container is using ${Math.round(t.cpu.containerUsagePct)}% of its allowance`
                              }${capped ? ` · capped to ${t.cpu?.limitCores} cores` : ''}`
                        }
                      />
                      <FreeBar
                        label="RAM"
                        freePct={ramFree}
                        right={
                          t.memory ? (
                            <>
                              {gb(t.memory.availableMb)} GB free on the host
                            </>
                          ) : (
                            '-'
                          )
                        }
                        note={
                          t.memory ? `this container is using ${gb(t.memory.usedMb)} GB` : undefined
                        }
                      />
                      <FreeBar
                        label="Disk"
                        freePct={diskUsedPct === undefined ? undefined : 100 - diskUsedPct}
                        right={
                          t.disk ? `${gb(Math.max(0, t.disk.totalMb - t.disk.usedMb))} GB free` : '-'
                        }
                      />
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-2 border-t border-ink-800 pt-3">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink-500">Hash rate</p>
                        <p className="tabular mt-0.5 text-[12.5px] text-ink-200">
                          {rig.hashRate ? `${Math.round(rig.hashRate).toLocaleString()} H/s` : 'no rate'}
                          {rig.hashRatePeak && rig.hashRate && rig.hashRate < rig.hashRatePeak * 0.6 ? (
                            <span className="ml-1 text-amber-400">below peak</span>
                          ) : null}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-ink-500">Pool rate</p>
                        <p className="tabular mt-0.5 text-[12.5px] text-ink-200">
                          {rig.solPerHour !== undefined ? `${rig.solPerHour.toFixed(1)} SOL/h` : 'no shares'}
                        </p>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[10.5px] text-ink-500">
                      <span>Reading {relativeTime(t.at)}</span>
                      {rig.lastActivityAt ? <span>Activity {relativeTime(rig.lastActivityAt)}</span> : null}
                      {t.cpu?.throttledPct !== undefined ? (
                        <span className={t.cpu.throttledPct >= 5 ? 'text-amber-400' : undefined}>
                          {t.cpu.throttledPct.toFixed(1)}% periods throttled
                        </span>
                      ) : null}
                    </div>

                    {spark.length > 1 ? (
                      <div className="mt-3 border-t border-ink-800 pt-2.5">
                        <Sparkline
                          values={spark}
                          color={idle ? AMBER : ACCENT}
                          height={34}
                          fill
                        />
                        <p className="mt-1 text-[10.5px] text-ink-500">
                          GPU load, last {spark.length} reading{spark.length === 1 ? '' : 's'}
                        </p>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </Panel>

          <p className="px-1 text-[11.5px] leading-relaxed text-ink-500">
            Every ring and bar is filled with the capacity that is <strong>free</strong>, so
            an empty bar is a machine with nothing left and a full one is spare capacity.
            CPU load is the machine&apos;s own utilisation, so it includes anything else
            running on the box. The readings are taken by the monitoring cycle over the same
            SSH connection it uses to check the miner, so they are as fresh as the rest of
            the console.
          </p>
        </>
      ) : null}
    </div>
  );
}
