'use client';

import { useState } from 'react';
import { useApi } from '@/lib/client/api';

interface UpdateStatus { available: boolean; current: string | null; latest: string | null; downloadUrl: string | null; commitsUrl: string }

export function CoreUpdateNotice() {
  const { data } = useApi<UpdateStatus>('/api/core-update', { intervalMs: 15 * 60_000 });
  const [details, setDetails] = useState(false);
  if (process.env.NEXT_PUBLIC_QRC_SURFACE === 'advanced' || !data?.available || !data.downloadUrl) return null;
  return <section role="status" className="mb-5 rounded-2xl border border-accent-500/40 bg-accent-500/10 px-4 py-3 sm:px-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="font-semibold text-ink-100">Core update available</p><p className="text-xs text-ink-300">Your build {data.current?.slice(0, 7)} · GitHub {data.latest?.slice(0, 7)}</p></div>
      <div className="flex flex-wrap gap-2"><a href={data.downloadUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-accent-500 px-3 py-2 text-xs font-semibold text-white transition hover:bg-accent-400">Download update ↗</a><button type="button" onClick={() => setDetails(value => !value)} className="rounded-lg border border-ink-700 px-3 py-2 text-xs text-ink-100">{details ? 'Hide steps' : 'How to update'}</button></div>
    </div>
    {details && <div className="mt-3 space-y-2 border-t border-ink-700 pt-3 text-xs leading-relaxed text-ink-300"><p>Git clone: stop the console, run <code className="rounded bg-ink-950 px-1.5 py-0.5 text-ink-100">git pull --ff-only</code> in its folder, then start it again with <code className="rounded bg-ink-950 px-1.5 py-0.5 text-ink-100">npm start</code>. It installs and rebuilds when needed.</p><p>ZIP install: download the new source, keep your local <code>.env.local</code> and <code>.data</code> folder, then run <code>npm start</code> from the new folder. Keep the old folder until your settings and workers appear.</p><a href={data.commitsUrl} target="_blank" rel="noopener noreferrer" className="inline-block text-accent-300 underline">See changes on GitHub ↗</a></div>}
  </section>;
}
