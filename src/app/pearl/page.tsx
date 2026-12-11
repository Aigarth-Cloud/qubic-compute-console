'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';

import { Icon } from '@/components/icons';
import { Button, Callout, Panel, Spinner, StatTile } from '@/components/ui';
import { apiFetch, useApi } from '@/lib/client/api';
import type { DashboardPayload } from '@/lib/types';

type SettingsPayload = { pearlWallet?: string };
type PearlPayload = {
  wallet: string | null;
  updatedAt?: number;
  priceUsd: number | null;
  hashrate: number;
  connectedWorkers: number;
  acceptedShares: number;
  rejectedShares: number;
  currentPrl: number;
  pendingPrl: number;
  paidPrl: number;
  dailyPrl: number;
  rolling24hPrl: number;
  dailyUsd: number | null;
  rolling24hUsd: number | null;
  currentUsd: number | null;
  pendingUsd: number | null;
  paidUsd: number | null;
};

function coin(value: number | null | undefined) {
  return value == null ? '—' : `${value.toFixed(value >= 100 ? 2 : 5)} PRL`;
}

function usd(value: number | null | undefined) {
  return value == null ? '—' : `$${value.toFixed(2)}`;
}

function hashrate(value: number) {
  if (!value) return '0 H/s';
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)} TH/s`;
  if (value >= 1e9) return `${(value / 1e9).toFixed(2)} GH/s`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)} MH/s`;
  return `${Math.round(value).toLocaleString()} H/s`;
}

