import type { Metadata } from 'next';
import './globals.css';
import { Shell } from '@/components/Shell';
import { THEME_INIT_SCRIPT } from '@/lib/client/theme';
import { NAV_INIT_SCRIPT } from '@/lib/client/nav';

export const metadata: Metadata = {
  title: 'Aigarth Cloud - Qubic Compute Console',
  description:
    'Rent GPU compute, mine QUBIC, and monitor your compute resources in one console.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The theme script below rewrites `data-theme` before the first paint, so
    // the server-rendered markup and the browser's DOM disagree. React would
    // warn about that; there is nothing to reconcile, so the warning is off.
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* Runs before the first paint, so the page never flashes the wrong
            theme on the way to the stored one. */}
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        {/* The same for the left rail: a stored fold is applied before the
            first paint, so the rail never paints open and then folds. */}
        <script dangerouslySetInnerHTML={{ __html: NAV_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen">
        <Shell>{children}</Shell>
      </body>
    </html>
  );
}
