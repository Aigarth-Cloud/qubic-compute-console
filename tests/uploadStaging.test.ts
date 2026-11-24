import { describe, expect, it } from 'vitest';

import { buildUploadInstallCommand } from '@/lib/ssh/client';

/**
 * Uploads are staged next to their destination and renamed into place.
 *
 * The staging name has to be unique to one upload attempt. Two deployments of
 * the same file can be in flight at once - the engine's auto-deploy and an
 * operator pressing the button - and on 2026-11-07 they shared a staging name
 * on order 2415724. The first attempt to finish renamed the file out from
 * under the second, and the second failed with "No such file or directory"
 * on a machine whose miner was in fact running and hashing. The console
 * recorded that rig as failed.
 */
describe('the upload install command', () => {
  it('stages a compressed upload under its own token', () => {
    const command = buildUploadInstallCommand('/root/jetski/qubjetski-Client', 0o755, true, 'partabc123');

    expect(command).toContain('/root/jetski/qubjetski-Client.partabc123.gz');
    expect(command).toContain('/root/jetski/qubjetski-Client.partabc123.expanded');
  });

  it('stages an uncompressed upload under its own token', () => {
    const command = buildUploadInstallCommand('/root/jetski/qubjetski-Client', 0o755, false, 'partabc123');

    expect(command).toContain('/root/jetski/qubjetski-Client.partabc123');
    expect(command).not.toContain('.gz');
  });

  it('gives two attempts at the same file different staging names', () => {
    const first = buildUploadInstallCommand('/root/jetski/qubjetski-Client', 0o755, true, 'partaaa111');
    const second = buildUploadInstallCommand('/root/jetski/qubjetski-Client', 0o755, true, 'partbbb222');

    expect(first).not.toBe(second);
    expect(first).toContain('partaaa111');
    expect(second).toContain('partbbb222');
  });

  it('renames into the final path, so the installed file is never half-written', () => {
    const command = buildUploadInstallCommand('/root/jetski/qubjetski-Client', 0o755, true, 'partabc123');

    expect(command).toContain('mv -f');
    expect(command).toContain("'/root/jetski/qubjetski-Client'");
    // The rename has to be the last step, and every step before it has to
    // have succeeded.
    expect(command.indexOf('mv -f')).toBeGreaterThan(command.indexOf('gunzip'));
    expect(command.split('&&').length).toBeGreaterThanOrEqual(3);
  });

  it('recreates the destination directory and reports a missing staged file clearly', () => {
    const command = buildUploadInstallCommand('/root/jetski/qubjetski-Client', 0o755, true, 'partabc123');

    expect(command).toContain("mkdir -p '/root/jetski'");
    expect(command).toContain("staged compressed upload is missing or empty");
    expect(command).toContain("test -s '/root/jetski/qubjetski-Client.partabc123.gz'");
  });

  it('strips anything that could mean something to a shell out of the token', () => {
    const command = buildUploadInstallCommand('/root/jetski/qubjetski-Client', 0o755, true, 'a;rm -rf /;b');

    // Everything that is not a letter, a digit, a dot, a dash or an
    // underscore is dropped, so the separators and the spaces in the attempt
    // never reach the command line.
    expect(command).not.toContain('rm -rf');
    expect(command).not.toContain("qubjetski-Client.a;rm");
    expect(command).toContain('arm-rfb');
  });
});
