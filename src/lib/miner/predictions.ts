export type PredictionValue = 'UP' | 'DOWN' | 'UNKNOWN';

export type PredictionTelemetry = {
  acceptedCandidates: Array<{ id?: string; score?: number; errors?: number; at?: number }>;
  predictions: Array<{ value: PredictionValue; at?: number }>;
};

export type ReplayResult = {
  predictions: PredictionValue[];
  states: number[][];
  errors?: number;
  provenance: 'reconstructed';
  note: string;
};

const value = (input: unknown): number => input === 'UP' || input === 1 ? 1 : input === 'DOWN' || input === 0 ? 0 : 2;
const label = (input: number): PredictionValue => input === 1 ? 'UP' : input === 0 ? 'DOWN' : 'UNKNOWN';

/**
 * Best-effort parser for optional future miner instrumentation. The current
 * Jetski binary does not emit these fields, so an empty result is expected.
 */
export function parsePredictionTelemetry(lines: string[]): PredictionTelemetry {
  const acceptedCandidates: PredictionTelemetry['acceptedCandidates'] = [];
  const predictions: PredictionTelemetry['predictions'] = [];
  for (const line of lines) {
    const candidate = line.match(/(?:candidate|genome|solution)[=: ]+([A-Za-z0-9_-]+).*?(?:score|errors)[=: ]+(\d+)/i);
    if (candidate) acceptedCandidates.push({ id: candidate[1], score: Number(candidate[2]), errors: Number(candidate[2]), at: Date.now() });
    const prediction = line.match(/(?:prediction|output|call)[=: ]+(UP|DOWN|UNKNOWN|1|0|2)/i);
    if (prediction) predictions.push({ value: label(value(prediction[1])), at: Date.now() });
  }
  return { acceptedCandidates, predictions };
}

/** Replay the published Brain Watch JSON shape using synchronous ternary updates. */
export function replayGenome(genome: unknown, steps = 96): ReplayResult {
  const source = genome as { neurons?: Array<{ sources?: number[]; lut?: unknown[]; table?: unknown[] }>; start?: unknown[]; startState?: unknown[]; controlNeuron?: number; outputNeuron?: number; target?: unknown[] };
  if (!Array.isArray(source.neurons) || source.neurons.length === 0) throw new Error('Genome must contain a non-empty neurons array.');
  const neurons = source.neurons;
  const state = (source.startState ?? source.start ?? []).map(value);
  while (state.length < neurons.length) state.push(2);
  const predictions: PredictionValue[] = [];
  const states: number[][] = [];
  const control = source.controlNeuron ?? 0;
  const output = source.outputNeuron ?? 1;
  for (let tick = 0; tick < Math.max(1, Math.min(4096, steps)); tick += 1) {
    const next = neurons.map((neuron, index) => {
      const sources = neuron.sources ?? [];
      const table = neuron.lut ?? neuron.table ?? [];
      if (sources.length < 3 || table.length < 27) return state[index] ?? 2;
      const key = (state[sources[0]] ?? 2) * 9 + (state[sources[1]] ?? 2) * 3 + (state[sources[2]] ?? 2);
      return value(table[key]);
    });
    state.splice(0, state.length, ...next);
    states.push([...state]);
    if (state[control] !== 2) predictions.push(label(state[output] ?? 2));
  }
  const target = Array.isArray(source.target) ? source.target.map(value) : undefined;
  const errors = target ? predictions.reduce((sum, prediction, index) => sum + (value(prediction) !== target[index] ? 1 : 0), 0) : undefined;
  return { predictions, states, errors, provenance: 'reconstructed', note: 'Locally replayed from imported genome fields; verified score requires the matching Qubic core/task version.' };
}
