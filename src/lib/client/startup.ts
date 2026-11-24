'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { rentalStartup, type RentalStartup } from '../rentalStartup';
import type { RentalSession, Worker } from '../types';
import { apiFetch } from './api';

/**
 * Watch a rental as it starts up.
 *
 * The startup is not one request: the order is accepted, the container boots,
 * the miner is uploaded and the pool finally confirms the rig. Each of those
 * happens on the console's own schedule, so the screen polls the console's
 * state rather than waiting on a single long request.
 *
 * The endpoint polled is the console's own - it reads the state file and does
 * not call Clore, so a three-second poll costs nothing on the network.
 */

/** How often the tracker asks where the rental has got to. */
const POLL_MS = 3_000;

interface RentalsPayload {
  sessions: RentalSession[];
  workers: Worker[];
}

export function useRentalStartup(orderId: number | null): {
  startup: RentalStartup;
  /** The rental the console knows about, once it has found it. */
  session: RentalSession | undefined;
  loading: boolean;
  error: string | null;
  reload: () => Promise<void>;
} {
  /**
   * The state is kept with the order it belongs to.
   *
   * The operator can rent one machine and then another, and the tracker must
   * not show the first rental's state while it is following the second one -
   * a finished rental would also stop the poll, so the tracker would never
   * move again.
   */
  const [state, setState] = useState<{
    orderId: number | null;
    session?: RentalSession;
    worker?: Worker;
  }>({ orderId: null });
  const [loading, setLoading] = useState<boolean>(Boolean(orderId));
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    if (!orderId) return;
    try {
      const payload = await apiFetch<RentalsPayload>('/api/rentals');
      if (!mounted.current) return;
      setState({
        orderId,
        session: payload.sessions.find((item) => item.id === orderId),
        worker: payload.workers.find((item) => item.orderId === orderId),
      });
      setError(null);
    } catch (caught) {
      if (!mounted.current) return;
      setError((caught as Error).message);
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [orderId]);

  /** The state of the rental being watched, and nothing else's. */
  const session = state.orderId === orderId ? state.session : undefined;
  const worker = state.orderId === orderId ? state.worker : undefined;

  const startup = useMemo(() => rentalStartup({ session, worker }), [session, worker]);

  /**
   * Stop polling once the goal is reached.
   *
   * A running miner is the end of the startup, and a failed one is the end of
   * it too - there is nothing left to watch for, and the operator has to act.
   */
  const settled = useRef(false);
  useEffect(() => {
    settled.current = startup.complete || startup.failed;
  }, [startup.complete, startup.failed, orderId]);

  useEffect(() => {
    if (!orderId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void load();
    const timer = setInterval(() => {
      if (settled.current) return;
      void load();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [orderId, load]);

  const reload = useCallback(async () => {
    await load();
  }, [load]);

  return { startup, session, loading, error, reload };
}
