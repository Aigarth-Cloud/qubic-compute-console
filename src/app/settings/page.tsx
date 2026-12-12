'use client';

import { useEffect, useMemo, useRef, useState } from 'react';

import { PageHeader } from '@/components/console/PageHeader';
import { PageSkeleton } from '@/components/console/PageSkeleton';
import { BppTimeZoneSetting } from '@/components/trading/BppTimeZoneSetting';
import { Icon } from '@/components/icons';
import {
  Badge,
  Button,
  Callout,
  Field,
  Panel,
  Select,
  Spinner,
  TextInput,
  Toggle,
} from '@/components/ui';
import { ApiRequestError, apiFetch, useApi } from '@/lib/client/api';
import type { CloreCurrencyKey, ExternalProviderId } from '@/lib/types';

/**
 * Settings.
 *
 * The console stores everything on the machine it runs on. The Clore token is
 * the only secret and it never leaves this box in readable form - the server
 * only reports a fingerprint of it.
 *
 * Two kinds of action live here:
 *   1. credential actions (replace / remove the token), which act on their own
 *      because they are destructive or because the token is never echoed back,
 *   2. everything else, which is collected in one form and saved with a single
 *      "Save changes" button.
 */

interface SetupStatus {
  configured: boolean;
  hasApiKey: boolean;
  hasWallet: boolean;
  wallet?: string;
  apiKeyFingerprint?: string;
  pollIntervalMs: number;
  workerAliasPrefix: string;
  image: string;
  autoDeployMiner: boolean;
  miningMode: 'cpu' | 'cpu-gpu';
  autoTerminateUnprofitable: boolean;
  minProfitUsdPerDay: number;
  stopMinerOnExpiry: boolean;
  pinHostKeys: boolean;
  currency?: CloreCurrencyKey;
  /** The compute coordinator's URL. The keys are never sent to the browser. */
  coordinatorUrl?: string;
  coordinatorOrderId?: number;
  hasClusterKeys: boolean;
  providerKeys: Record<string, string | undefined>;
}

interface SettingsForm {
  qubicWallet: string;
  workerAliasPrefix: string;
  autoDeployMiner: boolean;
  miningMode: 'cpu' | 'cpu-gpu';
  autoTerminateUnprofitable: boolean;
  minProfitUsdPerDay: number;
  stopMinerOnExpiry: boolean;
  pinHostKeys: boolean;
  currency: CloreCurrencyKey;
  image: string;
  pollIntervalMs: number;
  coordinatorUrl: string;
  coordinatorOrderId: string;
}

interface SettingsPayload {
  currency?: CloreCurrencyKey;
  image?: string;
  workerAliasPrefix?: string;
  pollIntervalMs?: number;
  autoDeployMiner?: boolean;
  miningMode?: 'cpu' | 'cpu-gpu';
  autoTerminateUnprofitable?: boolean;
  minProfitUsdPerDay?: number;
  stopMinerOnExpiry?: boolean;
  pinHostKeys?: boolean;
  qubicWallet?: string;
  cloreApiKey?: string;
  clearApiKey?: boolean;
  coordinatorUrl?: string;
  coordinatorOrderId?: number;
  clusterClientKey?: string;
  clusterWorkerKey?: string;
}

interface PatchResult {
  ok: boolean;
  error?: string;
  status?: SetupStatus;
}

type SettingsSection = 'connections' | 'credentials' | 'providers' | 'mining' | 'defaults';

const SETTINGS_SECTIONS: Array<{ id: SettingsSection; label: string; description: string; icon: 'link' | 'shield' | 'server' | 'cpu' | 'package' }> = [
  { id: 'connections', label: 'Connections', description: 'Coordinator and cluster keys', icon: 'link' },
  { id: 'credentials', label: 'Credentials', description: 'Clore token and wallet', icon: 'shield' },
  { id: 'providers', label: 'Providers', description: 'Vast, RunPod and others', icon: 'server' },
  { id: 'mining', label: 'Mining', description: 'Worker behaviour and safety', icon: 'cpu' },
  { id: 'defaults', label: 'Rental defaults', description: 'New order settings', icon: 'package' },
];

const CURRENCIES: Array<{ value: CloreCurrencyKey; label: string }> = [
  { value: 'USD-Blockchain', label: 'USD-Blockchain' },
  { value: 'CLORE-Blockchain', label: 'CLORE-Blockchain' },
  { value: 'bitcoin', label: 'bitcoin' },
];

const POLL_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 10_000, label: '10s' },
  { value: 30_000, label: '30s' },
  { value: 60_000, label: '60s' },
  { value: 120_000, label: '2m' },
  { value: 300_000, label: '5m' },
];

const WALLET_PATTERN = /^[A-Z0-9]{46,70}$/;

