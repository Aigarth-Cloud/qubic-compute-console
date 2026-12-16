import { describe, expect, it } from 'vitest';
import { buildPearlInstallCommand } from '@/lib/miner/binary';
import { parsePearlRelease } from '@/lib/miner/pearlRelease';

const release = {
  tag_name: '0.0.28',
  draft: false,
  prerelease: false,
  assets: [{
    name: 'JETSKI-Miner-Linux-0.0.28.tar.gz',
    browser_download_url: 'https://github.com/jtskxx/JETSKI-Miner/releases/download/0.0.28/JETSKI-Miner-Linux-0.0.28.tar.gz',
    digest: `sha256:${'a'.repeat(64)}`,
    size: 47_070_421,
  }],
};

describe('current Jetski Pearl miner release', () => {
  it('takes the stable Linux archive and its published digest', () => {
    expect(parsePearlRelease(release)).toEqual({
      version: '0.0.28',
      url: release.assets[0].browser_download_url,
      sha256: 'a'.repeat(64),
    });
  });

  it('rejects pre-releases, unverified assets and redirected hosts', () => {
    expect(() => parsePearlRelease({ ...release, prerelease: true })).toThrow();
    expect(() => parsePearlRelease({ ...release, assets: [{ ...release.assets[0], digest: null }] })).toThrow();
    expect(() => parsePearlRelease({ ...release, assets: [{ ...release.assets[0], browser_download_url: 'https://example.com/miner.tar.gz' }] })).toThrow();
  });

  it('verifies the archive before staging and replacing the executable', () => {
    const command = buildPearlInstallCommand(parsePearlRelease(release));
    expect(command.indexOf('sha256sum')).toBeLessThan(command.indexOf('mv -f'));
    expect(command).toContain('official Jetski archive hash mismatch');
    expect(command).toContain('JETSKI-Miner.part');
    expect(command).toContain('verified-jetski-install');
    expect(command).not.toContain('0.0.26');
  });
});
