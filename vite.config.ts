import { defineConfig, type Plugin } from 'vite';
import { NARROW, WIDE } from './src/ui/breakpoint';

/**
 * The one phone breakpoint (src/ui/breakpoint.ts) in the stylesheet: style.css writes `@media (--narrow)` and
 * `@media (--wide)`, and this writes in the same queries the code asks matchMedia, before Vite reads the CSS. WIDE is
 * a negated query, which `and` cannot join to another condition (it would negate the whole of it): `(--wide)` must
 * stand alone in its @media, with any other condition nested inside, and the build stops on anything else.
 */
function breakpoints(): Plugin {
  return {
    name: 'breakpoints',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('.css')) return null;
      const uses = code.match(/\(--wide\)/g)?.length ?? 0;
      const alone = code.match(/@media\s*\(--wide\)\s*\{/g)?.length ?? 0;
      if (uses !== alone) this.error(`${id}: write (--wide) alone, as \`@media (--wide) { @media (other) { ... } }\`; it is a negated query`);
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
