'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Button, Callout, Field, Panel, Spinner, TextInput } from '@/components/ui';
import { PageHeader } from '@/components/console/PageHeader';
import { Icon } from '@/components/icons';
import { ApiRequestError, apiFetch } from '@/lib/client/api';

interface SetupStatus {
  configured: boolean;
  hasApiKey: boolean;
  hasWallet: boolean;
  wallet?: string;
  apiKeyFingerprint?: string;
  workerAliasPrefix: string;
  miningMode?: 'cpu' | 'cpu-gpu';
  autoDeployMiner: boolean;
}

type Step = 0 | 1 | 2 | 3 | 4;

const STEPS = [
  { label: 'Welcome', icon: 'home' as const },
  { label: 'Clore access', icon: 'shield' as const },
  { label: 'Payout wallet', icon: 'wallet' as const },
  { label: 'Mining setup', icon: 'cpu' as const },
  { label: 'Launch centre', icon: 'check' as const },
];

const WALLET_HINT = 'Your public Qubic address. Mining payouts are sent here, so it must match the wallet you use to check your balance.';
const CORE_SETUP = process.env.NEXT_PUBLIC_QRC_SURFACE !== 'advanced' && process.env.NEXT_PUBLIC_QRC_SURFACE !== 'reastudio';

export default function SetupPage() {
  const router = useRouter();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [step, setStep] = useState<Step>(0);
  const [apiKey, setApiKey] = useState('');
  const [wallet, setWallet] = useState('');
  const [aliasPrefix, setAliasPrefix] = useState('qrc');
  const [miningMode, setMiningMode] = useState<'cpu' | 'cpu-gpu'>('cpu');
  const [autoDeploy, setAutoDeploy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [issues, setIssues] = useState<Array<{ path: string; message: string }>>([]);
  const [success, setSuccess] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (CORE_SETUP) dialogRef.current?.focus();
  }, []);

  useEffect(() => {
    apiFetch<SetupStatus>('/api/setup')
      .then((data) => {
        setStatus(data);
        if (data.wallet) setWallet(data.wallet);
        if (data.workerAliasPrefix) setAliasPrefix(data.workerAliasPrefix);
        if (data.miningMode) setMiningMode(data.miningMode);
        setAutoDeploy(data.autoDeployMiner);
      })
      .catch((caught) => setError((caught as Error).message));
  }, []);

  const walletLooksValid = /^[A-Z0-9]{46,70}$/.test(wallet.trim());
  const hasToken = apiKey.trim().length >= 8;
  const canContinue = useMemo(() => {
    if (step === 1) return hasToken;
    if (step === 2) return walletLooksValid;
    if (step === 3) return aliasPrefix.trim().length >= 2;
    return true;
  }, [aliasPrefix, hasToken, step, walletLooksValid]);

  function next() { setError(null); setIssues([]); setStep((current) => Math.min(4, current + 1) as Step); }
  function back() { setError(null); setIssues([]); setStep((current) => Math.max(0, current - 1) as Step); }

  async function launch() {
    setSaving(true); setError(null); setIssues([]); setSuccess(null);
    try {
      const result = await apiFetch<{ ok: boolean; error?: string; message?: string }>('/api/setup', {
        method: 'POST',
        json: { cloreApiKey: apiKey, qubicWallet: wallet, workerAliasPrefix: aliasPrefix },
      });
      if (!result.ok) { setError(result.error ?? 'Clore did not accept that token.'); setStep(1); return; }
      await apiFetch('/api/settings', { method: 'PATCH', json: { miningMode, autoDeployMiner: autoDeploy, workerAliasPrefix: aliasPrefix } });
      setSuccess(result.message ?? 'Your control centre is ready.');
      setApiKey('');
      setTimeout(() => router.push('/'), 900);
    } catch (caught) {
      const apiError = caught as ApiRequestError;
      setError(apiError.message); setIssues(apiError.issues ?? []);
    } finally { setSaving(false); }
  }

  function keepFocusInDialog(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      router.push('/');
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled])',
      ) ?? [],
    );
    if (controls.length === 0) return;
    if (event.shiftKey && document.activeElement === controls[0]) {
      event.preventDefault();
      controls[controls.length - 1].focus();
    } else if (!event.shiftKey && document.activeElement === controls[controls.length - 1]) {
      event.preventDefault();
      controls[0].focus();
    }
  }

  if (CORE_SETUP) {
    const titles = [
      'Your compute starts here',
      'Connect Clore access',
      'Set your payout wallet',
      'Choose mining defaults',
      'Review and launch',
    ];
    return (
      <div className="fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto bg-ink-950/85 p-3 backdrop-blur-md sm:p-6">
        <div
          ref={dialogRef}
          role="dialog"
          aria-modal="true"
          aria-labelledby="core-setup-title"
          tabIndex={-1}
          onKeyDown={keepFocusInDialog}
          className="grid w-full max-w-[980px] overflow-hidden rounded-[28px] border border-ink-700 bg-ink-900 shadow-[0_28px_90px_rgba(0,0,0,0.45)] outline-none lg:min-h-[640px] lg:grid-cols-[0.88fr_1.12fr]"
        >
          <aside className="relative hidden flex-col overflow-hidden border-r border-ink-700 bg-ink-950 p-8 lg:flex">
            <div className="pointer-events-none absolute -right-20 top-20 h-72 w-72 rounded-full bg-accent-500/10 blur-3xl" />
            <div className="pointer-events-none absolute -left-20 bottom-12 h-64 w-64 rounded-full bg-violet-500/10 blur-3xl" />
            <div className="relative">
              <div className="flex items-center gap-3">
                <span className="grid h-11 w-11 place-items-center rounded-2xl border border-accent-500/30 bg-accent-500/10 text-accent-300"><Icon name="globe" size={22} /></span>
                <div><p className="text-[15px] font-bold tracking-tight text-ink-50">Aigarth Cloud</p><p className="text-[11px] font-medium tracking-wide text-accent-300">QUBIC COMPUTE CONSOLE</p></div>
              </div>
              <p className="mt-12 text-[10px] font-semibold uppercase tracking-[0.2em] text-accent-300">Guided setup</p>
              <h2 className="mt-3 max-w-[15ch] text-[32px] font-semibold leading-[1.08] tracking-tight text-ink-50">Put your compute to work.</h2>
              <p className="mt-4 max-w-[32ch] text-[13px] leading-relaxed text-ink-400">Connect your rental account, choose where QUBIC rewards land, and set how your miners start. You approve each rental.</p>
              <ol className="mt-10 space-y-2" aria-label="Setup steps">
                {STEPS.map((item, index) => (
                  <li key={item.label} className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 ${index === step ? 'border-accent-500/35 bg-accent-500/10 text-ink-50' : 'border-transparent text-ink-400'}`}>
                    <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-lg ${index < step ? 'bg-mint-500/15 text-mint-400' : index === step ? 'bg-accent-500/20 text-accent-300' : 'bg-ink-800 text-ink-500'}`}><Icon name={index < step ? 'check' : item.icon} size={15} /></span>
                    <span className="text-[12px] font-medium">{item.label}</span>
                    <span className="ml-auto text-[10px] tabular text-ink-500">0{index + 1}</span>
                  </li>
                ))}
              </ol>
            </div>
            <div className="relative mt-auto pt-8 text-[11px] leading-relaxed text-ink-500">No machine is rented and no money is spent during setup.</div>
          </aside>

          <section className="flex min-h-[540px] flex-col p-5 sm:p-8 lg:p-10">
            <div className="flex items-start justify-between gap-4">
              <div><p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-accent-300">Step {step + 1} of {STEPS.length}</p><h1 id="core-setup-title" className="mt-2 text-[24px] font-semibold tracking-tight text-ink-50 sm:text-[28px]">{titles[step]}</h1></div>
              <Link href="/" aria-label="Close setup" className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-ink-700 text-ink-400 transition-colors hover:bg-ink-800 hover:text-ink-100"><Icon name="close" size={17} /></Link>
            </div>
            <div className="mt-5 flex gap-1.5 lg:hidden" aria-label={`Step ${step + 1} of ${STEPS.length}`}>
              {STEPS.map((item, index) => <span key={item.label} className={`h-1 flex-1 rounded-full ${index <= step ? 'bg-accent-500' : 'bg-ink-700'}`} />)}
            </div>
            {status?.configured ? <div className="mt-5"><Callout tone="info" title="Already configured">Your existing rentals and history will stay in place.</Callout></div> : null}

            <div className="flex-1 py-7">
              {step === 0 ? <div className="space-y-6"><p className="max-w-[44ch] text-[14px] leading-relaxed text-ink-300">Aigarth Cloud brings renting, QUBIC mining, and resource monitoring into one local console. Start with three details; you can browse machines before renting any.</p><div className="grid gap-3 sm:grid-cols-3">{([['shield', 'Clore access', 'A token for approved rentals'], ['wallet', 'Payout wallet', 'Your public QUBIC address'], ['cpu', 'Miner defaults', 'How your workers start']] as const).map(([icon, label, detail]) => <div key={label} className="rounded-2xl border border-ink-700 bg-ink-850/60 p-4"><Icon name={icon} size={19} className="text-accent-300" /><p className="mt-4 text-[12px] font-semibold text-ink-100">{label}</p><p className="mt-1 text-[11px] leading-snug text-ink-400">{detail}</p></div>)}</div><p className="text-[12px] text-ink-500">Sharing spare GPU and memory for AI tasks is planned for the network.</p></div> : null}
              {step === 1 ? <div className="space-y-5"><p className="text-[13px] leading-relaxed text-ink-400">The token lets the console read Clore and manage rentals you explicitly approve. It is encrypted on this machine.</p><Field label="Clore API token" htmlFor="core-api-key" hint="Create a token in your Clore account API settings."><TextInput id="core-api-key" type="password" autoComplete="off" spellCheck={false} placeholder="Paste your Clore API token" value={apiKey} onChange={(event) => setApiKey(event.target.value)} /></Field>{status?.hasApiKey ? <Callout tone="info">A token is stored ({status.apiKeyFingerprint}). Enter a new token to replace it.</Callout> : null}</div> : null}
              {step === 2 ? <div className="space-y-5"><p className="text-[13px] leading-relaxed text-ink-400">Mining rewards are tracked and paid to this public QUBIC address.</p><Field label="QUBIC payout address" htmlFor="core-wallet" hint={WALLET_HINT} error={wallet.length > 0 && !walletLooksValid ? 'A QUBIC address is 46–70 uppercase letters and digits.' : null}><TextInput id="core-wallet" spellCheck={false} placeholder="Your QUBIC receive address" value={wallet} onChange={(event) => setWallet(event.target.value.toUpperCase())} className="font-mono text-[12px]" /></Field><Callout tone="info" title="Public address only">Never enter a seed phrase or private key.</Callout></div> : null}
              {step === 3 ? <div className="space-y-5"><div><p className="field-label">Miner mode</p><div className="grid gap-3 sm:grid-cols-2">{([['cpu', 'CPU only', 'Start with the CPU trainer.'], ['cpu-gpu', 'CPU + GPU', 'Use both when supported.']] as const).map(([value, label, detail]) => <button key={value} type="button" onClick={() => setMiningMode(value)} aria-pressed={miningMode === value} className={`rounded-2xl border p-4 text-left transition-colors ${miningMode === value ? 'border-accent-500/60 bg-accent-500/10' : 'border-ink-700 bg-ink-850/50 hover:border-ink-600'}`}><p className="text-[13px] font-semibold text-ink-50">{label}</p><p className="mt-1 text-[11px] text-ink-400">{detail}</p></button>)}</div></div><Field label="Worker name prefix" htmlFor="core-alias" hint="The console appends each rental’s order number."><TextInput id="core-alias" value={aliasPrefix} onChange={(event) => setAliasPrefix(event.target.value)} className="max-w-[230px] font-mono text-[12px]" /></Field><label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-ink-700 bg-ink-850/50 p-4"><input type="checkbox" checked={autoDeploy} onChange={(event) => setAutoDeploy(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--accent-500))]" /><span><span className="block text-[12px] font-semibold text-ink-100">Auto-start miners on approved rentals</span><span className="mt-1 block text-[11px] leading-relaxed text-ink-400">This only deploys to machines you have already rented. It never rents or spends money.</span></span></label></div> : null}
              {step === 4 ? <div className="space-y-5"><p className="text-[13px] leading-relaxed text-ink-400">We will verify your token and save your choices. No rental is created during setup.</p><div className="grid gap-3 rounded-2xl border border-ink-700 bg-ink-850/50 p-5 sm:grid-cols-2"><Review label="Clore access" value="Token will be verified" /><Review label="Payout wallet" value={`${wallet.slice(0, 8)}…${wallet.slice(-6)}`} mono /><Review label="Miner mode" value={miningMode === 'cpu-gpu' ? 'CPU + GPU' : 'CPU only'} /><Review label="Worker prefix" value={aliasPrefix} mono /><Review label="Auto-deploy" value={autoDeploy ? 'On for approved rentals' : 'Off'} /></div></div> : null}
              {error ? <div className="mt-5"><Callout tone="danger" title="Could not finish setup"><p>{error}</p>{issues.length > 0 ? <ul className="mt-2 list-disc space-y-1 pl-5">{issues.map((issue) => <li key={issue.path}>{issue.path}: {issue.message}</li>)}</ul> : null}</Callout></div> : null}
              {success ? <div className="mt-5"><Callout tone="success" title="Console ready">{success} Opening the dashboard...</Callout></div> : null}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink-700 pt-5">
              <div className="flex items-center gap-2">{step > 0 ? <Button variant="secondary" onClick={back} disabled={saving}><Icon name="chevron-right" size={14} className="rotate-180" /> Back</Button> : null}{step < 4 ? <Button onClick={next} disabled={!canContinue}>{step === 0 ? 'Get started' : 'Continue'} <Icon name="chevron-right" size={14} /></Button> : <Button onClick={launch} disabled={saving}>{saving ? <><Spinner /> Checking and saving...</> : <><Icon name="check" size={15} /> Launch console</>}</Button>}</div>
              <Link href="/marketplace" className="text-[12px] font-medium text-ink-400 underline decoration-ink-600 underline-offset-4 hover:text-ink-200">Browse machines first</Link>
            </div>
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader title="Set up your mining control centre" subtitle="A short guided setup gets your wallet, compute access, and miner defaults ready. You stay in control of every rental and spend." />
      <div className="mb-6 grid grid-cols-5 gap-1.5 sm:gap-3" aria-label="Setup progress">
        {STEPS.map((item, index) => {
          const active = index === step; const complete = index < step;
          return <div key={item.label} className="min-w-0"><div className={`h-1 rounded-full ${complete || active ? 'bg-accent-500' : 'bg-ink-800'}`} /><div className={`mt-2 flex items-center gap-1.5 ${active ? 'text-accent-300' : 'text-ink-500'}`}><Icon name={complete ? 'check' : item.icon} size={13} /><span className="hidden truncate text-[11px] font-medium sm:block">{item.label}</span></div></div>;
        })}
      </div>
      {status?.configured ? <Callout tone="info" title="This control centre is already configured">You can refresh the Clore token or update the defaults here. Your existing rentals and worker history will be kept.</Callout> : null}
      <div className="mt-4">
        {step === 0 ? <WelcomeStep onNext={next} /> : null}
        {step === 1 ? <CredentialsStep apiKey={apiKey} setApiKey={setApiKey} hasApiKey={Boolean(status?.hasApiKey)} fingerprint={status?.apiKeyFingerprint} /> : null}
        {step === 2 ? <WalletStep wallet={wallet} setWallet={setWallet} valid={walletLooksValid} /> : null}
        {step === 3 ? <MiningStep aliasPrefix={aliasPrefix} setAliasPrefix={setAliasPrefix} miningMode={miningMode} setMiningMode={setMiningMode} autoDeploy={autoDeploy} setAutoDeploy={setAutoDeploy} /> : null}
        {step === 4 ? <ReviewStep wallet={wallet} aliasPrefix={aliasPrefix} miningMode={miningMode} autoDeploy={autoDeploy} /> : null}
      </div>
      {error ? <div className="mt-4"><Callout tone="danger" title="Could not finish setup"><p>{error}</p>{issues.length > 0 ? <ul className="mt-2 list-disc space-y-1 pl-5">{issues.map((issue) => <li key={issue.path}>{issue.path}: {issue.message}</li>)}</ul> : null}</Callout></div> : null}
      {success ? <div className="mt-4"><Callout tone="success" title="Control centre ready">{success} Opening the dashboard...</Callout></div> : null}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {step > 0 ? <Button variant="secondary" onClick={back} disabled={saving}><Icon name="chevron-right" size={14} className="rotate-180" /> Back</Button> : null}
          {step > 0 && step < 4 ? <Button onClick={next} disabled={!canContinue}>Continue <Icon name="chevron-right" size={14} /></Button> : null}
          {step === 4 ? <Button onClick={launch} disabled={saving}>{saving ? <><Spinner /> Checking and saving...</> : <><Icon name="check" size={15} /> Launch control centre</>}</Button> : null}
        </div>
        <Link href="/marketplace" className="text-[13px] text-ink-400 underline decoration-ink-600 underline-offset-4 hover:text-ink-200">Browse machines first</Link>
      </div>
    </div>
  );
}

