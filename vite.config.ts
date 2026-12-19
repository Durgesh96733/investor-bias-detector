import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, type Plugin } from 'vite';

/**
 * index.html carries the production Content-Security-Policy. The dev server needs
 * inline styles/scripts for hot reload, so the meta tag is removed in `vite dev` only.
 */
function stripCspInDev(): Plugin {
  return {
    name: 'strip-csp-in-dev',
    apply: 'serve',
    transformIndexHtml(html) {
      const start = html.indexOf('<meta http-equiv="Content-Security-Policy"');
      if (start < 0) return html;
      const end = html.indexOf('>', start);
      return html.slice(0, start) + html.slice(end + 1);
    },
  };
}

export default defineConfig({
  base: '/investor-bias-detector/',
  plugins: [react(), tailwindcss(), stripCspInDev()],
  worker: { format: 'es' },
  build: { target: 'es2022', sourcemap: false },
});
