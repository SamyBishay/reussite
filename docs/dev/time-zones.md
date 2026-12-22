# Time zones

A card's times (`at`, `dueAt` and the `due` they fall on) are stored on the card's **own clock** and read on the **person's**. `src/domain/cardZone.ts` is the one place that converts; the zone maths under it is `src/domain/zone.ts`, and `cardZone.test.ts` checks both against `temporal-polyfill`.

| | Whose zone |
| --- | --- |
| The card | `timeZone` (schema 12), else its place's (`whereOf`: its own `where`, else its project's; an area has its place's), else none: it follows the person |
| The person, on a day | the stay covering it, else `settings.here`, else the device (`zonesFor`) |

- **Reading.** `tasks` in `src/app/store.ts` (and `View.tasks` in the relay) is already on the person's clock, so every screen, the agenda, the reminders and the feed read plain `due`/`at`. `ownOf(card)` gives the stored times and zone when they differ; it hangs on a symbol, so it is never written or synced. `storedTasks` / `stored(id)` / `View.stored` are the raw cards.
- **Writing.** What a person types in the sheet, and a change-set, are on the card's own clock. What they pick on their own day (a drag, a day chip) goes through `patchHere` in `actions.ts`, which converts back. Never copy a time from `tasks` into a write: read `stored(id)`.
- **A new time is given a zone** (`withZone`, in `createTask`, `patchTask` and the relay's writer): a one-off with no place keeps the zone of the day it is for. A series, its copies and cards from before schema 12 are not stamped: they follow the person. `timeZone: null` in a patch is an answer and is kept.
- **Series** keep their own `at`, since the difference between two zones changes over the year. `agenda` and `calViewEvents` convert each occurrence. A copy's id and `due` are the **series' own day** (`AgendaEvent.source`), which can be the day before or after the person's.
- **Slots** are the person's own time and are never converted.
- An appointment and a timed deadline on one card share one `due`: if they fall on two days for the person, the deadline is shown at the edge of the appointment's day.
- The relay imports this code: redeploy it with the app. A device still on schema 11 is read-only until it reloads.
