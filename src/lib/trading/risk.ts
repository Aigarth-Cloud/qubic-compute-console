export interface SymbolFilters { minQty: string; stepSize: string; minNotional: string }
export interface SizingInput { equity: number; available: number; entry: number; stop: number; risk: number; maxMargin?: number; leverage: number; feeRate: number; slippageRate: number; filters: SymbolFilters }

/** All amounts are checked again after exchange-step rounding. No minimum-size override. */
export function sizePaperPosition(input: SizingInput): { quantity: number; notional: number; margin: number; plannedLoss: number } | null {
  const { equity, available, entry, stop, risk, maxMargin = available, leverage, feeRate, slippageRate, filters } = input;
  const step = Number(filters.stepSize), minimum = Number(filters.minQty), minNotional = Number(filters.minNotional);
  if (![equity, available, entry, stop, risk, maxMargin, leverage, feeRate, slippageRate, step, minimum, minNotional].every(Number.isFinite) ||
      equity <= 0 || available <= 0 || entry <= 0 || stop <= 0 || entry === stop || risk <= 0 || leverage <= 0 || leverage > 2 ||
      feeRate < 0 || slippageRate < 0 || step <= 0 || minimum <= 0 || minNotional <= 0) return null;
  const lossPerBtc = Math.abs(entry - stop) + entry * (2 * feeRate + 2 * slippageRate);
  const maxByRisk = risk / lossPerBtc;
  const maxByMargin = Math.min(available, Math.max(0, maxMargin)) / (entry * (1 / leverage + feeRate + slippageRate));
  const quantity = Math.floor(Math.min(maxByRisk, maxByMargin) / step + 1e-10) * step;
  const notional = quantity * entry;
  const margin = notional / leverage + notional * (feeRate + slippageRate);
  const plannedLoss = quantity * lossPerBtc;
  if (quantity < minimum || notional < minNotional || margin > available + 1e-8 || plannedLoss > risk + 1e-8) return null;
  return { quantity: Number(quantity.toFixed(8)), notional, margin, plannedLoss };
}

export interface ForwardCall { hour: number; call: number; made_at: number }
export function assessForwardCall(call: ForwardCall, targetAt: number, observedAt: number, verified: boolean): string | null {
  if (!Number.isInteger(call.hour) || ![0, 1].includes(call.call) || !Number.isInteger(call.made_at)) return 'Ambiguous call';
  if (!verified) return 'Publication provenance is not independently verified';
  if (call.made_at * 1000 > observedAt) return 'Future publication timestamp';
  const intervalStart = targetAt - 3_600_000;
  if (!Number.isFinite(targetAt) || intervalStart <= observedAt || call.made_at * 1000 >= intervalStart) return 'Call is not pre-published for the future interval';
  if (observedAt - call.made_at * 1000 > 2 * 3600_000) return 'Stale call';
  return null;
}
