/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        vpp: {
          bg: '#060b16',
          panel: '#0a1426',
          border: '#1c3354',
          pv: '#f59e0b',
          storage: '#10b981',
          grid: '#38bdf8',
          peak: '#f43f5e',
          dr: '#a855f7',
        },
      },
      fontFamily: {
        sans: [
          '"PingFang SC"',
          '"Microsoft YaHei"',
          '"Noto Sans SC"',
          'Inter',
          'system-ui',
          '-apple-system',
          'sans-serif',
        ],
        mono: ['"JetBrains Mono"', '"Cascadia Code"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        'vpp-panel': '0 12px 40px -12px rgba(2, 8, 23, 0.78), inset 0 1px 0 0 rgba(148, 163, 184, 0.14)',
        'vpp-glow-cyan': '0 0 20px rgba(56, 189, 248, 0.25)',
        'vpp-glow-emerald': '0 0 20px rgba(16, 185, 129, 0.25)',
        'vpp-glow-amber': '0 0 20px rgba(245, 158, 11, 0.25)',
      },
      keyframes: {
        'pulse-soft': {
          '0%, 100%': { opacity: '1' },
          '50%': { opacity: '0.55' },
        },
      },
      animation: {
        'pulse-soft': 'pulse-soft 2.4s cubic-bezier(0.4, 0, 0.6, 1) infinite',
      },
    },
  },
  plugins: [],
};
