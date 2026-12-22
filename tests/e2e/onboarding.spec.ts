import { test, expect, type Browser, type BrowserContextOptions, type Page, type Route, type TestInfo } from '@playwright/test';
import { playSetup, resumeAiChoice, everythingOn, importSample, newInstall, noSideways, pastInstall, goTab, goNotifications, expandSettings, setLanguage, PHONES, LANGS, NO_SERVICE_WORKER } from './helpers';

// First-run setup has two cards. Older saved AI screens still resume (resumeAiChoice).
// The same connect screen and the key screen open from Settings → How Réussite understands you, in a sheet.
// A new device is one that has no data and no record of having finished. Every other test runs as a device that has (playwright.config.ts puts the record in
// localStorage); these ask for a new one.
const NEW_DEVICE = { cookies: [], origins: [] };
const OPENROUTER = 'https://openrouter.ai/api/v1/chat/completions';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST, OPTIONS' };
const next = (page: Page) => page.getByTestId('ob-next').click();
/** The AI screens opened from Settings speak the solitaire's words like the rest of the app (14 Nov): never the old pillars or kinds of time. */
const noJargon = async (page: Page, where: string) => {
  const text = await page.locator('.ob').innerText();
  expect(text, where).not.toMatch(/\b(pillars?|kinds? of time)\b/i);
};

type Wire = { messages: { role: string; content: string | { type: string; text: string }[] }[] };
/** Answer each AI call with the next reply (the last repeats); returns the request bodies seen. */
async function stub(page: Page, ...replies: (object | number)[]) {
  const seen: Wire[] = [];
  await page.route(OPENROUTER, async (route: Route) => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = route.request().postDataJSON();
    // The key tutorial's "Test the connection" is not a turn of the conversation.
    if (JSON.stringify(body).includes('Connection test.')) return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ choices: [{ message: { content: '{"ok": true}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) });
    seen.push(body);
    const r = replies[Math.min(seen.length - 1, replies.length - 1)]!;
    if (typeof r === 'number') return route.fulfill({ status: r, headers: { ...cors, 'content-type': 'application/json' }, body: '{"error":{"message":"down"}}' });
    await route.fulfill({
      status: 200, headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({ choices: [{ message: { content: JSON.stringify(r) } }], usage: { prompt_tokens: 3000, completion_tokens: 400, cost: 0.01 } }),
    });
  });
  return seen;
}
const text = (w: Wire) => w.messages.map(m => (typeof m.content === 'string' ? m.content : m.content.map(c => c.text).join(''))).join('\n---\n');

const PILLARS = [{ name: 'The thesis', short: 'Thesis' }, { name: 'Paperwork', short: 'Papers' }, { name: 'My kids', short: 'Kids' }, { name: 'Rest and my sister', short: 'Rest' }];
const SETUP = [
  { op: 'settings.update', set: { pillars: PILLARS, preferences: { detail: 'very short', know: 'I start better with a time', never: 'no emojis' } } },
  { op: 'place.create', set: { name: 'Flat' } },
  { op: 'place.create', set: { name: 'Library' } },
];
const ASKING = { say: 'What does a usual week look like for you?', changes: [] };
const PROPOSAL = { say: 'You are finishing a thesis, you have two kids, and you want time for your sister. Here are four suits and two places.', changes: SETUP };

const placeCount = (page: Page) => page.evaluate(() => new Promise<number>(res => { const r = indexedDB.open('reussite'); r.onsuccess = () => { const q = r.result.transaction('places').objectStore('places').count(); q.onsuccess = () => res(q.result); }; }));

/** A device that finished set-up (the default one here), in Settings with the AI section open. */
async function settingsAi(page: Page) {
  await page.goto('/#settings');
  await expandSettings(page);
}

/** What this device has stored of its own (set-up's progress, the sync key): the app's own store, not the settings every install starts with. */
const storedLocally = (page: Page) => page.evaluate(() => new Promise<string[]>((res, rej) => {
  const r = indexedDB.open('reussite');
  r.onerror = () => rej(r.error);
  r.onsuccess = () => { const q = r.result.transaction('local').objectStore('local').getAllKeys(); q.onsuccess = () => res(q.result.map(String)); };
}));

/** Reopen a setup paused on the old choice of AI. */
async function toAiChoice(page: Page) {
  await page.goto('/');
  await pastInstall(page);
  await resumeAiChoice(page);
  await expect(page.getByTestId('ob-ai')).toBeVisible();
}

/** Stand in for the relay's answer about the connector: an app has just called. */
const appCalls = (page: Page) => page.route('**/v1/spaces/*/connector', async route => {
  if (route.request().method() !== 'GET') return route.fallback();
  await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ on: true, lastUsed: Date.now(), url: 'http://localhost:8787/mcp' }) });
});

