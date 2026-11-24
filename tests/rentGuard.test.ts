import { describe, expect, it } from 'vitest';

import { assessMachineAvailability } from '@/lib/engine/rentGuard';

describe('assessMachineAvailability', () => {
  it('allows a machine the listing reports as free', () => {
    const decision = assessMachineAvailability({ listedAsRented: false });
    expect(decision.allowed).toBe(true);
    expect(decision.allowed && decision.note).toBeUndefined();
  });

  it('allows a machine the listing still reports as rented', () => {
    // This is the case it fixes. The listing said `rented: true` for a
    // machine Clore had already released - our own cancelled order was gone
    // from the live order list and marked expired - and the console refused
    // the re-rent with "That machine was just taken by another renter."
    const decision = assessMachineAvailability({ listedAsRented: true });
    expect(decision.allowed).toBe(true);
    expect(decision.allowed && decision.note).toBeTruthy();
  });

  it('refuses a machine this account already holds', () => {
    // The one refusal that costs real money: a second order on a machine that
    // is already rented to us.
    const decision = assessMachineAvailability({
      listedAsRented: false,
      liveOrder: { id: 2402913 },
    });
    expect(decision.allowed).toBe(false);
    if (decision.allowed) return;
    expect(decision.status).toBe(409);
    expect(decision.message).toContain('2402913');
  });

  it('refuses a held machine even when the listing calls it free', () => {
    // Our own live spot rental reports `rented: false` in the marketplace, so
    // the listing cannot be trusted to protect us here either.
    const decision = assessMachineAvailability({
      listedAsRented: false,
      liveOrder: { id: 2396661 },
    });
    expect(decision.allowed).toBe(false);
  });
});
