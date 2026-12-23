/**
 * What `asked` brings, or undefined when it fails or takes more than `ms` from this call. Ask early, call this only when
 * the thing is needed: a clock started with the request runs out while a first visit's shaders hold the main thread, and
 * a picture that had long arrived was taken for late (every project screen stayed blank on a first visit, 23 Dec 2026).
 */
export function inTime<T>(asked: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const clock = setTimeout(resolve, ms, undefined);
    const done = (value?: T): void => {
      clearTimeout(clock);
      resolve(value);
    };
    asked.then(done, () => done());
  });
}