test.describe('on a new device', () => {
  test.use({ storageState: NEW_DEVICE });

  test('install comes first and stores nothing; then two buttons, new or returning, and Back', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByTestId('ob-install')).toBeVisible();
    await expect(page.getByTestId('ob-not-therapy')).toContainText('doesn’t replace therapy');
    await expect(page.locator('.tabbar')).toHaveCount(0);
    for (const k of ['onboarding.at', 'sync.key', 'onboarding']) expect(await storedLocally(page)).not.toContain(k);
    await page.getByTestId('ob-lang-fr').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
    await page.getByTestId('ob-lang-en').click();
    await pastInstall(page);
    await expect(page.getByTestId('ob-who').locator('.ob-big button')).toHaveText(['Get started', 'I already use Réussite']);
    await page.getByTestId('ob-back').click();
    await expect(page.getByTestId('ob-install')).toBeVisible();
  });

  test('no AI: straight Home, the four suits applied unasked, named once behind the bell until dismissed; set-up never comes back', async ({ page }) => {
    await newInstall(page);
    await expect(page.getByTestId('suits-line')).toHaveCount(0); // Home stays bare
    await expect(page.getByTestId('bell-dot')).toBeVisible();
    await expect(page.locator('.tabbar .tab')).toHaveCount(2); // the simple start
    await page.getByTestId('home-bell').click();
    await expect(page.getByTestId('suits-line')).toContainText('Work');
    await expect(page.getByTestId('suits-line')).toContainText('Personal projects');
    await expect(page.getByTestId('suits-line')).toContainText('Rename or change them in Settings.');
    await page.getByTestId('suits-line-ok').click();
    await expect(page.getByTestId('suits-line')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('suits-line')).toHaveCount(0);
    await expect(page.locator('.ob')).toHaveCount(0);
    expect(await placeCount(page)).toBe(0);
    await goTab(page, 'settings');
    await expandSettings(page);
    await expect(page.getByTestId('suit-desc-S')).toHaveValue(/Job or studies/);
    await expect(page.getByTestId('ai-none')).toHaveAttribute('aria-pressed', 'true');
  });

  test('opening Settings also puts the suits line away', async ({ page }) => {
    await newInstall(page);
    await goTab(page, 'settings');
    await goNotifications(page);
    await expect(page.getByTestId('next-steps')).toBeVisible();
    await expect(page.getByTestId('suits-line')).toHaveCount(0);
  });

  test('closing half-way comes back to the same screen', async ({ page }) => {
    await toAiChoice(page);
    await page.reload();
    await expect(page.getByTestId('ob-ai')).toBeVisible();
    await page.getByTestId('ob-app-key').click();
    await page.reload();
    await expect(page.getByTestId('ob-key')).toBeVisible();
  });

  test('a key: where to get one, Test key says what is wrong in plain words, then that it works, and Continue goes Home with it on', async ({ page }) => {
    let works = false;
    await page.route(OPENROUTER, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
      await route.fulfill(works
        ? { status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ choices: [{ message: { content: '{"ok": true}' } }], usage: { prompt_tokens: 10, completion_tokens: 5 } }) }
        : { status: 401, headers: { ...cors, 'content-type': 'application/json' }, body: '{"error":{"message":"No auth credentials found"}}' });
    });
    await toAiChoice(page);
    await page.getByTestId('ob-app-key').click();
    await expect(page.getByTestId('ob-key-link').nth(1)).toHaveAttribute('href', 'https://openrouter.ai/keys');
    await expect(page.getByTestId('ob-key-where')).toContainText('on this device only');
    await expect(page.getByTestId('ob-next')).toBeDisabled();
    await page.getByTestId('ai-key').fill('sk-or-wrong');
    await page.getByTestId('ob-key-test').click();
    await expect(page.getByTestId('ob-key-test-result')).toContainText('That key was refused');
    await expect(page.getByTestId('ob-next')).toBeDisabled();
    works = true;
    await page.getByTestId('ai-key').fill('sk-or-right');
    await page.getByTestId('ob-key-test').click();
    await expect(page.getByTestId('ob-key-test-result')).toContainText('It works');
    await next(page);
    await expect(page.getByTestId('home')).toBeVisible();
    await goTab(page, 'settings');
    await expandSettings(page);
    await expect(page.getByTestId('ai-openai')).toHaveAttribute('aria-pressed', 'true');
  });

  // ---- An AI app through the connector (needs the relay on :8787, which has a throwaway wrap key)

  // The relay's answer is stubbed after a reload (NO_SERVICE_WORKER says why).
  test.describe(() => {
    test.use(NO_SERVICE_WORKER);

    test('Claude: privacy first, then the address and code with a Copy each, New code changes only the code, the first call shows Connected, the key is saved, Home', async ({ page }) => {
      test.slow();
      await toAiChoice(page);
      await page.getByTestId('ob-app-claude').click();
      await expect(page.getByTestId('ob-link')).toContainText('A connector (some apps call it an MCP server)');
      await expect(page.getByTestId('ob-link-first')).toContainText('not in the phone app');
      await expect(page.getByTestId('ob-link')).toContainText('whoever runs the relay can read your whole deck');
      expect(await storedLocally(page)).not.toContain('sync.key'); // nothing made before the tap
      await page.getByTestId('ob-link-on').click();
      await expect(page.getByTestId('ob-link-url')).toHaveText('http://localhost:8787/mcp');
      await expect(page.getByTestId('ob-link-copy-url')).toBeVisible();
      await page.getByTestId('ob-link').locator('summary').first().click();
      await expect(page.getByTestId('ob-link-steps')).toBeVisible();
      await expect(page.getByTestId('ob-link-steps')).toContainText('Add custom connector');
      await expect(page.getByTestId('ob-link-open')).toHaveAttribute('href', 'https://claude.ai/customize/connectors');
      await expect(page.getByTestId('connector-code')).toHaveCount(0);
      await page.getByTestId('ob-link-need-code').click();
      await expect(page.getByTestId('ob-link-copy-code')).toBeVisible();
      const code = await page.getByTestId('connector-code').innerText();
      await page.getByTestId('connector-new-code').click();
      await expect(page.getByTestId('connector-code')).not.toHaveText(code);
      await page.getByTestId('ob-back').click();
      await expect(page.getByTestId('ob-link-url')).toHaveText('http://localhost:8787/mcp');
      await page.getByTestId('ob-link-trouble-open').click();
      await expect(page.getByTestId('ob-link-trouble').getByTestId('diagnostics-open')).toBeVisible();
      await page.getByTestId('ob-link-need-code').click();
      await page.reload();
      await expect(page.getByTestId('connector-code')).toBeVisible();
      await page.getByTestId('ob-link-entered').click();
      await expect(page.getByTestId('ob-link-test')).toContainText('What’s on my Réussite today?');
      await expect(page.getByTestId('ob-link-state')).toContainText('Waiting for your AI app');

      await appCalls(page);
      await expect(page.getByTestId('ob-connected')).toContainText('Connected', { timeout: 15_000 });
      await expect(page.getByTestId('recovery-key')).toBeVisible({ timeout: 10_000 }); // moves on by itself
      await page.getByTestId('ob-link-key-saved').click();
      await expect(page.getByTestId('home')).toBeVisible();
      await goNotifications(page);
      await expect(page.getByTestId('suits-line')).toBeVisible();
      await expect(page.getByTestId('next-steps')).toBeVisible();
      await expect(page.getByTestId('next-connector')).toHaveCount(0);
      await expect(page.getByTestId('next-key')).toHaveCount(0);
    });
  });

  test('"Skip, I’ll connect later": the key is still shown, and connecting stays under Next steps', async ({ page }) => {
    test.slow();
    await toAiChoice(page);
    await page.getByTestId('ob-app-chatgpt').click();
    await page.getByTestId('ob-link-on').click();
    await expect(page.getByTestId('ob-link-url')).toBeVisible();
    await page.getByTestId('ob-link-later').click();
    await page.getByTestId('ob-link-key-saved').click();
    await expect(page.getByTestId('home')).toBeVisible();
    await goNotifications(page);
    await expect(page.getByTestId('next-connector')).toBeVisible();
  });

  test('back from the connector to "I don’t use an AI": the space made for it is deleted', async ({ page }) => {
    test.slow();
    await toAiChoice(page);
    await page.getByTestId('ob-app-claude').click();
    await page.getByTestId('ob-link-on').click();
    await expect(page.getByTestId('ob-link-url')).toBeVisible();
    await page.getByTestId('ob-back').click();
    await page.getByTestId('ob-app-none').click();
    await expect(page.getByTestId('home')).toBeVisible();
    expect(await storedLocally(page)).not.toContain('sync.key');
    await goTab(page, 'settings');
    await expandSettings(page);
    await expect(page.getByTestId('sync-setup')).toBeVisible();
  });

  test('Next steps: each line opens its Settings section, a line that is done goes, and the list can be hidden for good', async ({ page }) => {
    await newInstall(page);
    await everythingOn(page); // Addresses & people starts off on a new install (15 Nov), and its line shows only while it is on
    await page.getByTestId('home-bell').click();
    await expect(page.getByTestId('next-steps')).toBeVisible();
    await noSideways(page, 'next steps');
    for (const l of ['sync', 'ai', 'calendar', 'addresses']) await expect(page.getByTestId('next-' + l)).toBeVisible();
    await page.getByTestId('next-addresses').click();
    await expect(page.getByTestId('settings')).toBeVisible();
    await expect(page.getByTestId('addresses-settings')).toBeVisible(); // its folds opened
    await expect(page.getByTestId('addresses-switch')).toBeVisible();
    await goNotifications(page);
    await page.getByTestId('next-sync').click();
    await expect(page.getByTestId('sync')).toHaveJSProperty('open', true);
    await goNotifications(page);
    await page.getByTestId('next-calendar').click();
    await expect(page.getByTestId('calendar-feed')).toBeVisible();
    await goNotifications(page);
    // A line that is done goes by itself.
    await page.getByTestId('next-addresses').click();
    await page.getByTestId('addresses-switch').uncheck();
    await goNotifications(page);
    await expect(page.getByTestId('next-addresses')).toHaveCount(0);
    await expect(page.getByTestId('next-sync')).toBeVisible();
    await page.getByTestId('next-dismiss').click();
    await expect(page.getByTestId('next-steps')).toHaveCount(0);
    await page.reload();
    await expect(page.getByTestId('next-steps')).toHaveCount(0);
  });

  for (const [w, h] of PHONES) for (const lang of LANGS) {
    test(`every set-up screen fits, with 44px targets (${w}×${h}, ${lang})`, async ({ page }) => {
      test.slow();
      await page.setViewportSize({ width: w, height: h });
      await page.goto('/');
      await page.getByTestId('ob-lang-' + lang).click();
      await checkFits(page, 'ob-welcome');
      await playSetup(page);
      await checkFits(page, 'ob-install');
      await pastInstall(page);
      await checkFits(page, 'ob-who');
      await page.getByTestId('ob-returning').click();
      await checkFits(page, 'ob-pair');
      await page.getByTestId('ob-back').click();
      await resumeAiChoice(page);
      await checkFits(page, 'ob-ai');
      await page.getByTestId('ob-app-key').click();
      await checkFits(page, 'ob-key');
      await page.getByTestId('ob-back').click();
      await page.getByTestId('ob-app-chatgpt').click(); // the longest words
      await checkFits(page, 'ob-link');
      await expect(page.getByTestId('ob-link-on')).toBeInViewport({ ratio: 1 });
      await page.getByTestId('ob-link-on').click();
      await expect(page.getByTestId('ob-link-url')).toBeVisible();
      await page.getByTestId('ob-link-trouble-open').click();
      await checkFits(page, 'ob-link');
      await page.getByTestId('ob-link-need-code').click();
      await expect(page.getByTestId('connector-code')).toBeVisible();
      await checkFits(page, 'ob-link');
      await page.getByTestId('ob-link-entered').click();
      await checkFits(page, 'ob-link');
      await page.getByTestId('ob-link-later').click();
      await checkFits(page, 'ob-recovery');
    });
  }
});

