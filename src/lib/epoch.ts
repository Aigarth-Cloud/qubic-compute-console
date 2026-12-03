import { QUBIC_EPOCH_HOURS } from './config';

export const QUBIC_EPOCH_MS = QUBIC_EPOCH_HOURS * 60 * 60_000;

// The live pool identifies epoch 242 as the window beginning Wednesday
// 2026-12-02 12:00 UTC; working back seven-day windows puts epoch 238 at
// Wednesday 2026-11-04 12:00 UTC.
const EPOCH_ANCHOR = Date.UTC(2026, 10, 4, 12, 0, 0);
const EPOCH_ANCHOR_NUMBER = 238;

export function epochForTimestamp(timestamp: number): number {
  return EPOCH_ANCHOR_NUMBER + Math.floor((timestamp - EPOCH_ANCHOR) / QUBIC_EPOCH_MS);
}

export function epochBounds(epoch: number): { startAt: number; endAt: number } {
  const startAt = EPOCH_ANCHOR + (epoch - EPOCH_ANCHOR_NUMBER) * QUBIC_EPOCH_MS;
  return { startAt, endAt: startAt + QUBIC_EPOCH_MS };
}
