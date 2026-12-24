// What the 3D page keeps and sends about a visit (src/analytics.ts), and which scene each project opens with
// (src/windows/presets.ts), run in Node with no browser: npm test
import { readFileSync } from 'node:fs';
import { PRESET_OF } from '../src/windows/presets.ts';

// Just enough of a browser: the site's address, one tab's storage, and what goes out.
const store = new Map<string, string>();
const sent: { to: string; body: Record<string, unknown> }[] = [];
const heard: Record<string, (() => void)[]> = {};
const every: (() => void)[] = [];
const listen = (name: string, fn: () => void): void => void (heard[name] ??= []).push(fn);
const page = { visibilityState: 'visible', readyState: 'loading', referrer: '', addEventListener: listen };
const define = (name: string, value: unknown): void => void Object.defineProperty(globalThis, name, { value, configurable: true });
define('location', { origin: 'https://rishabh-hota.vercel.app', hostname: 'rishabh-hota.vercel.app', pathname: '/3d', search: '' });
define('screen', { width: 1280, height: 800 });
define('document', page);
define('window', { addEventListener: listen, setInterval: (fn: () => void) => every.push(fn) });
define('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) });
define('navigator', { language: 'en', sendBeacon: (to: string, blob: Blob) => (void blob.text().then((t) => sent.push({ to, body: JSON.parse(t) })), true) });
define('fetch', async (to: string, o: { body: string }) => (sent.push({ to, body: JSON.parse(o.body) }), new Response('{}')));

const { addAction, startAnalytics } = await import('../src/analytics.ts');
const saved = (): { token?: string; actions: string[] } => JSON.parse(store.get('visit') ?? '{}');
/** The tab is hidden, then seen again: the moment a visit is reported. */
const hide = async (): Promise<void> => {
  for (const v of ['hidden', 'visible']) {
    page.visibilityState = v;
    for (const fn of heard.visibilitychange ?? []) fn();
  }
  await new Promise((r) => setTimeout(r, 20));
};

const results: [string, boolean][] = [];
startAnalytics();
addAction('descend');
every[0]?.();
await hide();
results.push(['a tab without a token sends nothing', sent.length === 0]);

// Dumbledore's frame, in the same tab: it gets the token and adds what the visitor did in the chat.
store.set('visit', JSON.stringify({ ...saved(), token: 'signed', actions: [...saved().actions, 'chat_question'] }));
addAction('book_call');
results.push(['what the chat added is kept', saved().actions.join() === 'descend,chat_question,book_call' && saved().token === 'signed']);

every[0]?.();
await hide();
const ping = sent.find((s) => s.to.endsWith('/live'))?.body;
const report = sent.find((s) => s.to === '/api/visit')?.body;
results.push(['the ping carries the token', ping?.token === 'signed' && ping.page === '/3d']);
results.push(['the report carries the token and both sides’ actions', report?.token === 'signed' && String(report.actions) === 'descend,chat_question,book_call']);
results.push(['the report has the fields the site takes, and no others', Object.keys(report ?? {}).sort().join() === 'actions,activeSeconds,language,pages,referrer,screen,sessionId,startedAt,timezone,token,utm']);

const site = JSON.parse(readFileSync(new URL('../src/content/site.json', import.meta.url), 'utf8')) as { sections: { id: string; items: { slug: string }[] }[] };
const slugs = new Set(site.sections.find((s) => s.id === 'projects')?.items.map((p) => p.slug));
const lost = Object.keys(PRESET_OF).filter((slug) => !slugs.has(slug));
results.push([`every project scene belongs to a project${lost.length ? ` (not: ${lost.join(', ')})` : ''}`, lost.length === 0]);

for (const [name, ok] of results) console.log(`${ok ? 'pass' : 'FAIL'}  ${name}`);
const passed = results.filter(([, ok]) => ok).length;
console.log(`\n${passed} of ${results.length} passed`);
process.exit(passed === results.length ? 0 : 1);
