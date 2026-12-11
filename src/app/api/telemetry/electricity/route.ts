import { z } from 'zod';

import { jsonOk, withErrorHandling } from '@/lib/api';
import { assertTrustedRequest } from '@/lib/security';
import { mutateState, readState } from '@/lib/store';
import { parseBody } from '@/lib/validation';

export const dynamic = 'force-dynamic';

const rateSchema = z.object({
  country: z.string().regex(/^[A-Z]{2}$/),
  usdPerKwh: z.number().finite().min(0).max(10).nullable(),
}).strict();

export const GET = withErrorHandling(async () =>
  jsonOk({ rates: readState().settings.electricityRatesUsdPerKwh ?? {} }),
);

export const PATCH = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const { country, usdPerKwh } = await parseBody(request, rateSchema);
  mutateState((state) => {
    const rates = { ...(state.settings.electricityRatesUsdPerKwh ?? {}) };
    if (usdPerKwh === null) delete rates[country];
    else rates[country] = usdPerKwh;
    state.settings.electricityRatesUsdPerKwh = rates;
    state.settings.updatedAt = Date.now();
  });
  return jsonOk({ rates: readState().settings.electricityRatesUsdPerKwh ?? {} });
});
