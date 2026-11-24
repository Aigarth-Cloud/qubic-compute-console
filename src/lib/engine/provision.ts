/**
 * Choosing a machine to rent for a client deposit.
 *
 * This is the one place where the console spends money on its own. It is
 * bounded twice over: the operator sets a ceiling on what client money may
 * buy, and the money only counts once a deposit has actually been confirmed.
 *
 * The decisions live apart from the engine so they can be reasoned about and
 * tested without the Clore API.
 */

/** A machine on offer. */
export interface ProvisionCandidate {
  id: number;
  label: string;
  /** The daily price in USD. */
  priceUsdPerDay: number;
  /** Whether the machine has a GPU. */
  hasGpu: boolean;
  /** The listing's core count, when it gives one. */
  cores?: number;
  /** The listing's CPU model, when it gives one. */
  cpu?: string;
  /** Whether the machine is already rented by somebody. */
  rented: boolean;
}

export interface ProvisionInput {
  /**
   * The operator's ceiling on client-funded spend, in USD per day.
   *
   * Zero means automatic renting is off.
   */
  spendCapUsdPerDay: number;
  /** What client money has already bought, in USD per day. */
  clientFundedCostUsdPerDay: number;
  /** What the running client orders need, in USD per day. */
  targetCostUsdPerDay: number;
  /** The machines on offer. */
  candidates: ProvisionCandidate[];
}

export interface ProvisionDecision {
  /** Whether a machine should be rented right now. */
  shouldRent: boolean;
  /** Why, in words the operator can read. */
  reason: string;
  /** The machine to rent. */
  serverId?: number;
  /** What it costs per day. */
  priceUsdPerDay?: number;
}

/**
 * CPU families whose instruction set the Jetski AVX-512 trainer uses.
 *
 * The pool's hash rate comes almost entirely from the CPU, not the GPU: a
 * Threadripper PRO with an entry-level card does nine times the work of a
 * mid-range card on an older eight-core CPU. A listing that names one of
 * these is worth a few cents more a day.
 *
 * The console detects the real instruction set once the machine is booted,
 * so this is only a way of guessing from the listing - a guess that favours
 * the machines that have been worth renting so far.
 */
const AVX512_PATTERNS = [
  // Threadripper PRO 7000 and 9000 (Zen 4 and Zen 5).
  /threadripper pro [79]\d{3}/i,
  // Ryzen 7000 and 9000 series. The series is in the model number: 7xxx is
  // the 7000 series, 9xxx the 9000 series.
  /ryzen \d [79]\d{3}/i,
  // EPYC Genoa and Turin.
  /epyc (9\d{3}|7\d{4})/i,
  // Intel Xeon Scalable from Ice Lake onwards.
  /xeon (platinum 8|gold 6|silver 4|w-3)/i,
];

/** The least CPU a machine needs to be worth renting for mining. */
const MIN_CORES = 8;

/**
 * Decide whether to rent a machine for client money.
 *
 * The cap is a hard ceiling: a machine is only chosen when its price fits in
 * the headroom that is left, so the console can never spend past it however
 * many deposits arrive.
 */
export function selectProvisionTarget(input: ProvisionInput): ProvisionDecision {
  const cap = input.spendCapUsdPerDay;
  if (!(cap > 0)) {
    return { shouldRent: false, reason: 'Automatic renting is off: no spend cap is set.' };
  }

  if (!(input.targetCostUsdPerDay > input.clientFundedCostUsdPerDay + 0.005)) {
    return {
      shouldRent: false,
      reason: 'Client money already covers the compute it paid for.',
    };
  }

  const headroom = cap - input.clientFundedCostUsdPerDay;
  if (!(headroom > 0)) {
    return {
      shouldRent: false,
      reason: `The spend cap of $${cap.toFixed(2)} a day is fully used.`,
    };
  }

  const usable = input.candidates.filter(
    (candidate) =>
      !candidate.rented &&
      candidate.hasGpu &&
      (candidate.cores === undefined || candidate.cores >= MIN_CORES) &&
      candidate.priceUsdPerDay > 0 &&
      candidate.priceUsdPerDay <= headroom + 0.005,
  );

  if (usable.length === 0) {
    const anyMachine = input.candidates.some((candidate) => !candidate.rented && candidate.hasGpu);
    return {
      shouldRent: false,
      reason: anyMachine
        ? `No machine fits in the $${headroom.toFixed(2)} a day that is left under the cap.`
        : 'No machine with a GPU is available to rent.',
    };
  }

  /**
   * The machine that can mine the most is worth more than the cheapest one
   * that can mine a little, so the AVX-512 machines are preferred. Among
   * those, the cheapest wins.
   */
  const fast = usable.filter((candidate) => looksLikeAvx512(candidate));
  const pool = fast.length > 0 ? fast : usable;
  const chosen = pool.reduce((best, candidate) =>
    candidate.priceUsdPerDay < best.priceUsdPerDay ? candidate : best,
  );

  return {
    shouldRent: true,
    reason: `Client money needs $${input.targetCostUsdPerDay.toFixed(2)} a day of compute and has $${input.clientFundedCostUsdPerDay.toFixed(2)} of it. Renting ${chosen.label} for $${chosen.priceUsdPerDay.toFixed(2)} a day keeps the spend under the $${cap.toFixed(2)} cap.`,
    serverId: chosen.id,
    priceUsdPerDay: chosen.priceUsdPerDay,
  };
}

/** Whether the listing names a CPU the AVX-512 trainer can use. */
export function looksLikeAvx512(candidate: ProvisionCandidate): boolean {
  const cpu = candidate.cpu ?? '';
  if (!cpu) return false;
  return AVX512_PATTERNS.some((pattern) => pattern.test(cpu));
}

/**
 * The core count in a Clore listing.
 *
 * Clore writes it as "cores/threads"; anything else is not understood and
 * comes back as undefined, which leaves the machine eligible.
 */
export function coresFromListing(spec: string | undefined): number | undefined {
  if (!spec) return undefined;
  const match = spec.match(/(\d+)\s*\/\s*(\d+)/);
  if (!match) {
    const single = spec.match(/(\d+)\s*[- ]?cores?/i);
    return single ? Number(single[1]) : undefined;
  }
  const cores = Number(match[1]);
  return Number.isFinite(cores) && cores > 0 ? cores : undefined;
}
