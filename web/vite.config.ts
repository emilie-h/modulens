import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/*
 * Content Security Policy: the browser only runs and loads the app's own files,
 * and the page cannot send data anywhere (connect-src 'none'). Applied to builds
 * only, because the dev server needs inline scripts to reload code.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'", // Verovio is WebAssembly
  "style-src 'self'",
  "img-src 'self' blob: data:", // score previews and the tab icon
  "font-src 'self'",
  "worker-src 'self'",
  "connect-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

/**
 * The headers a host should send. They matter because the <meta> tag below does
 * not reach the score-drawing worker, and cannot forbid framing.
 */
const SECURITY_HEADERS = {
  'Content-Security-Policy': `${CSP}; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
}

const cspMetaTag: Plugin = {
  name: 'csp-meta-tag',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP },
      injectTo: 'head-prepend',
    },
  ],
}

export default defineConfig({
  plugins: [react(), tailwindcss(), cspMetaTag],
  preview: { headers: SECURITY_HEADERS },
  worker: { format: 'es' },
  // Verovio embeds its WebAssembly and is large by nature.
  optimizeDeps: { exclude: ['verovio'] },
  build: { chunkSizeWarningLimit: 9000 },
})