const PROVIDER_DETAILS: Array<{
  id: ExternalProviderId;
  label: string;
  description: string;
  icon: 'server' | 'globe' | 'chip' | 'cpu';
  connectionOnly?: boolean;
}> = [
  {
    id: 'vast',
    label: 'Vast.ai',
    description: 'GPU offers and rental inventory',
    icon: 'server',
  },
  {
    id: 'runpod',
    label: 'RunPod',
    description: 'Secure and community cloud GPUs',
    icon: 'chip',
  },
  {
    id: 'tensordock',
    label: 'TensorDock',
    description: 'Distributed GPU marketplace',
    icon: 'server',
  },
  {
    id: 'akash',
    label: 'Akash',
    description: 'Public provider availability',
    icon: 'globe',
  },
  {
    id: 'hivenet',
    label: 'Hivenet',
    description: 'vCPU presets and compute instances',
    icon: 'cpu',
  },
  {
    id: 'vultr',
    label: 'Vultr',
    description: 'Cloud Compute CPU plans',
    icon: 'server',
  },
  {
    id: 'computerdar',
    label: 'ComputeRadar',
    description: 'Cross-provider CPU catalog',
    icon: 'globe',
  },
  {
    id: 'oracle-arm',
    label: 'Oracle Cloud ARM',
    description: 'Ampere ARM64 lab instances',
    icon: 'cpu',
    connectionOnly: true,
  },
  {
    id: 'aws-arm',
    label: 'AWS Graviton',
    description: 'ARM64 EC2 research instances',
    icon: 'cpu',
    connectionOnly: true,
  },
  {
    id: 'gcp-arm',
    label: 'Google Cloud ARM',
    description: 'Tau T2A / Axion ARM research',
    icon: 'cpu',
    connectionOnly: true,
  },
  {
    id: 'genymotion',
    label: 'Genymotion Cloud',
    description: 'Android ARM64 virtual-device lab',
    icon: 'chip',
    connectionOnly: true,
  },
  {
    id: 'browserstack',
    label: 'BrowserStack devices',
    description: 'Short physical Android test sessions',
    icon: 'globe',
    connectionOnly: true,
  },
  {
    id: 'aws-device-farm',
    label: 'AWS Device Farm',
    description: 'Physical Android device testing',
    icon: 'server',
    connectionOnly: true,
  },
  {
    id: 'kobiton',
    label: 'Kobiton',
    description: 'Physical mobile device testing',
    icon: 'server',
    connectionOnly: true,
  },
];

function formFromStatus(status: SetupStatus): SettingsForm {
  return {
    qubicWallet: status.wallet ?? '',
    workerAliasPrefix: status.workerAliasPrefix ?? 'qrc',
    // Both switches default to OFF and are only ever turned on by hand.
    autoDeployMiner: status.autoDeployMiner ?? false,
    miningMode: status.miningMode ?? 'cpu',
    autoTerminateUnprofitable: status.autoTerminateUnprofitable ?? false,
    minProfitUsdPerDay: status.minProfitUsdPerDay ?? 0,
    stopMinerOnExpiry: status.stopMinerOnExpiry ?? true,
    pinHostKeys: status.pinHostKeys ?? true,
    currency: status.currency ?? 'USD-Blockchain',
    image: status.image ?? 'ubuntu:22.04',
    pollIntervalMs: status.pollIntervalMs ?? 30_000,
    coordinatorUrl: status.coordinatorUrl ?? '',
    coordinatorOrderId: status.coordinatorOrderId ? String(status.coordinatorOrderId) : '',
  };
}

function errorMessage(caught: unknown, fallback: string): string {
  if (caught instanceof ApiRequestError) return caught.message;
  if (caught instanceof Error) return caught.message;
  return fallback;
}

