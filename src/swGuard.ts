// The guard on the files the service worker keeps (src/sw.ts). The host answers a file it does not have with the app's page and a 200 (`single-page-application` in wrangler.jsonc). A device that
// fetches a new version while it is still being rolled out can so be given the page in place of a script, or the page of the version before, which names scripts that are gone. Workbox keeps any
// 200 for good: the installed app then opens on an empty screen, every time, while the same address works in a browser that has its own copy (the owner's iPhone, 22 Dec 2026).

/** Is this the app's page in place of the file that was asked for? */
export function isWrongFile(url: string, contentType: string | null): boolean {
  const { pathname } = new URL(url);
  return /\.[a-z\d]+$/i.test(pathname) && !/\.html$/i.test(pathname) && /^\s*text\/html/i.test(contentType ?? '');
}

/** The scripts and styles of the build that a page names, as full addresses. */
export function filesOf(html: string, pageUrl: string): string[] {
  return [...html.matchAll(/(?:src|href)="([^"]*assets\/[^"]+\.(?:js|css))"/g)].map(m => new URL(m[1]!, pageUrl).href);
}

/** `has`: is this address a file of the same version? */
async function isBad(url: string, r: Response, has: (url: string) => boolean): Promise<boolean> {
  if (isWrongFile(url, r.headers.get('content-type'))) return true;
  return /\.html$/i.test(new URL(url).pathname) && !filesOf(await r.clone().text(), url).every(has);
}

/**
 * For Workbox's precache. A bad file is never stored: the install fails, the version in use stays, and the next look for an update tries again. One stored before this guard is passed over
 * (`found` is told): fetched again by an install, and from the network by a page.
 */
export function guard(has: (url: string) => boolean, found: () => void) {
  return {
    cacheWillUpdate: async ({ request, response }: { request: Request; response: Response }) => (response.status === 200 && !(await isBad(request.url, response, has)) ? response : null),
    cachedResponseWillBeUsed: async ({ request, cachedResponse }: { request: Request; cachedResponse?: Response }) => {
      if (!cachedResponse) return null;
      if (!(await isBad(request.url, cachedResponse, has))) return cachedResponse;
      found();
      return null;
    },
  };
}

/** Does this cache hold a bad file, or a page whose files it does not have? */
export async function isBroken(cache: Cache): Promise<boolean> {
  const keys = await cache.keys(), bare = new Set(keys.map(k => k.url.split('?')[0]!));
  for (const k of keys) {
    const r = await cache.match(k);
    if (r && await isBad(k.url, r, u => bare.has(u))) return true;
  }
  return false;
}
