import { CloreClient, CloreError, epochMs, extractSshEndpoint, usdPricePerDay } from '../clore/client';
import { JETSKI_POOL_KEYS, MAX_LOG_LINES, MAX_SNAPSHOTS, SNAPSHOT_INTERVAL_MS } from '../config';
import { JetskiClient, type PoolSnapshot } from '../jetski/client';
import type { JetskiRigFile } from '../types';import { fetchMarketplace } from '../services/marketplace';
import { deployMinerToRental } from '../services/miner';
import { createRental } from '../services/rental';
import { refreshExternalRental } from '../services/provider-rental';
import { machineLabel } from '../services/shared';
import {
  defaultAliasForOrder,
  selectAdoptableRentals,
  selectAutoDeployTargets,
  selectStaleDeployments,
} from './autoDeploy';
import { coresFromListing, selectProvisionTarget } from './provision';
import { reconcileSessionWithOrder } from './reconcile';
import {
  containerNameFor,
  detectEnvironment,
  inspectContainer,
  parseMinerLogs,
  tailLogs,
} from '../miner/deploy';
import { inspectMinerProcess, readMinerMode, stopMinerProcess, tailMinerLog } from '../miner/binary';
import { collectTelemetry, appendTelemetrySample, telemetrySample, gpuEnergyInterval } from '../miner/telemetry';
import { describeMode, detectModeFromLogLines, type MinerMode } from '../miner/mode';
import {
  allocateWalletQubic,
  computeProfitability,
  deriveRates,
  deriveRewardTable,
  rentalHours,
  resolveReward,
  reconstructShareSeries,
  solRatePerHour,
  solRatePerHourAverage,
  toUsd,
  walletPoolShares,
  type LiveReward,
} from '../profitability';
import { decryptSecret } from '../crypto';
import { buildSessionViews, fleetTotals, liveRewardFor } from '../services/fleet';
import { SshSession } from '../ssh/client';
import { mutateState, pushEvent, readState } from '../store';
import type {
  AnalyticsSnapshot,
  CloreOrder,
  CloreServer,
  LiveRewardEntry,
  RentalSession,
  WalletPayoutEntry,
  Worker,
} from '../types';

/**
 * How many times the console tries to auto-deploy a miner to one rental
 * before it gives up and waits for the operator.
 *
 * The window has to outlast the machine becoming reachable. A Clore container
 * takes 3 to 10 minutes to open its SSH port after the order starts, and the
 * port is published before the container is up, so the first attempts are
 * expected to fail. Six attempts five minutes apart covers half an hour,
 * which is past the slowest boot measured on this fleet.
 */
const MAX_AUTO_DEPLOY_ATTEMPTS = 6;

/**
 * How long to wait between auto-deploy attempts on the same rental.
 *
 * A failed attempt costs one connection, not an upload, so the delay exists
 * only so a booting machine is not hammered. It is longer than the old two
 * minutes because the thing being waited for - the container - takes minutes
 * rather than seconds to appear.
 */
const AUTO_DEPLOY_RETRY_MS = 5 * 60_000;

/**
 * How long to wait before trying again to rent a machine for client money.
 *
 * A rental that fails should not turn into a create_order on every
 * monitoring cycle.
 */
const PROVISION_COOLDOWN_MS = 10 * 60_000;

/**
 * How long a deployment may stay in the `deploying` state before the console
 * treats it as dead.
 *
 * It has to be longer than the upload can legitimately take: the 11.8 MB
 * client crossed Clore's SSH proxy at about 12 KB/s on a busy host, which is
 * sixteen minutes on its own. The upload's own stall watchdog fires first,
 * so this is the backstop for a console that was restarted mid-deploy.
 */
const DEPLOY_TIMEOUT_MS = 50 * 60_000;

/**
 * The window used to measure the current SOL rate.
 *
 * The pool credits SOL in chunks rather than smoothly, and the chunks landed
 * roughly every 80 minutes while this was measured. A short window therefore
 * reads as a spike or as zero depending on where a chunk happens to fall, so
 * the rate is measured over six hours: long enough to contain several chunks
 * and therefore stable, short enough that a rig whose hash rate collapses is
 * reflected within the hour.
 */
const SOL_RATE_WINDOW_MINUTES = 360;

/**
 * The monitoring engine.
 *
 * One tick does, in order:
 *   1. reconcile local sessions against Clore's `my_orders`
 *   2. refresh the pool snapshot (shared by every worker)
 *   3. for each worker: check the container over SSH, read the logs, and
 *      confirm activity against the pool
 *   4. record an analytics snapshot and evaluate the stop conditions
 *
 * Two rules shape the whole design:
 *
 *   - A rental is only "active" once Clore lists it. The console never
 *     assumes an order started because a request was accepted.
 *   - A miner is only "running" once there is evidence of real work - pool
 *     traffic or a measured hash rate - not merely because a container
 *     process exists.
 */

/** How long a profitability breach must persist before an auto-cancel. */
const UNPROFITABLE_STREAK_LIMIT = 3;

/** How often the (large) payout table is refreshed to rebuild reward ratios. */
const REWARD_REFRESH_MS = 6 * 60 * 60 * 1000;
/** Evolution observations are persisted at a slower cadence than telemetry. */

let rewardTableUpdatedAt = 0;

export interface EngineStatus {
  running: boolean;
  lastTickAt?: number;
  lastError?: string;
  ticks: number;
}

class MonitoringEngine {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private status: EngineStatus = { running: false, ticks: 0 };
  private poolSnapshot: PoolSnapshot | null = null;
  private lastRates = deriveRates({});
  private marketplace: CloreServer[] = [];
  /**
   * Why the console did or did not rent a machine for client money.
   *
   * The operator can read it on the Clients page, so "nothing was bought" is
   * never a mystery.
   */
  private lastProvisionReason?: string;
  /** When the console last tried to rent a machine for client money. */
  private lastProvisionAttemptAt?: number;

  start(): void {
    if (this.status.running) return;
    this.status = { ...this.status, running: true, lastError: undefined };
    void this.tick();
    this.scheduleNext();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.status = { ...this.status, running: false };
  }

  getStatus(): EngineStatus {
    return { ...this.status };
  }

  private scheduleNext(): void {
    if (!this.status.running) return;
    const interval = Math.max(10_000, readState().settings.pollIntervalMs);
    this.timer = setTimeout(() => {
      void this.tick().finally(() => this.scheduleNext());
    }, interval);
    // Do not hold the process open just for the poller.
    this.timer.unref?.();
  }

