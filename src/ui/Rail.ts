import type { ScrollState } from '../scroll/VirtualScroll';
import type { Chapter } from '../world/Chapter';
import { NARROW } from './breakpoint';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Room kept between the rail and the name on the left and the chat pill on the right. */
const GAP = 28;
/** How the rail stands: every name in the header row, ticks in the header row, or ticks in a row of their own under it. */
type Mode = 'names' | 'ticks' | 'under';

/**
 * The rail: one button per chamber, in a row across the top of the screen, between his name and the chat pill.
 * Click one and the descent warps there; hovering one shows what that chamber holds. When every name does not fit
 * the row, the chambers become ticks and only the current one is named (hovering a tick names it); when even the ticks
 * do not fit (a phone, a narrow window), they take a row of their own under the header, sharing its width.
 */
export class Rail {
  private readonly el = document.getElementById('rail') as HTMLElement;
  private readonly buttons: HTMLButtonElement[] = [];
  private active = -1;
  /** The chamber a click asked for, until the travel arrives. */
  private pending = -1;
  private pendingAt = 0;
  private enRoute = false;
  /** Off until the descent starts: a jump asked for while the gate is still building would race the build. */
  private live = false;

  constructor(
    private readonly chapters: Chapter[],
    private readonly onGo: (k: number) => void,
    /** One line per chamber id: what it holds, shown on hover. */
    captions: Record<string, string> = {},
  ) {
    chapters.forEach((c, k) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'rail__btn';
      b.dataset.k = String(k);
      b.setAttribute('aria-label', `Go to ${c.label}`);
      const tip = captions[c.id] ? `<span class="rail__tip" aria-hidden="true">${esc(captions[c.id])}</span>` : '';
      // The name twice: once as the label, once (data-label) as the lit copy the glint fades in over it.
      b.innerHTML = `<span class="rail__label mono" data-label="${esc(c.label)}">${esc(c.label)}</span><span class="rail__tick" aria-hidden="true"></span>${tip}`;
      b.addEventListener('click', () => this.go(k));
      this.el.appendChild(b);
      this.buttons.push(b);
    });
    // Number keys jump too: 1 is the surface, 2 the first chamber down.
    window.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if ((e.target as HTMLElement | null)?.closest('input, textarea, [contenteditable]')) return;
      const k = Number.parseInt(e.key, 10) - 1;
      if (Number.isInteger(k) && k >= 0 && k < this.chapters.length) this.go(k);
    });
    window.addEventListener('resize', () => this.fit());
    // Hidden and out of reach (no focus, no click) until the descent starts.
    this.el.inert = true;
    this.setActive(0);
  }

  show(): void {
    this.live = true;
    this.el.inert = false;
    this.el.classList.add('is-on');
    this.fit();
  }

  /** Hidden, and out of reach of the keyboard, while a window covers the scene. */
  setCovered(covered: boolean): void {
    this.el.classList.toggle('is-covered', covered);
    this.el.inert = covered || !this.live;
  }

  /** Names when they fit between the name and the chat pill, ticks when they do not, a row of its own when neither does. */
  private fit(): void {
    if (!this.live) return;
    if (window.matchMedia(NARROW).matches) return this.setMode('under');
    const brand = document.querySelector('.brand')?.getBoundingClientRect();
    const ask = document.getElementById('ask')?.getBoundingClientRect();
    // The rail stands in the middle of the screen: each half of it must clear its own neighbour.
    const half = Math.min(window.innerWidth / 2 - (brand?.right ?? 0), (ask?.left ?? window.innerWidth) - window.innerWidth / 2) - GAP;
    for (const mode of ['names', 'ticks'] as const) {
      this.setMode(mode);
      if (this.width() <= 2 * half) return;
    }
    this.setMode('under');
  }

  /** The row's width: its first button's left edge to its last one's right (the hover tips, hidden, do not count). */
  private width(): number {
    const first = this.buttons[0]?.getBoundingClientRect();
    const last = this.buttons[this.buttons.length - 1]?.getBoundingClientRect();
    return first && last ? last.right - first.left : 0;
  }

  private setMode(mode: Mode): void {
    this.el.classList.toggle('rail--ticks', mode !== 'names');
    this.el.classList.toggle('rail--under', mode === 'under');
  }

  private go(k: number): void {
    if (!this.live) return;
    this.pending = k;
    this.pendingAt = performance.now();
    this.enRoute = false;
    this.setActive(k);
    this.onGo(k);
  }

  private setActive(k: number): void {
    if (k === this.active) return;
    this.active = k;
    this.buttons.forEach((b, i) => {
      if (i === k) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
      // The next chamber down is the one to invite: it glints now and then.
      b.classList.toggle('rail__btn--next', i === k + 1);
    });
    this.el.style.setProperty('--accent', `#${this.chapters[k].accent.getHexString()}`);
  }

  update(st: ScrollState): void {
    let k = st.chapter;
    if (st.plunging && st.u > 0.5) k = Math.min(k + 1, this.chapters.length - 1);
    if (this.pending >= 0) {
      if (st.traveling) {
        this.enRoute = true;
        k = this.pending;
      } else if (this.enRoute || performance.now() - this.pendingAt > 4000) {
        this.pending = -1;
        this.enRoute = false;
      } else {
        k = this.pending;
      }
    }
    this.setActive(k);
    if (st.traveling !== this.el.classList.contains('is-traveling')) this.el.classList.toggle('is-traveling', st.traveling);
  }
}
