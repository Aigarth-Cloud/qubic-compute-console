export type CpuTrainerClass = 'avx512' | 'avx2' | 'dead' | 'unknown';

/**
 * Estimate the Jetski CPU trainer from a published model string.
 *
 * Marketplace listings do not expose /proc/cpuinfo, so this is explicitly an
 * estimate. A deployed worker's environment is authoritative and is handled
 * by cpuTrainerLabel below.
 */
export function classifyCpuTrainer(cpu?: string): CpuTrainerClass {
  const value = (cpu ?? '').toLowerCase();
  if (!value) return 'unknown';
  if (/skylake/.test(value)) return 'dead';
  if (/xeon.*(silver 4\d{3}|gold 6[12]\d{2}|platinum 8[12]\d{2}|w-2[12]\d{2})/.test(value)) return 'dead';
  const ryzen = value.match(/ryzen\s+\d\s+(\d{4})/);
  if (ryzen) return /^[79]/.test(ryzen[1]) ? 'avx512' : 'avx2';
  if (/threadripper pro (7|9)\d{3}/.test(value)) return 'avx512';
  if (/epyc 9\d{3}/.test(value)) return 'avx512';
  if (/i[3579]-11\d{2}/.test(value)) return 'avx512';
  if (/xeon.*(ice lake|5th gen|sapphire|4th gen|cc150)/.test(value)) return 'avx512';
  if (/ryzen|epyc|threadripper|xeon|intel\(r\) core|intel\(r\) pentium|intel\(r\) celeron/.test(value)) return 'avx2';
  return 'unknown';
}

export function cpuTrainerLabel(
  cpu?: string,
  environment?: { avx512?: boolean; avx512vnni?: boolean; avx2?: boolean } | null,
): string {
  if (environment) {
    if (environment.avx512 && environment.avx512vnni === false) return 'AVX-512 (no VNNI)';
    if (environment.avx512) return 'AVX-512 + VNNI';
    if (environment.avx2) return 'AVX2';
    return 'Unknown';
  }
  const estimated = classifyCpuTrainer(cpu);
  if (estimated === 'avx512') return 'AVX-512 + VNNI (estimated)';
  if (estimated === 'avx2') return 'AVX2 (estimated)';
  if (estimated === 'dead') return 'AVX-512 without VNNI (likely unusable)';
  return 'Unknown (check after rental starts)';
}
