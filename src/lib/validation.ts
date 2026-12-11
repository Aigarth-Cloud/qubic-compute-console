import { z } from 'zod';

/**
 * Input validation.
 *
 * Every mutating endpoint parses its body with one of these schemas before
 * anything else happens, so an unexpected field never reaches the Clore API
 * or a remote shell.
 */

/** A Qubic payout address: uppercase alphanumeric, 46-70 characters. */
export const qubicAddressSchema = z
  .string()
  .trim()
  .min(46, 'A Qubic address is at least 46 characters.')
  .max(70, 'A Qubic address is at most 70 characters.')
  .regex(/^[A-Z0-9]+$/, 'A Qubic address contains only uppercase letters and digits.');

/** A pool worker alias: safe for a shell argument and for the pool registry. */
export const workerAliasSchema = z
  .string()
  .trim()
  .min(2, 'A worker name needs at least 2 characters.')
  .max(32, 'A worker name can be at most 32 characters.')
  .regex(
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/,
    'A worker name may use letters, digits, dots, dashes and underscores.',
  );

/** Clore API token. */
export const apiKeySchema = z
  .string()
  .trim()
  .min(8, 'That API token looks too short.')
  .max(256, 'That API token looks too long.');

export const externalProviderSchema = z.enum([
  'vast', 'runpod', 'tensordock', 'akash', 'hivenet', 'vultr', 'computerdar',
  'oracle-arm', 'aws-arm', 'gcp-arm', 'genymotion', 'browserstack',
  'aws-device-farm', 'kobiton',
]);

/* ------------------------------------------------------------------ */
/* Setup                                                                */
/* ------------------------------------------------------------------ */

export const setupSchema = z
  .object({
    cloreApiKey: apiKeySchema,
    qubicWallet: qubicAddressSchema,
    workerAliasPrefix: workerAliasSchema.optional(),
  })
  .strict();

export type SetupInput = z.infer<typeof setupSchema>;

/* ------------------------------------------------------------------ */
/* Marketplace                                                          */
/* ------------------------------------------------------------------ */

export const marketplaceQuerySchema = z
  .object({
    search: z.string().trim().max(80).optional(),
    gpu: z.string().trim().max(40).optional(),
    maxPrice: z.coerce.number().min(0).max(10_000).optional(),
    cpuOnly: z.coerce.boolean().optional(),
    availableOnly: z.coerce.boolean().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(60),
    sort: z.enum(['price-asc', 'price-desc', 'reliability', 'default']).default('default'),
  })
  .passthrough();

export type MarketplaceQuery = z.infer<typeof marketplaceQuerySchema>;

/* ------------------------------------------------------------------ */
/* Rental                                                               */
/* ------------------------------------------------------------------ */

export const createRentalSchema = z
  .object({
    serverId: z.coerce.number().int().positive(),
    /** 'on-demand' rents for a fixed term; 'spot' is pay-per-use. */
    type: z.enum(['on-demand', 'spot']).default('on-demand'),
    image: z.string().trim().min(3).max(200).optional(),
    /** Spot orders need an explicit price; on-demand uses the listing price. */
    spotPrice: z.coerce.number().min(0).max(10_000).optional(),
    /** Expected cost per day in USD - guards against a price change. */
    expectedPriceUsd: z.coerce.number().min(0).max(10_000).optional(),
    /** Explicit confirmation that the operator approves spending. */
    approved: z.literal(true, {
      errorMap: () => ({ message: 'The rental must be explicitly approved.' }),
    }),
  })
  .strict();

export type CreateRentalInput = z.infer<typeof createRentalSchema>;

export const createProviderRentalSchema = z.object({
  provider: z.enum(['vast', 'runpod', 'vultr']),
  offerId: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(160),
  image: z.string().trim().min(3).max(200),
  priceUsdPerHour: z.coerce.number().positive().max(10_000),
  approved: z.literal(true, {
    errorMap: () => ({ message: 'The rental must be explicitly approved.' }),
  }),
}).strict();

export type CreateProviderRentalInput = z.infer<typeof createProviderRentalSchema>;

export const cancelRentalSchema = z
  .object({
    orderId: z.coerce.number().int().positive(),
    reason: z.string().trim().max(2048).optional(),
    stopMinerFirst: z.boolean().default(true),
  })
  .strict();

export type CancelRentalInput = z.infer<typeof cancelRentalSchema>;

/* ------------------------------------------------------------------ */
/* Miner                                                                */
/* ------------------------------------------------------------------ */

