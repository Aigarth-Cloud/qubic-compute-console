'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';

import {
  Accordion,
  Badge,
  Button,
  Callout,
  Dot,
  EmptyState,
  KeyValue,
  Spinner,
} from '@/components/ui';
import { DeployMinerButton } from '@/components/console/DeployMinerButton';
import { StartupStatusBadge } from '@/components/console/RentalStartup';
import { apiFetch, compact, duration, relativeTime, usd } from '@/lib/client/api';
import { cpuTrainerLabel } from '@/lib/cpuTrainer';
import { minerAction } from '@/lib/manualDeploy';
import type { OrderStatus, SessionView } from '@/lib/types';

/**
 * The rentals this console holds, and the ones it used to.
 *
 * A rental is the machine: what it costs a day, what it has earned and what
 * it cost to keep it. The miner on it is a separate thing - a rental can have
 * no miner, and a miner can outlive its rental - so the two are listed apart
 * even though they live on the same page now.
 *
 * The listing is a stack of accordions. A console that has been running for a
 * month holds hundreds of rentals and most of them are over; a folded list
 * lets the operator see the ones that are live without scrolling past the
 * ones that are not.
 */

const STATUS_TONES = {
  active: 'positive',
  pending: 'warning',
  expired: 'neutral',
  cancelled: 'negative',
  unknown: 'neutral',
} as const;

/** A rental can still be terminated while it is running or awaiting Clore. */
function isTerminable(session: { status: OrderStatus }): boolean {
  return session.status === 'active' || session.status === 'pending';
}

function formatDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** How long the rental has been running (or ran, once it is over). */
function sessionLength(session: SessionView['session']): string {
  const start = session.termStart ?? session.createdAt;
  if (session.status === 'active' || session.status === 'pending') {
    return duration(start);
  }
  return duration(start, session.rentalEnd ?? session.termEnd ?? session.cancelledAt);
}

/**
 * Every rental, live ones first.
 *
 * The live ones are the ones the operator can act on, so they come first even
 * though the console keeps the newest first in its state.
 */
export function sortRentals(views: SessionView[]): SessionView[] {
  const rank = (status: OrderStatus) =>
    status === 'active' ? 0 : status === 'pending' ? 1 : status === 'unknown' ? 2 : 3;
  return views
    .slice()
    .sort(
      (a, b) =>
        rank(a.session.status) - rank(b.session.status) ||
        (b.session.createdAt ?? 0) - (a.session.createdAt ?? 0),
    );
}

