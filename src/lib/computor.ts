import type { DashboardSummary } from './services/dashboard';
import type { MarketplaceEntry } from './services/marketplace';

export const COMPUTOR_SLOTS = 676;
export const EPOCH_HOURS = 7 * 24;

export interface FeasibilityAssumptions {
  validatorCostUsdPerHour: number;
  qualificationProbability: number;
  qualificationProbabilityLow: number;
  qualificationProbabilityHigh: number;
  computorRewardQubicPerEpoch: number;
  rewardCapture: number;
  priceUsdPerQubic: number;
}

export interface FeasibilitySnapshot {
  epoch?: number;
  qubicPriceUsd?: number;
  poolRevenueUsdPerDay: number;
  poolCostUsdPerDay: number;
  computorNetUsdPerEpoch: number;
  qualificationProbability: number | null;
  qualificationCutoffScore: number | null;
  observedStanding: number | null;
  compatibleRentals: number;
  cheapestCandidateUsdPerDay: number | null;
}

export interface FeasibilityResult {
  generatedAt: number;
  sourceStatus: {
    pool: 'verified' | 'unavailable';
    clore: 'live' | 'unavailable';
    ranking: 'unavailable';
  };
  qualification: {
    slots: number;
    cutoffScore: number | null;
    scoreDistribution: null;
    estimatedStanding: number | null;
    gap: number | null;
    probability: number | null;
    confidence: [number, number] | null;
    note: string;
  };
  economics: {
    poolGrossUsdPerEpoch: number;
    poolNetUsdPerEpoch: number;
    poolCostUsdPerEpoch: number;
    computorGrossQubicPerEpoch: number;
    computorGrossUsdPerEpoch: number;
    validatorCostUsdPerEpoch: number;
    computeCostUsdPerEpoch: number;
    netUsdPerEpoch: number;
    minimumViablePriceUsd: number | null;
    maximumAffordableRentalUsdPerHour: number | null;
  };
  hardware: {
    requirements: string[];
    marketplaceListings: number;
    compatibleRentals: number;
    cheapestCandidateUsdPerDay: number | null;
    availability: 'none-verified' | 'live-listings';
    blockers: string[];
  };
  competition: {
    recentThresholds: null;
    scoreTrend: null;
    networkDifficulty: null;
    estimatedComputeNeeded: null;
    note: string;
  };
  scenarios: Array<{ name: string; netUsdPerEpoch: number | null; status: 'preferred' | 'watch' | 'blocked' | 'estimate'; reason: string }>;
  forecast: {
    breakEvenEpochs: number | null;
    riskAdjustedRoi: number | null;
    paybackDays: number | null;
    downsideExposureUsdPerEpoch: number;
    sensitivity: Array<{ label: string; value: number | null }>;
  };
  snapshot: FeasibilitySnapshot;
}

function finite(value: number | undefined): number {
  return Number.isFinite(value) ? value! : 0;
}

