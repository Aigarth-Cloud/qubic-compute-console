import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../config';
import { parseMariaCall, readMariaCandles, readMariaFeed, readMariaTicket } from './maria';

const HOUR = 3_600_000;
const SAMPLE_MS = 3 * 60_000;
const DB_PATH = path.join(DATA_DIR, 'maria-entry.db');

export interface MariaEntrySample {
  hour: number;
  observedAt: number;
  side: 'up' | 'down';
  ask: number;
  bid: number | null;
  askSize: number | null;
  minShares: number | null;
  btcOpen: number | null;
  btcSpot: number | null;
}

function database() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Keep the public quote history separate from the account and rental state.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  const db = new DatabaseSync(DB_PATH);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS maria_entry_samples (
      hour INTEGER NOT NULL,
      observed_at INTEGER NOT NULL,
      side TEXT NOT NULL,
      ask REAL NOT NULL,
      bid REAL,
      ask_size REAL,
      min_shares REAL,
      btc_open REAL,
      btc_spot REAL,
      PRIMARY KEY (hour, observed_at)
    );`);
  return db;
}

export function readMariaEntrySamples(hour: number): MariaEntrySample[] {
  const db = database();
  try {
    const rows = db.prepare('SELECT * FROM maria_entry_samples WHERE hour=? ORDER BY observed_at').all(hour) as Record<string, unknown>[];
    return rows.map(row => ({ hour: Number(row.hour), observedAt: Number(row.observed_at), side: row.side as MariaEntrySample['side'],
      ask: Number(row.ask), bid: row.bid === null ? null : Number(row.bid), askSize: row.ask_size === null ? null : Number(row.ask_size),
      minShares: row.min_shares === null ? null : Number(row.min_shares), btcOpen: row.btc_open === null ? null : Number(row.btc_open),
      btcSpot: row.btc_spot === null ? null : Number(row.btc_spot) }));
  } finally { db.close(); }
}

function save(sample: MariaEntrySample): void {
  const db = database();
  try {
    db.prepare(`INSERT OR IGNORE INTO maria_entry_samples
      (hour,observed_at,side,ask,bid,ask_size,min_shares,btc_open,btc_spot)
      VALUES (?,?,?,?,?,?,?,?,?)`).run(sample.hour, sample.observedAt, sample.side, sample.ask, sample.bid,
        sample.askSize, sample.minShares, sample.btcOpen, sample.btcSpot);
    db.prepare('DELETE FROM maria_entry_samples WHERE hour < ?').run(sample.hour - 7 * 24 * HOUR);
  } finally { db.close(); }
}

let observing: Promise<void> | null = null;
let lastAttemptAt = 0;
let skippedHour = -1;

/** A public, read-only observation. It never signs or places an order. */
export async function observeMariaEntry(): Promise<void> {
  if (observing) return observing;
  const now = Date.now();
  const hour = Math.floor(now / HOUR) * HOUR;
  if (now >= hour + HOUR - 30_000 || hour === skippedHour || now - lastAttemptAt < 30_000) return;
  const existing = readMariaEntrySamples(hour);
  if (existing.length && now - existing[existing.length - 1].observedAt < SAMPLE_MS) return;
  lastAttemptAt = now;
  observing = (async () => {
    const feed = await readMariaFeed();
    const call = parseMariaCall(feed, now);
    if (!call) return;
    if (call.side === 'skip') { skippedHour = hour; return; }
    const ticket = await readMariaTicket(now, 50, feed);
    if (!ticket.tokenId || ticket.ask === null || ticket.ask <= 0 || ticket.ask >= 1) return;
    const candles = await readMariaCandles().catch(() => []);
    const candle = candles.find(item => item.hour === hour);
    if (Date.now() >= hour + HOUR - 30_000) return;
    save({ hour, observedAt: Date.now(), side: call.side, ask: ticket.ask, bid: ticket.bid, askSize: ticket.askSize,
      minShares: ticket.minShares, btcOpen: candle?.open ?? null, btcSpot: candle?.close ?? null });
  })().finally(() => { observing = null; });
  return observing;
}

const globalMonitor = globalThis as typeof globalThis & { __qrcMariaEntryTimer?: NodeJS.Timeout };
export function startMariaEntryMonitor(): void {
  if (globalMonitor.__qrcMariaEntryTimer) return;
  void observeMariaEntry().catch(() => {});
  const timer = setInterval(() => { void observeMariaEntry().catch(() => {}); }, 30_000);
  timer.unref?.();
  globalMonitor.__qrcMariaEntryTimer = timer;
}
