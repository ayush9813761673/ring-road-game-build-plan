import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2023',
    // Kept apart from public/assets so render.yaml can cache hashed files forever.
    assetsDir: 'build',
    // three.webgpu and Rapier (WASM inlined as base64) are each over the default 500 kB warning.
    chunkSizeWarningLimit: 6000,
  },
});
