import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir: '../../',
  build: {
    target: 'es2022',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 1150,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('@stripe/')) return 'stripe-vendor';
          if (id.includes('maplibre-gl')) return 'map-vendor';
          if (id.includes('@tanstack/')) return 'query-vendor';
          if (id.includes('lucide-react') || id.includes('@radix-ui/')) return 'ui-vendor';
          if (id.includes('/zod/')) return 'validation-vendor';
          if (id.includes('/react-router')) return 'router-vendor';
          if (
            id.includes('/react/') ||
            id.includes('/react-dom/') ||
            id.includes('/scheduler/')
          ) {
            return 'react-vendor';
          }
          return undefined;
        }
      }
    }
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: process.env.VITE_API_PROXY_TARGET || 'http://localhost:3001',
        changeOrigin: false
      }
    }
  }
});
