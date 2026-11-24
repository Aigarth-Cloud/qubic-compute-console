import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { deployMinerToRental, performWorkerAction } from '@/lib/services/miner';
import { assertTrustedRequest } from '@/lib/security';
import { readState } from '@/lib/store';
import { deployMinerSchema, parseBody, workerActionSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/**
 * UI deployments are deliberately detached from the browser request. The
 * binary upload can take many minutes through Clore's SSH proxy, and keeping
 * the request open makes a normal upload look like a frozen button. The set
 * only deduplicates requests inside this server process; the durable worker
 * record remains the source of truth across restarts.
 */
const globalWithDeployments = globalThis as typeof globalThis & {
  __qrcDeployments?: Set<number>;
};
const activeDeployments = (globalWithDeployments.__qrcDeployments ??= new Set<number>());

/** All workers and their live state. */
export const GET = withErrorHandling(async () => {
  const state = readState();
  return jsonOk({ workers: state.workers });
});

/** Deploy the Jetski miner onto a rental. */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const input = await parseBody(request, deployMinerSchema);

  if (request.headers.get('x-qrc-async-deploy') === '1') {
    if (activeDeployments.has(input.orderId)) {
      return jsonError('A miner is already being deployed for this rental.', 409);
    }

    const existing = readState().workers.find((worker) => worker.orderId === input.orderId);
    if (existing?.status === 'deploying') {
      return jsonError('A miner is already being deployed for this rental.', 409);
    }

    activeDeployments.add(input.orderId);
    void deployMinerToRental(input)
      .catch((error: unknown) => {
        // deployMinerToRental records the failure on the worker and event log;
        // this catch prevents a rejected detached promise from taking down the
        // Next.js process after the browser has already received 202.
        console.error('[api] background miner deployment failed:', error);
      })
      .finally(() => activeDeployments.delete(input.orderId));

    return jsonOk(
      {
        orderId: input.orderId,
        message: `Miner deployment for order ${input.orderId} started. Track progress on the Workers page.`,
      },
      202,
    );
  }

  const result = await deployMinerToRental(input);
  return jsonOk(result, 201);
});

/** Stop, start, restart, switch mining backends/pool mode or remove a worker. */
export const PATCH = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const input = await parseBody(request, workerActionSchema);
  const result = await performWorkerAction(input.workerId, input.action, input.mode, input.backend);
  return jsonOk(result);
});
