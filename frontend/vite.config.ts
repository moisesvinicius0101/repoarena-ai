import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

const target = process.env.API_PROXY_TARGET || 'http://127.0.0.1:8000'
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: { '^/(audit|feedback)$': { target, changeOrigin: true } },
  },
  test: { environment: 'jsdom', setupFiles: ['./tests/setup.ts'] },
})
