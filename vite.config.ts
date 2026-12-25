import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { publicEnv } from './scripts/public-env'
import { APP_NAME } from './src/config'

export default defineConfig(({ mode }) => {
  const env = publicEnv(loadEnv(mode, process.cwd(), ''))
  const missing = Object.entries(env).filter(([, value]) => !value).map(([name]) => name)
  if (missing.length) console.warn(`Not connected to a database: ${missing.join(' and ')} not found. See docs/SETUP.md, step 7.`)
  return {
    define: Object.fromEntries(Object.entries(env).map(([name, value]) => [`import.meta.env.${name}`, JSON.stringify(value)])),
    build: { rollupOptions: { input: ['index.html', 'legal.html'] } },
    plugins: [
      react(),
      tailwindcss(),
      { name: 'app-name', transformIndexHtml: html => html.replaceAll('%APP_NAME%', APP_NAME) },
    ],
  }
})
