import { decryptSecret } from './crypto';
import type { AppSettings } from './types';

/** External GPU marketplaces supported by the console. */
export type ExternalProviderId =
  | 'vast'
  | 'runpod'
  | 'tensordock'
  | 'akash'
  | 'hivenet'
  | 'vultr'
  | 'computerdar'
  | 'oracle-arm'
  | 'aws-arm'
  | 'gcp-arm'
  | 'genymotion'
  | 'browserstack'
  | 'aws-device-farm'
  | 'kobiton';

export interface ProviderDefinition {
  id: ExternalProviderId;
  name: string;
  requiresApiKey: boolean;
  supportsSsh: boolean;
  /** Some providers are credential connections for research, not marketplaces. */
  connectionOnly?: boolean;
  category?: 'gpu-marketplace' | 'arm-cloud' | 'android-lab' | 'device-farm';
  externalUrl?: string;
}

export const PROVIDERS: ProviderDefinition[] = [
  { id: 'vast', name: 'Vast.ai', requiresApiKey: true, supportsSsh: true },
  { id: 'runpod', name: 'Runpod', requiresApiKey: true, supportsSsh: true },
  { id: 'tensordock', name: 'TensorDock', requiresApiKey: true, supportsSsh: true },
  { id: 'akash', name: 'Akash', requiresApiKey: false, supportsSsh: false },
  { id: 'hivenet', name: 'Hivenet', requiresApiKey: true, supportsSsh: true },
  { id: 'vultr', name: 'Vultr', requiresApiKey: true, supportsSsh: true },
  { id: 'computerdar', name: 'ComputeRadar', requiresApiKey: false, supportsSsh: false },
  { id: 'oracle-arm', name: 'Oracle Cloud ARM', requiresApiKey: true, supportsSsh: true, connectionOnly: true, category: 'arm-cloud', externalUrl: 'https://www.oracle.com/cloud/compute/' },
  { id: 'aws-arm', name: 'AWS Graviton', requiresApiKey: true, supportsSsh: true, connectionOnly: true, category: 'arm-cloud', externalUrl: 'https://aws.amazon.com/ec2/graviton/' },
  { id: 'gcp-arm', name: 'Google Cloud ARM', requiresApiKey: true, supportsSsh: true, connectionOnly: true, category: 'arm-cloud', externalUrl: 'https://cloud.google.com/compute/docs/general-purpose-machines' },
  { id: 'genymotion', name: 'Genymotion Cloud', requiresApiKey: true, supportsSsh: false, connectionOnly: true, category: 'android-lab', externalUrl: 'https://www.genymotion.com/product-cloud/' },
  { id: 'browserstack', name: 'BrowserStack Real Devices', requiresApiKey: true, supportsSsh: false, connectionOnly: true, category: 'device-farm', externalUrl: 'https://www.browserstack.com/app-automate' },
  { id: 'aws-device-farm', name: 'AWS Device Farm', requiresApiKey: true, supportsSsh: false, connectionOnly: true, category: 'device-farm', externalUrl: 'https://aws.amazon.com/device-farm/' },
  { id: 'kobiton', name: 'Kobiton', requiresApiKey: true, supportsSsh: false, connectionOnly: true, category: 'device-farm', externalUrl: 'https://kobiton.com/' },
];

export interface ProviderOffer {
  provider: ExternalProviderId;
  providerName: string;
  id: string;
  label: string;
  gpu?: string;
  ramGb?: number;
  cpu?: string;
  country?: string;
  priceUsdPerHour?: number;
  priceUsdPerDay?: number;
  available: boolean;
  supportsSsh: boolean;
  note?: string;
  externalUrl?: string;
}

export interface ProviderMarketplaceResult {
  provider: ExternalProviderId;
  providerName: string;
  configured: boolean;
  offers: ProviderOffer[];
  error?: string;
  note?: string;
  externalUrl?: string;
  fetchedAt: number;
}

export interface ProviderBalance {
  provider: ExternalProviderId;
  providerName: string;
  balanceUsd?: number;
  supported: boolean;
  error?: string;
  fetchedAt: number;
}

export interface ProviderRentalResult {
  provider: ExternalProviderId;
  resourceId: string;
  status: 'pending' | 'active';
  ssh?: { host: string; port: number; user: string; publicKey?: string };
  priceUsdPerHour?: number;
  label: string;
}

export interface ProviderRentalStatus {
  status: 'pending' | 'active' | 'expired';
  ssh?: { host: string; port: number; user: string; publicKey?: string };
}

