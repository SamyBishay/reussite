# Split into cards (assisted parsing)

Free-form notes to proposed cards, for everyone, with no key. Home's local parser still reads what **Send** sends; this is a separate button for long or messy notes and dictation.

Files: `src/ai/capture.ts` (the prompt, `readCapture`, the shapes; shared), `relay/src/capture.ts` (`POST /v1/capture`), `askCapture` in `src/ai/ask.ts`, `captureHome` in `src/app/home.ts`, the button in `src/views/Home.tsx`, the switch in `src/app/UnderstandSettings.tsx`.

## The way of a note

1. The app sends `{text, day, now}` to the relay. The first time, "What will be sent" shows it. No deck, memory, settings or space id goes with it.
2. The relay checks the origin and the limits, builds the prompt itself and asks `@cf/google/gemma-4-26b-a4b-it` through the `AI` binding. A stalled, cut or unreadable answer is tried once more.
3. `readCapture` turns the model's flat reply into the app's shapes and checks it whole: one bad card refuses all of it, so nothing is half proposed. It can only make new cards. A day to do a card is `day` and goes in that day's hand; a day it must be finished by is `due`: the rule of Home's parser ([home.md](home.md)), since 25 December 2026.
4. The review opens, for one card too, with one line for each day's hand. The text stays in the box until the changes are applied.

The relay stores and logs none of the text. Cloudflare says that it keeps no inputs or outputs of Workers AI and trains nothing on them, but promises no region ([data usage](https://developers.cloudflare.com/workers-ai/platform/data-usage/)).

## Cost and limits

The free plan gives 10,000 neurons per UTC day, then answers with an error ([pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/), read 22 December 2026). On Workers Paid, more is billed: the relay's own stop at 9,000 is what holds the cost at nothing. A note of the benchmark takes about 7 neurons, so a day holds about 1,250. `capture_use` has the day's total:

`npx wrangler d1 execute prod-d1 --remote --command "SELECT day, n FROM capture_use WHERE key = 'all'"`

| Limit | Default | Variable |
| --- | --- | --- |
| Everyone, a day | 9,000 neurons | `CAPTURE_NEURONS_PER_DAY` |
| One address, a day | 60 requests | `CAPTURE_IP_PER_DAY` |
| One address, a minute | 10 requests | `RATE_CAPTURE_IP_PER_MIN` |
| One request | 4,000 characters, 80 cards | `src/ai/capture.ts` |

There are no accounts, so someone determined can use up a day's allowance. They cannot make a bill. An address is counted like everywhere else on the relay ([sync.md](sync.md#relay-endpoints), "How the limits count"): by a keyed hash that changes every day and is deleted when the day is over. A request over the limit writes nothing.

## Quality

`scripts/bench-capture.mjs` sends 52 invented notes in English and French, short, dictated and long, through the real route. On 25 December 2026: 52 answered, 47 of the 51 scored had every day, time and length right (43 of the 46 notes of 23 December, when it was 44), 1.3 s for the middle one and 36 s for the longest (18 cards, most likely tried twice: 12 s the run before). The prompt was written against 36 of these; the other notes were added after. It is a small set, not a measure of accuracy on real notes. Wrong: "by Tuesday" after a later date, a deadline copied to a neighbouring card, "pay the rent friday" taken for a deadline, and "finir le dossier lundi, à rendre jeudi" without its Monday.

What was tried, on the same notes:

- **Thinking on:** about 30 s a note, many over a minute, no better.
- **A JSON grammar** (`response_format`): it refuses `format` with `pattern`, and without it mangled deadlines (`dueAt: "20:26"` for a day in 2026).
- **The app's nested shapes in the prompt:** understood, but half the replies had the wrong form. A flat shape with an example fixed that.
- **No calendar in the prompt:** weekdays a week off.
- **"A day to do it goes in day", with no condition:** 35 of 46. A card with no day was given today, so it would have gone in today's hand. "If the notes give a day" put that right.

Run it again after any change to the prompt or the model: the tests have a stand-in for the model, so a worse prompt passes them all.

## An app from before

The app sends `?hands`. Without it the relay gives `day` as `due`, as it did until 25 December 2026, because an older app refuses a card with a field it does not know. The new app reads the old relay's answers too, so either can be deployed first; until the relay is, a plain day in Split into cards is still a deadline.

## Another provider

Only `relay/src/capture.ts` calls the model. If the free allowance is too small or the text must stay in Europe, the same prompt can go to OVHcloud or Scaleway (Mistral Small 3.2, €0.09 / €0.28 and €0.15 / €0.35 per million tokens in and out when compared on 22 December 2026), with a key as a relay secret. Never put a shared key in the app. The comparison is in this file's history (`b80c463`).
