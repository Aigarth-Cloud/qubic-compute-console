import { CloreClient } from '../clore/client';
import { decryptSecret } from '../crypto';
import { readState } from '../store';
import type { AppSettings } from '../types';

/** Shared helpers for the service layer. */

/** Current settings with the API token decrypted. */
export function currentSettings(): AppSettings & { apiKey: string | null } {
  const state = readState();
  return {
    ...state.settings,
    apiKey: decryptSecret(state.settings.cloreApiKey),
  };
}

/** A Clore client built from the stored token, or null when not configured. */
export function cloreClient(): CloreClient | null {
  const { apiKey } = currentSettings();
  if (!apiKey) return null;
  return new CloreClient(apiKey);
}

/** True when both required credentials are present. */
export function isConfigured(): boolean {
  const { apiKey, qubicWallet } = currentSettings();
  return Boolean(apiKey && qubicWallet);
}

/** Human label for a machine, e.g. "1x NVIDIA A10 - 222 GB RAM". */
export function machineLabel(specs: {
  gpu?: string;
  cpu?: string;
  ram?: number;
  gpus?: unknown;
}): string {
  const parts: string[] = [];
  if (specs.gpu) parts.push(specs.gpu);
  else if (Array.isArray(specs.gpus) && specs.gpus.length) {
    const names = specs.gpus
      .map((g) =>
        g && typeof g === 'object' && 'name' in g
          ? String((g as { name: unknown }).name)
          : String(g),
      )
      .slice(0, 3)
      .join(' + ');
    if (names) parts.push(names);
  }
  if (specs.ram) parts.push(`${specs.ram} GB RAM`);
  if (!parts.length && specs.cpu) parts.push(specs.cpu);
  return parts.join(' - ') || 'Unknown machine';
}