type JsonRecord = Record<string, unknown>;

const FETCH_TIMEOUT_MS = 20_000;

function number(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function records(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter((item): item is JsonRecord => Boolean(item && typeof item === 'object'));
  if (value && typeof value === 'object') {
    const object = value as JsonRecord;
    for (const key of ['offers', 'gpuTypes', 'instances', 'providers', 'hostnodes']) {
      if (Array.isArray(object[key])) return records(object[key]);
    }
  }
  return [];
}

function firstNumber(...values: unknown[]): number | undefined {
  for (const value of values) {
    const parsed = number(value);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
}

async function getJson(url: string, headers: Record<string, string>): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    const body = await response.text();
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 180)}`);
    return body ? (JSON.parse(body) as unknown) : {};
  } finally {
    clearTimeout(timer);
  }
}

async function requestJson(
  url: string,
  init: RequestInit & { json?: unknown },
): Promise<JsonRecord> {
  const headers = new Headers(init.headers);
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    init.body = JSON.stringify(init.json);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(url, { ...init, headers, signal: controller.signal });
    const body = await response.text();
    const parsed = body ? (JSON.parse(body) as JsonRecord) : {};
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${body.slice(0, 240)}`);
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

function bearer(key: string): Record<string, string> {
  return { Authorization: `Bearer ${key}`, Accept: 'application/json' };
}

async function vast(key: string): Promise<ProviderOffer[]> {
  const body = await getJson('https://cloud.vast.ai/api/v0/bundles/', bearer(key));
  return records(body).map((offer, index) => {
    const gpu = text(offer.gpu_name) ?? text(offer.gpu_name_display);
    const price = number(offer.dph_total) ?? number(offer.dph);
    return {
      provider: 'vast',
      providerName: 'Vast.ai',
      id: String(offer.id ?? `vast-${index}`),
      label: gpu ?? 'Vast.ai GPU offer',
      gpu,
      ramGb: number(offer.cpu_ram) ? Number(offer.cpu_ram) / 1024 : undefined,
      cpu: text(offer.cpu_name),
      country: text(offer.geolocation) ?? text(offer.location),
      priceUsdPerHour: price,
      priceUsdPerDay: price === undefined ? undefined : price * 24,
      available: offer.rented !== true && offer.disabled !== true,
      supportsSsh: true,
      note: text(offer.reliability) ? `Reliability ${text(offer.reliability)}` : undefined,
    };
  });
}

