import { iconFor } from './icons';
import content from '../content/site.json';
import type { Chip, Link, SiteContent } from '../content/types';
import type { ScrollState } from '../scroll/VirtualScroll';
import type { Chapter } from '../world/Chapter';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const ASSETS = (content as SiteContent).assets;

/** A chip: a word, or a card that opens something, with its second line and its count when it has them. */
export function chipHtml(c: Chip | string): string {
  const chip = typeof c === 'string' ? { label: c } : c;
  const inner =
    esc(chip.label) +
    (chip.n && chip.n > 1 ? `<span class="chip__n">${chip.n}</span>` : '') +
    (chip.note ? `<span class="chip__note">${esc(chip.note)}</span>` : '');
  const card = chip.note ? ' chip--card' : '';
  if (chip.href) {
    const internal = chip.href.startsWith('#');
    return `<li><a class="chip chip--link${card}" href="${esc(chip.href)}"${internal ? '' : ' target="_blank" rel="noopener"'}>${inner}</a></li>`;
  }
  return `<li class="chip${card}">${inner}</li>`;
}

/** A card's links: what it opens, then its detailed docs. One link alone stands as it is; two share a row. */
function linksHtml(link?: Link, docs?: Link): string {
  const pill = (l: Link, quiet = ''): string =>
    `<a class="text__link${quiet}" href="${esc(l.href)}"${l.href.startsWith('#') ? '' : ' target="_blank" rel="noopener"'}>${esc(l.label)} <span class="text__arrow" aria-hidden="true">→</span></a>`;
  if (link && docs) return `<div class="text__links">${pill(link)}${pill(docs, ' text__link--docs')}</div>`;
  return link ? pill(link) : docs ? pill(docs) : '';
}

/** The HTML layer: gate, loader, brand corner, station texts, scroll hint. No meters, no counters. */
export class Overlay {
  private readonly gate = document.getElementById('gate') as HTMLDivElement;
  private readonly bar = document.getElementById('gate-bar') as HTMLSpanElement;
  private readonly status = document.getElementById('gate-status') as HTMLParagraphElement;
  private readonly note = document.getElementById('gate-note') as HTMLParagraphElement;
  private readonly brand = document.querySelector('.brand') as HTMLElement;
  private readonly hint = document.getElementById('hint') as HTMLDivElement;
  private readonly texts = document.getElementById('texts') as HTMLDivElement;
  private readonly nodes: { chapter: number; t: number; half: number; el: HTMLElement; on: boolean }[] = [];
  private hintShown = false;
  private failed = false;
  /** Fired for every link that points inside the descent (`#project:`, `#item:`, `#skill:`, `#go:`, `#ask`). */
  onLink?: (href: string) => void;

