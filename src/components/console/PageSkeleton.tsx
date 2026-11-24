'use client';

import { Skeleton } from '@/components/ui';

/**
 * The shape of a console page while its numbers are still coming.
 *
 * A page that loads into a spinner and then jumps into its real layout makes
 * the operator read the same screen twice. These stand in for the layout
 * itself - the header, the stat tiles, the table - so the page arrives
 * already the right shape and only the numbers change.
 *
 * The blocks carry no text. A skeleton that guesses at labels shows the
 * operator words that turn out to be wrong, which is worse than a blank.
 */

/** One tile: an icon, a label, a number and a line under it. */
function TileSkeleton() {
  return (
    <div className="panel flex flex-col justify-between px-4 py-4">
      <div className="flex items-start gap-3">
        <Skeleton className="h-10 w-10 shrink-0" rounded="rounded-xl" />
        <div className="min-w-0 flex-1 space-y-2">
          <Skeleton className="h-2.5 w-20" />
          <Skeleton className="h-5 w-24" />
        </div>
      </div>
      <Skeleton className="mt-4 h-8 w-full" />
    </div>
  );
}

/** One row of a table: a name, a line under it, and two values. */
function RowSkeleton({ widths }: { widths: [string, string] }) {
  return (
    <div className="flex items-center gap-3 border-t border-ink-800 px-5 py-3.5 first:border-t-0">
      <Skeleton className="h-8 w-8 shrink-0" rounded="rounded-lg" />
      <div className="min-w-0 flex-1 space-y-2">
        <Skeleton className={`h-3 ${widths[0]}`} />
        <Skeleton className={`h-2.5 ${widths[1]}`} />
      </div>
      <Skeleton className="hidden h-3 w-16 shrink-0 sm:block" />
      <Skeleton className="h-5 w-20 shrink-0" rounded="rounded-full" />
    </div>
  );
}

/** One card, for the pages that show a grid of them. */
function CardSkeleton() {
  return (
    <div className="panel space-y-3 p-4">
      <div className="flex items-center gap-2">
        <Skeleton className="h-3.5 w-28" />
        <Skeleton className="h-5 w-14" rounded="rounded-full" />
      </div>
      <Skeleton className="h-4 w-3/4" />
      <Skeleton className="h-2.5 w-1/2" />
      <Skeleton className="h-1.5 w-full" />
    </div>
  );
}

/**
 * The rows of a table, for a page that draws its own panel around them.
 *
 * Used where the panel and its title are already on screen and only the
 * contents are still arriving.
 */
export function TableRowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="px-5 pb-2">
      {Array.from({ length: rows }, (_, index) => (
        <RowSkeleton
          key={index}
          widths={
            index % 3 === 0
              ? ['w-2/5', 'w-1/4']
              : index % 3 === 1
                ? ['w-1/3', 'w-1/3']
                : ['w-2/5', 'w-1/5']
          }
        />
      ))}
    </div>
  );
}

/** A grid of cards, for the pages that show a rig or a machine per card. */
export function CardGridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
      {Array.from({ length: count }, (_, index) => (
        <CardSkeleton key={index} />
      ))}
    </div>
  );
}

/**
 * A stack of collapsed list rows, for a page whose listing is accordions.
 *
 * Each row stands in for one folded panel: an icon, a name, a line under it
 * and the figures that sit on the right of the header.
 */
export function ListRowsSkeleton({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" aria-hidden="true">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="panel flex items-center gap-3 px-5 py-4">
          <Skeleton className="h-7 w-7 shrink-0" rounded="rounded-lg" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className={`h-3 ${index % 2 === 0 ? 'w-2/5' : 'w-1/3'}`} />
            <Skeleton className="h-2.5 w-1/4" />
          </div>
          <Skeleton className="hidden h-5 w-16 shrink-0 sm:block" rounded="rounded-full" />
          <Skeleton className="h-3 w-14 shrink-0" />
        </div>
      ))}
    </div>
  );
}

/**
 * The place a chart will be.
 *
 * The grid lines are drawn on top of the sweep, so the panel reads as a chart
 * that has not drawn itself yet rather than as an empty box.
 */
export function ChartSkeleton({ height = 240 }: { height?: number }) {
  return (
    <div className="relative w-full overflow-hidden" style={{ height }} aria-hidden="true">
      <Skeleton className="h-full w-full" rounded="rounded-xl" />
      <div className="pointer-events-none absolute inset-0 flex flex-col justify-between py-1">
        {[0, 1, 2, 3, 4].map((index) => (
          <span key={index} className="block h-px w-full bg-ink-800/70" />
        ))}
      </div>
    </div>
  );
}

/** One row of a form: a label and the field it belongs to. */
function FieldSkeleton({ narrow = false }: { narrow?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-6 border-t border-ink-800 py-3.5 first:border-t-0">
      <Skeleton className="h-3 w-32" />
      <Skeleton
        className={narrow ? 'h-9 w-40' : 'h-9 w-64'}
        rounded="rounded-lg"
      />
    </div>
  );
}

/**
 * The whole page.
 *
 * `header` is false for a page that renders its own header - the skeleton
 * should not draw a second one over the top of it.
 */
export function PageSkeleton({
  tiles = 4,
  rows = 6,
  layout = 'table',
  side = true,
  header = true,
}: {
  /** How many stat tiles to draw across the top. */
  tiles?: number;
  /** How many rows the table should have. */
  rows?: number;
  /** What the page's body is made of. */
  layout?: 'table' | 'cards' | 'form';
  /** Draw the narrow panel beside the table. */
  side?: boolean;
  /** Draw the page header. A page that renders its own header passes false. */
  header?: boolean;
}) {
  return (
    <div className="space-y-4" aria-busy="true">
      <span className="sr-only">Loading</span>

      {header ? (
        <div className="mb-5 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0 space-y-2.5">
            <Skeleton className="h-7 w-44" rounded="rounded-lg" />
            <Skeleton className="h-3 w-72" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Skeleton className="h-9 w-9" rounded="rounded-xl" />
            <Skeleton className="h-9 w-9" rounded="rounded-xl" />
            <Skeleton className="h-9 w-28" rounded="rounded-xl" />
          </div>
        </div>
      ) : null}

      {tiles > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: tiles }, (_, index) => (
            <TileSkeleton key={index} />
          ))}
        </div>
      ) : null}

      <div
        className={
          side ? 'grid gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]' : undefined
        }
      >
        {layout === 'cards' ? (
          <CardGridSkeleton />
        ) : layout === 'form' ? (
          <div className="panel px-5 pb-2">
            {[0, 1, 2, 3, 4, 5].map((index) => (
              <FieldSkeleton key={index} narrow={index % 2 === 1} />
            ))}
          </div>
        ) : (
          <div className="panel overflow-hidden">
            <div className="panel-header">
              <Skeleton className="h-4 w-32" />
            </div>
            <TableRowsSkeleton rows={rows} />
          </div>
        )}

        {side ? (
          <div className="panel p-5">
            <div className="flex items-center gap-5">
              <Skeleton className="h-24 w-24 shrink-0" rounded="rounded-full" />
              <div className="min-w-0 flex-1 space-y-3">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="flex items-center justify-between gap-3">
                    <Skeleton className="h-2.5 w-16" />
                    <Skeleton className="h-3 w-10" />
                  </div>
                ))}
              </div>
            </div>
            <div className="mt-5 space-y-3 border-t border-ink-800 pt-4">
              {[0, 1, 2].map((index) => (
                <div key={index} className="flex items-center justify-between gap-3">
                  <Skeleton className="h-2.5 w-20" />
                  <Skeleton className="h-3 w-12" />
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