test.describe('the setup hand', () => {
  test.use({ storageState: NEW_DEVICE, ...NO_SERVICE_WORKER });

  for (const [width, height] of [...PHONES, [375, 667], [430, 932]] as const) for (const lang of LANGS) {
    test(`iPhone instructions and both choices are in reach without scrolling (${width}, ${lang})`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(ua => Object.defineProperty(navigator, 'userAgent', { value: ua }), UA.iosSafari);
      await page.goto('/');
      await page.getByTestId('ob-lang-' + lang).click();
      await expect(page.getByTestId('ob-welcome')).toContainText(lang === 'fr' ? 'Deux cartes' : 'Two cards');
      await expect(page.getByTestId('ob-play')).toBeInViewport({ ratio: 1 });
      await playSetup(page);
      await expect(page.getByTestId('ob-install-steps')).toBeVisible();
      await expect(page.getByTestId('ob-install-done')).toBeInViewport({ ratio: 1 });
      await expect(page.getByTestId('ob-install-ioswarn')).toBeInViewport({ ratio: 1 });
      await noSideways(page, 'iPhone install');
      await pastInstall(page);
      await expect(page.getByTestId('ob-returning')).toBeInViewport({ ratio: 1 });
      await page.getByTestId('ob-new').click();
      await expect(page.getByTestId('home-input')).toBeVisible();
      await expect(page.getByTestId('ob-ai')).toHaveCount(0);
      await expect(page.locator('html')).toHaveAttribute('lang', lang);
      expect(await storedLocally(page)).not.toContain('sync.key');
    });
  }

  test('Settings resumes the pairing card after a reload and the test question after Finish later', async ({ page }) => {
    test.slow();
    await newInstall(page);
    await goTab(page, 'settings');
    await expandSettings(page);
    await page.getByTestId('connector-guided').click();
    await page.getByTestId('ob-app-chatgpt').click();
    await page.getByTestId('ob-link-on').click();
    await expect(page.getByTestId('ob-link-open')).toHaveAttribute('href', 'https://chatgpt.com/plugins');
    await page.getByTestId('ob-link-need-code').click();
    const code = await page.getByTestId('connector-code').innerText();
    expect(await page.evaluate(() => localStorage.getItem('reussite.connectorGuide'))).toBe('chatgpt/code/0');
    await page.reload();
    await expect(page.getByTestId('connector-code')).toBeVisible();
    await expect(page.getByTestId('connector-code')).not.toHaveText(code);
    await page.getByTestId('ob-link-entered').click();
    await page.getByTestId('ob-link-later').click();
    await expect(page.getByTestId('recovery-key')).toBeVisible();
    expect(await page.evaluate(() => sessionStorage.getItem('reussite.connecting'))).toBeNull();
    await page.getByTestId('ob-link-key-saved').click();
    await page.reload();
    await goNotifications(page);
    await page.getByTestId('next-connector').click();
    await expect(page.getByTestId('ob-link-copy-test')).toBeVisible();
    await expect(page.getByTestId('connector-code')).toHaveCount(0);
  });
});

