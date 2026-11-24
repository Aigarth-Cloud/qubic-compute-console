import { describe, expect, it } from 'vitest';

import { cpuLabel } from '@/lib/client/api';

/**
 * The CPU shown on a rental comes from two places: Clore's listing specs say
 * what the machine is, and the miner reports what it detected on the box.
 * Both have to be readable on one line.
 */
describe('cpu label', () => {
  it('shows the model, the core split and the instruction set', () => {
    expect(
      cpuLabel(
        { cpu: 'AMD Ryzen 9 5950X 16-Core Processor', cpus: '16/32' },
        { cpuCount: 32, avx2: true },
      ),
    ).toBe('AMD Ryzen 9 5950X · 16 cores / 32 threads · AVX2');
  });

  it('drops the parts of the model name that add nothing', () => {
    expect(cpuLabel({ cpu: 'AMD Ryzen 9 7945HX with Radeon Graphics', cpus: '16/32' })).toBe(
      'AMD Ryzen 9 7945HX · 16 cores / 32 threads',
    );
    expect(cpuLabel({ cpu: 'AMD Ryzen 9 7950X3D 16-Core Processor', cpus: '16/32' })).toBe(
      'AMD Ryzen 9 7950X3D · 16 cores / 32 threads',
    );
  });

  /**
   * Clore's model strings carry the host's own guess at the clock and a
   * padded run of spaces. Neither belongs in the name.
   */
  it('drops the clock guess and the padding Clore adds', () => {
    expect(
      cpuLabel({
        cpu: 'AMD Ryzen Threadripper PRO 9985WX 64-Cores      Unknown CPU @ 3.2GHz',
        cpus: '64/128',
      }),
    ).toBe('AMD Ryzen Threadripper PRO 9985WX · 64 cores / 128 threads');

    expect(
      cpuLabel({
        cpu: 'AMD Ryzen Threadripper 3970X 32-Core Processor Unknown CPU @ 3.7GHz',
        cpus: '32/64',
      }),
    ).toBe('AMD Ryzen Threadripper 3970X · 32 cores / 64 threads');
  });

  it('prefers AVX-512 over AVX2 when both are reported', () => {
    expect(
      cpuLabel(
        { cpu: 'AMD Ryzen 9 7945HX', cpus: '16/32' },
        { cpuCount: 32, avx512: true, avx2: true },
      ),
    ).toBe('AMD Ryzen 9 7945HX · 16 cores / 32 threads · AVX-512');
  });

  it('falls back to the detected thread count when Clore has no split', () => {
    expect(cpuLabel(undefined, { cpuCount: 32, avx2: true })).toBe('32 threads · AVX2');
  });

  it('returns a dash when there is nothing to show', () => {
    expect(cpuLabel(undefined, undefined)).toBe('-');
    expect(cpuLabel({}, null)).toBe('-');
  });

  it('ignores a malformed core split rather than printing it', () => {
    expect(cpuLabel({ cpu: 'AMD Ryzen 9 5950X', cpus: 'unknown' })).toBe('AMD Ryzen 9 5950X');
  });
});
