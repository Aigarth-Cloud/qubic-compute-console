/**
 * Domain types for the Qubic Rental Console.
 *
 * Every shape here is built from *observed* upstream payloads (Clore REST API,
 * Jetski pool JSON), not from assumptions. See docs/INTEGRATIONS.md for the
 * evidence trail and the exact upstream field names each type maps onto.
 */

import type { ClientAppSettings, ClientOrder } from './app/types';
import type { EvolutionLabState } from './evolution/types';
import type { ExternalProviderId, ProviderBalance, ProviderMarketplaceResult } from './providers';

export type { ClientAppSettings, ClientOrder } from './app/types';
export type { EvolutionLabState } from './evolution/types';
export type { ExternalProviderId, ProviderBalance, ProviderMarketplaceResult } from './providers';

/* ------------------------------------------------------------------ */
/* Clore marketplace                                                    */
/* ------------------------------------------------------------------ */

/** Currency keys Clore uses inside `price.on_demand` / `price.spot`. */
export type CloreCurrencyKey = 'USD-Blockchain' | 'CLORE-Blockchain' | 'bitcoin';

export interface ClorePriceBook {
  on_demand: Partial<Record<CloreCurrencyKey, number>>;
  spot: Partial<Record<CloreCurrencyKey, number>>;
  original_usd?: Record<string, { on_demand: number; spot: number }>;
  /**
   * Clore's own USD view of the listing price.
   *
   * Every field here can be `null` in a live response: a listing priced in
   * CLORE has `on_demand_usd: null`, and `spot` is a literal `0` even when
   * `price.spot['USD-Blockchain']` holds the real spot price. The API does not
   * omit the field, it nulls it, so the type has to allow that.
   */
  usd?: {
    on_demand_btc?: number | null;
    on_demand_clore?: number | null;
    on_demand_usd?: number | null;
    spot?: number | null;
  };
}

export interface CloreServerSpecs {
  cpu?: string;
  cpus?: string;
  ram?: number;
  disk?: string;
  disk_speed?: number;
  gpu?: string;
  gpus?: unknown;
  gpuram?: number;
  mb?: string;
  net?: { cc?: string; down?: number; up?: number };
  pcie_rev?: number;
  pcie_width?: number;
  update_channel?: string;
  [k: string]: unknown;
}

export interface ClorePartialGpuRental {
  free_indices?: number[];
  total_slots?: number;
  [k: string]: unknown;
}

