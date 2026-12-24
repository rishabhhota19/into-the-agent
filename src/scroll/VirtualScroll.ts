import { clamp } from '../util/noise';

/**
 * Virtual scroll: the page never scrolls. The route is one line of pixels through every chamber; each chamber owns a
 * content span (its stops) followed by a plunge span down into the next one.
 *
 * The descent always rests on a stop. One swipe, one wheel push, one key or one touch swipe is one step: a glide to
 * the next stop, eased in and out (`page`). A rail click or a link is a travel: a chase to any chamber's stop that
 * passes through everything between (`travel`). `smear` grows with speed in a plunge or a travel and fades when you stop.
 * Under reduced motion a step or a travel is a cut: the camera is simply there.
 */
export interface ChapterSpan {
  content: number;
  plunge: number;
  /** Station positions, 0..1 of the content span. */
  stations: number[];
}

export interface ScrollState {
  chapter: number;
  /** 0..1 through the chamber's content. */
  t: number;
  /** 0..1 through the plunge after it, 0 outside one. */
  u: number;
  plunging: boolean;
  /** True while a rail click is carrying you to another chamber. */
  traveling: boolean;
}

interface Bounds {
  start: number;
  mid: number;
  end: number;
}

/** Scroll speed (px/s) at which the smear reaches full strength. */
const SMEAR_SPEED = 2600;
/** Wheel pixels that make a swipe: past this the next stop is taken at once. */
const WHEEL_STEP = 30;
/** Finger pixels that make a swipe on a touch screen. */
const TOUCH_STEP = 36;
/** A pause between wheel events this long means the old stream (and its inertia) is over. */
const WHEEL_PAUSE_MS = 150;
/**
 * The wheel push adds up while the visitor keeps turning, and fades with this half-life instead of vanishing at a
 * pause. A slow notch of a mouse wheel on macOS is about 4 px; when every pause reset the push, notches 300 ms apart
 * never made a step at all (audit M35, 3 Dec 2026). Fading, they add up: 300 ms apart, eleven 4 px notches make a step
 * (about three seconds), five 8 px ones, three 12 px ones; a nudge every 2 s never does; a trackpad swipe, hundreds of
 * pixels in a fraction of a second, is unchanged (tools/scroll-test.mts). Push the other way and it starts from nothing.
 */
const WHEEL_HALF_LIFE_MS = 3000;
/**
 * A step glides, eased in and out, for a time that grows with the distance: about 1.1 s between neighbouring stops,
 * up to 1.8 s through a plunge, so the world between two stops is seen, not skipped. The exponential chase used before
 * set off at full speed and covered any distance in under a second ("too fast, the user wants to see"); 2 s a step
 * was then too slow ("pace it up", 21 Nov 2026).
 */
const GLIDE_MIN_MS = 700;
const GLIDE_MAX_MS = 1800;
const GLIDE_MS_PER_PX = 1 / 3;
/**
 * What a touch that starts on it belongs to: a field (it takes the finger to place the caret or pick), or the chat. A
 * touch that starts on a link or a button is followed like any other: a tap stays a tap and clicks it, a swipe past
 * TOUCH_STEP pages and its click is swallowed (audit 3d#4: card titles and chip walls are links, and a swipe that
 * started on one never paged). Lists that scroll themselves are owned too (`scrollsItself`).
 */
const OWN_TOUCH = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), #agent';
/**
 * Which keys a focused control keeps (audit 3d#0; M27 gave a control every key, and since every Tab stop on the page is
 * a link or a button, the stepping keys died after one Tab). Natively a focused link leaves Space and the arrows to the
 * page and a focused button keeps only Space (and Enter, which the descent never uses); a field keeps them all, and an
 * element that scrolls itself keeps the arrows, Page and Home/End while it can still move that way.
 */
const OWN_ALL_KEYS = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const OWN_SPACE = 'button, [role="button"], summary';

export class VirtualScroll {
  position = 0;
  target = 0;
  /** px per second, signed. */
  velocity = 0;
  /** 0..1 travel intensity for the post pipeline. */
  smear = 0;
  enabled = false;
  touched = false;
  readonly state: ScrollState = { chapter: 0, t: 0, u: 0, plunging: false, traveling: false };
  private traveling = false;
  readonly bounds: Bounds[] = [];
  readonly total: number;

