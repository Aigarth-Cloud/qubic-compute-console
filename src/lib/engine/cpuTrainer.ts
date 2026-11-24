/**
 * What to say about a machine's CPU before it starts mining.
 *
 * These are decisions, not I/O, so they live apart from the deployment code
 * and can be reasoned about without a live machine.
 */

/**
 * A warning about the CPU trainer, or nothing when the CPU is fine.
 *
 * AVX-512 and VNNI are separate instruction sets and a CPU can have one
 * without the other. A Skylake-SP Xeon reports `avx512f`, `avx512bw`,
 * `avx512dq` and `avx512vl` but has no `avx512vnni`, and the Jetski AVX-512
 * trainer dies on it with `signal: illegal instruction`.
 *
 * The client does not recover from that. It restarts the trainer, resets its
 * crash counter and picks the same build again, so the rig looks healthy while
 * the CPU trainer - the bigger earner - contributes nothing. Only the GPU
 * trainer keeps hashing.
 *
 * The console cannot pin the trainer build: the client has no flag for it and
 * chooses for itself from `appsettings.json`. So the console says it out loud
 * instead of pretending the machine is fine.
 */
export function cpuTrainerWarning(input: {
  avx512: boolean;
  /**
   * Whether the CPU has VNNI. Left out means "not measured" - a record from
   * before the console looked for it - and is not the same as a measured
   * "no", so it produces no warning.
   */
  avx512vnni?: boolean;
}): string | undefined {
  if (!input.avx512 || input.avx512vnni !== false) return undefined;

  return (
    'This CPU reports AVX-512 but no VNNI. The Jetski AVX-512 trainer needs VNNI and dies with ' +
    '"signal: illegal instruction"; the client does not fall back to AVX2 by itself, it restarts the ' +
    'same build and resets its crash counter. Check the miner log for "illegal instruction" - if it is ' +
    'there, the CPU trainer is contributing nothing and only the GPU trainer is mining.'
  );
}
