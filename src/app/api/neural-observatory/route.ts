import { jsonOk, withErrorHandling } from '@/lib/api';
import { ensureEngineStarted } from '@/lib/engine';
import { buildDashboard } from '@/lib/services/dashboard';
import { readState } from '@/lib/store';

export const dynamic = 'force-dynamic';

const QUBIC_RPC = 'https://rpc.qubic.org/v1/status';
const BRAIN_WATCH = 'https://qubic.church/bpp9000/brains';
const ANN_EXPLORER = 'https://annexplorer.jetskipool.ai/';

interface QubicStatusResponse {
  lastProcessedTick?: { tickNumber?: number; epoch?: number };
  lastProcessedTicksPerEpoch?: Record<string, number>;
  skippedTicks?: Array<{ startTick?: number; endTick?: number }>;
}

async function readQubicStatus(): Promise<{
  available: boolean;
  epoch?: number;
  tick?: number;
  ticksThisEpoch?: number;
  skippedIntervals?: number;
  source: string;
  reason?: string;
}> {
  try {
    const response = await fetch(QUBIC_RPC, {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) throw new Error(`RPC returned HTTP ${response.status}`);
    const body = (await response.json()) as QubicStatusResponse;
    const tick = body.lastProcessedTick?.tickNumber;
    const epoch = body.lastProcessedTick?.epoch;
    const previousEpochTick = epoch === undefined ? undefined : body.lastProcessedTicksPerEpoch?.[String(epoch - 1)];
    return {
      available: typeof tick === 'number' && typeof epoch === 'number',
      epoch,
      tick,
      ticksThisEpoch: typeof tick === 'number' && typeof previousEpochTick === 'number' ? tick - previousEpochTick : undefined,
      skippedIntervals: body.skippedTicks?.length,
      source: QUBIC_RPC,
    };
  } catch (error) {
    return { available: false, source: QUBIC_RPC, reason: (error as Error).message };
  }
}

/**
 * Read-only observatory feed. The console has trustworthy machine telemetry,
 * pool counters, events and fleet snapshots already persisted in SQLite.
 * Genome/mutation fields are deliberately null until a verified ANN source is
 * configured; the browser must never turn a public example into a live claim.
 */
export const GET = withErrorHandling(async () => {
  ensureEngineStarted();
  const dashboard = buildDashboard();
  const state = readState();
  const network = await readQubicStatus();
  const now = Date.now();

  return jsonOk({
    generatedAt: now,
    persistence: {
      engine: 'SQLite',
      telemetry: 'workers.telemetry + workers.telemetryHistory',
      replay: 'snapshots + events',
      genomes: 'external published sources linked; no local genome loaded',
    },
    sources: [
      { id: 'fleet', label: 'Clore rentals / SSH telemetry', status: 'observed', detail: 'CPU, cgroup, GPU, uptime and miner state are collected by the existing engine.' },
      { id: 'pool', label: 'Jetski pool counters', status: 'observed', detail: 'SOL, counted solutions, trainer and reward-rate data come from the existing pool client.' },
      { id: 'events', label: 'Engine event log', status: 'observed', detail: `${dashboard.events.length} persisted events available for replay.` },
      { id: 'network', label: 'Qubic public RPC', status: network.available ? 'observed' : 'unavailable', detail: network.available ? `Epoch ${network.epoch}, tick ${network.tick}, ${network.skippedIntervals ?? 0} skipped intervals.` : `Network status unavailable: ${network.reason ?? 'no response'}.` },
      { id: 'genome', label: 'Published BPP-9000 brain', status: 'reconstructed', detail: 'Published brains and verified scores are available through the public ANN Explorer / Brain Watch, but are not asserted to be running on a rental.' },
      { id: 'predictions', label: 'Candidate prediction stream', status: 'unavailable', detail: 'The current Jetski logs expose throughput and solution counters, not per-tick UP/DOWN/UNKNOWN outputs. Optional parser instrumentation is ready for a miner build that emits candidate records.' },
      { id: 'mutation', label: 'Intermediate mutation telemetry', status: 'unavailable', detail: 'The Jetski binary does not expose parent/child mutation events in the current miner logs.' },
    ],
    fleet: dashboard.sessions.map((view) => ({
      orderId: view.session.id,
      label: view.session.label,
      status: view.session.status,
      priceUsdPerDay: view.session.pricePerDayUsd,
      startedAt: view.session.termStart ?? view.session.createdAt,
      worker: view.worker
        ? {
            id: view.worker.id,
            status: view.worker.status,
            mode: view.worker.mode,
            threads: view.worker.threads,
            hashRate: view.worker.hashRate,
            hashRatePeak: view.worker.hashRatePeak,
            poolSol: view.worker.poolSol,
            poolIts: view.worker.poolIts,
            solPerHour: view.worker.solPerHour,
            solutions: view.worker.solutions,
            activityConfirmed: view.worker.activityConfirmed,
            poolTrainer: view.worker.poolTrainer,
            telemetry: view.worker.telemetry,
            telemetryHistory: view.worker.telemetryHistory,
          }
        : undefined,
    })),
    pool: dashboard.pool,
    network,
    publishedSources: { brainWatch: BRAIN_WATCH, annExplorer: ANN_EXPLORER, rpc: QUBIC_RPC },
    totals: dashboard.totals,
    events: dashboard.events.slice(0, 80),
    snapshots: state.snapshots.slice(-240),
    genome: null,
    scoreHistory: [],
    replay: { available: state.events.length > 0, points: Math.min(state.events.length, 80), note: 'Replay is limited to observed engine events until verified genomes and scores are available.' },
  });
});
