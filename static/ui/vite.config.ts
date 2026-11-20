import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

function previewRoot(): Plugin {
  return {
    name: 'shipgate-preview-root',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url === '/' || req.url === '/index.html') req.url = '/preview.html';
        next();
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), previewRoot()],
  server: {
    host: '0.0.0.0',
    port: 4471,
    strictPort: true,
    fs: { allow: [path.resolve(__dirname, '../..')] },
  },
  build: {
    outDir: 'build',
    emptyOutDir: true,
    sourcemap: false,
  },
});