async function runpod(key: string): Promise<ProviderOffer[]> {
  const response = await fetch('https://api.runpod.io/graphql', {
    method: 'POST',
    headers: { ...bearer(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: `query { gpuTypes { id displayName memoryInGb securePrice communityPrice } }`,
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body = (await response.json()) as JsonRecord;
  if (!response.ok || body.errors) throw new Error(`Runpod rejected the request (${response.status}).`);
  const data = (body.data as JsonRecord | undefined)?.gpuTypes;
  return records(data).map((gpu, index) => {
    const price = number(gpu.communityPrice) ?? number(gpu.securePrice);
    return {
      provider: 'runpod',
      providerName: 'Runpod',
      id: String(gpu.id ?? `runpod-${index}`),
      label: text(gpu.displayName) ?? text(gpu.id) ?? 'Runpod GPU',
      gpu: text(gpu.displayName) ?? text(gpu.id),
      ramGb: number(gpu.memoryInGb),
      priceUsdPerHour: price,
      priceUsdPerDay: price === undefined ? undefined : price * 24,
      available: true,
      supportsSsh: true,
      note: 'GPU type catalog; exact pod availability is checked during creation.',
    };
  });
}

async function tensordock(key: string): Promise<ProviderOffer[]> {
  const body = await getJson('https://dashboard.tensordock.com/api/v2/hostnodes', bearer(key));
  return records(body).flatMap((host, index) => {
    const attributes = (host.attributes as JsonRecord | undefined) ?? host;
    const gpus = attributes.gpus;
    const gpuRecords = records(gpus);
    const source = gpuRecords.length ? gpuRecords : [attributes];
    return source.map((gpu, gpuIndex) => {
      const price = number(gpu.rateHourly) ?? number(gpu.priceHourly) ?? number(attributes.rateHourly);
      const label = text(gpu.name) ?? text(gpu.model) ?? text(gpu.gpuModel) ?? 'TensorDock GPU';
      return {
        provider: 'tensordock' as const,
        providerName: 'TensorDock',
        id: String(host.id ?? `tensordock-${index}-${gpuIndex}`),
        label,
        gpu: label,
        ramGb: number(gpu.ramGb) ?? number(attributes.ramGb),
        cpu: text(attributes.cpuModel),
        country: text(attributes.location) ?? text(attributes.region),
        priceUsdPerHour: price,
        priceUsdPerDay: price === undefined ? undefined : price * 24,
        available: attributes.online !== false && attributes.available !== false,
        supportsSsh: true,
      };
    });
  });
}

async function akash(): Promise<ProviderOffer[]> {
  const body = await getJson('https://console-api.akash.network/v1/providers', {
    Accept: 'application/json',
  });
  return records(body).flatMap((provider, index) => {
    const models = records(provider.gpuModels);
    return models.map((gpu, gpuIndex) => ({
      provider: 'akash' as const,
      providerName: 'Akash',
      id: `${String(provider.owner ?? index)}-${gpuIndex}`,
      label: text(gpu.model) ?? 'Akash GPU provider',
      gpu: text(gpu.model),
      country: text(provider.region) ?? text(provider.location),
      available: provider.isOnline === true && number((provider.stats as JsonRecord | undefined)?.gpu) !== 0,
      supportsSsh: false,
      note: 'Provider availability only; Akash uses SDL bids and container leases.',
    }));
  });
}

async function hivenet(key: string): Promise<ProviderOffer[]> {
  const body = await getJson('https://api.hivecompute.ai/v1/presets?size=200', bearer(key));
  return records((body as JsonRecord).data).filter((preset) => {
    const gpu = text(preset.gpu);
    return !gpu || gpu === '0' || gpu.toLowerCase() === 'none';
  }).map((preset, index) => {
    const price = Number(text(preset.price_discounted) ?? text(preset.hourly_price));
    const cpu = text(preset.cpu);
    return {
      provider: 'hivenet' as const,
      providerName: 'Hivenet',
      id: String(preset.id ?? `hivenet-${index}`),
      label: `${cpu ?? '?'} vCPU · ${text(preset.location) ?? text(preset.region) ?? 'Hivenet'}`,
      cpu: cpu ? `${cpu} vCPU` : undefined,
      ramGb: Number(text(preset.memory)) || undefined,
      country: text(preset.region),
      priceUsdPerHour: Number.isFinite(price) ? price : undefined,
      priceUsdPerDay: Number.isFinite(price) ? price * 24 : undefined,
      available: true,
      supportsSsh: true,
      note: 'Preset discovery; Hivenet public API does not currently expose instance creation.',
      externalUrl: 'https://console.hivecompute.ai',
    };
  });
}

async function vultr(key: string): Promise<ProviderOffer[]> {
  const [plansBody, regionsBody] = await Promise.all([
    getJson('https://api.vultr.com/v2/plans?type=vc2', bearer(key)),
    getJson('https://api.vultr.com/v2/regions', bearer(key)),
  ]);
  const plans = records((plansBody as JsonRecord).plans);
  const regions = records((regionsBody as JsonRecord).regions).filter((region) => region.country !== undefined).slice(0, 30);
  return regions.flatMap((region) => plans.map((plan, index) => {
    const price = firstNumber(plan.monthly_cost, plan.monthlyCost);
    const id = `${text(region.id) ?? 'region'}:${text(plan.id) ?? index}`;
    return {
      provider: 'vultr' as const,
      providerName: 'Vultr',
      id,
      label: `${text(plan.id) ?? 'Vultr plan'} · ${text(region.city) ?? text(region.id) ?? 'region'}`,
      cpu: firstNumber(plan.vcpu_count, plan.vcpus) ? `${firstNumber(plan.vcpu_count, plan.vcpus)} vCPU` : undefined,
      ramGb: firstNumber(plan.ram, plan.ram_mb) ? (firstNumber(plan.ram, plan.ram_mb)! > 1024 ? firstNumber(plan.ram, plan.ram_mb)! / 1024 : firstNumber(plan.ram, plan.ram_mb)) : undefined,
      country: text(region.country),
      priceUsdPerHour: price === undefined ? undefined : price / 730,
      priceUsdPerDay: price === undefined ? undefined : (price / 730) * 24,
      available: true,
      supportsSsh: true,
      note: 'Vultr Cloud Compute plan; availability is confirmed during creation.',
      externalUrl: 'https://my.vultr.com/deploy',
    };
  })).slice(0, 120);
}

async function computerdar(): Promise<ProviderOffer[]> {
  const body = await getJson('https://getcomputeradar.com/api/catalog?type=cloud&available=1&hasPrice=1&sort=price-hour-asc&limit=12', { Accept: 'application/json' });
  return records((body as JsonRecord).offers).map((offer) => {
    const price = firstNumber(offer.priceHourly);
    const vcpus = firstNumber(offer.cpuVcpus);
    const cpuModel = text(offer.cpuModel);
    return {
      provider: 'computerdar' as const,
      providerName: 'ComputeRadar',
      id: text(offer.id) ?? 'computerdar-offer',
      label: text(offer.title) ?? 'ComputeRadar CPU offer',
      cpu: cpuModel ? `${vcpus ?? '?'} vCPU · ${cpuModel}` : vcpus ? `${vcpus} vCPU` : undefined,
      ramGb: firstNumber(offer.ramGb),
      country: text(offer.location),
      priceUsdPerHour: price,
      priceUsdPerDay: price === undefined ? undefined : price * 24,
      available: offer.available === true,
      supportsSsh: false,
      note: 'Discovery only: ComputeRadar verifies and forwards order requests; it does not provision directly.',
      externalUrl: 'https://getcomputeradar.com/use-cases/cpu-compute',
    };
  });
}

async function providerBalance(provider: ExternalProviderId, key: string): Promise<number> {
  if (provider === 'vast') {
    const body = (await getJson('https://console.vast.ai/api/v0/users/current/', bearer(key))) as JsonRecord;
    const user = (body.user as JsonRecord | undefined) ?? body;
    const balance = firstNumber(user.credit, user.balance, body.credit, body.balance);
    if (balance === undefined) throw new Error('Vast did not return a USD credit balance.');
    return balance;
  }

  if (provider === 'runpod') {
    const response = await fetch('https://api.runpod.io/graphql', {
      method: 'POST',
      headers: { ...bearer(key), 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: 'query { myself { clientBalance } }' }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    const body = (await response.json()) as JsonRecord;
    if (!response.ok || body.errors) throw new Error(`Runpod rejected the balance request (${response.status}).`);
    const myself = (body.data as JsonRecord | undefined)?.myself as JsonRecord | undefined;
    const balance = firstNumber(myself?.clientBalance);
    if (balance === undefined) throw new Error('Runpod did not return a USD credit balance.');
    return balance;
  }

  if (provider === 'vultr') {
    const body = await getJson('https://api.vultr.com/v2/account', bearer(key)) as JsonRecord;
    const balance = firstNumber(body.balance, body.balance_usd, body.current_balance);
    if (balance === undefined) throw new Error('Vultr did not return an account balance.');
    return balance;
  }

  throw new Error(`${PROVIDERS.find((item) => item.id === provider)?.name ?? provider} does not expose a balance endpoint.`);
}

function externalSessionId(provider: ExternalProviderId, resourceId: string): number {
  let hash = 0;
  for (const character of `${provider}:${resourceId}`) hash = (hash * 31 + character.charCodeAt(0)) | 0;
  // Keep the internal id positive because the existing worker/deployment
  // routes validate order ids as positive integers. The provider-native id is
  // retained separately in providerResourceId.
  return 2_000_000_000 + (Math.abs(hash) % 900_000_000);
}

export function makeExternalSessionId(provider: ExternalProviderId, resourceId: string): number {
  return externalSessionId(provider, resourceId);
}

export async function createProviderRental(input: {
  provider: 'vast' | 'runpod' | 'vultr';
  key: string;
  offerId: string;
  label: string;
  image: string;
  publicKey: string;
}): Promise<ProviderRentalResult> {
  if (input.provider === 'vast') {
    // Vast requires the account SSH key before an SSH launch can be reached.
    try {
      await requestJson('https://console.vast.ai/api/v0/ssh/', {
        method: 'POST',
        headers: bearer(input.key),
        json: { ssh_key: input.publicKey },
      });
    } catch (error) {
      const message = (error as Error).message;
      if (!message.includes('409')) throw new Error(`Vast SSH key registration failed: ${message}`);
    }
    const body = await requestJson(`https://console.vast.ai/api/v0/asks/${encodeURIComponent(input.offerId)}/`, {
      method: 'PUT',
      headers: bearer(input.key),
      json: {
        client_id: 'me',
        image: input.image,
        disk: 20,
        runtype: 'ssh_direct',
        label: input.label,
        env: { '-p 22:22': '1' },
      },
    });
    const resourceId = text(body.new_contract) ?? text(body.id);
    if (!resourceId) throw new Error('Vast did not return an instance id.');
    return { provider: 'vast', resourceId, status: 'pending', label: input.label };
  }

  if (input.provider === 'vultr') {
    const [region, plan] = input.offerId.split(':', 2);
    if (!region || !plan) throw new Error('Vultr offer is missing its region or plan.');
    const keys = await requestJson('https://api.vultr.com/v2/ssh-keys', {
      method: 'POST',
      headers: bearer(input.key),
      json: { name: input.label.slice(0, 50), ssh_key: input.publicKey },
    });
    const sshKeyId = text((keys.ssh_key as JsonRecord | undefined)?.id) ?? text(keys.id);
    if (!sshKeyId) throw new Error('Vultr did not return an SSH key id.');
    const body = await requestJson('https://api.vultr.com/v2/instances', {
      method: 'POST',
      headers: bearer(input.key),
      json: { region, plan, os_id: 1743, label: input.label, sshkey_id: [sshKeyId], activation_email: false },
    });
    const resourceId = text((body.instance as JsonRecord | undefined)?.id) ?? text(body.id);
    if (!resourceId) throw new Error('Vultr did not return an instance id.');
    return { provider: 'vultr', resourceId, status: 'pending', label: input.label };
  }

  const response = await fetch('https://api.runpod.io/graphql', {
    method: 'POST',
    headers: { ...bearer(input.key), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: `mutation($input: PodFindAndDeployOnDemandInput!) {
        podFindAndDeployOnDemand(input: $input) { id }
      }`,
      variables: {
        input: {
          cloudType: 'ALL',
          name: input.label,
          imageName: input.image,
          gpuTypeId: input.offerId,
          gpuCount: 1,
          volumeInGb: 0,
          containerDiskInGb: 20,
          minVcpuCount: 2,
          minMemoryInGb: 4,
          volumeMountPath: '/workspace',
          ports: '22/tcp',
          dockerArgs: 'sleep infinity',
        },
      },
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body = (await response.json()) as JsonRecord;
  if (!response.ok || body.errors) throw new Error(`RunPod rejected the pod request (${response.status}).`);
  const pod = (body.data as JsonRecord | undefined)?.podFindAndDeployOnDemand as JsonRecord | undefined;
  const resourceId = text(pod?.id);
  if (!resourceId) throw new Error('RunPod did not return a pod id.');
  return { provider: 'runpod', resourceId, status: 'pending', label: input.label };
}

export async function destroyProviderRental(provider: 'vast' | 'runpod' | 'vultr', key: string, resourceId: string): Promise<void> {
  if (provider === 'vast') {
    await requestJson(`https://console.vast.ai/api/v0/instances/${encodeURIComponent(resourceId)}/`, {
      method: 'DELETE',
      headers: bearer(key),
    });
    return;
  }
  if (provider === 'vultr') {
    await requestJson(`https://api.vultr.com/v2/instances/${encodeURIComponent(resourceId)}`, {
      method: 'DELETE',
      headers: bearer(key),
    });
    return;
  }
  const response = await fetch('https://api.runpod.io/graphql', {
    method: 'POST',
    headers: { ...bearer(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: 'mutation($input: PodTerminateInput!) { podTerminate(input: $input) }',
      variables: { input: { podId: resourceId } },
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body = (await response.json()) as JsonRecord;
  if (!response.ok || body.errors) throw new Error(`RunPod rejected the pod termination (${response.status}).`);
}

export async function getProviderRentalStatus(
  provider: 'vast' | 'runpod' | 'vultr',
  key: string,
  resourceId: string,
): Promise<ProviderRentalStatus> {
  if (provider === 'vast') {
    const body = await getJson(`https://console.vast.ai/api/v0/instances/${encodeURIComponent(resourceId)}/`, bearer(key)) as JsonRecord;
    const instance = (body.instances as JsonRecord | undefined) ?? body;
    const status = text(instance.actual_status) ?? text(instance.status);
    const host = text(instance.ssh_host) ?? text(instance.public_ipaddr);
    const port = firstNumber(instance.ssh_port, instance.direct_port_end);
    return {
      status: status === 'running' && host && port ? 'active' : status === 'offline' ? 'expired' : 'pending',
      ssh: host && port ? { host, port, user: 'root' } : undefined,
    };
  }

  if (provider === 'vultr') {
    const body = await getJson(`https://api.vultr.com/v2/instances/${encodeURIComponent(resourceId)}`, bearer(key)) as JsonRecord;
    const instance = (body.instance as JsonRecord | undefined) ?? body;
    const status = text(instance.power_status) ?? text(instance.status);
    const host = text(instance.main_ip);
    return {
      status: status === 'running' && host ? 'active' : status === 'stopped' || status === 'pending' ? 'pending' : 'expired',
      ssh: host ? { host, port: 22, user: 'root' } : undefined,
    };
  }

  const response = await fetch('https://api.runpod.io/graphql', {
    method: 'POST',
    headers: { ...bearer(key), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query: `query($input: PodFilter!) {
        pod(input: $input) {
          id
          desiredStatus
          runtime { ports { ip isIpPublic privatePort publicPort type } }
        }
      }`,
      variables: { input: { podId: resourceId } },
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  const body = (await response.json()) as JsonRecord;
  if (!response.ok || body.errors) throw new Error(`RunPod rejected the pod status request (${response.status}).`);
  const pod = (body.data as JsonRecord | undefined)?.pod as JsonRecord | undefined;
  if (!pod) return { status: 'expired' };
  const runtime = pod.runtime as JsonRecord | undefined;
  const ports = records(runtime?.ports);
  const sshPort = ports.find((port) => number(port.privatePort) === 22 && number(port.publicPort));
  const host = text(sshPort?.ip);
  const publicPort = number(sshPort?.publicPort);
  const desiredStatus = text(pod.desiredStatus);
  return {
    status: desiredStatus === 'EXITED' ? 'expired' : host && publicPort ? 'active' : 'pending',
    ssh: host && publicPort ? { host, port: publicPort, user: 'root' } : undefined,
  };
}

export async function fetchProviderMarketplace(
  provider: ExternalProviderId,
  key?: string,
): Promise<ProviderMarketplaceResult> {
  const definition = PROVIDERS.find((item) => item.id === provider)!;
  const fetchedAt = Date.now();
  if (definition.requiresApiKey && !key) {
    return { provider, providerName: definition.name, configured: false, offers: [], fetchedAt };
  }
  if (definition.connectionOnly) {
    return {
      provider,
      providerName: definition.name,
      configured: Boolean(key),
      offers: [],
      note: 'Connected for future research allocation. Discovery and Provisioning are intentionally not enabled yet.',
      externalUrl: definition.externalUrl,
      fetchedAt,
    };
  }
  try {
    const offers = provider === 'vast'
      ? await vast(key!)
      : provider === 'runpod'
        ? await runpod(key!)
        : provider === 'tensordock'
          ? await tensordock(key!)
          : provider === 'akash'
            ? await akash()
            : provider === 'hivenet'
              ? await hivenet(key!)
              : provider === 'vultr'
                ? await vultr(key!)
                : await computerdar();
    return { provider, providerName: definition.name, configured: Boolean(key) || provider === 'akash' || provider === 'computerdar', offers, fetchedAt };
  } catch (error) {
    return {
      provider,
      providerName: definition.name,
      configured: Boolean(key) || provider === 'akash' || provider === 'computerdar',
      offers: [],
      error: (error as Error).message,
      fetchedAt,
    };
  }
}

export async function fetchConfiguredProviderMarketplaces(
  settings: Pick<AppSettings, 'providerApiKeys'>,
): Promise<ProviderMarketplaceResult[]> {
  const keys = settings.providerApiKeys ?? {};
  return Promise.all(
    PROVIDERS.map((provider) =>
      fetchProviderMarketplace(
        provider.id,
        provider.id === 'akash' ? undefined : decryptSecret(keys[provider.id]) ?? undefined,
      ),
    ),
  );
}

export async function fetchConfiguredProviderBalances(
  settings: Pick<AppSettings, 'providerApiKeys'>,
): Promise<ProviderBalance[]> {
  const keys = settings.providerApiKeys ?? {};
  const supported: ExternalProviderId[] = ['vast', 'runpod', 'vultr'];
  return Promise.all(
    supported.map(async (provider) => {
      const definition = PROVIDERS.find((item) => item.id === provider)!;
      const key = decryptSecret(keys[provider]) ?? undefined;
      const fetchedAt = Date.now();
      if (!key) {
        return { provider, providerName: definition.name, supported: true, fetchedAt };
      }
      try {
        return {
          provider,
          providerName: definition.name,
          balanceUsd: await providerBalance(provider, key),
          supported: true,
          fetchedAt,
        };
      } catch (error) {
        return {
          provider,
          providerName: definition.name,
          supported: true,
          error: (error as Error).message,
          fetchedAt,
        };
      }
    }),
  );
}
