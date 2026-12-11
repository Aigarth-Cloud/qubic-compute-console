import { describe, expect, it } from 'vitest';
import fs from 'node:fs';

import {
  buildSetupArgs,
  buildStartArgs,
  buildLauncherScript,
  buildDeployLockCommand,
  buildDeployUnlockCommand,
  buildPreflightCommand,
  buildDirectBinaryDownloadCommand,
  buildStartCommand,
  buildStopCommand,
  writeLauncherScript,
  MINER_DEPLOY_LOCK_PATH,
  MINER_DOWNLOAD_HOSTS,
  MINER_LOG_REMOTE_PATH,
  MINER_CONFIG_REMOTE_PATH,
  OFFICIAL_MINER_ARCHIVE_URLS,
  PINNED_MINER_BINARY_SHA256,
  QLI_CLIENT_VERSION,
  QLI_CLIENT_SHA256,
} from '@/lib/miner/binary';

describe('standalone miner arguments', () => {
  const base = {
    alias: 'qrc-42',
    wallet: 'PWNOUTXYZ',
    mode: 'pplns' as const,
    useGpu: true,
    useCpu: true,
  };

  it('prepares a verified QLI client and configures PPS on the same wallet', () => {
    const qli = { ...base, mode: 'qli' as const };
    const download = buildDirectBinaryDownloadCommand('qli');
    expect(download).toContain(QLI_CLIENT_VERSION);
    expect(download).toContain(QLI_CLIENT_SHA256);
    expect(download).toContain('direct-download-ok');
    expect(buildPreflightCommand('qli')).toContain('wps.qubic.li');
    const launcher = buildLauncherScript(qli);
    expect(launcher).toContain('"pps":true');
    expect(launcher).toContain('PWNOUTXYZ');
    expect(launcher).toContain('appsettings.json.part');
  });

  it('uses the single-dash flags the client binary actually accepts', () => {
    const args = buildSetupArgs(base);

    // The client prints its usage and exits when given the double-dash
    // form, which is indistinguishable from a crash from the outside.
    expect(args).toContain('-wallet');
    expect(args).toContain('-workername');
    expect(args).toContain('-pplns');
    expect(args).not.toContain('--wallet');
    expect(args).not.toContain('--workername');
    expect(args).not.toContain('--pplns');
  });

  it('passes the wallet and alias in order right after their flags', () => {
    const args = buildSetupArgs(base);
    expect(args[0]).toBe('-wallet');
    expect(args[1]).toBe('PWNOUTXYZ');
    expect(args[2]).toBe('-workername');
    expect(args[3]).toBe('qrc-42');
  });

  it('keeps the setup flags and the start flag apart', () => {
    // Mixing them and putting -start first makes the client save its
    // configuration, print "Run with -start to start mining" and exit 0
    // without ever contacting the pool.
    expect(buildSetupArgs(base)).not.toContain('-start');
    expect(buildStartArgs()).toEqual(['-start']);
  });

  it('selects the solo pool by leaving out the pool flag', () => {
    // The client binary has no `-solo` flag: solo is its default and
    // `-pplns` is what opts into PPLNS. Passing `-solo` makes it reject the
    // argument list, so it writes no configuration and exits with "wallet is
    // required" - the wallet was in the list, the client never read it.
    const args = buildSetupArgs({ ...base, mode: 'solo' });
    expect(args).not.toContain('-pplns');
    expect(args).not.toContain('-solo');
    expect(args).not.toContain('--solo');
    // The wallet still comes first, so a rejected flag cannot cost it.
    expect(args[0]).toBe('-wallet');
    expect(args[1]).toBe('PWNOUTXYZ');
  });

  it('uses every thread when no count is given', () => {
    const args = buildSetupArgs(base);
    const index = args.indexOf('-threads');
    expect(index).toBeGreaterThan(-1);
    expect(args[index + 1]).toBe('0');
  });

  it('uses the requested thread count when given', () => {
    const args = buildSetupArgs({ ...base, threads: 16 });
    const index = args.indexOf('-threads');
    expect(args[index + 1]).toBe('16');
  });

  it('pins a reserved miner CPU set and selects only its GPU', () => {
    const reserved = { ...base, gpuCards: '0', cpuAffinity: '0-7', threads: 8 };
    const args = buildSetupArgs(reserved);
    expect(args[args.indexOf('-gpu-cards') + 1]).toBe('0');
    expect(buildLauncherScript(reserved)).toContain("taskset -c '0-7'");
  });

  it('omits the GPU flags when the GPU is not used', () => {
    const args = buildSetupArgs({ ...base, useGpu: false });
    expect(args).not.toContain('-gpu');
    expect(args).not.toContain('-gpu-version');
    expect(args).not.toContain('-gpu-cards');
  });

  it('names the CUDA trainer explicitly when the GPU is used', () => {
    const args = buildSetupArgs({ ...base, gpuVersion: 'CUDA', gpuCards: 'all' });
    expect(args).toContain('-gpu');
    expect(args[args.indexOf('-gpu-version') + 1]).toBe('CUDA');
    expect(args[args.indexOf('-gpu-cards') + 1]).toBe('all');
  });

  it('omits the CPU flags when the CPU is not used', () => {
    const args = buildSetupArgs({ ...base, useCpu: false });
    expect(args).not.toContain('-cpu');
    expect(args).not.toContain('-threads');
  });
});

