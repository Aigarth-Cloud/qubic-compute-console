/**
 * @type {import('tailwindcss').Config}
 */

// Every colour in the app is a CSS variable, so the theme can be swapped by
// setting one attribute on <html>. The components never change: `bg-ink-900`
// resolves to whatever the active theme says ink-900 is.
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

module.exports = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: token('ink-950'),
          900: token('ink-900'),
          850: token('ink-850'),
          800: token('ink-800'),
          750: token('ink-750'),
          700: token('ink-700'),
          600: token('ink-600'),
          500: token('ink-500'),
          400: token('ink-400'),
          300: token('ink-300'),
          200: token('ink-200'),
          100: token('ink-100'),
          50: token('ink-50'),
        },
        accent: {
          500: token('accent-500'),
          400: token('accent-400'),
          300: token('accent-300'),
          600: token('accent-600'),
        },
        mint: {
          500: token('mint-500'),
          400: token('mint-400'),
          300: token('mint-300'),
        },
        amber: {
          500: token('amber-500'),
          400: token('amber-400'),
        },
        danger: {
          500: token('danger-500'),
          400: token('danger-400'),
        },
        violet: {
          500: token('violet-500'),
          400: token('violet-400'),
        },
        // The customer-facing app's own colours. They belong to the app and
        // not to the console, so the app can be published on its own without
        // carrying the console's palette along.
        app: {
          bg: token('app-bg'),
          'bg-2': token('app-bg-2'),
          surface: token('app-surface'),
          elevated: token('app-elevated'),
          line: token('app-line'),
          ink: token('app-ink'),
          muted: token('app-muted'),
          faint: token('app-faint'),
          accent: token('app-accent'),
          'accent-ink': token('app-accent-ink'),
          positive: token('app-positive'),
          negative: token('app-negative'),
        },
      },
      fontFamily: {
        sans: ['ui-sans-serif', 'system-ui', 'Segoe UI', 'Inter', 'Helvetica Neue', 'Arial', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Cascadia Mono', 'Consolas', 'Liberation Mono', 'monospace'],
      },
      /**
       * Tailwind's own opacity scale steps in fives, so a tint like
       * `bg-accent-500/12` is silently dropped - the class is never generated
       * and the chip stays transparent. The console's card chips and the
       * callouts want those softer tints, so they are added here.
       */
      opacity: {
        8: '0.08',
        12: '0.12',
      },
      boxShadow: {
        panel: 'var(--shadow-panel)',
      },
      /**
       * The sweep a loading placeholder makes.
       *
       * It moves the background rather than the element, so the block never
       * moves and the page does not shimmer around the edges.
       */
      animation: {
        shimmer: 'shimmer 1.9s cubic-bezier(0.4, 0, 0.2, 1) infinite',
      },
      keyframes: {
        shimmer: {
          '0%': { backgroundPosition: '100% 0' },
          '100%': { backgroundPosition: '-100% 0' },
        },
      },
    },
  },
  plugins: [],
};
