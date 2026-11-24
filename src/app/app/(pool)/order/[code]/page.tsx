'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { Badge, Button, Callout, Panel, Spinner } from '@/components/ui';
import { apiFetch } from '@/lib/client/api';
import { findChain, formatChainAmount } from '@/lib/app/chains';
import type { ClientOrder } from '@/lib/app/types';

/**
 * The client's view of one order.
 *
 * The code in the address is the credential. The page polls so the numbers
 * move while somebody is watching, but the figures on it are the pool's own:
 * what the share has earned is what the pool has mined, valued at today's
 * rate.
 */

type DescribedOrder = ClientOrder & {
  chainLabel: string;
  network: string;
  explorer?: string;
  supportsMemo: boolean;
  earnedQubic: number;
  earnedUsd: number;
  daysRemaining: number;
  dailyQubic: number;
  dailyUsdValue: number;
};

const STEPS = [
  { id: 'awaiting_deposit', label: 'Waiting for the deposit' },
  { id: 'submitted', label: 'Deposit sent' },
  { id: 'active', label: 'Mining' },
  { id: 'payout_requested', label: 'Payout requested' },
  { id: 'paid_out', label: 'Paid out' },
];

export default function OrderPage() {
  const params = useParams<{ code: string }>();
  const code = typeof params?.code === 'string' ? params.code : '';
  const [order, setOrder] = useState<DescribedOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const result = await apiFetch<{ order: DescribedOrder }>(
        `/api/app/orders/${encodeURIComponent(code)}`,
      );
      setOrder(result.order);
      setError(null);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setLoading(false);
    }
  }, [code]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const requestPayout = async (): Promise<void> => {
    setBusy(true);
    try {
      await apiFetch(`/api/app/orders/${encodeURIComponent(code)}/payout`, { method: 'POST' });
      await load();
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-3 text-ink-400">
        <Spinner /> Loading your order
      </div>
    );
  }

  if (!order) {
    return (
      <div className="space-y-5">
        <Callout tone="danger" title="No order matches that code">
          {error ?? 'Check the code and try again.'}
        </Callout>
        <Link href="/app" className="text-[13px] text-accent-400 underline underline-offset-4">
          Back to the pool
        </Link>
      </div>
    );
  }

  const stepIndex = STEPS.findIndex((step) => step.id === order.status);
  const isRunning = order.status === 'active';

  return (
    <div className="space-y-6">
      <div>
        <p className="eyebrow">Order {order.code}</p>
        <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-ink-50">
          {isRunning ? 'Your share is mining' : statusHeadline(order.status)}
        </h1>
      </div>

      {error ? <Callout tone="danger" title="Something went wrong">{error}</Callout> : null}

      <section className="panel p-5">
        <ol className="space-y-3">
          {STEPS.map((step, index) => {
            const done = stepIndex >= 0 && index < stepIndex;
            const current = step.id === order.status;
            return (
              <li key={step.id} className="flex items-center gap-3">
                <span
                  className={`grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${
                    done
                      ? 'bg-mint-500/20 text-mint-400'
                      : current
                        ? 'bg-accent-500/20 text-accent-400'
                        : 'bg-ink-800 text-ink-500'
                  }`}
                >
                  {done ? '✓' : index + 1}
                </span>
                <span className={`text-[13px] ${current ? 'text-ink-50' : 'text-ink-400'}`}>
                  {step.label}
                </span>
                {current ? <Badge tone="accent">now</Badge> : null}
              </li>
            );
          })}
        </ol>
      </section>

      {order.status === 'awaiting_deposit' || order.status === 'submitted' ? (
        <Panel title="Send this to start your share" eyebrow="Deposit">
          <div className="grid gap-4 sm:grid-cols-2">
            <Detail
              label="Amount to send"
              value={formatChainAmount(
                findChain(order.chain) ?? {
                  id: order.chain,
                  label: order.chainLabel,
                  currency: order.currency,
                  network: order.network,
                  decimals: order.currency === 'QUBIC' ? 0 : 6,
                  payPrecision: order.currency === 'QUBIC' ? 0 : 2,
                  supportsMemo: order.supportsMemo,
                  explorer: order.explorer,
                  howToIdentify: '',
                },
                order.amountToSend,
              )}
            />
            <Detail label="Network" value={order.network} />
            <Detail label="Address" value={order.depositAddress} mono />
            {order.memo ? <Detail label="Memo / tag" value={order.memo} mono /> : null}
          </div>
          <p className="mt-4 text-[12px] leading-relaxed text-ink-400">
            Send exactly the amount
            {order.supportsMemo
              ? ' and attach the reference as the memo or tag'
              : ', including the cents - the amount is what tells us which order the deposit is for'}
            . The operator confirms the deposit once it appears on the network, and your share
            starts earning then.
          </p>
        </Panel>
      ) : null}

      <Panel title="What you have" eyebrow="Your share">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Detail
            label="Your share"
            value={`${(order.share * 100).toFixed(1)}% of the pool`}
          />
          <Detail label="You receive" value={`${compact(order.dailyQubic)} QUBIC a day`} />
          <Detail
            label="Earned so far"
            value={`${compact(order.earnedQubic)} QUBIC`}
          />
          <Detail
            label="Worth now"
            value={`$${order.earnedUsd.toFixed(2)}`}
          />
        </div>
        {isRunning ? (
          <p className="mt-4 text-[13px] leading-relaxed text-ink-400">
            {order.daysRemaining.toFixed(1)} days left of your {order.termDays}-day term. The
            amount you have earned moves with the pool and with the price of QUBIC; your fee
            does not.
          </p>
        ) : null}
      </Panel>

      {order.status === 'active' ? (
        <Button onClick={requestPayout} disabled={busy}>
          {busy ? <Spinner /> : null}
          Ask for a payout
        </Button>
      ) : null}

      <Link href="/app" className="inline-block text-[13px] text-accent-400 underline underline-offset-4">
        Back to the pool
      </Link>
    </div>
  );
}

function Detail({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div>
      <p className="eyebrow">{label}</p>
      <p
        className={`mt-1 break-words text-[14px] text-ink-50 ${mono ? 'font-mono text-[12px]' : ''}`}
      >
        {value}
      </p>
    </div>
  );
}

function compact(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString('en-US');
}

function statusHeadline(status: ClientOrder['status']): string {
  switch (status) {
    case 'awaiting_deposit':
      return 'Waiting for your deposit';
    case 'submitted':
      return 'Deposit sent — waiting for it to clear';
    case 'payout_requested':
      return 'Payout requested';
    case 'paid_out':
      return 'Paid out';
    case 'expired':
      return 'This order expired';
    case 'cancelled':
      return 'This order was cancelled';
    default:
      return 'Your order';
  }
}
