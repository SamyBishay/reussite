// The app frame: suit piles, "Still on…?" banner, the view, footer, and the tab bar at the bottom.
import { effect } from '@preact/signals';
import type { FunctionComponent } from 'preact';
import { useEffect } from 'preact/hooks';
import { ready, settings, today, toastMsg, start } from './store';
import { cardsOn, T } from './model';
import { applyTheme } from './theme';
import { SheetHost, suitName } from './ui';
import { interrupted } from './connectorGuide';
import { openGuidedAi } from '../flows/guidedAi';
import { OverlayHost, sheet } from './sheet';
import { openPile, openTask, rankOf, flows, moment } from './sheets';

import { view, go, fromHash, taskFromHash, planFromHash, clearTaskHash, calMode, type View } from './nav';
import { startKeyboard } from './keyboard';
import { startSync } from './sync';
import { startFeed } from './feed';
import { watchStanding } from './standing';
import { watchBigMoments } from './celebrate';
import { startPush } from './push';
import { UpdateBanner, UpdateHost } from './UpdateBanner';
import { StillBanner, ReadOnlyBanner, SyncStaleBanner, ViewingBanner } from './Banners';
import { Today, openClose } from '../views/Today';
import { Matrix } from '../views/Matrix';
import { Projects } from '../views/Projects';
import { Calendar } from '../views/Calendar';
import { Notifications } from '../views/Notifications';
import { Settings } from '../views/Settings';
import { Home } from '../views/Home';
import { Memory } from '../views/Memory';
import { History } from '../views/History';
import { Waiting } from '../views/Waiting';
import { Addresses } from '../views/Addresses';
import { openVisit } from './AddressSheets';
import { openBreakDown } from '../flows/breakdown';
import { openStuck } from '../flows/stuck';
import { openDecision } from '../flows/decision';
import { t, lang } from '../i18n';
import { SUIT_ORDER } from '../data/settings';
import { PreviewHost } from '../ai/ui';
import { aiReady, loadBaseOk } from '../ai/ask';
import { openMorning, openPlanDay } from '../flows/morning';
import { DropHost, InboxHost } from './Drop';
import { pruneExchanges } from './home';
import { decideOnboarding, onboarding } from './onboarding';
import { shownTabs, watchStart } from './simpleStart';
import { Onboarding } from '../flows/onboarding';
import { AddCard } from './AddCard';
import { Footer } from './Footer';
import { BARE, WIDE, TAB_KEY } from './Topbar';

// Guided flows open from sheets; registering them here keeps imports one-way.
flows.breakDown = openBreakDown;
flows.stuck = openStuck;
flows.decide = (id, link) => void openDecision(id, link);
flows.visit = openVisit;
flows.planDay = openPlanDay;

effect(() => { applyTheme(settings.value); });
// "By time of day" re-checks every minute.
setInterval(() => { if (settings.value.theme === 'time') applyTheme(settings.value); }, 60_000);

function Side() {
  const cards = cardsOn(today.value);
  const by: Record<string, number> = { S: 0, D: 0, C: 0, H: 0 };
  cards.forEach(c => (by[c.suit] = (by[c.suit] ?? 0) + 1));
  return (
    <aside class="side" aria-label={t('todaysCards')}>
      <div class="found">{SUIT_ORDER.map(s => {
        const n = by[s] ?? 0, g = settings.value.suits[s].glyph;
        return (
          <button type="button" class="pile" data-suit={s} onClick={() => openPile(s)} aria-label={t('pileLabel', { suit: suitName(s), n })}>
            <div class={'pc suit-' + s + (n ? '' : ' empty') + (n > 1 ? ' stack' : '')} style={n ? { color: 'var(--suit-' + s + ')' } : undefined}>
              {n > 0 && <><span class="r">{rankOf(n)}</span><span class="s">{g}</span></>}<span class="big">{g}</span>
            </div>
            <small>{suitName(s, true)}</small>
          </button>
        );
      })}</div>
      <button class="btn primary wide" id="closeSide" type="button" onClick={openClose}>{t('closeTheDay')}</button>
    </aside>
  );
}

