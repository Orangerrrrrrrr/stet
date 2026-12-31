/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        canvas: '#F2F1EC',
        paper: '#F7F6F2',
        surface: '#FFFFFF',
        hairline: 'rgba(29, 29, 31, 0.08)',
        'hairline-strong': 'rgba(29, 29, 31, 0.14)',
        ink: '#1D1D1F',
        'ink-secondary': '#4A4A4F',
        muted: '#7B7B80',
        cinnabar: {
          DEFAULT: '#C93B2B',
          soft: 'rgba(201, 59, 43, 0.08)',
          border: 'rgba(201, 59, 43, 0.22)',
        },
        navy: {
          DEFAULT: '#1D4E89',
          soft: 'rgba(29, 78, 137, 0.08)',
          border: 'rgba(29, 78, 137, 0.22)',
        },
        sage: {
          DEFAULT: '#1F7A54',
          soft: 'rgba(31, 122, 84, 0.08)',
          border: 'rgba(31, 122, 84, 0.22)',
        },
        amberink: {
          DEFAULT: '#9A6016',
          soft: 'rgba(154, 96, 22, 0.09)',
          border: 'rgba(154, 96, 22, 0.24)',
        },
      },
      fontFamily: {
        serif: ['"Newsreader"', '"Noto Serif SC"', '"Songti SC"', 'Georgia', 'serif'],
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"SF Pro Text"',
          '"Inter"',
          '"Noto Sans SC"',
          '"PingFang SC"',
          'sans-serif',
        ],
        mono: ['"JetBrains Mono"', '"SF Mono"', 'Menlo', 'Consolas', 'monospace'],
      },
      borderRadius: {
        squircle: '22px',
        card: '18px',
        pill: '9999px',
      },
      boxShadow: {
        'glass-sm':
          '0 2px 10px -2px rgba(29, 29, 31, 0.05), 0 1px 2px rgba(29, 29, 31, 0.03), inset 0 1px 0 rgba(255, 255, 255, 0.85)',
        'glass-md':
          '0 12px 32px -8px rgba(29, 29, 31, 0.08), 0 2px 6px rgba(29, 29, 31, 0.03), inset 0 1px 0 rgba(255, 255, 255, 0.9)',
        'glass-lg':
          '0 24px 60px -12px rgba(29, 29, 31, 0.14), 0 4px 16px -4px rgba(29, 29, 31, 0.06), inset 0 1px 0 rgba(255, 255, 255, 0.92)',
        sheet:
          '0 14px 40px -12px rgba(29, 29, 31, 0.07), 0 2px 8px rgba(29, 29, 31, 0.03), inset 0 1px 0 rgba(255, 255, 255, 0.95)',
      },
    },
  },
  plugins: [],
};
