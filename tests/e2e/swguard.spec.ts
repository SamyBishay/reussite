// The installed app must never open on an empty screen because of a file it kept (the owner's iPhone, 22 Dec 2026). The host answers a file it does not have with the app's page and a 200, so a
// device that updates while a version is being rolled out could keep the page under a script's name, for good (src/swGuard.ts). A small server plays that host here, with the build of this run.
import { test as base, expect, type Page } from '@playwright/test';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { AddressInfo } from 'node:net';

const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json' };
/** `missing`: files the host does not have yet. `sw`: another worker in place of the build's. */
interface Host { url: string; missing: RegExp | null; sw: string | null }

const test = base.extend<{ host: Host }>({
  host: async ({}, use) => {
    const host: Host = { url: '', missing: null, sw: null }, dist = join(process.cwd(), 'dist'), page = join(dist, 'index.html');
    const server = createServer((q, r) => {
      const path = decodeURIComponent((q.url ?? '/').split('?')[0]!);
      const file = join(dist, path === '/' ? 'index.html' : path);
      const has = existsSync(file) && !statSync(file).isDirectory() && !host.missing?.test(path), f = has ? file : page;
      r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'cache-control': 'public, max-age=0, must-revalidate' });
      r.end(path === '/sw.js' && host.sw ? host.sw : readFileSync(f));
    });
    await new Promise<void>(ok => server.listen(0, 'localhost', ok));
    host.url = 'http://localhost:' + (server.address() as AddressInfo).port + '/';
    await use(host);
    server.closeAllConnections();
    await new Promise(ok => server.close(ok));
  },
});
test.beforeEach(async ({ page }) => { await page.addInitScript(() => { try { localStorage.setItem('reussite.onboarded', '1'); } catch { /* fine */ } }); });

const home = (page: Page) => page.getByTestId('greeting-hello');
const controlled = (page: Page) => page.evaluate(async () => { await navigator.serviceWorker.ready; return !!navigator.serviceWorker.controller; });
const mainScript = () => /assets\/index-[\w-]+\.js/.exec(readFileSync(join(process.cwd(), 'dist', 'index.html'), 'utf8'))![0];

test('a broken file that was kept is passed over: the app opens', async ({ page, host }) => {
  await page.goto(host.url);
  await controlled(page);
  await page.reload();
  await expect.poll(() => controlled(page)).toBe(true);
  // The app's page is put in place of its main script, as a bad roll-out would.
  const kept = await page.evaluate(async js => {
    const name = (await caches.keys()).find(n => n.includes('-precache-'))!, cache = await caches.open(name);
    const key = (await cache.keys()).find(k => k.url.includes(js))!;
    await cache.put(key, new Response('<!doctype html><p>the page</p>', { headers: { 'content-type': 'text/html' } }));
    return (await (await cache.match(key))!.text()).length;
  }, mainScript());
  expect(kept).toBeGreaterThan(0);
  await page.reload();
  await expect(home(page)).toBeVisible();
});

test('a version that is only half there is not installed, and is once it is whole', async ({ page, host, browserName }) => {
  test.skip(browserName === 'firefox', 'Playwright cannot make Firefox look for a changed worker');
  // A script the page needs, and the worker keeps: the main one, by what it is. It was `nav-…`, a small file that Vite 8.4 stopped making, and then nothing was missing.
  const script = mainScript();
  expect(readFileSync(join(process.cwd(), 'dist', 'sw.js'), 'utf8'), 'the worker keeps it').toContain(script);
  host.missing = new RegExp(script.replaceAll('.', '\\.'));
  await page.goto(host.url);
  const worker = () => page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!(r?.active ?? r?.waiting); });
  // Asked for by hand: the app itself cannot start without that script.
  expect(await page.evaluate(async () => { const r = await navigator.serviceWorker.register('sw.js'); const w = r.installing; if (!w) return 'none'; return new Promise<string>(ok => { const on = () => { if (w.state === 'redundant' || w.state === 'activated') ok(w.state); }; w.addEventListener('statechange', on); on(); }); })).toBe('redundant');
  expect(await worker()).toBe(false);
  host.missing = null;
  await page.reload();
  await expect(home(page)).toBeVisible();
  await expect.poll(worker, { timeout: 15_000 }).toBe(true);
});

test('an app that opens on an empty screen mends itself with the next version, with no tap', async ({ page, host, browserName }) => {
  test.skip(browserName === 'firefox', 'Playwright cannot make Firefox look for a changed worker');
  // The worker of before: it keeps whatever it is given. Its cache has the app's page under the main script's name.
  host.sw = `const N = 'workbox-precache-v2-' + self.registration.scope, JS = ${JSON.stringify(mainScript())};
    self.addEventListener('install', e => e.waitUntil((async () => { const c = await caches.open(N), p = await (await fetch('./')).text(); await c.put('index.html?__WB_REVISION__=old', new Response(p, { headers: { 'content-type': 'text/html' } })); await c.put(JS, new Response(p, { headers: { 'content-type': 'text/html' } })); await self.skipWaiting(); })()));
    self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
    self.addEventListener('fetch', e => { if (e.request.mode === 'navigate') e.respondWith(caches.match('index.html?__WB_REVISION__=old')); else if (e.request.url.endsWith(JS)) e.respondWith(caches.match(e.request)); });`;
  await page.goto(host.url + '#home');
  await expect.poll(() => controlled(page)).toBe(true);
  await page.reload();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => document.getElementById('root')!.innerText + document.getElementById('topbar')!.innerText), 'the empty screen').toBe('');
  host.sw = null;
  await page.reload();
  await expect(home(page)).toBeVisible({ timeout: 20_000 });
});