/** Pearl is deliberately a separate product surface from the QUBIC fleet. */
export default function PearlMiningPage() {
  const dashboard = useApi<DashboardPayload>('/api/dashboard', { intervalMs: 30_000 });
  const pearl = useApi<PearlPayload>('/api/pearl', { intervalMs: 30_000 });
  const settings = useApi<SettingsPayload>('/api/settings');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAddress(settings.data?.pearlWallet ?? '');
  }, [settings.data?.pearlWallet]);

  const pearlWorkers = (dashboard.data?.sessions ?? []).filter(
    (item) => item.worker?.network === 'pearl' && item.session.status === 'active',
  );
  const pearlActive = pearlWorkers.length > 0;

  async function saveAddress() {
    setSaving(true);
    setSaved(false);
    setError(null);
    try {
      await apiFetch('/api/settings', {
        method: 'PATCH',
        json: { pearlWallet: address.trim() },
      });
      setSaved(true);
      await settings.reload();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not save the Pearl address.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="eyebrow">ADVANCED · SEPARATE FLEET</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-ink-50">Pearl mining</h1>
          <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-ink-400">
            PRL workers, address, costs, and activity will live here. They are intentionally
            excluded from QUBIC totals and analytics.
          </p>
        </div>
        <Link href="/marketplace" className="text-[12px] font-medium text-accent-400 hover:text-accent-300">
          Choose a rental →
        </Link>
      </div>

      <Callout tone={pearlActive ? 'success' : 'warning'} title={pearlActive ? 'Pearl miner is active' : 'Pearl experiment is paused'}>
        {pearlActive
          ? 'The Pearl worker is running against Pearlski. Its address, logs, and accounting stay isolated from QUBIC.'
          : 'The Pearl rental is currently stopped to conserve CLORE. Your PRL address and wallet history are retained; start a new rental when you want to resume.'}
      </Callout>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatTile
          label="Rolling 24h earnings"
          value={pearl.data ? coin(pearl.data.rolling24hPrl) : '—'}
          sub={pearl.data ? usd(pearl.data.rolling24hUsd) : 'Loading…'}
          tone="positive"
        />
        <StatTile
          label="Today"
          value={pearl.data ? coin(pearl.data.dailyPrl) : '—'}
          sub={pearl.data ? usd(pearl.data.dailyUsd) : 'Loading…'}
          tone="accent"
        />
        <StatTile
          label="Pending payout"
          value={pearl.data ? coin(pearl.data.pendingPrl) : '—'}
          sub={pearl.data ? usd(pearl.data.pendingUsd) : 'Loading…'}
          tone="warning"
        />
      </div>

      <div className="flex justify-end">
        <button
          type="button"
          onClick={() => setShowSettings((value) => !value)}
          aria-expanded={showSettings}
          className="inline-flex items-center gap-2 rounded-lg border border-ink-700 bg-ink-900/70 px-3 py-2 text-[12px] font-medium text-ink-300 transition hover:border-accent-500/60 hover:text-ink-50"
        >
          <Icon name="settings" size={14} />
          Wallet settings
          <Icon name={showSettings ? 'chevron-down' : 'chevron-right'} size={13} />
        </button>
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        {showSettings ? <Panel title="Pearl address" eyebrow="PUBLIC RECEIVING ADDRESS" icon="wallet">
          <label className="block text-[12px] text-ink-400" htmlFor="pearl-address">
            PRL receiving address
          </label>
          <input
            id="pearl-address"
            value={address}
            onChange={(event) => setAddress(event.target.value)}
            placeholder="prl1…"
            spellCheck={false}
            className="mt-2 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-[12px] text-ink-100 outline-none focus:border-accent-500"
          />
          <div className="mt-3 flex items-center gap-3">
            <Button size="sm" onClick={saveAddress} disabled={saving || !address.trim()}>
              {saving ? <Spinner size={13} /> : null}
              Save address
            </Button>
            {saved ? <span className="text-[12px] text-emerald-400">Saved</span> : null}
            {error ? <span className="text-[12px] text-danger-400">{error}</span> : null}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-ink-500">
            Never enter the seed phrase here. The console only needs the public receiving address.
          </p>
        </Panel> : null}

        <Panel title="Pearl fleet" eyebrow="ISOLATED FROM QUBIC" icon="rig">
          <div className="flex items-center gap-3">
            <span className="text-3xl font-semibold tabular text-ink-50">{pearlWorkers.length}</span>
            <span className="text-[12px] text-ink-400">active PRL workers</span>
          </div>
          <p className="mt-3 text-[12px] leading-relaxed text-ink-500">
            QUBIC workers do not appear in this count, even when they use the same rental account.
          </p>
        </Panel>

        <Panel title="Deployment" eyebrow="PEARLSKI GPU WORKER" icon="settings">
          <p className="text-[12px] leading-relaxed text-ink-400">
            {pearlActive ? 'Pearl is deployed to its own on-demand rental and uses the saved PRL address.' : 'No Pearl rental is running. QUBIC rentals are unaffected.'}
          </p>
          <span className={`mt-3 inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] ${pearlActive ? 'border-mint-500/25 bg-mint-500/10 text-mint-300' : 'border-amber-500/25 bg-amber-500/10 text-amber-300'}`}>
            <Icon name={pearlActive ? 'activity' : 'clock'} size={13} /> {pearlActive ? 'Pearlski · live worker' : 'Paused · no rental spend'}
          </span>
        </Panel>
      </div>

      <Panel title="Pearl earnings" eyebrow="PEARLSKI WALLET ACCOUNTING" icon="earnings">
        {pearl.loading && !pearl.data ? (
          <div className="flex items-center gap-2 text-[12px] text-ink-400"><Spinner size={14} /> Loading Pearlski earnings…</div>
        ) : pearl.error ? (
          <p className="text-[12px] text-danger-300">Could not read Pearlski earnings: {pearl.error}</p>
        ) : pearl.data ? (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div><p className="eyebrow">ROLLING 24H</p><p className="mt-1 text-xl font-semibold tabular text-ink-50">{coin(pearl.data.rolling24hPrl)}</p><p className="text-[11px] text-emerald-400">{usd(pearl.data.rolling24hUsd)}</p></div>
            <div><p className="eyebrow">TODAY</p><p className="mt-1 text-xl font-semibold tabular text-ink-50">{coin(pearl.data.dailyPrl)}</p><p className="text-[11px] text-emerald-400">{usd(pearl.data.dailyUsd)}</p></div>
            <div><p className="eyebrow">PENDING</p><p className="mt-1 text-xl font-semibold tabular text-ink-50">{coin(pearl.data.pendingPrl)}</p><p className="text-[11px] text-ink-400">{usd(pearl.data.pendingUsd)}</p></div>
            <div><p className="eyebrow">PAID TOTAL</p><p className="mt-1 text-xl font-semibold tabular text-ink-50">{coin(pearl.data.paidPrl)}</p><p className="text-[11px] text-ink-400">{usd(pearl.data.paidUsd)}</p></div>
            <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap gap-x-5 gap-y-1 border-t border-ink-800 pt-3 text-[11px] text-ink-400">
              <span>Wallet balance: <b className="text-ink-200">{coin(pearl.data.currentPrl)} · {usd(pearl.data.currentUsd)}</b></span>
              <span>Hashrate: <b className="text-ink-200">{hashrate(pearl.data.hashrate)}</b></span>
              <span>Shares: <b className="text-ink-200">{pearl.data.acceptedShares.toLocaleString()} accepted / {pearl.data.rejectedShares.toLocaleString()} rejected</b></span>
              <span>Price: <b className="text-ink-200">{usd(pearl.data.priceUsd)}</b></span>
              {pearl.data.updatedAt ? <span>Pool update: <b className="text-ink-200">{new Date(pearl.data.updatedAt).toLocaleTimeString()}</b></span> : null}
            </div>
          </div>
        ) : null}
      </Panel>

      <Panel title="Pearl workers" eyebrow="PRL ONLY" icon="activity">
        {dashboard.loading ? (
          <div className="flex items-center gap-2 text-[12px] text-ink-400"><Spinner size={14} /> Loading Pearl workers…</div>
        ) : pearlWorkers.length === 0 ? (
          <p className="text-[12px] text-ink-500">No Pearl rental is active. Historical wallet earnings remain above.</p>
        ) : (
          <div className="space-y-2">
            {pearlWorkers.map(({ session, worker }) => (
              <div key={worker!.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ink-800 px-3 py-3">
                <div>
                  <p className="text-[12px] font-medium text-ink-100">{worker!.alias}</p>
                  <p className="mt-1 text-[11px] text-ink-500">Rental {session.id} · {session.label}</p>
                </div>
                <span className="text-[12px] text-emerald-400">{worker!.status}</span>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}