  /**
   * The touch swipe under way: which finger (pointerId), its last height and time, and its speed. One finger at a time:
   * moves and lifts of any other are not this swipe's (audit 3d#2: every finger was diffed against the last one's
   * height, so a pinch read as a long swipe and threw the visitor a stop back).
   */
  private readonly pointer = { active: false, id: -1, y: 0, t: 0, v: 0 };
  /** Every finger on the screen now. A second one cancels the swipe; the next swipe begins once all are lifted. */
  private readonly fingers = new Set<number>();
  private multiTouch = false;
  /** A touch swipe paged: the click its lift may bring (it started on a link or a button) is not a tap, and is swallowed. */
  private swallowClick = false;
  /** When the wheel last scrolled a list that scrolls itself: the rest of that stream stays the list's (`onWheel`). */
  private wheelLatched = -Infinity;
  /** Every resting place on the route, in px, in order: each chamber's stations. */
  private readonly stops: number[] = [];
  /**
   * The wheel stream. A swipe takes the next stop the moment its push passes WHEEL_STEP; the trackpad's inertia that
   * follows (deltas peaking, then falling for a second or more) is ignored, but a new swipe inside it (deltas rising
   * clearly again once they had been falling), a reversal or a pause starts a new one at once. Holding every event of
   * the stream as one swipe, as before, swallowed a second swipe made while the screen was still moving (20 Nov 2026).
   */
  private wheel = { acc: 0, last: 0, dir: 0, prev: 0, spent: false, peak: 0, falling: false, trough: Infinity };
  private touchAcc = 0;
  private touchSpent = false;
  /** The step under way: where it set off, where it lands, when, for how long; `chained` when it began mid-glide. */
  private glide: { from: number; to: number; start: number; ms: number; chained: boolean } | null = null;
  /** When the glide was paused (a window opened over it), or null while it runs. */
  private pausedAt: number | null = null;

  constructor(
    spans: ChapterSpan[],
    private readonly reducedMotion: boolean,
  ) {
    let p = 0;
    spans.forEach((s, i) => {
      const plunge = i === spans.length - 1 ? 0 : s.plunge;
      this.bounds.push({ start: p, mid: p + s.content, end: p + s.content + plunge });
      p += s.content + plunge;
    });
    this.total = p;
    this.bounds.forEach((b, i) => {
      for (const s of spans[i].stations) this.stops.push(Math.round(b.start + s * (b.mid - b.start)));
    });
    this.stops.sort((a, b) => a - b);
  }

