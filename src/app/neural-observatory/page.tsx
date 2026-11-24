'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { PageHeader } from '@/components/console/PageHeader';
import { Badge, Callout, Panel, Spinner } from '@/components/ui';
import { useApi } from '@/lib/client/api';
import { replayGenome, type PredictionValue } from '@/lib/miner/predictions';

type Telemetry = {
  at: number;
  cpu?: { machineUsagePct?: number; containerUsagePct?: number; cores: number; limitCores?: number; model?: string; throttledPct?: number };
  gpus: Array<{ name: string; utilisationPct?: number; temperatureC?: number }>;
};
type FleetItem = {
  orderId: number; label: string; status: string; priceUsdPerDay?: number; startedAt?: number;
  worker?: { status: string; mode: string; threads?: number; hashRate?: number; poolSol?: number; poolIts?: number; solPerHour?: number; solutions?: number; activityConfirmed?: boolean; poolTrainer?: string; telemetry?: Telemetry; telemetryHistory?: Array<{ t: number; cpuPct?: number }> };
};
type ObservatoryPayload = {
  generatedAt: number; sources: Array<{ id: string; label: string; status: 'observed' | 'unavailable' | 'reconstructed'; detail: string }>;
  fleet: FleetItem[]; pool: { epoch?: number; qubicPriceUsd?: number; rewardUpdatedAt?: number; rewardSource?: string; epochProgress?: number; walletEstimatedGainsUsd?: number; }; network: { available: boolean; epoch?: number; tick?: number; ticksThisEpoch?: number; skippedIntervals?: number; source: string; reason?: string }; publishedSources: { brainWatch: string; annExplorer: string; rpc: string }; totals: { activeRentals: number; runningWorkers: number; costUsdPerDay: number; solPerHour: number; solEarned: number; }; events: Array<{ id: string; t: number; severity: string; scope: string; message: string; orderId?: number }>; snapshots: Array<{ t: number; costUsd: number; revenueUsd: number }>; genome: null; scoreHistory: Array<unknown>; replay: { available: boolean; points: number; note: string };
};
type ObservatoryMode = 'live-proxy' | 'published-reference' | 'observed-replay';
type GeometryMode = 'lattice' | 'brain' | 'radial' | 'circular' | 'helix' | 'mycelium' | 'attractor' | 'river' | 'constellation' | 'hybrid';

const fmt = (n: number | undefined, digits = 0) => n === undefined || !Number.isFinite(n) ? '—' : n.toLocaleString(undefined, { maximumFractionDigits: digits });
const age = (t?: number) => t ? `${Math.max(0, Math.round((Date.now() - t) / 60000))}m ago` : 'not sampled';
const usd = (n?: number) => n === undefined ? '—' : `$${n.toFixed(2)}`;

