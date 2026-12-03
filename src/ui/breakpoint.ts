/**
 * The one phone breakpoint, for the code and the stylesheet alike: the code asks `matchMedia(NARROW)`, and style.css
 * writes `@media (--narrow)` / `@media (--wide)`, which vite.config.ts turns into these same queries at build time.
 * (Three spellings of it, 639 and 640 among them, disagreed by a pixel before: audit L13.)
 */
export const NARROW_MAX_PX = 640;
export const NARROW = `(max-width: ${NARROW_MAX_PX}px)`;
export const WIDE = `(min-width: ${NARROW_MAX_PX + 1}px)`;
