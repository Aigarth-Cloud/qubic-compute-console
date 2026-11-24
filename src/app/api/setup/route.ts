import { jsonOk, withErrorHandling } from '@/lib/api';
import { buildSetupStatus } from '@/lib/services/dashboard';
import { storeApiKey, verifyApiKey } from '@/lib/services/rental';
import { assertTrustedRequest } from '@/lib/security';
import { mutateState, pushEvent } from '@/lib/store';
import { parseBody, setupSchema } from '@/lib/validation';

export const dynamic = 'force-dynamic';

/** Current setup state. Never returns the API token itself. */
export const GET = withErrorHandling(async () => {
  return jsonOk(buildSetupStatus());
});

/**
 * Save the two required credentials.
 *
 * The token is checked against Clore before it is stored, so a typo is
 * reported here rather than surfacing later as a confusing failure.
 */
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const input = await parseBody(request, setupSchema);

  const verification = await verifyApiKey(input.cloreApiKey);
  if (!verification.ok) {
    return jsonOk(
      { ok: false, error: verification.message },
      422,
    );
  }

  storeApiKey(input.cloreApiKey);

  mutateState((state) => {
    state.settings.qubicWallet = input.qubicWallet;
    if (input.workerAliasPrefix) {
      state.settings.workerAliasPrefix = input.workerAliasPrefix;
    }
    state.settings.updatedAt = Date.now();
  });

  pushEvent({
    severity: 'success',
    scope: 'engine',
    message: 'Credentials saved. The console is ready to rent.',
  });

  return jsonOk({ ok: true, message: verification.message, status: buildSetupStatus() });
});