export default function SettingsPage() {
  const [basicView, setBasicView] = useState(false);
  useEffect(() => {
    setBasicView(new URLSearchParams(window.location.search).get('view') === 'basic');
  }, []);
  const visibleSections = basicView ? SETTINGS_SECTIONS.filter((section) => section.id === 'credentials') : SETTINGS_SECTIONS;
  const { data, error, loading, refreshing, reload } = useApi<SetupStatus>('/api/setup');

  const [form, setForm] = useState<SettingsForm | null>(null);
  const [saved, setSaved] = useState<SettingsForm | null>(null);
  const [activeSection, setActiveSection] = useState<SettingsSection>('connections');
  const initialized = useRef(false);

  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveIssues, setSaveIssues] = useState<Array<{ path: string; message: string }>>([]);

  const [token, setToken] = useState('');
  const [tokenBusy, setTokenBusy] = useState(false);
  const [tokenMessage, setTokenMessage] = useState<string | null>(null);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const [provider, setProvider] = useState<ExternalProviderId>('vast');
  const [providerKey, setProviderKey] = useState('');
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerMessage, setProviderMessage] = useState<string | null>(null);
  const [providerError, setProviderError] = useState<string | null>(null);

  const [clusterClientKey, setClusterClientKey] = useState('');
  const [clusterWorkerKey, setClusterWorkerKey] = useState('');
  const [clusterBusy, setClusterBusy] = useState(false);
  const [clusterMessage, setClusterMessage] = useState<string | null>(null);
  const [clusterError, setClusterError] = useState<string | null>(null);

  /** When the server state was last read, for the header's small print. */
  const [lastLoadedAt, setLastLoadedAt] = useState<number | null>(null);

  // Fill the form once, when the server state first arrives. Later reloads
  // must not overwrite what the operator is currently typing.
  useEffect(() => {
    if (!data || initialized.current) return;
    const next = formFromStatus(data);
    setForm(next);
    setSaved(next);
    initialized.current = true;
  }, [data]);

  useEffect(() => {
    if (data) setLastLoadedAt(Date.now());
  }, [data]);

  const walletValue = form?.qubicWallet.trim() ?? '';
  const walletInvalid = walletValue.length > 0 && !WALLET_PATTERN.test(walletValue);

  /** Only the fields the operator actually changed are sent. */
  const changes = useMemo<SettingsPayload>(() => {
    if (!form || !saved) return {};
    const payload: SettingsPayload = {};
    if (walletValue && walletValue !== saved.qubicWallet.trim()) {
      payload.qubicWallet = walletValue;
    }
    if (form.workerAliasPrefix !== saved.workerAliasPrefix) {
      payload.workerAliasPrefix = form.workerAliasPrefix;
    }
    if (form.autoDeployMiner !== saved.autoDeployMiner) {
      payload.autoDeployMiner = form.autoDeployMiner;
    }
    if (form.miningMode !== saved.miningMode) {
      payload.miningMode = form.miningMode;
    }
    if (form.autoTerminateUnprofitable !== saved.autoTerminateUnprofitable) {
      payload.autoTerminateUnprofitable = form.autoTerminateUnprofitable;
    }
    if (form.minProfitUsdPerDay !== saved.minProfitUsdPerDay) {
      payload.minProfitUsdPerDay = form.minProfitUsdPerDay;
    }
    if (form.stopMinerOnExpiry !== saved.stopMinerOnExpiry) {
      payload.stopMinerOnExpiry = form.stopMinerOnExpiry;
    }
    if (form.pinHostKeys !== saved.pinHostKeys) {
      payload.pinHostKeys = form.pinHostKeys;
    }
    if (form.currency !== saved.currency) {
      payload.currency = form.currency;
    }
    if (form.image !== saved.image) {
      payload.image = form.image;
    }
    if (form.pollIntervalMs !== saved.pollIntervalMs) {
      payload.pollIntervalMs = form.pollIntervalMs;
    }
    const coordinatorUrl = form.coordinatorUrl.trim();
    if (coordinatorUrl && coordinatorUrl !== saved.coordinatorUrl.trim()) {
      payload.coordinatorUrl = coordinatorUrl;
    }
    const coordinatorOrderId = form.coordinatorOrderId.trim();
    // This optional feature is not in use yet. Do not turn an empty field into
    // NaN, which the server correctly rejects as an invalid order number.
    if (coordinatorOrderId && coordinatorOrderId !== saved.coordinatorOrderId.trim()) {
      payload.coordinatorOrderId = Number(coordinatorOrderId);
    }
    return payload;
  }, [form, saved, walletValue]);

  const hasChanges = Object.keys(changes).length > 0;

  async function saveProviderKey() {
    if (!providerKey.trim()) return;
    setProviderBusy(true);
    setProviderError(null);
    setProviderMessage(null);
    try {
      const result = await apiFetch<PatchResult>('/api/settings', {
        method: 'PATCH',
        json: { provider, providerApiKey: providerKey.trim() },
      });
      if (!result.ok) throw new Error(result.error ?? 'The provider rejected the key.');
      setProviderKey('');
      setProviderMessage(`${provider} API key saved and verified.`);
      await reload();
    } catch (caught) {
      setProviderError(errorMessage(caught, 'The provider key could not be saved.'));
    } finally {
      setProviderBusy(false);
    }
  }

  async function removeProviderKey() {
    setProviderBusy(true);
    setProviderError(null);
    setProviderMessage(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        json: { provider, clearProviderApiKey: true },
      });
      setProviderMessage(`${provider} API key removed.`);
      await reload();
    } catch (caught) {
      setProviderError(errorMessage(caught, 'The provider key could not be removed.'));
    } finally {
      setProviderBusy(false);
    }
  }

  async function save() {
    if (!form) return;
    setSaving(true);
    setSaveMessage(null);
    setSaveError(null);
    setSaveIssues([]);
    try {
      const result = await apiFetch<PatchResult>('/api/settings', {
        method: 'PATCH',
        json: changes,
      });
      if (!result.ok) {
        setSaveError(result.error ?? 'The server rejected these settings.');
        return;
      }
      setSaved(form);
      setSaveMessage('Settings saved.');
      await reload();
    } catch (caught) {
      setSaveError(errorMessage(caught, 'The settings could not be saved.'));
      if (caught instanceof ApiRequestError) setSaveIssues(caught.issues ?? []);
    } finally {
      setSaving(false);
    }
  }

  /**
   * Replace the compute cluster's keys.
   *
   * They are stored encrypted and never sent back to the browser, so they are
   * typed in full each time rather than edited in place.
   */
  async function replaceClusterKeys() {
    const client = clusterClientKey.trim();
    const worker = clusterWorkerKey.trim();
    if (!client || !worker) {
      setClusterError('Both keys are needed.');
      return;
    }
    setClusterBusy(true);
    setClusterError(null);
    setClusterMessage(null);
    try {
      const result = await apiFetch<PatchResult>('/api/settings', {
        method: 'PATCH',
        json: { clusterClientKey: client, clusterWorkerKey: worker },
      });
      if (!result.ok) {
        setClusterError(result.error ?? 'The server rejected those keys.');
        return;
      }
      setClusterClientKey('');
      setClusterWorkerKey('');
      setClusterMessage('The cluster keys are stored on this machine.');
      await reload();
    } catch (caught) {
      setClusterError(errorMessage(caught, 'The cluster keys could not be saved.'));
    } finally {
      setClusterBusy(false);
    }
  }

  async function replaceToken() {
    const value = token.trim();
    if (value.length < 8) {
      setTokenError('That token looks too short.');
      setTokenMessage(null);
      return;
    }
    setTokenBusy(true);
    setTokenError(null);
    setTokenMessage(null);
    try {
      const result = await apiFetch<PatchResult>('/api/settings', {
        method: 'PATCH',
        json: { cloreApiKey: value },
      });
      if (!result.ok) {
        setTokenError(result.error ?? 'Clore did not accept that token.');
        return;
      }
      setToken('');
      setTokenMessage('Token replaced. It is stored on this machine and never shown again.');
      await reload();
    } catch (caught) {
      setTokenError(errorMessage(caught, 'The token could not be saved.'));
    } finally {
      setTokenBusy(false);
    }
  }

  async function removeToken() {
    setTokenBusy(true);
    setTokenError(null);
    setTokenMessage(null);
    try {
      const result = await apiFetch<PatchResult>('/api/settings', {
        method: 'PATCH',
        json: { clearApiKey: true },
      });
      if (!result.ok) {
        setTokenError(result.error ?? 'The token could not be removed.');
        return;
      }
      setConfirmRemove(false);
      setTokenMessage('Token removed from this machine.');
      await reload();
    } catch (caught) {
      setTokenError(errorMessage(caught, 'The token could not be removed.'));
    } finally {
      setTokenBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={basicView ? 'Basic settings' : 'Settings'}
        subtitle={basicView ? 'Wallet and provider credentials for the console.' : 'Credentials, mining behaviour and the defaults used for new rentals.'}
        meta={
          <span className="flex items-center gap-2 text-[11.5px] text-ink-400">
            {lastLoadedAt ? (
              <span className="flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-mint-500" />
                Last updated:{' '}
                {new Date(lastLoadedAt).toLocaleTimeString(undefined, {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            ) : null}
            <Button
              variant="secondary"
              size="sm"
              onClick={() => void reload()}
              disabled={loading || refreshing}
            >
              {loading || refreshing ? <Spinner /> : <Icon name="refresh" size={13} />}
              Refresh
            </Button>
          </span>
        }
      />

      <BppTimeZoneSetting />

      {loading && !data ? (
        <PageSkeleton header={false} tiles={0} layout="form" side={false} />
      ) : (
        <>
          {error ? (
            <Callout tone="danger" title="Could not load settings">
              {error}
            </Callout>
          ) : null}

          <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:items-start">
            <nav
              className="flex gap-1 overflow-x-auto lg:sticky lg:top-4 lg:block lg:space-y-1"
              aria-label="Settings sections"
            >
              {visibleSections.map((section) => {
                const selected = (basicView ? 'credentials' : activeSection) === section.id;
                return (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => setActiveSection(section.id)}
                    aria-current={selected ? 'page' : undefined}
                    className={`flex min-w-max items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors lg:w-full ${
                      selected
                        ? 'border-accent-500/40 bg-accent-500/10 text-ink-50'
                        : 'border-transparent text-ink-400 hover:border-ink-800 hover:bg-ink-900/60 hover:text-ink-200'
                    }`}
                  >
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${selected ? 'bg-accent-500/15 text-accent-300' : 'bg-ink-850 text-ink-500'}`}>
                      <Icon name={section.icon} size={15} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-[12px] font-semibold">{section.label}</span>
                      <span className="hidden text-[10.5px] text-ink-500 lg:block">{section.description}</span>
                    </span>
                  </button>
                );
              })}
            </nav>

            <div className="min-w-0 space-y-4">

          {/* The compute cluster is the one part of the console that points at
              something else, so it gets the whole width. */}
          <div className={(basicView ? 'credentials' : activeSection) === 'connections' ? undefined : 'hidden'}>
          <Panel title="Compute cluster" icon="link" eyebrow="GPU packages">
            <div className="space-y-4">
              <p className="text-[13px] leading-relaxed text-ink-400">
                The compute coordinator is what assigns jobs to the workers the GPU
                Cluster tab deploys. Point the console at it and the cluster view
                shows the live workers rather than only what this console knows.
              </p>

              <div className="grid gap-4 lg:grid-cols-2">
                <Field
                  label="Coordinator URL"
                  htmlFor="coordinatorUrl"
                  hint="The base URL of the scientific compute coordinator, for example http://10.0.0.5:8080."
                >
                  <TextInput
                    id="coordinatorUrl"
                    spellCheck={false}
                    placeholder="http://127.0.0.1:8080"
                    value={form?.coordinatorUrl ?? ''}
                    onChange={(event) =>
                      setForm((current) =>
                        current ? { ...current, coordinatorUrl: event.target.value } : current,
                      )
                    }
                    className="max-w-[420px] font-mono text-[12px]"
                  />
                </Field>

                <Field
                  label="Coordinator host rental (optional)"
                  htmlFor="coordinatorOrderId"
                  hint="Clore exposes only the forwarded SSH port, so the coordinator is not reachable from this machine. Give the rental number that hosts it and the console will ask that node to fetch the coordinator's state and relay it back."
                >
                  <TextInput
                    id="coordinatorOrderId"
                    inputMode="numeric"
                    spellCheck={false}
                    placeholder="Leave blank until the feature is in use"
                    value={form?.coordinatorOrderId ?? ''}
                    onChange={(event) =>
                      setForm((current) =>
                        current ? { ...current, coordinatorOrderId: event.target.value } : current,
                      )
                    }
                    className="max-w-[220px] font-mono text-[12px]"
                  />
                </Field>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {data?.hasClusterKeys ? (
                  <>
                    <Badge tone="positive">Keys stored</Badge>
                    <span className="text-[13px] text-ink-400">
                      The client and worker keys are on this machine. They are never
                      shown again.
                    </span>
                  </>
                ) : (
                  <>
                    <Badge tone="neutral">Not set</Badge>
                    <span className="text-[13px] text-ink-400">
                      Without the keys the cluster tab can still deploy packages,
                      but it cannot read the coordinator&apos;s workers.
                    </span>
                  </>
                )}
              </div>

              <Field
                label="Replace the cluster keys"
                htmlFor="clusterKeys"
                hint="The client key a customer submits jobs with, and the worker key a worker registers with. Both are stored encrypted."
              >
                <div className="flex flex-wrap items-center gap-2">
                  <TextInput
                    id="clusterKeys"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Client key"
                    value={clusterClientKey}
                    onChange={(event) => setClusterClientKey(event.target.value)}
                    className="max-w-[260px]"
                  />
                  <TextInput
                    id="clusterWorkerKey"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Worker key"
                    value={clusterWorkerKey}
                    onChange={(event) => setClusterWorkerKey(event.target.value)}
                    className="max-w-[260px]"
                  />
                  <Button
                    onClick={() => void replaceClusterKeys()}
                    disabled={clusterBusy || !clusterClientKey.trim() || !clusterWorkerKey.trim()}
                  >
                    {clusterBusy ? <Spinner /> : null}
                    Save keys
                  </Button>
                </div>
              </Field>

              {clusterMessage ? (
                <Callout tone="success" title="Cluster keys saved">
                  {clusterMessage}
                </Callout>
              ) : null}
              {clusterError ? (
                <Callout tone="danger" title="The cluster keys were not saved">
                  {clusterError}
                </Callout>
              ) : null}
            </div>
          </Panel>
          </div>

          {/* The two credentials the console cannot work without. */}
          <div className={(basicView ? 'credentials' : activeSection) === 'credentials' ? 'grid gap-4 xl:grid-cols-2' : 'hidden'}>
            <Panel
              title="Clore API key"
              icon="shield"
              eyebrow="Credential"
              actions={
                data?.hasApiKey ? (
                  <Badge tone="positive">Stored</Badge>
                ) : (
                  <Badge tone="neutral">Not set</Badge>
                )
              }
            >
              <div className="space-y-4">
                {data?.hasApiKey ? (
                  <div>
                    <p className="eyebrow">Fingerprint</p>
                    <p className="tabular mt-1 text-[13px] text-ink-100">
                      {data.apiKeyFingerprint ?? 'hidden'}
                    </p>
                  </div>
                ) : (
                  <p className="text-[13px] text-ink-400">
                    The console cannot rent machines until a token is stored.
                  </p>
                )}

                <Field
                  label="Replace token"
                  htmlFor="apiKey"
                  hint="Paste a new Clore API token. It is checked against Clore before it is stored, so a typo is reported here instead of failing later."
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <TextInput
                      id="apiKey"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder="Paste your Clore API token"
                      value={token}
                      onChange={(event) => setToken(event.target.value)}
                      className="max-w-[360px]"
                    />
                    <Button onClick={() => void replaceToken()} disabled={tokenBusy}>
                      {tokenBusy ? <Spinner /> : null}
                      Replace token
                    </Button>
                  </div>
                </Field>

                <div className="flex flex-wrap items-center gap-2">
                  {confirmRemove ? (
                    <>
                      <Button
                        variant="danger"
                        onClick={() => void removeToken()}
                        disabled={tokenBusy}
                      >
                        {tokenBusy ? <Spinner /> : null}
                        Confirm removal
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => setConfirmRemove(false)}
                        disabled={tokenBusy}
                      >
                        Keep token
                      </Button>
                    </>
                  ) : (
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setTokenError(null);
                        setTokenMessage(null);
                        setConfirmRemove(true);
                      }}
                      disabled={tokenBusy || !data?.hasApiKey}
                    >
                      Remove token
                    </Button>
                  )}
                </div>

                {tokenMessage ? (
                  <Callout tone="success">{tokenMessage}</Callout>
                ) : null}
                {tokenError ? (
                  <Callout tone="danger" title="Could not update the token">
                    {tokenError}
                  </Callout>
                ) : null}
              </div>
            </Panel>

            <Panel
              title="Qubic wallet"
              icon="wallet"
              eyebrow="Payouts"
              actions={
                data?.hasWallet ? (
                  <Badge tone="positive">Stored</Badge>
                ) : (
                  <Badge tone="neutral">Not set</Badge>
                )
              }
            >
              <div className="space-y-4">
                <Field
                  label="Wallet address"
                  htmlFor="wallet"
                  hint="The address that receives the mining payouts. A Qubic address is public information - it is not a secret, it is simply where the rewards are sent."
                  error={
                    walletInvalid ? 'A Qubic address is 46-70 uppercase letters and digits.' : null
                  }
                >
                  <TextInput
                    id="wallet"
                    spellCheck={false}
                    placeholder="e.g. ABCD...1234"
                    value={form?.qubicWallet ?? ''}
                    onChange={(event) =>
                      setForm((current) =>
                        current
                          ? { ...current, qubicWallet: event.target.value.toUpperCase() }
                          : current,
                      )
                    }
                    className="max-w-[420px] font-mono text-[12px]"
                  />
                </Field>
                {!data?.hasWallet ? (
                  <Callout tone="warning" title="No wallet yet">
                    Mining payouts need a wallet address. Without one the console cannot rent
                    machines.
                  </Callout>
                ) : null}
              </div>
            </Panel>
          </div>

          <div className={(basicView ? 'credentials' : activeSection) === 'providers' ? undefined : 'hidden'}>
          <Panel title="Additional GPU marketplaces" icon="server" eyebrow="Credentials">
            <div className="space-y-5">
              <div className="max-w-2xl">
                  <p className="text-[12px] leading-relaxed text-ink-400">
                  Connect GPU marketplaces and research clouds. ARM and device-farm connections
                  are stored now for the Evolution Lab; they do not provision anything yet.
                  Credentials stay encrypted on this machine; only a fingerprint is shown after
                  saving.
                </p>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {PROVIDER_DETAILS.map((item) => {
                  const connected = Boolean(data?.providerKeys?.[item.id]);
                  const selected = provider === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setProvider(item.id);
                        setProviderKey('');
                        setProviderMessage(null);
                        setProviderError(null);
                      }}
                      className={`group rounded-xl border p-3 text-left transition ${
                        selected
                          ? 'border-accent-500/70 bg-accent-500/10'
                          : 'border-ink-800 bg-ink-950/35 hover:border-ink-700 hover:bg-ink-850/60'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span
                          className={`grid h-9 w-9 place-items-center rounded-lg ${
                            selected ? 'bg-accent-500/15 text-accent-300' : 'bg-ink-800 text-ink-300'
                          }`}
                        >
                          <Icon name={item.icon} size={16} />
                        </span>
                        <Badge tone={connected || item.id === 'akash' || item.id === 'computerdar' ? 'positive' : 'neutral'}>
                          {connected ? 'Connected' : item.id === 'akash' || item.id === 'computerdar' ? 'Public' : item.connectionOnly ? 'Research' : 'Not set'}
                        </Badge>
                      </div>
                      <p className="mt-3 text-[13px] font-semibold text-ink-100">{item.label}</p>
                      <p className="mt-1 text-[11.5px] leading-relaxed text-ink-400">
                        {item.description}
                      </p>
                      {connected ? (
                        <p className="mt-2 font-mono text-[10.5px] text-mint-300">
                          {data?.providerKeys?.[item.id]}
                        </p>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="rounded-xl border border-ink-800 bg-ink-950/35 p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="eyebrow">Selected marketplace</p>
                    <h3 className="mt-1 text-[14px] font-semibold text-ink-50">
                      {PROVIDER_DETAILS.find((item) => item.id === provider)?.label}
                    </h3>
                  </div>
                  {data?.providerKeys?.[provider] ? <Badge tone="positive">Key stored</Badge> : null}
                </div>

                <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto_auto] lg:items-end">
                  <Field
                    label="API key"
                    htmlFor="providerApiKey"
                    hint={provider === 'akash' || provider === 'computerdar' ? 'Optional: this provider exposes public discovery data.' : PROVIDER_DETAILS.find((item) => item.id === provider)?.connectionOnly ? 'Stored encrypted for the Evolution Lab. Provisioning is not enabled by this connection yet.' : 'The key is verified before it is stored.'}
                  >
                    <TextInput
                      id="providerApiKey"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={data?.providerKeys?.[provider] ? 'Paste a replacement key or credential' : 'Paste provider API key or credential'}
                      value={providerKey}
                      onChange={(event) => setProviderKey(event.target.value)}
                      className="w-full"
                    />
                  </Field>
                  <Button onClick={() => void saveProviderKey()} disabled={providerBusy || !providerKey.trim()}>
                    {providerBusy ? <Spinner /> : null}
                    Save and verify
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => void removeProviderKey()}
                    disabled={providerBusy || !data?.providerKeys?.[provider]}
                  >
                    Remove key
                  </Button>
                </div>
              </div>

              {providerMessage ? <Callout tone="success">{providerMessage}</Callout> : null}
              {providerError ? <Callout tone="danger" title="Provider key error">{providerError}</Callout> : null}
            </div>
          </Panel>
          </div>

          {/* Behaviour and the defaults used for new orders. */}
          <div className={(basicView ? 'credentials' : activeSection) === 'mining' ? undefined : 'hidden'}>
            <Panel title="Mining" icon="cpu" eyebrow="Behaviour">
              <div className="space-y-4">
                <Field
                  label="Worker name prefix"
                  htmlFor="aliasPrefix"
                  hint="The pool needs a unique name per worker. The console appends the order number, so every rental gets its own name."
                >
                  <TextInput
                    id="aliasPrefix"
                    value={form?.workerAliasPrefix ?? ''}
                    onChange={(event) =>
                      setForm((current) =>
                        current
                          ? { ...current, workerAliasPrefix: event.target.value }
                          : current,
                      )
                    }
                    className="max-w-[220px] font-mono text-[12px]"
                  />
                </Field>

                <div className="space-y-4 rounded-xl border border-ink-800 bg-ink-950/40 p-4">
                  <div>
                    <p className="text-[13px] font-medium text-ink-100">Mining backends for new rentals</p>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-ink-400">
                      Choose which trainers future miner deployments start with. CPU-only is selected by default.
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2" role="group" aria-label="Mining backends">
                      {([
                        {
                          value: 'cpu' as const,
                          label: 'CPU',
                          description: 'Use the CPU trainer only',
                        },
                        {
                          value: 'cpu-gpu' as const,
                          label: 'CPU + GPU',
                          description: 'Use both trainers when supported',
                        },
                      ]).map((option) => {
                        const selected = form?.miningMode === option.value;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() =>
                              setForm((current) =>
                                current ? { ...current, miningMode: option.value } : current,
                              )
                            }
                            className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                              selected
                                ? 'border-accent-500/60 bg-accent-500/10 text-ink-100'
                                : 'border-ink-800 text-ink-400 hover:border-ink-700 hover:bg-ink-900/60'
                            }`}
                          >
                            <span className="flex items-center justify-between gap-2 text-[12.5px] font-medium">
                              {option.label}
                              {selected ? <Badge tone="accent">Selected</Badge> : null}
                            </span>
                            <span className="mt-1 block text-[11px] text-ink-500">{option.description}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <Toggle
                    id="autoDeployMiner"
                    checked={form?.autoDeployMiner ?? false}
                    onChange={(next) =>
                      setForm((current) =>
                        current ? { ...current, autoDeployMiner: next } : current,
                      )
                    }
                    label="Deploy the miner automatically"
                    description="Start the miner as soon as a rental is confirmed, without waiting for you to press Deploy. It only starts a miner on a machine you have already rented - it never rents or pays for anything on its own."
                  />

                  <div className="space-y-3">
                    <Toggle
                      id="autoTerminateUnprofitable"
                      checked={form?.autoTerminateUnprofitable ?? false}
                      onChange={(next) =>
                        setForm((current) =>
                          current ? { ...current, autoTerminateUnprofitable: next } : current,
                        )
                      }
                      label="Cancel rentals that stay unprofitable"
                      description="Compares each running rental against the profit floor below."
                    />
                    <Callout tone="danger" title="This cancels rentals on its own">
                      A rental that stays below the profit floor for several consecutive checks
                      is cancelled automatically and the machine is released. A rental that dips
                      under the floor for a moment is left alone.
                    </Callout>
                  </div>

                  <Field
                    label="Minimum profit per day (USD)"
                    htmlFor="minProfit"
                    hint="The floor the check above uses. A rental earning less than this per day counts as unprofitable."
                  >
                    <TextInput
                      id="minProfit"
                      type="number"
                      step="0.01"
                      value={form?.minProfitUsdPerDay ?? 0}
                      onChange={(event) => {
                        const value = event.target.valueAsNumber;
                        if (!Number.isFinite(value)) return;
                        setForm((current) =>
                          current ? { ...current, minProfitUsdPerDay: value } : current,
                        );
                      }}
                      className="max-w-[180px] tabular"
                    />
                  </Field>

                  <Toggle
                    id="stopMinerOnExpiry"
                    checked={form?.stopMinerOnExpiry ?? true}
                    onChange={(next) =>
                      setForm((current) =>
                        current ? { ...current, stopMinerOnExpiry: next } : current,
                      )
                    }
                    label="Stop the miner when the rental expires"
                    description="Keeps the miner from running on a machine you no longer pay for."
                  />

                  <Toggle
                    id="pinHostKeys"
                    checked={form?.pinHostKeys ?? true}
                    onChange={(next) =>
                      setForm((current) =>
                        current ? { ...current, pinHostKeys: next } : current,
                      )
                    }
                    label="Pin SSH host keys"
                    description="Refuses to connect when a machine's SSH host key changes. Recommended."
                  />
                </div>
              </div>
            </Panel>

          </div>

          <div className={(basicView ? 'credentials' : activeSection) === 'defaults' ? undefined : 'hidden'}>
            <Panel title="Rental defaults" icon="package" eyebrow="New orders">
              <div className="grid gap-4 sm:grid-cols-2">
                <Field
                  label="Currency"
                  htmlFor="currency"
                  hint="The currency new orders are priced in."
                >
                  <Select
                    id="currency"
                    value={form?.currency ?? 'USD-Blockchain'}
                    onChange={(event) =>
                      setForm((current) =>
                        current
                          ? { ...current, currency: event.target.value as CloreCurrencyKey }
                          : current,
                      )
                    }
                  >
                    {CURRENCIES.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field
                  label="Docker image"
                  htmlFor="image"
                  hint="Must be an image that includes Docker and an SSH server, because the console deploys the miner over SSH."
                >
                  <TextInput
                    id="image"
                    spellCheck={false}
                    value={form?.image ?? ''}
                    onChange={(event) =>
                      setForm((current) =>
                        current ? { ...current, image: event.target.value } : current,
                      )
                    }
                    className="font-mono text-[12px]"
                  />
                </Field>

                <Field
                  label="Monitoring interval"
                  htmlFor="pollInterval"
                  hint="How often the engine checks the rentals, the workers and the pool price."
                >
                  <Select
                    id="pollInterval"
                    value={form?.pollIntervalMs ?? 30_000}
                    onChange={(event) =>
                      setForm((current) =>
                        current
                          ? { ...current, pollIntervalMs: Number(event.target.value) }
                          : current,
                      )
                    }
                  >
                    {POLL_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
            </Panel>
          </div>

            </div>
          </div>

          {/* One form, one save. */}
          <Panel title="Save changes" icon="check">
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <Button onClick={() => void save()} disabled={saving || !hasChanges || walletInvalid}>
                  {saving ? (
                    <>
                      <Spinner /> Saving...
                    </>
                  ) : (
                    'Save changes'
                  )}
                </Button>
                {!hasChanges && !saving ? (
                  <span className="text-[12px] text-ink-500">No changes to save.</span>
                ) : null}
              </div>

              {saveMessage ? <Callout tone="success">{saveMessage}</Callout> : null}
              {saveError ? (
                <Callout tone="danger" title="Could not save">
                  <p>{saveError}</p>
                  {saveIssues.length > 0 ? (
                    <ul className="mt-2 list-disc space-y-1 pl-5">
                      {saveIssues.map((issue) => (
                        <li key={issue.path}>
                          <span className="text-ink-400">{issue.path}:</span> {issue.message}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </Callout>
              ) : null}
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
