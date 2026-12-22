# First-run onboarding and the AI preferences

## When it shows

`src/app/onboarding.ts`, run once in `App` after `start()` and before the first screen. It shows for `new` and `resume`:

1. a record of having finished (`local` key `onboarding`, or its mirror `reussite.onboarded` in localStorage) → never;
2. else saved progress (`local` key `onboarding.at`) → **resume**, even with a sync key and documents (the connector screen makes both while set-up is going);
3. else a sync key, or any document in any collection → never (recorded as `existing`);
4. else **new**.

`local` is device-only: never synced, never in a backup. Playwright's `storageState` puts the mirror in every test; the set-up specs ask for none.

## The flow (22 Dec 2026)

A short native dialog introduces two setup cards. The first, **install**, registers the worker and uses the browser-specific prompt or illustrated instructions in `src/flows/install.tsx`. The second, **open your deck**, offers Get started (Home with local defaults) and I already use Réussite (`JoinPanel` → Home without writing defaults). An installed app skips the dialog and first card. Setup cards are UI only.

`src/flows/onboarding.tsx` still understands saved AI paths from older installs. New installs can connect in Settings or while dealing real cards in the quick deal. Maybe later dismisses the offer on the device. The same `ConnectFlow` serves both. `src/data/aiApps.ts` holds each app’s instructions.

Consent starts sync if needed, then activates the connector. Activation already issues a code. The guide requests a fresh one only at the pairing card, after the address. The final card copies a test question. The guide checks the relay every four seconds while visible and on return. A new call advances to the unsaved recovery key or ends the guide. `src/app/connectorGuide.ts` remembers the app, card and baseline timestamp locally, with a session flag to reopen interrupted sheets on reload. Finish later leaves the guide available in Settings and Next steps. A code never enters storage.

**Progress** (`Progress` in `app/onboarding.ts`): the step, the language, when set-up started (the simple start's `simpleSince`, so a card the chat app adds during set-up counts as this deck's), the app chosen, and whether set-up made the sync space. Going another way after a space was made deletes it (`deleteEverywhere`); if the relay can't be reached it stays.

**At the end** (`finish`): unless the device paired, the four suits (only if untouched), `NEW_USER_START`, `simpleSince`, the language and (with a key) the provider are saved; the **suits line** is set (`suitsLine` in `local`): an entry behind Home's bell naming the four suits, gone when dismissed or once Settings is opened. Home itself stays without buttons (DECISIONS.md 2026-11-11).

**My own key from Settings** (`openGuidedAi('key')`): the same key screen with a choice of OpenRouter or Anthropic, then the setup conversation (`src/flows/setupChat.tsx`) ending on the review screen.

