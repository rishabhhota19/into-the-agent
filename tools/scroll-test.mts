// VirtualScroll behaviour, run in Node with no browser:
//   npm test   (node --experimental-transform-types tools/scroll-test.mts: this repo's src/scroll/VirtualScroll.ts)
//   SCROLL_SRC=/path/to/VirtualScroll.ts node --experimental-transform-types tools/scroll-test.mts
// Cases 1-18: the existing behaviour (one swipe, one stop; inertia ignored; keys; touch). The rest: audit M35 (slow
// wheel notches), L9 (reduced motion cuts), L11 (a window pauses the glide; a travel drops it), M27 (keys belong to a
// keyboard-focused control), M34 (a touch on a control is the control's).
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

// The source imports '../util/noise' without an extension, as Vite allows: let Node find the .ts file.
register(
  'data:text/javascript,' +
    encodeURIComponent(`export async function resolve(s, c, next) {
      try { return await next(s, c); } catch (e) { if (s.startsWith('.') && !/\\.[cm]?[jt]s$/.test(s)) return next(s + '.ts', c); throw e; }
    }`),
);

// Just enough of a browser.
let clock = 0;
const perf = globalThis.performance as { now: () => number };
perf.now = () => clock;
class FakeElement {
  constructor(private readonly own = false, private readonly visible = false) {}
  closest(): unknown {
    return this.own ? this : null;
  }
  matches(sel: string): boolean {
    return sel === ':focus-visible' ? this.visible : this.own;
  }
  parentElement = null;
}
const g = globalThis as Record<string, unknown>;
g.Element = FakeElement;
g.HTMLElement = FakeElement;
g.window = { innerHeight: 800, addEventListener() {}, removeEventListener() {} };
g.document = { activeElement: null, body: { tag: 'body' } };
g.getComputedStyle = () => ({ overflowY: 'visible' });

const src = process.env.SCROLL_SRC ?? new URL('../src/scroll/VirtualScroll.ts', import.meta.url).pathname;
const { VirtualScroll } = (await import(pathToFileURL(src).href)) as { VirtualScroll: new (...a: unknown[]) => any };

// Three chambers; stops at 0, 500 | 1500 | 3000, 3500, 4000.
const SPANS = [
  { content: 1000, plunge: 500, stations: [0, 0.5] },
  { content: 1000, plunge: 500, stations: [0] },
  { content: 1000, plunge: 500, stations: [0, 0.5, 1] },
];
function make(reduced = false): { vs: any; pages: number[] } {
  // The older class took the canvas first.
  const vs = VirtualScroll.length >= 3 ? new VirtualScroll({ addEventListener() {} }, SPANS, reduced) : new VirtualScroll(SPANS, reduced);
  vs.enabled = true;
  const pages: number[] = [];
  const page = vs.page.bind(vs);
  vs.page = (dir: 1 | -1) => {
    pages.push(dir);
    page(dir);
  };
  return { vs, pages };
}
/** Feed wheel deltas: [dy, ms since the last event]. */
function wheel(vs: any, events: [number, number][]): void {
  for (const [dy, gap] of events) {
    clock += gap;
    vs.wheelDelta(dy, clock);
  }
}
/** A trackpad swipe: deltas climb to a peak, then the inertia falls away by `decay` every 16 ms. */
function swipe(dir: 1 | -1, decay = 0.92, peak = 60): [number, number][] {
  const out: [number, number][] = [];
  for (const d of [6, 18, 34, 50, peak]) out.push([dir * d, 16]);
  for (let d = peak * decay; d >= 1; d *= decay) out.push([dir * d, 16]);
  return out;
}
/** Run frames for `ms`, so a glide can land. */
function frames(vs: any, ms: number): void {
  for (let t = 0; t < ms; t += 16) {
    clock += 16;
    vs.update(0.016, 0.016);
  }
}
const key = (vs: any, k: string): void => vs.onKey({ key: k, altKey: false, ctrlKey: false, metaKey: false, preventDefault() {} });
const touch = (vs: any, type: 'onDown' | 'onMove' | 'onUp', y: number, extra: Record<string, unknown> = {}): void =>
  vs[type]({ pointerType: 'touch', clientY: y, target: null, ...extra });

