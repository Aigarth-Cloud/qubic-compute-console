'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';

import { Button, Callout, Spinner } from '@/components/ui';
import { apiFetch, useApi } from '@/lib/client/api';
import { formatChainAmount, type ChainDefinition } from '@/lib/app/chains';
import { amountInCurrency, quoteShare } from '@/lib/app/pricing';
import type { ChainId, ClientOrder } from '@/lib/app/types';

/**
 * The wizard a client walks through.
 *
 * Three steps, in the order somebody actually does them: pick what you want,
 * pick how you are paying, send it. Every number on the screen is worked out
 * from the pool's live state, so the price cannot drift between the quote and
 * the order.
 */

interface AppConfig {
  enabled: boolean;
  chains: ChainDefinition[];
  terms: number[];
  shares: number[];
  minDepositUsd: number;
  maxDepositUsd: number;
  markupPct: number;
  pool: {
    costUsdPerDay: number;
    dailyQubic: number;
    qubicPriceUsd: number;
    miners: number;
    qubicPerSolution: number;
    epoch?: number;
  };
  soldShare: number;
}

interface CreatedOrder {
  order: ClientOrder & {
    chainLabel?: string;
    network?: string;
    explorer?: string;
    supportsMemo?: boolean;
  };
}

export default function ClientAppPage() {
  const config = useApi<AppConfig>('/api/app/config', { intervalMs: 30_000 });
  const [share, setShare] = useState<number | null>(null);
  const [termDays, setTermDays] = useState<number | null>(null);
  const [chain, setChain] = useState<ChainId | null>(null);
  const [created, setCreated] = useState<CreatedOrder | null>(null);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [trackCode, setTrackCode] = useState('');

  const quote = useMemo(() => {
    if (!config.data || share === null || termDays === null) return null;
    return quoteShare(
      {
        costUsdPerDay: config.data.pool.costUsdPerDay,
        dailyQubic: config.data.pool.dailyQubic,
        qubicPriceUsd: config.data.pool.qubicPriceUsd,
        miners: config.data.pool.miners,
        qubicPerSolution: config.data.pool.qubicPerSolution,
        epoch: config.data.pool.epoch,
      },
      share / 100,
      termDays,
      { markupPct: config.data.markupPct },
    );
  }, [config.data, share, termDays]);

  const selectedChain = config.data?.chains.find((item) => item.id === chain);

  const createOrder = async (): Promise<void> => {
    if (!chain || share === null || termDays === null) return;
    setBusy(true);
    setError(null);
    try {
      const result = await apiFetch<CreatedOrder>('/api/app/orders', {
        method: 'POST',
        json: { chain, share: share / 100, termDays },
      });
      setCreated(result);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };

  const markSent = async (): Promise<void> => {
    if (!created) return;
    setBusy(true);
    setError(null);
    try {
      await apiFetch(`/api/app/orders/${encodeURIComponent(created.order.code)}`, {
        method: 'POST',
      });
      setSent(true);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem));
    } finally {
      setBusy(false);
    }
  };

  if (config.loading && !config.data) {
    return (
      <div className="flex items-center gap-3 text-ink-400">
        <Spinner /> Loading the pool
      </div>
    );
  }

  if (!config.data) {
    return (
      <Callout tone="danger" title="Could not load the pool">
        {config.error ?? 'Try again in a moment.'}
      </Callout>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Step 3: the deposit instructions                                     */
  /* ---------------------------------------------------------------- */
  if (created) {
    const order = created.order;
    const definition = config.data.chains.find((item) => item.id === order.chain);
    return (
      <div className="space-y-6">
        <Header />
        {sent ? (
          <Callout tone="success" title="Thanks — we are watching for it">
            Your deposit has been marked as sent. The operator confirms it once it shows up on the
            network, and your share starts earning then.
          </Callout>
        ) : (
          <Callout tone="info" title="Send the deposit to start your share">
            Send exactly the amount below
            {definition && !definition.supportsMemo ? (
              <>
                , including the cents - the amount is what tells us which order the deposit is for
              </>
            ) : (
              <>
                {' '}
                and attach the reference as the memo or tag
              </>
            )}
            . The operator confirms it once it shows up on the network, and your share starts
            earning then.
          </Callout>
        )}

        {error ? <Callout tone="danger" title="Something went wrong">{error}</Callout> : null}

        <section className="panel p-5">
          <p className="eyebrow">Your order</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <Detail
              label="Amount to send"
              value={
                definition
                  ? formatChainAmount(definition, order.amountToSend)
                  : `${order.amountToSend} ${order.currency}`
              }
            />
            <Detail label="Network" value={definition?.network ?? ''} />
            <Detail label="Address" value={order.depositAddress} mono />
            {order.memo ? <Detail label="Memo / tag" value={order.memo} mono /> : null}
            <Detail label="Your share" value={`${(order.share * 100).toFixed(1)}% of the pool`} />
            <Detail label="Term" value={`${order.termDays} days`} />
            <Detail label="Total" value={`$${order.amountUsd.toFixed(2)}`} />
          </div>

          <div className="mt-5 rounded-lg border border-ink-700 bg-ink-850/60 p-3.5">
            <p className="eyebrow">Your code</p>
            <p className="mt-1 font-mono text-[15px] tracking-tight text-ink-50">{order.code}</p>
            <p className="mt-2 text-[12px] leading-relaxed text-ink-400">
              Keep this. It is the only way to see your order and what it has earned.
            </p>
            <Link
              href={`/app/order/${encodeURIComponent(order.code)}`}
              className="mt-3 inline-block text-[13px] font-medium text-accent-400 underline underline-offset-4"
            >
              Follow your order
            </Link>
          </div>

          {!sent ? (
            <Button className="mt-5" onClick={markSent} disabled={busy}>
              {busy ? <Spinner /> : null}
              I have sent it
            </Button>
          ) : null}
        </section>
      </div>
    );
  }

  /* ---------------------------------------------------------------- */
  /* Steps 1 and 2                                                      */
  /* ---------------------------------------------------------------- */
  return (
    <div className="space-y-8">
      <Header />

      {config.error ? (
        <Callout tone="danger" title="Could not load the pool">
          {config.error}
        </Callout>
      ) : null}
      {error ? <Callout tone="danger" title="Something went wrong">{error}</Callout> : null}
      {!config.data.enabled ? (
        <Callout tone="warning" title="The pool is not taking orders right now">
          New orders are closed. If you already have one, paste its code below to follow it.
        </Callout>
      ) : null}
      {config.data.chains.length === 0 ? (
        <Callout tone="warning" title="No way to pay is set up yet">
          The operator has not published a deposit address for any network, so orders cannot be
          taken yet.
        </Callout>
      ) : null}

      <section>
        <StepHeading step="1" title="How much of the pool do you want?" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {config.data.shares.map((option) => {
            const picked = share === option;
            const optionQuote = quoteShare(
              {
                costUsdPerDay: config.data!.pool.costUsdPerDay,
                dailyQubic: config.data!.pool.dailyQubic,
                qubicPriceUsd: config.data!.pool.qubicPriceUsd,
                miners: config.data!.pool.miners,
                qubicPerSolution: config.data!.pool.qubicPerSolution,
                epoch: config.data!.pool.epoch,
              },
              option / 100,
              termDays ?? config.data!.terms[0],
              { markupPct: config.data!.markupPct },
            );
            return (
              <button
                key={option}
                type="button"
                onClick={() => setShare(option)}
                className={`rounded-xl border p-4 text-left transition-colors ${
                  picked
                    ? 'border-accent-500/60 bg-accent-500/10'
                    : 'border-ink-750 bg-ink-900/60 hover:border-ink-700 hover:bg-ink-850'
                }`}
              >
                <p className="text-[20px] font-semibold tracking-tight text-ink-50">{option}%</p>
                <p className="mt-1 text-[12px] text-ink-400">
                  ${optionQuote.feeUsdPerDay.toFixed(2)} a day
                </p>
              </button>
            );
          })}
        </div>
      </section>

      <section>
        <StepHeading step="2" title="How long do you want it for?" />
        <div className="mt-4 flex flex-wrap gap-2">
          {config.data.terms.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setTermDays(option)}
              className={`rounded-lg border px-4 py-2 text-[13px] transition-colors ${
                termDays === option
                  ? 'border-accent-500/60 bg-accent-500/10 text-ink-50'
                  : 'border-ink-750 bg-ink-900/60 text-ink-300 hover:border-ink-700 hover:bg-ink-850'
              }`}
            >
              {option} days
            </button>
          ))}
        </div>
      </section>

      {quote && share !== null && termDays !== null ? (
        <section className="panel p-5">
          <p className="eyebrow">What it costs</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <Detail label="Your fee" value={`$${quote.feeUsdPerDay.toFixed(2)} a day`} />
            <Detail label={`For ${termDays} days`} value={`$${quote.feeUsdTotal.toFixed(2)}`} />
            <Detail
              label="You receive"
              value={`${compactNumber(quote.dailyQubic)} QUBIC a day`}
            />
          </div>
          <p className="mt-4 text-[13px] leading-relaxed text-ink-400">
            The machines that mine your share cost us ${quote.costUsdPerDay.toFixed(2)} a day.
            That is what you are paying for. Everything the pool mines beyond that is what you
            receive, and it is worth about ${quote.dailyUsdValue.toFixed(2)} a day at today&apos;s
            price.
          </p>
          {config.data!.pool.costUsdPerDay > 0 ? (
            <p className="mt-2 text-[13px] leading-relaxed text-ink-400">
              Right now the pool mines about{' '}
              {(config.data!.pool.dailyQubic * config.data!.pool.qubicPriceUsd /
                config.data!.pool.costUsdPerDay).toFixed(1)}{' '}
              dollars for every dollar of machine time it costs. That is the market today, not a
              promise: it is high because QUBIC is cheap against how much the pool is mining, and
              it comes back down if the price moves or the epoch reward falls.
            </p>
          ) : null}
          <p className="mt-2 text-[12px] leading-relaxed text-ink-500">
            Your fee is fixed for the term. What you receive is not: it moves with the price of
            QUBIC and with what a solution is worth in the pool&apos;s current epoch. It can go
            down as well as up.
          </p>
        </section>
      ) : null}

      <section>
        <StepHeading step="3" title="How do you want to pay?" />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {config.data.chains.map((option) => (
            <button
              key={option.id}
              type="button"
              onClick={() => setChain(option.id)}
              className={`rounded-xl border p-4 text-left transition-colors ${
                chain === option.id
                  ? 'border-accent-500/60 bg-accent-500/10'
                  : 'border-ink-750 bg-ink-900/60 hover:border-ink-700 hover:bg-ink-850'
              }`}
            >
              <p className="text-[14px] font-medium text-ink-50">{option.label}</p>
              <p className="mt-1 text-[12px] text-ink-400">
                {option.network} · {option.currency}
              </p>
            </button>
          ))}
        </div>
      </section>

      {selectedChain && quote ? (
        <section className="panel p-5">
          <p className="eyebrow">Your order</p>
          <div className="mt-3 grid gap-4 sm:grid-cols-3">
            <Detail
              label="You pay"
              value={formatChainAmount(
                selectedChain,
                amountInCurrency(
                  quote.feeUsdTotal,
                  selectedChain.currency,
                  config.data!.pool.qubicPriceUsd,
                ),
              )}
            />
            <Detail label="In" value={selectedChain.label} />
            <Detail label="You get" value={`${share}% of the pool`} />
          </div>
          <Button
            className="mt-5"
            onClick={createOrder}
            disabled={busy || !config.data.enabled}
          >
            {busy ? <Spinner /> : null}
            {config.data.enabled ? 'Continue' : 'Orders are closed'}
          </Button>
        </section>
      ) : null}

      <TrackOrder code={trackCode} setCode={setTrackCode} />
    </div>
  );
}

