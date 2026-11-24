import { CloreClient, epochMs, extractSshEndpoint, usdPricePerDay, usdSpotPricePerDay } from '../clore/client';
import { encryptSecret } from '../crypto';
import { assessMachineAvailability } from '../engine/rentGuard';
import { mutateState, pushEvent, readState } from '../store';
import { ensureSshPublicKey } from '../ssh/client';
import type { CloreOrder, CloreServer, RentalSession } from '../types';
import type { CreateRentalInput } from '../validation';
import { clearMarketplaceCache, fetchMarketplace } from './marketplace';
import { cloreClient, currentSettings, machineLabel } from './shared';
import { cancelExternalRental } from './provider-rental';

/**
 * Rental lifecycle: create a Clore order, and cancel one.
 *
 * The console never rents anything implicitly. Every path into
 * `createRental` requires `approved: true` in the request body, which the UI
 * only sends after the operator has seen the real cost and pressed the
 * approval button.
 */

/** How far the listed price may drift before the order is refused. */
const PRICE_TOLERANCE_USD = 0.05;
const PRICE_TOLERANCE_RATIO = 0.02;

export class RentalError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'RentalError';
    this.status = status;
  }
}

export interface CreateRentalResult {
  session: RentalSession;
  /** Raw fields Clore returned for the new order. */
  cloreResponse: Record<string, unknown>;
  message: string;
}

