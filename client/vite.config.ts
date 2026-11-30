import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { createLogger, defineConfig, type ProxyOptions } from 'vite'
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

export default defineConfig({
  customLogger: logger,
  server: { proxy, strictPort: true },
  preview: { proxy },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
})
