const URL = 'https://report.qubic.tools/v1/btc';
const HOUR = 3_600_000;
const MAX_AGE_MS = 3 * 60_000;

type Row = Record<string, unknown>;
const object = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
const fraction = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;

export interface ReportBtcCall { startAt: number; side: 'up' | 'down'; madeAt: number }
export interface ReportBtcScore { calls: number; hits: number; rate: number; alwaysUp: number | null; repeatLast: number | null }
export interface ReportBtcSnapshot {
  observedAt: number;
  fetchedAt: number;
  epoch: number;
  running: ReportBtcCall | null;
  upcoming: ReportBtcCall | null;
  last24: ReportBtcScore | null;
  epochScore: ReportBtcScore | null;
}

function score(value: unknown): ReportBtcScore | null {
  if (!object(value)) return null;
  const calls = integer(value.calls), hits = integer(value.hits), rate = fraction(value.rate);
  if (calls === null || hits === null || rate === null || calls < 0 || hits < 0 || hits > calls) return null;
  const baselines = object(value.baselines) ? value.baselines : null;
  return { calls, hits, rate, alwaysUp: baselines ? fraction(baselines.always_up) : null,
    repeatLast: baselines ? fraction(baselines.repeat_last) : null };
}

function call(value: unknown, expectedHour: number, startAt: number): ReportBtcCall | null {
  if (!object(value) || integer(value.hour) !== expectedHour || (value.call !== 0 && value.call !== 1)) return null;
  const madeAtSeconds = integer(value.made_at);
  if (madeAtSeconds === null) return null;
  const madeAt = madeAtSeconds * 1000;
  // The report's hour marks the closing price. Its call is for the preceding interval.
  if (madeAt > startAt || madeAt < startAt - 2 * HOUR) return null;
  return { startAt, side: value.call === 1 ? 'up' : 'down', madeAt };
}

export function parseReportBtc(raw: unknown, observedAt: number): ReportBtcSnapshot {
  if (!object(raw) || raw.status !== 'live' || raw.stale !== false || !object(raw.epoch) || !object(raw.task) || !object(raw.oracle) || !object(raw.call) || !object(raw.stats)) throw new Error('Qubic Report BTC feed is unavailable');
  const fetchedAtSeconds = integer(raw.fetched_at);
  const epoch = integer(raw.epoch.epoch), baseHour = integer(raw.task.base_hour), baseAtSeconds = integer(raw.task.base_at);
  const nextHour = integer(raw.oracle.next_hour), nextAtSeconds = integer(raw.oracle.next_at);
  if (fetchedAtSeconds === null || epoch === null || baseHour === null || baseAtSeconds === null || nextHour === null || nextAtSeconds === null) throw new Error('Qubic Report BTC timing is malformed');
  const fetchedAt = fetchedAtSeconds * 1000, nextAt = nextAtSeconds * 1000;
  if (fetchedAt > observedAt + 30_000 || observedAt - fetchedAt > MAX_AGE_MS || nextAt !== baseAtSeconds * 1000 + (nextHour - baseHour) * HOUR || nextAt % HOUR !== 0) throw new Error('Qubic Report BTC timing is stale or inconsistent');
  return {
    observedAt, fetchedAt, epoch,
    running: call(raw.call.running, nextHour, nextAt - HOUR),
    upcoming: call(raw.call.upcoming, nextHour + 1, nextAt),
    last24: score(raw.stats.h24), epochScore: score(raw.stats.epoch),
  };
}

let cached: ReportBtcSnapshot | null = null;
let inFlight: Promise<ReportBtcSnapshot> | null = null;
export async function readReportBtc(): Promise<ReportBtcSnapshot> {
  if (cached && Date.now() - cached.observedAt < 30_000) return cached;
  if (!inFlight) inFlight = (async () => {
    const response = await fetch(URL, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) throw new Error('Qubic Report BTC feed did not respond');
    const raw: unknown = await response.json();
    cached = parseReportBtc(raw, Date.now());
    return cached;
  })().finally(() => { inFlight = null; });
  return inFlight;
}
