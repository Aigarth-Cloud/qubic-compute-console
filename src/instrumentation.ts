export async function register(): Promise<void> {
  // The monitoring engine runs in the Node.js runtime, started once per
  // server process. `instrumentation.ts` is Next.js's supported hook for
  // code that has to run when the server boots.
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { engine } = await import('./lib/engine');
    engine.start();
    const { startTradingObserver } = await import('./lib/trading/worker');
    startTradingObserver();
    if (process.env.QRC_SURFACE === 'core' || process.env.QRC_SURFACE === 'advanced') {
      const { startMariaEntryMonitor } = await import('./lib/trading/mariaEntry');
      startMariaEntryMonitor();
    }
  }
}
