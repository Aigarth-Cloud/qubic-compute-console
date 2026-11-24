import { describe, expect, it } from 'vitest';

import { cpuTrainerWarning } from '@/lib/engine/cpuTrainer';

describe('cpuTrainerWarning', () => {
  it('says nothing when the CPU has AVX-512 and VNNI', () => {
    expect(cpuTrainerWarning({ avx512: true, avx512vnni: true })).toBeUndefined();
  });

  it('says nothing when VNNI was never measured', () => {
    // A record from before the console looked for VNNI. "Not measured" is
    // not the same as a measured "no".
    expect(cpuTrainerWarning({ avx512: true })).toBeUndefined();
  });

  it('says nothing about a CPU with only AVX2', () => {
    expect(cpuTrainerWarning({ avx512: false, avx512vnni: false })).toBeUndefined();
  });

  it('warns about AVX-512 without VNNI', () => {
    // This is the case it fixes. A Skylake-SP Xeon has avx512f, avx512bw,
    // avx512dq and avx512vl but no avx512vnni. The Jetski AVX-512 trainer
    // dies on it with "signal: illegal instruction", the client restarts the
    // same build and resets its crash counter, and the rig looks healthy
    // while the CPU trainer contributes nothing.
    const warning = cpuTrainerWarning({ avx512: true, avx512vnni: false });
    expect(warning).toBeTruthy();
    expect(warning).toContain('VNNI');
    expect(warning).toContain('illegal instruction');
  });

  it('does not warn when the CPU has neither', () => {
    expect(cpuTrainerWarning({ avx512: false, avx512vnni: false })).toBeUndefined();
  });
});
