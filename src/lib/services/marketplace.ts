import { CloreClient, usdPricePerDay, usdSpotPricePerDay } from '../clore/client';
import { deriveRates } from '../profitability';
import { classifyCpuTrainer } from '../cpuTrainer';
import type { CloreServer } from '../types';
import type { MarketplaceQuery } from '../validation';

/**
 * Marketplace listing and filtering.
 *
 * Clore returns ~2,700 machines in one response, so the listing is filtered
 * and sorted in memory. The raw response is cached briefly to keep the UI
 * responsive without hammering the API's one-request-per-second limit.
 */

export interface MarketplaceEntry {
  id: number;
  label: string;
  gpu?: string;
  gpuArray?: string[];
  cpu?: string;
  cpuTrainer?: 'avx512' | 'avx2' | 'dead' | 'unknown';
  cpus?: string;
  ramGb?: number;
  disk?: string;
  cudaVersion?: string;
  country?: string;
  downloadMbps?: number;
  uploadMbps?: number;
  ratingAvg?: number;
  ratingCount?: number;
  reliability?: number;
  autoRenewAllowed: boolean;
  partialGpuRental: boolean;
  rented: boolean;
  maxRentalSeconds?: number;
  onDemandUsdPerDay: number;
  spotUsdPerDay: number;
  onDemandClore?: number;
  onDemandBtc?: number;
}

let cache: { servers: CloreServer[]; fetchedAt: number } | null = null;
const CACHE_TTL_MS = 60_000;

export async function fetchMarketplace(
  clore: CloreClient,
  options: { force?: boolean } = {},
): Promise<CloreServer[]> {
  if (!options.force && cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.servers;
  }
  const servers = await clore.getMarketplace();
  cache = { servers, fetchedAt: Date.now() };
  return servers;
}

export function clearMarketplaceCache(): void {
  cache = null;
}

export function toEntry(server: CloreServer): MarketplaceEntry {
  const specs = server.specs ?? {};
  const gpuArray = Array.isArray(server.gpu_array) ? server.gpu_array : undefined;
  return {
    id: server.id,
    label: buildLabel(server),
    gpu: specs.gpu,
    gpuArray,
    cpu: specs.cpu,
    cpuTrainer: classifyCpuTrainer(specs.cpu),
    cpus: specs.cpus,
    ramGb: specs.ram,
    disk: specs.disk,
    cudaVersion: server.cuda_version,
    country: specs.net?.cc,
    downloadMbps: specs.net?.down,
    uploadMbps: specs.net?.up,
    ratingAvg: server.rating?.avg,
    ratingCount: server.rating?.cnt,
    reliability: server.reliability,
    autoRenewAllowed: server.auto_renew_allowed !== false,
    partialGpuRental: Boolean(server.partial_gpu_rental),
    rented: Boolean(server.rented),
    maxRentalSeconds: server.mrl,
    onDemandUsdPerDay: usdPricePerDay(server),
    spotUsdPerDay: usdSpotPricePerDay(server),
    onDemandClore: server.price?.on_demand?.['CLORE-Blockchain'],
    onDemandBtc: server.price?.on_demand?.bitcoin,
  };
}

function buildLabel(server: CloreServer): string {
  const specs = server.specs ?? {};
  const parts: string[] = [];
  if (specs.gpu) parts.push(specs.gpu);
  else if (server.gpu_array?.length) parts.push(server.gpu_array.join(' + '));
  if (specs.ram) parts.push(`${specs.ram} GB`);
  if (specs.cpus) parts.push(specs.cpus);
  return parts.join(' | ') || `Machine ${server.id}`;
}

export interface MarketplaceResult {
  entries: MarketplaceEntry[];
  total: number;
  /** How many machines matched before the limit was applied. */
  matched: number;
  currencyRates: ReturnType<typeof deriveRates>;
  fetchedAt: number;
}

export function filterMarketplace(
  servers: CloreServer[],
  query: MarketplaceQuery,
): MarketplaceResult {
  let list = servers;

  if (query.availableOnly) list = list.filter((s) => !s.rented);

  if (query.search) {
    const needle = query.search.toLowerCase();
    list = list.filter((server) => {
      const specs = server.specs ?? {};
      const haystack = [
        specs.gpu,
        specs.cpu,
        specs.cpus,
        specs.mb,
        server.gpu_array?.join(' '),
        specs.net?.cc,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(needle);
    });
  }

  if (query.gpu) {
    const needle = query.gpu.toLowerCase();
    list = list.filter((server) => {
      const specs = server.specs ?? {};
      const haystack = `${specs.gpu ?? ''} ${server.gpu_array?.join(' ') ?? ''}`.toLowerCase();
      return haystack.includes(needle);
    });
  }

  if (query.cpuOnly) {
    list = list.filter((server) => !server.specs?.gpu);
  }

  const entries = list.map(toEntry);

  if (typeof query.maxPrice === 'number') {
    const filtered = entries.filter((e) => e.onDemandUsdPerDay <= query.maxPrice!);
    entries.length = 0;
    entries.push(...filtered);
  }

  const sort = query.sort ?? 'default';
  const sorted = [...entries];
  if (sort === 'price-asc') sorted.sort((a, b) => a.onDemandUsdPerDay - b.onDemandUsdPerDay);
  else if (sort === 'price-desc') sorted.sort((a, b) => b.onDemandUsdPerDay - a.onDemandUsdPerDay);
  else if (sort === 'reliability') {
    sorted.sort(
      (a, b) =>
        (b.ratingAvg ?? 0) - (a.ratingAvg ?? 0) ||
        (b.ratingCount ?? 0) - (a.ratingCount ?? 0),
    );
  }

  const matched = sorted.length;
  const limited = sorted.slice(0, query.limit ?? 60);

  const withUsd = servers.find((s) => s.price?.on_demand?.['USD-Blockchain']);
  const currencyRates = deriveRates(withUsd?.price ?? {});

  return {
    entries: limited,
    total: servers.length,
    matched,
    currencyRates,
    fetchedAt: cache?.fetchedAt ?? Date.now(),
  };
}
