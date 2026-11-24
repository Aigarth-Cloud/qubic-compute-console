import {
  CLORE_API_BASE,
  CLORE_CODE,
  CLORE_MARKETPLACE_TIMEOUT_MS,
  CLORE_MAX_RETRIES,
  CLORE_MIN_REQUEST_SPACING_MS,
  CLORE_REQUEST_TIMEOUT_MS,
} from '../config';
import type {
  CloreOrder,
  CloreServer,
  SshEndpoint,
} from '../types';

/**
 * Client for the Clore.ai REST API.
 *
 * Verified behaviour (see docs/INTEGRATIONS.md):
 *  - Authentication is a plain `auth: <token>` header, *not* `Authorization:
 *    Bearer`. `GET /v1/marketplace` happens to work unauthenticated, but
 *    `/v1/my_orders`, `/v1/wallets` and `/v1/create_order` require the header.
 *  - Every response carries an integer `code`. `0` means success; the payload
 *    is only trustworthy when `code === 0`.
 *  - The service is limited to roughly one request per second. A too-fast
 *    request comes back as `{"code":3}`, which is the same body used for an
 *    invalid token - so bursts are throttled client-side.
 */

/** Thrown for any non-zero Clore status code or transport failure. */
export class CloreError extends Error {
  readonly code: number;
  readonly status: number;
  readonly path: string;

  constructor(message: string, opts: { code?: number; status?: number; path?: string } = {}) {
    super(message);
    this.name = 'CloreError';
    this.code = opts.code ?? -1;
    this.status = opts.status ?? 0;
    this.path = opts.path ?? '';
  }
}

const CODE_MESSAGES: Record<number, string> = {
  [CLORE_CODE.DATABASE_ERROR]: 'Clore reported a database error.',
  [CLORE_CODE.INVALID_INPUT]: 'Clore rejected the request as invalid input.',
  [CLORE_CODE.INVALID_TOKEN]: 'Clore rejected the API token.',
  [CLORE_CODE.INVALID_ENDPOINT]: 'Unknown Clore endpoint.',
  [CLORE_CODE.RATE_LIMIT]: 'Clore rate limit reached (1 request per second).',
  [CLORE_CODE.SPECIFIED_ERROR]: 'Clore returned a specified error.',
};

function describeCode(code: number): string {
  return CODE_MESSAGES[code] ?? `Clore returned status code ${code}.`;
}

/* ------------------------------------------------------------------ */
/* Global throttle                                                      */
/* ------------------------------------------------------------------ */

let lastRequestAt = 0;
let throttleChain: Promise<unknown> = Promise.resolve();

/**
 * Serialise requests and keep at least `spacing` ms between them.
 * The chain guarantees ordering, so the spacing check is race-free.
 */
