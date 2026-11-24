import type { Metadata } from 'next';
import Link from 'next/link';

import { QubicLogo } from '@/components/QubicLogo';

/**
 * The client-facing pool app.
 *
 * This is a different product from the console above it: a customer buys a
 * share of the mining pool, and everything on the screen has to make sense
 * to somebody who has never heard of Clore.ai. The console's own navigation
 * is deliberately not shown here.
 *
 * It lives in its own route group so the earn app at /app/earn can carry a
 * shell of its own without dragging this product's chrome along with it.
 */

export const metadata: Metadata = {
  title: 'Aigarth Cloud - Qubic Compute',
  description:
    'A focused community experience for renting Qubic compute and following pool rewards.',
};

export default function ClientAppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="core-shell flex min-h-screen flex-col bg-ink-950">
      <header className="sticky top-0 z-40 border-b border-ink-800 bg-ink-950/85 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-[900px] items-center gap-4 px-4 py-3.5 sm:px-6">
          <Link href="/app" className="flex shrink-0 items-center gap-2.5">
            <span className="grid h-7 w-7 place-items-center rounded-md bg-accent-500/15 text-accent-400">
              <QubicLogo size={16} />
            </span>
            <span className="text-[14px] font-semibold tracking-tight text-ink-100">
              Aigarth Cloud <span className="font-normal text-accent-300">Qubic Compute</span>
            </span>
          </Link>
          <div className="flex-1" />
          <span className="hidden text-[11px] font-medium uppercase tracking-[0.14em] text-ink-400 sm:block">
            Community compute
          </span>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[900px] flex-1 px-4 pb-20 pt-8 sm:px-6">
        {children}
      </main>

      <footer className="border-t border-ink-800 px-4 py-6 sm:px-6">
        <div className="mx-auto flex w-full max-w-[900px] flex-col gap-2 text-[12px] leading-relaxed text-ink-400 sm:flex-row sm:items-center sm:justify-between">
          <p>
            Mining income is not guaranteed. What you receive depends on the QUBIC price and on
            what a solution is worth in the pool&apos;s current epoch, and both move.
          </p>
          <span className="shrink-0 text-accent-300">Aigarth Cloud · Qubic Compute</span>
        </div>
      </footer>
    </div>
  );
}
