'use client';

import { useEffect, useRef, useState } from 'react';

type Wallet = { name: string; balance: number };
type Order = { id: number; paused?: boolean; online?: boolean; expired?: boolean };
type Vault = { version: 1; salt: number[]; iv: number[]; ciphertext: number[] };
type Saved = { token: string; wallets: Wallet[]; orders: Order[]; observedAt: number | null };
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function db(): Promise<IDBDatabase> { return new Promise((resolve, reject) => { const request = indexedDB.open('qrc-hosted-clore-v1', 1); request.onupgradeneeded = () => request.result.createObjectStore('records'); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); }); }
async function readVault(): Promise<Vault | null> { const database = await db(); return new Promise((resolve, reject) => { const tx = database.transaction('records'); const request = tx.objectStore('records').get('vault'); request.onsuccess = () => resolve(request.result || null); request.onerror = () => reject(request.error); tx.oncomplete = () => database.close(); }); }
async function writeVault(value: Vault | null): Promise<void> { const database = await db(); return new Promise((resolve, reject) => { const tx = database.transaction('records', 'readwrite'); if (value) tx.objectStore('records').put(value, 'vault'); else tx.objectStore('records').delete('vault'); tx.oncomplete = () => { database.close(); resolve(); }; tx.onerror = () => reject(tx.error); }); }
const random = (size: number) => crypto.getRandomValues(new Uint8Array(size));
async function keyFor(passphrase: string, salt: Uint8Array): Promise<CryptoKey> { const base = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey']); return crypto.subtle.deriveKey({ name: 'PBKDF2', salt: salt as BufferSource, iterations: 310_000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); }
async function seal(value: Saved, key: CryptoKey, salt: Uint8Array): Promise<Vault> { const iv = random(12); const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, encoder.encode(JSON.stringify(value)))); return { version: 1, salt: Array.from(salt), iv: Array.from(iv), ciphertext: Array.from(ciphertext) }; }
async function open(value: Vault, key: CryptoKey): Promise<Saved> { if (value.version !== 1) throw Error('Unsupported vault format'); const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(value.iv) as BufferSource }, key, new Uint8Array(value.ciphertext)); const saved = JSON.parse(decoder.decode(plain)) as Saved; if (!saved.token) throw Error('Vault is incomplete'); return saved; }
async function clore(path: 'wallets' | 'my_orders', token: string): Promise<Record<string, unknown>> { const response = await fetch(`https://api.clore.ai/v1/${path}`, { headers: { auth: token }, cache: 'no-store', signal: AbortSignal.timeout(15_000) }); if (!response.ok) throw Error(`Clore returned HTTP ${response.status}`); const result = await response.json() as Record<string, unknown>; if (result.code !== 0) throw Error(`Clore returned code ${result.code ?? 'unknown'}`); return result; }

