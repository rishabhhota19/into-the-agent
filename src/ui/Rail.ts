import type { ScrollState } from '../scroll/VirtualScroll';
import type { Chapter } from '../world/Chapter';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Below this width the rail is a row of ticks under the header, with only the current chamber named. */
const NARROW = 640;
/** Room kept between the rail and the name on the left and the chat pill on the right. */
const GAP = 28;

/**
 * The rail: one button per chamber, in a row across the top of the screen, between his name and the chat pill.
 * Click one and the descent warps there; hovering one shows what that chamber holds. When every name does not fit
 * the row, the chambers become ticks and only the current one is named (hovering a tick names it).
 */
export class Rail {
  private readonly el = document.getElementById('rail') as HTMLElement;
  private readonly buttons: HTMLButtonElement[] = [];
  private active = -1;
  /** The chamber a click asked for, until the travel arrives. */
  private pending = -1;
  private pendingAt = 0;
  private enRoute = false;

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
      b.innerHTML = `<span class="rail__label mono">${esc(c.label)}</span><span class="rail__tick" aria-hidden="true"></span>${tip}`;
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
    this.setActive(0);
  }

  show(): void {
    this.el.classList.add('is-on');
    this.fit();
  }

  /** Hidden while a window covers the scene. */
  setCovered(covered: boolean): void {
    this.el.classList.toggle('is-covered', covered);
  }

  /** Names when they fit between the name and the chat pill, ticks when they do not. */
  private fit(): void {
    if (window.innerWidth < NARROW) return;
    this.el.classList.remove('rail--ticks');
    const brand = document.querySelector('.brand')?.getBoundingClientRect();
    const ask = document.getElementById('ask')?.getBoundingClientRect();
    const room = (ask?.left ?? window.innerWidth) - (brand?.right ?? 0) - 2 * GAP;
    if (this.el.scrollWidth > room) this.el.classList.add('rail--ticks');
  }

  private go(k: number): void {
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
    this.el.classList.toggle('is-traveling', st.traveling);
  }
}