  /** Run one monitoring cycle. Exposed so the UI can force a refresh. */
  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      await this.runCycle();
      this.status = { ...this.status, lastTickAt: Date.now(), lastError: undefined };
      this.status.ticks += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.status = { ...this.status, lastTickAt: Date.now(), lastError: message };
      pushEvent({ severity: 'error', scope: 'engine', message: `Monitoring cycle failed: ${message}` });
    } finally {
      this.ticking = false;
    }
  }

  private async runCycle(): Promise<void> {
    const state = readState();
    const apiKey = decryptSecret(state.settings.cloreApiKey);
    const wallet = state.settings.qubicWallet;

    const jetski = new JetskiClient();

    // 1. The pool snapshot is public data and does not need a token, so it is
    //    fetched first - the QUBIC price and epoch are useful before setup.
    try {
      this.poolSnapshot = await jetski.getPoolSnapshot();
      this.rememberLiveRewards();
      this.rememberPoolWalletGains();
    } catch (error) {
      pushEvent({
        severity: 'warn',
        scope: 'jetski',
        message: `Could not read the pool snapshot: ${(error as Error).message}`,
      });
    }

    if (!apiKey) return; // Not configured yet: the setup wizard owns the screen.

    const clore = new CloreClient(apiKey);

    // 2. Reconcile orders.
    await this.reconcileOrders(clore);
    await this.reconcileExternalRentals();

    // 3. Pick up a miner that is running on a machine the console does not
    //    have a record for. This comes before the auto-deploy, so a miner
    //    that is already working is adopted rather than replaced.
    await this.adoptRunningMiners(jetski, wallet);

    // 4. Deploy a miner to any rental that does not have one, if the
    //    operator has asked for that to happen automatically.
    this.failStaleDeployments();
    this.autoDeployMiners();

    // 4. Refresh the reward table occasionally.
    if (Date.now() - rewardTableUpdatedAt > REWARD_REFRESH_MS) {
      rewardTableUpdatedAt = Date.now();
      await this.refreshRewardTable(jetski);
    }

    // 5. Rent machines for client money that has arrived, within the
    //    operator's spend cap.
    await this.autoProvision(clore);

    // 6. Per-worker checks.
    const workers = readState().workers;
    for (const worker of workers) {
      if (worker.network === 'pearl') continue;
      const session = readState().sessions.find((s) => s.id === worker.orderId);
      if (!session) continue;
      if (session.status !== 'active') continue;
      // A worker that is still being deployed has no miner on the machine
      // yet, so checking it would report it as stopped while the upload is
      // still running.
      if (worker.status === 'deploying') continue;
      await this.checkWorker(clore, jetski, session, worker, wallet);
    }

    // 7. Snapshots for analytics.
    this.recordSnapshots(clore);
  }

  private async reconcileExternalRentals(): Promise<void> {
    const external = readState().sessions.filter(
      (session) => session.provider && session.provider !== 'clore' && session.providerResourceId,
    );
    for (const session of external) {
      try {
        const status = await refreshExternalRental(session);
        mutateState((state) => {
          const target = state.sessions.find((item) => item.id === session.id);
          if (!target) return;
          target.status = status.status;
          if (status.ssh) target.ssh = status.ssh;
          target.expired = status.status === 'expired';
        });
      } catch (error) {
        pushEvent({
          severity: 'warn',
          scope: 'clore',
          message: `Could not refresh ${session.provider} rental ${session.providerResourceId}: ${(error as Error).message}`,
          orderId: session.id,
        });
      }
    }
  }

  /* -------------------------------------------------------------- */
  /* Automatic provisioning                                          */
  /* -------------------------------------------------------------- */

  /**
   * Rent a machine for the money clients have paid in.
   *
   * This is the one place where the console spends money without being
   * asked, so it is bounded twice over:
   *
   * - The money only counts once a deposit has been confirmed by the
   *   operator. Nothing is rented against an order that has not been paid.
   * - The operator sets a ceiling on what client money may buy per day, and
   *   the machine is only chosen when its price fits in what is left. The
   *   console cannot spend past the cap however many deposits arrive.
   *
   * The machine is a normal rental: it is paid for, the operator's miner is
   * deployed on it by the existing auto-deploy, and it shows up in the
   * console like any other.
   */
  private async autoProvision(clore: CloreClient): Promise<void> {
    const state = readState();
    const settings = state.settings.clientApp;
    if (!settings || !(settings.spendCapUsdPerDay > 0)) {
      this.lastProvisionReason = 'Automatic renting is off: no spend cap is set.';
      return;
    }

    /**
     * What the running client orders have paid for. The orders are the only
     * source of truth here: a deposit that has not been confirmed has not
     * bought anything.
     */
    const running = state.clientOrders.filter(
      (order) => order.status === 'active' || order.status === 'payout_requested',
    );
    if (running.length === 0) return;

    const targetCostUsdPerDay = running.reduce(
      (total, order) => total + (order.costUsdPerDay ?? 0),
      0,
    );

    /**
     * What client money has already bought. Only the machines that were
     * bought with a deposit count, so the operator's own fleet is not
     * measured against the client's cap.
     *
     * A rental that Clore has not listed yet still counts: it has been paid
     * for and its money is committed. Leaving it out would make the console
     * think the compute had not been bought yet, and it would rent a second
     * machine for the same deposit.
     */
    const clientFundedCostUsdPerDay = state.sessions
      .filter(
        (session) =>
          (session.status === 'active' || session.status === 'pending') &&
          session.clientFundedUsdPerDay,
      )
      .reduce((total, session) => total + (session.clientFundedUsdPerDay ?? 0), 0);

    if (targetCostUsdPerDay <= clientFundedCostUsdPerDay + 0.005) return;

    /**
     * One attempt every few minutes at most. A rental that fails should not
     * turn into a create_order on every cycle, and Clore's API only tolerates
     * about one request a second.
     */
    if (this.lastProvisionAttemptAt && Date.now() - this.lastProvisionAttemptAt < PROVISION_COOLDOWN_MS) {
      return;
    }
    this.lastProvisionAttemptAt = Date.now();

    let servers: CloreServer[];
    try {
      servers = await fetchMarketplace(clore);
    } catch (error) {
      pushEvent({
        severity: 'warn',
        scope: 'clore',
        message: `Could not read the marketplace for automatic provisioning: ${(error as Error).message}`,
      });
      return;
    }

    const decision = selectProvisionTarget({
      spendCapUsdPerDay: settings.spendCapUsdPerDay,
      clientFundedCostUsdPerDay,
      targetCostUsdPerDay,
      candidates: servers.map((server) => ({
        id: server.id,
        label: machineLabel(server.specs ?? {}),
        priceUsdPerDay: usdPricePerDay(server),
        hasGpu: Boolean(server.specs?.gpu) || Boolean(server.gpu_array?.length),
        cores: coresFromListing(server.specs?.cpus),
        cpu: server.specs?.cpu,
        rented: Boolean(server.rented),
      })),
    });

    if (!decision.shouldRent || decision.serverId === undefined) {
      this.lastProvisionReason = decision.reason;
      return;
    }

    /**
     * The order that is short of compute is the one this machine pays for.
     * The attribution is only used to total up the client-funded spend.
     */
    const order = running.find((item) => (item.costUsdPerDay ?? 0) > 0);

    pushEvent({
      severity: 'info',
      scope: 'clore',
      message: `Renting a machine for client money: ${decision.reason}`,
    });

    try {
      const result = await createRental({
        serverId: decision.serverId,
        type: 'on-demand',
        expectedPriceUsd: decision.priceUsdPerDay,
        image: readState().settings.image,
        /**
         * The operator's approval for this rental is the spend cap they set:
         * the price has been checked against it, and the money has already
         * been paid in by the client.
         */
        approved: true,
      });

      mutateState((s) => {
        const session = s.sessions.find((item) => item.id === result.session.id);
        if (!session) return;
        session.fundedByClientOrder = order?.code;
        session.clientFundedUsdPerDay = decision.priceUsdPerDay;
      });

      pushEvent({
        severity: 'success',
        scope: 'clore',
        message: `Rented machine ${decision.serverId} for client order ${order?.code ?? 'unknown'} at $${(decision.priceUsdPerDay ?? 0).toFixed(2)}/day.`,
        orderId: result.session.id,
      });
    } catch (error) {
      pushEvent({
        severity: 'error',
        scope: 'clore',
        message: `Could not rent a machine for client money: ${(error as Error).message}`,
      });
    }
  }

  /* -------------------------------------------------------------- */
  /* Automatic deployment                                             */
  /* -------------------------------------------------------------- */

  /**
   * Give up on a deployment that has clearly died.
   *
   * The worker record is written before the upload starts, so a deployment
   * that dies with the record still saying `deploying` leaves a worker that
   * the console believes is on its way. The per-worker check skips
   * `deploying` workers - correctly, because an upload in flight has no miner
   * on the machine yet - and the auto-deploy skips any rental that already
   * has a worker, so nothing would ever settle it.
   *
   * The upload itself fails loudly if it stalls, but a console that is
   * restarted mid-deploy loses that promise entirely. This is the backstop:
   * past the ceiling, the deployment is failed, the rental becomes eligible
   * for another attempt, and the operator sees why.
   */
  private failStaleDeployments(): void {
    const now = Date.now();
    const stale = selectStaleDeployments(readState().workers, now, DEPLOY_TIMEOUT_MS);
    if (!stale.length) return;

    for (const worker of stale) {
      const minutes = Math.round((now - (worker.deployedAt ?? now)) / 60_000);
      const message =
        `The deployment stopped ${minutes} minutes ago without finishing. ` +
        'The upload was interrupted, so no miner was installed on the machine.';
      mutateState((s) => {
        const target = s.workers.find((w) => w.id === worker.id);
        if (!target) return;
        target.status = 'failed';
        target.error = message;
      });
      pushEvent({
        severity: 'error',
        scope: 'miner',
        message: `Miner deployment for order ${worker.orderId} was abandoned: ${message}`,
        orderId: worker.orderId,
        workerId: worker.id,
      });
    }
  }

  /**
   * Start the miner on any rental that does not have one yet.
   *
   * This only ever runs when the operator has switched the setting on, and
   * it only ever touches rentals that already exist and are already paid
   * for: it starts a miner on a machine the operator owns, it never rents
   * anything and never spends money.
   *
   * Clore publishes the SSH details a moment after the order starts, so a
   * rental that has no SSH yet is simply skipped and picked up on a later
   * cycle. A failed attempt is retried a few times, because the usual cause
   * is the machine still booting.
   */
  private autoDeployMiners(): void {
    const state = readState();
    if (!state.settings.autoDeployMiner) return;
    if (!state.settings.qubicWallet) return;

    const now = Date.now();
    const targets = selectAutoDeployTargets(state.sessions, state.workers, now, {
      maxAttempts: MAX_AUTO_DEPLOY_ATTEMPTS,
      retryMs: AUTO_DEPLOY_RETRY_MS,
    });

    for (const session of targets) {
      // Claim the attempt before starting, so the next cycle cannot launch a
      // second upload while this one is still running.
      mutateState((s) => {
        const target = s.sessions.find((x) => x.id === session.id);
        if (!target) return;
        target.autoDeploy = {
          attempts: (target.autoDeploy?.attempts ?? 0) + 1,
          lastAttemptAt: now,
        };
      });

      void this.runAutoDeploy(session.id);
    }
  }

  /**
   * Pick up a miner that is running on a machine the console has no record
   * for.
   *
   * A deployment can be interrupted after the miner is already running on
   * the machine - a browser tab closed, a proxy gave up waiting for the
   * 12 MB upload, the console was restarted. The miner keeps mining and the
   * operator keeps paying, but nothing in the console tracks it.
   *
   * The pool knows the rig by its alias, and the default alias is derived
   * from the order id, so a rig named after a rental the console knows about
   * is safe to adopt.
   */
  private async adoptRunningMiners(jetski: JetskiClient, wallet: string | undefined): Promise<void> {
    if (!wallet) return;
    const state = readState();
    const workerOrders = new Set(state.workers.map((w) => w.orderId));
    const candidates = state.sessions.filter(
      (session) => session.status === 'active' && !workerOrders.has(session.id),
    );
    if (candidates.length === 0) return;

    let rigFile: JetskiRigFile | null = null;
    try {
      rigFile = await jetski.getRigFile(wallet);
    } catch {
      return; // The pool does not know this wallet yet.
    }

    // Which of those rentals already have a live rig on the pool?
    const runningAliases = new Set<string>();
    for (const session of candidates) {
      const alias = defaultAliasForOrder(session.id);
      const activity = JetskiClient.readRigActivity(rigFile, alias, 'pplns');
      if (activity?.alive) runningAliases.add(alias);
    }
    if (runningAliases.size === 0) return;

    for (const session of selectAdoptableRentals(
      state.sessions,
      state.workers,
      runningAliases,
    )) {
      const alias = defaultAliasForOrder(session.id);
      const activity = JetskiClient.readRigActivity(rigFile, alias, 'pplns');
      if (!activity) continue;

      const worker: Worker = {
        id: `w_${session.id}_adopted`,
        orderId: session.id,
        alias,
        containerName: `qrc-${session.id}`,
        image: 'standalone binary (jetskipool/miner@digest)',
        runtime: 'binary',
        // The pool's last sample can be several minutes old, so the status
        // is left unproven here. The worker check in this same cycle reaches
        // the machine over SSH and settles it.
        status: 'starting',
        mode: 'pplns',
        useGpu: true,
        useCpu: true,
        deployedAt: Date.now(),
        lastCheckedAt: Date.now(),
        containerUp: false,
        activityConfirmed: false,
        poolSol: activity.sol,
        poolIts: activity.latest?.its,
        hashRate: activity.hashRate,
        hashRateKind: activity.hashRateKind,
        hashRatePeak: activity.peakHashRate,
        poolTrainer: activity.hashRateKind,
        lastPoolSeen: activity.latest
          ? new Date(activity.latest.t * 1000).toISOString()
          : undefined,
        logLines: [],
        environment: {
          dockerPresent: false,
          gpuPresent: false,
          gpus: [],
          cpuCount: 0,
          avx512: false,
          avx512vnni: false,
          avx2: false,
          memoryGb: 0,
          gpuRuntimeAvailable: false,
        },
      };

      mutateState((s) => {
        if (s.workers.some((w) => w.orderId === session.id)) return;
        s.workers.push(worker);
      });
      pushEvent({
        severity: 'info',
        scope: 'miner',
        message: `Adopted the miner "${alias}" on order ${session.id}. It was already running on the machine.`,
        orderId: session.id,
        workerId: worker.id,
      });
    }
  }

  private async runAutoDeploy(orderId: number): Promise<void> {
    try {
      const result = await deployMinerToRental({
        orderId,
        network: 'qubic',
        mode: 'pplns',
        useCpu: undefined,
        forceCpu: false,
        approved: true,
      });
      pushEvent({
        severity: 'success',
        scope: 'miner',
        message: `Auto-deployed the miner to order ${orderId}. ${result.message}`,
        orderId,
      });
    } catch (error) {
      const message = (error as Error).message;
      mutateState((s) => {
        const target = s.sessions.find((x) => x.id === orderId);
        if (target) {
          target.autoDeploy = { ...target.autoDeploy, attempts: target.autoDeploy?.attempts ?? 1, lastError: message };
        }
      });
      pushEvent({
        severity: 'warn',
        scope: 'miner',
        message: `Could not auto-deploy the miner to order ${orderId}: ${message}`,
        orderId,
      });
    }
  }

  /* -------------------------------------------------------------- */
  /* Order reconciliation                                            */
  /* -------------------------------------------------------------- */

  private async reconcileOrders(clore: CloreClient): Promise<void> {
    let orders: CloreOrder[];
    try {
      orders = await clore.getMyOrders();
    } catch (error) {
      if (error instanceof CloreError && error.code === 3) {
        pushEvent({
          severity: 'error',
          scope: 'clore',
          message: 'Clore rejected the API token. Update it in Settings.',
        });
      } else {
        pushEvent({
          severity: 'warn',
          scope: 'clore',
          message: `Could not list orders: ${(error as Error).message}`,
        });
      }
      return;
    }

    const byId = new Map(orders.map((order) => [order.id, order]));

    mutateState((state) => {
      for (const session of state.sessions) {
        if (session.provider && session.provider !== 'clore') continue;
        const order = byId.get(session.id);
        if (!order) {
          // The order is no longer listed. If it was active it either
          // expired or was cancelled.
          if (session.status === 'active' || session.status === 'pending') {
            session.status = 'expired';
            session.expired = true;
          }
          continue;
        }

        reconcileSessionWithOrder(session, order);
      }
    });

    // Adopt any order Clore holds that this console does not track.
    //
    // A rental that exists at Clore but is invisible here is the worst
    // possible state: the operator is paying for it and cannot see it, stop
    // it or account for it. This can happen when an order was created
    // outside the console, or when a previous run failed before it could
    // record the order id.
    const known = new Set(readState().sessions.map((session) => session.id));
    const untracked = orders.filter((order) => !known.has(order.id) && !order.expired);
    for (const order of untracked) {
      const ssh = extractSshEndpoint(order as unknown as Record<string, unknown>);
      mutateState((state) => {
        if (state.sessions.some((session) => session.id === order.id)) return;
        state.sessions.push({
          id: order.id,
          serverId: order.si ?? 0,
          status: order.expired ? 'expired' : 'active',
          label: machineLabel(order.specs ?? {}),
          type: order.spot ? 'spot' : 'on-demand',
          currency: order.currency ?? 'USD-Blockchain',
          pricePerDay: order.price ?? 0,
          pricePerDayUsd: order.price ?? 0,
          creationFee: order.creation_fee,
          spend: order.spend ?? 0,
          spentUsd: 0,
          image: order.image,
          specs: order.specs,
          createdAt: (order.ct ?? Math.floor(Date.now() / 1000)) * 1000,
          termStart: epochMs(order.term_start),
          termEnd: epochMs(order.term_end),
          ssh,
          confirmedByClore: true,
          notes: 'Adopted from Clore - this order was not created by this console.',
        });
      });
      pushEvent({
        severity: 'warn',
        scope: 'clore',
        message: `Adopted order ${order.id} on machine ${order.si ?? '?'}. This console did not create it, so it is now tracked for cost and cleanup.`,
        orderId: order.id,
      });
    }

    // New orders may still be missing their SSH details; ask Clore directly.
    const pending = readState().sessions.filter(
      (session) =>
        session.status === 'active' &&
        (!session.provider || session.provider === 'clore') &&
        !session.ssh,
    );
    for (const session of pending) {
      // The order list is the only source of the SSH address: Clore's
      // `GET /v1/order` endpoint does not exist (the API answers code 4).
      // It is filled in as soon as Clore publishes the address, which can
      // take a couple of minutes while the container boots.
      const order = byId.get(session.id);
      if (!order) continue;
      const ssh = extractSshEndpoint(order as unknown as Record<string, unknown>);
      if (ssh) {
        mutateState((state) => {
          const target = state.sessions.find((s) => s.id === session.id);
          if (target) target.ssh = ssh;
        });
      }
    }
  }

  /* -------------------------------------------------------------- */
  /* Reward table                                                    */
  /* -------------------------------------------------------------- */

  private async refreshRewardTable(jetski: JetskiClient): Promise<void> {
    try {
      const { payouts } = await jetski.getPayouts();
      const table = deriveRewardTable(payouts);
      const count = Object.keys(table).length;

      // What the pool has actually paid out to our own wallet.
      //
      // The pool publishes one payout row per wallet when an epoch finishes.
      // The row carries the SOL count it credited and the QUBIC it paid out,
      // and it publishes the amount as zero until it values the epoch - so a
      // zero amount means "not valued yet", not "nothing earned".
      const wallet = readState().settings.qubicWallet;
      const now = Date.now();
      const walletPayouts: WalletPayoutEntry[] = wallet
        ? payouts
            .filter((payout) => payout.wallet === wallet)
            .map((payout) => ({
              epoch: payout.epoch,
              type: payout.type,
              sols: payout.sols,
              amount: payout.amount,
              updatedAt: now,
            }))
        : [];

      mutateState((state) => {
        if (count > 0) state.solRewardTable = table;
        state.walletPayouts = walletPayouts;
      });

      if (count === 0) return;
      pushEvent({
        severity: 'info',
        scope: 'profitability',
        message: `Refreshed QUBIC/SOL reward ratios for ${count} epoch/type combinations.`,
      });
    } catch (error) {
      pushEvent({
        severity: 'warn',
        scope: 'profitability',
        message: `Could not refresh reward ratios: ${(error as Error).message}`,
      });
    }
  }

  /* -------------------------------------------------------------- */
  /* Worker checks                                                   */
  /* -------------------------------------------------------------- */

  private async checkWorker(
    clore: CloreClient,
    jetski: JetskiClient,
    session: RentalSession,
    worker: Worker,
    wallet: string | undefined,
  ): Promise<void> {
    /**
     * Whether the SSH check found the miner process missing.
     *
     * The pool's heartbeat can be up to five minutes old, so it proves the
     * rig was working, not that it is working now. A process that is
     * demonstrably gone wins: otherwise a dead miner keeps showing as
     * running until the pool's last sample ages out.
     */
    let processGone = false;

    /**
     * The pool the miner is actually on, read from its own log.
     *
     * The record says which pool the rig was put on. The log says which pool
     * it is on. They can differ - a switch that did not take leaves the rig
     * mining where it was while the record describes the new pool - and the
     * record has to follow the machine, or the pool's counters are read from
     * the wrong key.
     */
    let observedMode: MinerMode | undefined;
    let qliRate: number | undefined;

    // --- container state over SSH ---------------------------------
    if (session.ssh) {
      let sessionRef: SshSession | null = null;
      try {
        sessionRef = await SshSession.connect({
          endpoint: session.ssh,
          pinHostKeys: readState().settings.pinHostKeys,
        });

        const isBinary = worker.runtime === 'binary';
        let running = false;
        let gone = true;
        let logs = '';
        if (isBinary) {
          const status = await inspectMinerProcess(sessionRef);
          running = status.running;
          gone = !running;
          logs = await tailMinerLog(sessionRef, 120);
        } else {
          const status = await inspectContainer(sessionRef, worker.containerName);
          running = status.running;
          gone = !status.exists;
          logs = status.exists ? await tailLogs(sessionRef, worker.containerName, 120) : '';
        }
        const parsed = parseMinerLogs(logs, MAX_LOG_LINES);
        qliRate = [...parsed].reverse().find((line) => line.hashRate !== undefined)?.hashRate;
        // QLI also prints SHARES:, so a counter alone would mislabel it as
        // Jetski PPLNS. The running client's config names the pool directly.
        observedMode = isBinary
          ? await readMinerMode(sessionRef)
          : detectModeFromLogLines(parsed);

        // One more command on the session that is already open: what the
        // machine is doing with its CPU, its memory and its GPUs right now.
        // The session is the expensive part over Clore's proxy, and this
        // rides on it rather than opening another one.
        const telemetry = await collectTelemetry(sessionRef);

        const latestHash = [...parsed].reverse().find((line) => (line.hashRate ?? 0) > 0);
        const latestSol = [...parsed].reverse().find((line) => (line.solutions ?? 0) > 0);

        mutateState((state) => {
          const target = state.workers.find((w) => w.id === worker.id);
          if (!target) return;
          target.lastCheckedAt = Date.now();
          target.containerUp = running;
          target.logLines = parsed.slice(-MAX_LOG_LINES);
          // A successful check clears the last failure. Clore's proxy resets
          // connections often enough that a stale error would otherwise stick
          // to a healthy worker and mask a later real failure.
          target.error = undefined;
          if (observedMode) target.mode = observedMode;
          // A failed reading keeps the last good one, so the page can show
          // how old the numbers are instead of blanking them out.
          if (telemetry) {
            const sample = telemetrySample(telemetry);
            const previous = target.telemetryHistory?.at(-1);
            const interval = gpuEnergyInterval(previous, sample);
            target.gpuEnergyKwh = (target.gpuEnergyKwh ?? 0) + interval.kwh;
            target.gpuEnergyObservedHours = (target.gpuEnergyObservedHours ?? 0) + interval.hours;
            target.telemetry = telemetry;
            // One more point on the rig's trend line. A single reading cannot
            // tell a working rig from one that has quietly stopped, and the
            // history is bounded so it cannot grow without limit.
            target.telemetryHistory = appendTelemetrySample(
              target.telemetryHistory,
              sample,
            );
          }
          if (latestHash?.hashRate) {
            target.hashRate = latestHash.hashRate;
            target.hashRatePeak = Math.max(target.hashRatePeak ?? 0, latestHash.hashRate);
          }
          if (latestSol) target.solutions = latestSol.solutions;
          if (gone) {
            processGone = true;
            target.status = 'stopped';
            target.activityConfirmed = false;
          }
        });
      } catch (error) {
        mutateState((state) => {
          const target = state.workers.find((w) => w.id === worker.id);
          if (target) {
            target.lastCheckedAt = Date.now();
            target.error = (error as Error).message;
            target.status = target.status === 'running' ? 'unknown' : target.status;
          }
        });
        pushEvent({
          severity: 'warn',
          scope: 'ssh',
          message: `Could not reach ${session.ssh.host}:${session.ssh.port}: ${(error as Error).message}`,
          orderId: session.id,
          workerId: worker.id,
        });
      } finally {
        sessionRef?.close();
      }
    }

    // The pool keys a rig by alias *and* mode, so the read has to use the
    // pool the rig is actually on, not the one the record used to describe.
    if (observedMode && observedMode !== worker.mode) {
      pushEvent({
        severity: 'warn',
        scope: 'miner',
        message:
          `${worker.alias} is mining in ${describeMode(observedMode)} mode, not ` +
          `${describeMode(worker.mode)} as recorded. The record now follows the machine.`,
        orderId: session.id,
        workerId: worker.id,
      });
    }

    // --- pool confirmation -----------------------------------------
    if ((observedMode ?? worker.mode) === 'qli') {
      // QLI has no public rig feed equivalent to Jetski's rig file. A measured
      // rate proves local work, while pool acceptance and rewards stay unknown.
      mutateState((state) => {
        const target = state.workers.find((w) => w.id === worker.id);
        if (!target) return;
        target.lastPoolSeen = undefined;
        target.poolSol = undefined;
        target.solPerHour = undefined;
        target.solPerHourAvg = undefined;
        target.qubicEarned = undefined;
        if (qliRate !== undefined) target.hashRate = qliRate;
        target.activityConfirmed = Boolean(target.containerUp && qliRate !== undefined && qliRate > 0);
        if (target.activityConfirmed) {
          target.lastActivityAt = Date.now();
          target.status = 'running';
        } else if (target.containerUp) {
          target.status = 'starting';
        }
      });
    } else if (wallet) {
      try {
        const rigFile = await jetski.getRigFile(wallet);
        const activity = JetskiClient.readRigActivity(
          rigFile,
          worker.alias,
          observedMode ?? worker.mode,
        );

        if (activity) {
          const measuredRate = solRatePerHour(activity.points, SOL_RATE_WINDOW_MINUTES);
          // The pool's share counter restarts at every epoch rollover, so the
          // lifetime average is measured from the rebuilt cumulative total.
          const shareSeries = reconstructShareSeries(activity.points);
          const measuredAverage = shareSeries
            ? solRatePerHourAverage(activity.points, rentalHours(session))
            : undefined;
          mutateState((state) => {
            const target = state.workers.find((w) => w.id === worker.id);
            if (!target) return;
            target.poolSol = activity.sol;
            target.poolIts = activity.latest?.its;
            if (measuredRate !== undefined) target.solPerHour = measuredRate;
            if (measuredAverage !== undefined) target.solPerHourAvg = measuredAverage;
            if (shareSeries) target.solEarnedTotal = shareSeries.cumulative;
            target.lastPoolSeen = activity.latest
              ? new Date(activity.latest.t * 1000).toISOString()
              : undefined;
            target.poolTrainer = activity.hashRateKind;
            if (activity.hashRate) {
              target.hashRate = activity.hashRate;
              target.hashRateKind = activity.hashRateKind;
            }
            // The pool keeps a day of history, so the peak is known even for
            // a rig whose rate dropped before the console started watching.
            if (activity.peakHashRate) {
              target.hashRatePeak = Math.max(
                target.hashRatePeak ?? 0,
                activity.peakHashRate,
              );
            }
            if (activity.alive) {
              // The pool only proves the rig was working recently. If the
              // process is demonstrably gone, the miner is stopped and the
              // heartbeat is just the last sample before it died.
              if (!processGone) {
                target.activityConfirmed = true;
                target.lastActivityAt = Date.now();
                if (target.status !== 'running') target.status = 'running';
              }
            } else if (target.status === 'running' && !target.containerUp) {
              target.status = 'stopped';
            }
          });
        }
      } catch (error) {
        pushEvent({
          severity: 'warn',
          scope: 'jetski',
          message: `Could not read rig activity for ${worker.alias}: ${(error as Error).message}`,
          workerId: worker.id,
        });
      }
    }

    // --- profitability and stop conditions -------------------------
    await this.evaluateWorker(clore, session, worker);
  }

  private async evaluateWorker(
    clore: CloreClient,
    session: RentalSession,
    worker: Worker,
  ): Promise<void> {
    const state = readState();
    const current = state.workers.find((w) => w.id === worker.id);
    if (!current) return;

    const pool = this.poolSnapshot;
    const qubicPriceUsd = pool?.qubicPriceUsd ?? 0;
    // QLI publishes no Jetski rig row; leave its pool counters untouched and
    // do not accidentally attribute a QLI worker to Jetski SOLO.
    if (current.mode === 'qli') return;
    const poolType = current.mode === 'pplns' ? 'PPLNS' : 'SOLO';
    const reward = resolveReward(
      state.solRewardTable,
      pool?.epoch,
      poolType,
      this.getLiveReward(pool?.epoch, poolType),
    );

    // The pool's own wallet estimate is authoritative when it publishes one:
    // it values counted solutions, and a PPLNS share can carry more than one
    // solution's worth of weight.
    const walletEstimate = JetskiClient.readWalletEstimate(
      pool?.verified ?? {},
      state.settings.qubicWallet,
    );
    // The estimate is split per pool: the pool reports the same raw share
    // count under SOLO and PPLNS, so a worker takes its share of its own
    // pool's estimate rather than of the combined one.
    const poolEstimate = poolType === 'PPLNS' ? walletEstimate?.PPLNS : walletEstimate?.SOLO;
    const workerShares = current.poolSol ?? current.solutions ?? 0;

    /**
     * The estimate is split by the wallet's share count *in this pool*.
     *
     * The pool's VERIFIED tables publish one combined share count for the
     * wallet and repeat it under both pools, while the estimate beside it is
     * per pool - so dividing by the combined count would hand the SOLO rigs a
     * seventeenth of what they earned.
     */
    const walletShares = JetskiClient.readWalletPoolShares(
      pool ?? undefined,
      state.settings.qubicWallet,
    );
    const poolShares = walletPoolShares({
      estimate: poolEstimate,
      poolShares: poolType === 'PPLNS' ? walletShares.PPLNS : walletShares.SOLO,
    });
    const qubicEarnedOverride = allocateWalletQubic(poolEstimate, workerShares, poolShares);
    const qubicPerShare =
      poolEstimate && poolShares > 0 ? poolEstimate.estimatedQus / poolShares : undefined;

    const rates = await this.getRates(clore);
    const solPerHour = current.solPerHour;
    const solPerHourAvg = current.solPerHourAvg;

    const profitability = computeProfitability({
      session,
      worker: current,
      rates,
      qubicPerSol: poolEstimate?.qubicPerSolution ?? reward.qubicPerSol,
      qubicPerShare,
      rewardIsExact: reward.exact,
      rewardEpoch: reward.epoch,
      rewardSource: reward.source,
      qubicPriceUsd,
      solEarned: workerShares,
      qubicEarnedOverride,
      solPerHour,
      solPerHourAvg,
      hoursElapsed: rentalHours(session),
    });

    // Record the QUBIC the worker has actually mined, so the worker panel
    // can show the coin rather than only the pool's SOL figure.
    mutateState((s) => {
      const target = s.workers.find((w) => w.id === current.id);
      if (!target) return;
      target.qubicEarned = profitability.qubicEarned;
      target.qubicPerSol = reward.qubicPerSol;
      target.rewardSource = reward.source;
    });

    // Stop condition 1: the rental ended.
    if (session.status === 'expired' || session.expired) {
      if (state.settings.stopMinerOnExpiry && current.status === 'running') {
        pushEvent({
          severity: 'warn',
          scope: 'miner',
          message: 'The rental expired; stopping the miner.',
          orderId: session.id,
          workerId: current.id,
        });
        await this.stopWorkerRemote(session, current);
      }
      return;
    }

    // Stop condition 2: sustained unprofitable operation.
    // Disabled by default and never acts on the first breaching poll.
    if (
      (session.provider === undefined || session.provider === 'clore') &&
      state.settings.autoTerminateUnprofitable &&
      profitability.confidence === 'measured'
    ) {
      const floor = state.settings.minProfitUsdPerDay;
      const breaching = profitability.profitUsdPerDay < floor;
      const streak = breaching ? (current.unprofitableStreak ?? 0) + 1 : 0;

      mutateState((s) => {
        const target = s.workers.find((w) => w.id === current.id);
        if (target) target.unprofitableStreak = streak;
      });

      if (streak >= UNPROFITABLE_STREAK_LIMIT) {
        pushEvent({
          severity: 'error',
          scope: 'profitability',
          message: `Rental ${session.id} stayed unprofitable for ${streak} checks - terminating it.`,
          orderId: session.id,
          workerId: current.id,
        });
        await this.stopWorkerRemote(session, current);
        try {
          await clore.cancelOrder(session.id, 'Cancelled by the console: measured profit below the configured floor.');
          mutateState((s) => {
            const target = s.sessions.find((x) => x.id === session.id);
            if (target) {
              target.status = 'cancelled';
              target.cancelledAt = Date.now();
              target.cancelReason = 'Unprofitable';
            }
          });
        } catch (error) {
          pushEvent({
            severity: 'error',
            scope: 'clore',
            message: `Could not cancel order ${session.id}: ${(error as Error).message}`,
            orderId: session.id,
          });
        }
      }
    }
  }

  /** Stop the miner container over SSH, ignoring failures. */
  async stopWorkerRemote(session: RentalSession, worker: Worker): Promise<void> {
    if (!session.ssh) return;
    let ssh: SshSession | null = null;
    try {
      ssh = await SshSession.connect({
        endpoint: session.ssh,
        pinHostKeys: readState().settings.pinHostKeys,
      });
      const { stopContainer } = await import('../miner/deploy');
      const result =
        worker.runtime === 'binary'
          ? await stopMinerProcess(ssh)
          : await stopContainer(ssh, worker.containerName);
      mutateState((state) => {
        const target = state.workers.find((w) => w.id === worker.id);
        if (target) {
          target.status = 'stopped';
          target.containerUp = false;
          target.activityConfirmed = false;
          target.stoppedAt = Date.now();
        }
      });
      pushEvent({
        severity: 'info',
        scope: 'miner',
        message: result.message,
        orderId: session.id,
        workerId: worker.id,
      });
    } catch (error) {
      pushEvent({
        severity: 'warn',
        scope: 'ssh',
        message: `Could not stop the miner: ${(error as Error).message}`,
        orderId: session.id,
        workerId: worker.id,
      });
    } finally {
      ssh?.close();
    }
  }

  /* -------------------------------------------------------------- */
  /* Analytics                                                       */
  /* -------------------------------------------------------------- */

  /**
   * Record the fleet's balance.
   *
   * The record is fleet-level, not per rental, and that is the whole point.
   *
   * Revenue is the pool's own figure for the whole wallet, so it covers the
   * machines that have been cancelled as well as the ones that are running -
   * their earnings are banked at the pool and they cannot earn it again. Cost
   * is what this console has ever spent, so it covers every rental it knows
   * about. Both sides cover the same ground, which is why cancelling a
   * machine moves neither of them.
   *
   * An earlier version of this recorded one snapshot per rental and valued
   * each one as `shares x QUBIC per solution`. That is wrong by a factor of
   * about 3.7: the pool pays for *counted solutions*, and a PPLNS share
   * carries more than one solution's worth of weight, so a raw share count
   * multiplied by the per-solution rate values the money at a third of what it
   * is. The recorded revenue was therefore far below the pool's own figure and
   * the chart showed a loss that never happened.
   */
  private recordSnapshots(clore: CloreClient): void {
    const state = readState();
    const pool = this.poolSnapshot;
    const now = Date.now();

    /**
     * One snapshot every few minutes is plenty for a curve, and it is the
     * difference between weeks of history and a single afternoon.
     */
    const lastRecorded = state.snapshots.length
      ? state.snapshots[state.snapshots.length - 1].t
      : 0;
    if (now - lastRecorded < SNAPSHOT_INTERVAL_MS) return;

    const views = buildSessionViews(state, pool ?? undefined, this.getRatesForDashboard());
    const balance = fleetTotals(views, state, pool ?? undefined);

    const snapshot: AnalyticsSnapshot = {
      t: now,
      scope: 'fleet',
      costUsd: balance.costUsd,
      revenueUsd: balance.revenueUsd,
      sol: balance.sol,
      orders: state.sessions.length,
      qubicPriceUsd: pool?.qubicPriceUsd ?? 0,
    };

    mutateState((s) => {
      s.snapshots.push(snapshot);
      if (s.snapshots.length > MAX_SNAPSHOTS) s.snapshots.splice(0, s.snapshots.length - MAX_SNAPSHOTS);
    });
    void clore;
  }

  /* -------------------------------------------------------------- */
  /* Currency rates                                                  */
  /* -------------------------------------------------------------- */

  /**
   * Live currency rates, derived from the marketplace price book.
   *
   * The marketplace listing is several megabytes, so this reuses the
   * short-lived cache in the marketplace service rather than pulling it again
   * on every evaluation.
   */
  private async getRates(clore: CloreClient): Promise<ReturnType<typeof deriveRates>> {
    if (this.lastRates.usdPerUnit['USD-Blockchain']) return this.lastRates;
    try {
      const servers = await fetchMarketplace(clore);
      this.marketplace = servers;
      const withUsd = servers.find((s) => s.price?.on_demand?.['USD-Blockchain']);
      if (withUsd) {
        this.lastRates = deriveRates(withUsd.price);
      }
    } catch {
      // Keep the previous rates.
    }
    return this.lastRates;
  }

  /** Expose the marketplace listing to the API layer. */
  getMarketplaceCache(): CloreServer[] {
    return this.marketplace;
  }

  /** Current currency rates derived from the live marketplace. */
  getRatesForDashboard(): ReturnType<typeof deriveRates> {
    return this.lastRates;
  }

  /** Expose the latest pool snapshot. */
  getPoolSnapshot(): PoolSnapshot | null {
    return this.poolSnapshot;
  }

  /** Why the console did or did not rent a machine for client money. */
  getProvisionReason(): string | undefined {
    return this.lastProvisionReason;
  }

  /**
   * The live QUBIC-per-share rate for the running epoch.
   *
   * The pool publishes this in its VERIFIED tables, which it only fills while
   * its own upstream feed is healthy and zeroes when it is not. The console
   * remembers the last rate the pool published for the epoch, so a pool-side
   * outage leaves the earnings figure alone instead of dropping it back to a
   * carried-over epoch ratio that can be wrong by a factor of six.
   */
  getLiveReward(
    epoch: number | undefined,
    type: 'SOLO' | 'PPLNS',
  ): LiveReward | undefined {
    return liveRewardFor(this.poolSnapshot ?? undefined, readState(), epoch, type);
  }

  /** Record the live rates the pool is publishing, so an outage does not lose them. */
  private rememberLiveRewards(): void {
    const pool = this.poolSnapshot;
    if (!pool?.epoch) return;
    const now = Date.now();
    const updates: Record<string, LiveRewardEntry> = {};
    for (const type of ['SOLO', 'PPLNS'] as const) {
      const rate = JetskiClient.liveRewardRate(pool.verified[type]);
      if (rate === undefined) continue;
      updates[`${pool.epoch}:${type}`] = {
        epoch: pool.epoch,
        type,
        qubicPerSol: rate,
        updatedAt: now,
      };
    }
    if (Object.keys(updates).length === 0) return;
    mutateState((state) => {
      state.liveRewardRates = { ...state.liveRewardRates, ...updates };
    });
  }

  /**
   * Record what the pool says our whole wallet has earned in the running epoch.
   *
   * This is the figure that counts every machine that mined for solutions in
   * the epoch, including the ones that have since been cancelled. The pool
   * rebuilds its tables at every epoch rollover, so the console keeps the
   * last figure it saw for each epoch: the earnings banked in a finished
   * epoch are added to the running epoch's rather than vanishing with it.
   *
   * The figure is only kept when the pool publishes one. The pool zeroes its
   * VERIFIED tables when its own upstream feed breaks, and a zero would look
   * like a wallet that had earned nothing.
   */
  private rememberPoolWalletGains(): void {
    const pool = this.poolSnapshot;
    if (!pool?.epoch) return;
    const wallet = readState().settings.qubicWallet;
    if (!wallet) return;
    const estimate = JetskiClient.readWalletEstimate(pool.verified, wallet);
    if (!estimate || !(estimate.estimatedGains > 0)) return;

    const key = String(pool.epoch);
    const previous = readState().poolWalletGains?.[key];
    // Only write when the figure moved. The pool credits in chunks, so most
    // cycles bring the same number and there is no reason to rewrite the
    // state for it.
    if (
      previous &&
      previous.epoch === pool.epoch &&
      previous.gainsUsd === estimate.estimatedGains &&
      previous.qubic === estimate.estimatedQus
    ) {
      return;
    }

    mutateState((state) => {
      state.poolWalletGains = {
        ...state.poolWalletGains,
        [key]: {
          epoch: pool.epoch as number,
          gainsUsd: estimate.estimatedGains,
          qubic: estimate.estimatedQus,
          updatedAt: Date.now(),
        },
      };
    });
  }
}

/**
 * The engine singleton.
 *
 * It lives on `globalThis` because Next.js compiles `instrumentation.js` and
 * the API routes into separate bundles. With a plain module-level export
 * each bundle would get its own engine: the one started by the
 * instrumentation hook would poll and write results, while the one the API
 * routes import would sit idle and report nothing. Keying the instance off
 * `globalThis` guarantees one engine per process.
 */
type GlobalWithEngine = typeof globalThis & {
  __qrcEngine?: MonitoringEngine;
};

const globalEngine = globalThis as GlobalWithEngine;

export const engine = (globalEngine.__qrcEngine ??= new MonitoringEngine());

/**
 * Make sure the monitoring loop is running.
 *
 * `instrumentation.ts` starts the engine when the server boots. This is a
 * safety net for the cases where that hook does not run - a custom server,
 * a test harness, or a future Next.js version that changes when it fires.
 * `start()` is idempotent, so calling it from several places is harmless.
 */
export function ensureEngineStarted(): void {
  engine.start();
}

export { UNPROFITABLE_STREAK_LIMIT, deriveRates, toUsd, containerNameFor, detectEnvironment, JETSKI_POOL_KEYS };
