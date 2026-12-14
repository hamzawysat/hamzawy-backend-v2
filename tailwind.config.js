'use strict';

module.exports = {
  content: {
    relative: true,
    files: ['./frontend/**/*.html', './frontend/**/*.js']
  },
  theme: {
    extend: {
      fontFamily: { sans: ['Cairo', 'Tajawal', 'sans-serif'] },
      colors: {
        navy: {
          950: '#070D19',
          900: '#0B1528',
          800: '#13223F',
          700: '#1D325B'
        },
        gold: {
          400: '#FACC15',
          500: '#D4AF37',
          600: '#B59224'
        }
      }
    }
  },
  plugins: []
};
