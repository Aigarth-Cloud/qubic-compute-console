'use client';

import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';

import { cloreDepositOptions, cloreDepositProgress, type CloreDepositWatch, type DepositAsset } from '@/lib/clore/deposit';
import type { CloreWallet } from '@/lib/types';

const STORAGE_KEY = 'qrc-clore-deposit-watch-v1';

function readWatch(): CloreDepositWatch | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Partial<CloreDepositWatch>;
    if (typeof item.key !== 'string' || typeof item.address !== 'string' ||
      !['USDT', 'USDC', 'CLORE', 'BTC'].includes(item.asset ?? '') ||
      !['USD-Blockchain', 'CLORE-Blockchain', 'bitcoin'].includes(item.walletName ?? '') ||
      typeof item.baseline !== 'number' || !Number.isFinite(item.baseline) ||
      typeof item.amount !== 'number' || !Number.isFinite(item.amount) || item.amount <= 0 ||
      typeof item.startedAt !== 'number' || !Number.isFinite(item.startedAt)) return null;
    return item as CloreDepositWatch;
  } catch { return null; }
}

function formatAmount(value: number, asset: DepositAsset): string {
  return value.toLocaleString(undefined, { maximumFractionDigits: asset === 'BTC' ? 8 : 2 });
}

export function CloreDepositControl({ wallets, onRefresh }: { wallets: CloreWallet[]; onRefresh: () => Promise<void> }) {
  const options = useMemo(() => cloreDepositOptions(wallets), [wallets]);
  const [open, setOpen] = useState(false);
  const [selectedKey, setSelectedKey] = useState('USDT-ethereum');
  const [amount, setAmount] = useState('');
  const [watch, setWatch] = useState<CloreDepositWatch | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copyState, setCopyState] = useState('Copy address');
  const [formError, setFormError] = useState<string | null>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { setWatch(readWatch()); }, []);
  useEffect(() => { if (open) closeRef.current?.focus(); }, [open]);

  const selected = options.find((option) => option.key === selectedKey) ?? options[0] ?? null;
  const selectedAddress = selected?.address;
  useEffect(() => {
    let active = true;
    setQr(null);
    if (selectedAddress) {
      void import('qrcode').then(({ default: QRCode }) => QRCode.toDataURL(selectedAddress, {
        errorCorrectionLevel: 'M', margin: 2, width: 240,
      })).then((dataUrl) => { if (active) setQr(dataUrl); }).catch(() => { if (active) setQr(null); });
    }
    return () => { active = false; };
  }, [selectedAddress]);

  const observation = watch ? cloreDepositProgress(watch, wallets) : null;
  const credited = observation?.credited ?? null;
  const progress = observation?.percent ?? null;

  function saveWatch(next: CloreDepositWatch | null) {
    setWatch(next);
    if (next) localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    else localStorage.removeItem(STORAGE_KEY);
  }

  function beginWatch() {
    if (!selected) return;
    const requested = Number(amount);
    if (!Number.isFinite(requested) || requested < Math.max(selected.minimum, 0.00000001)) {
      setFormError(selected.minimum ? `Enter at least ${formatAmount(selected.minimum, selected.asset)} ${selected.asset}.` : 'Enter the amount you plan to send.');
      return;
    }
    saveWatch({ key: selected.key, asset: selected.asset, walletName: selected.walletName, address: selected.address, baseline: selected.balance, amount: requested, startedAt: Date.now() });
    setFormError(null);
  }

  async function copyAddress() {
    if (!selected) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(selected.address);
      else {
        const field = document.createElement('textarea');
        field.value = selected.address;
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        const copied = document.execCommand('copy');
        field.remove();
        if (!copied) throw new Error('Copy unavailable');
      }
      setCopyState('Copied');
      window.setTimeout(() => setCopyState('Copy address'), 2000);
    } catch { setCopyState('Select the address'); }
  }

  return <>
    <button type="button" onClick={() => setOpen(true)} disabled={!options.length && !watch} className="rounded-lg border border-accent-500/40 bg-accent-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-accent-300 transition hover:bg-accent-500/20 disabled:cursor-not-allowed disabled:opacity-50" title={options.length ? 'Show Clore deposit addresses' : 'Connect Clore in Settings to view deposit addresses'}>
      {watch && progress !== null ? progress >= 100 ? 'Deposit seen' : `Deposit ${Math.floor(progress)}%` : 'Deposit'}
    </button>
    {open && <div className="fixed inset-0 z-[80] flex items-center justify-center overflow-y-auto bg-ink-950/80 p-3 backdrop-blur-sm sm:p-6" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="clore-deposit-title" onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
        if (event.key === 'Tab') {
          const controls = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href]'));
          if (!controls.length) return;
          if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls[controls.length - 1].focus(); }
          else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) { event.preventDefault(); controls[0].focus(); }
        }
      }} className="w-full max-w-xl rounded-2xl border border-ink-700 bg-ink-900 p-4 text-ink-100 shadow-panel outline-none sm:p-6">
        <div className="flex items-start justify-between gap-3"><div><h2 id="clore-deposit-title" className="text-xl font-semibold">Deposit to Clore</h2><p className="mt-1 text-sm text-ink-400">Addresses come from your Clore account.</p></div><button ref={closeRef} type="button" onClick={() => setOpen(false)} className="rounded-lg border border-ink-700 px-2.5 py-1.5 text-sm text-ink-300 hover:bg-ink-800" aria-label="Close deposit window">Close</button></div>
        <div className="mt-4 flex flex-wrap gap-2" aria-label="Deposit currency">{(['USDT', 'USDC', 'CLORE', 'BTC'] as const).filter((asset) => options.some((option) => option.asset === asset)).map((asset) => <button key={asset} type="button" onClick={() => { setSelectedKey(options.find((option) => option.asset === asset)!.key); setAmount(''); setFormError(null); }} className={`rounded-lg border px-3 py-2 text-sm font-semibold ${selected?.asset === asset ? 'border-accent-500 bg-accent-500/15 text-accent-300' : 'border-ink-700 text-ink-300 hover:bg-ink-800'}`}>{asset}</button>)}</div>
        {selected && <>
          <div className="mt-3 flex flex-wrap gap-2" aria-label="Deposit network">{options.filter((option) => option.asset === selected.asset).map((option) => <button key={option.key} type="button" onClick={() => { setSelectedKey(option.key); setFormError(null); }} className={`rounded-lg border px-3 py-1.5 text-xs ${selected.key === option.key ? 'border-mint-500/60 bg-mint-500/10 text-mint-300' : 'border-ink-700 text-ink-300 hover:bg-ink-800'}`}>{option.network}</button>)}</div>
          <p className="mt-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-200">Send only {selected.asset} on {selected.network}. Check the network in your sending wallet before transferring. Minimum: {selected.minimum ? `${formatAmount(selected.minimum, selected.asset)} ${selected.asset}` : 'no stated minimum'}.</p>
          <div className="mt-4 flex flex-col items-center gap-3 rounded-xl border border-ink-700 bg-ink-950/50 p-4">
            <div className="flex h-[240px] w-[240px] items-center justify-center rounded-lg bg-white">{qr ? <Image src={qr} width={240} height={240} alt={`${selected.asset} ${selected.network} deposit address QR code`} unoptimized /> : <span className="text-xs text-ink-700">Preparing QR…</span>}</div>
            <p className="max-w-full break-all text-center font-mono text-xs text-ink-200" aria-label="Deposit address">{selected.address}</p>
            <button type="button" onClick={() => void copyAddress()} className="rounded-lg border border-ink-600 px-3 py-2 text-sm text-ink-100 hover:bg-ink-800">{copyState}</button>
          </div>
          <div className="mt-4 rounded-xl border border-ink-700 p-4"><label htmlFor="clore-deposit-amount" className="text-sm font-semibold">Amount you plan to send ({selected.asset})</label><div className="mt-2 flex gap-2"><input id="clore-deposit-amount" type="number" min={selected.minimum || '0.00000001'} step="any" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder={selected.minimum ? String(selected.minimum) : 'Amount'} className="min-w-0 flex-1 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm text-ink-100"/><button type="button" onClick={beginWatch} className="rounded-lg bg-accent-500 px-3 py-2 text-sm font-semibold text-white hover:bg-accent-400">Start watch</button></div>{formError && <p role="alert" className="mt-2 text-xs text-danger-400">{formError}</p>}<p className="mt-2 text-xs text-ink-400">Start the watch before sending. It is saved in this browser and checks Clore&apos;s credited balance every 15 seconds.</p></div>
        </>}
        {watch && <div className="mt-4 rounded-xl border border-ink-700 p-4"><div className="flex items-center justify-between gap-2"><div><p className="text-sm font-semibold">Deposit in progress · {watch.asset}</p><p className="mt-0.5 text-xs text-ink-400">Started {new Date(watch.startedAt).toLocaleString()}</p></div><button type="button" onClick={() => saveWatch(null)} className="text-xs text-ink-400 underline hover:text-ink-200">Clear watch</button></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-ink-800" role="progressbar" aria-label="Clore balance increase" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress ?? 0)}><div className="h-full rounded-full bg-mint-500 transition-[width] duration-700" style={{ width: `${progress ?? 0}%` }} /></div><p className="mt-2 text-sm text-ink-300">{credited === null ? 'Waiting for Clore wallet data' : `${formatAmount(credited, watch.asset)} of ${formatAmount(watch.amount, watch.asset)} ${watch.walletName === 'USD-Blockchain' ? 'USD balance' : watch.asset} observed · ${Math.floor(progress ?? 0)}%`}</p><p className="mt-1 text-xs text-ink-500">This meter compares account balances. Rentals, withdrawals, other deposits, or refunds can change it; verify the deposit in Clore&apos;s transaction history.</p><button type="button" onClick={() => void onRefresh()} className="mt-3 rounded-lg border border-ink-700 px-3 py-1.5 text-xs text-ink-300 hover:bg-ink-800">Check balance now</button></div>}
        <a href="https://docs.clore.ai/getting-started/deposit-withdrawal/supported-currencies" target="_blank" rel="noopener noreferrer" className="mt-4 inline-block text-xs text-accent-300 underline">Clore&apos;s supported currencies and networks ↗</a>
      </div>
    </div>}
  </>;
}
