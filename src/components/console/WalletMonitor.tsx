'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { PageHeader } from '@/components/console/PageHeader';
import { StatCard } from '@/components/console/StatCard';
import { apiFetch } from '@/lib/client/api';
import { HostedClore } from '@/components/console/HostedClore';

type Miner = { alias: string; mode: 'PPLNS' | 'SOLO'; shares: number; hashRate: number; lastSeen: string | null };
type PoolWallet = {
  pool: string; wallet: string; epoch?: number; epochProgress?: number; observedAt: number;
  estimate: null | { estimatedQubic: number; estimatedUsd: number; pplnsShares: number; soloShares: number; countedSolutions: number; epochAverageUsdPerDay: number | null };
  miners: Miner[];
};
const KEY = 'qrc-watched-wallets-v1';
const HISTORY_KEY = 'qrc-wallet-snapshots-v1';
const WALLET = /^[A-Z]{60}$/;
type WalletPoint = { at: number; epoch: number | null; estimatedUsd: number; miners: number };

export function WalletMonitor({ dashboard = false }: { dashboard?: boolean }) {
  const [wallets, setWallets] = useState<string[]>([]);
  const [selected, setSelected] = useState('');
  const [input, setInput] = useState('');
  const [data, setData] = useState<PoolWallet | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<WalletPoint[]>([]);
  const [maria, setMaria] = useState<{ call: { hour: number; side: 'up' | 'down' | 'skip' } | null; accuracy: { rate: number; checked: number; resetAt: number } | null } | null>(null);
  const mariaResetAt = maria?.accuracy?.resetAt;
  const mariaTrainingUntil = mariaResetAt && Date.now() >= mariaResetAt && Date.now() < mariaResetAt + 24 * 3_600_000 ? mariaResetAt + 24 * 3_600_000 : null;
  const mariaSide = maria?.call?.hour === Math.floor(Date.now() / 3_600_000) * 3_600_000 ? maria.call.side : null;

  useEffect(() => {
    if (!dashboard) return;
    const load = () => { void apiFetch<typeof maria>('/api/trading/maria/summary').then(setMaria).catch(() => setMaria(null)); };
    load(); const interval = setInterval(load, 60_000); return () => clearInterval(interval);
  }, [dashboard]);

  useEffect(() => {
    let valid: string[] = [];
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || '[]') as unknown;
      if (Array.isArray(saved)) {
        valid = saved.filter((value): value is string => typeof value === 'string' && WALLET.test(value)).slice(0, 12);
      }
    } catch { /* Browser storage can be unavailable. */ }
    const linked = new URLSearchParams(window.location.search).get('wallet')?.trim().toUpperCase();
    setWallets(valid);
    setSelected(linked && WALLET.test(linked) ? linked : valid[0] || '');
    if (linked && WALLET.test(linked)) setInput(linked);
  }, []);

  useEffect(() => {
    if (!selected) { setData(null); return; }
    try {
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || '{}') as Record<string, WalletPoint[]>;
      setHistory(Array.isArray(saved[selected]) ? saved[selected].slice(-96) : []);
    } catch { setHistory([]); }
    let active = true;
    const load = async () => {
      setBusy(true);
      try {
        const result = await apiFetch<PoolWallet>(`/api/pool-wallet?wallet=${encodeURIComponent(selected)}`);
        if (active) {
          setData(result); setError('');
          try {
            const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || '{}') as Record<string, WalletPoint[]>;
            const prior = Array.isArray(saved[selected]) ? saved[selected].slice(-95) : [];
            if (!prior.length || Date.now() - prior[prior.length - 1].at >= 5 * 60_000) {
              const next = [...prior, { at: Date.now(), epoch: result.epoch ?? null, estimatedUsd: result.estimate?.estimatedUsd ?? 0, miners: result.miners.length }];
              saved[selected] = next;
              localStorage.setItem(HISTORY_KEY, JSON.stringify(saved));
              setHistory(next);
            }
          } catch { /* A blocked browser store does not prevent a live view. */ }
        }
      } catch (cause) {
        if (active) setError((cause as Error).message);
      } finally { if (active) setBusy(false); }
    };
    void load();
    const interval = setInterval(load, 60_000);
    return () => { active = false; clearInterval(interval); };
  }, [selected]);

  function addWallet(event: React.FormEvent) {
    event.preventDefault();
    const next = input.trim().toUpperCase();
    if (!WALLET.test(next)) { setError('Enter a 60-letter QUBIC wallet address.'); return; }
    const updated = [next, ...wallets.filter(value => value !== next)].slice(0, 12);
    setWallets(updated); setSelected(next); setInput(''); setError('');
    try { localStorage.setItem(KEY, JSON.stringify(updated)); } catch { setError('Browser storage is unavailable; this wallet will only stay for this tab.'); }
  }

  function removeWallet() {
    const updated = wallets.filter(value => value !== selected);
    setWallets(updated); setSelected(updated[0] || '');
    try {
      localStorage.setItem(KEY, JSON.stringify(updated));
      const saved = JSON.parse(localStorage.getItem(HISTORY_KEY) || '{}') as Record<string, WalletPoint[]>;
      delete saved[selected];
      localStorage.setItem(HISTORY_KEY, JSON.stringify(saved));
    } catch { /* No stored copy. */ }
  }

  const estimate = data?.estimate;
  const liveMiners = data?.miners.filter(miner => miner.lastSeen && Date.now() - Date.parse(miner.lastSeen) < 5 * 60_000).length ?? 0;
  return <div className="space-y-5">
    <PageHeader title={dashboard ? 'Core Basic Dashboard' : 'Pool Wallets'} subtitle="Watch miners already running on Jetski PPLNS or SOLO. No Clore token or console deployment required." live={Boolean(data)} actions={dashboard ? <Link href="/wallets" className="rounded-lg border border-accent-500/35 px-3 py-1.5 text-xs font-semibold text-accent-300">Manage wallets →</Link> : null} />
    {dashboard && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><StatCard label="BPP9000 this hour" value={mariaTrainingUntil ? 'TRAINING' : mariaSide?.toUpperCase() ?? 'WAITING'} icon="analytics" tone={mariaTrainingUntil ? 'amber' : mariaSide === 'down' ? 'danger' : mariaSide === 'up' ? 'mint' : 'amber'} signalDirection={!mariaTrainingUntil && (mariaSide === 'up' || mariaSide === 'down') ? mariaSide : undefined} footnote={mariaTrainingUntil ? `Training until ${new Date(mariaTrainingUntil).toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' })}` : 'Maria sealed BTC direction'} /><StatCard label="BPP9000 accuracy" value={mariaTrainingUntil ? '—' : maria?.accuracy ? `${maria.accuracy.rate.toFixed(0)}%` : '—'} icon="activity" footnote={mariaTrainingUntil ? 'Training calls are not scored' : maria?.accuracy ? `${maria.accuracy.checked} checked calls` : 'Waiting for feed'} /></div>}
    <div className="panel p-5">
      <div className="flex flex-wrap items-end gap-3">
        <form onSubmit={addWallet} className="flex min-w-0 flex-1 flex-wrap items-end gap-2">
          <label className="min-w-[240px] flex-1 text-xs font-medium text-ink-400">QUBIC mining wallet
            <input aria-label="QUBIC mining wallet" value={input} onChange={event => setInput(event.target.value)} placeholder="Enter your 60-letter wallet" maxLength={60} className="mt-1.5 w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2.5 text-sm text-ink-100 outline-none focus:border-accent-500" />
          </label>
          <button className="rounded-lg bg-accent-500 px-4 py-2.5 text-sm font-semibold text-ink-950" type="submit">Watch wallet</button>
        </form>
        {wallets.length > 1 && <select aria-label="Watched wallet" value={selected} onChange={event => setSelected(event.target.value)} className="max-w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2.5 text-xs text-ink-100">{wallets.map(wallet => <option key={wallet} value={wallet}>{wallet.slice(0, 12)}…{wallet.slice(-6)}</option>)}</select>}
        {selected && <button type="button" onClick={removeWallet} className="rounded-lg border border-ink-700 px-3 py-2.5 text-xs text-ink-400">Remove</button>}
      </div>
      <p className="mt-3 text-xs text-ink-500">Wallets and up to 96 snapshots per wallet stay in this browser. Jetski publishes the mining data publicly.</p>
      {error && <p role="alert" className="mt-3 text-sm text-danger-400">{error}</p>}
    </div>
    {selected && <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Epoch estimate" value={estimate ? `$${estimate.estimatedUsd.toFixed(2)}` : '—'} icon="wallet" tone="mint" footnote="Pool estimate so far, not a payout" />
        <StatCard label="Epoch average" value={estimate?.epochAverageUsdPerDay != null ? `$${estimate.epochAverageUsdPerDay.toFixed(2)}` : '—'} unit="/day" icon="analytics" footnote="Estimate divided by elapsed epoch time" />
        <StatCard label="Pool miners" value={data ? String(data.miners.length) : '—'} icon="cpu" footnote={`${liveMiners} seen in the last 5 minutes`} />
        <StatCard label="Counted solutions" value={estimate?.countedSolutions.toLocaleString() ?? '—'} icon="activity" footnote="Jetski verified total this epoch" />
      </div>
      <div className="panel overflow-hidden p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="eyebrow">JETSKI · PPLNS + SOLO</p><h2 className="text-lg font-semibold text-ink-100">Miners on this wallet</h2></div><span className="text-xs text-ink-500">{busy ? 'Refreshing…' : data ? `Updated ${new Date(data.observedAt).toLocaleTimeString()}` : 'Loading…'}</span></div>
        {data?.miners.length ? <div className="mt-4 overflow-x-auto"><table className="w-full min-w-[540px] text-left text-sm"><thead className="text-xs text-ink-500"><tr><th className="pb-2">Alias</th><th className="pb-2">Pool</th><th className="pb-2">Shares</th><th className="pb-2">Reported rate</th><th className="pb-2">Last seen</th></tr></thead><tbody>{data.miners.map(miner => <tr key={`${miner.alias}:${miner.mode}`} className="border-t border-ink-800"><td className="py-3 font-medium text-ink-100">{miner.alias}</td><td>{miner.mode}</td><td>{miner.shares.toLocaleString()}</td><td>{miner.hashRate.toLocaleString()} it/s</td><td>{miner.lastSeen ? new Date(miner.lastSeen).toLocaleString() : '—'}</td></tr>)}</tbody></table></div> : <p className="mt-4 text-sm text-ink-400">{busy ? 'Reading Jetski…' : 'No miners reported for this wallet in the current pool snapshot.'}</p>}
      </div>
      {history.length > 1 && <div className="panel p-5"><p className="eyebrow">BROWSER HISTORY</p><h2 className="mt-1 text-lg font-semibold text-ink-100">Your saved pool readings</h2><p className="mt-1 text-xs text-ink-500">Recent epoch estimates recorded by this browser. An epoch reset starts the estimate again.</p><div className="mt-4 flex h-20 items-end gap-1" aria-label={`${history.length} locally saved readings`}>{history.slice(-48).map(point => <div key={point.at} title={`${new Date(point.at).toLocaleString()}: $${point.estimatedUsd.toFixed(2)}`} className="min-w-1 flex-1 rounded-t bg-accent-500/70" style={{ height: `${Math.max(3, point.estimatedUsd / Math.max(...history.map(row => row.estimatedUsd), 1) * 100)}%` }} />)}</div><p className="mt-2 text-xs text-ink-500">{history.length} saved readings · latest ${history[history.length - 1].estimatedUsd.toFixed(2)}</p></div>}
    </>}
    {!selected && <div className="panel p-8 text-center"><h2 className="text-xl font-semibold text-ink-100">Already mining elsewhere?</h2><p className="mt-2 text-sm text-ink-400">Add the payout wallet your miners use. This console will read their public Jetski pool record without renting or changing anything.</p></div>}
    {dashboard && <div className="grid gap-3 md:grid-cols-2"><Link href="/marketplace" className="panel p-5 hover:border-accent-500/40"><p className="eyebrow">COMPUTE MARKET</p><h2 className="mt-2 text-lg font-semibold">Explore Clore GPUs →</h2><p className="mt-1 text-sm text-ink-400">Browse live listings. Renting requires the local console.</p></Link><Link href="/trading" className="panel p-5 hover:border-accent-500/40"><p className="eyebrow">BPP9000</p><h2 className="mt-2 text-lg font-semibold">See the current Maria call →</h2><p className="mt-1 text-sm text-ink-400">Hourly BTC direction and scored accuracy.</p></Link></div>}
    {dashboard && process.env.NEXT_PUBLIC_QRC_HOSTED_VIEW_ONLY === '1' && <HostedClore />}
  </div>;
}
