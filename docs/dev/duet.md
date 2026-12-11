# Claude Duet and Réussite

Notes from reading about Anthropic's Claude Duet on 2026-12-11, and how it could work with Réussite. Nothing here is built or decided: it is background for a later choice, and `DECISIONS.md` and the owner's word win over it. What third-party pages say is marked as theirs; the rest is from Anthropic's own pages (listed at the end).

## What Duet is

- An app where Claude comes to the person first: "a new app where Claude works as a proactive agent". Out of research preview on 2026-12-10. On iPhone, Android, Mac and the web (claude.ai/duet). Opus 5.5 by default.
- A morning brief each day. Between tasks it checks the connected apps "every few hours"; no setting for the interval is documented. What it brings up is changed by telling it ("leave newsletters out"). One main thread, channels for topics that share one memory, and a Tasks tab.
- Routines, set in the chat ("Every Friday at 3 pm, …"). They "won't always ask first", but auto mode checks important actions, and it is designed to ask before paying even in a routine. All routines can be paused in Settings.
- Standing rules: tell it once what it may do without asking (Settings → Rules).
- It uses the memory, skills, plugins and connectors of the Claude account. Switching a connector off in Claude switches it off in Duet too. What it has read stays in its history and memory until they are deleted or reset.
- Claude Code: it can start a session (in the cloud) or message one already running on a computer through Remote Control. It asks before messaging a session unless always allowed; for a session on a computer it may first ask to limit the chat to trusted devices.
- Plans: Pro, Max, Ultra and Team (Enterprise on request). The same usage limits as Claude and Claude Code; the brief and the check-ins count toward the weekly limit, not the five-hour one. At the limit they pause. (Third-party, hands-on: one user used up a week's limit with hourly check-ins.)
- Not yet: phone calls or texts to other people; reaching Duet by email or messaging is being worked on.

## Two blockers, to check first

### Where the plan is billed

Duet is not available to plans billed in the EEA, the UK or Switzerland. Anthropic says those come next, with no date. A plan billed in France cannot use it yet, and everything below waits for that.

### Custom connectors

Réussite's connector is a custom remote MCP connector. Anthropic's page on custom connectors lists Claude, Cowork and Claude Desktop, not Duet, and no Duet page mentions them. Third-party: one hands-on report has a self-built connector used by Duet in a chat, and the author of a bridge connector says theirs works in Duet's chat but has not tested background checks. Nobody has reported whether routines or the background checks call a custom connector.

Réussite can answer that itself. Every call to `/mcp` writes the connector's `last_used` (`relay/src/connector/mcp.ts`), and Settings → How Réussite understands you shows it as the chat app last seen. Test in this order:

1. In Duet's chat: "What's in my hand today?" Does it call `today`?
2. A routine at a set time that reads today's hand and sends it. Afterwards, did last seen move to that time?
3. A day with no routine and no chat. If last seen moves, the background checks call the connector.

## How it would fit the method

### The morning

Duet's brief could be where the day is dealt. It reads `today`: the hand, fixed times, cards carried from yesterday, the Check rows for things waited for, passed appointments, slots to re-slot and decisions to check (`dayText` in `relay/src/connector/render.ts`). It proposes a hand with `day.update` and `plan`, and the person gives one yes on the diff, as the connector's instructions already say.

One voice per moment. A hand dealt through the connector does not stop Réussite's own morning push. The push is left out only when the day's `checkin` is set (`src/domain/agenda.ts`), the connector's writer does not set it, and the schedule is built on the device and sent again only when the app is opened. The relay cannot drop it either: by design it does not know which space a push device belongs to (`docs/dev/push.md`, "What the relay can see"). So if Duet deals the morning, the person turns Réussite's morning push off.

### Waiting-for cards (the best fit)

A waiting-for card is something outside the person's hands: "the CAF replies", "the agency calls back". Duet reads the mail and the calendar, so it can see the thing happen and propose `task.done` on the card with the day it happened, which frees the cards that wait for it. The tools already allow it: `query_tasks` with `waiting_for: true`, and the Check rows of `today`.

### Catching cards

A commitment seen in a mail or a meeting becomes a card. One added card is applied at once and comes back with an undo id; anything more comes back as a diff for a yes. A name goes through `read_memory` first.

### Clashes

Duet sees the calendar. A new meeting over a card's slot can be flagged, with re-slotting offered; a slot is never moved without the yes.

### Close of day and the weekly review

As routines: "every evening at 21:00, close the day", "Sunday at 18:00, the review". The same rule of the yes holds (see the risk below).

### What stays with Réussite

Pushes at an exact time, such as time to leave for a fixed time. The relay's cron runs every minute (`relay/src/tick.ts`); Duet checks every few hours.

## The risk: routines that do not ask

"Never change the deck without the person's yes" is kept by the AI, not by the relay. `apply_changes` returns a confirmation id to the AI, and the relay cannot tell whether the person said yes. A routine that "won't always ask first" could confirm on its own. Two guards, both for any AI app:

- In the chat app: a standing rule, "In Réussite, propose only; never confirm a change without me."
- In Réussite: a paragraph in the connector's instructions (`INSTRUCTIONS` in `relay/src/connector/tools.ts`) and in the today skill (`docs/ai/skills/today.md`, `docs/ai/skills/today/SKILL.md`), for an AI that runs on a schedule or in the background without the person: read and propose, keep the confirmation id until the person is in the chat, and not even the one low-risk change that applies at once. Not written yet.

Privacy: what Duet reads from the deck stays in its memory until reset, and its memory and Réussite's (`read_memory`) would hold the same people twice. Facts about people and places that matter for planning belong in Réussite's, through `memory.add` with a yes.

## What not to change

- No new tool. `today` already answers "what needs the person now" for an AI that checks every few hours (invariant 15).
- Nothing in the app that names Duet: no preferential treatment for one vendor (`DECISIONS.md`, 2026-11-02). Duet uses the connectors added in Claude, so the Connect screen's table in `docs/dev/connector.md` needs no new row.
- No link between push devices and spaces on the relay to cancel the morning push: it would undo the privacy that `docs/dev/push.md` describes.

## For developing Réussite

Duet can message a Claude Code session in this repo that was started with Remote Control. From the phone, the owner could send a request, read what came of it, and receive the phone checklist (invariants 10 and 11) and send the ticks back. Claude Code cannot wake Duet: Duet learns of an answer at its next check. The same country block applies.

## Sources (read 2026-12-11)

Anthropic:

- [Introducing Claude Duet](https://claude.com/blog/claude-duet) (2026-10-21, updated 2026-12-10)
- [Claude Duet: safety, privacy and security](https://claude.com/resources/articles/claude-duet-safety-privacy-and-security)
- [Work has a new rhythm with Claude Duet](https://claude.com/resources/articles/claude-duet-waitlist-lifted) (2026-12-10)
- [The product page](https://claude.com/product/claude-duet)
- [Get started with Claude Duet](https://support.claude.com/en/articles/17631495-get-started-with-claude-duet)
- [Install and use Claude Duet for Mac](https://support.claude.com/en/articles/18942477)
- [Get started with custom connectors using remote MCP](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- [Use Claude Duet](https://academy.claude.com/tutorials/use-claude-duet) (Academy)
- [Meet Claude Duet](https://claude.com/resources/webinars/meet-claude-duet), a webinar on 2026-12-17: a place to ask whether custom connectors work in routines

Third-party:

- [AI Maker: two users, hands-on](https://aimaker.substack.com/p/claude-duet-review-and-use-cases)
- [Tokenrip: connectors and memory, from the docs](https://tokenrip.com/blog/claude-duet)
- [Sentra: limits, from the docs](https://www.sentra.app/articles/claude-duet)
- [beeper-agent-bridge, issue 28: no way to wake Duet](https://github.com/yutakobayashidev/beeper-agent-bridge/issues/28)
- [vanja.io: Duet and Claude Code](https://vanja.io/claude-duet/)
- [claude-duet-bridge: a custom connector between Duet and Claude Code](https://github.com/calebgrimes/claude-duet-bridge)
