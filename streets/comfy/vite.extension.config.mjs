import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: __dirname,
  publicDir: false,
  build: {
    target: 'es2022',
    outDir: path.join(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
    minify: false,
    lib: {
      entry: path.join(__dirname, 'src/extension.ts'),
      formats: ['es'],
      fileName: () => 'town-extension.js',
    },
    rollupOptions: {
      external: [
        '../../scripts/app.js',
        '../../scripts/api.js',
      ],
    },
  },
});
