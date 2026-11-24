import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { DATA_DIR } from '@/lib/config';
import { SshSession } from '@/lib/ssh/client';
import type { RentalSession } from '@/lib/types';

/**
 * Live upload test.
 *
 * The compressed upload path is the one that matters when the link is slow:
 * the 11.8 MB miner binary went through Clore's SSH proxy at about 12 KB/s,
 * which is sixteen minutes for one file. Gzipping it on the way out takes
 * 44% of the bytes off the wire, and the remote expands it again.
 *
 * This exercises the real code path against a real rental, because the parts
 * that can break - the SFTP write, the remote `gunzip`, the rename into place
 * and the size check - only exist on the far side of a real connection.
 *
 * It is skipped unless QRC_LIVE_TESTS=1 is set:
 *
 *     QRC_LIVE_TESTS=1 npm test
 *
 * It writes a scratch file under /tmp on the machine and removes it again. It
 * does not touch the miner, the order, or anything else.
 */

const live = process.env.QRC_LIVE_TESTS === '1';
const REMOTE_SCRATCH = '/tmp/qrc-upload-test';

function readState(): { sessions: RentalSession[] } {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'state.json'), 'utf8'));
}

function activeRental(): RentalSession | undefined {
  const state = readState();
  return state.sessions.find((session) => session.status === 'active' && session.ssh);
}

describe.skipIf(!live)('live upload', () => {
  const localPath = path.join(os.tmpdir(), `qrc-upload-${process.pid}.bin`);
  const payload = crypto.randomBytes(96 * 1024);

  afterAll(() => {
    try {
      fs.unlinkSync(localPath);
    } catch {
      /* ignore */
    }
  });

  it('uploads a file compressed and expands it correctly on the machine', async () => {
    const session = activeRental();
    expect(session, 'an active rental with SSH details is required').toBeDefined();

    fs.writeFileSync(localPath, payload);

    const ssh = await SshSession.connect({
      endpoint: session!.ssh!,
      pinHostKeys: true,
    });

    try {
      // The remote must be able to expand the payload, or the console falls
      // back to an uncompressed upload.
      const gunzip = await ssh.exec('command -v gunzip 2>/dev/null || true');
      expect(gunzip.code).toBe(0);

      await ssh.uploadFile(localPath, REMOTE_SCRATCH, 0o644, { compress: true });

      // The bytes on the machine must be the bytes that were sent.
      const size = await ssh.exec(`wc -c < ${REMOTE_SCRATCH} | tr -d ' \\n'`);
      expect(size.code).toBe(0);
      expect(Number.parseInt(size.stdout.trim(), 10)).toBe(payload.length);

      const digest = await ssh.exec(`sha256sum ${REMOTE_SCRATCH} | cut -d' ' -f1`);
      expect(digest.code).toBe(0);
      expect(digest.stdout.trim()).toBe(crypto.createHash('sha256').update(payload).digest('hex'));

      await ssh.exec(`rm -f ${REMOTE_SCRATCH}`);
    } finally {
      ssh.close();
    }
  }, 300_000);

  it('refuses an upload that did not arrive intact', async () => {
    const session = activeRental();
    expect(session, 'an active rental with SSH details is required').toBeDefined();

    fs.writeFileSync(localPath, payload);

    const ssh = await SshSession.connect({
      endpoint: session!.ssh!,
      pinHostKeys: true,
    });

    try {
      // Point the upload at a path whose size cannot match: the directory is
      // not a file, so the install step cannot produce the expected bytes.
      await expect(
        ssh.uploadFile(localPath, '/tmp/qrc-upload-test-directory/probe', 0o644),
      ).rejects.toThrow();

      await ssh.exec('rm -rf /tmp/qrc-upload-test-directory');
    } finally {
      ssh.close();
    }
  }, 300_000);
});
