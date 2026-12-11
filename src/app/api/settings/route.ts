import { jsonOk, withErrorHandling } from '@/lib/api';
import { encryptSecret } from '@/lib/crypto';
import { buildSetupStatus } from '@/lib/services/dashboard';
import { fetchProviderMarketplace } from '@/lib/providers';
import { storeApiKey, verifyApiKey } from '@/lib/services/rental';
import { assertTrustedRequest } from '@/lib/security';
import { mutateState, pushEvent } from '@/lib/store';
import { parseBody, settingsSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Current settings. The API token is never included. */
export const GET = withErrorHandling(async () => {
  return jsonOk(buildSetupStatus());
});

/** Update settings. Supply `cloreApiKey` to replace the stored token. */
export const PATCH = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const input = await parseBody(request, settingsSchema);

  if (input.clearApiKey) {
    mutateState((state) => {
      state.settings.cloreApiKey = undefined;
      state.settings.updatedAt = Date.now();
    });
    pushEvent({
      severity: 'warn',
      scope: 'engine',
      message: 'The Clore API token was removed from this machine.',
    });
  }

  if (input.cloreApiKey) {
    const verification = await verifyApiKey(input.cloreApiKey);
    if (!verification.ok) {
      return jsonOk({ ok: false, error: verification.message }, 422);
    }
    storeApiKey(input.cloreApiKey);
    pushEvent({
      severity: 'success',
      scope: 'engine',
      message: 'Clore API token updated.',
    });
  }

  if (input.clearProviderApiKey && input.provider) {
    mutateState((state) => {
      state.settings.providerApiKeys = { ...(state.settings.providerApiKeys ?? {}) };
      delete state.settings.providerApiKeys[input.provider!];
      state.settings.updatedAt = Date.now();
    });
    pushEvent({ severity: 'warn', scope: 'engine', message: `${input.provider} API key removed.` });
  }

  if (input.providerApiKey && input.provider) {
    const verification = await fetchProviderMarketplace(input.provider, input.providerApiKey);
    if (verification.error) {
      return jsonOk({ ok: false, error: `${verification.providerName} rejected the API key: ${verification.error}` }, 422);
    }
    mutateState((state) => {
      state.settings.providerApiKeys = {
        ...(state.settings.providerApiKeys ?? {}),
        [input.provider!]: encryptSecret(input.providerApiKey!),
      };
      state.settings.updatedAt = Date.now();
    });
    pushEvent({ severity: 'success', scope: 'engine', message: `${verification.providerName} API key updated.` });
  }

  mutateState((state) => {
    if (input.currency) state.settings.currency = input.currency;
    if (input.image) state.settings.image = input.image;
    if (input.workerAliasPrefix) state.settings.workerAliasPrefix = input.workerAliasPrefix;
    if (input.pollIntervalMs) state.settings.pollIntervalMs = input.pollIntervalMs;
    if (input.autoDeployMiner !== undefined) {
      state.settings.autoDeployMiner = input.autoDeployMiner;
    }
    if (input.miningMode !== undefined) {
      state.settings.miningMode = input.miningMode;
    }
    if (input.autoTerminateUnprofitable !== undefined) {
      state.settings.autoTerminateUnprofitable = input.autoTerminateUnprofitable;
    }
    if (input.minProfitUsdPerDay !== undefined) {
      state.settings.minProfitUsdPerDay = input.minProfitUsdPerDay;
    }
    if (input.stopMinerOnExpiry !== undefined) {
      state.settings.stopMinerOnExpiry = input.stopMinerOnExpiry;
    }
    if (input.pinHostKeys !== undefined) {
      state.settings.pinHostKeys = input.pinHostKeys;
    }
    if (input.qubicWallet) state.settings.qubicWallet = input.qubicWallet;
    if (input.pearlWallet) state.settings.pearlWallet = input.pearlWallet.toLowerCase();

    // The compute cluster's keys are secrets, so they are stored encrypted
    // like the Clore token rather than in the clear.
    if (input.coordinatorUrl !== undefined) {
      state.settings.cluster = { ...(state.settings.cluster ?? {}) };
      state.settings.cluster.coordinatorUrl = input.coordinatorUrl || undefined;
    }
    if (input.coordinatorOrderId !== undefined) {
      state.settings.cluster = { ...(state.settings.cluster ?? {}) };
      state.settings.cluster.coordinatorOrderId = input.coordinatorOrderId || undefined;
    }
    if (input.clusterClientKey) {
      state.settings.cluster = { ...(state.settings.cluster ?? {}) };
      state.settings.cluster.clientKey = encryptSecret(input.clusterClientKey);
    }
    if (input.clusterWorkerKey) {
      state.settings.cluster = { ...(state.settings.cluster ?? {}) };
      state.settings.cluster.workerKey = encryptSecret(input.clusterWorkerKey);
    }

    state.settings.updatedAt = Date.now();
  });

  return jsonOk({ ok: true, status: buildSetupStatus() });
});