export async function createRental(
  input: CreateRentalInput,
): Promise<CreateRentalResult> {
  const clore = cloreClient();
  if (!clore) {
    throw new RentalError('Add your Clore API key in Settings before renting.', 401);
  }
  const settings = currentSettings();

  const servers = await fetchMarketplace(clore, { force: true });
  const server = servers.find((s) => s.id === input.serverId);
  if (!server) {
    throw new RentalError(`Machine ${input.serverId} is no longer listed.`, 404);
  }

  // Clore's own order list is what says whether this account holds the
  // machine. The listing's `rented` flag does not: it marks one of our own
  // live rentals as taken and keeps marking a machine we have just released
  // as taken, so it cannot be used to refuse an order.
  const existingOrders = await clore.getMyOrders();
  const liveOrder = existingOrders.find(
    (order) => order.si === input.serverId && !order.expired,
  );
  const availability = assessMachineAvailability({
    listedAsRented: Boolean(server.rented),
    liveOrder: liveOrder ? { id: liveOrder.id } : undefined,
  });
  if (!availability.allowed) {
    throw new RentalError(availability.message, availability.status);
  }
  if (availability.note) {
    pushEvent({ severity: 'info', scope: 'clore', message: availability.note });
  }

  // Guard against a price change between viewing the listing and approving.
  const listingUsd =
    input.type === 'spot' ? usdSpotPricePerDay(server) : usdPricePerDay(server);
  if (typeof input.expectedPriceUsd === 'number') {
    const drift = Math.abs(listingUsd - input.expectedPriceUsd);
    const tolerance = Math.max(
      PRICE_TOLERANCE_USD,
      input.expectedPriceUsd * PRICE_TOLERANCE_RATIO,
    );
    if (drift > tolerance) {
      throw new RentalError(
        `The price changed from $${input.expectedPriceUsd.toFixed(2)} to $${listingUsd.toFixed(2)} per day. Review the new price and approve again.`,
        409,
      );
    }
  }

  // Give the machine our own SSH key so we never handle a password.
  const publicKey = ensureSshPublicKey();

  const spotPrice =
    input.type === 'spot'
      ? (input.spotPrice ?? usdSpotPricePerDay(server))
      : undefined;

  // Guard against a double rental. If this account already holds a live order
  // for the same machine, the operator is looking at a stale listing and a
  // second order would cost real money for nothing.
  //
  // Clore's create_order answers with `{"code": 0}` and nothing else. The
  // order id is not in that response - it only shows up in `my_orders` a
  // moment later, along with the SSH coordinates once the container has
  // booted. Snapshot the orders we already know about so the new one can be
  // told apart from them.
  const knownOrderIds = new Set(existingOrders.map((order) => order.id));

  let response: Record<string, unknown>;
  try {
    response = await clore.createOrder({
      rentingServer: input.serverId,
      image: input.image ?? settings.image,
      currency: settings.currency,
      type: input.type,
      spotPrice,
      sshKey: publicKey,
      // Clore only publishes a mapped port for ports that were requested, and
      // without a mapped port 22 the rental cannot be reached at all.
      ports: { '22': 'tcp' },
      // Let Clore enforce the price the operator approved: if the host
      // changes it, the order simply does not start.
      requiredPrice: input.type === 'on-demand' ? input.expectedPriceUsd : undefined,
    });
  } catch (error) {
    pushEvent({
      severity: 'error',
      scope: 'clore',
      message: `Could not rent machine ${input.serverId}: ${(error as Error).message}`,
    });
    throw error;
  }

  const created = await waitForCreatedOrder(
    clore,
    input.serverId,
    knownOrderIds,
    CREATED_ORDER_TIMEOUT_MS,
  );

  if (!created) {
    // The order was accepted but has not been listed yet. Do not invite a
    // retry: that would create a second rental.
    pushEvent({
      severity: 'warn',
      scope: 'clore',
      message: `Order for machine ${input.serverId} was submitted to Clore but has not been listed yet. The console will pick it up on the next poll - do not submit it again.`,
    });
    throw new RentalError(
      'The order was submitted to Clore but has not appeared in your order list yet. The console will pick it up automatically - do not rent this machine again.',
      502,
    );
  }

  const orderId = created.id;
  const ssh = extractSshEndpoint(created as unknown as Record<string, unknown>);

  if (!ssh) {
    pushEvent({
      severity: 'info',
      scope: 'clore',
      message: `Order ${orderId} created. Waiting for Clore to assign the SSH address.`,
      orderId,
    });
  }

  const session: RentalSession = {
    id: orderId,
    serverId: input.serverId,
    status: 'pending',
    label: machineLabel(server.specs ?? {}),
    type: input.type,
    currency: created.currency ?? settings.currency,
    pricePerDay: numberOrUndefined(created.price) ?? priceInCurrency(server, input.type),
    pricePerDayUsd: listingUsd,
    creationFee: numberOrUndefined(created.creation_fee),
    creationFeeUsd: undefined,
    spend: numberOrUndefined(created.spend) ?? 0,
    spentUsd: 0,
    image: created.image ?? settings.image,
    specs: created.specs ?? server.specs,
    createdAt: Date.now(),
    termStart: epochMs(created.term_start),
    termEnd: epochMs(created.term_end),
    ssh,
    confirmedByClore: true,
    notes: input.type === 'spot' ? 'Spot order' : 'On-demand order',
  };

  mutateState((state) => {
    state.sessions.push(session);
  });
  clearMarketplaceCache();

  pushEvent({
    severity: 'success',
    scope: 'clore',
    message: ssh
      ? `Order ${orderId} created for machine ${input.serverId} at $${listingUsd.toFixed(2)}/day. SSH: ${ssh.host}:${ssh.port}`
      : `Order ${orderId} created for machine ${input.serverId} at $${listingUsd.toFixed(2)}/day. Waiting for Clore to assign the SSH address.`,
    orderId,
  });

  return {
    session,
    cloreResponse: { ...response, order: created },
    message: ssh
      ? `Order ${orderId} is live at ${ssh.host}:${ssh.port}.`
      : `Order ${orderId} was submitted. The SSH address is assigned as soon as the machine finishes booting.`,
  };
}

/** How long to wait for a freshly created order to show up in `my_orders`. */
const CREATED_ORDER_TIMEOUT_MS = 60_000;

/**
 * Wait for the order created for `serverId` to appear in the account's order
 * list.
 *
 * `create_order` returns only `{"code": 0}`, so this is the only way to learn
 * the order id. The new order is the one for this server whose id was not in
 * the account before the order was placed.
 */
