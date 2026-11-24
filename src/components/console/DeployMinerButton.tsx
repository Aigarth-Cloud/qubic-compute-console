'use client';

import { useEffect, useRef, useState } from 'react';

import { Button, Spinner } from '@/components/ui';
import { apiFetch, duration } from '@/lib/client/api';

/**
 * Deploy the miner onto a rental, by hand.
 *
 * The console can deploy a miner on its own, but the operator needs to be able
 * to do it too: a rental whose automatic deployment gave up, a miner that was
 * removed and has to go back, a machine the console does not know about. The
 * button is the same request the engine makes, through the same service, so
 * there is only one way a miner ever gets onto a machine.
 *
 * The first deployment uploads 11.8 MB through Clore's SSH proxy, which can
 * take a while - sixteen minutes was measured on a busy host. So the request
 * is not waited on: the console writes the worker record *before* the upload
 * starts, which means the progress is on screen from the console's own state
 * and the button does not have to stay frozen for the length of the upload.
 */

export function DeployMinerButton({
  orderId,
  label = 'Deploy miner',
  mode = 'pplns',
  lastError,
  forceSftp = false,
  variant = 'secondary',
  size = 'sm',
  onDone,
}: {
  /** The Clore order to deploy onto. */
  orderId: number;
  /** What the button says. */
  label?: string;
  /** The pool the miner goes on. */
  mode?: 'pplns' | 'solo' | 'qli';
  /** Last server-side deployment failure, if a background attempt reported one. */
  lastError?: string;
  /** Use the SSH/SFTP upload path instead of downloading the client on the rental. */
  forceSftp?: boolean;
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
  /** Called when the deployment has finished. */
  onDone?: () => void | Promise<void>;
}) {
  const [pending, setPending] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const onDoneRef = useRef(onDone);

  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);

  // A clock of its own, so the wait is legible instead of an indefinite
  // spinner.
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [pending]);

  // The POST is intentionally detached because an upload can take many
  // minutes. Keep the button tied to the durable worker record until that
  // background job reaches a terminal state, otherwise a failed deployment
  // looks accepted and the button becomes misleading or duplicates the job.
  useEffect(() => {
    if (!accepted) return;
    let stopped = false;
    const started = Date.now();

    async function checkDeployment() {
      try {
        const result = await apiFetch<{
          workers: Array<{ orderId: number; status: string; error?: string }>;
        }>('/api/workers');
        const worker = result.workers.find((item) => item.orderId === orderId);
        if (worker?.status === 'failed') {
          if (stopped) return;
          setAccepted(false);
          setError(worker.error ?? 'The miner deployment failed.');
          await onDoneRef.current?.();
          return;
        }
        if (worker?.status === 'starting' || worker?.status === 'running') {
          if (stopped) return;
          setAccepted(false);
          await onDoneRef.current?.();
          return;
        }
      } catch {
        // The page-level polling will surface a request failure. Keep the
        // deployment state visible while the worker endpoint is transiently
        // unavailable.
      }

      if (!stopped && Date.now() - started >= 45 * 60_000) {
        setAccepted(false);
        setError('Deployment timed out after 45 minutes. Check the worker log and retry.');
      }
    }

    void checkDeployment();
    const timer = setInterval(() => void checkDeployment(), 2_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [accepted, orderId]);

  function deploy() {
    setPending(true);
    setAccepted(false);
    setStartedAt(Date.now());
    setNow(Date.now());
    setError(null);
    void apiFetch<{ message: string }>('/api/workers', {
      method: 'POST',
      headers: { 'X-QRC-Async-Deploy': '1' },
      json: {
        orderId,
        mode,
        forceSftp,
        approved: true,
      },
    })
      .then(async () => {
        setPending(false);
        setStartedAt(null);
        setAccepted(true);
        await onDone?.();
      })
      .catch((caught: unknown) => {
        setPending(false);
        setStartedAt(null);
        setError(
          caught instanceof Error ? caught.message : 'The miner could not be deployed.',
        );
      });
  }

  if (pending) {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-400">
        <Spinner size={13} />
        Starting miner deployment
        {startedAt ? ` - ${duration(startedAt, now)} so far` : ''}
      </span>
    );
  }

  if (accepted) {
    return (
      <span
        className="inline-flex items-center gap-1.5 text-[11.5px] text-accent-300"
        role="status"
        aria-live="polite"
      >
        <Spinner size={13} />
        Deployment accepted - waiting for SSH and worker setup
      </span>
    );
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button size={size} variant={variant} onClick={deploy}>
        {label}
      </Button>
      {error || lastError ? (
        <span className="max-w-[28rem] text-[11.5px] text-danger-400" role="alert">
          {error ?? `Last attempt: ${lastError}`}
        </span>
      ) : null}
    </span>
  );
}