export default function NeuralObservatoryPage() {
  const { data, loading, error, refreshing, reload } = useApi<ObservatoryPayload>('/api/neural-observatory', { intervalMs: 15_000 });
  const [selectedOrders, setSelectedOrders] = useState<number[] | null>(null);
  const [replay, setReplay] = useState(100);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [selectedNode, setSelectedNode] = useState(0);
  const [brainPlaying, setBrainPlaying] = useState(true);
  const [observatoryMode, setObservatoryMode] = useState<ObservatoryMode>('live-proxy');
  const [geometryMode, setGeometryMode] = useState<GeometryMode>('lattice');
  const [predictionStream, setPredictionStream] = useState<PredictionValue[]>([]);
  const [predictionNote, setPredictionNote] = useState('No live candidate or imported genome is available.');

  const active = useMemo(() => data?.fleet.filter((item) => item.status === 'active') ?? [], [data]);
  const visualItems = selectedOrders === null ? active.slice(0, 1) : active.filter((item) => selectedOrders.includes(item.orderId));
  const selected = visualItems[0] ?? active[0];
  const maxCpu = Math.max(1, ...active.map((item) => item.worker?.telemetry?.cpu?.containerUsagePct ?? item.worker?.telemetry?.cpu?.machineUsagePct ?? 0));
  const measuredCpu = selected?.worker?.telemetry?.cpu?.containerUsagePct ?? selected?.worker?.telemetry?.cpu?.machineUsagePct ?? 0;
  const measuredIts = selected?.worker?.poolIts ?? selected?.worker?.hashRate ?? 0;
  const minerSignals = visualItems.map((item) => {
    const cpu = item.worker?.telemetry?.cpu?.containerUsagePct ?? item.worker?.telemetry?.cpu?.machineUsagePct ?? 0;
    const its = item.worker?.poolIts ?? item.worker?.hashRate ?? 0;
    return { id: item.orderId, label: item.label || `Order ${item.orderId}`, signal: Math.max(0.08, Math.min(1, (cpu / 100) * 0.65 + (Math.log10(its + 1) / 5) * 0.35)) };
  });
  const computeSignal = minerSignals.length ? minerSignals.reduce((sum, item) => sum + item.signal, 0) / minerSignals.length : 0;
  const replayEvents = data ? data.events.slice(0, Math.max(1, Math.ceil(data.events.length * replay / 100))) : [];
  const replaySnapshots = data ? data.snapshots.slice(0, Math.max(1, Math.ceil(data.snapshots.length * replay / 100))).slice(-36) : [];
  const selectedReferenceNode = getGeometry(geometryMode)[selectedNode];

  const importGenome = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const replayed = replayGenome(JSON.parse(await file.text()), 128);
      setPredictionStream(replayed.predictions);
      setPredictionNote(replayed.note);
    } catch (error) {
      setPredictionStream([]);
      setPredictionNote(error instanceof Error ? error.message : 'Genome replay failed.');
    } finally {
      event.target.value = '';
    }
  };

  useEffect(() => {
    if (!replayPlaying) return;
    const timer = window.setInterval(() => setReplay((value) => value >= 100 ? 0 : Math.min(100, value + 5)), 700);
    return () => window.clearInterval(timer);
  }, [replayPlaying]);

  if (loading && !data) return <div className="grid min-h-[60vh] place-items-center"><Spinner /></div>;
  if (error && !data) return <Callout tone="danger" title="Observatory feed unavailable">{error}</Callout>;
  if (!data) return null;

  return <div className="space-y-5">
    <PageHeader title="Neural Observatory" live subtitle="A read-only instrument panel for the compute behind Qubic BPP-9000." actions={<button type="button" onClick={() => void reload()} className="rounded-lg border border-ink-700 px-3 py-2 text-[11px] font-semibold text-ink-200">{refreshing ? 'Sampling…' : 'Refresh sample'}</button>} meta={<span className="text-[11px] text-ink-500">sampled {age(data.generatedAt)}</span>} />

    <Callout tone="info" title="Evidence boundary">Fleet measurements and the Qubic tick are observed. Published BPP-9000 brains can be linked and replayed as external reference data, but they are not claimed to be the candidate currently running on a rental. Rental-level genome, neuron state and mutation lineage remain unavailable.</Callout>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-ink-800/70 py-3 text-[10.5px]" aria-label="Epoch and network context"><span><span className="eyebrow mr-2">EPOCH</span><span className="tabular font-semibold text-ink-200">{data.network.epoch ?? data.pool.epoch ?? '—'}</span></span><span><span className="eyebrow mr-2">PROGRESS</span><span className="tabular text-ink-300">{data.pool.epochProgress === undefined ? '—' : `${(data.pool.epochProgress * 100).toFixed(1)}%`}</span></span><span><span className="eyebrow mr-2">NETWORK TICK</span><span className="tabular text-ink-300">{data.network.tick ? fmt(data.network.tick) : '—'}</span></span><span><span className="eyebrow mr-2">TICKS THIS EPOCH</span><span className="tabular text-ink-300">{fmt(data.network.ticksThisEpoch)}</span></span><span><span className="eyebrow mr-2">SKIPPED INTERVALS</span><span className="tabular text-ink-300">{fmt(data.network.skippedIntervals)}</span></span><Badge tone={data.network.available ? 'positive' : 'warning'}>{data.network.available ? 'RPC observed' : 'RPC unavailable'}</Badge></div>

    <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
      <Panel className="border-accent-500/35 bg-gradient-to-br from-accent-500/[0.08] via-ink-900 to-mint-500/[0.04] shadow-[0_24px_70px_-34px_rgba(79,140,255,.55)]" title="Neural activity field" eyebrow="PRIMARY INSTRUMENT · REFERENCE TOPOLOGY · MULTI-MINER LIVE PROXY" icon="target" actions={<div className="flex items-center gap-2"><Badge tone={minerSignals.length ? 'positive' : 'warning'}>{minerSignals.length} miner{minerSignals.length === 1 ? '' : 's'} shown</Badge><button type="button" onClick={() => setBrainPlaying((value) => !value)} className="rounded-lg border border-ink-700 bg-ink-900/60 px-2.5 py-1.5 text-[10px] font-semibold text-ink-300">{brainPlaying ? 'Pause pulses' : 'Resume pulses'}</button></div>}>
      <div className="mb-4 flex flex-wrap items-center gap-2" role="tablist" aria-label="Observatory evidence view">
        {([['live-proxy', 'Live proxy'], ['published-reference', 'Published reference'], ['observed-replay', 'Observed replay']] as const).map(([mode, label]) => <button key={mode} type="button" role="tab" aria-selected={observatoryMode === mode} onClick={() => setObservatoryMode(mode)} className={`rounded-lg border px-3 py-1.5 text-[10.5px] font-semibold ${observatoryMode === mode ? 'border-accent-500/60 bg-accent-500/15 text-accent-200' : 'border-ink-800 text-ink-500 hover:border-ink-700'}`}>{label}</button>)}
        <span className="text-[10px] text-ink-600">One canvas, three evidence lenses</span>
        <label className="ml-auto flex items-center gap-2 text-[10px] text-ink-500">Geometry<select aria-label="Choose reference geometry" value={geometryMode} onChange={(event) => setGeometryMode(event.target.value as GeometryMode)} className="rounded-md border border-ink-800 bg-ink-950 px-2 py-1 text-ink-200"><option value="lattice">Lattice</option><option value="brain">Brain-like volume</option><option value="radial">Radial shells</option><option value="circular">Spherical through-line</option><option value="helix">Triple helix</option><option value="mycelium">Mycelium</option><option value="attractor">Breathing attractor</option><option value="river">Fluid neural river</option><option value="constellation">Living constellation</option><option value="hybrid">Mycelium + fluid hybrid</option></select></label>
      </div>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3"><div><p className="text-[15px] font-semibold text-ink-50">Watch the fleet compute</p><p className="mt-1 max-w-2xl text-[11.5px] leading-relaxed text-ink-400">The field responds to the selected rental&apos;s measured CPU load and throughput. Select a machine below to compare its live signal.</p></div><div className="text-right"><p className="eyebrow">SELECTED RENTAL</p><p className="mt-1 text-[12px] font-semibold text-accent-300">{selected ? selected.label || `Order ${selected.orderId}` : 'No active rental'}</p></div></div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ink-800 bg-ink-950/45 px-3 py-2"><div><p className="eyebrow">PREDICTION STREAM</p><p className="mt-1 text-[10.5px] text-ink-500">{predictionNote}</p></div><label className="cursor-pointer rounded-lg border border-ink-700 px-2.5 py-1.5 text-[10.5px] font-semibold text-accent-300">Import genome JSON<input type="file" accept="application/json,.json" className="sr-only" onChange={(event) => void importGenome(event)} /></label></div>
      <ActivityField signals={minerSignals} geometry={geometryMode} predictions={predictionStream} selectedNode={selectedNode} playing={brainPlaying} onNodeSelect={setSelectedNode} />
      <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="Selected miners">{minerSignals.length ? minerSignals.map((item, index) => <span key={item.id} className="inline-flex items-center gap-1.5 rounded-md border border-ink-800 px-2 py-1 text-[10px] text-ink-400"><span className={`h-2 w-2 rounded-full ${index % 3 === 0 ? 'bg-accent-400' : index % 3 === 1 ? 'bg-mint-400' : 'bg-amber-400'}`} />{item.label}</span>) : <span className="text-[10.5px] text-ink-500">No miners selected; choose rentals from the right rail.</span>}</div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-wrap items-center gap-3 text-[10.5px] text-ink-500"><span><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-accent-400" />node size = measured compute proxy</span><span><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-mint-400" />moving pulse = visualized flow</span><span><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber-400" />edges = reference wiring</span></div>
        <div className="rounded-lg border border-ink-800 bg-ink-950/45 p-3" aria-live="polite"><p className="eyebrow">SELECTED REFERENCE NODE</p><p className="mt-1 text-[12px] font-semibold text-ink-100">N{selectedNode + 1}</p><div className="mt-2 grid grid-cols-3 gap-2 text-[10px]"><Metric label="x" value={selectedReferenceNode ? selectedReferenceNode.x.toFixed(1) : '—'} /><Metric label="y" value={selectedReferenceNode ? selectedReferenceNode.y.toFixed(1) : '—'} /><Metric label="z" value={selectedReferenceNode ? selectedReferenceNode.z.toFixed(1) : '—'} /></div><p className="mt-2 text-[10.5px] leading-relaxed text-ink-500">Geometry is selectable; neuron state, LUT and candidate lineage are unavailable for this rental.</p></div>
      </div>
      <label className="mt-3 flex items-center gap-2 text-[10.5px] text-ink-500">Keyboard node selection<select aria-label="Select reference node" value={selectedNode} onChange={(event) => setSelectedNode(Number(event.target.value))} className="rounded-md border border-ink-800 bg-ink-950 px-2 py-1 text-ink-200">{BRAIN_NODES.map((node) => <option key={node.id} value={node.id}>N{node.id + 1}</option>)}</select></label>
      <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6"><Metric label="Sample nodes" value="32" /><Metric label="Observed CPU" value={`${measuredCpu.toFixed(0)}%`} /><Metric label="Throughput" value={measuredIts ? `${fmt(measuredIts)} it/s` : '—'} /><Metric label="Compute proxy" value={`${Math.round(computeSignal * 100)}%`} /><Metric label="Network epoch" value={data.network.epoch ?? '—'} /><Metric label="Genome" value="external only" /></div>
      <p className="mt-3 text-[10.5px] leading-relaxed text-ink-500">{observatoryMode === 'live-proxy' ? `Live proxy: node intensity is derived from the selected rental${visualItems.length === 1 ? '' : 's'} measured CPU load and throughput. ${geometryLabel(geometryMode)} is a synthetic presentation preset.` : observatoryMode === 'published-reference' ? 'Published reference: use Brain Watch or ANN Explorer for the downloadable genome, LUT and verified score record. This canvas does not imply that genome is running here.' : 'Observed replay: the controls below replay persisted fleet snapshots and events; they do not reconstruct neuron states.'}</p>
      {observatoryMode === 'published-reference' && <div className="mt-3 flex flex-wrap gap-2"><a href={data.publishedSources.brainWatch} target="_blank" rel="noreferrer" className="rounded-lg border border-accent-500/40 px-2.5 py-1.5 text-[10.5px] font-semibold text-accent-300">Open Brain Watch ↗</a><a href={data.publishedSources.annExplorer} target="_blank" rel="noreferrer" className="rounded-lg border border-ink-700 px-2.5 py-1.5 text-[10.5px] font-semibold text-accent-300">Open ANN Explorer ↗</a></div>}
    </Panel>

      <Panel className="xl:sticky xl:top-4" title="Live fleet" eyebrow={`${active.length} RENTALS · MULTI-SELECT`} icon="cpu" actions={<div className="flex items-center gap-2"><button type="button" onClick={() => setSelectedOrders(active.map((item) => item.orderId))} className="text-[10px] font-semibold text-accent-300">All</button><button type="button" onClick={() => setSelectedOrders([])} className="text-[10px] font-semibold text-ink-500">Clear</button></div>}>
        {active.length === 0 ? <p className="text-[12px] text-ink-500">No active Clore rental is currently published.</p> : <div className="space-y-2">{active.map((item) => {
          const worker = item.worker; const telemetry = worker?.telemetry; const cpu = telemetry?.cpu?.containerUsagePct ?? telemetry?.cpu?.machineUsagePct; const hot = telemetry?.gpus.find((gpu) => gpu.temperatureC !== undefined)?.temperatureC;
          const included = selectedOrders === null ? item.orderId === active[0]?.orderId : selectedOrders.includes(item.orderId);
          return <button key={item.orderId} type="button" aria-pressed={included} onClick={() => { const current = selectedOrders ?? active.slice(0, 1).map((entry) => entry.orderId); setSelectedOrders(current.includes(item.orderId) ? current.filter((id) => id !== item.orderId) : [...current, item.orderId]); }} className={`w-full rounded-xl border p-3 text-left transition-colors ${included ? 'border-accent-500/60 bg-accent-500/8' : 'border-ink-800 bg-ink-850/30 hover:border-ink-700'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-[12px] font-semibold text-ink-100">{item.label || `Order ${item.orderId}`}</p><p className="mt-0.5 text-[10.5px] text-ink-500">order {item.orderId} · {telemetry?.cpu?.model ?? 'CPU model not reported'}</p></div><div className="flex items-center gap-2"><Badge tone={included ? 'info' : 'warning'}>{included ? 'shown' : 'hidden'}</Badge><Badge tone={worker?.activityConfirmed ? 'positive' : 'warning'}>{worker?.status ?? 'no worker'}</Badge></div></div>
            <div className="mt-3 grid grid-cols-2 gap-3 text-[11px] sm:grid-cols-4"><Metric label="CPU" value={cpu === undefined ? 'not sampled' : `${cpu.toFixed(0)}%`} /><Metric label="Threads" value={fmt(worker?.threads ?? telemetry?.cpu?.limitCores ?? telemetry?.cpu?.cores)} /><Metric label="Rate" value={worker?.poolIts ? `${fmt(worker.poolIts)} it/s` : worker?.hashRate ? `${fmt(worker.hashRate)} H/s` : '—'} /><Metric label="Cost" value={`${usd(item.priceUsdPerDay)}/d`} /></div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-800"><div className={`h-full rounded-full ${cpu !== undefined && cpu > 85 ? 'bg-amber-500' : 'bg-accent-500'}`} style={{ width: `${Math.min(100, ((cpu ?? 0) / maxCpu) * 100)}%` }} /></div>
            <p className="mt-2 text-[10px] text-ink-500">{worker?.poolTrainer ?? 'trainer not reported'} · {hot === undefined ? 'temperature unavailable' : `${hot}°C GPU`} · sample {age(telemetry?.at)}</p>
          </button>;
        })}</div>}
      </Panel>

    </div>

    <div className="grid gap-5 xl:grid-cols-[1.2fr_.8fr]">
      <Panel title="Replay and evolution" eyebrow="OBSERVED EVENT REPLAY" icon="activity" actions={<span className="text-[10px] text-ink-500">{data.replay.points} event points</span>}>
        <div className="rounded-xl border border-ink-800 bg-ink-850/30 p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[11px] font-semibold text-ink-300">Fleet activity timeline</p><div className="flex items-center gap-2"><p className="tabular text-[11px] text-accent-300">{replay}% cursor</p><button type="button" onClick={() => setReplayPlaying((value) => !value)} className="rounded-md border border-ink-700 px-2 py-1 text-[10px] font-semibold text-ink-300">{replayPlaying ? 'Pause replay' : 'Play replay'}</button><button type="button" onClick={() => { setReplay(100); setReplayPlaying(false); }} className="rounded-md border border-ink-800 px-2 py-1 text-[10px] text-ink-500">Reset</button></div></div><input aria-label="Replay timeline cursor" type="range" min="0" max="100" value={replay} onChange={(event) => setReplay(Number(event.target.value))} className="mt-4 w-full accent-[rgb(var(--accent-500))]" /><div className="mt-4 flex h-20 items-end gap-1 border-b border-ink-800">{replaySnapshots.map((snapshot, index) => <div key={`${snapshot.t}-${index}`} title={`${new Date(snapshot.t).toLocaleString()} · ${usd(snapshot.revenueUsd)} revenue`} className="min-w-0 flex-1 rounded-t-sm bg-accent-500/55" style={{ height: `${Math.max(6, Math.min(100, snapshot.revenueUsd * 5 + 8))}%` }} />)}</div><p className="mt-3 text-[10.5px] leading-relaxed text-ink-500">This cursor replays persisted fleet cost/revenue snapshots only. It is not a replay of neuron states or candidate genomes.</p></div>
        <div className="mt-4 space-y-2">{replayEvents.slice(0, 8).map((event) => <div key={event.id} className="flex gap-3 border-b border-ink-800/70 pb-2 last:border-0"><span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${event.severity === 'error' ? 'bg-danger-500' : event.severity === 'warn' ? 'bg-amber-500' : 'bg-accent-500'}`} /><div className="min-w-0"><p className="text-[11px] text-ink-300">{event.message}</p><p className="mt-0.5 text-[10px] text-ink-600">{new Date(event.t).toLocaleString()} · {event.scope}{event.orderId ? ` · order ${event.orderId}` : ''}</p></div></div>)}</div>
      </Panel>

      <Panel title="Selected rental" eyebrow={selected ? `ORDER ${selected.orderId}` : 'NO SELECTION'} icon="rig">
        {selected ? <div className="space-y-3"><div className="grid grid-cols-2 gap-3"><Metric label="Pool mode" value={selected.worker?.mode ?? 'not deployed'} /><Metric label="Pool shares" value={fmt(selected.worker?.poolSol)} /><Metric label="Solutions / h" value={fmt(selected.worker?.solPerHour, 2)} /><Metric label="CPU cap" value={selected.worker?.telemetry?.cpu?.limitCores ? `${fmt(selected.worker.telemetry.cpu.limitCores)} cores` : 'not measured'} /></div><div className="rounded-lg border border-ink-800 bg-ink-850/30 p-3"><p className="eyebrow">Contribution signal</p><p className="mt-2 text-[12px] leading-relaxed text-ink-300">{selected.worker?.activityConfirmed ? 'Observed activity is confirmed by miner/pool telemetry.' : 'No measured activity is confirmed yet.'}</p><p className="mt-2 text-[10.5px] text-ink-500">Efficiency per CPU-hour and cost per score improvement require verified candidate scores; those metrics are unavailable.</p></div></div> : <p className="text-[12px] text-ink-500">Select an active rental to inspect its observed contribution.</p>}
      </Panel>
    </div>

    <Panel title="Data-source diagnostics" eyebrow="WHAT THE CONSOLE CAN PROVE" icon="database">
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">{data.sources.map((source) => <div key={source.id} className="rounded-xl border border-ink-800 bg-ink-850/30 p-3"><div className="flex items-center justify-between gap-2"><p className="text-[11.5px] font-semibold text-ink-200">{source.label}</p><Badge tone={source.status === 'observed' ? 'positive' : source.status === 'reconstructed' ? 'info' : 'warning'}>{source.status}</Badge></div><p className="mt-2 text-[10.5px] leading-relaxed text-ink-500">{source.detail}</p></div>)}</div>
      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-800 pt-4"><span className="eyebrow mr-1">External reference records</span><a href={data.publishedSources.brainWatch} target="_blank" rel="noreferrer" className="rounded-lg border border-ink-700 px-2.5 py-1.5 text-[10.5px] font-semibold text-accent-300 hover:border-accent-500/50">Brain Watch ↗</a><a href={data.publishedSources.annExplorer} target="_blank" rel="noreferrer" className="rounded-lg border border-ink-700 px-2.5 py-1.5 text-[10.5px] font-semibold text-accent-300 hover:border-accent-500/50">ANN Explorer ↗</a><a href={data.publishedSources.rpc} target="_blank" rel="noreferrer" className="rounded-lg border border-ink-700 px-2.5 py-1.5 text-[10.5px] font-semibold text-accent-300 hover:border-accent-500/50">Qubic RPC ↗</a></div>
      <p className="mt-4 text-[10.5px] text-ink-600">Persistence: {data.replay.note} · last pool valuation {data.pool.rewardUpdatedAt ? age(data.pool.rewardUpdatedAt) : 'not available'} · source {data.pool.rewardSource ?? 'not measured'}.</p>
    </Panel>
  </div>;
}

function Metric({ label, value }: { label: string; value: string | number }) { return <div><p className="eyebrow">{label}</p><p className="tabular mt-1 text-[12px] font-semibold text-ink-100">{value}</p></div>; }

type BrainNode = { id: number; x: number; y: number; z: number };

/** A stable reference geometry, intentionally not presented as live wiring. */
const BRAIN_NODES: BrainNode[] = Array.from({ length: 32 }, (_, id) => {
  const row = Math.floor(id / 8);
  const col = id % 8;
  return {
    id,
    x: 100 + col * 47 + Math.sin(row * 1.7 + col) * 7,
    y: 62 + row * 58 + Math.cos(col * 1.2) * 8,
    z: Math.sin(col * 0.8 + row) * 18,
  };
});

function geometryLabel(mode: GeometryMode): string {
  return ({ lattice: 'The lattice', brain: 'The brain-like volume', radial: 'The radial layout', circular: 'The spherical through-line', helix: 'The triple helix', mycelium: 'The mycelium field', attractor: 'The breathing attractor', river: 'The fluid river', constellation: 'The living constellation', hybrid: 'The hybrid field' })[mode];
}

function getGeometry(mode: GeometryMode): BrainNode[] {
  if (mode === 'lattice') return BRAIN_NODES;
  return BRAIN_NODES.map((node, id) => {
    const t = id / BRAIN_NODES.length;
    const angle = t * Math.PI * 2 + (id % 4) * 0.12;
    if (mode === 'brain') {
      const hemisphere = id % 2 === 0 ? -1 : 1;
      const row = Math.floor(id / 8);
      const depth = Math.sin(angle * 2.2 + row) * 24;
      return { id, x: 280 + hemisphere * (46 + (row % 3) * 25) + Math.cos(angle) * 56, y: 55 + row * 61 + Math.sin(angle * 1.6) * 18, z: depth + Math.sin(angle) * 18 };
    }
    if (mode === 'circular') {
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      const latitude = Math.acos(1 - 2 * (id + 0.5) / BRAIN_NODES.length);
      const longitude = goldenAngle * id;
      const radius = 106 + Math.sin(id * 1.7) * 3;
      const surfaceRadius = Math.sin(latitude) * radius;
      return { id, x: 280 + Math.cos(longitude) * surfaceRadius, y: 150 + Math.cos(latitude) * radius, z: Math.sin(longitude) * surfaceRadius };
    }
    if (mode === 'helix') {
      const strand = id % 3;
      const step = Math.floor(id / 3);
      const angle = (step / 11) * Math.PI * 2 + strand * (Math.PI * 2 / 3);
      return { id, x: 280 + Math.cos(angle) * 92, y: 32 + step * 24, z: Math.sin(angle) * 58 };
    }
    if (mode === 'mycelium' || mode === 'hybrid') {
      const branch = id % 4;
      const depth = Math.floor(id / 4);
      const angle = branch * Math.PI / 2 + Math.sin(depth * 1.4 + branch) * 0.28;
      const radius = 32 + depth * (mode === 'hybrid' ? 38 : 43);
      return { id, x: 280 + Math.cos(angle) * radius + Math.sin(id * 1.7) * 18, y: 150 + Math.sin(angle) * radius * 0.72 + Math.cos(id * 1.1) * 14, z: Math.sin(id * 0.9) * 44 };
    }
    if (mode === 'attractor') {
      const angle = (id / BRAIN_NODES.length) * Math.PI * 2;
      const lobe = id % 4;
      return { id, x: 280 + Math.cos(angle * 1.7 + lobe) * (92 + (id % 3) * 28), y: 150 + Math.sin(angle * 2.1 + lobe) * (55 + (id % 4) * 18), z: Math.sin(angle * 1.3) * 62 };
    }
    if (mode === 'river') {
      const stream = id % 4;
      const step = Math.floor(id / 4);
      const sourceX = stream < 2 ? 52 : 508;
      const direction = sourceX < 280 ? 1 : -1;
      return { id, x: sourceX + direction * step * 42 + Math.sin(step * 1.2 + stream) * 18, y: 62 + stream * 62 + Math.sin(step * .8) * 24, z: Math.cos(step * .7 + stream) * 38 };
    }
    if (mode === 'constellation') {
      const cluster = id % 4;
      const centers = [[130, 75], [430, 78], [145, 230], [420, 225]] as const;
      const [cx, cy] = centers[cluster];
      return { id, x: cx + Math.sin(id * 2.1) * 64, y: cy + Math.cos(id * 1.6) * 42, z: Math.sin(id * 1.1) * 55 };
    }
    const shell = id % 3;
    const radius = 65 + shell * 58;
    return { id, x: 280 + Math.cos(angle) * radius, y: 150 + Math.sin(angle) * radius * 0.62, z: Math.sin(angle * 1.7) * (34 + shell * 20) };
  });
}

const BRAIN_EDGES = BRAIN_NODES.flatMap((node) => [
  [node.id, (node.id + 1) % BRAIN_NODES.length],
  [node.id, (node.id + 7) % BRAIN_NODES.length],
  [node.id, (node.id + 13) % BRAIN_NODES.length],
]);

function buildNearestEdges(nodes: BrainNode[]): Array<[number, number]> {
  const edges = new Set<string>();
  nodes.forEach((node) => {
    nodes
      .filter((candidate) => candidate.id !== node.id)
      .map((candidate) => ({ id: candidate.id, distance: Math.hypot(node.x - candidate.x, node.y - candidate.y, node.z - candidate.z) }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 3)
      .forEach(({ id }) => {
        const from = Math.min(node.id, id);
        const to = Math.max(node.id, id);
        edges.add(`${from}:${to}`);
      });
  });
  return Array.from(edges, (edge) => edge.split(':').map(Number) as [number, number]);
}

const SPHERE_EDGES = buildNearestEdges(getGeometry('circular'));

const ORGANIC_PALETTES: Record<GeometryMode, { primary: string; secondary: string; accent: string }> = {
  lattice: { primary: '#54aaff', secondary: '#5fe3bd', accent: '#f4c95d' },
  brain: { primary: '#6ea1ff', secondary: '#5fe3bd', accent: '#f4c95d' },
  radial: { primary: '#8b9cff', secondary: '#62d7ff', accent: '#f4c95d' },
  circular: { primary: '#62d7ff', secondary: '#5fe3bd', accent: '#f4c95d' },
  helix: { primary: '#d58cff', secondary: '#5fe3bd', accent: '#6ea1ff' },
  mycelium: { primary: '#5fe3bd', secondary: '#b4f28d', accent: '#f4c95d' },
  attractor: { primary: '#ff9f70', secondary: '#f4c95d', accent: '#6ea1ff' },
  river: { primary: '#62d7ff', secondary: '#6ea1ff', accent: '#5fe3bd' },
  constellation: { primary: '#b899ff', secondary: '#6ea1ff', accent: '#f4c95d' },
  hybrid: { primary: '#5fe3bd', secondary: '#62d7ff', accent: '#d58cff' },
};

function drawOrganicForms(context: CanvasRenderingContext2D, mode: GeometryMode, width: number, height: number, time: number, signal: number) {
  const palette = ORGANIC_PALETTES[mode];
  const scaleX = width / 560;
  const scaleY = height / 300;
  const cx = width / 2;
  const cy = height / 2;
  const energy = 0.35 + signal * 0.9;
  const pulse = 0.5 + Math.sin(time * 0.0022) * 0.5;
  const rgba = (hex: string, alpha: number) => {
    const value = hex.replace('#', '');
    const r = parseInt(value.slice(0, 2), 16);
    const g = parseInt(value.slice(2, 4), 16);
    const b = parseInt(value.slice(4, 6), 16);
    return `rgba(${r},${g},${b},${alpha})`;
  };
  const glowStroke = (color: string, alpha: number, lineWidth: number, blur: number) => {
    context.strokeStyle = rgba(color, alpha);
    context.lineWidth = lineWidth;
    context.shadowColor = rgba(color, Math.min(0.8, alpha + 0.2));
    context.shadowBlur = blur;
  };

  context.save();
  context.globalCompositeOperation = 'screen';
  context.lineCap = 'round';
  context.lineJoin = 'round';

  if (mode === 'mycelium' || mode === 'hybrid') {
    const branchCount = mode === 'hybrid' ? 12 : 18;
    for (let branch = 0; branch < branchCount; branch += 1) {
      const angle = branch / branchCount * Math.PI * 2 + Math.sin(branch * 2.4) * 0.12;
      const length = (92 + (branch % 5) * 24) * energy;
      const bend = Math.sin(time * 0.0007 + branch) * 0.18;
      const x1 = cx + Math.cos(angle) * 18 * scaleX;
      const y1 = cy + Math.sin(angle) * 13 * scaleY;
      const x2 = cx + Math.cos(angle + bend) * length * scaleX;
      const y2 = cy + Math.sin(angle + bend) * length * 0.68 * scaleY;
      const control = 34 + (branch % 3) * 18;
      glowStroke(branch % 3 === 0 ? palette.accent : palette.primary, 0.16 + signal * 0.18, 1.2 + signal * 1.2, 8 + signal * 12);
      context.beginPath();
      context.moveTo(x1, y1);
      context.quadraticCurveTo(cx + Math.cos(angle + 0.35) * control * scaleX, cy + Math.sin(angle + 0.35) * control * scaleY, x2, y2);
      context.stroke();
      if (branch % 2 === 0) {
        context.fillStyle = rgba(palette.secondary, 0.26 + signal * 0.2);
        context.beginPath(); context.arc(x2, y2, 2 + signal * 3, 0, Math.PI * 2); context.fill();
      }
    }
    context.shadowBlur = 0;
    context.fillStyle = rgba(palette.secondary, 0.12 + pulse * signal * 0.12);
    context.beginPath(); context.arc(cx, cy, (22 + pulse * 18) * scaleX, 0, Math.PI * 2); context.fill();
  }

  if (mode === 'circular') {
    const ringRadius = Math.min(width * 0.29, height * 0.35);
    for (let lane = 0; lane < 3; lane += 1) {
      const radius = ringRadius + (lane - 1) * (8 + signal * 4);
      context.beginPath();
      glowStroke(lane === 1 ? palette.primary : palette.secondary, lane === 1 ? 0.34 + signal * 0.22 : 0.12 + signal * 0.12, lane === 1 ? 2.6 + signal * 1.8 : 0.8, lane === 1 ? 16 + signal * 12 : 6);
      context.arc(cx, cy, radius, 0, Math.PI * 2);
      context.stroke();
    }
    context.shadowBlur = 0;
    context.strokeStyle = rgba(palette.secondary, 0.16 + signal * 0.1);
    context.lineWidth = 1;
    [0.38, 0.68, 1].forEach((latitude) => {
      context.beginPath();
      context.ellipse(cx, cy, ringRadius, ringRadius * latitude, 0, 0, Math.PI * 2);
      context.stroke();
    });
    [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4].forEach((rotation) => {
      context.beginPath();
      context.ellipse(cx, cy, ringRadius * Math.abs(Math.cos(rotation)), ringRadius, rotation, 0, Math.PI * 2);
      context.stroke();
    });
  }

  if (mode === 'attractor') {
    for (let ring = 0; ring < 6; ring += 1) {
      const radius = (28 + ring * 19 + pulse * 8) * scaleX;
      const tilt = 0.24 + ring * 0.07;
      glowStroke(ring % 2 ? palette.primary : palette.secondary, 0.14 + signal * 0.12, 1 + signal * 1.2, 10 + signal * 12);
      context.beginPath();
      for (let step = 0; step <= 80; step += 1) {
        const t = step / 80 * Math.PI * 2;
        const wobble = Math.sin(t * 3 + time * 0.001 + ring) * (4 + signal * 6);
        const x = cx + Math.cos(t + time * 0.0002 * (ring % 2 ? -1 : 1)) * (radius + wobble);
        const y = cy + Math.sin(t) * (radius * tilt + wobble * 0.25);
        if (step === 0) context.moveTo(x, y); else context.lineTo(x, y);
      }
      context.stroke();
    }
    context.shadowBlur = 0;
    const attractorX = cx + Math.cos(time * 0.0014) * 45 * scaleX;
    const attractorY = cy + Math.sin(time * 0.0018) * 24 * scaleY;
    context.fillStyle = rgba(palette.accent, 0.3 + signal * 0.3);
    context.beginPath(); context.arc(attractorX, attractorY, 4 + signal * 4, 0, Math.PI * 2); context.fill();
  }

  if (mode === 'river' || mode === 'hybrid') {
    const streamCount = mode === 'hybrid' ? 3 : 5;
    for (let stream = 0; stream < streamCount; stream += 1) {
      const baseY = height * (0.22 + stream / Math.max(1, streamCount - 1) * 0.56);
      for (let layer = 0; layer < 3; layer += 1) {
        const offset = (layer - 1) * (5 + signal * 4);
        glowStroke(layer === 1 ? palette.primary : palette.secondary, 0.12 + signal * 0.12, layer === 1 ? 2.2 + signal * 2 : 0.8, layer === 1 ? 14 + signal * 12 : 5);
        context.beginPath();
        context.moveTo(-12, baseY + offset);
        context.bezierCurveTo(width * 0.26, baseY - 28 * scaleY + offset + Math.sin(time * 0.001 + stream) * 14, width * 0.68, baseY + 34 * scaleY + offset + Math.cos(time * 0.0012 + stream) * 12, width + 12, baseY + offset);
        context.stroke();
      }
      const particleT = (time * (0.00012 + signal * 0.00035) + stream * 0.19) % 1;
      const px = width * particleT;
      const py = baseY + Math.sin(particleT * Math.PI * 2 + stream) * 18 * scaleY;
      context.shadowBlur = 14;
      context.fillStyle = rgba(palette.accent, 0.52 + signal * 0.35);
      context.beginPath(); context.arc(px, py, 2 + signal * 2.4, 0, Math.PI * 2); context.fill();
    }
  }

  if (mode === 'helix') {
    for (let strand = 0; strand < 3; strand += 1) {
      glowStroke(strand === 1 ? palette.secondary : palette.primary, 0.2 + signal * 0.15, 1.6 + signal * 1.2, 10 + signal * 10);
      context.beginPath();
      for (let step = 0; step <= 100; step += 1) {
        const t = step / 100;
        const angle = t * Math.PI * 5 + strand * Math.PI * 2 / 3 + time * 0.00045;
        const x = cx + Math.cos(angle) * (48 + t * 58) * scaleX;
        const y = height * 0.16 + t * height * 0.68;
        if (step === 0) context.moveTo(x, y); else context.lineTo(x, y);
      }
      context.stroke();
    }
    context.shadowBlur = 0;
    context.strokeStyle = rgba(palette.accent, 0.18 + signal * 0.18);
    context.lineWidth = 1;
    for (let rung = 0; rung < 7; rung += 1) {
      const y = height * (0.18 + rung * 0.105);
      const wave = Math.sin(rung * 1.7 + time * 0.001) * 38 * scaleX;
      context.beginPath(); context.moveTo(cx - 46 * scaleX + wave, y); context.lineTo(cx + 46 * scaleX + wave, y); context.stroke();
    }
  }

  if (mode === 'constellation') {
    const centers = [[0.23, 0.25], [0.77, 0.26], [0.26, 0.76], [0.74, 0.74]];
    centers.forEach(([x, y], cluster) => {
      const halo = (28 + pulse * 12 + cluster * 3) * scaleX;
      const haloGradient = context.createRadialGradient(width * x, height * y, 0, width * x, height * y, halo * 2.8);
      haloGradient.addColorStop(0, rgba(palette.primary, 0.17 + signal * 0.12));
      haloGradient.addColorStop(1, rgba(palette.primary, 0));
      context.fillStyle = haloGradient; context.beginPath(); context.arc(width * x, height * y, halo * 2.8, 0, Math.PI * 2); context.fill();
      context.strokeStyle = rgba(palette.secondary, 0.16 + signal * 0.12); context.lineWidth = 1;
      for (let ray = 0; ray < 8; ray += 1) {
        const angle = ray / 8 * Math.PI * 2 + cluster;
        context.beginPath(); context.moveTo(width * x + Math.cos(angle) * 8, height * y + Math.sin(angle) * 8); context.lineTo(width * x + Math.cos(angle) * halo, height * y + Math.sin(angle) * halo); context.stroke();
      }
      context.fillStyle = rgba(palette.accent, 0.42 + signal * 0.3); context.shadowColor = palette.accent; context.shadowBlur = 14;
      context.beginPath(); context.arc(width * x, height * y, 2.4 + signal * 2, 0, Math.PI * 2); context.fill();
    });
  }

  context.restore();
}

function ActivityField({ signals, geometry, predictions, selectedNode, playing, onNodeSelect }: { signals: Array<{ id: number; label: string; signal: number }>; geometry: GeometryMode; predictions: PredictionValue[]; selectedNode: number; playing: boolean; onNodeSelect: (id: number) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fieldRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const viewRef = useRef({ yaw: 0, pitch: 0, zoom: 1, down: false, x: 0, y: 0, points: [] as Array<{ id: number; x: number; y: number; depth: number }> });
  const signalsRef = useRef(signals);
  const nodesRef = useRef(getGeometry(geometry));
  const geometryRef = useRef(geometry);
  const playingRef = useRef(playing);
  const selectedRef = useRef(selectedNode);
  signalsRef.current = signals;
  nodesRef.current = getGeometry(geometry);
  geometryRef.current = geometry;
  playingRef.current = playing;
  selectedRef.current = selectedNode;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = Math.max(1, Math.floor(rect.width * ratio));
      canvas.height = Math.max(1, Math.floor(rect.height * ratio));
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      event.stopPropagation();
      viewRef.current.zoom = Math.max(.62, Math.min(1.8, viewRef.current.zoom - event.deltaY * .001));
    };
    canvas.addEventListener('wheel', handleWheel, { passive: false });
    resize();
    const project = (node: BrainNode, width: number, height: number) => {
      const view = viewRef.current;
      const cy = Math.cos(view.yaw); const sy = Math.sin(view.yaw);
      const cp = Math.cos(view.pitch); const sp = Math.sin(view.pitch);
      const x1 = node.x - 280; const y1 = node.y - 150; const z1 = node.z * 2.8;
      const x2 = x1 * cy - z1 * sy; const z2 = x1 * sy + z1 * cy;
      const y2 = y1 * cp - z2 * sp; const z3 = y1 * sp + z2 * cp;
      const scale = (width / 560) * view.zoom;
      const perspective = 1 + z3 / 360;
      return { x: width / 2 + x2 * scale * perspective, y: height / 2 + y2 * scale * perspective, depth: perspective };
    };
    const draw = (time: number) => {
      const rect = canvas.getBoundingClientRect(); const width = rect.width; const height = rect.height;
      const view = viewRef.current; const currentSignals = signalsRef.current; const currentSignal = currentSignals.length ? currentSignals.reduce((sum, item) => sum + item.signal, 0) / currentSignals.length : 0;
      const gradient = context.createRadialGradient(width * .5, height * .43, 10, width * .5, height * .5, Math.max(width, height) * .68);
      gradient.addColorStop(0, 'rgba(31,76,137,.34)'); gradient.addColorStop(.55, 'rgba(12,29,47,.72)'); gradient.addColorStop(1, 'rgba(7,9,15,1)');
      context.fillStyle = gradient; context.fillRect(0, 0, width, height);
      context.save(); context.globalAlpha = .28; context.strokeStyle = 'rgba(125,165,220,.16)'; context.lineWidth = 1;
      for (let x = 0; x < width; x += 32) { context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.stroke(); }
      for (let y = 0; y < height; y += 32) { context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke(); }
      context.restore();
      const points = nodesRef.current.map((node) => ({ id: node.id, ...project(node, width, height) })); view.points = points;
      drawOrganicForms(context, geometryRef.current, width, height, time, currentSignal);
      context.lineCap = 'round';
      const palette = ORGANIC_PALETTES[geometryRef.current];
      const minerColors = [palette.primary, palette.secondary, palette.accent];
      const renderedEdges = geometryRef.current === 'circular' ? SPHERE_EDGES : BRAIN_EDGES;
      renderedEdges.forEach(([from, to], index) => { const a = points[from]; const b = points[to]; const alpha = Math.max(.045, Math.min(.52, currentSignal * .42)) * (a.depth + b.depth) / 2; const organic = geometryRef.current !== 'lattice' && geometryRef.current !== 'brain' && geometryRef.current !== 'circular'; context.strokeStyle = `rgba(84,170,255,${alpha})`; context.lineWidth = geometryRef.current === 'circular' ? 2.2 + currentSignal * 1.4 : index % 3 === 0 ? 1.5 : .8; context.beginPath(); context.moveTo(a.x, a.y); if (organic) { const bend = Math.sin(index * 1.7) * 20; context.quadraticCurveTo((a.x + b.x) / 2 + bend, (a.y + b.y) / 2 - bend * .35, b.x, b.y); } else context.lineTo(b.x, b.y); context.stroke(); currentSignals.forEach((miner, minerIndex) => { if (playingRef.current && !reduceMotion) { const phase = (time * (.00025 + miner.signal * .0009) + index * .061 + minerIndex * .23) % 1; const bend = organic ? Math.sin(index * 1.7) * 20 : 0; const linearX = a.x + (b.x - a.x) * phase; const linearY = a.y + (b.y - a.y) * phase; const curve = 4 * phase * (1 - phase); const px = linearX + bend * curve; const py = linearY - bend * .35 * curve; context.shadowColor = minerColors[minerIndex % minerColors.length]; context.shadowBlur = 8 + miner.signal * 9; context.fillStyle = minerColors[minerIndex % minerColors.length]; context.globalAlpha = .38 + miner.signal * .55; context.beginPath(); context.arc(px, py, 1.4 + miner.signal * 1.8, 0, Math.PI * 2); context.fill(); context.shadowBlur = 0; context.globalAlpha = 1; } }); });
      points.sort((a, b) => a.depth - b.depth).forEach((point) => { const active = point.id === selectedRef.current; const nodeSignal = Math.max(.12, Math.min(1, currentSignal * (.72 + ((point.id * 17) % 23) / 100))); const radius = (active ? 8 : 4.5 + nodeSignal * 3) * Math.max(.72, point.depth); const glow = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius * 4.2); glow.addColorStop(0, `${geometryRef.current === 'constellation' ? 'rgba(184,153,255,' : 'rgba(95,227,189,'}${active ? .8 : nodeSignal * .34})`); glow.addColorStop(1, 'rgba(79,140,255,0)'); context.fillStyle = glow; context.beginPath(); context.arc(point.x, point.y, radius * 4.2, 0, Math.PI * 2); context.fill(); currentSignals.forEach((miner, minerIndex) => { const color = minerColors[minerIndex % minerColors.length]; const offset = (minerIndex - (currentSignals.length - 1) / 2) * 3; context.fillStyle = color; context.globalAlpha = .42 + miner.signal * .5; context.shadowColor = color; context.shadowBlur = geometryRef.current === 'river' || geometryRef.current === 'mycelium' || geometryRef.current === 'hybrid' ? 12 + miner.signal * 10 : 5; context.beginPath(); if (geometryRef.current === 'constellation') { context.moveTo(point.x + offset, point.y - 4); context.lineTo(point.x + offset + 4, point.y); context.lineTo(point.x + offset, point.y + 4); context.lineTo(point.x + offset - 4, point.y); context.closePath(); } else if (geometryRef.current === 'river') { context.ellipse(point.x + offset, point.y, (active ? 7 : 3 + miner.signal * 2.4) * Math.max(.72, point.depth), (active ? 3.5 : 1.8 + miner.signal) * Math.max(.72, point.depth), 0, 0, Math.PI * 2); } else { context.arc(point.x + offset, point.y, (active ? 5.5 : 2.8 + miner.signal * 2.4) * Math.max(.72, point.depth), 0, Math.PI * 2); } context.fill(); context.shadowBlur = 0; context.globalAlpha = 1; }); if (active) { context.strokeStyle = '#f4f7fb'; context.lineWidth = 1.5; context.beginPath(); context.arc(point.x, point.y, radius + 4, 0, Math.PI * 2); context.stroke(); context.fillStyle = '#e2e8f2'; context.font = '11px ui-monospace, SFMono-Regular, Consolas, monospace'; context.fillText(`N${point.id + 1}`, point.x + radius + 8, point.y + 4); } });
      context.fillStyle = 'rgba(188,198,218,.62)'; context.font = '11px ui-monospace, SFMono-Regular, Consolas, monospace'; context.fillText(`drag rotate · wheel zoom · click node · ${currentSignals.length} measured miner proxy${currentSignals.length === 1 ? '' : ' layers'}`, 18, height - 18);
      frameRef.current = window.requestAnimationFrame(draw);
    };
    frameRef.current = window.requestAnimationFrame(draw);
    return () => { observer.disconnect(); canvas.removeEventListener('wheel', handleWheel); if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current); };
  }, []);

  const pickNode = (event: React.PointerEvent<HTMLCanvasElement>) => { const rect = event.currentTarget.getBoundingClientRect(); const x = event.clientX - rect.left; const y = event.clientY - rect.top; let nearestId: number | undefined; let nearestDistance = 22; viewRef.current.points.forEach((point) => { const distance = Math.hypot(point.x - x, point.y - y); if (distance < nearestDistance) { nearestDistance = distance; nearestId = point.id; } }); if (nearestId !== undefined) onNodeSelect(nearestId); };
  const adjustZoom = (delta: number) => { viewRef.current.zoom = Math.max(.62, Math.min(1.8, viewRef.current.zoom + delta)); };
  const toggleFullscreen = async () => {
    const field = fieldRef.current;
    if (!field) return;
    try {
      if (document.fullscreenElement === field) await document.exitFullscreen();
      else await field.requestFullscreen();
    } catch { /* Fullscreen can be denied by browser policy. */ }
  };
  useEffect(() => {
    const syncFullscreen = () => setFullscreen(document.fullscreenElement === fieldRef.current);
    document.addEventListener('fullscreenchange', syncFullscreen);
    return () => document.removeEventListener('fullscreenchange', syncFullscreen);
  }, []);
  return <div ref={fieldRef} className={`relative overscroll-contain overflow-hidden rounded-xl border border-ink-800 bg-ink-950/80 ${fullscreen ? 'h-screen w-screen rounded-none border-0' : ''}`}>
    <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-wrap gap-1.5"><Badge tone="positive"><span className="h-1.5 w-1.5 rounded-full bg-mint-500" />measured proxy</Badge><Badge tone="warning">{geometryLabel(geometry).replace(/^The /, '')} preset</Badge><Badge tone="warning">{geometry === 'circular' ? 'M2M telemetry mesh' : 'reference wiring'}</Badge></div>
    <div className="absolute right-3 top-3 z-10 flex items-center gap-1 rounded-lg border border-ink-700 bg-ink-950/85 p-1" role="group" aria-label="Canvas view controls"><span className="px-1 text-[10px] text-ink-500">zoom</span><button type="button" aria-label="Zoom out" onClick={() => adjustZoom(-.12)} className="h-7 w-7 rounded-md text-[16px] leading-none text-ink-200 hover:bg-ink-800">−</button><button type="button" aria-label="Zoom in" onClick={() => adjustZoom(.12)} className="h-7 w-7 rounded-md text-[16px] leading-none text-ink-200 hover:bg-ink-800">+</button><span className="mx-1 h-4 w-px bg-ink-700" /><button type="button" aria-label={fullscreen ? 'Exit fullscreen' : 'Open fullscreen'} aria-pressed={fullscreen} onClick={toggleFullscreen} className="flex h-7 w-7 items-center justify-center rounded-md text-[18px] leading-none text-ink-200 hover:bg-ink-800">{fullscreen ? '⤢' : '⛶'}</button></div>
    <div className="pointer-events-none absolute bottom-3 right-3 z-10 max-w-[min(90%,420px)] rounded-lg border border-ink-700 bg-ink-950/90 px-3 py-2" aria-live="polite"><div className="flex items-center justify-between gap-3"><span className="eyebrow">PREDICTIONS</span><span className="text-[10px] text-ink-500">{predictions.length ? 'reconstructed' : 'unavailable'}</span></div><div className="mt-1.5 flex flex-wrap justify-end gap-1">{predictions.length ? predictions.slice(-24).map((prediction, index) => <span key={`${prediction}-${index}`} className={`rounded px-1.5 py-0.5 text-[9px] font-bold ${prediction === 'UP' ? 'bg-mint-500/20 text-mint-300' : prediction === 'DOWN' ? 'bg-accent-500/20 text-accent-300' : 'bg-ink-800 text-ink-400'}`}>{prediction}</span>) : <span className="text-[10px] text-ink-500">Import a verified brain JSON to replay outputs</span>}</div></div>
    <canvas ref={canvasRef} role="img" aria-label={`Interactive 3D reference field showing ${signals.length} selected miner proxy layers across 32 neural nodes`} className={`relative w-full touch-none select-none ${fullscreen ? 'h-screen' : 'h-[430px] lg:h-[560px]'} ${viewRef.current.down ? 'cursor-grabbing' : 'cursor-grab'}`} onPointerDown={(event) => { viewRef.current.down = true; viewRef.current.x = event.clientX; viewRef.current.y = event.clientY; event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={(event) => { if (!viewRef.current.down) return; viewRef.current.yaw += (event.clientX - viewRef.current.x) * .008; viewRef.current.pitch = Math.max(-1.1, Math.min(1.1, viewRef.current.pitch + (event.clientY - viewRef.current.y) * .006)); viewRef.current.x = event.clientX; viewRef.current.y = event.clientY; }} onPointerUp={(event) => { viewRef.current.down = false; pickNode(event); }} onPointerCancel={() => { viewRef.current.down = false; }} onPointerLeave={() => { viewRef.current.down = false; }} />
  </div>;
}