function WelcomeStep({ onNext }: { onNext: () => void }) {
  return <Panel title="Welcome to Aigarth Cloud" eyebrow="STEP 1 OF 5" icon="home"><div className="grid gap-6 md:grid-cols-[1.2fr_0.8fr] md:items-center"><div><h2 className="text-2xl font-bold tracking-tight text-ink-50">Your compute, one clear centre.</h2><p className="mt-3 max-w-[56ch] text-[14px] leading-relaxed text-ink-400">We will connect the account that rents machines, the wallet that receives rewards, and the defaults your miners should use. This setup does not rent anything.</p><Button className="mt-5" onClick={onNext}>Begin setup <Icon name="chevron-right" size={14} /></Button></div><div className="rounded-2xl border border-accent-500/20 bg-accent-500/8 p-4"><p className="eyebrow text-accent-300">You will need</p><ul className="mt-3 space-y-3 text-[13px] text-ink-200"><li className="flex gap-2"><Icon name="shield" size={16} className="text-accent-400" /> A Clore API token</li><li className="flex gap-2"><Icon name="wallet" size={16} className="text-accent-400" /> A Qubic payout address</li><li className="flex gap-2"><Icon name="cpu" size={16} className="text-accent-400" /> A few miner preferences</li></ul></div></div></Panel>;
}