describe('launcher script', () => {
  const options = {
    alias: 'qrc-42',
    wallet: 'PWNOUTXYZ',
    mode: 'pplns' as const,
    useGpu: true,
    useCpu: true,
  };

  it('restarts the client when it exits', () => {
    const script = buildLauncherScript(options);
    expect(script).toContain('while true; do');
    expect(script).toContain('qrc-watchdog');
    expect(script).toContain('restarting in 10s');
  });

  it('configures the client and starts it, in that order', () => {
    const script = buildLauncherScript(options);
    const configAt = script.indexOf('applying configuration');
    const startAt = script.indexOf('-start');
    expect(configAt).toBeGreaterThan(-1);
    expect(startAt).toBeGreaterThan(configAt);
  });

  it('starts mining with -start on its own, reading appsettings.json', () => {
    const script = buildLauncherScript(options);
    expect(script).toContain("'-start'");
  });

  it('runs the client at low priority so sshd is not starved', () => {
    const script = buildLauncherScript({ ...options, nice: 5 });
    expect(script).toContain('nice -n 5');
  });

  it('quotes the alias and wallet so they cannot break the command', () => {
    const script = buildLauncherScript({ ...options, alias: "q'; rm -rf /; echo '" });
    expect(script).not.toContain("alias: 'q'; rm -rf /; echo ''");
    expect(script).toContain("'\\''");
  });

  it('appends the watchdog message to the log the console reads', () => {
    expect(buildLauncherScript(options)).toContain(MINER_LOG_REMOTE_PATH);
  });

  it('rebuilds the configuration from the flags instead of trusting a stale file', () => {
    // The client keeps the pool of an existing appsettings.json when no pool
    // flag is given, and solo is only the default for a file that does not
    // exist yet. So the launcher deletes the configuration before it applies
    // the flags - without this, a rig switched from PPLNS back to solo keeps
    // mining on the shared pool.
    const script = buildLauncherScript(options);
    expect(script).toContain(`rm -f '${MINER_CONFIG_REMOTE_PATH}'`);
    expect(script.indexOf('rm -f')).toBeGreaterThan(-1);
    expect(script.indexOf('rm -f')).toBeLessThan(script.indexOf('-wallet'));
  });

  it('writes a launcher for a pool switch without touching the client binary', () => {
    // A switch only needs the launcher: the binary is already on the machine
    // and the pool is chosen by a flag in the launcher. The file name carries
    // the mode, so a switch never overwrites the launcher a deployment in
    // flight is about to upload.
    const path = writeLauncherScript({ ...options, mode: 'solo' });
    expect(path).toContain('qrc-42');
    expect(path).toContain('solo');
    const script = fs.readFileSync(path, 'utf8');
    expect(script).toContain("'PWNOUTXYZ'");
    expect(script).not.toContain('-pplns');
    expect(script).not.toContain('-solo');
  });

  it('keeps the pool flag out of a solo launcher and in a PPLNS one', () => {
    const solo = fs.readFileSync(writeLauncherScript({ ...options, mode: 'solo' }), 'utf8');
    const pplns = fs.readFileSync(writeLauncherScript({ ...options, mode: 'pplns' }), 'utf8');
    expect(solo).not.toContain('-pplns');
    expect(pplns).toContain("'-pplns'");
  });
});

