/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Dev server proxies the API and the WebSocket to a local API (pnpm --filter @flaghub/api dev);
// in production the WAF serves the build and proxies the same paths.
const api = process.env.VITE_API_PROXY ?? 'http://localhost:3000';
// Behind the WAF (./flaghub dev) the browser reaches HMR through the public HTTPS port.
const hmrClientPort = process.env.VITE_HMR_CLIENT_PORT
  ? Number(process.env.VITE_HMR_CLIENT_PORT)
  : undefined;

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    ...(hmrClientPort
      ? { hmr: { clientPort: hmrClientPort, protocol: 'wss' }, allowedHosts: true as const }
      : {}),
    // Bind mounts from some hosts (WSL, macOS) do not deliver inotify events.
    watch: process.env.VITE_USE_POLLING === '1' ? { usePolling: true, interval: 300 } : undefined,
    proxy: {
      '/api': { target: api, changeOrigin: true },
      '/socket.io': { target: api, ws: true, changeOrigin: true },
    },
  },
  build: {
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        // Stable vendor chunks: app deploys do not invalidate the cached libraries.
        manualChunks: {
          react: ['react', 'react-dom', 'react-router-dom'],
          data: ['@tanstack/react-query', 'react-hook-form', '@hookform/resolvers', 'zod'],
          ui: [
            '@radix-ui/react-dialog',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-checkbox',
            '@radix-ui/react-label',
            '@radix-ui/react-slot',
            'sonner',
            'lucide-react',
          ],
          socket: ['socket.io-client'],
        },
      },
    },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    // Interaction-heavy tests need headroom on busy CI runners (passing tests are not slowed).
    testTimeout: 20_000,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/main.tsx', 'src/test/**', 'src/**/*.test.{ts,tsx}', 'src/vite-env.d.ts'],
      thresholds: { lines: 85, functions: 80, branches: 75, statements: 85 },
    },
  },
});
