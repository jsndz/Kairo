import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { createLogger, defineConfig, type Plugin, type ProxyOptions } from 'vite'
import tailwindcss from '@tailwindcss/vite'
import path from "path";

// https://vite.dev/config/
const target = process.env.KAIRO_API_TARGET ?? 'http://127.0.0.1:8080'
const proxy: Record<string, ProxyOptions> = {
  '/api': {
    target,
    ws: true,
    configure: (proxyServer) => {
      proxyServer.on('error', (err) => {
        const code = (err as NodeJS.ErrnoException).code
        if (code === 'EPIPE' || code === 'ECONNRESET') {
          return
        }
        console.error('[vite proxy error]', err)
      })
      proxyServer.on('proxyReqWs', (_proxyReq, _req, socket) => {
        socket.on('error', (err) => {
          const code = (err as NodeJS.ErrnoException).code
          if (code !== 'EPIPE' && code !== 'ECONNRESET') {
            console.error('[vite ws proxy error]', err)
          }
        })
      })
    },
  },
}

const logger = createLogger()
const baseError = logger.error.bind(logger)
logger.error = (msg, options) => {
  const code = (options?.error as NodeJS.ErrnoException | undefined)?.code
  if (msg.includes('ws proxy') && (code === 'EPIPE' || code === 'ECONNRESET' || msg.includes('EPIPE') || msg.includes('ECONNRESET'))) {
    return
  }
  baseError(msg, options)
}

function seoOriginPlugin(): Plugin {
  const siteUrl = (process.env.VITE_SITE_URL ?? '').replace(/\/+$/, '')
  return {
    name: 'kairo-seo-origin',
    transformIndexHtml(html) {
      if (!siteUrl) return html
      return html
        .replace(
          /<meta\s+property="og:image"\s+content="\/([^"]+)"\s*\/>/,
          `<meta property="og:image" content="${siteUrl}/$1" />`,
        )
        .replace(
          /<meta\s+name="twitter:image"\s+content="\/([^"]+)"\s*\/>/,
          `<meta name="twitter:image" content="${siteUrl}/$1" />`,
        )
        .replace(
          '</head>',
          `    <link rel="canonical" href="${siteUrl}/" />\n  </head>`,
        )
    },
  }
}

export default defineConfig({
  customLogger: logger,
  server: { proxy, strictPort: true },
  preview: { proxy },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
    seoOriginPlugin(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/remotion') || id.includes('node_modules/@remotion')) {
            return 'vendor-remotion'
          }
          if (id.includes('node_modules/wavesurfer.js')) {
            return 'vendor-wavesurfer'
          }
          if (id.includes('node_modules/gsap') || id.includes('node_modules/@gsap')) {
            return 'vendor-gsap'
          }
          if (id.includes('node_modules/radix-ui') || id.includes('node_modules/@radix-ui')) {
            return 'vendor-radix'
          }
          if (id.includes('node_modules/@dnd-kit')) {
            return 'vendor-dndkit'
          }
        },
      },
    },
  },
})
