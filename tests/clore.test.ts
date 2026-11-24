import { describe, expect, it } from 'vitest';

import { CloreClient, epochMs, extractSshEndpoint, usdPricePerDay, usdSpotPricePerDay } from '@/lib/clore/client';
import { CloreError } from '@/lib/clore/client';

describe('clore client', () => {
  it('refuses authenticated endpoints without a token', async () => {
    const client = new CloreClient(null);
    expect(client.hasToken).toBe(false);
    await expect(client.getMyOrders()).rejects.toBeInstanceOf(CloreError);
    await expect(client.getWallets()).rejects.toBeInstanceOf(CloreError);
  });

  it('sends the token in the "auth" header, not as a bearer token', async () => {
    const originalFetch = globalThis.fetch;
    const captured: { headers: Headers | null; url: string } = { headers: null, url: '' };

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      captured.url = String(input);
      captured.headers = new Headers(init?.headers);
      return new Response(JSON.stringify({ code: 0, orders: [] }), {
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const client = new CloreClient('my-token');
      await client.getMyOrders();
      expect(captured.headers?.get('auth')).toBe('my-token');
      expect(captured.headers?.get('authorization')).toBeNull();
      expect(captured.url).toContain('/v1/my_orders');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('sends no auth header for the public marketplace', async () => {
    const originalFetch = globalThis.fetch;
    const captured: { headers: Headers | null } = { headers: null };

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      captured.headers = new Headers(init?.headers);
      return new Response(JSON.stringify({ code: 0, servers: [] }), {
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    try {
      const client = new CloreClient('my-token');
      await client.getMarketplace();
      expect(captured.headers?.get('auth')).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('turns a non-zero code into an error', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ code: 2, error: 'bad input' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;

    try {
      const client = new CloreClient('token');
      await expect(client.getMyOrders()).rejects.toThrow(/invalid input/i);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});

describe('ssh endpoint extraction', () => {
  it('reads the nested server shape', () => {
    const endpoint = extractSshEndpoint({
      server: { ip: '1.2.3.4', ssh_port: 22022, login: 'root', root_password: 'pw' },
    });
    expect(endpoint).toEqual({ host: '1.2.3.4', port: 22022, user: 'root', password: 'pw' });
  });

  it('reads the flat shape', () => {
    const endpoint = extractSshEndpoint({
      ip: '5.6.7.8',
      ssh_port: 22,
      ssh_password: 'secret',
    });
    expect(endpoint).toEqual({ host: '5.6.7.8', port: 22, user: 'root', password: 'secret' });
  });

  it('returns undefined when there is no usable address', () => {
    expect(extractSshEndpoint({})).toBeUndefined();
    expect(extractSshEndpoint(undefined)).toBeUndefined();
    expect(extractSshEndpoint({ ip: '1.2.3.4' })).toBeUndefined();
  });

  /**
   * The live `my_orders` payload carries the connection details in
   * `pub_cluster` (an array of proxy addresses) and `tcp_ports` (an array of
   * `"<container port>:<public port>"` strings). SSH connects to the public
   * port, not to 22.
   */
  it('reads the live order shape: pub_cluster array and mapped port array', () => {
    const endpoint = extractSshEndpoint({
      id: 2396482,
      pub_cluster: ['n1.us.clorecloud.net'],
      tcp_ports: ['22:1746', '8888:1747'],
    });
    expect(endpoint).toEqual({
      host: 'n1.us.clorecloud.net',
      port: 1746,
      user: 'root',
    });
  });

  it('accepts the object form of the port map', () => {
    const endpoint = extractSshEndpoint({
      pub_cluster: 'proxy.clore.ai',
      tcp_ports: { '22': 45678 },
    });
    expect(endpoint).toEqual({ host: 'proxy.clore.ai', port: 45678, user: 'root' });
  });

  it('ignores a mapped port that is not the SSH port', () => {
    const endpoint = extractSshEndpoint({
      pub_cluster: 'proxy.clore.ai',
      tcp_ports: ['8888:1747'],
    });
    expect(endpoint).toBeUndefined();
  });

  it('returns undefined while Clore has not published the address yet', () => {
    // The order exists and is online, but the container is still booting.
    expect(
      extractSshEndpoint({
        id: 2396482,
        si: 106377,
        online: true,
        autossh: true,
        ssh_auth: 'key',
      }),
    ).toBeUndefined();
  });
});

describe('price helpers', () => {
  const server = {
    id: 1,
    rented: false,
    specs: {},
    price: {
      on_demand: { 'USD-Blockchain': 3.6, 'CLORE-Blockchain': 2071.42 },
      spot: { 'USD-Blockchain': 1.6 },
    },
  };

  it('prefers the explicit USD field', () => {
    expect(
      usdPricePerDay({
        ...server,
        price: { ...server.price, usd: { on_demand_usd: 3.75 } },
      }),
    ).toBe(3.75);
  });

  it('falls back to the USD price book', () => {
    expect(usdPricePerDay(server)).toBe(3.6);
    expect(usdSpotPricePerDay(server)).toBe(1.6);
  });

  it('returns zero when there is no price at all', () => {
    expect(
      usdPricePerDay({ id: 2, rented: false, specs: {}, price: { on_demand: {}, spot: {} } }),
    ).toBe(0);
  });

  /**
   * Regression: a listing priced in CLORE-Blockchain carries no USD-Blockchain
   * entry at all. Reading only that field reported the machine as free, which
   * would hide the real cost from the operator.
   */
  it('prices a CLORE-only listing from its original USD value', () => {
    const clorePriced = {
      id: 3,
      rented: false,
      specs: {},
      price: {
        on_demand: { 'CLORE-Blockchain': 1506.75 },
        spot: { 'CLORE-Blockchain': 1325.94 },
        original_usd: { 'CLORE-Blockchain': { on_demand: 2.5, spot: 2.2 } },
        usd: { on_demand_usd: null, on_demand_clore: 2.499, spot: 0 },
      },
    };
    expect(usdPricePerDay(clorePriced)).toBeCloseTo(2.5, 5);
    expect(usdSpotPricePerDay(clorePriced)).toBeCloseTo(2.2, 5);
  });

  /**
   * Regression: `price.usd.spot` is a literal 0 in live responses even when
   * `price.spot['USD-Blockchain']` holds the real spot price. A zero must
   * never shadow a real price.
   */
  it('ignores a zero spot field when a real spot price exists', () => {
    const withZeroUsdSpot = {
      id: 4,
      rented: false,
      specs: {},
      price: {
        on_demand: { 'USD-Blockchain': 1.4 },
        spot: { 'USD-Blockchain': 1.25 },
        usd: { on_demand_usd: 1.4, spot: 0 },
      },
    };
    expect(usdSpotPricePerDay(withZeroUsdSpot)).toBeCloseTo(1.25, 5);
    expect(usdPricePerDay(withZeroUsdSpot)).toBeCloseTo(1.4, 5);
  });

  /**
   * Regression: a listing can be priced in bitcoin, in which case
   * `original_usd.bitcoin` holds the USD value of the day rate.
   */
  it('prices a bitcoin-only listing from its original USD value', () => {
    const bitcoinPriced = {
      id: 5,
      rented: false,
      specs: {},
      price: {
        on_demand: { bitcoin: 0.00017994 },
        spot: { bitcoin: 0.00017994 },
        original_usd: { bitcoin: { on_demand: 14, spot: 14 } },
        usd: { on_demand_btc: 14.0045, on_demand_usd: null, on_demand_clore: null, spot: 0 },
      },
    };
    expect(usdPricePerDay(bitcoinPriced)).toBeCloseTo(14, 5);
    expect(usdSpotPricePerDay(bitcoinPriced)).toBeCloseTo(14, 5);
  });
});

describe('clore timestamps', () => {
  /**
   * Regression: Clore reports `term_start` and `term_end` in seconds while
   * the console works in milliseconds. Without the conversion a rental's
   * term start reads as 1970, and the accrued cost of a $2.19/day rental
   * came out as $45,000.
   */
  it('converts a second-based timestamp to milliseconds', () => {
    expect(epochMs(1_793_752_347)).toBe(1_793_752_347_000);
  });

  it('leaves an already-converted timestamp alone', () => {
    expect(epochMs(1_793_752_347_000)).toBe(1_793_752_347_000);
  });

  it('passes through nothing rather than guessing', () => {
    expect(epochMs(undefined)).toBeUndefined();
    expect(epochMs(null)).toBeUndefined();
    expect(epochMs(0)).toBeUndefined();
    expect(epochMs(-5)).toBeUndefined();
  });
});