  /**
   * Input is heard on the whole window, not only on the canvas: a swipe that starts on a card or a heading pages the
   * descent too (on a phone the cards cover much of the screen; caught on the canvas alone, those stops felt stuck).
   */
  attach(): void {
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKey);
    window.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onCancel);
    window.addEventListener('click', this.onClick, true);
  }

  detach(): void {
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKey);
    window.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onCancel);
    window.removeEventListener('click', this.onClick, true);
  }

  /** One step down (or up, for a negative push): the descent always rests on a stop, never between two. */
  push(px: number): void {
    if (px) this.page(px > 0 ? 1 : -1);
  }

  /** On to the next stop in this direction from the one the descent is at or heading for. Works mid-move. */
  page(dir: 1 | -1): void {
    if (!this.enabled || this.traveling) return;
    // Stop at every section and wait: while a step glides, more input the same way is used up, not queued (quick
    // swipes flew past whole sections). Input the other way turns back to the stop it left. A travel under way is
    // let land first: a step begun inside it set off from a place the travel had already left.
    if (this.glide && Math.sign(this.glide.to - this.glide.from) === dir) return;
    const i = this.nearestStop(this.target);
    const to = this.stops[clamp(i + dir, 0, this.stops.length - 1)] ?? this.target;
    this.touched = true;
    if (to !== this.target) this.glideTo(to);
  }

  /** Glide to a stop. Begun mid-glide (a turn back), it carries on at speed, eased out only, instead of from rest. */
  private glideTo(to: number): void {
    this.target = to;
    // Reduced motion: no glide, the next frame cuts to the stop (update).
    if (this.reducedMotion) return;
    const chained = this.glide !== null;
    const ms = clamp(GLIDE_MIN_MS + Math.abs(to - this.position) * GLIDE_MS_PER_PX, GLIDE_MIN_MS, GLIDE_MAX_MS);
    this.glide = { from: this.position, to, start: performance.now(), ms, chained };
    this.pausedAt = null;
  }

  private nearestStop(px: number): number {
    let best = 0;
    for (let i = 1; i < this.stops.length; i++) if (Math.abs(this.stops[i] - px) < Math.abs(this.stops[best] - px)) best = i;
    return best;
  }

  /** Jump the target to a chamber's content position (0..1) or plunge position. */
  goTo(chapter: number, t: number, plunge = false): void {
    const b = this.bounds[clamp(chapter, 0, this.bounds.length - 1)];
    this.target = plunge ? b.mid + t * (b.end - b.mid) : b.start + t * (b.mid - b.start);
  }

  /**
   * Carry the descent to a chamber's content position: the same chase as any scroll, so the
   * camera really passes through everything between, smeared by its own speed. A step under way is dropped.
   */
  travel(chapter: number, t: number): void {
    this.glide = null;
    this.pausedAt = null;
    this.goTo(chapter, t);
    this.traveling = !this.reducedMotion && Math.abs(this.target - this.position) > 60;
    this.touched = true;
  }

  /** Nothing under way: the descent stands exactly where it was heading. */
  get atRest(): boolean {
    return !this.traveling && this.position === this.target;
  }

  /**
   * Hold the step under way where it is (a window opened over the descent) and let it carry on from there later:
   * left running, its clock ran on behind the window and the camera snapped to the stop when the window closed.
   */
  pause(): void {
    if (this.glide && this.pausedAt === null) this.pausedAt = performance.now();
  }

  resume(): void {
    if (this.glide && this.pausedAt !== null) this.glide.start += performance.now() - this.pausedAt;
    this.pausedAt = null;
  }

  /**
   * @param dt   frame time clamped for motion that must stay controllable
   * @param raw  the real frame time: a travel covers real time, so a slow device still arrives on time
   */
  update(dt: number, raw = dt): void {
    const prev = this.position;
    if (this.reducedMotion) {
      // A cut: there at once, with no speed to tilt the camera or smear the picture.
      this.position = this.target;
    } else if (this.glide && !this.traveling) {
      const g = this.glide;
      const k = this.pausedAt !== null ? clamp((this.pausedAt - g.start) / g.ms, 0, 1) : clamp((performance.now() - g.start) / g.ms, 0, 1);
      const eased = g.chained ? 1 - Math.pow(1 - k, 3) : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.position = g.from + (g.to - g.from) * eased;
      if (k >= 1) this.glide = null;
    } else {
      // A rail click's travel (and anything that sets the target directly) chases it.
      const rate = this.traveling ? 2.3 : this.state.plunging ? 3.4 : 2.6;
      const step = this.traveling ? Math.min(raw, 0.5) : dt;
      this.position += (this.target - this.position) * (1 - Math.exp(-step * rate));
    }
    // The chase never quite arrives: a warp to a chamber's first position stopped a hair short of it, still inside the
    // plunge before, so the chamber never became the current one and its words never showed.
    if (Math.abs(this.target - this.position) < 0.5) this.position = this.target;
    this.velocity = dt > 0 && !this.reducedMotion ? (this.position - prev) / dt : 0;
    if (this.traveling && Math.abs(this.target - this.position) < 40) this.traveling = false;
    this.compute();
    this.state.traveling = this.traveling;

    const st = this.state;
    const speed = clamp(Math.abs(this.velocity) / SMEAR_SPEED, 0, 1);
    const goal = this.reducedMotion ? 0 : this.traveling ? speed : st.plunging ? speed * Math.pow(Math.sin(Math.PI * st.u), 0.6) : 0;
    this.smear += (goal - this.smear) * (1 - Math.exp(-dt * (goal > this.smear ? 10 : 5)));
    if (this.smear < 0.001) this.smear = 0;
  }

  private compute(): void {
    this.stateAt(this.position, this.state);
  }

  /** The chamber, content progress and plunge progress at any pixel position of the route. */
  stateAt(position: number, st: ScrollState): ScrollState {
    let k = 0;
    for (let i = 0; i < this.bounds.length; i++) if (position >= this.bounds[i].start) k = i;
    const b = this.bounds[k];
    if (b.end > b.mid && position >= b.end && k < this.bounds.length - 1) k += 1;
    const bb = this.bounds[k];
    st.chapter = k;
    if (bb.end === bb.mid || position < bb.mid) {
      st.t = clamp((position - bb.start) / Math.max(1, bb.mid - bb.start), 0, 1);
      st.u = 0;
      st.plunging = false;
    } else {
      st.t = 1;
      st.u = clamp((position - bb.mid) / (bb.end - bb.mid), 0, 1);
      st.plunging = st.u > 0 && st.u < 1;
    }
    return st;
  }

  /**
   * A wheel over a list that scrolls itself and can still move that way scrolls the list, as a touch on it does (audit
   * 3d#7). The stream it began stays the list's until it pauses, as the browser latches a scroll gesture to its target:
   * a list reaching its end mid-swipe does not hand the swipe's inertia to the descent.
   */
  private onWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    const now = performance.now();
    if (scrollsItself(e.target, Math.sign(e.deltaY))) {
      this.wheelLatched = now;
      return;
    }
    e.preventDefault();
    if (now - this.wheelLatched < WHEEL_PAUSE_MS) {
      this.wheelLatched = now;
      return;
    }
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= window.innerHeight;
    this.wheelDelta(dy, now);
  };

  /** One wheel event's delta at time `now`: a new swipe takes the next stop at once, the old one's inertia is ignored. */
  wheelDelta(dy: number, now: number): void {
    const w = this.wheel;
    const size = Math.abs(dy);
    const dir = Math.sign(dy);
    const gap = now - w.last;
    let fresh = gap > WHEEL_PAUSE_MS || (w.dir !== 0 && dir !== 0 && dir !== w.dir && size > 4);
    if (w.spent && !fresh) {
      // After a step the swipe's own deltas still climb to a peak, then its inertia falls away. Only a clear rise from
      // the lowest point of that fall is a new swipe.
      if (!w.falling) {
        if (size >= w.peak) w.peak = size;
        else if (size < w.peak * 0.8) {
          w.falling = true;
          w.trough = size;
        }
      } else if (size < w.trough) w.trough = size;
      else if (size > w.trough * 1.6 + 6 && size > w.prev) fresh = true;
    }
    if (fresh) w.spent = false;
    // The push fades with time; pushed the other way, it starts again from this event.
    w.acc *= Math.pow(0.5, Math.max(0, gap) / WHEEL_HALF_LIFE_MS);
    if (dir !== 0 && w.acc !== 0 && dir !== Math.sign(w.acc)) w.acc = 0;
    w.last = now;
    w.prev = size;
    if (w.spent) return;
    w.acc += dy;
    if (Math.abs(w.acc) >= WHEEL_STEP) {
      w.dir = w.acc > 0 ? 1 : -1;
      this.page(w.dir as 1 | -1);
      w.spent = true;
      w.acc = 0;
      w.peak = size;
      w.falling = false;
      w.trough = Infinity;
    }
  }

  private onKey = (e: KeyboardEvent): void => {
    if (!this.enabled || e.altKey || e.ctrlKey || e.metaKey) return;
    if (this.keyOwned(e.key)) return;
    switch (e.key) {
      case 'ArrowDown':
      case 'PageDown':
      case ' ':
        e.preventDefault();
        this.push(700);
        break;
      case 'ArrowUp':
      case 'PageUp':
        e.preventDefault();
        this.push(-700);
        break;
      case 'Home':
        e.preventDefault();
        if (!this.traveling) this.glideTo(0);
        break;
      case 'End':
        e.preventDefault();
        if (!this.traveling) this.glideTo(this.stops[this.stops.length - 1] ?? this.total);
        break;
    }
  };

  /**
   * True when the focused element keeps this key (see OWN_ALL_KEYS, OWN_SPACE). A button keeps Space only while it has
   * keyboard focus (:focus-visible): focus a mouse click left on it is not, and Space still pages after a click.
   */
  private keyOwned(key: string): boolean {
    const focused = document.activeElement;
    if (!(focused instanceof HTMLElement) || focused === document.body) return false;
    if (focused.matches(OWN_ALL_KEYS)) return true;
    switch (key) {
      case ' ':
        return focused.matches(OWN_SPACE) && focused.matches(':focus-visible');
      case 'ArrowDown':
      case 'PageDown':
      case 'End':
        return scrollsItself(focused, 1);
      case 'ArrowUp':
      case 'PageUp':
      case 'Home':
        return scrollsItself(focused, -1);
    }
    return false;
  }

  /** True when a touch that starts on this element is not the descent's: a field, the chat, or a list that scrolls. */
  private ownsTouch(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return target.closest(OWN_TOUCH) !== null || scrollsItself(target, 0);
  }

  // Touch: one swipe, one stop, taken as soon as the finger has moved TOUCH_STEP; a quick flick shorter than that
  // counts on release. Each new touch is a new swipe, so a second swipe works while the screen is still moving.
  private onDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse') return;
    // A new touch: whatever a swipe before it paged, the click this one may bring is a tap's.
    this.swallowClick = false;
    this.fingers.add(e.pointerId);
    if (this.fingers.size > 1) {
      // A second finger (a pinch, a two-finger drag) is no swipe: drop the one under way until every finger is up.
      this.multiTouch = true;
      this.pointer.active = false;
      return;
    }
    if (!this.enabled || this.multiTouch || this.ownsTouch(e.target)) return;
    const p = this.pointer;
    p.active = true;
    p.id = e.pointerId;
    p.y = e.clientY;
    p.t = performance.now();
    p.v = 0;
    this.touchAcc = 0;
    this.touchSpent = false;
  };

  private onMove = (e: PointerEvent): void => {
    const p = this.pointer;
    if (!p.active || e.pointerId !== p.id) return;
    const now = performance.now();
    const dy = p.y - e.clientY;
    const dt = Math.max(1, now - p.t);
    p.v = p.v * 0.6 + (dy / dt) * 0.4;
    p.y = e.clientY;
    p.t = now;
    this.touchAcc += dy;
    if (!this.touchSpent && Math.abs(this.touchAcc) >= TOUCH_STEP) {
      this.page(this.touchAcc > 0 ? 1 : -1);
      this.touchSpent = true;
      this.swallowClick = true;
    }
  };

  private onUp = (e: PointerEvent): void => {
    const p = this.pointer;
    if (p.active && e.pointerId === p.id) {
      if (!this.touchSpent && Math.abs(p.v) > 0.5) {
        this.page(p.v > 0 ? 1 : -1);
        this.swallowClick = true;
      }
      p.active = false;
    }
    this.lift(e.pointerId);
  };

  /** The browser took the touch over: the swipe ends where it is, with no flick. */
  private onCancel = (e: PointerEvent): void => {
    if (e.pointerId === this.pointer.id) this.pointer.active = false;
    this.lift(e.pointerId);
  };

  private lift(id: number): void {
    this.fingers.delete(id);
    if (this.fingers.size === 0) this.multiTouch = false;
  }

  /**
   * The click a paging swipe's lift brings is swallowed before anything hears it (captured on the window). Only a
   * pointer's click (detail > 0): a click from the keyboard is never a swipe's, and the next touch disarms it.
   */
  private onClick = (e: MouseEvent): void => {
    if (!this.swallowClick || e.detail === 0) return;
    this.swallowClick = false;
    e.preventDefault();
    e.stopPropagation();
  };
}

/**
 * True when an element under `target` (it or an ancestor) scrolls itself and can still move in direction `dir` (1 down,
 * -1 up; 0: either way). The wheel, the keys and a touch share it: such a list is scrolled, the descent waits.
 */
function scrollsItself(target: EventTarget | null, dir: number): boolean {
  if (!(target instanceof Element)) return false;
  for (let el: Element | null = target; el && el !== document.body; el = el.parentElement) {
    if (el.scrollHeight <= el.clientHeight) continue;
    const overflow = getComputedStyle(el).overflowY;
    if (overflow !== 'auto' && overflow !== 'scroll') continue;
    if (dir === 0) return true;
    if (dir > 0 ? el.scrollTop + el.clientHeight < el.scrollHeight - 1 : el.scrollTop > 0) return true;
  }
  return false;
}
