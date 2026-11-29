import { defineConfig } from 'vite';
import { modelRoute } from './server/model-route.mjs';

export default defineConfig(({ mode }) => ({
  plugins: mode === 'public-demo' ? [] : [{
    name: 'voicelens-local-model-api',
    configureServer(server) {
      server.middlewares.use(modelRoute());
    },
    configurePreviewServer(server) {
      server.middlewares.use(modelRoute());
    },
  }],
}));
