import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      // Pasajero y Chofer tienen entrada propia; "/" es la vista de presentación y "/admin" el panel
      input: { main: 'index.html', pasajero: 'pasajero.html', chofer: 'chofer.html' },
      output: {
        manualChunks(id) {
          if (id.includes('officialRoutes.json')) return 'culiacan-routes-data';
          if (id.includes('node_modules/leaflet')) return 'vendor-leaflet';
          if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
          if (id.includes('node_modules/react')) return 'vendor-react';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    open: false,
    proxy: {
      '/api': {
        target: 'http://localhost:4000',
        changeOrigin: true,
      },
    },
  },
});
