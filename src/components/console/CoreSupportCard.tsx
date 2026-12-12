'use client';

import Image from 'next/image';
import { useState } from 'react';
import { Icon } from '@/components/icons';

export const CORE_SUPPORT_ADDRESS = 'KKXOIEOOZOJJLCCACODWMAWPPMWBJXLVSRHTKBPNKGZCHKKRYOIRITLAUFEJ';

export function CoreSupportCard({ collapsed = false, onExpand }: { collapsed?: boolean; onExpand?: () => void }) {
  const [copyStatus, setCopyStatus] = useState('');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CORE_SUPPORT_ADDRESS);
      setCopyStatus('Copied');
    } catch {
      setCopyStatus('Select the address to copy');
    }
  };

  if (collapsed) return <button type="button" onClick={onExpand} title="Show support QR code" aria-label="Show support QR code" className="rail-link flex w-full items-center justify-center rounded-xl border border-accent-500/30 bg-accent-500/10 py-2.5 text-accent-300 transition-colors hover:bg-accent-500/20"><Icon name="support" size={20}/></button>;

  return <section aria-label="Support Core Basic" className="rounded-xl border border-accent-500/30 bg-accent-500/10 p-3 text-center">
    <div className="flex items-center justify-center gap-2 text-accent-300"><Icon name="support" size={15}/><h2 className="text-xs font-bold">Support Core Basic</h2></div>
    <p className="mt-1 text-[11px] text-ink-300">Scan to donate QUBIC</p>
    <div className="mx-auto mt-2 w-fit rounded-lg bg-white p-1.5"><Image src="/support-qubic.svg" width={112} height={112} alt="QR code for the Core Basic QUBIC support address" className="h-28 w-28"/></div>
    <button type="button" onClick={copy} className="mt-2 rounded-lg border border-accent-500/40 px-3 py-1.5 text-[11px] font-semibold text-accent-200 transition-colors hover:bg-accent-500/15">Copy QUBIC address</button>
    <span role="status" className="mt-1 block min-h-4 text-[10px] text-ink-300">{copyStatus}</span>
    <code className="block break-all text-[9px] leading-relaxed text-ink-400 select-all">{CORE_SUPPORT_ADDRESS}</code>
  </section>;
}
