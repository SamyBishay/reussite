import { describe, it, expect } from 'vitest';
import { filesOf, guard, isBroken, isWrongFile } from './swGuard';

const at = 'https://app.example/';
const res = (type: string, body = 'x', status = 200) => new Response(body, { status, headers: { 'content-type': type } });
const page = (js: string) => `<script type="module" crossorigin src="./assets/${js}"></script><link rel="stylesheet" href="./assets/index-1.css"><link rel="icon" href="icons/icon.svg">`;

describe('the page in place of a file', () => {
  it('is wrong for a script, a style, a font and a picture, whatever follows the name', () => {
    for (const f of ['assets/index-abc.js', 'assets/index-abc.css', 'assets/a.woff2', 'icons/icon.svg', 'manifest.webmanifest?__WB_REVISION__=1']) expect(isWrongFile(at + f, 'text/html; charset=utf-8'), f).toBe(true);
  });
  it('is right for the page itself, and a file of its own type is right', () => {
    for (const [f, type] of [['', 'text/html'], ['index.html?__WB_REVISION__=1', 'text/html'], ['drop', 'text/html'], ['assets/index-abc.js', 'text/javascript'], ['assets/x.js', null]] as const) expect(isWrongFile(at + f, type), f).toBe(false);
  });
});

it('filesOf reads the scripts and styles a page names', () => {
  expect(filesOf(page('index-1.js'), at + 'index.html?__WB_REVISION__=1')).toEqual([at + 'assets/index-1.js', at + 'assets/index-1.css']);
});

describe('the guard', () => {
  const now = new Set([at + 'assets/index-1.js', at + 'assets/index-1.css']);
  let found = 0;
  const g = guard(u => now.has(u), () => { found++; });
  const js = new Request(at + 'assets/index-1.js'), html = new Request(at + 'index.html?__WB_REVISION__=1');
  it('stores a good file, and neither the page in its place, nor an error, nor the page of another version', async () => {
    const good = res('text/javascript'), right = res('text/html', page('index-1.js'));
    expect(await g.cacheWillUpdate({ request: js, response: good })).toBe(good);
    expect(await g.cacheWillUpdate({ request: html, response: right })).toBe(right);
    expect(await right.text(), 'the page can still be read').toContain('index-1.js');
    expect(await g.cacheWillUpdate({ request: js, response: res('text/html') })).toBeNull();
    expect(await g.cacheWillUpdate({ request: js, response: res('text/javascript', 'x', 404) })).toBeNull();
    expect(await g.cacheWillUpdate({ request: html, response: res('text/html', page('index-0.js')) })).toBeNull();
  });
  it('passes over a bad one that is stored already, and says so', async () => {
    const good = res('text/javascript');
    expect(await g.cachedResponseWillBeUsed({ request: js, cachedResponse: good })).toBe(good);
    expect(await g.cachedResponseWillBeUsed({ request: js })).toBeNull();
    expect(found).toBe(0);
    expect(await g.cachedResponseWillBeUsed({ request: js, cachedResponse: res('text/html') })).toBeNull();
    expect(await g.cachedResponseWillBeUsed({ request: html, cachedResponse: res('text/html', page('index-0.js')) })).toBeNull();
    expect(found).toBe(2);
  });
});

it('isBroken finds a bad file, or a page whose files are missing, among those kept', async () => {
  const cache = (files: Record<string, Response>) => ({ keys: async () => Object.keys(files).map(f => new Request(at + f)), match: async (k: Request) => files[k.url.slice(at.length)] }) as unknown as Cache;
  const kept = (js: Response, html = page('index-1.js')) => cache({ 'index.html?__WB_REVISION__=1': res('text/html', html), 'assets/index-1.js': js, 'assets/index-1.css': res('text/css') });
  expect(await isBroken(kept(res('text/javascript')))).toBe(false);
  expect(await isBroken(kept(res('text/html')))).toBe(true);
  expect(await isBroken(kept(res('text/javascript'), page('index-0.js')))).toBe(true);
});
