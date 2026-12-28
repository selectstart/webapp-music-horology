import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    // Vite builds only index.html unless told about the other pages.
    rolldownOptions: { input: ['index.html', 'features.html'] },
  },
});
