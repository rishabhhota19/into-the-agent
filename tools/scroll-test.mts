// VirtualScroll behaviour, run in Node with no browser:
//   npm test   (node --experimental-transform-types tools/scroll-test.mts: this repo's src/scroll/VirtualScroll.ts)
//   SCROLL_SRC=/path/to/VirtualScroll.ts node --experimental-transform-types tools/scroll-test.mts
// Cases 1-18: the existing behaviour (one swipe, one stop; inertia ignored; keys; touch). The rest: audit M35 (slow
// wheel notches), L9 (reduced motion cuts), L11 (a window pauses the glide; a travel drops it), M27 (keys belong to a
// keyboard-focused control), M34 (a touch on a control is the control's), and the review of the 3D fixes: 3d#0 (which
// keys which control keeps), 3d#2 (one finger at a time), 3d#4 (a swipe that starts on a link pages), 3d#7 (the wheel
// over a list that scrolls itself).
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
/**
 * An element of one kind: 'a[href]', 'button', 'input', '#agent' or '' (a plain card), as the selectors name them;
 * `visible` is :focus-visible. With `scroll` it is a list that scrolls itself (overflow-y auto), at that scrollTop.
 */
class FakeElement {
  scrollTop = 0;
  scrollHeight = 100;
  clientHeight = 100;
  overflowY = 'visible';
  constructor(
    private readonly kind = '',
    private readonly visible = false,
    readonly parentElement: FakeElement | null = null,
  ) {}
  static list(scrollTop: number, parent: FakeElement | null = null): FakeElement {
    const el = new FakeElement('', false, parent);
    Object.assign(el, { scrollTop, scrollHeight: 300, clientHeight: 100, overflowY: 'auto' });
    return el;
  }
  matches(sel: string): boolean {
    if (sel === ':focus-visible') return this.visible;
    return this.kind !== '' && sel.split(',').some((s) => s.trim() === this.kind);
  }
  closest(sel: string): FakeElement | null {
    return this.matches(sel) ? this : (this.parentElement?.closest(sel) ?? null);
  }
}
const g = globalThis as Record<string, unknown>;
g.Element = FakeElement;
g.HTMLElement = FakeElement;
g.window = { innerHeight: 800, addEventListener() {}, removeEventListener() {} };
g.document = { activeElement: null, body: { tag: 'body' } };
g.getComputedStyle = (el: FakeElement) => ({ overflowY: el.overflowY });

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
  vs[type]({ pointerType: 'touch', pointerId: 1, clientY: y, target: null, ...extra });