/** A rentable machine as returned by `GET /v1/marketplace`. */
export interface CloreServer {
  id: number;
  owner?: number;
  autoprice?: string;
  /** Max rental length in seconds. 300 == 5 minutes (spot-style listings). */
  mrl?: number;
  price: ClorePriceBook;
  rented: boolean;
  specs: CloreServerSpecs;
  partial_gpu_rental?: boolean | ClorePartialGpuRental;
  auto_renew_allowed?: boolean;
  reliability?: number;
  allowed_coins?: string[];
  rating?: { avg?: number; cnt?: number };
  gpu_array?: string[];
  cuda_version?: string;
  [k: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Clore orders                                                         */
/* ------------------------------------------------------------------ */

/** SSH coordinates for an active rental. */
export interface SshEndpoint {
  host: string;
  port: number;
  user: string;
  /** Present when Clore issued a password for the order. */
  password?: string;
  /** Present when we deployed our own public key with the order. */
  publicKey?: string;
}

export interface CloreOrder {
  id: number;
  creation_fee?: number;
  /** Price per day, expressed in `currency`. */
  price?: number;
  /** Seconds remaining in the current term. */
  mrl?: number;
  image?: string;
  currency?: string;
  /** Total spend so far, in `currency`. */
  spend?: number;
  gpu_count?: number;
  /** Creation timestamp (epoch seconds). */
  ct?: number;
  /** Payment status / provider flag. */
  p?: number | string;
  specs?: CloreServerSpecs;
  /** Server id the order points at. */
  si?: number;
  /**
   * Public proxy address(es) for the rental.
   *
   * The live API sends an array, e.g. `["n1.us.clorecloud.net"]`. Older
   * snapshots sent a bare string.
   */
  pub_cluster?: string | string[];
  /**
   * Port forwarding map.
   *
   * The live API sends an array of `"<container port>:<public port>"` strings,
   * e.g. `["22:1746"]`. Older snapshots sent an object or a plain string.
   */
  tcp_ports?: string[] | Record<string, string | number> | string;
  http_port?: string;
  spot?: boolean;
  expired?: boolean;
  /**
   * True while Clore has suspended the order.
   *
   * A paused order publishes no SSH port and its container is not running.
   */
  paused?: boolean;
  rental_hours?: number;
  rental_end?: number;
  term_start?: number;
  term_end?: number;
  term_mrl?: number;
  last_renewal_at?: number;
  auto_renew?: boolean;
  auto_renew_max_price?: number;
  renewals_count?: number;
  pending_renewal?: boolean;
  auto_renew_declined?: boolean;
  /** Some Clore responses nest connection info here. */
  server?: {
    ip?: string;
    login?: string;
    ssh_port?: number;
    root_password?: string;
    ssh_status?: string;
    cid?: string;
  };
  [k: string]: unknown;
}

/* ------------------------------------------------------------------ */
/* Jetski pool data                                                     */
/* ------------------------------------------------------------------ */

/** One miner row inside `pools_latest.json` -> <POOL>.miners[]. */
export interface JetskiMiner {
  alias: string;
  trainer?: string;
  wallet?: string;
  /** Cumulative solutions for this miner on the pool. */
  sol: number;
  /** Cumulative iterations (the real mining work metric). */
  its: number;
  estimated_gains?: number;
  sol_per_dollar?: string;
  epoch_progress?: string;
  last_seen?: string;
  avx2_hashrate?: number;
  cuda_hashrate?: number;
  avx512_hashrate?: number;
  trainer_version_avx2?: string;
  trainer_version_cuda?: string;
  trainer_version_avx512?: string;
}

export interface JetskiPoolSummary {
  total_miners?: number;
  total_sol?: number;
  total_its?: number;
  total_estimated_gains?: number;
  total_avx2_hashrate?: number;
  total_cuda_hashrate?: number;
  total_avx512_hashrate?: number;
  average_sol?: number;
  average_its?: number;
  epoch_progress?: string;
  sol_per_dollar?: string;
  highest_sol?: number;
  lowest_sol?: number;
  [k: string]: unknown;
}

export interface JetskiPool {
  metadata?: { timestamp?: string; query_time?: string; total_records?: number };
  summary?: JetskiPoolSummary;
  miners: JetskiMiner[];
}

/**
 * One verified wallet inside `pools_latest.json` -> VERIFIED<POP>.sub_users[].
 *
 * This is the only place the pool publishes what a wallet has actually earned
 * in the running epoch. The per-miner rows above leave `estimated_gains` at
 * zero until a wallet is verified, and their `sol` field is a share count,
 * not a QUBIC amount.
 */
export interface JetskiVerifiedUser {
  subUser: string;
  epoch?: number;
  /** Shares submitted to the pool. */
  shares?: number;
  /** Shares the pool counted towards a payout. */
  countedSolutions?: number;
  /** QUBIC the pool estimates those counted solutions are worth. */
  estimatedQus?: number;
  /** The same estimate in USD, at the pool's own QUBIC price. */
  estimatedGains?: number;
  timestamp?: string;
}

export interface JetskiVerifiedPool {
  epoch?: number;
  totalShares?: number;
  totalSolutions?: number;
  totalEstimatedQus?: number;
  totalEstimatedGains?: number;
  subUsers: JetskiVerifiedUser[];
}

export interface JetskiNetworkStats {
  data?: {
    qubic_price_usd?: number;
    epoch?: number;
    latestTick?: number;
    jetskiPoolsHashrate?: number;
    jetskiPoolsWorkers?: number;
    itsPoolSolo?: number;
    itsPoolPPLNS?: number;
    loadPoolGlobal?: number;
    usersActiveSolo?: number;
    usersActivePPLNS?: number;
    last_updated?: string;
    [k: string]: unknown;
  };
  [k: string]: unknown;
}

/**
 * What the pool says one pool of a wallet has earned in the running epoch.
 *
 * The pool values *counted solutions*, not raw shares, and a PPLNS share can
 * carry more than one solution's worth of weight. So the pool's own estimate
 * is the only reliable figure, and the console uses it rather than
 * multiplying a share count by a rate.
 */
export interface WalletPoolEstimate {
  /** QUBIC the pool says this pool of the wallet has earned. */
  estimatedQus: number;
  /** The same in USD, at the pool's own QUBIC price. */
  estimatedGains: number;
  /** Counted solutions behind the estimate. */
  countedSolutions: number;
  /** Raw shares. */
  shares: number;
  /** QUBIC per counted solution. */
  qubicPerSolution: number;
}

/**
 * The pool's estimate for a wallet, split by pool.
 *
 * The split matters: the pool reports the same raw share count under both
 * SOLO and PPLNS, so adding the two together counts every share twice. A
 * worker belongs to one pool, and is given its share of that pool's estimate.
 */
export interface WalletEstimate {
  SOLO?: WalletPoolEstimate;
  PPLNS?: WalletPoolEstimate;
  /** QUBIC across both pools, the way the pool's dashboard sums it. */
  estimatedQus: number;
  /** The same in USD. */
  estimatedGains: number;
}

/** One payout row from `payouts.json`. `amount` is QUBIC. */
export interface JetskiPayout {
  epoch: number;
  type: string;
  sols: number;
  amount: number;
  wallet: string;
}

/**
 * One payout the pool has made to our own wallet, for one epoch and pool.
 *
 * The pool publishes a payout row per wallet once an epoch has finished. The
 * row carries the SOL count it credited and the QUBIC it paid out - and it
 * publishes the amount as zero until it values the epoch, so a zero amount
 * means "not valued yet", not "nothing earned".
 */
export interface WalletPayoutEntry {
  epoch: number;
  /** 'SOLO' or 'PPLNS'. */
  type: string;
  /** The SOL count the pool credited for that epoch. */
  sols: number;
  /** The QUBIC the pool paid out. Zero while the epoch has not been valued. */
  amount: number;
  /** When the console read this row from the pool. */
  updatedAt?: number;
}

/**
 * What the pool has paid out to our wallet, summarised.
 *
 * The pool settles an epoch when it ends and publishes one payout row per
 * wallet for it. It publishes the SOL count first and values the epoch later,
 * so the QUBIC can sit at zero for a while - that means "not valued yet", not
 * "nothing earned".
 */
export interface WalletPayoutSummary {
  /** Total QUBIC the pool has paid out, across every epoch it has valued. */
  qubic: number;
  /** The same in USD, at the current QUBIC price. */
  usd: number;
  /** The SOL count the pool has credited, across every epoch it has published. */
  sols: number;
  /** How many epochs the pool has published a payout for. */
  epochs: number;
  /** Epochs the pool has published but has not valued yet. */
  pendingEpochs: number[];
  /** One row per epoch and pool, oldest first. */
  rows: WalletPayoutEntry[];
  /** When the console last read the payout table. */
  updatedAt?: number;
}

/** Per-rig history from `rigs/<wallet>.json`. */
export interface JetskiRigPoints {
  t: number;
  avx2?: number;
  cuda?: number;
  avx512?: number;
  sol?: number;
  its?: number;
  [k: string]: unknown;
}

export interface JetskiRigFile {
  interval_seconds?: number;
  max_points?: number;
  rigs?: Record<string, { points?: JetskiRigPoints[]; versions?: Record<string, unknown> }>;
}

/* ------------------------------------------------------------------ */
/* GPU cluster                                                          */
/* ------------------------------------------------------------------ */

/** The simulation engines a package can expose. */
export type PackageEngine = 'openmm' | 'lammps' | 'pytorch';

export interface PackageRequirements {
  /** Whether the machine needs a GPU at all. */
  requiresGpu: boolean;
  /** Free VRAM the package needs, in MiB. */
  minVramMiB: number;
  /** CPU cores the package needs. */
  minCores: number;
  /** RAM the package needs, in GiB. */
  minRamGiB: number;
  /** The lowest CUDA compute capability the package runs on. */
  minComputeCap?: number;
}

/**
 * One step of a deployment.
 *
 * The steps are data rather than code so that a package is a record: what it
 * needs, what it costs, and what to push onto a machine to run it.
 */
export interface PackageDeployStep {
  /** Local files pushed to the machine before the command runs. */
  files?: string[];
  /**
   * The command run on the machine.
   *
   * `{0}`, `{1}` and so on are replaced by the uploaded files' paths on the
   * machine, in the order they were listed.
   */
  command: string;
  /** A failure here does not abort the deployment. */
  optional?: boolean;
  /** How long the command may run, in seconds. */
  timeoutSeconds?: number;
}

export type PackageStatus = 'available' | 'planned' | 'retired';

export interface GpuPackage {
  id: string;
  name: string;
  summary: string;
  description?: string;
  status: PackageStatus;
  requirements: PackageRequirements;
  engines: PackageEngine[];
  /** What it costs to run, per hour, in USD. */
  priceUsdPerHour: number;
  /** How it is deployed onto a machine. */
  deploySteps?: PackageDeployStep[];
  createdAt: number;
  updatedAt: number;
}

export type DeploymentStatus = 'deploying' | 'running' | 'stopped' | 'failed';

export interface PackageDeployment {
  id: string;
  packageId: string;
  /** The rental it runs on. */
  orderId: number;
  status: DeploymentStatus;
  message?: string;
  deployedAt?: number;
  /** When the console last checked the machine. */
  checkedAt?: number;
}

/** Why a rental cannot run a package. */
export interface EligibilityFailure {
  orderId: number;
  reason: string;
}

export interface PackageView {
  package: GpuPackage;
  deployments: PackageDeployment[];
  /** The rentals that could run this package. */
  eligibleOrders: number[];
  /** The rentals that could not, and why. */
  ineligible: EligibilityFailure[];
}

/**
 * A worker as the compute coordinator reports it.
 *
 * These are the coordinator's own field names - `active_jobs` is a list of
 * job ids, `engines` is a list of descriptors, not names - so that what the
 * cluster tab shows is the cluster's view rather than a translation of it.
 */
export interface CoordinatorWorker {
  worker_id: string;
  hostname?: string;
  version?: string;
  status?: 'online' | 'busy' | 'offline' | 'draining';
  /** The engines this worker can run. */
  engines?: Array<{ name?: string; [key: string]: unknown }>;
  /** The jobs this worker is running now. */
  active_jobs?: string[];
  completed_jobs?: number;
  failed_jobs?: number;
  reserved_cpu_cores?: number;
  reserved_memory_mib?: number;
  max_concurrent_jobs?: number;
  execution_backend?: string;
  last_seen_at?: string;
  started_at?: string;
  registered_at?: string;
}

/* ------------------------------------------------------------------ */
/* Local domain                                                         */
/* ------------------------------------------------------------------ */

export type OrderStatus =
  | 'unknown'
  | 'pending'      // create_order accepted, not yet visible in my_orders
  | 'active'       // confirmed present & running in my_orders
  | 'expired'
  | 'cancelled';

export interface RentalSession {
  /** Clore order id. */
  id: number;
  /** Provider that owns this rental. Clore remains the default. */
  provider?: 'clore' | ExternalProviderId;
  /** Provider-native instance/pod id for non-Clore rentals. */
  providerResourceId?: string;
  serverId: number;
  status: OrderStatus;
  /** Human label, e.g. "A10 · 4x". */
  label: string;
  type: 'on-demand' | 'spot';
  currency: string;
  /** Price per day in `currency`. */
  pricePerDay: number;
  /** USD price per day (normalised for cost accounting). */
  pricePerDayUsd: number;
  creationFee?: number;
  creationFeeUsd?: number;
  spend?: number;
  spentUsd?: number;
  image?: string;
  specs?: CloreServerSpecs;
  createdAt: number;
  termStart?: number;
  termEnd?: number;
  rentalEnd?: number;
  expired?: boolean;
  /**
   * True while Clore has suspended this rental.
   *
   * A paused rental's container is not running and Clore publishes no SSH
   * port. There is nothing to deploy a miner to until Clore resumes it.
   */
  paused?: boolean;
  autoRenew?: boolean;
  autoRenewMaxPrice?: number;
  ssh?: SshEndpoint;
  /** Set once we have verified the order exists in Clore's my_orders. */
  confirmedByClore?: boolean;
  /**
   * The client order whose money paid for this machine.
   *
   * A machine rented this way counts against the operator's spend cap for
   * client money, so it has to be possible to tell which machines were
   * bought with a deposit.
   */
  fundedByClientOrder?: string;
  /** The daily price of this machine, when client money paid for it. */
  clientFundedUsdPerDay?: number;
  cancelledAt?: number;
  cancelReason?: string;
  notes?: string;
  /**
   * Auto-deploy progress.
   *
   * A rental without a miner is deployed automatically when the operator has
   * switched auto-deploy on. The attempt count is kept so a failure does not
   * retry forever on every monitoring cycle.
   */
  autoDeploy?: {
    /** How many times the console has tried to deploy a miner here. */
    attempts: number;
    /** When the last attempt started. */
    lastAttemptAt?: number;
    /** Why the last attempt failed, if it did. */
    lastError?: string;
  };
}

export type WorkerStatus =
  | 'idle'          // no miner deployed yet
  | 'deploying'
  | 'running'       // container up AND activity confirmed
  | 'starting'      // container up, no activity yet
  | 'stopped'
  | 'failed'
  | 'unknown';

export interface Worker {
  id: string;
  orderId: number;
  /** Jetski pool alias (pool.alias) used to identify this worker upstream. */
  alias: string;
  /** Which mining product owns this worker. Existing records default to QUBIC. */
  network?: 'qubic' | 'pearl';
  containerName: string;
  image: string;
  /**
   * How the miner runs on the rented machine.
   *
   * A Clore rental is itself a container, so there is normally no Docker
   * daemon inside it and the miner has to run as a standalone process.
   * `docker` is kept for hosts that do provide a daemon.
   */
  runtime?: 'docker' | 'binary';
  status: WorkerStatus;
  mode: 'pplns' | 'solo' | 'qli';
  useGpu: boolean;
  useCpu: boolean;
  threads?: number;
  /** GPU indices assigned to this miner; absent means all cards. */
  gpuCards?: string;
  /** Logical CPU ids pinned with taskset; absent means no affinity pin. */
  cpuAffinity?: string;
  deployedAt?: number;
  stoppedAt?: number;
  lastCheckedAt?: number;
  lastActivityAt?: number;
  /** Container is up (docker reports running) - not the same as "working". */
  containerUp?: boolean;
  /** Real worker activity observed (log activity or pool heartbeat). */
  activityConfirmed?: boolean;
  hashRate?: number;
  /**
   * The highest hash rate this worker has ever reported.
   *
   * A shared host that gets oversubscribed keeps the miner running but
   * delivers a fraction of its original rate - it looks healthy and earns
   * proportionally less. Comparing against the peak makes that visible.
   */
  hashRatePeak?: number;
  hashRateKind?: 'avx2' | 'cuda' | 'avx512' | 'unknown';
  solutions?: number;
  poolSol?: number;
  poolIts?: number;
  /**
   * QUBIC mined, converted with the reward ratio of the current epoch.
   *
   * The pool reports SOL; QUBIC is what the coin is actually denominated in,
   * so this is the number the operator actually earns.
   */
  qubicEarned?: number;
  /** QUBIC one SOL is worth for this worker's epoch. */
  qubicPerSol?: number;
  /** Whether that ratio came from the pool's live valuation or the payout table. */
  rewardSource?: RewardSource;
  /** SOL per hour over the recent trailing window, from the pool's per-minute history. */
  solPerHour?: number;
  /**
   * SOL per hour averaged over everything the pool has published for this rig.
   *
   * The pool's share counter restarts at every epoch rollover, so this is
   * measured from the rebuilt cumulative total rather than from the raw
   * counter, which would only cover the current epoch.
   */
  solPerHourAvg?: number;
  /**
   * Total shares the pool has counted for this rig, rebuilt across every
   * epoch rollover it has lived through.
   *
   * `poolSol` is the pool's raw counter, which only covers the current epoch.
   */
  solEarnedTotal?: number;
  lastPoolSeen?: string;
  poolTrainer?: string;
  error?: string;
  logLines?: MinerLogLine[];
  /** Consecutive polls where measured profit was below the configured floor. */
  unprofitableStreak?: number;
  /** Environment detected on the remote machine at deploy time. */
  environment?: {
    dockerPresent: boolean;
    dockerVersion?: string;
    gpuPresent: boolean;
    gpus: Array<{
      name: string;
      memoryMb?: number;
      computeCap?: number;
      cudaCapable: boolean;
    }>;
    cpuCount: number;
    /** The remote CPU supports AVX-512 (the strongest Jetski CPU trainer). */
    avx512: boolean;
    /**
     * The remote CPU supports AVX-512 **and** VNNI.
     *
     * AVX-512 without VNNI is a trap: the Jetski AVX-512 trainer dies with an
     * illegal instruction on it and the client never falls back to AVX2.
     */
    avx512vnni: boolean;
    /** The remote CPU supports AVX2. */
    avx2: boolean;
    memoryGb?: number;
    gpuRuntimeAvailable: boolean;
    /** The CUDA driver library is reachable from the machine. */
    cudaLibraryPresent?: boolean;
  };
  /**
   * What the machine reported about itself on the last monitoring cycle.
   *
   * The console asks the rental itself, over the SSH session it already has
   * open. This is the only way to know how much of the capacity that was paid
   * for is actually there and how much of it is busy - the listing says what
   * the machine has, this says what it is doing.
   */
  telemetry?: ResourceTelemetry;
  /**
   * A short rolling history of this rig's readings.
   *
   * One reading is a snapshot; a rig that is quietly losing its GPU or whose
   * trainer has stopped looks the same as one that is working for a single
   * sample. The engine keeps the last few samples so the page can draw a
   * trend. It is bounded, so it cannot grow without limit, and it belongs to
   * the rig rather than to the fleet.
   */
  telemetryHistory?: TelemetrySample[];
  /** Integrated energy of reported GPUs, only across consecutive fresh readings. */
  gpuEnergyKwh?: number;
  /** Hours covered by the GPU energy integral; gaps are excluded. */
  gpuEnergyObservedHours?: number;
}

/** One GPU, as the machine reports it. */
export interface GpuTelemetry {
  index: number;
  name: string;
  /** Percent of the card's compute in use. */
  utilisationPct?: number;
  memoryUsedMb?: number;
  memoryTotalMb?: number;
  temperatureC?: number;
  powerW?: number;
}

/**
 * A sample of a rented machine's resources.
 *
 * The numbers come from the container's own cgroup where there is one, not
 * from `/proc`: inside a Clore container `/proc/meminfo` and `/proc/stat`
 * describe the **host**, so reading them there would report the whole
 * server's memory and CPU instead of the rental's.
 */
/**
 * One point in a rig's rolling telemetry history.
 *
 * Everything is a percentage, so the readings from different machines can be
 * compared on one axis: a card at 60% and a memory at 60% mean the same thing.
 */
export interface TelemetrySample {
  /** When the sample was taken. */
  t: number;
  /** GPU compute in use, as a percentage of the cards. */
  gpuPct?: number;
  /** The machine's CPU utilisation, including any other tenant. */
  cpuPct?: number;
  /** VRAM in use, as a percentage of the cards' memory. */
  vramPct?: number;
  /** The container's RAM as a percentage of the host's memory. */
  ramPct?: number;
  /** Hottest reported GPU, in Celsius. */
  gpuTempC?: number;
  /** Sum of all reported GPU power draws; absent if any card omits power. */
  gpuPowerW?: number;
}

export interface ResourceTelemetry {
  /** When the sample was taken. */
  at: number;
  cpu?: {
    /**
     * The machine's CPU utilisation.
     *
     * This is the host's number, so it includes any other tenant of the
     * machine - which is the honest answer to "how much CPU is free here".
     */
    machineUsagePct?: number;
    /** This container's usage as a share of its own allowance. */
    containerUsagePct?: number;
    /** Logical CPUs the machine has. */
    cores: number;
    /** Cores this container may use, when the host caps it. */
    limitCores?: number;
    model?: string;
    /** The machine's 1/5/15 minute load average. */
    load?: [number, number, number];
    /** Share of the cgroup's periods that were throttled. */
    throttledPct?: number;
  };
  memory?: {
    /** What this container is using. */
    usedMb: number;
    /** The machine's RAM. */
    totalMb: number;
    /** The machine's free RAM. */
    availableMb: number;
    /** This container's cap, when the host sets one. */
    limitMb?: number;
  };
  disk?: { usedMb: number; totalMb: number };
  gpus: GpuTelemetry[];
}

export interface MinerLogLine {
  t: number;
  text: string;
  level: 'info' | 'warn' | 'error' | 'success';
  hashRate?: number;
  solutions?: number;
}

export interface AnalyticsSnapshot {
  t: number;
  /**
   * Which record this is.
   *
   * `fleet` is the wallet-level record the chart is built from: what the
   * console has spent across every rental, and what the pool says the whole
   * wallet has earned. `rental` is the older per-rental record, which valued
   * a raw share at the pool's per-solution rate and so came out about 3.7
   * times too low; it is kept only so old history can be recognised and
   * dropped rather than mistaken for the real thing.
   */
  scope?: 'fleet' | 'rental';
  orderId?: number;
  workerId?: string;
  /** USD spent to date (cumulative). */
  costUsd: number;
  /** USD earned to date (cumulative estimate). */
  revenueUsd: number;
  /** SOL earned to date (cumulative). */
  sol: number;
  /** How many rentals the console knows about. */
  orders?: number;
  /** Instantaneous hashrate. */
  hashRate?: number;
  priceUsdPerDay?: number;
  qubicPriceUsd?: number;
}

export interface EngineEvent {
  id: string;
  t: number;
  severity: 'info' | 'warn' | 'error' | 'success';
  scope: 'engine' | 'clore' | 'jetski' | 'ssh' | 'miner' | 'profitability';
  message: string;
  orderId?: number;
  workerId?: string;
}

export interface ClusterSettings {
  /**
   * The compute coordinator's base URL.
   *
   * The coordinator is what assigns jobs to the workers, so this is where the
   * console asks what the cluster is actually doing.
   */
  coordinatorUrl?: string;
  /** The key a client submits jobs with. Stored encrypted. */
  clientKey?: string;
  /** The key a worker registers with the coordinator. Stored encrypted. */
  workerKey?: string;
  /**
   * The rental that hosts the coordinator.
   *
   * Clore exposes only the forwarded SSH port, so the coordinator is not
   * reachable from the console's machine. When this is set, the console asks
   * that node to fetch the coordinator's state and relays it back.
   */
  coordinatorOrderId?: number;
}

export interface AppSettings {
  /** Clore REST API token. Stored encrypted at rest; never returned to the browser. */
  cloreApiKey?: string;
  /** USD-Blockchain balance when account spend tracking was started. */
  cloreStartingBalanceUsd?: number;
  /** Last successfully read USD-Blockchain balance, used when Clore throttles a read. */
  cloreLastBalanceUsd?: number;
  /** Epoch whose opening Clore balance is being used for live spend accounting. */
  cloreEpochBalanceEpoch?: number;
  /** USD-Blockchain balance at the start of that epoch. */
  cloreEpochStartingBalanceUsd?: number;
  /** Encrypted API keys for non-Clore GPU marketplaces. */
  providerApiKeys?: Partial<Record<ExternalProviderId, string>>;
  /** Qubic payout wallet address (public). */
  qubicWallet?: string;
  /** Pearl payout/mining address (public). Kept separate from the QUBIC wallet. */
  pearlWallet?: string;
  /** Currency used for orders. */
  currency: CloreCurrencyKey;
  /** Docker image requested for the rental. */
  image: string;
  /** Worker alias prefix; the alias must be unique on the pool. */
  workerAliasPrefix: string;
  /** Poll cadence for the monitoring engine (ms). */
  pollIntervalMs: number;
  /** Operator supplied electricity assumptions by rental country code (USD/kWh). */
  electricityRatesUsdPerKwh?: Record<string, number>;
  /** Auto-deploy the miner once a rental is confirmed. Off by default. */
  autoDeployMiner: boolean;
  /** Mining backends to enable on future miner deployments. */
  miningMode?: 'cpu' | 'cpu-gpu';
  /** Automatically cancel a rental whose measured profitability is negative. Off by default. */
  autoTerminateUnprofitable: boolean;
  /** Minimum USD/day profit required for auto-termination to act. */
  minProfitUsdPerDay: number;
  /** Stop the miner when the order expires. */
  stopMinerOnExpiry: boolean;
  /** Reject SSH connections whose host key changed. */
  pinHostKeys: boolean;
  /**
   * The client-facing app.
   *
   * Kept inside the settings rather than in a separate document so that the
   * console and the client app can never disagree about what is on offer.
   */
  clientApp: ClientAppSettings;
  /** Daily USD-Blockchain spend intervals exported from Clore Revenues & Spendings. */
  cloreSpendHistory?: CloreSpendEntry[];
  /** The compute cluster this console can deploy packages to. */
  cluster?: ClusterSettings;
  /** Created for a first run so the UI can tell "not configured" from "failed". */
  createdAt: number;
  updatedAt: number;
}

export interface CloreSpendEntry {
  /** Start of the provider's daily bucket, in milliseconds since epoch. */
  startAt: number;
  /** End of the provider's daily bucket, normally exactly 24 hours later. */
  endAt: number;
  /** Rental payments plus creation fees, excluding payment processing fees. */
  amountUsd: number;
}

export interface AppState {
  version: number;
  settings: AppSettings;
  sessions: RentalSession[];
  workers: Worker[];
  snapshots: AnalyticsSnapshot[];
  events: EngineEvent[];
  /** "<epoch>:<POOLTYPE>" -> QUBIC earned per SOL, learned from the payout table. */
  solRewardTable: Record<string, RewardTableEntry>;
  /**
   * "<epoch>:<POOLTYPE>" -> the last live QUBIC-per-share rate the pool published.
   *
   * The pool only fills its VERIFIED tables while its own upstream feed is
   * healthy, and when it stops it zeroes them. Keeping the last rate the pool
   * published means a pool-side outage cannot knock the console back to a
   * carried-over epoch ratio, which can be wrong by a factor of six.
   */
  liveRewardRates: Record<string, LiveRewardEntry>;
  /**
   * "<epoch>" -> what the pool said our whole wallet had earned in that epoch.
   *
   * The pool's `estimated_gains` for a wallet is per epoch: it covers the
   * epoch so far, and the pool rebuilds its tables when the epoch rolls over.
   * So the console keeps the last figure it saw for each epoch, and the
   * earnings already banked in a finished epoch are added to the running
   * epoch's rather than vanishing with it.
   *
   * It is also the only figure that counts a machine that has since been
   * cancelled: the money it earned is in the pool's number.
   */
  poolWalletGains: Record<string, PoolWalletGainsEntry>;
  /**
   * The payouts the pool has made to our wallet, one row per epoch and pool.
   *
   * This is the settled money: what the pool has actually paid out for epochs
   * that have finished, as opposed to the live estimate of what the running
   * epoch has earned.
   */
  walletPayouts: WalletPayoutEntry[];
  /**
   * The client-facing app's book of orders.
   *
   * Kept in the same document as the console's state so that a client order
   * and the rentals that fund it can never disagree.
   */
  clientOrders: ClientOrder[];
  /**
   * The GPU compute packages we offer.
   *
   * The catalogue is records rather than code so that a price can change or a
   * package can be retired without a release.
   */
  packages: GpuPackage[];
  /** The packages that are running, and where. */
  deployments: PackageDeployment[];
  /** Persisted, observe-first research laboratory state. */
  evolutionLab?: EvolutionLabState;
}

/** One live QUBIC-per-share rate the pool published for an epoch. */
export interface LiveRewardEntry {
  epoch: number;
  type: string;
  qubicPerSol: number;
  /** When the console read this rate from the pool. */
  updatedAt: number;
}

/**
 * What the pool said one epoch's earnings were for our whole wallet.
 *
 * The figure covers every machine that mined for solutions in that epoch,
 * including the ones that have since been cancelled, and it is valued at the
 * epoch's own rate.
 */
export interface PoolWalletGainsEntry {
  epoch: number;
  /** What the pool said the whole wallet had earned in this epoch, in USD. */
  gainsUsd: number;
  /** The QUBIC behind that figure. */
  qubic?: number;
  /** When the console last read the figure for this epoch. */
  updatedAt: number;
}

/** One row of the QUBIC-per-SOL reward table. */
export interface RewardTableEntry {
  epoch: number;
  type: string;
  /** QUBIC earned per SOL. */
  qubicPerSol: number;
  samples: number;
  updatedAt: number;
}

/**
 * Where a QUBIC-per-solution ratio came from.
 *
 * - `pool` - the pool's own live valuation of the running epoch.
 * - `history` - the payout table, which only knows settled epochs.
 */
export type RewardSource = 'pool' | 'history';

/* ------------------------------------------------------------------ */
/* API payload shapes (shared by the server and the browser)             */
/* ------------------------------------------------------------------ */

export interface ProfitabilityView {
  costUsdToDate: number;
  revenueUsdToDate: number;
  profitUsdToDate: number;
  marginPct: number | null;
  costUsdPerDay: number;
  revenueUsdPerDay: number;
  profitUsdPerDay: number;
  breakEvenSolPerDay: number | null;
  /** SOL per hour over the recent trailing window. */
  solPerHour: number;
  /** SOL per hour averaged over the whole life of the rental. */
  solPerHourAvg: number;
  /** Hours the rental has been running. */
  hoursElapsed: number;
  qubicEarned: number;
  qubicPerSol: number;
  rewardIsExact: boolean;
  rewardEpoch?: number;
  /** Whether the ratio came from the pool's live valuation or the payout table. */
  rewardSource?: RewardSource;
  qubicPriceUsd: number;
  confidence: 'measured' | 'price-only' | 'insufficient';
}

export interface SessionView {
  session: RentalSession;
  worker?: Worker;
  profitability: ProfitabilityView;
}

export interface CloreWallet {
  name: string;
  deposit: string;
  balance: number;
  withdrawalFee?: number;
}

export interface DashboardPayload {
  configured: boolean;
  engine: { running: boolean; lastTickAt?: number; lastError?: string; ticks: number };
  pool: {
    epoch?: number;
    qubicPriceUsd?: number;
    hashrate?: number;
    workers?: number;
    usersActivePplns?: number;
    usersActiveSolo?: number;
    /** QUBIC one SOL is worth in the current epoch. */
    qubicPerSol?: number;
    /**
     * Whether that ratio belongs to the current epoch.
     *
     * The pool publishes a live valuation for the epoch it is running, so the
     * ratio normally is the current epoch's own. Only when the pool has not
     * published one does the console fall back to the most recent completed
     * epoch, and it says so rather than presenting a carried-over number as
     * exact.
     */
    rewardIsExact: boolean;
    /** The epoch the ratio actually came from. */
    rewardEpoch?: number;
    /** Whether the ratio came from the pool's live valuation or the payout table. */
    rewardSource?: RewardSource;
    /** When the live rate was read from the pool. */
    rewardUpdatedAt?: number;
    /**
     * How far through the epoch the pool is, from 0 to 1.
     *
     * The pool's `estimated_gains` for a wallet covers the epoch so far, so
     * this is what turns that figure into a rate.
     */
    epochProgress?: number;
    /**
     * What the pool says our whole wallet has earned in this epoch.
     *
     * This is the pool's own figure and it is the authority: it values
     * counted solutions, and a PPLNS share can carry more than one
     * solution's worth of weight, which a raw share count does not.
     */
    walletEstimatedGainsUsd?: number;
    /** The QUBIC behind that figure. */
    walletEstimatedQus?: number;
    /**
     * What the pool has actually paid out to this wallet.
     *
     * This is the settled money, for epochs that have finished. It is not the
     * same thing as the live estimate above: the pool pays an epoch out when
     * it ends, and it publishes the SOL count for an epoch before it values
     * it.
     */
    payouts?: WalletPayoutSummary;
  };
  totals: {
    activeRentals: number;
    runningWorkers: number;
    /**
     * What this fleet has spent, across every rental the console knows about.
     *
     * A cancelled machine's spend still counts: the money was spent. Only the
     * daily burn below is a forward-looking figure, and that is the running
     * fleet's alone.
     */
    costUsdToDate: number;
    /**
     * What the whole wallet has earned, on the pool's own accounting.
     *
     * It covers every machine that mined for solutions in the epoch,
     * including the ones that have since been cancelled, plus the earnings
     * banked in the epochs that have finished. Cancelling a machine does not
     * change this number - the money it earned is already in it.
     */
    revenueUsdToDate: number;
    /** The revenue above minus the cost above. */
    profitUsdToDate: number;
    costUsdPerDay: number;
    revenueUsdPerDay: number;
    profitUsdPerDay: number;
    pendingRentals: number;
    /**
     * What the running rigs have earned, by the console's own reckoning.
     *
     * Only part of the wallet's earnings: the running rigs hold part of the
     * wallet's epoch shares, and the rest is banked with rigs that are gone.
     */
    liveRevenueUsdToDate: number;
    /**
     * Earnings banked in epochs that have finished.
     *
     * The pool rebuilds its tables at every epoch rollover, so the console
     * keeps each epoch's last figure and adds the finished ones up.
     */
    bankedGainsUsd: number;
    /**
     * The whole wallet's QUBIC, across every epoch the console has seen.
     */
    poolQubicEarned: number;
    /** SOL mined across the active rentals. */
    solEarned: number;
    /**
     * Shares mined across the active rentals, counting every epoch.
     *
     * `solEarned` is the pool's share counter, which restarts at each epoch
     * rollover; this is the production total rebuilt across those resets.
     */
    solEarnedTotal: number;
    /** QUBIC mined across the active rentals. */
    qubicEarned: number;
    /** SOL per hour the miners are producing right now (trailing window). */
    solPerHour: number;
    /** SOL per hour averaged over the whole life of the active rentals. */
    solPerHourAvg: number;
    /** SOL per day needed to break even on the active rentals. */
    breakEvenSolPerDay: number | null;
    /**
     * What the pool says our whole wallet has earned in this epoch.
     *
     * This is the running epoch's half of `revenueUsdToDate`. It covers
     * everything the wallet mined this epoch, including rigs that have since
     * been cancelled.
     */
    poolEstimatedGainsUsd: number;
    /**
     * The daily rate implied by the pool's own figures, for the running
     * fleet. The epoch's reward is a fixed pool of SOL, so this is an
     * average across the epoch rather than the instantaneous rate.
     */
    revenueUsdPerDayPoolBasis: number;
    /** Actual Clore account spend, calculated from the starting USD balance. */
    accountSpentUsd?: number;
    /** Starting USD-Blockchain balance used for account spend tracking. */
    accountStartingBalanceUsd?: number;
    /** Latest USD-Blockchain balance used for account spend tracking. */
    accountBalanceUsd?: number;
    /** Current-epoch figures used by the dashboard; they reset at rollover. */
    currentEpochCostUsd: number;
    currentEpochRevenueUsd: number;
    currentEpochProfitUsd: number;
    currentEpochQubicEarned: number;
    currentEpochSol: number;
  };
  sessions: SessionView[];
  events: EngineEvent[];
  wallets: CloreWallet[];
  providerBalances?: ProviderBalance[];
}

export interface MarketplaceEntry {
  id: number;
  label: string;
  gpu?: string;
  gpuArray?: string[];
  cpu?: string;
  cpuTrainer?: 'avx512' | 'avx2' | 'dead' | 'unknown';
  cpus?: string;
  ramGb?: number;
  disk?: string;
  cudaVersion?: string;
  country?: string;
  downloadMbps?: number;
  uploadMbps?: number;
  ratingAvg?: number;
  ratingCount?: number;
  reliability?: number;
  autoRenewAllowed: boolean;
  partialGpuRental: boolean;
  rented: boolean;
  maxRentalSeconds?: number;
  onDemandUsdPerDay: number;
  spotUsdPerDay: number;
  onDemandClore?: number;
  onDemandBtc?: number;
}

export interface MarketplacePayload {
  entries: MarketplaceEntry[];
  total: number;
  matched: number;
  currencyRates: { unitsPerUsd: Record<string, number>; usdPerUnit: Record<string, number> };
  fetchedAt: number;
  providers?: ProviderMarketplaceResult[];
}

export interface SetupStatus {
  configured: boolean;
  hasApiKey: boolean;
  hasWallet: boolean;
  wallet?: string;
  apiKeyFingerprint?: string;
  currency: string;
  pollIntervalMs: number;
  workerAliasPrefix: string;
  image: string;
  autoDeployMiner: boolean;
  autoTerminateUnprofitable: boolean;
  minProfitUsdPerDay: number;
  stopMinerOnExpiry: boolean;
  pinHostKeys: boolean;
}

export interface AnalyticsPayload {
  range: string;
  snapshots: AnalyticsSnapshot[];
  totals: {
    costUsd: number;
    revenueUsd: number;
    profitUsd: number;
    sol: number;
    costChangeUsd?: number;
    revenueChangeUsd?: number;
  };
  qubicPriceUsd?: number;
  note?: string;
  epochs?: EpochPerformance[];
}

export interface EpochPerformance {
  epoch: number;
  startAt: number;
  endAt: number;
  current: boolean;
  progress?: number;
  costUsd: number;
  revenueUsd: number;
  profitUsd: number;
  qubic?: number;
  sol?: number;
  settled: boolean;
}
