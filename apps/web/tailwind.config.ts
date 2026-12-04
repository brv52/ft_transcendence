import type { Config } from 'tailwindcss';

// Colors come from CSS variables (src/index.css) so the dark/light themes swap at runtime.
const token = (name: string) => `hsl(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: ['class'],
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    container: { center: true, padding: '1rem', screens: { '2xl': '1280px' } },
    extend: {
      colors: {
        bg: token('bg'),
        fg: token('fg'),
        muted: { DEFAULT: token('muted'), fg: token('muted-fg') },
        card: { DEFAULT: token('card'), fg: token('fg') },
        border: token('border'),
        ring: token('primary'),
        primary: { DEFAULT: token('primary'), fg: token('primary-fg') },
        danger: { DEFAULT: token('danger'), fg: token('primary-fg') },
        warning: token('warning'),
        tier: {
          bronze: token('tier-bronze'),
          silver: token('tier-silver'),
          gold: token('tier-gold'),
        },
        cat: {
          web: token('cat-web'),
          crypto: token('cat-crypto'),
          pwn: token('cat-pwn'),
          forensics: token('cat-forensics'),
          rev: token('cat-rev'),
          misc: token('cat-misc'),
        },
      },
      fontFamily: {
        mono: [
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Consolas',
          'Liberation Mono',
          'monospace',
        ],
        sans: [
          'system-ui',
          '-apple-system',
          'Segoe UI',
          'Roboto',
          'Helvetica Neue',
          'Arial',
          'sans-serif',
        ],
      },
      borderRadius: { lg: '0.5rem', md: '0.375rem', sm: '0.25rem' },
      keyframes: {
        'badge-pop': {
          '0%': { transform: 'scale(0.4) rotate(-20deg)', opacity: '0' },
          '60%': { transform: 'scale(1.15) rotate(6deg)', opacity: '1' },
          '100%': { transform: 'scale(1) rotate(0)' },
        },
      },
      animation: { 'badge-pop': 'badge-pop 600ms ease-out both' },
    },
  },
  plugins: [],
} satisfies Config;
