import { describe, expect, it } from 'vitest';

import { CloreClient, usdPricePerDay } from '@/lib/clore/client';
import { JetskiClient } from '@/lib/jetski/client';
import { deriveRates } from '@/lib/profitability';
import { filterMarketplace } from '@/lib/services/marketplace';
import { marketplaceQuerySchema } from '@/lib/validation';

/**
 * Live smoke tests.
 *
 * These call the real Clore and Jetski services. They are skipped unless
 * QRC_LIVE_TESTS=1 is set, so `npm test` stays hermetic:
 *
 *     QRC_LIVE_TESTS=1 npm test
 *
 * Nothing here spends money or creates an order - it only reads public data
 * and the public marketplace listing.
 */

const live = process.env.QRC_LIVE_TESTS === '1';

describe.skipIf(!live)('live integrations', () => {
  it('reads the Clore marketplace and extracts real prices', async () => {
    const client = new CloreClient(null);
    const servers = await client.getMarketplace();

    expect(servers.length).toBeGreaterThan(100);

    const priced = servers.filter((server) => usdPricePerDay(server) > 0);
    expect(priced.length).toBeGreaterThan(100);

    // The listing must expose the fields the UI depends on.
    const sample = priced[0];
    expect(typeof sample.id).toBe('number');
    expect(sample.specs).toBeDefined();
    expect(sample.price.on_demand['USD-Blockchain']).toBeGreaterThan(0);
  }, 60_000);

  it('filters the marketplace the way the UI does', async () => {
    const client = new CloreClient(null);
    const servers = await client.getMarketplace();

    const query = marketplaceQuerySchema.parse({
      availableOnly: 'true',
      maxPrice: '5',
      limit: '20',
      sort: 'price-asc',
    });

    const result = filterMarketplace(servers, query);
    expect(result.entries.length).toBeLessThanOrEqual(20);

    for (const entry of result.entries) {
      expect(entry.rented).toBe(false);
      expect(entry.onDemandUsdPerDay).toBeLessThanOrEqual(5);
    }

    // Prices must be in ascending order.
    const prices = result.entries.map((entry) => entry.onDemandUsdPerDay);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
  }, 60_000);

  it('derives usable currency rates from the live price book', async () => {
    const client = new CloreClient(null);
    const servers = await client.getMarketplace();
    const withUsd = servers.find((server) => server.price?.on_demand?.['USD-Blockchain']);
    expect(withUsd).toBeDefined();

    const rates = deriveRates(withUsd!.price);
    expect(rates.usdPerUnit['USD-Blockchain']).toBe(1);
    if (withUsd!.price.on_demand['CLORE-Blockchain']) {
      expect(rates.usdPerUnit['CLORE-Blockchain']).toBeGreaterThan(0);
    }
  }, 60_000);

  it('reads the Jetski pool snapshot, price and epoch', async () => {
    const jetski = new JetskiClient();
    const snapshot = await jetski.getPoolSnapshot();

    expect(snapshot.epoch).toBeGreaterThan(0);
    expect(snapshot.qubicPriceUsd).toBeGreaterThan(0);

    const pools = Object.keys(snapshot.pools);
    expect(pools.length).toBeGreaterThan(0);

    const pplns = snapshot.pools.PPLNSPOOL;
    expect(pplns).toBeDefined();
    expect(pplns.miners.length).toBeGreaterThan(0);

    const miner = pplns.miners[0];
    expect(typeof miner.alias).toBe('string');
    expect(typeof miner.sol).toBe('number');
  }, 60_000);

  it('reads a live wallet rig file and parses activity', async () => {
    const jetski = new JetskiClient();
    const snapshot = await jetski.getPoolSnapshot();
    const sample = snapshot.pools.PPLNSPOOL.miners.find((miner) => miner.wallet);
    expect(sample).toBeDefined();

    const file = await jetski.getRigFile(sample!.wallet!);
    expect(file.rigs).toBeDefined();

    const keys = Object.keys(file.rigs ?? {});
    expect(keys.length).toBeGreaterThan(0);
    // Pool keys are "<alias>|<MODE>".
    expect(keys.some((key) => key.includes('|'))).toBe(true);

    const alias = keys[0].split('|')[0];
    const activity = JetskiClient.readRigActivity(file, alias, 'pplns');
    expect(activity).toBeDefined();
    expect(activity?.points.length).toBeGreaterThan(0);
  }, 90_000);

  it('reads the pool live QUBIC-per-share rate for the running epoch', async () => {
    const jetski = new JetskiClient();
    const snapshot = await jetski.getPoolSnapshot();

    const verified = snapshot.verified.PPLNS;
    expect(verified).toBeDefined();

    // The pool zeroes its VERIFIED tables while its own upstream feed is
    // broken, so there is genuinely nothing to read during an outage.
    if (!verified!.subUsers.length) {
      expect(snapshot.verified.PPLNS?.totalEstimatedQus ?? 0).toBe(0);
      return;
    }

    const rate = JetskiClient.liveRewardRate(verified);
    expect(rate).toBeGreaterThan(0);
    // The rate is a QUBIC amount, not a raw count.
    expect(rate!).toBeGreaterThan(10);

    // Every wallet is valued at the same rate, so the spread is zero.
    const rates = verified!.subUsers
      .filter((user) => user.countedSolutions && user.countedSolutions > 0)
      .map((user) => user.estimatedQus! / user.countedSolutions!);
    expect(rates.length).toBeGreaterThan(0);
    const spread = Math.max(...rates) - Math.min(...rates);
    expect(spread).toBeLessThan(0.01);
  }, 60_000);
});