export const deployMinerSchema = z
  .object({
    orderId: z.coerce.number().int().positive(),
    network: z.enum(['qubic', 'pearl']).optional().default('qubic'),
    /** Optional: the service generates a unique alias when this is absent. */
    alias: workerAliasSchema.optional(),
    mode: z.enum(['pplns', 'solo', 'qli']).default('pplns'),
    useGpu: z.boolean().optional(),
    /**
     * Tri-state on purpose. Left out, the console decides from what the
     * rented machine actually supports - the Jetski AVX512 trainer carries
     * most of the pool's hash rate, so it is on by default wherever the CPU
     * can run it. Set to `false` to force the CPU trainer off.
     */
    useCpu: z.boolean().optional(),
    threads: z.coerce.number().int().min(1).max(512).optional(),
    /** Explicit GPU indices reserved for the miner on a multi-GPU rental. */
    gpuCards: z.string().regex(/^\d+(,\d+)*$/).max(64).optional(),
    /** Logical CPU ids reserved for the miner, e.g. 0-15. */
    cpuAffinity: z.string().regex(/^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/).max(128).optional(),
    forceCpu: z.boolean().default(false),
    /** Force the SSH/SFTP client upload instead of the rental-side download. */
    forceSftp: z.boolean().optional(),
    approved: z.literal(true, {
      errorMap: () => ({ message: 'Deploying the miner must be explicitly approved.' }),
    }),
  })
  .strict();

export type DeployMinerInput = z.infer<typeof deployMinerSchema>;

/**
 * Deploying a GPU package onto a rental.
 *
 * It needs the same explicit approval as deploying a miner: the deployment
 * spends the machine's capacity, and the console does not do that on its own.
 */
export const deployPackageSchema = z
  .object({
    orderId: z.coerce.number().int().positive(),
    approved: z.literal(true, {
      errorMap: () => ({ message: 'Deploying a package must be explicitly approved.' }),
    }),
  })
  .strict();

export type DeployPackageInput = z.infer<typeof deployPackageSchema>;

export const workerActionSchema = z
  .object({
    workerId: z.string().trim().min(1).max(64),
    action: z.enum([
      'stop',
      'start',
      'restart',
      'remove',
      'refresh',
      /**
       * Accept a changed SSH host key for this rental.
       *
       * Clore recreates a container with a new key when it loses one. The
       * console pins keys and refuses a change on its own; this is the
       * operator's explicit decision to go on with the new key.
       */
      'accept-host-key',
      /**
       * Switch the miner between the shared pool and solo mining.
       *
       * The pool is chosen by a flag in the launcher script, so the switch
       * rewrites that script and restarts the client. It does not re-upload
       * the binary and it does not touch the rental.
       */
      'switch-mode',
      /** Rewrite the standalone launcher's CPU/GPU flags and restart it. */
      'switch-backends',
    ]),
    /**
     * The mode to switch to. Only used by `switch-mode`; left out, it flips
     * the worker to the mode it is not in.
     */
    mode: z.enum(['pplns', 'solo', 'qli']).optional(),
    backend: z.enum(['cpu', 'cpu-gpu']).optional(),
  })
  .strict();

export type WorkerActionInput = z.infer<typeof workerActionSchema>;

/* ------------------------------------------------------------------ */
/* Settings                                                             */
/* ------------------------------------------------------------------ */

export const settingsSchema = z
  .object({
    currency: z.enum(['USD-Blockchain', 'CLORE-Blockchain', 'bitcoin']).optional(),
    image: z.string().trim().min(3).max(200).optional(),
    workerAliasPrefix: workerAliasSchema.optional(),
    pollIntervalMs: z.coerce.number().int().min(10_000).max(300_000).optional(),
    autoDeployMiner: z.boolean().optional(),
    miningMode: z.enum(['cpu', 'cpu-gpu']).optional(),
    autoTerminateUnprofitable: z.boolean().optional(),
    minProfitUsdPerDay: z.coerce.number().min(-10_000).max(10_000).optional(),
    stopMinerOnExpiry: z.boolean().optional(),
    pinHostKeys: z.boolean().optional(),
    qubicWallet: qubicAddressSchema.optional(),
    pearlWallet: z.string().trim().regex(/^prl1[a-z0-9]{20,}$/i, 'Pearl addresses normally start with prl1.').optional(),
    /** Provide a new API token; omit to keep the stored one. */
    cloreApiKey: apiKeySchema.optional(),
    provider: externalProviderSchema.optional(),
    // This field also carries JSON/service-account credentials for research
    // providers, so it is larger than the short marketplace-token schema.
    providerApiKey: z.string().trim().min(8).max(16_000).optional(),
    clearProviderApiKey: z.boolean().optional(),
    /** Explicitly clear the stored token. */
    clearApiKey: z.boolean().optional(),
    /** The compute coordinator's base URL. */
    coordinatorUrl: z.string().trim().url().max(300).optional(),
    /** The key a client submits compute jobs with. Stored encrypted. */
    clusterClientKey: z.string().trim().min(1).max(500).optional(),
    /** The key a worker registers with the coordinator. Stored encrypted. */
    clusterWorkerKey: z.string().trim().min(1).max(500).optional(),
    /** The rental that hosts the coordinator, when it has to be reached through it. */
    coordinatorOrderId: z.coerce.number().int().positive().optional(),
  })
  .strict();

