import { describe, expect, it } from 'vitest';

import { usd } from '@/lib/client/api';

/**
 * Money formatting.
 *
 * A rig can earn a fraction of a cent, so a real amount must never read as
 * `$0.00`. But the threshold for showing cents used to be a whole dollar,
 * which made a column of figures read as `$1.28, $1.19, $0.9567` - some
 * under a dollar, some not - and a column like that does not look like it
 * belongs to the same set of rows.
 */
describe('usd', () => {
  it('shows cents for anything worth a cent', () => {
    expect(usd(1.28)).toBe('$1.28');
    expect(usd(0.96)).toBe('$0.96');
    expect(usd(0.01)).toBe('$0.01');
    expect(usd(-0.58)).toBe('-$0.58');
  });

  it('keeps four decimals for an amount under a cent', () => {
    expect(usd(0.0034)).toBe('$0.0034');
    expect(usd(-0.0034)).toBe('-$0.0034');
  });

  it('never shows a real amount as zero', () => {
    expect(usd(0)).toBe('$0.00');
    expect(usd(0.0001)).not.toBe('$0.00');
  });

  it('drops the cents on a large amount', () => {
    expect(usd(1234.56)).toBe('$1235');
    expect(usd(-1234.56)).toBe('-$1235');
  });

  it('has nothing to show for a number it cannot use', () => {
    expect(usd(undefined)).toBe('-');
    expect(usd(null)).toBe('-');
    expect(usd(Number.NaN)).toBe('-');
  });
});
