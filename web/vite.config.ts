import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the API runs in `wrangler dev` on :8787 and Vite proxies to it.
const api = 'http://localhost:8787';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: api, ws: true },
      '/mcp': api,
      '/oauth/token': api,
      '/oauth/register': api,
      '/oauth/revoke': api,
      '/.well-known': api,
      '/cal': api,
    },
  },
  build: { target: 'es2022', sourcemap: true },
});
