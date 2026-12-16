/**
 * Resolve the current official JETSKI-Miner Linux release. The Pearl path
 * uses this miner, not the separate qubjetski QUBIC client.
 */
const RELEASE_API = 'https://api.github.com/repos/jtskxx/JETSKI-Miner/releases/latest';

export interface PearlRelease {
  version: string;
  url: string;
  sha256: string;
}

export function parsePearlRelease(value: unknown): PearlRelease {
  if (!value || typeof value !== 'object') throw new Error('Jetski release metadata is invalid.');
  const release = value as { tag_name?: unknown; draft?: unknown; prerelease?: unknown; assets?: unknown };
  const version = release.tag_name;
  if (release.draft || release.prerelease || typeof version !== 'string' || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Jetski latest release has no stable version.');
  }
  if (!Array.isArray(release.assets)) throw new Error('Jetski latest release has no assets.');
  const name = `JETSKI-Miner-Linux-${version}.tar.gz`;
  const expectedUrl = `https://github.com/jtskxx/JETSKI-Miner/releases/download/${version}/${name}`;
  const asset = release.assets.find((item: unknown) =>
    item && typeof item === 'object' && (item as { name?: unknown }).name === name,
  ) as { browser_download_url?: unknown; digest?: unknown; size?: unknown } | undefined;
  if (!asset || asset.browser_download_url !== expectedUrl ||
      typeof asset.digest !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      typeof asset.size !== 'number' || asset.size < 1_000_000) {
    throw new Error('Jetski Linux release lacks a verified official archive.');
  }
  return { version, url: expectedUrl, sha256: asset.digest.slice(7) };
}

export async function latestPearlRelease(fetcher: typeof fetch = fetch): Promise<PearlRelease> {
  const response = await fetcher(RELEASE_API, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'qubic-rental-console' },
    cache: 'no-store',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`Could not check Jetski's latest release (HTTP ${response.status}).`);
  return parsePearlRelease(await response.json());
}
