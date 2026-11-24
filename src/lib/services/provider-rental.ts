import { decryptSecret } from '../crypto';
import {
  createProviderRental,
  destroyProviderRental,
  getProviderRentalStatus,
  makeExternalSessionId,
  type ProviderRentalResult,
} from '../providers';
import { pushEvent, readState, mutateState } from '../store';
import { ensureSshPublicKey } from '../ssh/client';
import type { RentalSession } from '../types';
import type { CreateProviderRentalInput } from '../validation';

export async function createExternalRental(input: CreateProviderRentalInput): Promise<{
  session: RentalSession;
  message: string;
}> {
  const state = readState();
  const storedKey = state.settings.providerApiKeys?.[input.provider];
  const key = storedKey ? decryptSecret(storedKey) : undefined;
  if (!key) throw new Error(`Add the ${input.provider} API key in Settings first.`);

  const result: ProviderRentalResult = await createProviderRental({
    provider: input.provider,
    key,
    offerId: input.offerId,
    label: input.label,
    image: input.image,
    publicKey: ensureSshPublicKey(),
  });
  const session: RentalSession = {
    id: makeExternalSessionId(input.provider, result.resourceId),
    provider: input.provider,
    providerResourceId: result.resourceId,
    serverId: Number(input.offerId) || 0,
    status: result.status,
    label: input.label,
    type: 'on-demand',
    currency: 'USD-Blockchain',
    pricePerDay: input.priceUsdPerHour * 24,
    pricePerDayUsd: input.priceUsdPerHour * 24,
    image: input.image,
    createdAt: Date.now(),
    ssh: result.ssh,
    confirmedByClore: false,
    notes: `${input.provider} rental · provider id ${result.resourceId}`,
  };
  mutateState((current) => {
    current.sessions.push(session);
  });
  pushEvent({
    severity: 'success',
    scope: 'clore',
    message: `Created ${input.provider} rental ${result.resourceId} for ${input.label}.`,
    orderId: session.id,
  });
  return {
    session,
    message: `${input.provider} rental submitted. The console will wait for SSH and deploy the miner when it is reachable.`,
  };
}

export async function cancelExternalRental(session: RentalSession): Promise<void> {
  if (!session.provider || session.provider === 'clore' || !session.providerResourceId) {
    throw new Error('This is not an external provider rental.');
  }
  const key = decryptSecret(readState().settings.providerApiKeys?.[session.provider]);
  if (!key) throw new Error(`The ${session.provider} API key is missing.`);
  await destroyProviderRental(session.provider as 'vast' | 'runpod' | 'vultr', key, session.providerResourceId);
}

export async function refreshExternalRental(session: RentalSession): Promise<{
  status: 'pending' | 'active' | 'expired';
  ssh?: RentalSession['ssh'];
}> {
  if (!session.provider || session.provider === 'clore' || !session.providerResourceId) {
    return { status: session.status === 'expired' ? 'expired' : 'active', ssh: session.ssh };
  }
  const key = decryptSecret(readState().settings.providerApiKeys?.[session.provider]);
  if (!key) throw new Error(`The ${session.provider} API key is missing.`);
  return getProviderRentalStatus(session.provider as 'vast' | 'runpod' | 'vultr', key, session.providerResourceId);
}