  constructor(chapters: Chapter[]) {
    const depth = document.getElementById('gate-depth');
    if (depth) depth.textContent = String(chapters.length);
    this.texts.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('a[href^="#"]') as HTMLAnchorElement | null;
      if (!a) return;
      e.preventDefault();
      this.onLink?.(a.getAttribute('href') ?? '');
    });
    chapters.forEach((c, k) => {
      // Distinct stops only: two cards on one stop must not make the gap between stops zero.
      const ts = [...new Set(c.texts.map((x) => x.t))].sort((a, b) => a - b);
      let gap = 1;
      for (let i = 1; i < ts.length; i++) gap = Math.min(gap, ts[i] - ts[i - 1]);
      const half = Math.min(0.11, gap * 0.42);
      for (const txt of c.texts) {
        const el = document.createElement('div');
        const letters = txt.title.replace(/<[^>]*>/g, '').length;
        const long = letters > 70;
        const wordy = letters > 44 && !long;
        // A wall of chips (a skill group, a trio of certificates) gets a wider, quieter card.
        const wall = (txt.tags?.length ?? 0) > 4 && txt.tags!.some((t) => typeof t !== 'string' && (t.href || t.note));
        el.className = `text text--${txt.align}${txt.top ? ' text--top' : ''}${txt.compact ? ' text--compact' : ''}${txt.cards ? ' text--trio' : ''}${long ? ' text--long' : ''}${wordy ? ' text--wordy' : ''}${wall ? ' text--wall' : ''}`;
        el.style.setProperty('--accent', `#${c.accent.getHexString()}`);
        const tags = txt.tags?.length ? `<ul class="text__tags">${txt.tags.map(chipHtml).join('')}</ul>` : '';
        const internal = txt.link?.href.startsWith('#') ?? false;
        const link = linksHtml(txt.link, txt.docs);
        // A card that opens something inside the descent opens it from its title too: the biggest thing on screen.
        const title = internal ? `<a class="text__title-link" href="${esc(txt.link!.href)}" tabindex="-1">${txt.title}</a>` : txt.title;
        // Cards side by side: each its own clickable title, words, chips and pill.
        const cards = txt.cards?.length
          ? `<div class="trio">${txt.cards
              .map((card) => {
                const href = card.link ? esc(card.link.href) : '';
                const inside = card.link?.href.startsWith('#') ?? false;
                const picture = card.slug ? ASSETS.projects[card.slug] : undefined;
                const credit = card.slug ? ASSETS.credits?.[card.slug]?.split('\n')[0] : undefined;
                return (
                  `<article class="trio__card${picture ? ' trio__card--pic' : ''}">` +
                  // Its picture, on screens with room beside the words (style.css), with its credit when it is licensed.
                  (picture
                    ? `<figure class="trio__pic"><img src="${esc(picture)}" alt="" width="1280" height="800" decoding="sync">${credit ? `<figcaption>${esc(credit)}</figcaption>` : ''}</figure>`
                    : '') +
                  (card.kicker ? `<p class="trio__kicker mono">${esc(card.kicker)}</p>` : '') +
                  `<h3 class="trio__title">${card.link && inside ? `<a class="text__title-link" href="${href}" tabindex="-1">${esc(card.title)}</a>` : esc(card.title)}</h3>` +
                  (card.body ? `<p class="trio__body">${esc(card.body)}</p>` : '') +
                  (card.tags?.length ? `<ul class="text__tags">${card.tags.map(chipHtml).join('')}</ul>` : '') +
                  linksHtml(card.link, card.docs) +
                  `</article>`
                );
              })
              .join('')}</div>`
          : '';
        const head =
          (txt.kicker ? `<p class="text__kicker mono">${esc(txt.kicker)}</p>` : '') +
          (txt.lead ? `<p class="text__lead">${txt.lead.map((l) => `<span>${esc(l)}</span>`).join(' ')}</p>` : '') +
          iconFor(txt.slug) +
          `<h2 class="text__title">${title}</h2>`;
        const snapshot = txt.snapshot
          ? `<dl class="snap__facts">${txt.snapshot.facts.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd></div>`).join('')}</dl>`
          : '';
        // What the scene writes at this stop (the chalkboard's lines), for screen readers: the picture cannot be read out.
        const drawn = txt.drawn?.length ? `<ul class="sr-only">${txt.drawn.map((d) => `<li>${esc(d)}</li>`).join('')}</ul>` : '';
        el.innerHTML = cards
          ? `<div class="trio__head">${head}</div>${cards}`
          : head + (txt.body ? `<p class="text__body">${esc(txt.body)}</p>` : '') + snapshot + tags + link + drawn;
        this.texts.appendChild(el);
        this.nodes.push({ chapter: k, t: txt.t, half, el, on: false });
      }
    });
  }

  progress(p: number): void {
    this.status.textContent = p < 0.72 ? 'building the chambers…' : p < 0.8 ? 'warming up…' : 'settling the picture…';
    this.bar.style.width = `${Math.round(p * 100)}%`;
    this.bar.parentElement?.setAttribute('aria-valuenow', String(Math.round(p * 100)));
  }

  /** The descent is ready: the gate opens by itself (there is nothing to click), the brand corner comes on. */
  ready(onStart: () => void): void {
    if (this.failed) return;
    this.status.textContent = 'descending';
    this.bar.style.width = '100%';
    window.setTimeout(() => {
      if (this.failed) return;
      // Faded out and out of reach: its link no longer takes keyboard focus or a click.
      this.gate.classList.add('is-off');
      this.gate.inert = true;
      this.brand.classList.add('is-on');
      onStart();
      window.setTimeout(() => {
        if (!this.hintShown) this.hint.classList.add('is-on');
      }, 2200);
    }, 350);
  }

  /** Chamber k's heading (its first station text), for laying out what the scene brings up beside it. */
  heading(k: number): HTMLElement | null {
    return this.nodes.find((n) => n.chapter === k)?.el ?? null;
  }

  /** While a window covers the descent, the station texts behind it are out of reach of the keyboard and the pointer. */
  setCovered(covered: boolean): void {
    this.texts.inert = covered;
  }

  /** The descent cannot run, or cannot go on: the gate says so, closed again if it had opened, and stays closed. */
  fail(message: string): void {
    this.failed = true;
    this.status.textContent = 'unavailable';
    this.note.textContent = message;
    this.gate.inert = false;
    this.gate.classList.remove('is-off');
  }

  update(st: ScrollState, touched: boolean): void {
    if (touched && !this.hintShown) {
      this.hintShown = true;
      this.hint.classList.remove('is-on');
    }
    // Every frame, so nothing here allocates, and the page is touched only when a text comes on or goes off.
    for (const n of this.nodes) {
      const on = !st.plunging && !st.traveling && n.chapter === st.chapter && Math.abs(n.t - st.t) < n.half;
      if (on === n.on) continue;
      n.on = on;
      n.el.classList.toggle('is-on', on);
    }
  }
}
