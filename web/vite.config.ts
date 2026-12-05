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
  "script-src 'self' 'wasm-unsafe-eval'", // Verovio is WebAssembly; text still cannot run as code
  "style-src 'self'",
  "img-src 'self' blob: data:", // score previews and the tab icon
  "font-src 'self'",
  "worker-src 'self'",
  "connect-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  // No text becomes HTML or script, whatever the code does (src/core/trustedTypes.ts).
  "require-trusted-types-for 'script'",
  "trusted-types default",
].join('; ')

/**
 * The headers a host should send. They matter because the <meta> tag below does
 * not reach the score-drawing worker, and cannot forbid framing.
 */
const SECURITY_HEADERS = {
  'Content-Security-Policy': `${CSP}; frame-ancestors 'none'`,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY', // frame-ancestors, for browsers that do not read it
  // Other sites get no hold on this window, and cannot load its files into theirs.
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  // The app asks for none of these, so nothing in it may.
  'Permissions-Policy':
    'accelerometer=(), camera=(), display-capture=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), midi=(), payment=(), serial=(), usb=()',
}

const BOT_CHECK_ORIGIN = 'https://challenges.cloudflare.com'

/** Lets a policy reach the PDF service the app was built for, and its upload storage. */
function allowService(policy: string, ...addresses: string[]): string {
  const sources = addresses
    .filter(Boolean)
    .map((address) => (address.startsWith('/') ? "'self'" : new URL(address).origin))
  if (!sources.length) return policy
  return policy.replace("connect-src 'none'", `connect-src ${sources.join(' ')}`)
}

/** Lets a build with a robot check (src/core/botCheck.ts) load Cloudflare's widget. */
function allowBotCheck(policy: string, siteKey?: string): string {
  if (!siteKey) return policy
  return policy
    .replace(/script-src [^;]+/, `$& ${BOT_CHECK_ORIGIN}`)
    .replace("frame-src 'none'", `frame-src ${BOT_CHECK_ORIGIN}`)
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
  const forBuild = (policy: string) =>
    allowBotCheck(allowService(policy, ...services), env.VITE_TURNSTILE_SITE_KEY)
  return {
    plugins: [react(), tailwindcss(), cspMetaTag(forBuild(CSP))],
    // /api reaches the recognition service on this machine: python -m app.api (in server/).
    server: {
      proxy: {
        '/api': { target: 'http://127.0.0.1:8000', rewrite: (path) => path.replace(/^\/api/, '') },
      },
    },
    preview: {
      headers: {
        ...SECURITY_HEADERS,
        'Content-Security-Policy': forBuild(SECURITY_HEADERS['Content-Security-Policy']),
      },
    },
    worker: { format: 'es' },
    // Verovio embeds its WebAssembly and is large by nature.
    optimizeDeps: { exclude: ['verovio'] },
    build: { chunkSizeWarningLimit: 9000 },
  }
})