function CredentialsStep({ apiKey, setApiKey, hasApiKey, fingerprint }: { apiKey: string; setApiKey: (value: string) => void; hasApiKey: boolean; fingerprint?: string }) {
  return <Panel title="Connect your Clore account" eyebrow="STEP 2 OF 5" icon="shield"><div className="max-w-2xl space-y-4"><p className="text-[13px] leading-relaxed text-ink-400">The token lets Core read your marketplace and manage the rentals you explicitly approve. It is encrypted on this machine and never sent to the browser after saving.</p><Field label="Clore API token" htmlFor="apiKey" hint="Create one in your Clore account API settings."><TextInput id="apiKey" type="password" autoComplete="off" spellCheck={false} placeholder="Paste your Clore API token" value={apiKey} onChange={(event) => setApiKey(event.target.value)} /></Field>{hasApiKey ? <Callout tone="info">A token is already stored ({fingerprint}). Enter a new one only if you want to replace it.</Callout> : null}</div></Panel>;
}

function WalletStep({ wallet, setWallet, valid }: { wallet: string; setWallet: (value: string) => void; valid: boolean }) {
  return <Panel title="Choose your payout wallet" eyebrow="STEP 3 OF 5" icon="wallet"><div className="max-w-2xl space-y-4"><p className="text-[13px] leading-relaxed text-ink-400">This is the public Qubic address where your mining rewards are tracked and paid.</p><Field label="Qubic wallet address" htmlFor="wallet" hint={WALLET_HINT} error={wallet.length > 0 && !valid ? 'A Qubic address is 46-70 uppercase letters and digits.' : null}><TextInput id="wallet" spellCheck={false} placeholder="e.g. ABCD...1234" value={wallet} onChange={(event) => setWallet(event.target.value.toUpperCase())} className="font-mono text-[12px]" /></Field><Callout tone="info" title="Public address only">Never paste a seed phrase or private key here.</Callout></div></Panel>;
}