export function HostedClore() {
  const [mode, setMode] = useState<'loading' | 'new' | 'locked' | 'open'>('loading');
  const [tokenInput, setTokenInput] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [saved, setSaved] = useState<Saved | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<CryptoKey | null>(null);
  const saltRef = useRef<Uint8Array | null>(null);
  useEffect(() => { void readVault().then(value => setMode(value ? 'locked' : 'new')).catch(() => { setMode('new'); setMessage('Browser storage is unavailable.'); }); }, []);

  async function refresh(value = saved) {
    if (!value?.token) return;
    setBusy(true); setMessage('Reading Clore balances…');
    try {
      const walletResponse = await clore('wallets', value.token);
      await new Promise(resolve => setTimeout(resolve, 1_100));
      const orderResponse = await clore('my_orders', value.token);
      const next = { ...value, wallets: Array.isArray(walletResponse.wallets) ? walletResponse.wallets as Wallet[] : [], orders: Array.isArray(orderResponse.orders) ? orderResponse.orders as Order[] : [], observedAt: Date.now() };
      setSaved(next); setMessage('Updated from Clore.');
      if (keyRef.current && saltRef.current) await writeVault(await seal(next, keyRef.current, saltRef.current));
    } catch (error) { setMessage(`${(error as Error).message}. ${value.observedAt ? 'Showing the last saved view.' : 'No saved account view yet.'}`); }
    finally { setBusy(false); }
  }

  async function connect(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setMessage('');
    try {
      if (mode === 'new') {
        const token = tokenInput.trim();
        if (!token || passphrase.length < 12) throw Error('Enter a token and a passphrase of at least 12 characters.');
        const walletResponse = await clore('wallets', token);
        const next: Saved = { token, wallets: Array.isArray(walletResponse.wallets) ? walletResponse.wallets as Wallet[] : [], orders: [], observedAt: null };
        const salt = random(16), key = await keyFor(passphrase, salt);
        keyRef.current = key; saltRef.current = salt;
        await writeVault(await seal(next, key, salt));
        setSaved(next); setMode('open'); setTokenInput(''); setMessage('Connected. Reading orders…');
        if (navigator.storage?.persist) void navigator.storage.persist().catch(() => {});
        void new Promise(resolve => setTimeout(resolve, 1_100)).then(() => refresh(next));
      } else {
        const vault = await readVault(); if (!vault) throw Error('No saved vault found.');
        const salt = new Uint8Array(vault.salt), key = await keyFor(passphrase, salt);
        const next = await open(vault, key);
        keyRef.current = key; saltRef.current = salt;
        setSaved(next); setMode('open'); setMessage('Vault unlocked.');
        void refresh(next);
      }
      setPassphrase('');
    } catch (error) { setMessage((error as Error).name === 'OperationError' ? 'Incorrect passphrase or damaged vault.' : (error as Error).message); }
    finally { setBusy(false); }
  }
  function lock() { setSaved(null); keyRef.current = null; saltRef.current = null; setMode('locked'); setMessage('Vault locked.'); }
  async function forget() { await writeVault(null); setSaved(null); keyRef.current = null; saltRef.current = null; setMode('new'); setMessage('Token and saved account view removed from this browser.'); }

  return <section className="panel p-5" aria-label="Clore account read only">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="eyebrow">OPTIONAL · BYOK</p><h2 className="mt-1 text-lg font-semibold text-ink-100">Clore account view</h2><p className="mt-1 text-sm text-ink-400">Balances and orders only. Your token goes directly from this browser to Clore.</p></div><span className="rounded-full border border-accent-500/30 px-2.5 py-1 text-[11px] font-semibold text-accent-300">READ ONLY UI</span></div>
    {mode === 'loading' && <p className="mt-4 text-sm text-ink-400">Checking browser vault…</p>}
    {(mode === 'new' || mode === 'locked') && <form onSubmit={connect} className="mt-5 flex flex-wrap items-end gap-3">{mode === 'new' && <label className="min-w-[220px] flex-1 text-xs text-ink-400">Clore API token<input type="password" autoComplete="off" value={tokenInput} onChange={event => setTokenInput(event.target.value)} className="mt-1.5 w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2.5 text-sm text-ink-100" /></label>}<label className="min-w-[220px] flex-1 text-xs text-ink-400">Vault passphrase<input type="password" autoComplete={mode === 'new' ? 'new-password' : 'current-password'} value={passphrase} onChange={event => setPassphrase(event.target.value)} className="mt-1.5 w-full rounded-lg border border-ink-700 bg-ink-900 px-3 py-2.5 text-sm text-ink-100" /></label><button disabled={busy} className="rounded-lg bg-accent-500 px-4 py-2.5 text-sm font-semibold text-ink-950" type="submit">{mode === 'new' ? 'Save & connect' : 'Unlock'}</button>{mode === 'locked' && <button onClick={() => void forget()} className="rounded-lg border border-danger-500/40 px-3 py-2.5 text-xs text-danger-400" type="button">Forget device</button>}</form>}
    {mode === 'open' && saved && <><div className="mt-5 flex flex-wrap gap-2"><button onClick={() => void refresh()} disabled={busy} className="rounded-lg border border-ink-700 px-3 py-2 text-xs text-ink-200">Refresh</button><button onClick={lock} className="rounded-lg border border-ink-700 px-3 py-2 text-xs text-ink-200">Lock</button><button onClick={() => void forget()} className="rounded-lg border border-danger-500/40 px-3 py-2 text-xs text-danger-400">Forget device</button></div><div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{saved.wallets.map(wallet => <div key={wallet.name} className="rounded-xl border border-ink-800 bg-ink-900/50 p-4"><p className="text-xs text-ink-500">{wallet.name}</p><p className="mt-1 text-xl font-semibold text-ink-100">{Number(wallet.balance).toLocaleString(undefined, { maximumFractionDigits: 6 })}</p></div>)}</div><div className="mt-5"><p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Orders · {saved.orders.length}</p>{saved.orders.slice(0, 10).map(order => <div key={order.id} className="flex justify-between border-b border-ink-800 py-2 text-sm"><span>#{order.id}</span><span className="text-ink-400">{order.paused ? 'Paused' : order.expired ? 'Expired' : order.online ? 'Online' : 'Listed'}</span></div>)}</div></>}
    {message && <p role="status" className="mt-4 text-xs text-ink-400">{message}</p>}
    <p className="mt-4 text-xs text-ink-500">Encrypted with your passphrase in this browser. Clearing site data removes it. This UI has no rent or cancel controls; your Clore token may still carry broader permissions at Clore.</p>
  </section>;
}
