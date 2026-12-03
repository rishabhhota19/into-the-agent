import { defineConfig, type Plugin } from 'vite';
import { NARROW, WIDE } from './src/ui/breakpoint';

/**
 * The one phone breakpoint (src/ui/breakpoint.ts) in the stylesheet: style.css writes `@media (--narrow)` and
 * `@media (--wide)`, and this writes in the same queries the code asks matchMedia, before Vite reads the CSS.
 */
function breakpoints(): Plugin {
  return {
    name: 'breakpoints',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('.css')) return null;
      return { code: code.replaceAll('(--narrow)', NARROW).replaceAll('(--wide)', WIDE), map: null };
    },
  };
}

// Relative base so the built page works from any folder, the artifact host included.
export default defineConfig({
  base: './',
  plugins: [breakpoints()],
  build: {
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 900,
  },
  server: { port: 5177 },
  preview: { port: 4177 },
});
