import { describe, expect, it } from 'vitest';

import {
  buildRunArgs,
  buildRunCommand,
  parseMinerLogs,
  hasActivityEvidence,
  containerNameFor,
  parseCpuFlags,
} from '@/lib/miner/deploy';
import { shellQuote } from '@/lib/ssh/client';

describe('miner command construction', () => {
  it('produces the argument list the image entrypoint expects', () => {
    const args = buildRunArgs({
      containerName: 'qubic-jetski-42',
      alias: 'qrc-42',
      wallet: 'ABCDEF',
      image: 'jetskipool/miner:qubjetski@sha256:abc',
    });

    expect(args).toEqual([
      'run',
      '-d',
      '--name',
      'qubic-jetski-42',
      '--restart',
      'unless-stopped',
      '--gpus',
      'all',
      'jetskipool/miner:qubjetski@sha256:abc',
      '--pplns',
      '--wallet',
      'ABCDEF',
      '--workername',
      'qrc-42',
      '--gpu',
    ]);
  });

  it('omits the GPU flag when CPU mining was chosen', () => {
    const args = buildRunArgs({
      containerName: 'c',
      alias: 'a',
      wallet: 'W',
      useGpu: false,
      useCpu: true,
      threads: 8,
    });
    expect(args).not.toContain('--gpus');
    expect(args).not.toContain('--gpu');
    expect(args).toContain('--cpu');
    expect(args).toContain('--threads');
  });

  it('selects the solo pool when asked', () => {
    const args = buildRunArgs({
      containerName: 'c',
      alias: 'a',
      wallet: 'W',
      mode: 'solo',
    });
    expect(args).toContain('--solo');
    expect(args).not.toContain('--pplns');
  });
});

describe('shell quoting', () => {
  it('quotes a plain value safely', () => {
    expect(shellQuote('abc')).toBe("'abc'");
  });

  it('neutralises a single quote', () => {
    expect(shellQuote("a'b")).toBe("'a'\\''b'");
  });

  it('neutralises command substitution', () => {
    const quoted = shellQuote('$(rm -rf /)');
    expect(quoted).toBe("'$(rm -rf /)'");
    expect(quoted.startsWith("'")).toBe(true);
  });

  it('keeps the whole command on one shell-safe line', () => {
    const command = buildRunCommand({
      containerName: 'qubic-jetski-1',
      alias: 'qrc-1',
      wallet: 'WALLET',
    });
    expect(command.startsWith('docker ')).toBe(true);
    expect(command).toContain("'--pplns'");
    expect(command).toContain("'qrc-1'");
  });
});

