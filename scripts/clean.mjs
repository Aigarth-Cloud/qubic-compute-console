#!/usr/bin/env node
/**
 * Remove the build output.
 *
 * A build directory holds generated type stubs for every route that existed
 * when it was written. When a route is removed, those stubs stay behind and
 * the type checker starts failing on files that are no longer in the tree.
 * Clearing the directory first makes a fresh clone and an updated clone
 * behave the same way.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const dirs =
  process.env.QRC_SURFACE === 'advanced'
    ? ['.next-advanced']
    : process.env.QRC_SURFACE === 'reastudio'
      ? ['.next-reastudio']
      : ['.next-core'];

for (const dir of dirs) {
  const target = path.join(root, dir);
  if (!fs.existsSync(target)) continue;
  fs.rmSync(target, { recursive: true, force: true });
  console.log(`[clean] removed ${dir}`);
}