export function RentalList({
  views,
  onChanged,
}: {
  views: SessionView[];
  /** Called after a rental is cancelled, so the page can take new numbers. */
  onChanged: (message: string) => void | Promise<void>;
}) {
  const sorted = useMemo(() => sortRentals(views), [views]);

  if (sorted.length === 0) {
    return (
      <div className="panel">
        <EmptyState
          title="No rentals yet"
          description="Nothing has been rented from this console. The marketplace page is where you start: pick a machine, confirm the price, and the rental shows up here with its cost and profit."
          action={
            <Link
              href="/marketplace"
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent-500 px-3.5 py-2 text-[13px] font-medium text-white transition-colors hover:bg-accent-400"
            >
              Open the marketplace
            </Link>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {sorted.map((view) => (
        <RentalPanel key={view.session.id} view={view} onChanged={onChanged} />
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* One rental                                                          */
/* ------------------------------------------------------------------ */

/**
 * A rental, folded.
 *
 * The header carries what the operator scans for - is it live, what does it
 * cost, what did it make - and the body carries the rest.
 */
function RentalPanel({
  view,
  onChanged,
}: {
  view: SessionView;
  onChanged: (message: string) => void | Promise<void>;
}) {
  const { session, profitability } = view;

  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [minerBusy, setMinerBusy] = useState<string | null>(null);
  const [minerError, setMinerError] = useState<string | null>(null);
  const [confirmMode, setConfirmMode] = useState<'pplns' | 'solo' | 'qli' | null>(null);
  const [confirmBackend, setConfirmBackend] = useState<'cpu' | 'cpu-gpu' | null>(null);

  const profit = profitability.profitUsdToDate;

  /**
   * Whether this machine is waiting for a miner.
   *
   * A rental can be live and still have nothing mining on it: the automatic
   * deployment may have given up, the miner may have been removed, or the
   * container may have been recreated empty. The operator has to be able to
   * put a miner back on the machine they are paying for.
   */
  const needsMiner = minerAction(session, view.worker);

  const worker = view.worker;
  const switchable = worker ? worker.runtime === 'binary' && isTerminable(session) : false;
  const workerTone = worker
    ? worker.status === 'running'
      ? 'positive'
      : worker.status === 'starting' || worker.status === 'deploying'
        ? 'warning'
        : worker.status === 'failed'
          ? 'negative'
          : 'info'
    : 'neutral';

  async function actMiner(action: 'stop' | 'start' | 'restart') {
    if (!worker) return;
    setMinerBusy(action);
    setMinerError(null);
    try {
      await apiFetch('/api/workers', {
        method: 'PATCH',
        json: { workerId: worker.id, action },
      });
      await onChanged(`Miner ${action === 'restart' ? 'restart' : action} requested for order #${session.id}.`);
    } catch (caught) {
      setMinerError(caught instanceof Error ? caught.message : 'The miner action failed.');
    } finally {
      setMinerBusy(null);
    }
  }

  async function switchMode(next: 'pplns' | 'solo' | 'qli') {
    if (!worker) return;
    setMinerBusy('switch-mode');
    setMinerError(null);
    try {
      await apiFetch('/api/workers', {
        method: 'PATCH',
        json: { workerId: worker.id, action: 'switch-mode', mode: next },
      });
      setConfirmMode(null);
      await onChanged(`Miner mode switch requested for order #${session.id}.`);
    } catch (caught) {
      setMinerError(caught instanceof Error ? caught.message : 'The miner mode could not be changed.');
    } finally {
      setMinerBusy(null);
    }
  }

  async function switchBackend(next: 'cpu' | 'cpu-gpu') {
    if (!worker) return;
    setMinerBusy('switch-backends');
    setMinerError(null);
    try {
      await apiFetch('/api/workers', {
        method: 'PATCH',
        json: { workerId: worker.id, action: 'switch-backends', backend: next },
      });
      setConfirmBackend(null);
      await onChanged(`Miner backend switch requested for order #${session.id}.`);
    } catch (caught) {
      setMinerError(caught instanceof Error ? caught.message : 'The miner backends could not be changed.');
    } finally {
      setMinerBusy(null);
    }
  }

  async function terminate() {
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<{ message: string; minerStopped: boolean }>('/api/rentals', {
        method: 'DELETE',
        json: { orderId: session.id, stopMinerFirst: true },
      });
      setConfirming(false);
      await onChanged(result.message);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : 'The rental could not be cancelled.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Accordion
      title={session.label}
      eyebrow={`Order #${session.id} · ${session.type === 'spot' ? 'Spot' : 'On-demand'}`}
      icon="rig"
      meta={
        <>
          <Badge tone={STATUS_TONES[session.status]}>
            <Dot tone={STATUS_TONES[session.status]} />
            {session.status}
          </Badge>
          <span className="tabular hidden text-ink-300 md:inline">
            {usd(session.pricePerDayUsd)}/day
          </span>
          <span
            className={`tabular ${profit >= 0 ? 'text-mint-400' : 'text-danger-400'}`}
            title="Profit to date, by the console's own reckoning"
          >
            {usd(profit)}
          </span>
        </>
      }
    >
      <div className="grid gap-x-8 sm:grid-cols-2 lg:grid-cols-3">
        <KeyValue label="Price per day">{usd(session.pricePerDayUsd)}</KeyValue>
        <KeyValue label="Total spend">{usd(profitability.costUsdToDate)}</KeyValue>
        <KeyValue label="Profit to date">
          <span className={profit >= 0 ? 'text-mint-400' : 'text-danger-400'}>{usd(profit)}</span>
        </KeyValue>
        <KeyValue label="Profit per day">
          <span
            className={
              profitability.profitUsdPerDay >= 0 ? 'text-mint-400' : 'text-danger-400'
            }
          >
            {usd(profitability.profitUsdPerDay)}
          </span>
        </KeyValue>
        <KeyValue label="Created">{formatDate(session.createdAt)}</KeyValue>
        <KeyValue label="Duration">{sessionLength(session)}</KeyValue>
        <KeyValue label="Miner">
          <StartupStatusBadge session={session} worker={view.worker} />
        </KeyValue>
        <KeyValue label="Renews">
          {session.autoRenew ? (
            <span
              className="tabular text-ink-300"
              title={`Renews itself at the host's price, capped at $${
                session.autoRenewMaxPrice ?? session.pricePerDayUsd
              } a day`}
            >
              <Badge tone="accent">renews</Badge>{' '}
              {usd(session.autoRenewMaxPrice ?? session.pricePerDayUsd)}
            </span>
          ) : session.termEnd ? (
            <span className="tabular whitespace-nowrap text-ink-300">
              ends {formatDate(session.termEnd)}
            </span>
          ) : (
            <span className="text-ink-500">-</span>
          )}
        </KeyValue>
      </div>

      <div className="mt-5 rounded-xl border border-ink-800 bg-ink-950/35 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="eyebrow">Mining</p>
            <p className="mt-1 text-[12px] text-ink-400">
              {worker
                ? worker.activityConfirmed
                  ? 'Pool activity confirmed on this rental.'
                  : worker.containerUp
                    ? 'Miner is up, but the pool has not confirmed activity yet.'
                    : worker.error ?? 'The miner is not running.'
                : 'No miner record exists for this rental yet.'}
            </p>
          </div>
          {worker ? (
            <Badge tone={workerTone}>
              <Dot tone={workerTone} />
              {worker.status}
            </Badge>
          ) : null}
        </div>

        {worker ? (
          <>
            <div className="mt-3 grid gap-x-8 sm:grid-cols-2 lg:grid-cols-4">
              <KeyValue label="Pool">{worker.mode === 'pplns' ? 'PPLNS' : worker.mode === 'qli' ? 'QLI' : 'Solo'}</KeyValue>
              <KeyValue label="Backends">
                {[worker.useGpu && 'GPU', worker.useCpu && 'CPU'].filter(Boolean).join(' + ') || '-'}
              </KeyValue>
              <KeyValue label="CPU trainer">
                {cpuTrainerLabel(session.specs?.cpu, worker.environment)}
              </KeyValue>
              <KeyValue label="Hash rate">
                {worker.hashRate ? `${compact(worker.hashRate)} H/s` : '-'}
                {worker.hashRateKind ? <span className="ml-1 text-ink-500">{worker.hashRateKind}</span> : null}
              </KeyValue>
              <KeyValue label="Pool shares">{worker.mode === 'qli' ? 'Awaiting QLI pool data' : compact(worker.poolSol ?? worker.solutions)}</KeyValue>
              <KeyValue label="Shares / hour">{worker.mode === 'qli' ? '—' : compact(worker.solPerHour)}</KeyValue>
              <KeyValue label="Average / hour">{worker.mode === 'qli' ? '—' : compact(view.profitability.solPerHourAvg)}</KeyValue>
              <KeyValue label="QUBIC mined">{worker.mode === 'qli' ? 'Awaiting QLI pool data' : compact(worker.qubicEarned)}</KeyValue>
              <KeyValue label="Last pool contact">
                {worker.lastPoolSeen ? relativeTime(Date.parse(worker.lastPoolSeen)) : '-'}
              </KeyValue>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-800 pt-4">
              <span className="mr-1 text-[11.5px] uppercase tracking-[0.16em] text-ink-500">Pool</span>
              {(['pplns', 'solo', 'qli'] as const).map((option) => (
                <Button
                  key={option}
                  size="sm"
                  variant={worker.mode === option ? 'primary' : 'secondary'}
                  disabled={worker.mode === option || !switchable || Boolean(minerBusy)}
                  onClick={() => setConfirmMode(option)}
                >
                  {option === 'pplns' ? 'PPLNS' : option === 'qli' ? 'QLI' : 'Solo'}
                </Button>
              ))}
              <span className="ml-2 mr-1 text-[11.5px] uppercase tracking-[0.16em] text-ink-500">Backends</span>
              {(['cpu', 'cpu-gpu'] as const).map((option) => {
                const selected = option === 'cpu' ? !worker.useGpu : worker.useGpu;
                return (
                  <Button
                    key={option}
                    size="sm"
                    variant={selected ? 'primary' : 'secondary'}
                    disabled={selected || !switchable || Boolean(minerBusy)}
                    onClick={() => setConfirmBackend(option)}
                  >
                    {option === 'cpu' ? 'CPU' : 'CPU + GPU'}
                  </Button>
                );
              })}
              <Button size="sm" variant="secondary" onClick={() => void actMiner('start')} disabled={Boolean(minerBusy)}>
                {minerBusy === 'start' ? <Spinner /> : null} Start
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void actMiner('stop')} disabled={Boolean(minerBusy)}>
                {minerBusy === 'stop' ? <Spinner /> : null} Stop
              </Button>
              <Button size="sm" variant="secondary" onClick={() => void actMiner('restart')} disabled={Boolean(minerBusy)}>
                {minerBusy === 'restart' ? <Spinner /> : null} Restart
              </Button>
            </div>

            {confirmMode ? (
              <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/8 p-3">
                <p className="text-[12.5px] leading-relaxed text-ink-200">
                  Switch this miner to {confirmMode === 'pplns' ? 'PPLNS' : confirmMode === 'qli' ? 'QLI' : 'Solo'}? The miner will restart and its share counter starts from zero.
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setConfirmMode(null)} disabled={Boolean(minerBusy)}>
                    Keep {worker.mode === 'pplns' ? 'PPLNS' : worker.mode === 'qli' ? 'QLI' : 'Solo'}
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void switchMode(confirmMode)} disabled={Boolean(minerBusy)}>
                    {minerBusy === 'switch-mode' ? <Spinner /> : null} Switch pool
                  </Button>
                </div>
              </div>
            ) : null}
            {confirmBackend ? (
              <div className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/8 p-3">
                <p className="text-[12.5px] leading-relaxed text-ink-200">
                  Switch this miner to {confirmBackend === 'cpu' ? 'CPU-only' : 'CPU + GPU'} mining? The existing binary will restart in place; no redeploy is required.
                </p>
                <div className="mt-2.5 flex items-center gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setConfirmBackend(null)} disabled={Boolean(minerBusy)}>
                    Keep current
                  </Button>
                  <Button size="sm" variant="primary" onClick={() => void switchBackend(confirmBackend)} disabled={Boolean(minerBusy)}>
                    {minerBusy === 'switch-backends' ? <Spinner /> : null} Switch backends
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
        {minerError ? <div className="mt-3"><Callout tone="danger" title="Could not update the miner">{minerError}</Callout></div> : null}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-800 pt-4">
        {/* The one thing the operator may have to do by hand: put a miner on
            a machine the console is not managing on its own. */}
        {needsMiner !== 'none' ? (
          <>
            <DeployMinerButton
              orderId={session.id}
              label={needsMiner === 'redeploy' ? 'Redeploy miner' : 'Deploy miner'}
              lastError={session.autoDeploy?.lastError}
              forceSftp={needsMiner === 'redeploy'}
              onDone={() =>
                onChanged(
                  `The miner is being deployed onto order #${session.id}. The upload takes a few minutes.`,
                )
              }
            />
            <span className="text-[11.5px] text-ink-500">
              Uploads the 11.8 MB client over Clore&apos;s proxy, so the first upload can take a
              few minutes.
            </span>
          </>
        ) : null}
        {isTerminable(session) ? (
          confirming ? (
            <>
              <p className="mr-auto text-[13px] leading-relaxed text-ink-200">
                Cancel order #{session.id}? The miner is stopped first, then the machine is
                released back to Clore.
              </p>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setConfirming(false)}
                disabled={busy}
              >
                Keep it
              </Button>
              <Button size="sm" variant="danger" onClick={() => void terminate()} disabled={busy}>
                {busy ? (
                  <>
                    <Spinner /> Cancelling...
                  </>
                ) : (
                  'Cancel rental'
                )}
              </Button>
            </>
          ) : (
            <Button
              size="sm"
              variant="danger"
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
            >
              Terminate
            </Button>
          )
        ) : (
          <p className="text-[12px] text-ink-500">
            This rental is {session.status}, so there is nothing left to terminate.
          </p>
        )}
      </div>

      {error ? (
        <div className="mt-3">
          <Callout tone="danger" title="Could not cancel the rental">
            {error}
          </Callout>
        </div>
      ) : null}
    </Accordion>
  );
}