describe('log parsing', () => {
  it('extracts a hash rate with a unit', () => {
    const lines = parseMinerLogs('2026-11-02T10:00:00Z Speed: 1.25 MH/s');
    expect(lines).toHaveLength(1);
    expect(lines[0].hashRate).toBeCloseTo(1_250_000, 0);
  });

  /**
   * The standalone client logs its own timestamp and level, and reports its
   * hash rate in `it/s` rather than `H/s`. Without this the log panel showed
   * every line stamped with the time it was fetched rather than the time it
   * was written, and showed no hash rate at all.
   */
  it('reads the standalone client log format', () => {
    const lines = parseMinerLogs(
      'QUBJETSKI 2026-11-04 01:03:50.684 [INFO] E:237 | SHARES: 0/0 (R:0) | [AVX512] 13.4k it/s | [CUDA] 1.09k it/s | 14.2k avg it/s',
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].text).toContain('[AVX512] 13.4k it/s');
    expect(lines[0].text.startsWith('QUBJETSKI')).toBe(false);
    // Both trainers are running at once, so the rate is the sum of them.
    expect(lines[0].hashRate).toBeCloseTo(14_490, 0);
    expect(lines[0].t).toBe(Date.parse('2026-11-04T01:03:50.684Z'));
  });

  it('adds up the trainer rates on a client log line', () => {
    const lines = parseMinerLogs(
      'QUBJETSKI 2026-11-04 14:36:49.953 [INFO] E:238 | SHARES: 0/0 (R:0) | [AVX2] 6.05k it/s | [CUDA] 800 it/s | 6.92k avg it/s',
    );
    expect(lines[0].hashRate).toBeCloseTo(6_850, 0);
  });

  it('takes the level from the client tag', () => {
    const lines = parseMinerLogs(
      [
        'QUBJETSKI 2026-11-04 01:03:50.684 [WARN] worker output error | stream=stdout',
        'QUBJETSKI 2026-11-04 01:03:51.684 [ERROR] pool login failed',
      ].join('\n'),
    );
    expect(lines[0].level).toBe('warn');
    expect(lines[1].level).toBe('error');
  });

  it('still parses the docker timestamp shape', () => {
    const lines = parseMinerLogs('2026-11-02T10:00:00Z Speed: 1.25 MH/s');
    expect(lines[0].t).toBe(Date.parse('2026-11-02T10:00:00Z'));
    expect(lines[0].text).toBe('Speed: 1.25 MH/s');
  });

  it('marks errors and warnings', () => {
    const lines = parseMinerLogs(
      [
        '2026-11-02T10:00:00Z ERROR: cannot reach pool',
        '2026-11-02T10:00:01Z warning: retrying',
        '2026-11-02T10:00:02Z connected to pplns.jtskxpool.ai',
      ].join('\n'),
    );
    expect(lines[0].level).toBe('error');
    expect(lines[1].level).toBe('warn');
    expect(lines[2].level).toBe('success');
  });

  it('ignores blank lines and keeps the timestamp', () => {
    const lines = parseMinerLogs('2026-11-02T10:00:00Z hello\n\n   \n2026-11-02T10:00:05Z bye');
    expect(lines).toHaveLength(2);
    expect(lines[0].t).toBe(Date.parse('2026-11-02T10:00:00Z'));
  });

  it('does not invent a hash rate from ordinary text', () => {
    const lines = parseMinerLogs('nothing interesting here');
    expect(lines[0].hashRate).toBeUndefined();
  });
});

describe('activity detection', () => {
  it('treats a confirmed pool heartbeat as activity', () => {
    expect(hasActivityEvidence({ activityConfirmed: true })).toBe(true);
  });

  it('treats a measured hash rate as activity', () => {
    expect(hasActivityEvidence({ hashRate: 1000 })).toBe(true);
  });

  it('treats a hash rate inside the log as activity', () => {
    expect(
      hasActivityEvidence({
        logLines: [{ t: 1, text: 'x', level: 'info', hashRate: 55 }],
      }),
    ).toBe(true);
  });

  it('does not treat a running container alone as activity', () => {
    expect(hasActivityEvidence({ activityConfirmed: false })).toBe(false);
  });
});

describe('container naming', () => {
  it('derives a stable name from the order id', () => {
    expect(containerNameFor(42)).toBe('qubic-jetski-42');
  });
});

describe('CPU feature detection', () => {
  /**
   * Linux reports the VNNI flag as `avx512_vnni`, with an underscore. The
   * console used to grep for `avx512vnni` only, so a Threadripper PRO 9985WX
   * was reported as "AVX-512 without VNNI" and the console warned about a
   * trainer that was in fact running at 64k it/s.
   */
  it('recognises VNNI under the spelling Linux uses', () => {
    const flags = parseCpuFlags('avx512f\navx512_vnni\navx2');

    expect(flags.avx512).toBe(true);
    expect(flags.avx512vnni).toBe(true);
    expect(flags.avx2).toBe(true);
  });

  it('also recognises VNNI without the underscore', () => {
    const flags = parseCpuFlags('avx512f\navx512vnni\navx2');

    expect(flags.avx512vnni).toBe(true);
  });

  it('reports a Skylake-SP as AVX-512 without VNNI', () => {
    const flags = parseCpuFlags('avx512f\navx2');

    expect(flags.avx512).toBe(true);
    expect(flags.avx512vnni).toBe(false);
    expect(flags.avx2).toBe(true);
  });

  it('does not mistake another flag for VNNI', () => {
    const flags = parseCpuFlags('avx512f\navx512_bf16\navx512vbmi\navx2');

    expect(flags.avx512vnni).toBe(false);
  });

  it('reports nothing when the greps found nothing', () => {
    const flags = parseCpuFlags('');

    expect(flags.avx512).toBe(false);
    expect(flags.avx512vnni).toBe(false);
    expect(flags.avx2).toBe(false);
  });
});
