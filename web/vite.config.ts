import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

/*
 * Content Security Policy: the browser only runs and loads the app's own files,
 * and the page cannot send data anywhere (connect-src 'none'), unless the build
 * names a PDF service. Applied to builds only, because the dev server needs inline
 * scripts to reload code.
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

/** Lets a policy reach the PDF service the app was built for, and its upload storage. */
function allowService(policy: string, ...addresses: string[]): string {
  const sources = addresses
    .filter(Boolean)
    .map((address) => (address.startsWith('/') ? "'self'" : new URL(address).origin))
  if (!sources.length) return policy
  return policy.replace("connect-src 'none'", `connect-src ${sources.join(' ')}`)
}

const cspMetaTag = (policy: string): Plugin => ({
  name: 'csp-meta-tag',
  apply: 'build',
  transformIndexHtml: () => [
    {
      tag: 'meta',
      attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
      injectTo: 'head-prepend',
    },
  ],
})

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname)
  const services = [env.VITE_PDF_SERVICE_URL ?? '', env.VITE_PDF_STORAGE_URL ?? '']
  const policy = SECURITY_HEADERS['Content-Security-Policy']
  return {
    plugins: [react(), tailwindcss(), cspMetaTag(allowService(CSP, ...services))],
    // /api reaches the recognition service on this machine: python -m app.api (in server/).
    server: {
      proxy: {
        '/api': { target: 'http://127.0.0.1:8000', rewrite: (path) => path.replace(/^\/api/, '') },
      },
    },
    preview: {
      headers: { ...SECURITY_HEADERS, 'Content-Security-Policy': allowService(policy, ...services) },
    },
    worker: { format: 'es' },
    // Verovio embeds its WebAssembly and is large by nature.
    optimizeDeps: { exclude: ['verovio'] },
    build: { chunkSizeWarningLimit: 9000 },
  }
})
