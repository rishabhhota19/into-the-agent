/**
 * The education board's picture: dark green slate with old chalk dust, each entry in chalk (degree, school, then dates
 * and the grade), a short chalk rule between entries. Drawn once, on a canvas the Board uploads and then releases.
 */

/** A free handwriting face from Google Fonts (index.html loads it); the site's own face stands in if it is late. */
export const CHALK_FONT = '"Caveat", "Instrument Sans", system-ui, sans-serif';

/** One line of his education as the content build writes it: degree, school, dates, grade. */
export interface Entry {
  degree: string;
  school: string;
  dates: string;
  grade: string;
}

/** Each entry's three lines, in sizes relative to the degree's. */
const SCHOOL_K = 0.66;
const DATES_K = 0.6;
/** The board's own pitch from one baseline to the next (of the degree's size), kept unless the ink needs more. */
const PITCH_SCHOOL = 0.86;
const PITCH_DATES = 0.76;
/** Clear space the ink of two lines in an entry always keeps between them (of the size). */
const CLEAR = 0.06;
/**
 * The band between two entries that holds the rule: the rule's own height (its slant and its width, a pixel of
 * antialiasing either side) and at least GAP_MIN of the size around it, at most GAP_MAX. The rule is drawn in the
 * slate's pixels, not the text's size: with many entries on a small slate it would fill a band sized from the text.
 */
const GAP_MIN = 0.5;
const GAP_MAX = 1.5;
/** The rule, at the 1600 px slate: its length, its width, how much higher its right end is. */
const RULE_LEN = 180;
const RULE_W = 3;
const RULE_SLANT = 2.8;
/** The largest size, at the 1600 px slate. */
const SIZE_MAX = 96;

const font = (px: number): string => `600 ${px.toFixed(2)}px ${CHALK_FONT}`;
const dateLine = (e: Entry): string => (e.grade ? `${e.dates}   ${e.grade}` : e.dates);

/** Where one entry's lines go at a size: baselines from the entry's top, its height, and its widest line. */
interface Placed {
  base: [number, number, number];
  height: number;
  widest: number;
}

/**
 * One entry laid out from its measured ink (actualBoundingBox), so nothing of it can touch the rule: its top is the
 * degree's highest ink, its bottom the date line's lowest, and each baseline keeps the board's pitch unless the ink of
 * the lines either side needs more.
 */
function placeEntry(c: CanvasRenderingContext2D, e: Entry, size: number): Placed {
  const ink = (text: string, px: number): TextMetrics => {
    c.font = font(px);
    return c.measureText(text);
  };
  const a = ink(e.degree, size);
  const b = ink(e.school, size * SCHOOL_K);
  const d = ink(dateLine(e), size * DATES_K);
  const b1 = a.actualBoundingBoxAscent;
  const b2 = b1 + Math.max(PITCH_SCHOOL * size, a.actualBoundingBoxDescent + CLEAR * size + b.actualBoundingBoxAscent);
  const b3 = b2 + Math.max(PITCH_DATES * size, b.actualBoundingBoxDescent + CLEAR * size + d.actualBoundingBoxAscent);
  return { base: [b1, b2, b3], height: b3 + d.actualBoundingBoxDescent, widest: Math.max(a.width, b.width, d.width) };
}

/**
 * The layout of every entry on a slate of this size: one size for all of them, as large as fits the board's height
 * (entries and the bands between) and its width (the widest line), measured, not guessed from ratios. Audit 3d#1: the
 * rule was put at a fixed share of a fixed block while the dates' baseline grew with the size, and the rule struck
 * through the dates whenever Caveat had loaded.
 */