export function buildFeasibility(
  dashboard: DashboardSummary,
  listings: MarketplaceEntry[],
  assumptions: FeasibilityAssumptions,
): FeasibilityResult {
  const price = finite(dashboard.pool.qubicPriceUsd) || assumptions.priceUsdPerQubic;
  const poolCostPerEpoch = finite(dashboard.totals.costUsdPerDay) * 7;
  const poolGrossPerEpoch = finite(dashboard.totals.revenueUsdPerDay) * 7;
  const poolNetPerEpoch = poolGrossPerEpoch - poolCostPerEpoch;
  const computorGrossUsd = assumptions.computorRewardQubicPerEpoch * price * assumptions.rewardCapture;
  const validatorCost = assumptions.validatorCostUsdPerHour * EPOCH_HOURS;
  const cheapest = listings.length ? Math.min(...listings.map((entry) => entry.onDemandUsdPerDay).filter((value) => value > 0)) : null;
  const computeCost = cheapest === null ? 0 : cheapest * 7;
  const computorNet = computorGrossUsd - validatorCost - computeCost;
  const minPrice = assumptions.computorRewardQubicPerEpoch * assumptions.rewardCapture > 0
    ? (validatorCost + computeCost) / (assumptions.computorRewardQubicPerEpoch * assumptions.rewardCapture)
    : null;
  const maxRentalHourly = assumptions.computorRewardQubicPerEpoch * assumptions.rewardCapture * price / EPOCH_HOURS - assumptions.validatorCostUsdPerHour;
  const probability = assumptions.qualificationProbability > 0 ? assumptions.qualificationProbability : null;
  const confidence = probability === null ? null : [assumptions.qualificationProbabilityLow, assumptions.qualificationProbabilityHigh] as [number, number];
  const reason = probability === null
    ? 'The official ranking feed is not connected, and Clore listings are containers rather than verified bare-metal computor hosts.'
    : `The modeled computor result is ${computorNet >= 0 ? 'above' : 'below'} the current pool result at the selected assumptions.`;
  const scenarios = [
    { name: 'Stay in Jetski', netUsdPerEpoch: poolNetPerEpoch, status: poolNetPerEpoch >= 0 ? 'preferred' : 'watch', reason: 'Uses the verified live pool valuation and current rental burn.' },
    { name: 'Expand pool mining', netUsdPerEpoch: poolNetPerEpoch, status: 'estimate', reason: 'Requires a measured positive margin on additional hosts; no automatic rentals are made.' },
    { name: 'Prepare computor', netUsdPerEpoch: null, status: 'preferred', reason },
    { name: 'Operate a computor', netUsdPerEpoch: probability === null ? null : computorNet, status: probability === null ? 'blocked' : 'estimate', reason: probability === null ? 'Blocked until score and bare-metal feasibility evidence is available.' : 'Scenario only; no deployment or funds movement is performed.' },
  ] as FeasibilityResult['scenarios'];
  return {
    generatedAt: Date.now(),
    sourceStatus: { pool: 'verified', clore: 'live', ranking: 'unavailable' },
    qualification: { slots: COMPUTOR_SLOTS, cutoffScore: null, scoreDistribution: null, estimatedStanding: null, gap: null, probability, confidence, note: 'No verified public score distribution or candidate ranking endpoint is configured. Probability is therefore not inferred from pool shares.' },
    economics: { poolGrossUsdPerEpoch: poolGrossPerEpoch, poolNetUsdPerEpoch: poolNetPerEpoch, poolCostUsdPerEpoch: poolCostPerEpoch, computorGrossQubicPerEpoch: assumptions.computorRewardQubicPerEpoch * assumptions.rewardCapture, computorGrossUsdPerEpoch: computorGrossUsd, validatorCostUsdPerEpoch: validatorCost, computeCostUsdPerEpoch: computeCost, netUsdPerEpoch: computorNet, minimumViablePriceUsd: minPrice, maximumAffordableRentalUsdPerHour: maxRentalHourly },
    hardware: { requirements: ['Bare-metal host', 'UEFI control', 'Continuous system updates', 'Compile and run the Qubic node each epoch'], marketplaceListings: listings.length, compatibleRentals: 0, cheapestCandidateUsdPerDay: cheapest, availability: listings.length ? 'live-listings' : 'none-verified', blockers: ['Clore rentals are containers, not verified bare-metal computor hosts.', 'No UEFI or persistent node-disk capability is exposed by the Clore listing integration.', 'A public computor-compatible rental cannot be claimed from listing metadata alone.'] },
    competition: { recentThresholds: null, scoreTrend: null, networkDifficulty: null, estimatedComputeNeeded: null, note: 'Competition metrics require an official score/ranking feed; this page will not substitute pool share counts for computor scores.' },
    scenarios,
    forecast: { breakEvenEpochs: computorNet > 0 && computeCost + validatorCost > 0 ? (computeCost + validatorCost) / computorNet : null, riskAdjustedRoi: computorNet !== 0 ? (computorNet / Math.max(1, computeCost + validatorCost)) * (probability ?? 0) : null, paybackDays: computorNet > 0 ? ((computeCost + validatorCost) / computorNet) * 7 : null, downsideExposureUsdPerEpoch: computeCost + validatorCost, sensitivity: [{ label: 'At current QUBIC price', value: computorNet }, { label: 'At 50% price', value: computorGrossUsd * 0.5 - validatorCost - computeCost }, { label: 'At 2× rental rate', value: computorGrossUsd - validatorCost - computeCost * 2 }, { label: 'At 25% qualification probability', value: computorNet * 0.25 }] },
    snapshot: { epoch: dashboard.pool.epoch, qubicPriceUsd: price, poolRevenueUsdPerDay: finite(dashboard.totals.revenueUsdPerDay), poolCostUsdPerDay: finite(dashboard.totals.costUsdPerDay), computorNetUsdPerEpoch: computorNet, qualificationProbability: probability, qualificationCutoffScore: null, observedStanding: null, compatibleRentals: 0, cheapestCandidateUsdPerDay: cheapest },
  };
}
