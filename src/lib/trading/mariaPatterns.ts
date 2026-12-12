import type { MariaHistoryCall } from './maria';

const HOUR = 3_600_000;
const BAND_LABELS = ['00:00–05:59', '06:00–11:59', '12:00–17:59', '18:00–23:59'] as const;

export interface PatternGroup {
  label: string;
  calls: number;
  hits: number;
  rate: number | null;
}

export interface MariaEpochPatterns {
  epoch: number;
  published: number;
  up: number;
  down: number;
  skips: number;
  scored: PatternGroup;
  bySide: [PatternGroup, PatternGroup];
  byLocalTime: PatternGroup[];
  recent: PatternGroup | null;
  previous: PatternGroup | null;
  leadingWindow: PatternGroup | null;
}

function group(label: string, calls: MariaHistoryCall[]): PatternGroup {
  const hits = calls.filter(call => call.hit === true).length;
  return { label, calls: calls.length, hits, rate: calls.length ? hits / calls.length * 100 : null };
}

function localBand(hour: number, timeZone: string, formatter: Intl.DateTimeFormat): number {
  // Market hours remain UTC instants. Only the analysis labels use the viewer's zone.
  const localHour = Number(formatter.formatToParts(new Date(hour)).find(part => part.type === 'hour')?.value);
  if (!Number.isInteger(localHour) || localHour < 0 || localHour > 23) throw new Error(`Invalid local hour for ${timeZone}`);
  return Math.floor(localHour / 6);
}

export function analyzeMariaEpoch(history: MariaHistoryCall[], epoch: number | null, resetAt: number | null, timeZone: string): MariaEpochPatterns | null {
  if (epoch === null || resetAt === null || !timeZone) return null;
  const calls = history.filter(call => call.epoch === epoch);
  if (!calls.length) return null;
  const scored = calls.filter(call => call.side !== 'skip' && call.hit !== null && call.hour >= resetAt + 24 * HOUR).sort((a, b) => b.hour - a.hour);
  const formatter = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', hourCycle: 'h23' });
  const byLocalTime = BAND_LABELS.map((label, band) => group(label, scored.filter(call => localBand(call.hour, timeZone, formatter) === band)));
  // A leader needs a modest sample before we even describe it. This is a
  // descriptive comparison of four groups, not a trading recommendation.
  const leadingWindow = byLocalTime.filter(item => item.calls >= 8).sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))[0] ?? null;
  return {
    epoch,
    published: calls.length,
    up: calls.filter(call => call.side === 'up').length,
    down: calls.filter(call => call.side === 'down').length,
    skips: calls.filter(call => call.side === 'skip').length,
    scored: group('Scored calls', scored),
    bySide: [group('UP', scored.filter(call => call.side === 'up')), group('DOWN', scored.filter(call => call.side === 'down'))],
    byLocalTime,
    recent: scored.length >= 12 ? group('Latest 12', scored.slice(0, 12)) : null,
    previous: scored.length >= 24 ? group('Previous 12', scored.slice(12, 24)) : null,
    leadingWindow,
  };
}
