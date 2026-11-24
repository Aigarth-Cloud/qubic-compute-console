import type { ReactNode } from 'react';

/**
 * The client app's root.
 *
 * Every product under /app brings its own chrome: the mining pool at /app and
 * the earn app at /app/earn are different products, so neither one's header is
 * imposed on the other. This layout only gives them a page to sit on.
 *
 * It deliberately does not set a height. The mining pool's own layout fills
 * the screen, and the Consumer App is shown inside the console, where a
 * screen's worth of height would push the phone frame down and scroll the
 * page - so a screen that opened inside the frame would open with its top
 * cut off. Each product decides how tall it is.
 */
export default function ClientAppLayout({ children }: { children: ReactNode }) {
  return <div>{children}</div>;
}
