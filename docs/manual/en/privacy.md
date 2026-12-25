# Privacy

Your data stays on your devices. This page says what leaves them, when you choose to let it.

![The privacy note in Settings → About](shot:privacy)

## By default: nothing leaves

With no sync, no AI and no connector, and as long as you do not tap **Split into cards**, everything stays on your device. There are no accounts, no tracking, and no third-party requests when the app runs.

## With sync

Your deck is scrambled on your device first. **What the relay can see:**

- your deck as scrambled blobs, their sizes and when they arrive;
- the IP address of each request. To hold its limits, the relay counts by a scrambled mark of it, another one every day, and deletes the mark when the day is over. Cloudflare, which runs the relay, also logs each request for up to 7 days: when it came, the address it asked for (your calendar's too, if you use one) and possibly the IP address, never what was sent;
- the push address of each device, and the times its notifications are due (their text is scrambled, so the relay can't read it);
- the calendar feed, only if you switch it on. At **Times only** it says only "Fixed time" and "Planned card". At **Short names** (the default), and at **Short names, places and notes**, what it says (short names, and then places, notes and links) is stored in plain text, and whoever runs the relay can read it;
- your whole deck, **while the connector is on**.

It never sees what is inside a scrambled blob.

## With an AI

**What an AI provider sees:** exactly what each request sends. You can read it first with "Show me what's sent". Memory notes that match your request go with it, unless you marked them Private. People you saved are included only if you tick them.

Your API key stays on this device. It is never synced and never in a backup.

## With Split into cards

When you tap **Split into cards** on Home, the text you typed, the date and the time go to the relay, which passes them to an AI model run by Cloudflare. They can be read on the way. Neither the relay nor Cloudflare keeps the text or trains a model on it. It may be handled outside Europe. The daily limit is counted by the same scrambled mark of your IP address as above. Nothing is sent before you tap, and the first time you see exactly what goes. Avoid it for anything you would not want to leave your device.

## Things that are never sent

- **Private notes** in Memory: never sent to an AI, not even through the connector.
- **How to reach a person:** never in a trip pack.
- **Diagnostics:** never include your cards, notes, names, places or keys.

## Forget and delete

- **Forget** a memory note, and the words are gone from this device and from History at once, and from your other devices when they sync. On the relay, the scrambled record of past changes still holds them for about a week, and what the connector keeps to undo its own changes for up to 30 days.
- **Delete everywhere** removes all of it from the relay at once: your synced copy, that record, and what the connector kept. If the calendar's address can't be deleted at that moment, Réussite says so and tries again the next time you open it.
- Whatever the connector or an AI has already read can't be un-read.

## If you lose everything

If you lose every device and the recovery key, the deck is gone for good. See [Sync and recovering a lost device](sync-and-recovery.md).
