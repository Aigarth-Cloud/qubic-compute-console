'use client';

import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useState, type ReactNode } from 'react';

import { Sidebar } from '@/components/console/Sidebar';
import { CoreUpdateNotice } from '@/components/console/CoreUpdateNotice';
import { Icon } from '@/components/icons';
import { isNavCollapsed, setNavCollapsed } from '@/lib/client/nav';

/**
 * The frame around every page.
 *
 * The operator console gets a fixed left rail and a wide content column. The
 * client-facing app at /app gets neither - it is its own product, with its
 * own header, and it should not show an operator's tools to a paying
 * customer.
 *
 * The App Preview is the exception: it is a look at a product the operator
 * runs, so it is shown inside the console they are already in.
 */
export function Shell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const isAppPreview = pathname?.startsWith('/app/packages') ?? false;
  const isClientApp =
    !isAppPreview && (pathname === '/app' || (pathname?.startsWith('/app/') ?? false));
  const [navOpen, setNavOpen] = useState(false);
  const [navCollapsed, setNavCollapsedState] = useState(false);

  // A new page closes the drawer, otherwise it stays open over the content.
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);

  /**
   * The rail's width was settled by the script that ran before the first
   * paint, so this component only has to catch up with it for the parts
   * React owns: the tooltips and the button.
   */
  useEffect(() => {
    setNavCollapsedState(isNavCollapsed());
  }, []);

  const toggleNavCollapsed = useCallback(() => {
    const next = !isNavCollapsed();
    setNavCollapsed(next);
    setNavCollapsedState(next);
  }, []);

  if (isClientApp) {
    return <div className="min-h-screen">{children}</div>;
  }

  return (
    <div className="flex min-h-screen">
      <aside className="console-rail fixed inset-y-0 left-0 z-40 hidden border-r border-ink-800 bg-ink-900/70 backdrop-blur-sm lg:block">
        <Sidebar collapsed={navCollapsed} onToggleCollapsed={toggleNavCollapsed} />
      </aside>

      {navOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close navigation"
            onClick={() => setNavOpen(false)}
            className="absolute inset-0 bg-ink-950/70 backdrop-blur-sm"
          />
          <aside className="absolute inset-y-0 left-0 w-[272px] border-r border-ink-800 bg-ink-950 shadow-panel">
            <Sidebar onNavigate={() => setNavOpen(false)} />
          </aside>
        </div>
      ) : null}

      <div className="console-main flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-ink-800 bg-ink-950/90 px-4 py-3 backdrop-blur-md lg:hidden">
          <button
            type="button"
            aria-label="Open navigation"
            onClick={() => setNavOpen(true)}
            className="grid h-9 w-9 place-items-center rounded-xl border border-ink-800 text-ink-300"
          >
            <Icon name="menu" size={18} />
          </button>
          <span className="text-[13px] font-semibold text-ink-100">Aigarth Cloud <span className="font-normal text-accent-300">· Qubic Compute</span></span>
        </div>

        <main className="mx-auto w-full max-w-[1560px] flex-1 px-4 pb-14 pt-5 sm:px-6 lg:px-8">
          {process.env.NEXT_PUBLIC_QRC_SURFACE !== 'advanced' && process.env.NEXT_PUBLIC_QRC_HOSTED_VIEW_ONLY !== '1' && <CoreUpdateNotice />}
          {children}
        </main>
      </div>
    </div>
  );
}