export function layoutSlate(
  c: CanvasRenderingContext2D,
  entries: Entry[],
  width: number,
  height: number,
): { size: number; tops: number[]; placed: Placed[]; rules: number[] } {
  const s = width / 1600;
  const top = 92 * s;
  const usable = height - top - 84 * s;
  const maxW = width - 2 * 110 * s;
  const n = entries.length;
  const rule = (RULE_SLANT + RULE_W) * s + 2;
  let size = SIZE_MAX * s;
  let placed: Placed[] = [];
  // Ink scales with the size, so one correction nearly lands; a few more absorb what rounding and hinting leave.
  for (let pass = 0; pass < 6; pass++) {
    placed = entries.map((e) => placeEntry(c, e, size));
    const tall = placed.reduce((sum, p) => sum + p.height, 0) + Math.max(0, n - 1) * (GAP_MIN * size + rule);
    const wide = placed.reduce((w, p) => Math.max(w, p.widest), 0);
    const r = Math.min(1, usable / Math.max(1, tall), maxW / Math.max(1, wide));
    if (r > 0.999) break;
    size *= r * 0.998;
  }
  // The room left over goes into the bands, so the entries fill the board, up to GAP_MAX; any more stays at the bottom.
  const inked = placed.reduce((sum, p) => sum + p.height, 0);
  const gap = n > 1 ? Math.min(GAP_MAX * size + rule, Math.max(GAP_MIN * size + rule, (usable - inked) / (n - 1))) : 0;
  const tops: number[] = [];
  const rules: number[] = [];
  let y = top;
  placed.forEach((p, i) => {
    tops.push(y);
    y += p.height;
    // The rule in the middle of the band: as far from the dates above as from the next degree's ink below.
    if (i < n - 1) rules.push(y + gap / 2);
    y += gap;
  });
  return { size, tops, placed, rules };
}

export function drawSlate(entries: Entry[], width: number, height: number): HTMLCanvasElement {
  const s = width / 1600;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#30503c');
  bg.addColorStop(1, '#223a2c');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);
  // Old chalk dust and the arcs of an eraser, the same every time (a fixed sequence, not chance).
  let seed = 7;
  const next = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 26; i++) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(236, 240, 228, 0.05)');
    g.addColorStop(1, 'rgba(236, 240, 228, 0)');
    ctx.save();
    ctx.translate(next() * width, next() * height);
    ctx.scale((120 + next() * 260) * s, (50 + next() * 110) * s);
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = 'rgba(236, 240, 228, 0.035)';
  ctx.lineCap = 'round';
  for (let i = 0; i < 7; i++) {
    ctx.lineWidth = (60 + next() * 50) * s;
    ctx.beginPath();
    const x = next() * width;
    const y = next() * height;
    ctx.arc(x, y, (260 + next() * 300) * s, -0.6 - next(), 0.4 + next());
    ctx.stroke();
  }

  // The chalk, on a layer of its own so its grain does not touch the slate.
  const chalk = document.createElement('canvas');
  chalk.width = width;
  chalk.height = height;
  const c = chalk.getContext('2d')!;
  const marginX = 110 * s;
  const { size, tops, placed, rules } = layoutSlate(c, entries, width, height);
  c.textBaseline = 'alphabetic';
  c.shadowColor = 'rgba(250, 250, 240, 0.35)';
  c.shadowBlur = 5 * s;
  entries.forEach((e, i) => {
    const y = tops[i];
    const [b1, b2, b3] = placed[i].base;
    c.fillStyle = 'rgba(246, 245, 234, 0.96)';
    c.font = font(size);
    c.fillText(e.degree, marginX, y + b1);
    c.fillStyle = 'rgba(232, 236, 222, 0.88)';
    c.font = font(size * SCHOOL_K);
    c.fillText(e.school, marginX, y + b2);
    c.font = font(size * DATES_K);
    c.fillText(e.dates, marginX, y + b3);
    if (e.grade) {
      // The grade in yellow chalk, after the dates.
      const at = marginX + c.measureText(`${e.dates}   `).width;
      c.fillStyle = 'rgba(244, 214, 122, 0.95)';
      c.fillText(e.grade, at, y + b3);
    }
  });
  // A short chalk rule between entries, a little aslant, as a hand draws it.
  c.shadowBlur = 0;
  c.strokeStyle = 'rgba(232, 236, 222, 0.28)';
  c.lineWidth = RULE_W * s;
  for (const y of rules) {
    c.beginPath();
    c.moveTo(marginX, y + (RULE_SLANT / 2) * s);
    c.lineTo(marginX + RULE_LEN * s, y - (RULE_SLANT / 2) * s);
    c.stroke();
  }
  // Chalk grain: every stroke loses a little here and there.
  const img = c.getImageData(0, 0, width, height);
  const px = img.data;
  for (let i = 3, p = 0; i < px.length; i += 4, p++) {
    if (px[i] === 0) continue;
    const h = Math.imul(p ^ (p >>> 7), 0x2c1b3c6d) >>> 24;
    px[i] = (px[i] * (150 + (h % 106))) >> 8;
  }
  c.putImageData(img, 0, 0);
  ctx.drawImage(chalk, 0, 0);
  // The chalk layer is done with: let its pixels go now rather than when the collector finds it.
  chalk.width = chalk.height = 0;
  return canvas;
}