// ---- The install screen, per browser

const UA = {
  iosSafari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/140.0.0.0 Mobile/15E148 Safari/604.1',
  iosWebview: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 390.0.0.28.85',
  androidWebview: 'Mozilla/5.0 (Linux; Android 16; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/140.0.0.0 Mobile Safari/537.36',
  android: 'Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
};

/** A new device in a browser that says it is `ua`: the app's screen only reads the browser's own words, so this is how each is shown. */
async function as(browser: Browser, info: TestInfo, ua: string, script?: () => void) {
  const ctx = await browser.newContext({ ...(info.project.use as BrowserContextOptions), storageState: NEW_DEVICE, userAgent: ua, viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  if (script) await page.addInitScript(script);
  await page.goto('/');
  await page.locator('.ob').waitFor();
  if (await page.getByTestId('ob-install').count()) await playSetup(page);
  return { ctx, page };
}

test('the install screen: Safari’s and Chrome’s own steps on an iPhone, and the warning about skipping', async ({ browser }, info) => {
  for (const [ua, kind, says] of [[UA.iosSafari, 'ios-safari', 'Open as Web App'], [UA.iosChrome, 'ios-chrome', 'right of the address bar']] as const) {
    const { ctx, page } = await as(browser, info, ua);
    await expect(page.getByTestId('ob-install')).toHaveAttribute('data-kind', kind);
    await expect(page.getByTestId('ob-install-steps')).toContainText('Add to Home Screen');
    await expect(page.getByTestId('ob-install-steps')).toContainText(says);
    await expect(page.getByTestId('ob-install-steps').locator('li svg')).toHaveCount(3);
    await expect(page.getByTestId('ob-install-ioswarn')).toContainText('the home-screen app won’t see it');
    await noSideways(page, kind);
    await page.getByTestId('ob-install-skip').click();
    await expect(page.getByTestId('ob-who')).toBeVisible();
    await ctx.close();
  }
});

test('inside another app’s browser: open it in Safari or Chrome, with a button that copies the link', async ({ browser }, info) => {
  for (const [ua, where] of [[UA.iosWebview, 'Safari'], [UA.androidWebview, 'Chrome']] as const) {
    const { ctx, page } = await as(browser, info, ua, () => {
      (window as unknown as { copied: string }).copied = '';
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (s: string) => { (window as unknown as { copied: string }).copied = s; } } });
    });
    await expect(page.getByTestId('ob-install')).toHaveAttribute('data-kind', 'inapp');
    await expect(page.getByTestId('ob-install-open')).toHaveText('Open this link in ' + where);
    await page.getByTestId('ob-install-copy').click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { copied: string }).copied)).toBe('http://localhost:4174/');
    await noSideways(page, 'in-app browser');
    await ctx.close();
  }
});