/** A click as the window's capturing listener hears it; true when it was let through. */
function click(vs: any, detail = 1): boolean {
  let through = true;
  vs.onClick({ detail, preventDefault() { through = false; }, stopPropagation() {} });
  return through;
}
/** A wheel event over `target`; true when it was left to the browser (not prevented). */
function wheelOver(vs: any, target: unknown, deltaY: number, gap = 16): boolean {
  clock += gap;
  let left = true;
  vs.onWheel({ target, deltaY, deltaMode: 0, preventDefault() { left = false; } });
  return left;
}
const focus = (el: unknown): void => { (globalThis as any).document.activeElement = el; };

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
    vs.onDown({ pointerType: 'mouse', pointerId: 1, clientY: 500, target: null }); touch(vs, 'onMove', 300); touch(vs, 'onUp', 300);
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
  // --- M27, 3d#0: which keys a focused control keeps ---
  ['M27 a keyboard-focused field keeps every key; a button keeps Space; the page alone steps', () => {
    const { vs } = make();
    focus(new FakeElement('input', true));
    key(vs, 'ArrowDown'); key(vs, ' '); key(vs, 'PageDown');
    const field = vs.target === 0;
    focus(new FakeElement('button', true));
    key(vs, ' ');
    const space = vs.target === 0;
    focus(new FakeElement('button', false)); // focus left by a mouse click: Space pages
    key(vs, ' ');
    focus(null);
    return field && space && vs.target === 500;
  }],
  ['3d#0 a keyboard-focused rail button or link still steps on the arrows and Page keys', () => {
    const { vs } = make();
    focus(new FakeElement('button', true));
    key(vs, 'ArrowDown');
    frames(vs, 2000);
    const button = vs.target === 500;
    focus(new FakeElement('a[href]', true));
    key(vs, 'PageDown');
    frames(vs, 2000);
    const link = vs.target === 1500;
    key(vs, ' '); // Space on a focused link scrolls natively: here it steps
    frames(vs, 2000);
    focus(null);
    return button && link && vs.target === 3000;
  }],
  ['3d#0 a focused list that scrolls itself keeps the arrows while it can move that way', () => {
    const { vs } = make();
    const list = FakeElement.list(0);
    focus(list);
    key(vs, 'ArrowDown');
    const kept = vs.target === 0;
    key(vs, 'ArrowUp'); // at its top it cannot move up: the descent's (and there is no stop above)
    list.scrollTop = 200; // at its bottom
    key(vs, 'ArrowDown');
    focus(null);
    return kept && vs.target === 500;
  }],
  // --- M34, 3d#4: a touch on a control ---
  ['M34 a touch that starts in a field or the chat is theirs; on a card it pages', () => {
    const { vs, pages } = make();
    touch(vs, 'onDown', 500, { target: new FakeElement('input') }); touch(vs, 'onMove', 400); touch(vs, 'onUp', 400);
    touch(vs, 'onDown', 500, { target: new FakeElement('', false, new FakeElement('#agent')) }); touch(vs, 'onMove', 400); touch(vs, 'onUp', 400);
    const ignored = pages.length === 0;
    touch(vs, 'onDown', 500, { target: new FakeElement('') }); touch(vs, 'onMove', 400); touch(vs, 'onUp', 400);
    return ignored && pages.length === 1;
  }],
  ['3d#4 a swipe that starts on a link pages and its click is swallowed; a tap on it still clicks', () => {
    const { vs, pages } = make();
    const link = new FakeElement('a[href]');
    touch(vs, 'onDown', 500, { target: link }); touch(vs, 'onMove', 480); touch(vs, 'onMove', 420); touch(vs, 'onUp', 420);
    const paged = pages.length === 1;
    const swallowed = !click(vs);
    const once = click(vs); // only the one click the lift brought
    frames(vs, 2000);
    clock += 500;
    touch(vs, 'onDown', 500, { target: link }); clock += 40; touch(vs, 'onMove', 497); clock += 40; touch(vs, 'onUp', 497); // a tap's jitter
    const tap = pages.length === 1 && click(vs);
    return paged && swallowed && once && tap;
  }],
  ['3d#4 a swipe that brought no click does not swallow a later key or tap', () => {
    const { vs } = make();
    const button = new FakeElement('button');
    touch(vs, 'onDown', 500, { target: button }); touch(vs, 'onMove', 400); touch(vs, 'onUp', 400);
    const key = click(vs, 0); // Enter on a focused link: a click with detail 0
    touch(vs, 'onDown', 500, { target: button }); touch(vs, 'onUp', 500);
    return key && click(vs);
  }],
  // --- 3d#2: one finger at a time ---
  ['3d#2 a pinch is no swipe: a second finger cancels, the next swipe waits for every finger to lift', () => {
    const { vs, pages } = make();
    vs.target = vs.position = 1500;
    const a = { pointerId: 1 };
    const b = { pointerId: 2 };
    touch(vs, 'onDown', 420, a); touch(vs, 'onDown', 300, b);
    for (let i = 1; i <= 6; i++) { touch(vs, 'onMove', 420 + 10 * i, a); touch(vs, 'onMove', 300 - 10 * i, b); }
    touch(vs, 'onUp', 360, b);
    touch(vs, 'onMove', 300, a); touch(vs, 'onMove', 200, a); // the finger left behind: still not a swipe
    touch(vs, 'onUp', 200, a);
    const pinch = pages.length === 0 && vs.target === 1500;
    touch(vs, 'onDown', 500, a); touch(vs, 'onMove', 400, a); touch(vs, 'onUp', 400, a);
    return pinch && pages.length === 1 && vs.target === 3000;
  }],
  ['3d#2 another finger\'s moves and lift are not the swipe\'s', () => {
    const { vs, pages } = make();
    touch(vs, 'onDown', 500, { pointerId: 7 });
    touch(vs, 'onMove', 100, { pointerId: 8 }); touch(vs, 'onUp', 100, { pointerId: 8 });
    const none = pages.length === 0;
    touch(vs, 'onMove', 440, { pointerId: 7 });
    return none && pages.length === 1;
  }],
  // --- 3d#7: the wheel over a list that scrolls itself ---
  ['3d#7 the wheel over a list scrolls the list while it can move, and its stream stays the list\'s', () => {
    const { vs, pages } = make();
    const list = FakeElement.list(100);
    const chip = new FakeElement('a[href]', false, list);
    clock += 1000;
    const left = wheelOver(vs, chip, 60) && wheelOver(vs, chip, 60);
    list.scrollTop = 200; // reached its end mid-swipe: the inertia that follows is still the list's
    const latched = !wheelOver(vs, chip, 40) && !wheelOver(vs, chip, 30) && pages.length === 0;
    clock += 400; // a new swipe after a pause: the list cannot move down, the descent steps
    wheelOver(vs, chip, 60);
    const stepped = pages.length === 1;
    const up = wheelOver(vs, chip, -60, 400); // up it can move again: the list's
    const card = !wheelOver(vs, new FakeElement(''), 60, 400);
    return left && latched && stepped && up && card && pages.length === 2;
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