const cases: [string, () => boolean][] = [
  ['1 a trackpad swipe takes one stop', () => { const { vs, pages } = make(); wheel(vs, swipe(1)); return pages.length === 1 && pages[0] === 1; }],
  ['2 a long inertia tail is still one swipe', () => { const { vs, pages } = make(); wheel(vs, swipe(1, 0.97)); return pages.length === 1; }],
  ['3 two swipes, a pause between, take two stops', () => { const { vs, pages } = make(); wheel(vs, swipe(1)); clock += 400; wheel(vs, swipe(1)); return pages.length === 2; }],
  ['4 a new swipe inside the old one\'s inertia is heard', () => {
    const { vs, pages } = make();
    const first = swipe(1).slice(0, 18); // stopped in its fall, deltas about 14
    wheel(vs, [...first, [20, 16], [40, 16], [60, 16], [70, 16]]);
    return pages.length === 2;
  }],
  ['5 a 100 px mouse notch takes one stop', () => { const { vs, pages } = make(); wheel(vs, [[100, 1000]]); return pages.length === 1; }],
  ['6 two notches 50 ms apart are one stop', () => { const { vs, pages } = make(); wheel(vs, [[100, 1000], [100, 50]]); return pages.length === 1; }],
  ['7 two notches 200 ms apart are two stops', () => { const { vs, pages } = make(); wheel(vs, [[100, 1000], [100, 200]]); return pages.length === 2; }],
  ['8 a swipe back inside a stream turns back', () => { const { vs, pages } = make(); wheel(vs, [...swipe(1).slice(0, 8), ...swipe(-1)]); return pages.join() === '1,-1'; }],
  ['9 jitter under the step takes nothing', () => { const { vs, pages } = make(); wheel(vs, [[3, 1000], [4, 16], [5, 16], [-2, 16], [6, 16], [3, 16]]); return pages.length === 0; }],
  ['10 disabled, nothing moves', () => { const { vs } = make(); vs.enabled = false; wheel(vs, swipe(1)); return vs.target === 0; }],
  ['11 more input the same way mid-glide is used up', () => { const { vs } = make(); vs.page(1); vs.page(1); vs.page(1); return vs.target === 500; }],
  ['12 input the other way mid-glide turns back', () => { const { vs } = make(); vs.page(1); frames(vs, 300); vs.page(-1); return vs.target === 0 && vs.glide?.chained === true; }],
  ['13 a glide lands exactly on its stop', () => { const { vs } = make(); vs.page(1); frames(vs, 2000); return vs.position === 500 && vs.glide === null; }],
  ['14 past the last stop nothing moves', () => { const { vs } = make(); vs.target = vs.position = 4000; vs.page(1); return vs.target === 4000; }],
  ['15 arrows and Space step, up and down', () => {
    const { vs } = make();
    key(vs, 'ArrowDown');
    frames(vs, 2000);
    key(vs, ' ');
    frames(vs, 2000);
    const down = vs.target;
    key(vs, 'ArrowUp');
    return down === 1500 && vs.target === 500;
  }],
  ['16 a touch swipe takes one stop, a second touch another', () => {
    const { vs, pages } = make();
    touch(vs, 'onDown', 500); touch(vs, 'onMove', 480); touch(vs, 'onMove', 450); touch(vs, 'onMove', 400); touch(vs, 'onUp', 400);
    frames(vs, 2000);
    touch(vs, 'onDown', 500); touch(vs, 'onMove', 440); touch(vs, 'onUp', 440);
    return pages.length === 2 && vs.target === 1500;
  }],
  ['17 a short flick counts on release; a mouse drag never pages', () => {
    const { vs, pages } = make();
    clock += 1000;
    touch(vs, 'onDown', 500); clock += 8; touch(vs, 'onMove', 480); clock += 8; touch(vs, 'onUp', 480);
    const flick = pages.length;
    vs.onDown({ pointerType: 'mouse', clientY: 500, target: null }); touch(vs, 'onMove', 300); touch(vs, 'onUp', 300);
    return flick === 1 && pages.length === 1;
  }],
  ['18 positions map to chamber, t, plunge', () => {
    const { vs } = make();
    const s = { chapter: 0, t: 0, u: 0, plunging: false, traveling: false };
    const a = { ...vs.stateAt(500, s) };
    const b = { ...vs.stateAt(1250, s) };
    const c = { ...vs.stateAt(1500, s) };
    return a.chapter === 0 && a.t === 0.5 && !a.plunging && b.chapter === 0 && b.plunging && b.u === 0.5 && c.chapter === 1 && c.t === 0;
  }],
  // --- M35: slow wheel notches ---
  ['M35a slow 4 px notches 300 ms apart take a stop', () => {
    const { vs, pages } = make();
    wheel(vs, Array.from({ length: 15 }, (): [number, number] => [4, 300]));
    return pages.length >= 1;
  }],
  ['M35b ...and one stop per push, not one per notch', () => {
    const { vs, pages } = make();
    wheel(vs, Array.from({ length: 30 }, (): [number, number] => [4, 300]));
    return pages.length === 2 && pages.every((d) => d === 1);
  }],
  ['M35c a quicker slow turn (8 px, 300 ms) steps in a few notches', () => {
    const { vs, pages } = make();
    wheel(vs, Array.from({ length: 5 }, (): [number, number] => [8, 300]));
    return pages.length === 1;
  }],
  ['M35d turning back starts again from nothing', () => {
    const { vs, pages } = make();
    wheel(vs, Array.from({ length: 6 }, (): [number, number] => [4, 300]));
    wheel(vs, Array.from({ length: 6 }, (): [number, number] => [-4, 300]));
    const none = pages.length === 0;
    wheel(vs, Array.from({ length: 10 }, (): [number, number] => [-4, 300]));
    return none && pages.length === 1 && pages[0] === -1;
  }],
  ['M35e a stray nudge every 2 s never adds up', () => {
    const { vs, pages } = make();
    wheel(vs, Array.from({ length: 12 }, (): [number, number] => [4, 2000]));
    return pages.length === 0;
  }],
  // --- L9: reduced motion cuts ---
  ['L9a reduced motion: a step is a cut, with no speed', () => {
    const { vs } = make(true);
    vs.page(1);
    vs.update(0.016, 0.016);
    return vs.position === 500 && vs.velocity === 0 && vs.smear === 0;
  }],
  ['L9b reduced motion: a travel is a cut', () => {
    const { vs } = make(true);
    vs.travel(2, 0);
    vs.update(0.016, 0.016);
    return vs.position === 3000 && vs.state.traveling === false && vs.state.chapter === 2;
  }],
  // --- L11: the glide and windows, the glide and travels ---
  ['L11a a paused glide holds and then carries on without a jump', () => {
    const { vs } = make();
    vs.page(1);
    frames(vs, 300);
    const at = vs.position;
    vs.pause();
    frames(vs, 3000);
    const held = vs.position === at;
    vs.resume();
    frames(vs, 16);
    const step = vs.position - at;
    frames(vs, 2000);
    return held && step > 0 && step < 40 && vs.position === 500;
  }],
  ['L11b a step asked for mid-travel waits for the travel; a travel drops a step', () => {
    const { vs } = make();
    vs.page(1);
    vs.travel(2, 0);
    const dropped = vs.glide === null;
    vs.page(1);
    return dropped && vs.target === 3000;
  }],
  // --- M27: keys and a keyboard-focused control ---
  ['M27 a keyboard-focused control keeps the keys; the page alone steps', () => {
    const { vs } = make();
    (globalThis as any).document.activeElement = new FakeElement(true, true);
    key(vs, 'ArrowDown');
    key(vs, ' ');
    const kept = vs.target === 0;
    (globalThis as any).document.activeElement = new FakeElement(true, false); // focus left by a mouse click
    key(vs, 'ArrowDown');
    (globalThis as any).document.activeElement = null;
    return kept && vs.target === 500;
  }],
  // --- M34: a touch on a control ---
  ['M34 a touch that starts on a link is the link\'s; on a card it pages', () => {
    const { vs, pages } = make();
    touch(vs, 'onDown', 500, { target: new FakeElement(true) }); touch(vs, 'onMove', 400); touch(vs, 'onUp', 400);
    const ignored = pages.length === 0;
    touch(vs, 'onDown', 500, { target: new FakeElement(false) }); touch(vs, 'onMove', 400); touch(vs, 'onUp', 400);
    return ignored && pages.length === 1;
  }],
];

let failed = 0;
for (const [name, run] of cases) {
  clock += 10_000;
  let ok = false;
  try {
    ok = run();
  } catch (err) {
    console.log(`  error: ${(err as Error).message}`);
  }
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}`);
}
console.log(`\n${cases.length - failed} of ${cases.length} passed (${src})`);
process.exit(failed ? 1 : 0);