test('where the browser offers to install, one Install button; once installed, "open it from your home screen"', async ({ browser }, info) => {
  const { ctx, page } = await as(browser, info, UA.android);
  await expect(page.getByTestId('ob-install-steps')).toBeVisible(); // no offer yet: the steps
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt') as Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
    e.prompt = async () => { (window as unknown as { asked: boolean }).asked = true; };
    e.userChoice = Promise.resolve({ outcome: 'accepted' });
    window.dispatchEvent(e);
  });
  await expect(page.getByTestId('ob-install-steps')).toHaveCount(0);
  await page.getByTestId('ob-install-button').click();
  await expect(page.getByTestId('ob-install-done')).toContainText('home screen');
  expect(await page.evaluate(() => (window as unknown as { asked: boolean }).asked)).toBe(true);
  await ctx.close();
});

test('already running as an installed app: no install screen, and no Back on the first one', async ({ browser }, info) => {
  const { ctx, page } = await as(browser, info, UA.iosSafari, () => { Object.defineProperty(navigator, 'standalone', { value: true }); });
  await expect(page.getByTestId('ob-who')).toBeVisible();
  await expect(page.getByTestId('ob-install')).toHaveCount(0);
  await expect(page.getByTestId('ob-back')).toHaveCount(0);
  await ctx.close();
});

/** Nothing scrolls sideways and every target is at least 44px, on the screen named. */
async function checkFits(page: Page, id: string) {
  await expect(page.getByTestId(id)).toBeVisible();
  await noSideways(page, id);
  const small = await page.evaluate(() => [...document.querySelectorAll('.ob button, .ob a, .ob input, .ob select, .ob textarea, .ob summary')]
    .filter(el => !(el instanceof HTMLInputElement && (el.type === 'hidden' || el.type === 'checkbox')) && !(el instanceof HTMLAnchorElement && el.closest('.obsteps'))) // a link inside a sentence of the steps is text
    .map(el => { const r = el.getBoundingClientRect(); return { n: el.tagName + '.' + el.className + ' ' + (el.textContent ?? '').slice(0, 20), w: r.width, h: r.height }; })
    .filter(x => x.w > 0 && (x.h < 43.5 || x.w < 43.5)));
  expect(small, id + ': small targets').toEqual([]);
}

