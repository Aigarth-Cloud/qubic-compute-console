import type { EvolutionLabState } from './types';

/** Compatibility for state files created by the local Advanced console. */
export function defaultEvolutionLab(): EvolutionLabState { return {}; }
export function hydrateEvolutionLab(value: EvolutionLabState | undefined): EvolutionLabState { return value ?? {}; }
