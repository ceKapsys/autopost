import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { APP_NAME } from './src/config'

export default defineConfig({
  build: { rollupOptions: { input: ['index.html', 'legal.html'] } },
  plugins: [
    react(),
    tailwindcss(),
    { name: 'app-name', transformIndexHtml: html => html.replaceAll('%APP_NAME%', APP_NAME) },
  ],
})
