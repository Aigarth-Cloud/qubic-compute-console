import { describe, expect, it } from 'vitest';

import { decideHostKey } from '@/lib/engine/hostKey';

const PINNED = 'SHA256:old';
const OFFERED = 'SHA256:new';

describe('decideHostKey', () => {
  it('pins the key an address offers the first time it is seen', () => {
    const decision = decideHostKey({ observed: OFFERED, orderIsLive: true, operatorAsked: false });
    expect(decision.action).toBe('pin');
  });

  it('keeps the pin when the key is unchanged', () => {
    const decision = decideHostKey({
      pinned: PINNED,
      observed: PINNED,
      orderIsLive: true,
      operatorAsked: false,
    });
    expect(decision.action).toBe('pin');
  });

  it('refuses a changed key on its own', () => {
    // This is the case the check exists for: a man-in-the-middle, or an
    // address that has been recycled by somebody else.
    const decision = decideHostKey({
      pinned: PINNED,
      observed: OFFERED,
      orderIsLive: true,
      operatorAsked: false,
    });
    expect(decision.action).toBe('refuse');
    expect(decision.reason).toContain(PINNED);
    expect(decision.reason).toContain(OFFERED);
  });

  it('refuses a changed key even when the operator asked, if the rental is gone', () => {
    const decision = decideHostKey({
      pinned: PINNED,
      observed: OFFERED,
      orderIsLive: false,
      operatorAsked: true,
    });
    expect(decision.action).toBe('refuse');
    expect(decision.reason).toContain('live order');
  });

  it('accepts a changed key when the operator asked and the rental is live', () => {
    // Clore recreates a container when it loses one, and the replacement has
    // a new key. Without this the rental is unreachable and the miner is
    // never redeployed.
    const decision = decideHostKey({
      pinned: PINNED,
      observed: OFFERED,
      orderIsLive: true,
      operatorAsked: true,
    });
    expect(decision.action).toBe('accept');
  });
});
