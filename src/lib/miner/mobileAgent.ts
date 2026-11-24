import { z } from 'zod';

/**
 * The Android miner is an execution agent, not a second rental client.
 * Keep pool/mode selection explicit because pools do not share one universal
 * meaning for SOLO, PPLNS, or PPS.
 */
export const mobileMinerModeSchema = z.enum(['solo', 'pplns', 'pps']);
export type MobileMinerMode = z.infer<typeof mobileMinerModeSchema>;

export const mobilePoolIdSchema = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);

export const mobileMinerConfigSchema = z.object({
  poolId: mobilePoolIdSchema,
  endpoint: z.string().url(),
  mode: mobileMinerModeSchema,
  // Qubic identities are 60-character uppercase base-26 IDs. This checks
  // shape only; the native/core layer must perform checksum validation.
  payoutId: z.string().regex(/^[A-Z]{60}$/),
  alias: z.string().trim().min(1).max(64),
  threads: z.number().int().min(1).max(256),
  allowMeteredNetwork: z.boolean().default(false),
  allowBattery: z.boolean().default(false),
  maxTemperatureC: z.number().int().min(45).max(95).default(75),
});

export type MobileMinerConfig = z.infer<typeof mobileMinerConfigSchema>;

export type MobilePoolCapabilities = {
  poolId: string;
  modes: readonly MobileMinerMode[];
  transport: 'websocket' | 'stratum' | 'custom';
  requiresPoolToken: boolean;
};

export type MobileAgentHello = {
  protocol: 1;
  deviceId: string;
  appVersion: string;
  coreVersion: string;
  platform: 'android-arm64';
  capabilities: {
    modes: readonly MobileMinerMode[];
    maxThreads: number;
  };
};

export type MobileAgentHeartbeat = {
  deviceId: string;
  state: 'stopped' | 'starting' | 'running' | 'paused' | 'error';
  poolId?: string;
  mode?: MobileMinerMode;
  hashRate?: number;
  shares?: number;
  solutions?: number;
  temperatureC?: number;
  batteryPercent?: number;
  observedAt: number;
};

export function validateMobileMinerConfig(input: unknown): MobileMinerConfig {
  return mobileMinerConfigSchema.parse(input);
}

export function supportsMode(
  capabilities: MobilePoolCapabilities,
  mode: MobileMinerMode,
): boolean {
  return capabilities.modes.includes(mode);
}

export function assertSupportedMode(
  capabilities: MobilePoolCapabilities,
  config: Pick<MobileMinerConfig, 'poolId' | 'mode'>,
): void {
  if (capabilities.poolId !== config.poolId) {
    throw new Error(`Pool capability mismatch: expected ${capabilities.poolId}`);
  }
  if (!supportsMode(capabilities, config.mode)) {
    throw new Error(`Pool ${config.poolId} does not support ${config.mode} mode`);
  }
}

export function buildMobileAgentHello(
  deviceId: string,
  appVersion: string,
  coreVersion: string,
  maxThreads: number,
  modes: readonly MobileMinerMode[],
): MobileAgentHello {
  if (!/^android-[a-z0-9-]{3,64}$/.test(deviceId)) {
    throw new Error('deviceId must be an opaque android-* identifier');
  }
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(appVersion)) {
    throw new Error('appVersion must use semantic versioning');
  }
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(coreVersion)) {
    throw new Error('coreVersion must use semantic versioning');
  }
  if (!Number.isInteger(maxThreads) || maxThreads < 1 || maxThreads > 256) {
    throw new Error('maxThreads must be an integer from 1 to 256');
  }
  return {
    protocol: 1,
    deviceId,
    appVersion,
    coreVersion,
    platform: 'android-arm64',
    capabilities: { modes: [...new Set(modes)], maxThreads },
  };
}

export function isFreshHeartbeat(
  heartbeat: MobileAgentHeartbeat,
  now = Date.now(),
  maxAgeMs = 90_000,
): boolean {
  return (
    Number.isFinite(heartbeat.observedAt) &&
    heartbeat.observedAt <= now &&
    now - heartbeat.observedAt <= maxAgeMs
  );
}

export function reconnectDelayMs(attempt: number): number {
  const safeAttempt = Math.max(0, Math.min(8, Math.floor(attempt)));
  return Math.min(60_000, 1_000 * 2 ** safeAttempt);
}
