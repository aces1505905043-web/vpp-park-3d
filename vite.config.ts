import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
          if (!normalized.includes('/node_modules/')) {
            return undefined;
          }
          if (
            normalized.includes('/node_modules/echarts/') ||
            normalized.includes('/node_modules/zrender/')
          ) {
            return 'charts-vendor';
          }
          if (normalized.includes('/node_modules/three/')) {
            return 'three-core';
          }
          return undefined;
        },
      },
    },
  },
});