function MiningStep({ aliasPrefix, setAliasPrefix, miningMode, setMiningMode, autoDeploy, setAutoDeploy }: { aliasPrefix: string; setAliasPrefix: (value: string) => void; miningMode: 'cpu' | 'cpu-gpu'; setMiningMode: (value: 'cpu' | 'cpu-gpu') => void; autoDeploy: boolean; setAutoDeploy: (value: boolean) => void }) {
  return <Panel title="Set your mining defaults" eyebrow="STEP 4 OF 5" icon="cpu"><div className="space-y-5"><div><p className="field-label">Miner mode</p><div className="grid gap-3 sm:grid-cols-2">{([['cpu', 'CPU only', 'Simple starting point for any rental.'], ['cpu-gpu', 'CPU + GPU', 'Use the GPU when the machine supports it.']] as const).map(([value, title, copy]) => <button key={value} type="button" onClick={() => setMiningMode(value)} className={`rounded-xl border p-4 text-left transition-colors ${miningMode === value ? 'border-accent-500/60 bg-accent-500/10' : 'border-ink-750 bg-ink-900/60 hover:border-ink-700'}`}><p className="text-[14px] font-semibold text-ink-50">{title}</p><p className="mt-1 text-[12px] leading-relaxed text-ink-400">{copy}</p></button>)}</div></div><Field label="Worker name prefix" htmlFor="aliasPrefix" hint="Core appends each rental's order number to keep pool workers unique."><TextInput id="aliasPrefix" value={aliasPrefix} onChange={(event) => setAliasPrefix(event.target.value)} className="max-w-[220px] font-mono text-[12px]" /></Field><label className="flex cursor-pointer items-start gap-3 rounded-xl border border-ink-750 bg-ink-900/60 p-4"><input type="checkbox" checked={autoDeploy} onChange={(event) => setAutoDeploy(event.target.checked)} className="mt-0.5 h-4 w-4 accent-[rgb(var(--accent-500))]" /><span><span className="block text-[13px] font-medium text-ink-100">Auto-start a miner on rentals I already approve</span><span className="mt-1 block text-[12px] leading-relaxed text-ink-400">This never rents a machine or spends money. It only deploys after you have paid for a rental.</span></span></label></div></Panel>;
}

