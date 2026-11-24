import type { GpuPackage } from '../types';

/** Core does not ship the Advanced GPU package catalogue. */
export function defaultPackages(): GpuPackage[] { return []; }
