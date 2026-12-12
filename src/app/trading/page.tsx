'use client';

import { useState } from 'react';
import { QubicMarket } from '@/components/trading/QubicMarket';
import { MariaDashboard } from '@/components/trading/MariaDashboard';

export default function TradingPage() {
  const [tab, setTab] = useState<'maria' | 'qubic'>('maria');
  const tabs = [['maria', 'BPP9000 / Maria'], ['qubic', 'QUBIC market']] as const;

  return <div className="space-y-5">
    <div className="flex flex-wrap gap-2 border-b border-ink-800 pb-3" role="tablist" aria-label="Trading views">
      {tabs.map(([key, label]) => <button key={key} role="tab" aria-selected={tab === key} type="button" onClick={() => setTab(key)} className={`rounded-lg px-4 py-2 text-sm ${tab === key ? 'bg-accent-500/15 text-accent-300' : 'text-ink-400 hover:text-ink-100'}`}>{label}</button>)}
    </div>
    {tab === 'maria' ? <MariaDashboard/> : <QubicMarket/>}
  </div>;
}
