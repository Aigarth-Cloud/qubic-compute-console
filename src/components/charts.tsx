'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';

/**
 * Small SVG charts.
 *
 * Hand-rolled rather than pulled from a charting library: the console shows
 * two simple series (cost vs revenue over time) and this keeps the bundle
 * small and the styling consistent with the rest of the UI.
 */

export interface Series {
  key: string;
  label: string;
  color: string;
  values: number[];
}

export interface ChartPoint {
  t: number;
  [key: string]: number | undefined;
}

function buildPath(
  values: number[],
  width: number,
  height: number,
  min: number,
  max: number,
): string {
  if (values.length === 0) return '';
  const span = max - min || 1;
  const step = values.length > 1 ? width / (values.length - 1) : width;
  return values
    .map((value, index) => {
      const x = index * step;
      const y = height - ((value - min) / span) * height;
      return `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`;
    })
    .join(' ');
}

function buildArea(
  values: number[],
  width: number,
  height: number,
  min: number,
  max: number,
): string {
  const line = buildPath(values, width, height, min, max);
  if (!line) return '';
  return `${line} L${width},${height} L0,${height} Z`;
}

export function LineChart({
  series,
  labels,
  height = 220,
  formatValue = (v: number) => v.toFixed(2),
  dots = false,
  gradient = false,
  legend = true,
  yAxisWidth = 54,
}: {
  series: Series[];
  labels?: string[];
  height?: number;
  formatValue?: (value: number) => string;
  /** Put a marker on every point, the way the dashboard's earnings chart does. */
  dots?: boolean;
  /** Fill the area under the line with a fading gradient. */
  gradient?: boolean;
  /** Show the colour key under the chart. */
  legend?: boolean;
  /** Room reserved for the y-axis labels. */
  yAxisWidth?: number;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const width = 800;
  const padding = { top: 16, right: 16, bottom: 26, left: yAxisWidth };
  const gradientId = `grad-${useId().replace(/:/g, '')}`;

  /** How many x-axis labels can be drawn without them overlapping. */
  const labelStep = Math.max(1, Math.ceil((labels?.length ?? 0) / 14));

  const { min, max } = useMemo(() => {
    const all = series.flatMap((s) => s.values).filter((v) => Number.isFinite(v));
    if (all.length === 0) return { min: 0, max: 1 };
    const lo = Math.min(...all, 0);
    const hi = Math.max(...all, 1);
    const pad = (hi - lo) * 0.12;
    return { min: lo - pad, max: hi + pad };
  }, [series]);

  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;

  const gridLines = [0, 0.25, 0.5, 0.75, 1].map((t) => min + (max - min) * t);

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full"
        style={{ height }}
        role="img"
        aria-label={`Chart with ${series.length} series`}
        onMouseLeave={() => setHover(null)}
        onMouseMove={(event) => {
          const rect = event.currentTarget.getBoundingClientRect();
          const ratio = (event.clientX - rect.left) / rect.width;
          const count = Math.max(...series.map((s) => s.values.length), 1);
          const index = Math.round(ratio * (count - 1));
          setHover(index >= 0 && index < count ? index : null);
        }}
      >
        <defs>
          {series.map((s) => (
            <linearGradient key={s.key} id={`${gradientId}-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color} stopOpacity={gradient ? 0.34 : 0.1} />
              <stop offset="100%" stopColor={s.color} stopOpacity={0} />
            </linearGradient>
          ))}
        </defs>
        <g transform={`translate(${padding.left},${padding.top})`}>
          {gridLines.map((value, index) => {
            const y = innerHeight - ((value - min) / (max - min || 1)) * innerHeight;
            return (
              <g key={index}>
                <line
                  x1={0}
                  x2={innerWidth}
                  y1={y}
                  y2={y}
                  style={{ stroke: 'var(--chart-grid)' }}
                  strokeWidth={1}
                />
                <text
                  x={-10}
                  y={y + 4}
                  textAnchor="end"
                  className="fill-ink-500"
                  style={{ fontSize: 11 }}
                >
                  {formatValue(value)}
                </text>
              </g>
            );
          })}

          {series.map((s) => (
            <path
              key={s.key}
              d={buildArea(s.values, innerWidth, innerHeight, min, max)}
              fill={gradient ? `url(#${gradientId}-${s.key})` : undefined}
              style={gradient ? undefined : { fill: s.color }}
              opacity={gradient ? 1 : 0.08}
            />
          ))}

          {series.map((s) => (
            <path
              key={`${s.key}-line`}
              d={buildPath(s.values, innerWidth, innerHeight, min, max)}
              fill="none"
              style={{ stroke: s.color }}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}

          {dots
            ? series.map((s) =>
                s.values.map((value, index) => {
                  const count = Math.max(1, s.values.length - 1);
                  const x = (index / count) * innerWidth;
                  const y = innerHeight - ((value - min) / (max - min || 1)) * innerHeight;
                  return (
                    <circle
                      key={`${s.key}-dot-${index}`}
                      cx={x}
                      cy={y}
                      r={index === hover ? 5 : 3.2}
                      fill="var(--chart-surface)"
                      stroke={s.color}
                      strokeWidth={2}
                    />
                  );
                }),
              )
            : null}

          {hover !== null && (
            <line
              x1={(hover / Math.max(1, series[0]?.values.length - 1)) * innerWidth}
              x2={(hover / Math.max(1, series[0]?.values.length - 1)) * innerWidth}
              y1={0}
              y2={innerHeight}
              style={{ stroke: 'var(--chart-hover)' }}
              strokeDasharray="3 3"
            />
          )}

          {labels?.map((label, index) => {
            const count = series[0]?.values.length ?? 0;
            if (count === 0) return null;
            // Only a handful of labels fit across the axis; drawing every one
            // of them turns the row into an unreadable smear.
            if (index % labelStep !== 0 && index !== count - 1) return null;
            const step = count > 1 ? innerWidth / (count - 1) : 0;
            return (
              <text
                key={index}
                x={index * step}
                y={innerHeight + 18}
                textAnchor="middle"
                className="fill-ink-500"
                style={{ fontSize: 10 }}
              >
                {label}
              </text>
            );
          })}
        </g>
      </svg>

      {hover !== null ? (
        <div className="pointer-events-none absolute right-2 top-2 rounded-xl border border-ink-700 bg-ink-900/95 px-3 py-2 text-[12px] shadow-lg">
          {series.map((s) => (
            <div key={s.key} className="flex items-center justify-between gap-4">
              <span className="text-ink-400">{s.label}</span>
              <span className="tabular" style={{ color: s.color }}>
                {formatValue(s.values[hover] ?? 0)}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {legend ? (
        <div className="mt-2 flex flex-wrap items-center gap-4">
          {series.map((s) => (
            <span key={s.key} className="flex items-center gap-1.5 text-[12px] text-ink-400">
              <span className="h-2 w-2 rounded-sm" style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function BarChart({
  data,
  formatValue = (v: number) => v.toFixed(2),
}: {
  data: Array<{ label: string; value: number; color?: string }>;
  formatValue?: (value: number) => string;
}) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="space-y-2">
      {data.map((item) => (
        <div key={item.label} className="grid grid-cols-[130px_1fr_84px] items-center gap-3">
          <span className="truncate text-[12px] text-ink-300" title={item.label}>
            {item.label}
          </span>
          <div className="h-2.5 overflow-hidden rounded-full bg-ink-800">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.max(2, (item.value / max) * 100)}%`,
                background: item.color ?? 'rgb(var(--chart-accent))',
              }}
            />
          </div>
          <span className="tabular text-right text-[12px] text-ink-200">
            {formatValue(item.value)}
          </span>
        </div>
      ))}
      {data.length === 0 ? (
        <p className="py-6 text-center text-[13px] text-ink-500">No data yet.</p>
      ) : null}
    </div>
  );
}

export function Sparkline({
  values,
  color = 'rgb(var(--chart-accent))',
  height = 36,
  fill = false,
}: {
  values: number[];
  color?: string;
  height?: number;
  /** Draw the area under the line, the way the dashboard's tiles do. */
  fill?: boolean;
}) {
  // The id is taken before the early return: a hook cannot be called
  // conditionally, or the number of hooks changes with the data.
  const id = `spark-${useId().replace(/:/g, '')}`;
  if (values.length < 2) {
    return <div className="text-[12px] text-ink-500">Not enough data</div>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const width = 160;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }}>
      {fill ? (
        <>
          <defs>
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.28} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <path d={buildArea(values, width, height, min, max)} fill={`url(#${id})`} />
        </>
      ) : null}
      <path
        d={buildPath(values, width, height, min, max)}
        fill="none"
        style={{ stroke: color }}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * A row of bars, the way the dashboard tiles show a count that changes.
 *
 * Used where the number is a count rather than a rate - running miners, for
 * instance - so a flat line of identical values would say nothing.
 */
export function BarSpark({
  values,
  color = 'rgb(var(--chart-accent))',
  height = 36,
  gap = 3,
}: {
  values: number[];
  color?: string;
  height?: number;
  gap?: number;
}) {
  if (values.length === 0) {
    return <div className="text-[12px] text-ink-500">Not enough data</div>;
  }
  const max = Math.max(...values, 1);
  const width = 160;
  const barWidth = Math.max(2, width / values.length - gap);
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ height }}>
      {values.map((value, index) => {
        const barHeight = Math.max(2, (value / max) * (height - 2));
        return (
          <rect
            key={index}
            x={index * (barWidth + gap)}
            y={height - barHeight}
            width={barWidth}
            height={barHeight}
            rx={Math.min(2, barWidth / 2)}
            fill={color}
            opacity={0.45 + (0.55 * value) / max}
          />
        );
      })}
    </svg>
  );
}

/**
 * A ring that shows one share of a whole.
 *
 * The dashboard's mining stats show how much of the fleet is online, which is
 * a share of a count rather than a rate, so a bar would not read as well.
 */
export function Donut({
  value,
  size = 108,
  thickness = 12,
  color = 'rgb(var(--mint-500))',
  trackColor = 'var(--chart-grid)',
  children,
}: {
  /** The share to draw, from 0 to 1. */
  value: number;
  size?: number;
  thickness?: number;
  color?: string;
  trackColor?: string;
  /** Drawn in the middle of the ring. */
  children?: ReactNode;
}) {
  const radius = (size - thickness) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" role="img" aria-hidden="true">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={trackColor}
          strokeWidth={thickness}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={thickness}
          strokeLinecap="round"
          strokeDasharray={`${circumference * clamped} ${circumference}`}
        />
      </svg>
      {children ? (
        <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
      ) : null}
    </div>
  );
}
