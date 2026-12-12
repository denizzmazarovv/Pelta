/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Белый сайт: белый фон (и под фото), тёмно-синий текст и футер, бордовый — действия и выбранное.
        paper: '#FFFFFF',    // фон страниц, шапки, панелей
        photo: '#FFFFFF',    // фон фотографий товаров (каталог, страница товара, просмотр, корзина)
        ash: '#E8EBF1',      // светлые блоки (с синим оттенком)
        fog: '#EEF0F5',      // наведение на белом, блок итогов
        ink: '#1A2540',      // текст, линии, контурные кнопки (тёмно-синий)
        navy: '#131C30',     // футер, тёмные плашки
        smoke: '#222B3B',    // плитки товаров (сине-графитовый)
        coal: '#1D2534',
        mute: '#535A6B',     // вторичный текст (серый, читается и на ash)
        mist: '#A9AFBC',     // текст на тёмно-синем
        burgundy: {
          DEFAULT: '#56172A', // кнопки действий, выбранное, бейджи
          deep: '#3D0F1D',    // наведение на кнопку
          light: '#E8A7B5',   // ошибки на тёмно-синем фоне
        },
      },
      fontFamily: {
        logo: ['"Arya"', '"Fira Sans Condensed"', 'sans-serif'],
        display: ['"Fira Sans Condensed"', '"Arial Narrow"', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
        sans: ['"Inter"', 'system-ui', 'sans-serif'],
      },
      height: { header: '50px' },
      spacing: { header: '50px' },
      keyframes: {
        fadeIn: { '0%': { opacity: '0' }, '100%': { opacity: '1' } },
        slideLeft: { '0%': { transform: 'translateX(-100%)' }, '100%': { transform: 'translateX(0)' } },
        slideRight: { '0%': { transform: 'translateX(100%)' }, '100%': { transform: 'translateX(0)' } },
      },
      // Движение как у Maison Margiela (быстро, плавное замедление) и ERD (страницы, подчёркивание)
      transitionTimingFunction: {
        mm: 'cubic-bezier(0, 0, .58, 1)',
        erd: 'cubic-bezier(.57, .06, .05, .95)',
      },
      animation: {
        'fade-in': 'fadeIn .25s cubic-bezier(0,0,.58,1) both',
        'slide-left': 'slideLeft .3s cubic-bezier(0,0,.58,1) both',
        'slide-right': 'slideRight .3s cubic-bezier(0,0,.58,1) both',
        'page-in': 'fadeIn .5s cubic-bezier(.57,.06,.05,.95) both',
      },
    },
  },
  plugins: [],
};
