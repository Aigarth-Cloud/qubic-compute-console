#!/usr/bin/env node
/**
 * Environment check.
 *
 * Run `npm run doctor` to confirm the machine can host the console and can
 * reach both upstream services. Nothing here writes anything or spends money.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = process.env.QRC_DATA_DIR ?? path.join(root, '.data');

let failures = 0;

function ok(label, detail = '') {
  console.log(`  [ok]   ${label}${detail ? ` - ${detail}` : ''}`);
}

function warn(label, detail = '') {
  console.log(`  [warn] ${label}${detail ? ` - ${detail}` : ''}`);
}

function fail(label, detail = '') {
  failures += 1;
  console.log(`  [fail] ${label}${detail ? ` - ${detail}` : ''}`);
}

/**
 * Look for an executable without running it.
 *
 * `ssh-keygen -h` is not a version flag - it starts generating a key and
 * blocks on a prompt. So the binary is located rather than invoked.
 */
function findExecutable(name) {
  const probe =
    process.platform === 'win32'
      ? spawnSync('where.exe', [name], { encoding: 'utf8' })
      : spawnSync('which', [name], { encoding: 'utf8' });
  if (probe.status !== 0 || !probe.stdout.trim()) return null;
  return probe.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)[0];
}

function section(title) {
  console.log(`\n${title}`);
}

async function checkJson(label, url, pick) {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': 'qubic-rental-console-doctor' },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      fail(label, `HTTP ${response.status}`);
      return;
    }
    const body = await response.json();
    const detail = pick ? pick(body) : undefined;
    ok(label, detail);
  } catch (error) {
    fail(label, error.message);
  }
}

section('Runtime');
const major = Number.parseInt(process.versions.node.split('.')[0], 10);
if (major >= 20) ok('Node.js', process.versions.node);
else fail('Node.js', `${process.versions.node} - version 20 or newer is required`);

if (fs.existsSync(path.join(root, 'node_modules'))) ok('Dependencies installed');
else fail('Dependencies installed', 'run `npm install`');

section('Local state');
try {
  fs.mkdirSync(dataDir, { recursive: true });
  const probe = path.join(dataDir, '.write-probe');
  fs.writeFileSync(probe, 'ok');
  fs.unlinkSync(probe);
  ok('Data directory writable', dataDir);
} catch (error) {
  fail('Data directory writable', `${dataDir} - ${error.message}`);
}

const keyFile = path.join(dataDir, 'master.key');
if (fs.existsSync(keyFile)) ok('Encryption key present', keyFile);
else warn('Encryption key present', 'created automatically when the first secret is stored');

section('Upstream services');
await checkJson('Clore.ai marketplace', 'https://api.clore.ai/v1/marketplace', (body) => {
  const count = body.servers?.length ?? 0;
  if (body.code !== 0) throw new Error(`code ${body.code}`);
  return `${count} machines listed`;
});
await checkJson('Jetski pool snapshot', 'https://qubic.jetskipool.ai/pools_latest.json', (body) => {
  const epoch = body.NETWORKSTATS?.data?.epoch;
  const price = body.NETWORKSTATS?.data?.qubic_price_usd;
  return `epoch ${epoch}, QUBIC $${price}`;
});

section('Local tooling (optional)');
const docker = spawnSync('docker', ['version', '--format', '{{.Server.Version}}'], {
  encoding: 'utf8',
  shell: process.platform === 'win32',
});
if (docker.status === 0 && docker.stdout.trim()) ok('Docker daemon', docker.stdout.trim());
else warn('Docker daemon', 'not running - only needed for local miner integration tests');

const ssh = spawnSync('ssh', ['-V'], { encoding: 'utf8', shell: process.platform === 'win32' });
if (ssh.status === 0) ok('OpenSSH client', (ssh.stderr || ssh.stdout).trim());
else warn('OpenSSH client', 'not found - the console uses the ssh2 library, so this is optional');

const keygenPath = findExecutable('ssh-keygen');
if (keygenPath) ok('ssh-keygen', keygenPath);
else {
  warn(
    'ssh-keygen',
    'not found - the console generates its own SSH key with it, so a rental would be unreachable',
  );
}

console.log(
  `\n${failures === 0 ? 'All required checks passed.' : `${failures} check(s) failed.`}`,
);
process.exit(failures === 0 ? 0 : 1);
