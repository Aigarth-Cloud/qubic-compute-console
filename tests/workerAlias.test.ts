import { describe, expect, it } from 'vitest';

import { buildAlias, resolveWorkerAlias } from '@/lib/services/miner';

describe('worker alias resolution', () => {
  /**
   * A Clore container can be recreated while the rental stays live. When that
   * happens the miner has to be deployed again, and the pool knows the rig by
   * its alias - so a redeploy has to keep the alias the rental was already
   * using. Minting a new one orphans the shares earned under the old alias
   * and the rig starts again from zero.
   */
  it('keeps the alias a rental already had when it is deployed again', () => {
    const alias = resolveWorkerAlias({
      prefix: 'qrc',
      orderId: 2410857,
      existingAlias: 'qrc-2410857',
      takenAliases: ['qrc-2407120'],
    });

    expect(alias).toBe('qrc-2410857');
  });

  it('keeps a suffixed alias as well, so the rig is not renamed mid-life', () => {
    const alias = resolveWorkerAlias({
      prefix: 'qrc',
      orderId: 2410857,
      existingAlias: 'qrc-2410857-ymxi',
      takenAliases: [],
    });

    expect(alias).toBe('qrc-2410857-ymxi');
  });

  it('mints an alias for a rental that has never had a worker', () => {
    const alias = resolveWorkerAlias({
      prefix: 'qrc',
      orderId: 42,
      takenAliases: [],
    });

    expect(alias).toBe('qrc-42');
  });

  it('does not reuse an alias that another rental already uses', () => {
    const alias = resolveWorkerAlias({
      prefix: 'qrc',
      orderId: 42,
      takenAliases: ['qrc-42'],
    });

    expect(alias).not.toBe('qrc-42');
    expect(alias.startsWith('qrc-42-')).toBe(true);
  });

  it('uses the alias the operator asked for', () => {
    const alias = resolveWorkerAlias({
      prefix: 'qrc',
      orderId: 42,
      requestedAlias: 'my-rig',
      existingAlias: 'qrc-42',
      takenAliases: [],
    });

    expect(alias).toBe('my-rig');
  });

  it('refuses an alias that is already in use by another rental', () => {
    expect(() =>
      resolveWorkerAlias({
        prefix: 'qrc',
        orderId: 42,
        requestedAlias: 'qrc-7',
        takenAliases: ['qrc-7'],
      }),
    ).toThrow(/already used by another rental/);
  });

  it('keeps every minted alias inside the pool length limit', () => {
    const alias = buildAlias('qrc', 2410857, ['qrc-2410857']);

    expect(alias.length).toBeLessThanOrEqual(32);
  });
});
