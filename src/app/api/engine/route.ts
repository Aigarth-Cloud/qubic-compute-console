import { jsonOk, withErrorHandling } from '@/lib/api';
import { engine } from '@/lib/engine';
import { assertTrustedRequest } from '@/lib/security';

export const dynamic = 'force-dynamic';

/**
 * Force a monitoring cycle.
 *
 * The engine already polls on its own schedule; this is the "refresh now"
 * button in the UI.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  await engine.tick();
  return jsonOk({ ok: true, engine: engine.getStatus() });
});
