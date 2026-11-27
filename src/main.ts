import './style.css';
import { addAction, startAnalytics } from './analytics';
import { Experience } from './experience/Experience';
import { Agent } from './ui/Agent';

/** The written site: where every visitor goes when the descent cannot run. */
const PORTFOLIO = 'https://rishabh-hota.vercel.app/';
const leave = (): void => location.replace(PORTFOLIO);

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const note = document.getElementById('gate-note') as HTMLParagraphElement;
const status = document.getElementById('gate-status') as HTMLParagraphElement;

startAnalytics();
const pill = document.getElementById('ask') as HTMLAnchorElement;
pill.addEventListener('click', () => addAction('ask_dumbledore'));

let experience: Experience | undefined;
try {
  experience = new Experience(canvas);
} catch (err) {
  console.error(err);
  status.textContent = 'unavailable';
  note.textContent = 'This browser cannot run WebGL. Taking you to the written site.';
  leave();
}

/**
 * Where the chat sends the visitor, with no click anywhere: a path on the written site becomes a
 * warp to the chamber that holds it; a page this descent has no room for opens on the written site.
 */
function navigate(exp: Experience, path: string): void {
  const clean = path.split(/[?#]/)[0] ?? '';
  const seg = clean.split('/').filter(Boolean);
  const item = path.split('#')[1];
  const go = (id: string, slug = item): void => {
    const k = exp.chapters.findIndex((c) => c.id === id);
    if (k >= 0) void exp.travelTo(k, slug);
  };
  // A hash that names a chamber (skills, education, achievements…) wins: the written site keeps those on one page.
  if (item && exp.chapters.some((c) => c.id === item)) return go(item, undefined);
  if (seg.length === 0 || clean === '/3d') return go('home');
  const chamber = CHAMBER_OF[seg[0] ?? ''];
  if (!chamber) return location.assign(PORTFOLIO.replace(/\/$/, '') + path);
  // Dumbledore points either at a whole section (/projects) or at one thing in it: its own page (/projects/<slug>,
  // /blog/<slug>) or its tile (/experience#<slug>, /services#<slug>). One thing lands on that thing, for every kind:
  // a project opens its window; the rest fly to the chamber and stop at the item. (Experience and services used to
  // drop the item and stop at the chamber's door.)
  const one = seg[1] ?? item;
  if (chamber === 'projects' && one) void exp.goToProject(one);
  else go(chamber, one);
}

/** The written site's sections → the chambers that hold the same items (same slugs as its pages and anchors). */
const CHAMBER_OF: Record<string, string> = {
  projects: 'projects',
  publications: 'research',
  experience: 'experience',
  services: 'services',
  blog: 'writing',
  resume: 'contact',
};

if (experience) {
  const exp = experience;
  const agent = new Agent(
    pill,
    (path) => navigate(exp, path),
    (what) => {
      if (what === 'written') return location.assign(PORTFOLIO);
      exp.move(what);
    },
  );
  const book = document.getElementById('book') as HTMLAnchorElement | null;
  book?.addEventListener('click', () => addAction('book_call'));
  exp.onChapter = (id) => agent.page(`/3d#${id}`);
  // A station's "Ask Dumbledore": the same pill the corner shows (the chat here, the written site's chat elsewhere).
  exp.onAsk = () => pill.click();
  exp.onTooSlow = () => {
    exp.stop();
    leave();
  };
  exp
    .load((p) => exp.overlay.progress(p))
    .then(() =>
      exp.overlay.ready(() => {
        addAction('descend');
        exp.start();
        // A sticky button from the first step down to the last: it never fades with the chambers or the pointer.
        book?.classList.add('is-on');
        book?.setAttribute('aria-hidden', 'false');
        if (book) book.tabIndex = 0;
      }),
    )
    .catch((err) => {
      console.error(err);
      exp.overlay.fail('The scene could not load.');
      leave();
    });
  // Read-only handles for the test harness.
  (window as unknown as { __ita: Experience }).__ita = exp;
  (window as unknown as { __agent: Agent }).__agent = agent;
}