// Line icons, 24 px grid; the label is what names the tab.
const TAB_ICON: Record<string, string> = {
  home: 'M4 11 12 4l8 7M6 10v9h12v-9',
  today: 'M5 4h14v16H5zM9 9h6M9 13h6M9 17h3',
  matrix: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  projects: 'M3 7a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
};
/** The five places, at the bottom (brief §5): no counts or badges. Settings, Memory and History belong to Home. A new install starts with Home and Today, and the others arrive (src/app/simpleStart.ts). */
function Tabs() {
  const v = view.value;
  const current = (x: View) => (x === 'home' ? v === 'home' || v === 'settings' || v === 'memory' || v === 'history' || v === 'addresses' || v === 'notifications' || v === 'waiting' : v === x);
  return (
    <nav class="tabbar" aria-label={t('views')} data-testid="tabbar">
      <div class="tabbar-in">
        {shownTabs().map(x => (
          <button class="tab" type="button" aria-current={current(x) ? 'page' : undefined} onClick={() => go(x)} data-testid={'tab-' + x}>
            <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d={TAB_ICON[x]} /></svg>
            <span>{t(TAB_KEY[x]!)}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}

/** Only the "Still on …?" banner lives here: a forgotten timer is data to fix, so it shows on every tab but Home (there it is an entry of Notifications). Start here, the clock and Pause are Today's alone. */
function Runbar() {
  return <div id="runbar">{view.value !== 'home' && view.value !== 'notifications' && <StillBanner />}</div>;
}

function PlaceBanner() {
  if (view.value === 'home' || view.value === 'settings' || view.value === 'memory' || view.value === 'history' || view.value === 'addresses' || view.value === 'notifications' || view.value === 'waiting' || (view.value === 'calendar' && calMode.value === 'log')) return null;
  return <ViewingBanner />;
}
function Moment() {
  const m = moment.value;
  if (!m) return null;
  return (
    <div class={'moment ' + m.kind} role="status" aria-live="polite" data-testid="moment">
      <div class="moment-cards" aria-hidden="true"><i /><i /><i /></div>
      <p class="eyebrow">{m.kind === 'project' ? t('projectComplete') : t('decisionMade')}</p>
      <p class="moment-name">{m.name}</p>
    </div>
  );
}

function Toast() {
  return toastMsg.value ? <div class="toast" role="status" aria-live="polite">{toastMsg.value}</div> : null;
}

const SCREENS: Record<View, FunctionComponent> = { home: Home, today: Today, matrix: Matrix, projects: Projects, calendar: Calendar, settings: Settings, memory: Memory, history: History, addresses: Addresses, notifications: Notifications, waiting: Waiting };

/** A link with `#task/<id>` (an event in a calendar app) opens that step's sheet, if it still exists. */
function openLinkedTask() {
  const id = taskFromHash();
  if (!id) return;
  clearTaskHash();
  if (T(id)) openTask(id);
}

/** A tap on the morning's notification (`#plan`): the planning conversation with an AI set up, else Today, as the notification always did. */
async function openLinkedPlan() {
  if (!planFromHash()) return;
  clearTaskHash();
  if (await aiReady()) { go('home'); openMorning(); } else go('today');
}

export function App() {
  useEffect(() => {
    void start().then(async () => {
      await decideOnboarding();
      watchStart(); openLinkedTask(); void openLinkedPlan(); void pruneExchanges(); void startFeed(); watchStanding(); watchBigMoments();
      await Promise.all([loadBaseOk(), startSync(), startPush()]);
      if (onboarding.value === 'off' && interrupted() && !sheet.value) void openGuidedAi('connector');
    });
  }, []);
  useEffect(() => { startKeyboard(); }, []);
  // Home and the Calendar never scroll (the page is one screen tall, what is inside scrolls), and the phone's rubber band is off while they are shown (html.home-lock, src/styles/app.css).
  // First-run set-up is none of them: it is a stack of pages that scroll, though the view behind it is Home (so the lock was on and the pages could not move).
  const setup = onboarding.value === 'show';
  useEffect(() => { const on = (view.value === 'home' || view.value === 'calendar') && !setup; document.documentElement.classList.toggle('home-lock', on); return () => document.documentElement.classList.remove('home-lock'); }, [view.value, setup]);
  useEffect(() => {
    const onHash = () => { const v = fromHash(); if (v) view.value = v; else if (ready.value) { openLinkedTask(); void openLinkedPlan(); } };
    window.addEventListener('hashchange', onHash);
    // The worker passes a tap on a notification to the open window.
    const onMessage = (e: MessageEvent) => {
      const m = e.data as { type?: unknown; url?: unknown } | null;
      if (m?.type === 'OPEN_URL') try { location.hash = new URL(String(m.url), location.href).hash; } catch { /* fine */ }
    };
    navigator.serviceWorker?.addEventListener('message', onMessage);
    return () => { window.removeEventListener('hashchange', onHash); navigator.serviceWorker?.removeEventListener('message', onMessage); };
  }, []);
  void lang.value;
  const V = SCREENS[view.value];
  const bare = BARE.includes(view.value);
  // The suit piles belong to Today alone; the other tabs use the whole width (no second column).
  const withSide = !bare && view.value === 'today', noSide = !bare && !withSide;
  // A new device starts here, with no tabs and no masthead, until the person finishes or skips.
  if (ready.value && onboarding.value === 'show') return (
    <>
      <div class="app bare onboard"><main><Onboarding /></main></div>
      <SheetHost />
      <OverlayHost />
      <PreviewHost />
      <Toast />
    </>
  );
  return (
    <>
      <div class={'app' + (bare ? ' bare' : '') + (noSide ? ' noside' : '') + (WIDE.includes(view.value) ? ' wide' : '')} data-view={view.value}>
        {withSide && <Side />}
        <Runbar />
        <main>
          {view.value === 'home' && <UpdateBanner />}
          {view.value !== 'home' && view.value !== 'notifications' && <><UpdateBanner /><PlaceBanner /><ReadOnlyBanner /><SyncStaleBanner /></>}
          {ready.value && onboarding.value !== 'pending' ? <V /> : <p class="hint" style="margin-top:var(--s5)">{t('loading')}</p>}
          {!bare && view.value !== 'calendar' && <Footer />}
        </main>
      </div>
      <Tabs />
      <AddCard />
      <SheetHost />
      <OverlayHost />
      <PreviewHost />
      <UpdateHost />
      <InboxHost />
      <DropHost />
      <Moment />
      <Toast />
    </>
  );
}