function throttle<T>(task: () => Promise<T>, spacing: number): Promise<T> {
  const run = throttleChain.then(async () => {
    const wait = spacing - (Date.now() - lastRequestAt);
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    return task();
  });
  // Keep the chain alive even when a request rejects.
  throttleChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run as Promise<T>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------------------------------------------ */
/* Client                                                               */
/* ------------------------------------------------------------------ */

export interface CloreRequestOptions {
  query?: Record<string, string | number | boolean | undefined>;
  body?: unknown;
  /** Endpoints that require the `auth` header. */
  auth?: boolean;
  /** Override the minimum spacing (used by bulk reads). */
  spacingMs?: number;
  signal?: AbortSignal;
  /**
   * Override the request timeout.
   *
   * The marketplace is a ~3.7 MB download, which can take longer than the
   * default budget on a slow link - and it is fetched more than once when
   * the app has just started.
   */
  timeoutMs?: number;
}

interface CloreEnvelope {
  code: number;
  error?: string;
  [k: string]: unknown;
}

export class CloreClient {
  constructor(private readonly apiKey: string | null) {}

  get hasToken(): boolean {
    return Boolean(this.apiKey && this.apiKey.trim().length > 0);
  }

  private headers(options: CloreRequestOptions): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'qubic-rental-console/1.0',
    };
    if (options.auth !== false && this.hasToken) {
      headers.auth = this.apiKey as string;
    }
    return headers;
  }

  /** Build `path?query` from a path and a query bag. */
  private withQuery(path: string, query?: CloreRequestOptions['query']): string {
    if (!query) return path;
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined) continue;
      params.set(key, String(value));
    }
    const qs = params.toString();
    return qs ? `${path}?${qs}` : path;
  }

  /**
   * Perform one API call with retry/backoff.
   * Retries transport errors and transient codes; surfaces everything else.
   */
  async request<T>(
    method: 'GET' | 'POST',
    path: string,
    options: CloreRequestOptions = {},
  ): Promise<T> {
    const spacing = options.spacingMs ?? CLORE_MIN_REQUEST_SPACING_MS;
    let lastError: CloreError | null = null;

    for (let attempt = 0; attempt <= CLORE_MAX_RETRIES; attempt += 1) {
      try {
        return await throttle(
          () => this.performRequest<T>(method, path, options),
          spacing,
        );
      } catch (error) {
        if (!(error instanceof CloreError)) throw error;
        lastError = error;

        // 401/403 with a code body means the token is wrong: fatal.
        if (error.code === CLORE_CODE.INVALID_TOKEN && error.status === 401) {
          // A too-fast authenticated call also surfaces as code 3. Give it
          // one more chance after a pause before declaring the token invalid.
          if (attempt < 1) {
            await sleep(1500);
            continue;
          }
          throw error;
        }

        const transient =
          error.status === 0 ||
          error.status === 429 ||
          error.status >= 500 ||
          error.code === CLORE_CODE.RATE_LIMIT ||
          error.code === CLORE_CODE.DATABASE_ERROR ||
          (error.code === CLORE_CODE.INVALID_TOKEN && error.status === 200);

        if (!transient || attempt === CLORE_MAX_RETRIES) throw error;

        await sleep(Math.min(1000 * 2 ** attempt, 8000));
      }
    }

    throw lastError ?? new CloreError('Clore request failed.');
  }

  private async performRequest<T>(
    method: 'GET' | 'POST',
    path: string,
    options: CloreRequestOptions,
  ): Promise<T> {
    const url = `${CLORE_API_BASE}${this.withQuery(path, options.query)}`;
    const timeout = AbortSignal.timeout(options.timeoutMs ?? CLORE_REQUEST_TIMEOUT_MS);

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers: this.headers(options),
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: options.signal ?? timeout,
      });
    } catch (error) {
      if ((error as Error)?.name === 'TimeoutError') {
        throw new CloreError(`Clore request to ${path} timed out.`, { path });
      }
      throw new CloreError(
        `Could not reach Clore (${(error as Error)?.message ?? 'network error'}).`,
        { path, status: 0 },
      );
    }

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      throw new CloreError(
        `Clore returned a non-JSON response (HTTP ${response.status}).`,
        { status: response.status, path },
      );
    }

    const envelope = parsed as CloreEnvelope;

    if (!response.ok) {
      const code = typeof envelope.code === 'number' ? envelope.code : -1;
      throw new CloreError(
        `Clore request failed (HTTP ${response.status}): ${describeCode(code)}`,
        { code, status: response.status, path },
      );
    }

    if (typeof envelope.code === 'number' && envelope.code !== CLORE_CODE.NORMAL) {
      const detail =
        typeof envelope.error === 'string' && envelope.error
          ? ` ${envelope.error}`
          : '';
      throw new CloreError(`${describeCode(envelope.code)}${detail}`, {
        code: envelope.code,
        status: response.status,
        path,
      });
    }

    return parsed as T;
  }

  /* -------------------------------------------------------------- */
  /* Endpoints                                                        */
  /* -------------------------------------------------------------- */

  /** Public listing of rentable machines. */
  async getMarketplace(options: { signal?: AbortSignal } = {}): Promise<CloreServer[]> {
    const body = await this.request<{ code: number; servers?: CloreServer[] }>(
      'GET',
      '/marketplace',
      { auth: false, signal: options.signal, timeoutMs: CLORE_MARKETPLACE_TIMEOUT_MS },
    );
    return body.servers ?? [];
  }

  /** Spot offers. Same shape as the marketplace listing. */
  async getSpotMarketplace(
    options: { signal?: AbortSignal } = {},
  ): Promise<CloreServer[]> {
    const body = await this.request<{ code: number; servers?: CloreServer[] }>(
      'GET',
      '/spot_marketplace',
      { auth: false, signal: options.signal },
    );
    return body.servers ?? [];
  }

  /** Orders owned by the authenticated account. */
  async getMyOrders(
    options: { returnCompleted?: boolean; signal?: AbortSignal } = {},
  ): Promise<CloreOrder[]> {
    this.requireToken();
    const body = await this.request<{ code: number; orders?: CloreOrder[] }>(
      'GET',
      '/my_orders',
      {
        auth: true,
        query: { return_completed: options.returnCompleted ? 'true' : undefined },
        signal: options.signal,
      },
    );
    return body.orders ?? [];
  }

  /** Wallets and balances attached to the account. */
  async getWallets(options: { signal?: AbortSignal } = {}): Promise<
    Array<{ name: string; deposit: string; balance: number; withdrawal_fee?: number }>
  > {
    this.requireToken();
    const body = await this.request<{ code: number; wallets?: unknown[] }>(
      'GET',
      '/wallets',
      { auth: true, signal: options.signal },
    );
    const wallets = Array.isArray(body.wallets) ? body.wallets : [];
    return wallets as Array<{
      name: string;
      deposit: string;
      balance: number;
      withdrawal_fee?: number;
    }>;
  }

  /** Renter fee schedule. */
  async getRenterFees(options: { signal?: AbortSignal } = {}): Promise<unknown> {
    this.requireToken();
    return this.request<Record<string, unknown>>('GET', '/renter_fees', {
      auth: true,
      signal: options.signal,
    });
  }

  /**
   * Create an on-demand order.
   *
   * Clore answers this with `{"code": 0}` and nothing else - no order id, no
   * SSH coordinates. Both arrive later in `my_orders`, once the rented
   * container has booted: the id straight away, the public address and the
   * mapped port a minute or two later. Callers must therefore look the order
   * up in `my_orders` rather than expect them in this response.
   */
  async createOrder(params: {
    rentingServer: number;
    image: string;
    currency: string;
    type?: 'on-demand' | 'spot';
    spotPrice?: number;
    sshPassword?: string;
    sshKey?: string;
    /**
     * Port forwarding, e.g. `{ "22": "tcp" }`.
     *
     * This is not optional for SSH: without port 22 mapped to TCP, Clore
     * publishes no mapped port and the rental cannot be reached at all. The
     * public SSH port is the mapped one, not 22.
     */
    ports?: Record<string, string>;
    requiredPrice?: number;
    gpuCount?: number;
    gpuIndices?: number[];
    command?: string;
  }): Promise<Record<string, unknown>> {
    this.requireToken();
    const body: Record<string, unknown> = {
      renting_server: params.rentingServer,
      image: params.image,
      currency: params.currency,
      type: params.type ?? 'on-demand',
    };
    if (params.spotPrice !== undefined) body.spotprice = params.spotPrice;
    if (params.sshPassword) body.ssh_password = params.sshPassword;
    if (params.sshKey) {
      body.ssh_key = params.sshKey;
      // Without Clore's own entrypoint the image's default command runs and
      // the SSH key is never installed, so the rental would be unreachable.
      body.autossh_entrypoint = true;
    }
    if (params.ports) body.ports = params.ports;
    if (params.requiredPrice !== undefined) body.required_price = params.requiredPrice;
    if (params.gpuCount !== undefined) body.gpu_count = params.gpuCount;
    if (params.gpuIndices?.length) body.gpu_indices = params.gpuIndices;
    if (params.command) body.command = params.command;

    return this.request<Record<string, unknown>>('POST', '/create_order', {
      auth: true,
      body,
    });
  }

  /** Cancel an active order or spot offer. */
  async cancelOrder(orderId: number, issue?: string): Promise<void> {
    this.requireToken();
    const body: Record<string, unknown> = { id: orderId };
    if (issue) body.issue = issue.slice(0, 2048);
    await this.request('POST', '/cancel_order', { auth: true, body });
  }

  private requireToken(): void {
    if (!this.hasToken) {
      throw new CloreError(
        'No Clore API token configured. Add it in Settings to use this action.',
        { code: CLORE_CODE.INVALID_TOKEN },
      );
    }
  }
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

