/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          dark: '#0B0E14',
          panel: '#151921',
          accent: '#6366f1', // Indigo-500
          text: '#E2E8F0',
        }
      }
    },
  },
  plugins: [],
}