async function waitForCreatedOrder(
  clore: CloreClient,
  serverId: number,
  knownOrderIds: Set<number>,
  timeoutMs: number,
): Promise<CloreOrder | undefined> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let orders: CloreOrder[];
    try {
      orders = await clore.getMyOrders();
    } catch {
      orders = [];
    }
    const match = orders.find(
      (order) => order.si === serverId && !knownOrderIds.has(order.id),
    );
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  return undefined;
}

function priceInCurrency(server: CloreServer, type: 'on-demand' | 'spot'): number {
  const book = type === 'spot' ? server.price?.spot : server.price?.on_demand;
  const value = book?.['USD-Blockchain'];
  return typeof value === 'number' ? value : usdPricePerDay(server);
}

function numberOrUndefined(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/* ------------------------------------------------------------------ */
/* Cancellation                                                          */
/* ------------------------------------------------------------------ */

export interface CancelRentalResult {
  message: string;
  minerStopped: boolean;
}

export async function cancelRental(input: {
  orderId: number;
  reason?: string;
  stopMinerFirst: boolean;
}): Promise<CancelRentalResult> {
  const state = readState();
  const session = state.sessions.find((s) => s.id === input.orderId);
  if (!session) {
    throw new RentalError(`Order ${input.orderId} is not tracked by this console.`, 404);
  }
  if (session.status === 'cancelled' || session.status === 'expired') {
    throw new RentalError(`Order ${input.orderId} is already ${session.status}.`, 409);
  }

  const external = session.provider && session.provider !== 'clore';
  const clore = cloreClient();
  if (!external && !clore) {
    throw new RentalError('Add your Clore API key in Settings before cancelling.', 401);
  }

  // Stop the miner first so the machine stops working before it is released.
  let minerStopped = false;
  if (input.stopMinerFirst) {
    const worker = state.workers.find((w) => w.orderId === input.orderId);
    if (worker && session.ssh) {
      const { engine } = await import('../engine');
      await engine.stopWorkerRemote(session, worker);
      minerStopped = true;
    }
  }

  try {
    if (external) {
      await cancelExternalRental(session);
    } else {
      await clore!.cancelOrder(
        input.orderId,
        input.reason ?? 'Cancelled from the Qubic Rental Console.',
      );
    }
  } catch (error) {
    pushEvent({
      severity: 'error',
      scope: 'clore',
      message: `Could not cancel order ${input.orderId}: ${(error as Error).message}`,
      orderId: input.orderId,
    });
    throw error;
  }

  mutateState((s) => {
    const target = s.sessions.find((x) => x.id === input.orderId);
    if (target) {
      target.status = 'cancelled';
      target.cancelledAt = Date.now();
      target.cancelReason = input.reason ?? 'Cancelled by the operator';
    }
    for (const worker of s.workers) {
      if (worker.orderId === input.orderId && worker.status === 'running') {
        worker.status = 'stopped';
        worker.activityConfirmed = false;
      }
    }
  });

  pushEvent({
    severity: 'success',
    scope: 'clore',
    message: `Order ${input.orderId} cancelled.`,
    orderId: input.orderId,
  });

  return {
    message: `Order ${input.orderId} cancelled.`,
    minerStopped,
  };
}

/* ------------------------------------------------------------------ */
/* Credentials                                                           */
/* ------------------------------------------------------------------ */

/** Store the API token encrypted. */
export function storeApiKey(apiKey: string): void {
  mutateState((state) => {
    state.settings.cloreApiKey = encryptSecret(apiKey);
    state.settings.updatedAt = Date.now();
  });
}

/** Verify a token against Clore before saving it. */
export async function verifyApiKey(apiKey: string): Promise<{ ok: boolean; message: string }> {
  const client = new CloreClient(apiKey);
  try {
    const wallets = await client.getWallets();
    return {
      ok: true,
      message: `Token accepted. ${wallets.length} wallet(s) on the account.`,
    };
  } catch (error) {
    return { ok: false, message: (error as Error).message };
  }
}
