import type { SVGProps } from 'react';

/** Official Qubic brand mark, rendered inline so it stays sharp at any size. */
export function QubicLogo({ size = 32, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      viewBox="0 0 96 96"
      width={size}
      height={size}
      fill="none"
      aria-hidden={props['aria-label'] ? undefined : true}
      {...props}
    >
      <path
        d="M41 0H23c-1.657 0-3 1.343-3 3v66c0 1.656 1.344 3 3 3h18c1.657 0 3-1.343 3-3V3c0-1.657-1.343-3-3-3ZM73 0H55c-1.657 0-3 1.343-3 3v90c0 1.657 1.344 3 3 3h18c1.657 0 3-1.343 3-3V3c0-1.657-1.343-3-3-3Z"
        fill="currentColor"
      />
    </svg>
  );
}
