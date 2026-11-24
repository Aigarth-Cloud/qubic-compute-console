'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';

import { Icon } from '@/components/icons';
import { Badge, Button, Callout, Dot, Spinner } from '@/components/ui';
import { apiFetch, duration } from '@/lib/client/api';
import { useRentalStartup } from '@/lib/client/startup';
import type { StartupStage } from '@/lib/rentalStartup';
import type { RentalSession, Worker } from '@/lib/types';

/**
 * The startup of a rental, watched.
 *
 * A rental is billed from the moment Clore accepts the order, so the operator
 * needs to see what is happening to it until the miner is actually earning.
 * The tracker shows the four stages of a startup - the order, the container,
 * the deployment and the pool - and says what the console can do about the one
 * it is stuck on.
 */

/** One stage of the startup, drawn as a step. */
function StageStep({ stage }: { stage: StartupStage }) {
  const tone =
    stage.state === 'done'
      ? 'border-mint-500/30 bg-mint-500/8'
      : stage.state === 'failed'
        ? 'border-danger-500/30 bg-danger-500/8'
        : stage.state === 'active'
          ? 'border-accent-500/35 bg-accent-500/8'
          : 'border-ink-800 bg-ink-850/50';

  const iconTone =
    stage.state === 'done'
      ? 'text-mint-400'
      : stage.state === 'failed'
        ? 'text-danger-400'
        : stage.state === 'active'
          ? 'text-accent-400'
          : 'text-ink-500';

  return (
    <li className={`rounded-xl border px-3 py-2.5 ${tone}`}>
      <div className="flex items-center gap-2">
        <span className={`grid h-5 w-5 shrink-0 place-items-center ${iconTone}`}>
          {stage.state === 'active' ? (
            <Spinner size={12} />
          ) : (
            <Icon
              name={stage.state === 'done' ? 'check' : stage.state === 'failed' ? 'alert' : 'clock'}
              size={13}
            />
          )}
        </span>
        <p
          className={`text-[12px] font-semibold ${
            stage.state === 'waiting' ? 'text-ink-400' : 'text-ink-100'
          }`}
        >
          {stage.label}
        </p>
      </div>
      <p className="mt-1.5 text-[11.5px] leading-relaxed text-ink-400">{stage.detail}</p>
    </li>
  );
}

