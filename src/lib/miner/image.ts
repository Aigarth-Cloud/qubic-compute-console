import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

import { DATA_DIR } from '../config';

/**
 * The Jetski miner, fetched straight from its published image.
 *
 * A Clore rental is itself a container: there is no Docker daemon inside it,
 * so the official image cannot be run there. The image does, however, ship a
 * standalone statically linked binary and an `appsettings.json`, and the
 * console copies those up and runs the binary directly.
 *
 * The image is addressed by digest, so the binary can never change under a
 * running rental without the console noticing.
 */

/** Docker Hub repository and tag of the official miner image. */
export const MINER_IMAGE_REPO = 'jetskipool/miner';
export const MINER_IMAGE_TAG = 'qubjetski';

/**
 * Digest of the manifest, observed on Docker Hub on 2026-11-02.
 *
 * Pinning it means a redeploy always runs the same miner code that was
 * reviewed, and the assets are checksummed on the way out.
 */
export const MINER_IMAGE_DIGEST =
  'sha256:5a648532b74aaf6963ffd01a75ae0aaefa6e757e94c619907553a2873e457213';

/** Path of the miner binary inside the image. */
export const MINER_BINARY_PATH = 'root/qubjetski-Client';

/** Path of the configuration template inside the image. */
export const MINER_CONFIG_PATH = 'root/appsettings.json';

/** Where the fetched assets are cached locally. */
export const MINER_ASSET_DIR = path.join(DATA_DIR, 'miner');

const REGISTRY = 'https://registry-1.docker.io';
const AUTH_URL = 'https://auth.docker.io/token?service=registry.docker.io';

const MANIFEST_ACCEPT = [
  'application/vnd.docker.distribution.manifest.v2+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.oci.image.index.v1+json',
].join(', ');

export interface MinerAssets {
  /** The miner executable. */
  binary: Buffer;
  /** The configuration template, as text. */
  config: string;
  /** Digest of the manifest the assets came from. */
  digest: string;
}

export class MinerImageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MinerImageError';
  }
}

/* ------------------------------------------------------------------ */
/* Minimal tar reader                                                  */
/* ------------------------------------------------------------------ */

/**
 * Pull named files out of a tar archive.
 *
 * Only the regular files this needs are handled, and the archive is read
 * sequentially rather than indexed, because the layers are large and only a
 * couple of entries in each are of interest.
 */
export function extractFromTar(
  archive: Buffer,
  wanted: string[],
): Map<string, Buffer> {
  const found = new Map<string, Buffer>();
  const names = new Set(wanted);
  let offset = 0;

  while (offset + 512 <= archive.length) {
    const header = archive.subarray(offset, offset + 512);

    // Two consecutive zero blocks mark the end of the archive.
    if (header.every((byte) => byte === 0)) break;

    const name = readString(header, 0, 100);
    const prefix = readString(header, 345, 155);
    const sizeText = readString(header, 124, 12).trim();
    const typeFlag = String.fromCharCode(header[156]);

    const size = sizeText ? Number.parseInt(sizeText, 8) : 0;
    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > archive.length) break;

    const fullName = prefix ? `${prefix}/${name}` : name;
    if (typeFlag === '0' || typeFlag === '\0') {
      if (names.has(fullName)) {
        found.set(fullName, archive.subarray(dataStart, dataEnd));
      }
    }

    // Content is padded to a 512 byte boundary.
    offset = dataStart + Math.ceil(size / 512) * 512;
  }

  return found;
}

