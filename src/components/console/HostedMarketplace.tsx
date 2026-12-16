'use client';

import { useMemo, useState } from 'react';
import { PageHeader } from '@/components/console/PageHeader';
import { StatCard } from '@/components/console/StatCard';
import { useApi } from '@/lib/client/api';
import type { MarketplacePayload } from '@/lib/types';

export function HostedMarketplace() {
  const [gpu, setGpu] = useState('');
  const [max, setMax] = useState('');
  const query = useMemo(() => new URLSearchParams({ availableOnly: 'true', limit: '60', ...(gpu ? { gpu } : {}), ...(max ? { maxPrice: max } : {}) }).toString(), [gpu, max]);
  const { data, error, loading, refreshing } = useApi<MarketplacePayload>(`/api/marketplace?${query}`, { intervalMs: 60_000 });
  const entries = data?.entries ?? [];
  return <div className="space-y-5">
    <PageHeader title="Marketplace" subtitle="Live Clore GPU listings in Core Basic. Renting and miner deployment are available in the local console." live={Boolean(data)} />
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><StatCard label="Available listings" value={data ? entries.length.toLocaleString() : '—'} icon="rig" footnote="Showing up to 60 matches" /><StatCard label="Lowest price" value={entries.length ? `$${Math.min(...entries.map(row => row.onDemandUsdPerDay)).toFixed(2)}` : '—'} unit="/day" icon="wallet" footnote="On demand, among visible matches" /></div>
    <div className="panel p-5"><div className="flex flex-wrap gap-3"><label className="flex-1 text-xs text-ink-400">GPU model<input value={gpu} onChange={event => setGpu(event.target.value)} placeholder="e.g. 5060 Ti" className="mt-1.5 w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-sm text-ink-100" /></label><label className="w-40 text-xs text-ink-400">Max USD/day<input value={max} onChange={event => setMax(event.target.value)} type="number" min="0" step="0.1" placeholder="Any" className="mt-1.5 w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2 text-sm text-ink-100" /></label></div><p className="mt-3 text-xs text-ink-500">{refreshing ? 'Refreshing Clore…' : loading ? 'Loading Clore…' : 'Prices are a live marketplace snapshot.'}</p>{error && <p role="alert" className="mt-2 text-sm text-danger-400">{error}</p>}</div>
    <div className="panel overflow-x-auto"><table className="w-full min-w-[650px] text-left text-sm"><thead className="text-xs text-ink-500"><tr><th className="px-4 py-3">GPU</th><th>CPU</th><th>RAM</th><th>On demand</th><th>Listing</th></tr></thead><tbody>{entries.map(row => <tr key={row.id} className="border-t border-ink-800"><td className="px-4 py-3 font-semibold text-ink-100">{row.gpu || row.label}</td><td className="max-w-[260px] truncate pr-3 text-ink-400">{row.cpu || '—'}</td><td>{row.ramGb ?? '—'} GB</td><td className="font-semibold text-accent-300">${row.onDemandUsdPerDay.toFixed(2)}/day</td><td className="text-ink-500">#{row.id}</td></tr>)}</tbody></table>{!loading && entries.length===0 && <p className="p-5 text-sm text-ink-400">No matching listings.</p>}</div>
  </div>;
}
