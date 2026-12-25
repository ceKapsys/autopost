import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { legalText, publicEnv } from './scripts/public-env'
import { APP_NAME } from './src/config'

export default defineConfig(({ mode }) => {
  const all = loadEnv(mode, process.cwd(), '')
  const env = publicEnv(all)
  const text = legalText(all, APP_NAME)
  const missing = Object.entries(env).filter(([, value]) => !value).map(([name]) => name)
  if (missing.length) console.warn(`Not connected to a database: ${missing.join(' and ')} not found. See docs/SETUP.md, step 7.`)
  return {
    define: Object.fromEntries(Object.entries(env).map(([name, value]) => [`import.meta.env.${name}`, JSON.stringify(value)])),
    build: { rollupOptions: { input: ['index.html', 'privacy.html', 'terms.html', 'data-deletion.html', 'legal.html'] } },
    resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
    plugins: [
      react(),
      tailwindcss(),
      { name: 'texts', transformIndexHtml: html => Object.entries(text).reduce((h, [k, v]) => h.replaceAll(`%${k}%`, () => v), html) },
    ],
  }
})
