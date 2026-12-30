import { NARROW } from './breakpoint';

/** The portfolio's origin: only there does the chat exist as a page this one may frame. */
const SITE = 'https://rishabh-hota.vercel.app';

/** A command about where the visitor already is, with no page named (the agent's pages.MOVES). */
export type Move = 'back' | 'next' | 'previous' | 'top' | 'bottom' | 'down' | 'up' | 'written';

type FromChat =
  | { source: 'dumbledore'; type: 'ready' }
  | { source: 'dumbledore'; type: 'minimize' }
  | { source: 'dumbledore'; type: 'navigate'; path: string; focus?: boolean }
  | { source: 'dumbledore'; type: 'ui'; move: Move };
type ToChat = { type: 'ask'; question: string } | { type: 'page'; path: string };

/**
 * Dumbledore inside the descent: the portfolio's chat, served on its own at /agent-embed, framed in
 * a glass window over the scene. The pill at the top right opens and closes it; the frame is made
 * on the first open and kept, so a conversation survives closing. The two sides talk with
 * postMessage, each checking the other's origin.
 */
export class Agent {
  /** True only when the page is served at the portfolio's address; elsewhere the pill stays a link. */
  readonly enabled = location.origin === SITE;
  private readonly panel = document.getElementById('agent') as HTMLElement;
  private frame: HTMLIFrameElement | null = null;
  private ready = false;
  private open = false;
  /** Where the visitor is: told to the chat on every move, and to a frame made later as its first word. */
  private at = '';
  /** On a phone the open chat has its own entry in the tab's history, so Back closes it and keeps the visitor here. */
  private pushed = false;
  private readonly queue: ToChat[] = [];

  constructor(
    private readonly pill: HTMLAnchorElement,
    private readonly onNavigate: (path: string) => void,
    private readonly onMove: (what: Move) => void,
  ) {
    if (!this.enabled) return;
    pill.setAttribute('role', 'button');
    pill.setAttribute('aria-expanded', 'false');
    pill.setAttribute('aria-controls', 'agent');
    pill.addEventListener('click', (e) => {
      e.preventDefault();
      this.setOpen(!this.open);
    });
    window.addEventListener('message', (e: MessageEvent<FromChat>) => {
      if (e.origin !== location.origin) return;
      const d = e.data;
      if (!d || d.source !== 'dumbledore') return;
      if (d.type === 'ready') {
        this.ready = true;
        for (const m of this.queue.splice(0)) this.post(m);
      } else if (d.type === 'minimize') {
        this.setOpen(false);
      } else if (d.type === 'navigate' && typeof d.path === 'string') {
        if (d.focus) this.stepAside(() => this.onNavigate(d.path));
        else this.onNavigate(d.path);
      } else if (d.type === 'ui') {
        this.stepAside(() => this.onMove(d.move));
      }
    });
    // Back closes the chat; from the docs reader, opened over it, Back comes back to the chat (its entry says so).
    window.addEventListener('popstate', () => {
      if (!this.pushed || (history.state as { agent?: boolean } | null)?.agent) return;
      this.pushed = false;
      this.setOpen(false);
    });
    window.visualViewport?.addEventListener('resize', () => this.fitKeyboard());
    window.visualViewport?.addEventListener('scroll', () => this.fitKeyboard());
  }

  /**
   * The chat covers a phone: when it moves the visitor, it gets out of the way so they see where they went. The move
   * waits until the chat's history entry is gone: some moves leave this page, and a Back still on its way would stop them.
   */
  private stepAside(then: () => void): void {
    if (!window.matchMedia(NARROW).matches) return then();
    const leaving = this.open && this.pushed;
    this.setOpen(false);
    if (leaving) window.addEventListener('popstate', then, { once: true });
    else then();
  }

  /** A phone's keyboard slides over the page without resizing it: the window moves up into what is left in sight. */
  private fitKeyboard(): void {
    const view = window.visualViewport;
    const s = this.panel.style;
    const up = view && this.open && view.scale < 1.02 && window.innerHeight - view.height > 80 && window.matchMedia(NARROW).matches;
    s.top = up ? `${view.offsetTop}px` : '';
    s.bottom = up ? 'auto' : '';
    s.height = up ? `${view.height}px` : '';
    s.paddingBottom = up ? '0' : '';
  }

  get isOpen(): boolean {
    return this.open;
  }

  setOpen(open: boolean): void {
    if (!this.enabled) return;
    if (open && !this.frame) {
      const f = document.createElement('iframe');
      f.src = '/agent-embed';
      f.title = 'Dumbledore, my AI concierge';
      f.setAttribute('allow', '');
      f.referrerPolicy = 'same-origin';
      this.panel.appendChild(f);
      this.frame = f;
      if (this.at) this.post({ type: 'page', path: this.at });
    }
    this.open = open;
    this.panel.classList.toggle('is-open', open);
    this.pill.classList.toggle('is-open', open);
    this.pill.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('is-agent', open);
    if (open && !this.pushed && window.matchMedia(NARROW).matches) {
      history.pushState({ agent: true }, '');
      this.pushed = true;
    } else if (!open && this.pushed) {
      this.pushed = false;
      history.back();
    }
    this.fitKeyboard();
    if (open) this.frame?.focus();
  }

  /** Hand the chat a question (opens the window). */
  ask(question: string): void {
    this.setOpen(true);
    this.post({ type: 'ask', question });
  }

  /** Tell the chat where the visitor is, so a turn is logged against the right place. */
  page(path: string): void {
    this.at = path;
    this.post({ type: 'page', path });
  }

  private post(msg: ToChat): void {
    if (!this.frame?.contentWindow) return;
    if (!this.ready) {
      this.queue.push(msg);
      return;
    }
    this.frame.contentWindow.postMessage({ source: 'into-the-agent', ...msg }, location.origin);
  }
}
