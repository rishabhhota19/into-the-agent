import { clamp } from '../util/noise';

/**
 * Virtual scroll: the page never scrolls. Wheel, touch and keys move a target in
 * pixels; the position chases it with inertia, so every input feels pushed through water.
 *
 * Each chamber owns a content span (stations to rest at) followed by a plunge span.
 * The plunge is scroll-driven like everything else: you can slow it, stop in it and
 * come back up. `smear` grows with speed inside a plunge and fades when you stop.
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
 * A step glides, eased in and out, for a time that grows with the distance: about 1.1 s between neighbouring stops,
 * up to 1.8 s through a plunge, so the world between two stops is seen, not skipped. The exponential chase used before
 * set off at full speed and covered any distance in under a second ("too fast, the user wants to see"); 2 s a step
 * was then too slow ("pace it up", 21 Nov 2026).
 */
const GLIDE_MIN_MS = 700;
const GLIDE_MAX_MS = 1800;
const GLIDE_MS_PER_PX = 1 / 3;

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

  private pointer: { y: number; t: number; v: number } | null = null;
  /** Every resting place on the route, in px, in order: each chamber's stations. */
  private readonly stops: number[] = [];
  /**
   * The wheel stream. A swipe takes the next stop the moment it passes WHEEL_STEP; the trackpad's inertia that follows
   * (deltas peaking, then falling for a second or more) is ignored, but a new swipe inside it (deltas rising clearly
   * again once they had been falling), a reversal or
   * a pause starts a new one at once. Holding every event of the stream as one swipe, as before, swallowed a second
   * swipe made while the screen was still moving (20 Nov 2026).
   */
  private wheel = { acc: 0, last: 0, dir: 0, prev: 0, spent: false, peak: 0, falling: false, trough: Infinity };
  private touchAcc = 0;
  private touchSpent = false;
  /** The step under way: where it set off, where it lands, when, for how long; `chained` when it began mid-glide. */
  private glide: { from: number; to: number; start: number; ms: number; chained: boolean } | null = null;

  constructor(
    private readonly el: HTMLElement,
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

  attach(): void {
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('keydown', this.onKey);
    this.el.addEventListener('pointerdown', this.onDown);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
  }

  detach(): void {
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('keydown', this.onKey);
    this.el.removeEventListener('pointerdown', this.onDown);
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
  }

  /** One step down (or up, for a negative push): the descent always rests on a stop, never between two. */
  push(px: number): void {
    if (px) this.page(px > 0 ? 1 : -1);
  }

  /** On to the next stop in this direction from the one the descent is at or heading for. Works mid-move. */
  page(dir: 1 | -1): void {
    if (!this.enabled) return;
    // Stop at every section and wait: while a step glides, more input the same way is used up, not queued (quick
    // swipes flew past whole sections). Input the other way turns back to the stop it left.
    if (this.glide && Math.sign(this.glide.to - this.glide.from) === dir) return;
    const i = this.nearestStop(this.target);
    const to = this.stops[clamp(i + dir, 0, this.stops.length - 1)] ?? this.target;
    this.touched = true;
    if (to !== this.target) this.glideTo(to);
  }

  /** Glide to a stop. Begun mid-glide (a turn back), it carries on at speed, eased out only, instead of from rest. */
  private glideTo(to: number): void {
    const chained = this.glide !== null;
    const ms = this.reducedMotion ? 350 : clamp(GLIDE_MIN_MS + Math.abs(to - this.position) * GLIDE_MS_PER_PX, GLIDE_MIN_MS, GLIDE_MAX_MS);
    this.target = to;
    this.glide = { from: this.position, to, start: performance.now(), ms, chained };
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
   * camera really passes through everything between, smeared by its own speed.
   */
  travel(chapter: number, t: number): void {
    this.glide = null;
    this.goTo(chapter, t);
    this.traveling = Math.abs(this.target - this.position) > 60;
    this.touched = true;
  }

  /**
   * @param dt   frame time clamped for motion that must stay controllable
   * @param raw  the real frame time: a travel covers real time, so a slow device still arrives on time
   */
  update(dt: number, raw = dt): void {
    const prev = this.position;
    if (this.glide && !this.traveling) {
      const g = this.glide;
      const k = clamp((performance.now() - g.start) / g.ms, 0, 1);
      const eased = g.chained ? 1 - Math.pow(1 - k, 3) : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.position = g.from + (g.to - g.from) * eased;
      if (k >= 1) this.glide = null;
    } else {
      // A rail click's travel (and anything that sets the target directly) still chases it.
      const rate = this.reducedMotion ? 10 : this.traveling ? 2.3 : this.state.plunging ? 3.4 : 2.6;
      const step = this.traveling ? Math.min(raw, 0.5) : dt;
      this.position += (this.target - this.position) * (1 - Math.exp(-step * rate));
    }
    // The chase never quite arrives: a warp to a chamber's first position stopped a hair short of it, still inside the
    // plunge before, so the chamber never became the current one and its words never showed.
    if (Math.abs(this.target - this.position) < 0.5) this.position = this.target;
    this.velocity = dt > 0 ? (this.position - prev) / dt : 0;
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

  private onWheel = (e: WheelEvent): void => {
    if (!this.enabled) return;
    e.preventDefault();
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= window.innerHeight;
    this.wheelDelta(dy, performance.now());
  };

  /** One wheel event's delta at time `now`: a new swipe takes the next stop at once, the old one's inertia is ignored. */
  wheelDelta(dy: number, now: number): void {
    const w = this.wheel;
    const size = Math.abs(dy);
    const dir = Math.sign(dy);
    let fresh = now - w.last > WHEEL_PAUSE_MS || (w.dir !== 0 && dir !== 0 && dir !== w.dir && size > 4);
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
    if (fresh) {
      w.acc = 0;
      w.spent = false;
    }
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
    if (!this.enabled) return;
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
        this.glideTo(0);
        break;
      case 'End':
        e.preventDefault();
        this.glideTo(this.stops[this.stops.length - 1] ?? this.total);
        break;
    }
  };

  // Touch: one swipe, one stop, taken as soon as the finger has moved TOUCH_STEP; a quick flick shorter than that
  // counts on release. Each new touch is a new swipe, so a second swipe works while the screen is still moving.
  private onDown = (e: PointerEvent): void => {
    if (!this.enabled || e.pointerType === 'mouse') return;
    this.pointer = { y: e.clientY, t: performance.now(), v: 0 };
    this.touchAcc = 0;
    this.touchSpent = false;
  };

  private onMove = (e: PointerEvent): void => {
    if (!this.pointer) return;
    const now = performance.now();
    const dy = this.pointer.y - e.clientY;
    const dt = Math.max(1, now - this.pointer.t);
    this.pointer.v = this.pointer.v * 0.6 + (dy / dt) * 0.4;
    this.pointer = { y: e.clientY, t: now, v: this.pointer.v };
    this.touchAcc += dy;
    if (!this.touchSpent && Math.abs(this.touchAcc) >= TOUCH_STEP) {
      this.page(this.touchAcc > 0 ? 1 : -1);
      this.touchSpent = true;
    }
  };

  private onUp = (): void => {
    if (!this.pointer) return;
    if (!this.touchSpent && Math.abs(this.pointer.v) > 0.5) this.page(this.pointer.v > 0 ? 1 : -1);
    this.pointer = null;
  };
}