function ReviewStep({ wallet, aliasPrefix, miningMode, autoDeploy }: { wallet: string; aliasPrefix: string; miningMode: 'cpu' | 'cpu-gpu'; autoDeploy: boolean }) {
  return <Panel title="Review and launch" eyebrow="STEP 5 OF 5" icon="check"><div className="space-y-5"><p className="max-w-2xl text-[13px] leading-relaxed text-ink-400">Core will verify your Clore token, save the encrypted credentials, and apply these defaults. No rental is created during setup.</p><div className="grid gap-4 sm:grid-cols-2"><Review label="Clore access" value="Token will be verified now" /><Review label="Payout wallet" value={`${wallet.slice(0, 8)}…${wallet.slice(-6)}`} mono /><Review label="Miner mode" value={miningMode === 'cpu-gpu' ? 'CPU + GPU' : 'CPU only'} /><Review label="Worker prefix" value={aliasPrefix} mono /><Review label="Auto-deploy" value={autoDeploy ? 'Enabled after approved rentals' : 'Off — manual deployment'} /></div></div></Panel>;
}

function Review({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div><p className="eyebrow">{label}</p><p className={`mt-1 text-[14px] text-ink-50 ${mono ? 'font-mono text-[12px]' : ''}`}>{value}</p></div>;
}