/**
 * Clore reports timestamps in seconds; the console works in milliseconds.
 *
 * Without this conversion a rental's term start reads as a date in 1970, and
 * every duration and cost derived from it comes out astronomically large -
 * a $2.19/day rental showed up as $45,000 of spend.
 */
export function epochMs(value: number | undefined | null): number | undefined {
  if (value === undefined || value === null) return undefined;
  if (!Number.isFinite(value) || value <= 0) return undefined;
  // A millisecond timestamp today is ~1.8e12; a second-based one is ~1.8e9.
  return value < 1e11 ? value * 1000 : value;
}

/**
 * Pull SSH coordinates out of a Clore order.
 *
 * The live `my_orders` payload puts the connection details in two fields:
 *
 *   - `pub_cluster` - the public proxy address, as an array
 *   - `tcp_ports`   - the forwarded ports, as `"<container>:<public>"` entries
 *
 * Both are absent until the rented container has booted and the tunnel is
 * up, which is why the console treats a missing endpoint as "not ready yet"
 * rather than as a failure.
 */
export function extractSshEndpoint(
  source: Record<string, unknown> | undefined,
): SshEndpoint | undefined {
  if (!source) return undefined;

  const nested = (source.server ?? {}) as Record<string, unknown>;

  const host = firstString(
    nested.ip ?? source.ip ?? source.host ?? source.pub_cluster,
  );
  const forwardedPort = sshPortFromMap(
    source.tcp_ports ?? nested.tcp_ports,
  );

  const port = Number(
    nested.ssh_port ??
      source.ssh_port ??
      forwardedPort ??
      source.port ??
      0,
  );
  const user = (nested.login ?? source.login ?? source.user ?? 'root') as string;
  const password = (nested.root_password ??
    source.root_password ??
    source.ssh_password) as string | undefined;

  if (!host || !Number.isFinite(port) || port <= 0) return undefined;

  return {
    host: String(host),
    port,
    user: String(user),
    ...(password ? { password: String(password) } : {}),
  };
}

