import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { APP_NAME } from './src/config'

export default defineConfig(({ mode }) => {
  // Every VITE_ value ends up in the browser.
  if (Object.values(loadEnv(mode, process.cwd())).some(v => v.startsWith('sb_secret_'))) {
    throw new Error('A VITE_ value holds a secret key (sb_secret_...). Use the publishable key instead.')
  }
  return {
    build: { rollupOptions: { input: ['index.html', 'legal.html'] } },
    plugins: [
      react(),
      tailwindcss(),
      { name: 'app-name', transformIndexHtml: html => html.replaceAll('%APP_NAME%', APP_NAME) },
    ],
  }
})
