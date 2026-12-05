// "View detailed docs" opens here, over the descent, instead of taking the visitor to the 2D site: the two sites are
// different experiences (5 Dec 2026). The docs page is the written site's own file, shown in its 3D look (?in=3d: these
// colours and type, no link back to the 2D project page). Close, Escape or the browser's Back return to where the
// visitor was. Where the page can't be framed (a host other than the site, which serves both), it opens in a new tab.
const SITE = location.hostname === 'localhost' ? 'http://localhost:3000' : 'https://rishabh-hota.vercel.app';

export class DocsReader {
  private readonly root: HTMLElement;
  private frame: HTMLIFrameElement | null = null;
  private readonly closeBtn: HTMLButtonElement;
  private lastFocus: HTMLElement | null = null;
  private open_ = false;
  private pushed = false;
  /** The production 3D page is served at the site's own address, so the site lets it frame the docs. */
  readonly enabled = location.origin === SITE || location.hostname === 'localhost';

  constructor() {
    this.root = document.createElement('section');
    this.root.className = 'docs';
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Detailed docs');
    this.root.innerHTML =
      '<button class="docs__close mono" type="button">← back to the descent</button>';
    this.closeBtn = this.root.querySelector('button') as HTMLButtonElement;
    (document.getElementById('app') ?? document.body).appendChild(this.root);

    this.closeBtn.addEventListener('click', () => this.close());
    // The descent hears the wheel and the pointer on the whole window: over the reader they are the reader's.
    for (const type of ['wheel', 'pointerdown', 'pointermove', 'pointerup', 'pointercancel'])
      this.root.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    // Any docs link, wherever it is drawn (a station card, the project window): read here.
    document.addEventListener(
      'click',
      (e) => {
        const a = (e.target as HTMLElement).closest?.('a[href]') as HTMLAnchorElement | null;
        if (!a || !this.enabled || e.ctrlKey || e.metaKey || e.shiftKey || e.button !== 0) return;
        const url = new URL(a.href, location.href);
        if (url.origin !== SITE || !url.pathname.startsWith('/docs/') || !url.pathname.endsWith('.html')) return;
        e.preventDefault();
        e.stopPropagation();
        this.open(url.pathname);
      },
      true,
    );
    // While it is open, keys belong to it: Escape closes it, and no key steps the descent or closes the window under it.
    window.addEventListener(
      'keydown',
      (e) => {
        if (!this.open_) return;
        if (e.key === 'Escape') this.close();
        if (e.key !== 'Tab') e.stopImmediatePropagation();
      },
      true,
    );
    // Escape pressed while the visitor reads inside the page: the page tells us.
    window.addEventListener('message', (e) => {
      if (e.origin === SITE && e.source === this.frame?.contentWindow && (e.data as { docs?: string })?.docs === 'close') this.close();
    });
    window.addEventListener('popstate', () => {
      if (this.open_) {
        this.pushed = false;
        this.close();
      }
    });
  }

  get isOpen(): boolean {
    return this.open_;
  }

  open(path: string): void {
    this.lastFocus = document.activeElement as HTMLElement | null;
    this.open_ = true;
    // A new frame each time, given its address before it joins the page: pointing a loaded frame elsewhere adds an
    // entry to the tab's history, and Back would then move the hidden frame instead of closing the reader.
    this.frame?.remove();
    this.frame = document.createElement('iframe');
    this.frame.className = 'docs__frame';
    this.frame.title = 'Detailed docs';
    this.frame.src = `${SITE}${path}?in=3d`;
    this.root.appendChild(this.frame);
    this.root.hidden = false;
    document.body.classList.add('is-docs');
    requestAnimationFrame(() => this.root.classList.add('is-on'));
    // Back closes the reader and keeps the visitor in the descent.
    history.pushState({ docs: path }, '');
    this.pushed = true;
    this.closeBtn.focus({ preventScroll: true });
  }

  close(): void {
    if (!this.open_) return;
    this.open_ = false;
    this.root.classList.remove('is-on');
    document.body.classList.remove('is-docs');
    if (this.pushed) {
      this.pushed = false;
      history.back();
    }
    window.setTimeout(() => {
      if (this.open_) return;
      this.root.hidden = true;
      this.frame?.remove(); // its pictures and memory go with it
      this.frame = null;
    }, 400);
    this.lastFocus?.focus?.({ preventScroll: true });
  }
}