// ---- An AI, later: the guided screens open from Settings in a sheet (on a device that finished set-up)

/** Settings → How Réussite understands you, then the guided screens of one way: My own key (Get a key, step by step) or the connector. */
async function guided(page: Page, how: 'key' | 'connector') {
  await settingsAi(page);
  await page.getByTestId(how === 'connector' ? 'connector-guided' : 'ai-guided').click();
}
const sheet = (page: Page) => page.getByTestId('sheet');

test.describe('with an AI, from Settings', () => {
  test('with a key in the app: the tutorial, then a conversation that ends on the review screen, then Settings holds what was ticked', async ({ page }) => {
    const seen = await stub(page, ASKING, PROPOSAL);
    await settingsAi(page);
    // The way is chosen in Settings (My own key); its guided screens start at the tutorial.
    await expect(page.getByTestId('way-key')).toContainText('few cents a month');
    await page.getByTestId('ai-guided').click();
    // The tutorial: get a key, test it.
    await expect(page.getByTestId('ob-key')).toBeVisible();
    await expect(page.getByTestId('ob-key-link').nth(1)).toHaveAttribute('href', 'https://openrouter.ai/keys');
    await expect(page.getByTestId('ob-provider-hint')).toContainText('many models');
    await expect(page.getByTestId('ob-next')).toBeDisabled(); // nothing to talk to yet
    await page.getByTestId('ob-ai-anthropic').click();
    await expect(page.getByTestId('ob-key-link')).toHaveAttribute('href', /anthropic\.com/);
    await page.getByTestId('ob-ai-openai').click();
    await expect(page.getByTestId('ob-key-link').nth(1)).toHaveAttribute('href', 'https://openrouter.ai/keys'); // the switch has rendered
    await sheet(page).getByTestId('ai-key').fill('sk-or-test');
    await page.getByTestId('ob-key-test').click();
    await expect(page.getByTestId('ob-next')).toBeEnabled();
    await next(page);

    // The conversation. The AI's first line is the app's own: nothing is sent until the person has written.
    await expect(page.getByTestId('ob-chat')).toBeVisible();
    await expect(page.getByTestId('ob-chat-first')).toBeVisible();
    await noJargon(page, 'chat');
    const before = seen.length;
    await page.getByTestId('ob-chat-say').fill('I am finishing a thesis, I have two kids, and I would like to see my sister more.');
    await page.getByTestId('ob-chat-send').click();
    await page.getByTestId('ai-send').click(); // "Show me what's sent" appears here too
    await expect(page.getByTestId('ob-chat-you').first()).toContainText('usual week');
    expect(seen.length).toBe(before + 1);
    const first = text(seen[before]!);
    expect(first).toContain('four suits');
    expect(first).toContain('I am finishing a thesis');
    expect(first).toContain('never "pillar", "category" or "kind of time"');
    expect(first).toContain('Interpersonal obligations'); // it starts from the four suits a new person is given
    await page.getByTestId('ob-chat-say').fill('Mostly at home, and the library on weekdays.');
    await page.getByTestId('ob-chat-send').click();
    // The proposal: its words, then every change with a tick.
    await expect(page.getByTestId('review')).toBeVisible();
    await expect(page.getByTestId('ob-chat-you').last()).toContainText('four suits and two places');
    expect(text(seen[before + 1]!)).toContain('usual week'); // the exchange so far goes with it
    await expect(page.getByTestId('chg')).toHaveCount(3);
    await expect(page.getByTestId('review')).toContainText('Suit 1');
    await expect(page.getByTestId('review')).toContainText('The thesis');
    await expect(page.getByTestId('review')).toContainText('Rest and my sister');
    await expect(page.getByTestId('review')).toContainText('Flat');
    await noJargon(page, 'review');
    // One tick off: the library is not made.
    await page.getByTestId('chg').nth(2).locator('input').uncheck();
    await page.getByTestId('apply-changes').click();
    await expect(sheet(page)).toBeHidden(); // done: back in Settings

    await goTab(page, 'today');
    await expect(page.locator('.pile[data-suit=S]')).toHaveAttribute('aria-label', /The thesis/);
    await expect(page.locator('.pile[data-suit=D]')).toHaveAttribute('aria-label', /Papers|Paperwork/);
    await expect(page.locator('.pile[data-suit=H]')).toHaveAttribute('aria-label', /Rest/);
    await goTab(page, 'settings');
    await expect(page.getByTestId('places')).toContainText('Flat');
    await expect(page.getByTestId('places')).not.toContainText('Library');
    await expect(page.getByTestId('ai-openai')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('ai-key')).toHaveAttribute('placeholder', /replace/i);
    await expect(page.getByTestId('ai-prefs')).toHaveValue(/Level of detail: very short\./);
    await expect(page.getByTestId('ai-prefs')).toHaveValue(/Things to know about how I work: I start better with a time/);
    await expect(page.getByTestId('ai-prefs')).toHaveValue(/Things never to do: no emojis/);
  });

  test('unticking everything goes back to the conversation, and an AI that is down says so, with no copy-and-paste way out', async ({ page }) => {
    await stub(page, PROPOSAL, 500);
    await guided(page, 'key');
    await sheet(page).getByTestId('ai-key').fill('sk-or-test');
    await page.getByTestId('ob-key-test').click();
    await next(page);
    await page.getByTestId('ob-chat-say').fill('Thesis, kids, sister.');
    await page.getByTestId('ob-chat-send').click();
    await page.getByTestId('ai-send').click();
    await expect(page.getByTestId('review')).toBeVisible();
    await page.getByTestId('review').getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByTestId('ob-chat-say')).toBeVisible(); // back to talking, nothing written
    expect(await placeCount(page)).toBe(0);
    await page.getByTestId('ob-chat-say').fill('Change the second one.');
    await page.getByTestId('ob-chat-send').click();
    await expect(page.getByTestId('ai-error')).toBeVisible();
    await expect(page.getByTestId('ai-error').getByRole('button', { name: /chatbot/i })).toHaveCount(0);
    await expect(page.getByTestId('ob-paste')).toHaveCount(0);
    await expect(page.getByTestId('ob-chat-say')).toBeVisible(); // still talking: try again
  });

  test('the connector: the same screen as set-up’s, where only a call made after it opened counts, then the recovery key and back to Settings', async ({ page }) => {
    test.slow();
    await guided(page, 'connector');
    await page.getByTestId('ob-app-claude').click();
    await page.getByTestId('ob-link-on').click();
    await expect(page.getByTestId('ob-link-url')).toBeVisible();
    await expect(page.getByTestId('ob-link-error')).toHaveCount(0);
    await noJargon(page, 'connect the app');
    await appCalls(page);
    await expect(page.getByTestId('ob-connected')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('recovery-key')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('ob-link-key-saved').click();
    await expect(sheet(page)).toBeHidden();
    await expandSettings(page);
    await expect(page.getByTestId('connector-state')).toContainText('The connector is on');
    await goNotifications(page);
    await expect(page.getByTestId('next-sync')).toHaveCount(0);
    await expect(page.getByTestId('next-key')).toHaveCount(0);
  });

  test('a relay without the connector says so, and it can be left; the key is shown, not yet saved', async ({ page }) => {
    test.slow();
    await page.route('**/v1/spaces/*/connector', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      await route.fulfill({ status: 503, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ error: 'connector_unavailable' }) });
    });
    await guided(page, 'connector');
    await page.getByTestId('ob-app-claude').click();
    await page.getByTestId('ob-link-on').click();
    await expect(page.getByTestId('ob-link-error')).toContainText('no connector set up');
    await page.getByTestId('ob-link-later').click();
    await page.getByTestId('sheet').getByTestId('ob-link-key-saved').click();
    await expect(sheet(page)).toBeHidden();
  });

  for (const [width, french] of [[320, false], [375, false], [430, false], [320, true]] as const) {
    test(`the guided AI screens fit at ${width}px, with 44px targets${french ? ', in French' : ''}`, async ({ page }) => {
      test.slow();
      await stub(page, ASKING, PROPOSAL);
      await page.setViewportSize({ width, height: 700 });
      await page.goto('/');
      if (french) {
        await setLanguage(page, 'fr');
        await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
      } else await goTab(page, 'settings');
      await expandSettings(page);
      // With a key, every screen of the tutorial and the conversation.
      await page.getByTestId('ai-guided').click();
      await checkFits(page, 'ob-key');
      await sheet(page).getByTestId('ai-key').fill('sk-or-test');
      await page.getByTestId('ob-key-test').click();
      await expect(page.getByTestId('ob-key-test-result')).toBeVisible();
      await checkFits(page, 'ob-key');
      await next(page);
      await checkFits(page, 'ob-chat');
      await page.getByTestId('ob-chat-say').fill('A long first message about my days, '.repeat(6));
      await page.getByTestId('ob-chat-send').click();
      await page.getByTestId('ai-send').click();
      await expect(page.getByTestId('ob-chat-you').first()).toBeVisible();
      await page.getByTestId('ob-chat-say').fill('Mostly at home.');
      await page.getByTestId('ob-chat-send').click();
      await expect(page.getByTestId('review')).toBeVisible();
      await checkFits(page, 'ob-chat');
    });

  }
});

