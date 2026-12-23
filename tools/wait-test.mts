// How the loader waits for a picture or a font (src/util/inTime.ts), run in Node with no browser: npm test
import { inTime } from '../src/util/inTime.ts';

const after = <T,>(ms: number, value: T): Promise<T> => new Promise((r) => setTimeout(r, ms, value));
/** The main thread held, as by a first visit's shaders: timers fall due and nothing runs. */
const block = (ms: number): void => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

const cases: [string, () => Promise<boolean>][] = [
  ['a picture handed over once a busy page is free again is used', async () => {
    let arrive = (_: string): void => {};
    const picture = new Promise<string>((r) => (arrive = r)); // asked for at the start
    block(200); // longer than the whole wait
    setTimeout(() => arrive('picture'), 20); // the browser reports it only now
    return (await inTime(picture, 150)) === 'picture';
  }],
  ['one still on its way is waited for', async () => (await inTime(after(30, 'picture'), 500)) === 'picture'],
  ['one that is too late is left out, on time', async () => {
    const from = performance.now();
    return (await inTime(after(1500, 'picture'), 60)) === undefined && performance.now() - from < 1000;
  }],
  ['one that fails is left out at once', async () => {
    const from = performance.now();
    return (await inTime(Promise.reject(new Error('404')), 5000)) === undefined && performance.now() - from < 1000;
  }],
];

let failed = 0;
for (const [name, run] of cases) {
  const ok = await run();
  if (!ok) failed++;
  console.log(`${ok ? 'pass' : 'FAIL'}  ${name}`);
}
console.log(`\n${cases.length - failed} of ${cases.length} passed`);
process.exit(failed ? 1 : 0);