describe('remote commands', () => {
  it('detaches the client from the SSH session', () => {
    // Without setsid the client shares the SSH session's process group and
    // is killed when the tunnel drops - which is what stopped the first run.
    const command = buildStartCommand();
    expect(command).toContain('setsid');
    expect(command).toContain('nohup');
    expect(command).toContain('</dev/null');
    expect(command).toContain(`>>'${MINER_LOG_REMOTE_PATH}'`);
  });

  it('produces a command a POSIX shell accepts', () => {
    // `cmd & && next` is a syntax error, and the background operator has to
    // be followed by a plain separator.
    const command = buildStartCommand();
    expect(command).not.toContain('& &&');
    expect(command).not.toContain('&& (');
    expect(command).toContain('; }');
  });

  it('records the pid so the console can find the process again', () => {
    expect(buildStartCommand()).toContain('miner.pid');
  });

  /**
   * The start command names the client and the launcher by their real paths,
   * so a `pkill -f` in the same command line would match the very shell
   * running it and kill the command halfway through. Stopping is a separate
   * command for that reason.
   */
  it('does not kill anything itself', () => {
    const command = buildStartCommand();

    expect(command).not.toContain('pkill');
  });

  /**
   * The engine's auto-deploy and an operator pressing the button can both be
   * in flight on the same order. They interleave as stop, stop, upload,
   * upload, start, start, and the machine is left with two launchers: two
   * clients fight over the summary API port and cancel each other's work, so
   * the rig reports a healthy hash rate and never earns a share. That
   * happened on 2026-11-07 on order 2415724.
   */
  it('takes a lock that only one deploy can hold', () => {
    const command = buildDeployLockCommand();

    // `mkdir` is atomic on POSIX, so exactly one deploy can create it.
    expect(command).toContain(`mkdir "$d"`);
    expect(command).toContain('acquired');
    expect(command).toContain('busy');
  });

  it('breaks a lock that was abandoned rather than waiting for ever', () => {
    const command = buildDeployLockCommand();

    expect(command).toContain('$d/started');
    expect(command).toContain('rm -rf "$d"');
    expect(command).toContain('3600');
  });

  it('releases the lock', () => {
    expect(buildDeployUnlockCommand()).toContain(MINER_DEPLOY_LOCK_PATH);
  });

  it('uses a pattern that cannot match the shell running it', () => {
    // `pkill -f qubjetski-Client` would match the very command doing the
    // killing and take the SSH session down with it.
    const command = buildStopCommand();
    expect(command).toContain('qubjetski[-]Client');
    expect(command).not.toContain('qubjetski-Client');
    expect(command).toContain('run-miner[.]sh');
    expect(command).not.toContain('run-miner.sh');
  });

  it('checks every host the client needs to reach', () => {
    const command = buildPreflightCommand();
    for (const host of MINER_DOWNLOAD_HOSTS) {
      expect(command).toContain(host);
    }
    expect(command).toContain('tcp443');
  });

  it('downloads the official release on the rental and verifies it before replacing the binary', () => {
    const command = buildDirectBinaryDownloadCommand('pplns');

    expect(command).toContain(OFFICIAL_MINER_ARCHIVE_URLS.pplns);
    expect(command).toContain('curl --fail --location');
    expect(command).toContain('wget --tries=3');
    expect(command).toContain('curl and wget unavailable');
    expect(command).toContain('tar -xOzf');
    expect(command).toContain('sha256sum');
    expect(command).toContain(PINNED_MINER_BINARY_SHA256);
    expect(command).toContain('mv -f');
    expect(command).toContain('direct-download-ok');
    expect(command).toContain('.part');
  });
});