Specs: `tests/e2e/onboarding.spec.ts` (the flow, each browser's install screen by user agent, layout at 320, 375, 390 and 430 px), `setuplayout.spec.ts` (scrolling and the top edge), `understand.spec.ts`; `src/domain/install.test.ts`. Real installs, real in-app browsers and the vendors' own screens can't be emulated.

### Phone checklist

- [ ] On an iPhone, follow the Share menu from Safari. Check the words and the icon against the phone, then open the installed app. The second card and its buttons should clear the status bar, even at the smallest text width.
- [ ] On Android, try a link from a message as well as Chrome. Check the native install prompt and reopen from the app icon.
- [ ] With a test deck and a supported account, open the connector settings, switch away, and return for the code. Check the question, confirmation and recovery key. Repeat after closing the app mid-setup.

### The setup change-set

`settings.update` (`src/ai/changeset.ts`, `docs/CHANGESET.md`): `pillars` (one to four `{name, short?}` in order, written onto the four piles in the app's language) and `preferences` (`detail`, `know`, `never`, rebuilt with `buildPreferences`). With `place.create` for the places, that is the whole set-up. `planChanges` reads the current pillars, language and preferences from `Snapshot.settings`; without it (the connector) the op comes to nothing, and the connector refuses it up front (`relay/src/connector/changes.ts`: the person's own settings are changed in the app). The Writer's `settings` writes through `saveSettings`. The review shows each pillar as before → after ("Pillar 1"), and the lines for an AI. A setup reply carries no step: anything but `settings.update` and `place.create` is dropped.

### The simple start (15 Nov)

A new install starts small and grows (`src/domain/start.ts`, pure, tested in `start.test.ts`; the app side is `src/app/simpleStart.ts`). **Who is new:** `finish` (never paired) writes `NEW_USER_START` (`tabs` all false, `placesTrips: false`, `addressesPeople: false`) and `simpleSince` (the ISO time of the write). `DEFAULT_SETTINGS` holds the opposite (`simpleSince: ''`, every tab, both switches on), so an install from before, which never stored these keys, a device that pairs (it writes no draft) and a backup or export from before all read *everything on*, with no write and no migration (settings are sparse and read through `withDefaults`, as with `NEW_USER_SUITS` and `desc`). `src/data/migrations/index.test.ts` proves it for a database of every earlier schema (1 to 6 through `runMigrations`, 1 to 9 through `migrateData`), and `tests/e2e/simplestart.spec.ts` for an empty install, a backup of schema 9 and of schema 4, and a v1 import.

**A deck from before:** `watchStart` (an effect started after `decideOnboarding`) gives a new install `EVERYTHING_ON` (and clears `simpleSince`) as soon as it holds a card or a project created before `simpleSince` (`fromBefore`): an older backup or export restored into it, or an existing deck joined by sync after set-up. A backup this install made itself keeps it new.

**Tabs:** Home and Today always; `tabShown` = the stored record or the deck has earned it (`tabEarned`: Calendar, a card or standing item with `at`; Projects, a project other than the Inbox or eight cards; the Matrix, twelve open cards or a day with `review`). `watchStart` records an earned tab in `settings.tabs` (synced, so it never goes away) and appends it to the device-local `tabNews` (`local`), which the bell lists as one line per tab (`TabNews` in `src/views/Notifications.tsx`; a line opens the tab, OK clears them). Settings → **Tabs** → Show every tab (only while one is missing) writes `ALL_TABS`, with no line. `shownTabs` reads `localStorage['reussite.tabs']` until the settings are loaded, so the bar does not flash five tabs. A hash opens any view, shown or not. While the Matrix has not arrived, Today shows the deck under today's hand (`DeckFold`, the Matrix's All cards list).

**Switches:** Places and trips (`placesTrips`, Settings → Method → More → Places) hides the place pill, the place menu and Home's Places, the card's place field, stays and Plan this trip; Addresses and people keeps its own switch (`addressesPeople`), which already hid the screens, the Takeout import and the offers. They are two because addresses work without places (`placeId: 'any'`) while a stay and Plan this trip need a place; Plan this trip also needs Addresses and people, as before. `featureOn`: on a new install, a place or a stay (an address or a person) that exists turns its switch on, and the Settings switch shows checked and greyed with the reason; on an install from before the switch alone decides, as it always did. Nothing is deleted; the parser and the connector accept what they did.

**The weekly review** waits on a new install until the deck is a week old (from `simpleSince`) and holds ten cards, or once a review has been done (`reviewWaits`): `reviewDue` (`src/app/ReviewBanner.tsx`, Today, the Matrix and the bell) and the review push (`agenda`) read it.

**The quick deal:** see `docs/dev/morning.md`.

### The Next steps card

`finishedOnboarding` records `{on: true, connector}` in `local` (`nextSteps`; device-only). An install from before has no record and never sees the card. `NextStepsCard` (`src/app/NextSteps.tsx`, on the bell's page) lists `nextSteps(facts)` (`src/domain/nextSteps.ts`, pure): the recovery key to save (instead of the offer of sync), sync, reminders, Addresses & people, and the connector (if that path was chosen and no app has called yet). The connector line resumes a saved guide directly. Other lines open their Settings section. A line goes when it is done. "Hide this" removes the card for good.

## AI preferences

The setting `aiPreferences` (text, synced). Its default is the template in `docs/ai/preferences.md`, built by `src/domain/preferences.ts` (`buildPreferences`; the setup conversation fills the level of detail and two free lines through `settings.update`, and Settings → How Réussite understands you → My own key → More edits the text). Empty sends nothing. It is in the stable part of every system prompt (`systemPrompt` in `src/ai/context.ts`, after the profile and before the language line, so the bytes are the same in every feature), Plan this trip's request included, and in the context pack (no screen opens it) as "How I want you to work with me". "Show me what's sent" shows it as part of the system text.