function Header() {
  return (
    <div>
      <p className="eyebrow">Qubic mining pool</p>
      <h1 className="mt-1.5 text-3xl font-semibold tracking-tight text-ink-50">
        Buy a share of what the machines mine
      </h1>
      <p className="mt-2 max-w-[60ch] text-[14px] leading-relaxed text-ink-400">
        We run a pool of GPU machines that mine QUBIC. You buy a share of the pool, and you pay
        for the compute your share uses. Everything the pool mines on top of that is yours.
      </p>
    </div>
  );
}

function StepHeading({ step, title }: { step: string; title: string }) {
  return (
    <div className="flex items-baseline gap-3">
      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-400">
        Step {step}
      </span>
      <h2 className="text-[17px] font-semibold tracking-tight text-ink-50">{title}</h2>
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

function TrackOrder({
  code,
  setCode,
}: {
  code: string;
  setCode: (value: string) => void;
}) {
  return (
    <section className="panel p-5">
      <p className="eyebrow">Already have an order?</p>
      <p className="mt-1.5 text-[13px] text-ink-400">Paste your code to follow it.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <input
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase())}
          placeholder="QRC0-00000-00000"
          className="w-full max-w-[280px] rounded-lg border border-ink-700 bg-ink-950/70 px-3 py-2 font-mono text-[13px] uppercase text-ink-100 placeholder:text-ink-500 outline-none focus:border-accent-500/70 focus:ring-1 focus:ring-accent-500/30"
        />
        <Button
          variant="secondary"
          disabled={!code.trim()}
          onClick={() => {
            window.location.href = `/app/order/${encodeURIComponent(code.trim())}`;
          }}
        >
          Follow it
        </Button>
      </div>
    </section>
  );
}

/** A large number, shortened so it fits on one line. */
function compactNumber(value: number): string {
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(2)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return Math.round(value).toLocaleString('en-US');
}
