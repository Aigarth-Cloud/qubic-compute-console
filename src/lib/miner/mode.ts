import type { MinerLogLine } from '../types';

/**
 * Which pool a rig mines on.
 *
 * `pplns` is the shared pool every rental has always used. `solo` is the
 * rig's own pool, where it hunts the block by itself and keeps the whole
 * reward.
 */
export type MinerMode = 'pplns' | 'solo' | 'qli';

/** How a mode is named in a message meant for a person. */
export function describeMode(mode: MinerMode): string {
  if (mode === 'solo') return 'solo';
  if (mode === 'qli') return 'QLI';
  return 'PPLNS';
}

/**
 * The pool a rig is configured for, read from the client's own settings file.
 *
 * The file is written by the client's setup step from the launcher's flags,
 * so the pool URL in it is what the client connects to when it starts. It is
 * the one piece of evidence written *before* the client runs, which is why it
 * is read first.
 *
 * A file that is missing, empty or half-written is not a mode: the setup step
 * writes it in one go, but a client that rejected its arguments writes
 * nothing at all, and that is exactly the case worth noticing.
 */
export function parseModeFromConfig(json: string): MinerMode | undefined {
  let url: string | undefined;
  try {
    const parsed = JSON.parse(json) as { pool?: { url?: unknown } };
    url = typeof parsed.pool?.url === 'string' ? parsed.pool.url : undefined;
    if (typeof (parsed as { ClientSettings?: { poolAddress?: unknown } }).ClientSettings?.poolAddress === 'string') {
      return 'qli';
    }
  } catch {
    return undefined;
  }
  if (!url) return undefined;
  if (/pplns/i.test(url)) return 'pplns';
  if (/solo/i.test(url)) return 'solo';
  if (/qubic\.li/i.test(url)) return 'qli';
  return undefined;
}

/**
 * The pool a rig is actually on, read from the client's own log.
 *
 * The client labels its counter by the pool it is on: `SHARES:` on the shared
 * PPLNS pool and `SOLS:` in solo. The last line wins, because the log holds
 * the whole history of the pools a rig has been on.
 */
export function parseModeFromLog(raw: string): MinerMode | undefined {
  const lines = raw.split('\n');
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const mode = modeFromCounterLine(lines[i]);
    if (mode) return mode;
  }
  return undefined;
}

/**
 * The pool a rig is on, from log lines the console has already parsed.
 *
 * The same signal as `parseModeFromLog`, for the engine's cycle: it reads the
 * log over SSH once and then works from the parsed lines.
 */
export function detectModeFromLogLines(lines: MinerLogLine[]): MinerMode | undefined {
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const mode = modeFromCounterLine(lines[i].text);
    if (mode) return mode;
  }
  return undefined;
}

/**
 * The counter label on one line.
 *
 * `SOLS:` is checked first because a solo rig counts solutions and a PPLNS rig
 * counts shares; the two labels never appear on the same line.
 */
function modeFromCounterLine(line: string): MinerMode | undefined {
  if (/\bSOLS:\s*\d/.test(line)) return 'solo';
  if (/\bSHARES:\s*\d/.test(line)) return 'pplns';
  if (/qubic\.li|qli-client|QLI/i.test(line)) return 'qli';
  return undefined;
}