/** First usable string from a value that may be a string or an array. */
function firstString(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (Array.isArray(value)) {
    for (const entry of value) {
      if (typeof entry === 'string' && entry.trim()) return entry.trim();
    }
  }
  return undefined;
}

/**
 * Find the public port that container port 22 was forwarded to.
 *
 * The live API sends `tcp_ports` as an array of `"<container>:<public>"`
 * strings, e.g. `["22:1746"]`. Older shapes used an object map.
 */
function sshPortFromMap(value: unknown): number | undefined {
  const entries: Array<[string, string]> = [];

  if (Array.isArray(value)) {
    for (const raw of value) {
      if (typeof raw !== 'string') continue;
      const [container, mapped] = raw.split(':');
      if (container && mapped) entries.push([container.trim(), mapped.trim()]);
    }
  } else if (typeof value === 'string') {
    const [container, mapped] = value.split(':');
    if (container && mapped) entries.push([container.trim(), mapped.trim()]);
  } else if (value && typeof value === 'object') {
    for (const [container, mapped] of Object.entries(
      value as Record<string, string | number>,
    )) {
      entries.push([container, String(mapped)]);
    }
  }

  for (const [container, mapped] of entries) {
    if (container !== '22') continue;
    const parsed = Number(mapped);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

/**
 * A usable price must be a positive finite number.
 *
 * Clore's price book mixes "absent" and "zero" freely: a listing priced in
 * CLORE has no `USD-Blockchain` entry at all, and `price.usd.spot` is a
 * literal `0` even when `price.spot['USD-Blockchain']` holds a real number.
 * Treating either as a price would report a machine as free.
 */
function positivePrice(value: unknown): number | undefined {
  if (typeof value !== 'number') return undefined;
  if (!Number.isFinite(value) || value <= 0) return undefined;
  return value;
}

/**
 * The USD value of a listing's own price, whatever currency it is priced in.
 *
 * `original_usd` maps the listing's currency to the USD amount it represents,
 * so it is the one field that works for a CLORE-priced or bitcoin-priced
 * listing as well as a USD-priced one.
 */
function originalUsdPrice(
  book: Record<string, { on_demand: number; spot: number }> | undefined,
  field: 'on_demand' | 'spot',
): number | undefined {
  if (!book) return undefined;
  for (const entry of Object.values(book)) {
    const value = positivePrice(entry?.[field]);
    if (value !== undefined) return value;
  }
  return undefined;
}

/**
 * USD price per day for a listing.
 *
 * Clore prices a listing in exactly one currency. Some owners price in
 * CLORE-Blockchain or in bitcoin, and those listings carry no
 * `USD-Blockchain` entry at all - reading only that field reported the
 * machine as free, which would hide the real cost from the operator and make
 * the price-drift check pass for the wrong reason.
 */
export function usdPricePerDay(server: CloreServer): number {
  return (
    positivePrice(server.price?.usd?.on_demand_usd) ??
    positivePrice(server.price?.on_demand?.['USD-Blockchain']) ??
    originalUsdPrice(server.price?.original_usd, 'on_demand') ??
    positivePrice(server.price?.usd?.on_demand_clore) ??
    positivePrice(server.price?.usd?.on_demand_btc) ??
    0
  );
}

/** Spot (pay-per-use) price per day in USD for a listing. */
export function usdSpotPricePerDay(server: CloreServer): number {
  return (
    positivePrice(server.price?.spot?.['USD-Blockchain']) ??
    originalUsdPrice(server.price?.original_usd, 'spot') ??
    positivePrice(server.price?.usd?.spot) ??
    0
  );
}
