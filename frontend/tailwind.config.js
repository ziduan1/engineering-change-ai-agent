/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: '#0f172a',
        signal: '#22d3ee',
        amberline: '#f59e0b',
      },
      boxShadow: {
        panel: '0 12px 30px rgba(15, 23, 42, .08)',
      },
    },
  },
  plugins: [],
}
