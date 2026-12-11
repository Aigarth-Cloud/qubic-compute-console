import { jsonError, jsonOk, withErrorHandling } from '@/lib/api';
import { assertTrustedRequest } from '@/lib/security';
import { readTradingState, runPaperCycle, setPaperSourcePolicy, setTradingStatus, tradingFailure } from '@/lib/trading/store';
import { startTradingObserver, synchronizeTrading } from '@/lib/trading/worker';

export const dynamic = 'force-dynamic';
export const GET = withErrorHandling(async () => {
  // Keep the page live after a production restart even when the framework's
  // instrumentation hook has not initialized the observer yet.
  startTradingObserver();
  let state = readTradingState();
  if (!state.signalAt || Date.now() - state.signalAt > 30_000) {
    try { await synchronizeTrading(); } catch (error) { tradingFailure(error instanceof Error ? error.message : 'Trading synchronization failed'); }
    state = readTradingState();
  }
  return jsonOk({ ...state, environment: 'paper', executionEnabled: state.status === 'running' && state.paper.sourcePolicy !== 'official', signalVerification: state.paper.sourcePolicy === 'polymarket' ? 'Polymarket hourly BTC calls; paper only' : state.paper.sourcePolicy === 'reconstructed' ? 'prospectively observed reconstructed source; not official' : 'awaiting official prediction proof', testnetEnabled: false, liveEnabled: false });
});
export const POST = withErrorHandling(async (request: Request) => {
  assertTrustedRequest(request);
  const body = await request.json() as { action?: string; approved?: boolean };
  if (body.action === 'select-reconstructed-paper-source') {
    if (body.approved !== true) return jsonError('Explicit approval is required to use reconstructed calls for paper trading.', 422);
    setTradingStatus('paused');
    setPaperSourcePolicy('reconstructed');
  } else if (body.action === 'select-polymarket-paper-source') {
    if (body.approved !== true) return jsonError('Explicit approval is required to use Polymarket calls for paper trading.', 422);
    setTradingStatus('paused');
    setPaperSourcePolicy('polymarket');
  } else if (body.action === 'select-official-only') {
    setTradingStatus('paused');
    setPaperSourcePolicy('official');
  }
  else if (body.action === 'pause') setTradingStatus('paused');
  else if (body.action === 'emergency-stop' || body.action === 'manual-close') {
    const before = readTradingState();
    if (body.action === 'manual-close' && !before.paper.position) return jsonError('No paper position is open.', 409);
    setTradingStatus('stopped');
    if (before.mark && before.filters && before.marketAt && Date.now() - before.marketAt <= 20_000) {
      runPaperCycle({ now: Date.now(), mark: before.mark, marketAt: before.marketAt, filters: before.filters, minuteCandles: [] });
    }
    if (body.action === 'manual-close' && !readTradingState().paper.position) setTradingStatus('paused');
  }
  else if (body.action === 'start' || body.action === 'resume') {
    const state = readTradingState();
    if (state.paper.sourcePolicy === 'official') return jsonError('Select a paper signal source before starting.', 409);
    if (!state.marketAt || !state.signalAt || Date.now() - state.marketAt > 30_000 || Date.now() - state.signalAt > 90_000 || state.lastError) return jsonError('Market or paper signal feed is not healthy.', 409);
    setTradingStatus('running');
  }
  else return jsonError('Unknown action', 400);
  return jsonOk({ ...readTradingState(), testnetEnabled: false, liveEnabled: false });
});
