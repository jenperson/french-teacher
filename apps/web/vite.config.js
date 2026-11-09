import { defineConfig } from 'vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';

export default defineConfig({
  plugins: [tanstackStart()],
  server: {
    proxy: {
      '/api': 'http://localhost:8000',
    },
  },
});
