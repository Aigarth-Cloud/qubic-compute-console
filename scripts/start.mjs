#!/usr/bin/env node
/**
 * One-command launcher.
 *
 * `npm start` should be enough to get from a fresh clone to a running
 * console, so this script:
 *
 *   1. installs dependencies when they are missing,
 *   2. builds when there is no build (or the build is older than the source),
 *   3. starts the server on 127.0.0.1.
 *
 * Flags:
 *   --dev   skip the production build and run the dev server
 *   --host <host>   override the bind address (default 127.0.0.1)
 *   --port <port>   override the port (default 3000)
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const argv = process.argv.slice(2);
const useDev = argv.includes('--dev');

function flagValue(name, fallback) {
  const index = argv.indexOf(name);
  if (index === -1 || index + 1 >= argv.length) return fallback;
  return argv[index + 1];
}

const host = flagValue('--host', process.env.QRC_HOST ?? '127.0.0.1');
const port = flagValue('--port', process.env.QRC_PORT ?? '3000');

function log(message) {
  console.log(`[start] ${message}`);
}

function run(command, args, label) {
  log(`${label}...`);
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (result.status !== 0) {
    console.error(`[start] ${label} failed.`);
    process.exit(result.status ?? 1);
  }
}

/** The build directory this surface writes to. */
function buildDir() {
  if (process.env.QRC_SURFACE === 'advanced') return '.next-advanced';
  if (process.env.QRC_SURFACE === 'reastudio') return '.next-reastudio';
  return '.next-core';
}

/** Newest mtime under src/, compared against the build output. */
function newestSourceTime(dir) {
  let newest = 0;
  const stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else {
        const stat = fs.statSync(full);
        if (stat.mtimeMs > newest) newest = stat.mtimeMs;
      }
    }
  }
  return newest;
}

function needsBuild() {
  const buildFile = path.join(root, buildDir(), 'BUILD_ID');
  const manifestFile = path.join(root, buildDir(), 'prerender-manifest.json');
  if (!fs.existsSync(buildFile) || !fs.existsSync(manifestFile)) return true;
  const buildTime = fs.statSync(buildFile).mtimeMs;
  const sourceTime = newestSourceTime(path.join(root, 'src'));
  const configTime = ['next.config.ts', 'package.json', 'package-lock.json'].reduce((newest, file) => {
    const full = path.join(root, file);
    return fs.existsSync(full) ? Math.max(newest, fs.statSync(full).mtimeMs) : newest;
  }, 0);
  return Math.max(sourceTime, configTime) > buildTime;
}

if (!fs.existsSync(path.join(root, 'node_modules'))) {
  run('npm', ['install', '--no-audit', '--no-fund'], 'Installing dependencies');
}

if (!useDev && needsBuild()) {
  // A stale build holds type stubs for routes that no longer exist, and the
  // type checker would then fail on files that are not in the tree. Clear it
  // before rebuilding so a fresh clone and an updated clone behave the same.
  const target = path.join(root, buildDir());
  if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
  run('npm', ['run', 'build'], 'Building the console');
}

log(`Starting on http://${host}:${port}`);

const nextArgs = useDev
  ? ['run', 'dev', '--', '--hostname', host, '--port', String(port)]
  : ['run', 'serve', '--', '--hostname', host, '--port', String(port)];

const child = spawn('npm', nextArgs, {
  cwd: root,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, QRC_HOST: host, QRC_PORT: String(port) },
});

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
