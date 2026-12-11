import fs from 'node:fs';
import type { DatabaseSync as SqliteDatabase } from 'node:sqlite';
import { DATA_DIR } from '../config';
import { advancePaper, initialPaperAccount, paperEquity, type PaperAccount, type PaperInput, type SourcePolicy } from './paper';

export interface TradingSignal { id: string; source: string; direction: 'LONG' | 'SHORT'; targetAt: number; publishedAt: number; firstSeenAt: number; verified: boolean; decision: string; raw: string }
export interface TradingEvent { id: number; at: number; kind: string; detail: string }
export interface Candle { at: number; open: number; high: number; low: number; close: number }
export interface TradingState { bankroll: number; status: 'paused' | 'running' | 'stopped'; marketAt: number | null; signalAt: number | null; lastError: string | null; mark: number | null; filters: { minQty: string; stepSize: string; minNotional: string } | null; candles: Candle[]; signals: TradingSignal[]; events: TradingEvent[]; paper: PaperAccount; equity: number; equityHistory: Array<{ at: number; equity: number }> }

const DB_PATH = `${DATA_DIR}/state.db`;
let db: SqliteDatabase | undefined;
export function closeTradingStore(): void { db?.close(); db = undefined; }
function database(): SqliteDatabase {
  if (db) return db;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // Vitest's Vite transform does not resolve the experimental node:sqlite module.
  // Match the main store's lazy runtime loader.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite');
  db = new DatabaseSync(DB_PATH);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS trading_account (mode TEXT PRIMARY KEY, bankroll REAL NOT NULL, status TEXT NOT NULL, market_at INTEGER, signal_at INTEGER, last_error TEXT, mark REAL, filters TEXT, candles TEXT);
    CREATE TABLE IF NOT EXISTS trading_signals (id TEXT PRIMARY KEY, source TEXT NOT NULL, direction TEXT NOT NULL, target_at INTEGER NOT NULL, published_at INTEGER NOT NULL, first_seen_at INTEGER NOT NULL, verified INTEGER NOT NULL, decision TEXT NOT NULL, raw TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trading_events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, kind TEXT NOT NULL, detail TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS trading_events_at ON trading_events(at);
    CREATE TABLE IF NOT EXISTS trading_paper (mode TEXT PRIMARY KEY, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trading_paper_fills (id TEXT PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trading_paper_trades (id TEXT PRIMARY KEY, closed_at INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS trading_paper_equity (at INTEGER PRIMARY KEY, equity REAL NOT NULL);
    CREATE TABLE IF NOT EXISTS trading_signal_conflicts (id TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL);`);
  db.prepare("INSERT OR IGNORE INTO trading_account(mode,bankroll,status) VALUES ('paper',100,'paused')").run();
  db.prepare("INSERT OR IGNORE INTO trading_paper(mode,data) VALUES ('paper',?)").run(JSON.stringify(initialPaperAccount(Date.now())));
  return db;
}

function paperFrom(sql: SqliteDatabase): PaperAccount {
  const row = sql.prepare("SELECT data FROM trading_paper WHERE mode='paper'").get() as { data: string };
  return JSON.parse(row.data) as PaperAccount;
}
function signalFrom(s: Record<string, unknown>): TradingSignal {
  return { id: String(s.id), source: String(s.source), direction: s.direction as TradingSignal['direction'], targetAt: Number(s.target_at), publishedAt: Number(s.published_at), firstSeenAt: Number(s.first_seen_at), verified: Boolean(s.verified), decision: String(s.decision), raw: String(s.raw) };
}

export function readTradingState(): TradingState {
  const sql = database();
  const a = sql.prepare("SELECT * FROM trading_account WHERE mode='paper'").get() as Record<string, unknown>;
  const signals = sql.prepare('SELECT * FROM trading_signals ORDER BY first_seen_at DESC LIMIT 300').all() as Array<Record<string, unknown>>;
  const paper = paperFrom(sql);
  const mark = a.mark as number | null;
  return {
    bankroll: Number(a.bankroll), status: a.status as TradingState['status'], marketAt: a.market_at as number | null,
    signalAt: a.signal_at as number | null, lastError: a.last_error as string | null, mark,
    filters: a.filters ? JSON.parse(String(a.filters)) : null, candles: a.candles ? JSON.parse(String(a.candles)) : [],
    signals: signals.map(signalFrom), paper, equity: paperEquity(paper, mark ?? paper.position?.entryPrice ?? 0),
    equityHistory: sql.prepare('SELECT at,equity FROM trading_paper_equity ORDER BY at DESC LIMIT 500').all().reverse() as unknown as TradingState['equityHistory'],
    events: (sql.prepare('SELECT * FROM trading_events ORDER BY at DESC, id DESC LIMIT 300').all() as unknown as TradingEvent[]),
  };
}

export function setPaperSourcePolicy(policy: SourcePolicy, at = Date.now()): void {
  const sql = database();
  sql.exec('BEGIN IMMEDIATE');
  try {
    const account = paperFrom(sql);
    account.sourcePolicy = policy;
    account.policyEnabledAt = at;
    sql.prepare("UPDATE trading_paper SET data=? WHERE mode='paper'").run(JSON.stringify(account));
    sql.prepare('INSERT INTO trading_events(at,kind,detail) VALUES (?,?,?)').run(at, 'control', `Paper source policy set to ${policy}; only subsequent observations eligible`);
    sql.exec('COMMIT');
  } catch (error) { sql.exec('ROLLBACK'); throw error; }
}

export function runPaperCycle(input: Omit<PaperInput, 'signal' | 'status'>): void {
  const sql = database();
  sql.exec('BEGIN IMMEDIATE');
  try {
    const account = paperFrom(sql);
    const row = sql.prepare("SELECT status FROM trading_account WHERE mode='paper'").get() as { status: PaperInput['status'] };
    const signalRows = sql.prepare('SELECT * FROM trading_signals WHERE target_at>? AND target_at<=? ORDER BY first_seen_at LIMIT 100').all(input.now, input.now + 3_600_000) as Array<Record<string, unknown>>;
    const signalRow = signalRows.find(candidate => {
      const id = String(candidate.id);
      if (account.processed.includes(id)) return false;
      const source = String(candidate.source);
      return account.sourcePolicy === 'polymarket'
        ? source.startsWith('https://gamma-api.polymarket.com/events?slug=')
        : account.sourcePolicy === 'reconstructed'
          ? source === 'https://report.qubic.tools/v1/btc'
          : true;
    });
    const step = advancePaper(account, { ...input, status: row.status, signal: signalRow ? signalFrom(signalRow) : undefined });
    sql.prepare("UPDATE trading_paper SET data=? WHERE mode='paper'").run(JSON.stringify(step.account));
    if (step.status !== row.status) sql.prepare("UPDATE trading_account SET status=? WHERE mode='paper'").run(step.status);
    for (const event of step.events) sql.prepare('INSERT INTO trading_events(at,kind,detail) VALUES (?,?,?)').run(input.now, event.kind, event.detail);
    if (step.opened) sql.prepare('INSERT INTO trading_paper_fills(id,at,kind,data) VALUES (?,?,?,?)').run(`${step.opened.id}:open`, input.now, 'entry', JSON.stringify(step.opened));
    if (step.closed) {
      sql.prepare('INSERT INTO trading_paper_fills(id,at,kind,data) VALUES (?,?,?,?)').run(`${step.closed.id}:close`, input.now, 'exit', JSON.stringify(step.closed));
      sql.prepare('INSERT INTO trading_paper_trades(id,closed_at,data) VALUES (?,?,?)').run(step.closed.id, input.now, JSON.stringify(step.closed));
    }
    const last = sql.prepare('SELECT at FROM trading_paper_equity ORDER BY at DESC LIMIT 1').get() as { at: number } | undefined;
    if (!last || input.now - last.at >= 5 * 60_000) sql.prepare('INSERT INTO trading_paper_equity(at,equity) VALUES (?,?)').run(input.now, paperEquity(step.account, input.mark));
    sql.prepare('DELETE FROM trading_paper_equity WHERE at<?').run(input.now - 180 * 86400_000);
    sql.exec('COMMIT');
  } catch (error) { sql.exec('ROLLBACK'); throw error; }
}

export function recordSignal(signal: TradingSignal): boolean {
  const sql = database();
  const previous = sql.prepare('SELECT direction,target_at,published_at FROM trading_signals WHERE id=?').get(signal.id) as { direction: string; target_at: number; published_at: number } | undefined;
  if (previous) {
    if (previous.direction !== signal.direction || previous.target_at !== signal.targetAt || previous.published_at !== signal.publishedAt) {
      const conflict = sql.prepare('INSERT OR IGNORE INTO trading_signal_conflicts(id,at,data) VALUES (?,?,?)').run(signal.id, Date.now(), JSON.stringify({ previous, incoming: signal }));
      const polymarket = signal.source.startsWith('https://gamma-api.polymarket.com/events?slug=');
      if (polymarket) {
        const account = paperFrom(sql);
        if (!account.processed.includes(signal.id) && previous.published_at >= signal.firstSeenAt) {
          sql.prepare('UPDATE trading_signals SET direction=?,target_at=?,published_at=?,first_seen_at=?,decision=?,raw=? WHERE id=?').run(signal.direction, signal.targetAt, signal.publishedAt, signal.firstSeenAt, signal.decision, signal.raw, signal.id);
          recordTradingEvent('signal', `Repaired publication timestamp for ${signal.id}`);
        }
        if (conflict.changes) recordTradingEvent('signal', `Polymarket probabilities changed for ${signal.id}; keeping the first observed call`);
      } else {
        tradingFailure(`Signal changed after first observation: ${signal.id}`);
        if (conflict.changes) recordTradingEvent('risk', `Signal ${signal.id} changed; paper entries paused`);
      }
    }
    return false;
  }
  const result = sql.prepare('INSERT OR IGNORE INTO trading_signals(id,source,direction,target_at,published_at,first_seen_at,verified,decision,raw) VALUES (?,?,?,?,?,?,?,?,?)').run(signal.id, signal.source, signal.direction, signal.targetAt, signal.publishedAt, signal.firstSeenAt, signal.verified ? 1 : 0, signal.decision, signal.raw);
  if (result.changes) recordTradingEvent('signal', `${signal.direction} for ${new Date(signal.targetAt).toISOString()}: ${signal.decision}`);
  return Boolean(result.changes);
}

export function recordTradingEvent(kind: string, detail: string): void {
  database().prepare('INSERT INTO trading_events(at,kind,detail) VALUES (?,?,?)').run(Date.now(), kind, detail);
}

export function updateTradingMarket(data: { marketAt: number; mark: number; filters: TradingState['filters']; candles: Candle[] }): void {
  database().prepare("UPDATE trading_account SET market_at=?,mark=?,filters=?,candles=?,last_error=NULL WHERE mode='paper'").run(data.marketAt, data.mark, JSON.stringify(data.filters), JSON.stringify(data.candles));
}
export function updateTradingSignalAt(at: number): void { database().prepare("UPDATE trading_account SET signal_at=? WHERE mode='paper'").run(at); }
export function tradingFailure(message: string): void { database().prepare("UPDATE trading_account SET last_error=?,status=CASE WHEN status='stopped' THEN status ELSE 'paused' END WHERE mode='paper'").run(message.slice(0, 500)); }
export function tradingSourceIssue(message: string, pause: boolean): void {
  if (pause) tradingFailure(message);
  else database().prepare("UPDATE trading_account SET last_error=? WHERE mode='paper'").run(message.slice(0, 500));
}
export function setTradingStatus(status: TradingState['status']): void {
  database().prepare("UPDATE trading_account SET status=? WHERE mode='paper'").run(status);
  recordTradingEvent('control', `Paper engine ${status}`);
}
