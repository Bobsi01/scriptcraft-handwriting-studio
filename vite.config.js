import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    port: 8765,
    strictPort: false
  },
  worker: {
    format: 'es'
  },
  build: {
    target: 'es2022',
    minify: 'esbuild'
  }
});
