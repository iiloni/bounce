import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { tanstackRouter } from '@tanstack/router-plugin/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { buildChannel } from '../../scripts/build-channel.ts';

const channel = buildChannel(process.env.BOUNCE_CHANNEL);

export default defineConfig({
  define: {
    'import.meta.env.BOUNCE_CHANNEL': JSON.stringify(channel),
  },
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), tailwindcss()],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: {
    // Set by docker-compose.dev.yml so worktree stacks are reachable from the host
    // and over Tailscale.
    host: process.env.BOUNCE_DEV_HOST,
    allowedHosts: process.env.BOUNCE_DEV_ALLOWED_HOSTS?.split(','),
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Builds jsdom once per worker instead of once per file, which was most of the run.
    // Each file still gets a fresh module graph and globals.
    pool: 'vmThreads',
    // Worktree stacks often run together; keep test workers within host memory.
    maxWorkers: 2,
  },
});
