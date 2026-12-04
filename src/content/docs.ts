import type { Item, Link } from './types';

// The written site. A local build opens the local one, so docs can be read before they are live.
const SITE = location.hostname === 'localhost' ? 'http://localhost:3000' : 'https://rishabh-hota.vercel.app';

/** "View detailed docs", for a project that has a docs page. */
export const docsLink = (item: Item): Link | undefined => (item.docs ? { label: 'View detailed docs', href: SITE + item.docs } : undefined);
