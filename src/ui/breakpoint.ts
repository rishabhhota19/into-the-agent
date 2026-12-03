/**
 * The one phone breakpoint, for the code and the stylesheet alike: the code asks `matchMedia(NARROW)`, and style.css
 * writes `@media (--narrow)` / `@media (--wide)`, which vite.config.ts turns into these same queries at build time.
 * (Three spellings of it, 639 and 640 among them, disagreed by a pixel before: audit L13.)
 *
 * WIDE is NARROW's exact complement, so every width is one or the other. `(min-width: 641px)` left a gap: media
 * queries read the fractional viewport width, and at 110 % zoom a window can be 640.9 CSS px wide, where neither
 * matched and the code and the stylesheet disagreed on the layout (audit 3d#5). A negated query cannot be joined to
 * another with `and`, so the stylesheet writes `@media (--wide)` alone and nests any other condition inside it; the
 * build refuses anything else (vite.config.ts).
 */
export const NARROW_MAX_PX = 640;
export const NARROW = `(max-width: ${NARROW_MAX_PX}px)`;
export const WIDE = `not all and ${NARROW}`;
