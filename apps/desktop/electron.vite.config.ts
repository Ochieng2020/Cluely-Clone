import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

const developmentPort = 4317
const commonPolicy = [
  "default-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "img-src 'self' blob:",
  "font-src 'self'",
]
const productionPolicy = [
  ...commonPolicy,
  "script-src 'self'",
  "style-src 'self'",
].join('; ')
const developmentPolicy = [
  ...commonPolicy,
  "frame-ancestors 'none'",
  "script-src 'self' 'unsafe-inline'", // React's local refresh preamble.
  "style-src 'self' 'unsafe-inline'", // Vite's CSS refresh.
  `connect-src 'self' ws://127.0.0.1:${developmentPort}`,
].join('; ')

export default defineConfig({
  main: {
    build: { externalizeDeps: { exclude: ['@rehearsal/shared'] } },
  },
  preload: {
    build: {
      rollupOptions: {
        output: { format: 'cjs', entryFileNames: '[name].cjs' },
      },
    },
  },
  renderer: {
    build: { minify: true },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'renderer-content-security-policy',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler: () => [{
            tag: 'meta',
            attrs: { 'http-equiv': 'Content-Security-Policy', content: productionPolicy },
            injectTo: 'head-prepend',
          }],
        },
      },
    ],
    server: {
      host: '127.0.0.1',
      port: developmentPort,
      strictPort: true,
      headers: { 'Content-Security-Policy': developmentPolicy },
    },
  },
})