export type SettingsInput = z.infer<typeof settingsSchema>;

/* ------------------------------------------------------------------ */
/* Evolution Lab                                                       */
/* ------------------------------------------------------------------ */

export const evolutionExperimentSchema = z
  .object({
    title: z.string().trim().min(3).max(160),
    programmeId: z.string().trim().min(1).max(80),
    hypothesis: z.string().trim().min(10).max(4000),
    expectedImprovement: z.string().trim().max(1000).optional(),
    targetArchitecture: z.string().trim().max(160).optional(),
    estimatedCostUsd: z.coerce.number().min(0).max(1_000_000).optional(),
    budgetCapUsd: z.coerce.number().min(0).max(1_000_000).optional(),
  })
  .strict();

export type EvolutionExperimentInput = z.infer<typeof evolutionExperimentSchema>;

export const evolutionSettingsSchema = z
  .object({
    mode: z.enum(['observe', 'experiment', 'autonomous']).optional(),
    dailyBudgetUsd: z.coerce.number().min(0).max(1_000_000).optional(),
    perExperimentBudgetUsd: z.coerce.number().min(0).max(1_000_000).optional(),
    dailyGpuBudgetUsd: z.coerce.number().min(0).max(1_000_000).optional(),
    perExperimentGpuBudgetUsd: z.coerce.number().min(0).max(1_000_000).optional(),
    perInstanceGpuBudgetUsd: z.coerce.number().min(0).max(1_000_000).optional(),
    maxConcurrentExperiments: z.coerce.number().int().min(1).max(32).optional(),
    maxAgentIterations: z.coerce.number().int().min(1).max(100).optional(),
    taskTimeoutMs: z.coerce.number().int().min(10_000).max(24 * 60 * 60_000).optional(),
    modelProvider: z.string().trim().min(1).max(80).optional(),
    modelId: z.string().trim().min(1).max(160).optional(),
    approved: z.literal(true).optional(),
  })
  .strict();

export type EvolutionSettingsInput = z.infer<typeof evolutionSettingsSchema>;

export const evolutionPromotionSchema = z
  .object({
    approved: z.literal(true, {
      errorMap: () => ({ message: 'Production consideration must be explicitly approved.' }),
    }),
  })
  .strict();

/* ------------------------------------------------------------------ */
/* Client app                                                           */
/* ------------------------------------------------------------------ */

/**
 * A deposit address for one of the client app's chains.
 *
 * The address is only ever shown to a client and read by a human, so the
 * shape is checked but the network is not verified - that needs a chain
 * client, and a typo shows up as a deposit that never arrives.
 */
const depositAddressSchema = z.string().trim().min(8).max(200);

export const clientAppSettingsSchema = z
  .object({
    enabled: z.boolean().optional(),
    depositAddresses: z
      .object({
        'usdt-sol': depositAddressSchema.optional(),
        'usdt-tron': depositAddressSchema.optional(),
        'usdt-bnb': depositAddressSchema.optional(),
        qubic: depositAddressSchema.optional(),
      })
      .partial()
      .optional(),
    spendCapUsdPerDay: z.coerce.number().min(0).max(100_000).optional(),
    markupPct: z.coerce.number().min(0).max(1_000).optional(),
    minDepositUsd: z.coerce.number().min(0).max(100_000).optional(),
    maxDepositUsd: z.coerce.number().min(0).max(1_000_000).optional(),
    depositExpiryMs: z.coerce.number().int().min(600_000).max(30 * 24 * 60 * 60_000).optional(),
    terms: z.array(z.coerce.number().int().min(1).max(365)).min(1).max(10).optional(),
    shares: z.array(z.coerce.number().min(0.1).max(100)).min(1).max(20).optional(),
  })
  .strict();

export type ClientAppSettingsInput = z.infer<typeof clientAppSettingsSchema>;

/* ------------------------------------------------------------------ */
/* Parsing helper                                                       */
/* ------------------------------------------------------------------ */

export class ValidationError extends Error {
  readonly issues: Array<{ path: string; message: string }>;

  constructor(error: z.ZodError) {
    super('The request body did not pass validation.');
    this.name = 'ValidationError';
    this.issues = error.issues.map((issue) => ({
      path: issue.path.join('.') || '(root)',
      message: issue.message,
    }));
  }
}

/** Parse a JSON body against a schema, or throw `ValidationError`. */
export async function parseBody<S extends z.ZodTypeAny>(
  request: Request,
  schema: S,
): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ValidationError(
      new z.ZodError([
        { code: 'custom', path: [], message: 'The request body was not valid JSON.' },
      ]),
    );
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw new ValidationError(result.error);
  return result.data as z.output<S>;
}
