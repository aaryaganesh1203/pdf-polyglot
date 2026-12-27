import { defineConfig } from 'vite';

export default defineConfig({
  base: './',
  // The fonts and sample lines come from ../test.
  server: { fs: { allow: ['..'] } },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    rolldownOptions: { input: ['index.html', 'scores.html'] },
  },
  // Set by GitHub Actions, for the link to the code.
  define: { __REPO__: JSON.stringify(process.env.GITHUB_REPOSITORY ?? '') },
});
