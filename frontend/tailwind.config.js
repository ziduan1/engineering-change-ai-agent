/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}', '!./src/**/* 2.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#0B1626', 2: '#12223A', 3: '#1B3150', line: '#24405F' },
        paper: { DEFAULT: '#EEF1F4', 2: '#E3E8EE', line: '#D5DCE4' },
        txt: { DEFAULT: '#13202F', 2: '#4E5E72', 3: '#5F6B7C' },
        agent: { DEFAULT: '#18B4CC', deep: '#0B7F93', soft: '#E3F6F9' },
        st: { req: '#3C6DF0', des: '#8A5CF5', asm: '#12A08A', dlv: '#E8820F' },
        ok: { DEFAULT: '#1F9D55', soft: '#E6F5EC' },
        wait: { DEFAULT: '#8F6200', soft: '#FBF3DC' },
        bad: { DEFAULT: '#D63B3B', soft: '#FCEBEB' },
      },
      fontFamily: {
        sans: ['"Microsoft YaHei UI"', '"Microsoft YaHei"', '"PingFang SC"', '"Noto Sans SC"', 'system-ui', 'sans-serif'],
        num: ['"Barlow Semi Condensed"', '"Microsoft YaHei UI"', 'sans-serif'],
      },
      borderRadius: { sm: '3px', DEFAULT: '5px', md: '6px', lg: '8px' },
    },
  },
  plugins: [],
}