export function RentalStartupTracker({
  orderId,
  label,
  autoDeploy = false,
  onDismiss,
}: {
  orderId: number;
  /** The machine's name, for the heading. */
  label?: string;
  /** Whether the console deploys miners on its own. */
  autoDeploy?: boolean;
  /** Called when the operator closes a finished tracker. */
  onDismiss?: () => void;
}) {
  const { startup, session, loading, error, reload } = useRentalStartup(orderId);
  const [deployRequested, setDeployRequested] = useState(false);
  const [deployError, setDeployError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  // A clock of its own, so the elapsed time moves while the screen is open.
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, []);

  /**
   * Deploy the miner.
   *
   * The upload takes minutes, so the request is not waited on: the worker
   * record is written before the upload starts, which means the tracker can
   * show the progress from the console's own state instead of freezing on a
   * button until the whole upload is over.
   */
  function deploy() {
    setDeployRequested(true);
    setDeployError(null);
    void apiFetch('/api/workers', {
      method: 'POST',
      headers: { 'X-QRC-Async-Deploy': '1' },
      json: {
        orderId,
        mode: 'pplns',
        approved: true,
      },
    })
      .then(() => reload())
      .catch((caught: unknown) => {
        setDeployRequested(false);
        setDeployError(
          caught instanceof Error ? caught.message : 'The miner could not be deployed.',
        );
      });
  }

  /** How long the rental has been starting up. */
  const elapsed = session?.createdAt ? duration(session.createdAt, now) : '-';

  const finished = startup.complete || startup.failed;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span
            className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
              startup.complete
                ? 'bg-mint-500/12 text-mint-400'
                : startup.failed
                  ? 'bg-danger-500/12 text-danger-400'
                  : 'bg-accent-500/12 text-accent-400'
            }`}
          >
            {startup.complete ? (
              <Icon name="check-circle" size={18} />
            ) : startup.failed ? (
              <Icon name="alert" size={18} />
            ) : (
              <Spinner size={16} />
            )}
          </span>
          <div className="min-w-0">
            <p className="text-[14px] font-bold text-ink-50">{startup.headline}</p>
            <p className="mt-0.5 text-[11.5px] text-ink-400">
              {label ? `${label} · ` : ''}Order #{orderId} · started {elapsed} ago
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {startup.complete ? (
            <Link href="/">
              <Button size="sm" variant="secondary">
                Watch it earn on the dashboard
                <Icon name="chevron-right" size={13} />
              </Button>
            </Link>
          ) : null}
          <Button size="sm" variant="ghost" onClick={() => void reload()}>
            <Icon name="refresh" size={13} />
            Refresh
          </Button>
          {/* The tracker stays up until the startup has actually finished. */}
          {onDismiss && finished ? (
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Close
            </Button>
          ) : null}
        </div>
      </div>

      {error ? (
        <Callout tone="danger" title="Could not read the rental's state">
          {error}
        </Callout>
      ) : null}

      <ol className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        {startup.stages.map((stage) => (
          <StageStep key={stage.key} stage={stage} />
        ))}
      </ol>

      {deployError ? (
        <Callout tone="danger" title="The miner could not be deployed">
          {deployError}
        </Callout>
      ) : null}

      {/* The one thing the console cannot do on its own. */}
      {startup.needsMiner && !deployRequested ? (
        autoDeploy ? (
          <p className="rounded-xl border border-ink-800 bg-ink-850/50 px-3 py-2.5 text-[11.5px] leading-relaxed text-ink-400">
            The console deploys the miner by itself on its next check, which is about every 30
            seconds. Nothing else is needed.
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/25 bg-amber-500/8 px-3 py-3">
            <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-ink-200">
              The machine is up, but it has no miner yet. Deploying one uploads the 11.8 MB client
              over Clore&apos;s proxy, so it can take a few minutes.
            </p>
            <Button size="sm" onClick={deploy} disabled={loading}>
              <Icon name="play" size={13} />
              Deploy the miner
            </Button>
          </div>
        )
      ) : null}

      {deployRequested ? (
        <p
          className="flex items-center gap-2 rounded-xl border border-ink-800 bg-ink-850/50 px-3 py-2.5 text-[12px] text-ink-300"
          role="status"
          aria-live="polite"
        >
          <Spinner size={13} />
          Deployment accepted. Preparing the miner; the upload can take a few minutes.
        </p>
      ) : null}
    </div>
  );
}

/**
 * The status of a rig, in one badge.
 *
 * The states that are still moving get a spinner rather than a dot, because
 * "the process is up" is not the same as "the rig is mining" and a screen
 * that cannot tell them apart is the reason a dead rig looks healthy.
 */
export function StartupStatusBadge({
  session,
  worker,
}: {
  session: RentalSession;
  worker?: Worker;
}) {
  if (session.status === 'pending') {
    return (
      <Badge tone="warning">
        <Spinner size={10} />
        booting
      </Badge>
    );
  }
  if (worker?.status === 'deploying') {
    return (
      <Badge tone="warning">
        <Spinner size={10} />
        deploying
      </Badge>
    );
  }
  if (worker?.status === 'starting') {
    return (
      <Badge tone="warning">
        <Spinner size={10} />
        starting
      </Badge>
    );
  }
  if (worker?.status === 'running') {
    return (
      <Badge tone="positive">
        <Dot tone="positive" />
        running
      </Badge>
    );
  }
  if (worker?.status === 'failed') {
    return (
      <Badge tone="negative">
        <Dot tone="negative" />
        failed
      </Badge>
    );
  }
  if (worker?.status === 'stopped') {
    return (
      <Badge tone="neutral">
        <Dot tone="neutral" />
        stopped
      </Badge>
    );
  }
  return (
    <Badge tone="neutral">
      <Dot tone="neutral" />
      no miner
    </Badge>
  );
}
