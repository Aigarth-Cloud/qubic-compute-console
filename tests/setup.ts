import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Give every test file its own data directory.
 *
 * `src/lib/config.ts` resolves `DATA_DIR` once, when it is first evaluated.
 * A test that imports it without setting `QRC_DATA_DIR` therefore points at
 * the repository's own `.data` directory, which means two things go wrong:
 *
 *   1. The test reads and writes the state of whatever console the developer
 *      happens to be running from this checkout.
 *   2. Several test workers end up on the same SQLite file at the same time,
 *      and the file-level lock they contend for is slow enough to push a
 *      small test past its time budget.
 *
 * A fresh temporary directory per test file removes both. Files that need
 * their own directory still set `QRC_DATA_DIR` themselves, and they do it
 * after this file runs, so their choice wins.
 */
process.env.QRC_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'qrc-test-'));
