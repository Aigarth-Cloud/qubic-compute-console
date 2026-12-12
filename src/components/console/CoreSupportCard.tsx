'use client';

import Image from 'next/image';
import { useState } from 'react';
import { Icon } from '@/components/icons';

export const CORE_SUPPORT_ADDRESS = 'KKXOIEOOZOJJLCCACODWMAWPPMWBJXLVSRHTKBPNKGZCHKKRYOIRITLAUFEJ';

export function CoreSupportCard() {
  const [copyStatus, setCopyStatus] = useState('');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(CORE_SUPPORT_ADDRESS);
      setCopyStatus('Address copied');
    } catch {
      setCopyStatus('Select the address below to copy it');
    }
  };

  return <section aria-label="Support Core Basic" className="rounded-2xl border border-accent-500/30 bg-gradient-to-r from-accent-500/10 via-ink-900 to-ink-900 p-3 sm:p-4">
    <div className="flex items-center gap-3 sm:gap-4">
      <div className="shrink-0 rounded-xl bg-white p-1.5 shadow-lg shadow-black/20">
        <Image src="/support-qubic.svg" width={112} height={112} alt="QR code for the Core Basic QUBIC support address" className="h-24 w-24 sm:h-28 sm:w-28" priority/>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2 text-accent-300"><Icon name="support" size={16}/><h2 className="text-sm font-bold sm:text-base">Support Core Basic</h2></div>
        <p className="mt-1 text-xs leading-relaxed text-ink-300">Enjoying the free console? Scan to send QUBIC, or copy the address.</p>
        <div className="mt-2 flex flex-wrap items-center gap-2"><span className="rounded-full border border-ink-700 px-2 py-0.5 text-[10px] font-semibold text-ink-300">QUBIC only</span><button type="button" onClick={copy} className="rounded-lg border border-accent-500/40 bg-accent-500/10 px-3 py-1.5 text-xs font-semibold text-accent-200 transition-colors hover:bg-accent-500/20">Copy address</button><span role="status" className="text-[11px] text-ink-400">{copyStatus}</span></div>
        <code className="mt-2 block break-all text-[10px] leading-relaxed text-ink-400 select-all sm:text-[11px]">{CORE_SUPPORT_ADDRESS}</code>
      </div>
    </div>
  </section>;
}
