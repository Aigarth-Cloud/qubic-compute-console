#!/usr/bin/env node
/**
 * Run Next.js with the bind address taken from the environment.
 *
 * The console holds a spendable API token and remote shell access, so it binds
 * to loopback by default. That rule has to hold on Windows, macOS and Linux,
 * and a shell default like `${QRC_HOST:-127.0.0.1}` does not work in cmd.exe.
 * So the address is resolved here, in Node, and handed to Next explicitly.
 *
 *   node scripts/next.mjs dev     -> next dev   --hostname <host> --port <port>
 *   node scripts/next.mjs start   -> next start --hostname <host> --port <port>
 *
 * Any extra arguments are passed through, so `next start --turbopack` still
 * works.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv[2] === 'dev' ? 'dev' : 'start';
const host = process.env.QRC_HOST ?? '127.0.0.1';
const port = process.env.QRC_PORT ?? '3000';
const extra = process.argv.slice(3);

const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');

const child = spawn(
  process.execPath,
  [nextBin, mode, '--hostname', host, '--port', String(port), ...extra],
  { cwd: root, stdio: 'inherit', env: { ...process.env } },
);

const forward = (signal) => {
  try {
    child.kill(signal);
  } catch {
    /* ignore */
  }
};
process.on('SIGINT', () => forward('SIGINT'));
process.on('SIGTERM', () => forward('SIGTERM'));

child.on('exit', (code) => process.exit(code ?? 0));