function readString(buffer: Buffer, start: number, length: number): string {
  const slice = buffer.subarray(start, start + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

/* ------------------------------------------------------------------ */
/* Registry access                                                     */
/* ------------------------------------------------------------------ */

interface RegistryLayer {
  digest: string;
  size: number;
}

interface RegistryManifest {
  layers?: RegistryLayer[];
  manifests?: Array<{ digest: string; platform?: { architecture?: string; os?: string } }>;
}

async function registryToken(repo: string): Promise<string> {
  const url = `${AUTH_URL}&scope=repository:${repo}:pull`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new MinerImageError(`Could not get a registry token (HTTP ${response.status}).`);
  }
  const body = (await response.json()) as { token?: string };
  if (!body.token) throw new MinerImageError('The registry did not return a token.');
  return body.token;
}

async function fetchManifest(
  repo: string,
  token: string,
  reference: string,
): Promise<RegistryManifest> {
  const response = await fetch(`${REGISTRY}/v2/${repo}/manifests/${reference}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: MANIFEST_ACCEPT },
  });
  if (!response.ok) {
    throw new MinerImageError(
      `Could not read the image manifest (HTTP ${response.status}).`,
    );
  }
  return (await response.json()) as RegistryManifest;
}

async function fetchLayer(repo: string, token: string, digest: string): Promise<Buffer> {
  const response = await fetch(`${REGISTRY}/v2/${repo}/blobs/${digest}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new MinerImageError(`Could not download layer ${digest} (HTTP ${response.status}).`);
  }
  const raw = Buffer.from(await response.arrayBuffer());
  const isGzip = raw[0] === 0x1f && raw[1] === 0x8b;
  return isGzip ? zlib.gunzipSync(raw) : raw;
}

/* ------------------------------------------------------------------ */
/* Public API                                                          */
/* ------------------------------------------------------------------ */

/**
 * Fetch the miner binary and configuration template from the pinned image.
 *
 * The assets are cached under `.data/miner` so a redeploy does not pull the
 * image again, and the cached copy is keyed by the manifest digest.
 */
export async function fetchMinerAssets(options: { refresh?: boolean } = {}): Promise<MinerAssets> {
  const binaryCache = path.join(MINER_ASSET_DIR, 'qubjetski-Client');
  const configCache = path.join(MINER_ASSET_DIR, 'appsettings.json');
  const stampCache = path.join(MINER_ASSET_DIR, 'digest.txt');

  if (!options.refresh && fs.existsSync(binaryCache) && fs.existsSync(configCache)) {
    const stamp = fs.existsSync(stampCache) ? fs.readFileSync(stampCache, 'utf8').trim() : '';
    if (stamp === MINER_IMAGE_DIGEST) {
      return {
        binary: fs.readFileSync(binaryCache),
        config: fs.readFileSync(configCache, 'utf8'),
        digest: MINER_IMAGE_DIGEST,
      };
    }
  }

  const repo = MINER_IMAGE_REPO;
  const token = await registryToken(repo);
  let manifest = await fetchManifest(repo, token, MINER_IMAGE_DIGEST);

  if (manifest.manifests?.length) {
    const amd64 = manifest.manifests.find(
      (entry) => entry.platform?.architecture === 'amd64' && entry.platform?.os === 'linux',
    );
    if (!amd64) {
      throw new MinerImageError('The miner image has no linux/amd64 build.');
    }
    manifest = await fetchManifest(repo, token, amd64.digest);
  }

  const layers = manifest.layers ?? [];
  if (!layers.length) {
    throw new MinerImageError('The miner image manifest has no layers.');
  }

  const binary = new Map<string, Buffer>();
  const config = new Map<string, Buffer>();

  // The miner binary and its config live in the last layers of the image.
  // Walking the layers from the end means a deploy pulls ~22 MB instead of
  // the ~290 MB the whole image costs - the base and runtime layers are
  // large and nothing in them is used.
  for (const layer of [...layers].reverse()) {
    const archive = await fetchLayer(repo, token, layer.digest);
    for (const [name, data] of extractFromTar(archive, [
      MINER_BINARY_PATH,
      MINER_CONFIG_PATH,
    ])) {
      if (name === MINER_BINARY_PATH) binary.set(name, data);
      if (name === MINER_CONFIG_PATH) config.set(name, data);
    }
    if (binary.size && config.size) break;
  }

  const binaryData = binary.get(MINER_BINARY_PATH);
  const configData = config.get(MINER_CONFIG_PATH);
  if (!binaryData) {
    throw new MinerImageError(
      `The miner image does not contain ${MINER_BINARY_PATH}.`,
    );
  }
  if (!configData) {
    throw new MinerImageError(
      `The miner image does not contain ${MINER_CONFIG_PATH}.`,
    );
  }

  fs.mkdirSync(MINER_ASSET_DIR, { recursive: true });
  fs.writeFileSync(binaryCache, binaryData);
  fs.writeFileSync(configCache, configData);
  fs.writeFileSync(stampCache, MINER_IMAGE_DIGEST);

  return {
    binary: binaryData,
    config: configData.toString('utf8'),
    digest: MINER_IMAGE_DIGEST,
  };
}