// ---- A device that pairs does not answer what its space already holds (needs the relay on :8787)

async function device(browser: Browser, info: TestInfo, newDevice: boolean) {
  const use = info.project.use as BrowserContextOptions;
  const ctx = await browser.newContext(newDevice ? { ...use, storageState: NEW_DEVICE } : use);
  return { ctx, page: await ctx.newPage() };
}
const nudge = (page: Page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

test('returning goes to the recovery key, then straight Home; nothing is pushed over the space', async ({ browser }, info) => {
  test.slow();
  const a = await device(browser, info, false);
  await a.page.goto('/#settings'); await expandSettings(a.page);
  await a.page.getByPlaceholder('Name of the new place').fill('Cabin');
  await a.page.getByTestId('add-place').click();
  // A pillar this device named its own way: the other must not overwrite it with defaults.
  await a.page.getByTestId('method').getByLabel('Name', { exact: true }).first().fill('Studio');
  await a.page.getByTestId('method').getByLabel('Name', { exact: true }).first().blur();
  await a.page.getByTestId('sync-setup').click();
  await a.page.getByTestId('sync-make-key').click();
  await expect(a.page.locator('svg.qr')).toBeVisible();
  const key = (await a.page.getByTestId('recovery-key').innerText()).trim();

  const b = await device(browser, info, true);
  await b.page.goto('/');
  await pastInstall(b.page);
  await b.page.getByTestId('ob-returning').click();
  await expect(b.page.getByTestId('ob-pair')).toBeVisible();
  await noSideways(b.page, 'pairing');
  // A wrong key says so; the right one joins.
  await b.page.getByTestId('sync-join-key').fill('NOPE');
  await b.page.getByTestId('sync-join-go').click();
  await expect(b.page.getByTestId('sync-join-error')).toBeVisible();
  await b.page.getByTestId('sync-join-key').fill(key);
  await b.page.getByTestId('sync-join-go').click();
  // Straight Home: no categories, tutorial or conversation, no recovery key to save.
  await expect(b.page.getByTestId('home')).toBeVisible();
  await expect(b.page.locator('.ob')).toHaveCount(0);
  // The space's own places and pillar names arrive; nothing from this device's defaults was pushed over them.
  await expect(async () => {
    await nudge(b.page);
    await goTab(b.page, 'settings');
    await expect(b.page.getByTestId('places')).toContainText('Cabin', { timeout: 800 });
  }).toPass({ timeout: 25_000, intervals: [700, 1000, 1500] });
  await goTab(b.page, 'today');
  await expect(b.page.locator('.pile[data-suit=S]')).toHaveAttribute('aria-label', /Studio/);
  await goTab(b.page, 'home');
  await b.page.reload();
  await expect(b.page.locator('.ob')).toHaveCount(0);
  await a.ctx.close(); await b.ctx.close();
});

test('a device that pairs by the usual way never sees onboarding, even before any data arrives', async ({ browser }, info) => {
  test.slow();
  const a = await device(browser, info, false);
  await a.page.goto('/#settings'); await expandSettings(a.page);
  await a.page.getByTestId('sync-setup').click();
  await a.page.getByTestId('sync-make-key').click();
  const key = (await a.page.getByTestId('recovery-key').innerText()).trim();
  // A device that has a key but nothing else yet: the record of the key is enough.
  const b = await device(browser, info, true);
  await b.page.goto('/');
  await pastInstall(b.page);
  await b.page.getByTestId('ob-returning').click();
  await b.page.getByTestId('sync-join-key').fill(key);
  await b.page.getByTestId('sync-join-go').click();
  await expect(b.page.getByTestId('home')).toBeVisible();
  await b.page.reload(); // closed before finishing
  await expect(b.page.getByTestId('home')).toBeVisible();
  await expect(b.page.locator('.ob')).toHaveCount(0);
  await a.ctx.close(); await b.ctx.close();
});

// ---- Existing installs never see it

test('a device with data never sees it, even with no record of having finished', async ({ page }) => {
  await importSample(page); // the record is in localStorage here; take it away to look like an install from before onboarding
  await page.evaluate(() => localStorage.removeItem('reussite.onboarded'));
  await page.reload();
  await expect(page.getByTestId('tabbar')).toBeVisible();
  await expect(page.locator('.ob')).toHaveCount(0);
  await goTab(page, 'today');
  await expect(page.getByTestId('first')).toContainText('Doctolib');
  // It is recorded now: wiping the list later does not start it. And there is no Next steps card on an install from before.
  expect(await page.evaluate(() => localStorage.getItem('reussite.onboarded'))).toBe('1');
  await goTab(page, 'home');
  await expect(page.getByTestId('next-steps')).toHaveCount(0);
});

test('a device with only a changed setting never sees it', async ({ page }) => {
  await page.goto('/#settings'); await expandSettings(page);
  await page.getByTestId('addresses-switch').click();
  await page.evaluate(() => localStorage.removeItem('reussite.onboarded'));
  await page.reload();
  await expect(page.locator('.ob')).toHaveCount(0);
  await expect(page.getByTestId('addresses-switch')).not.toBeChecked();
});
