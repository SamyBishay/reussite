// A loaded space seen through the app's own read rules (src/domain/lists.ts): live documents
// (no tombstones) as Maps, today and the current place, settings with their defaults. Built lazily,
// so a tool that only needs tasks never touches sessions.
import type { Address, Day, Decision, Exchange, MemoryNote, Place, Project, Session, Stay, Task } from '../../../src/data/schema';
import { fieldsOf } from '../../../src/data/doc';
import { normDay, normDecision, normExchange, normNote } from '../../../src/data/normalize';
import { withDefaults, type Settings } from '../../../src/data/settings';
import { whereNow, zoneOfPlace } from '../../../src/domain/places';
import { wallOf } from '../../../src/domain/zone';
import { localCard, localCards, zonesFor, type Zones } from '../../../src/domain/cardZone';
import { addDays } from '../../../src/domain/dates';
import type { Clock } from '../../../src/domain/slots';
import type { Data } from '../../../src/domain/lists';
import type { Snapshot } from '../../../src/ai/apply';
import type { Collection } from '../../../src/data/schema';
import type { ColdDigest } from '../../../src/sync/protocol';
import type { Maps } from './space';

type W<T> = T & { id: string };

export class View {
  private cache = new Map<string, Map<string, unknown>>();
  /**
   * `cold` is set while only the hot part of the snapshot is loaded: what the cold documents add to
   * answers about the hot ones (estimate points, steps done per project), and the first day held in full.
   */
  constructor(readonly maps: Maps, readonly at: Date = new Date(), readonly cold: { x: ColdDigest; from: string } | null = null) {}

  private live<T>(c: Collection, map?: (d: Record<string, unknown>) => T): Map<string, W<T>> {
    let m = this.cache.get(c) as Map<string, W<T>> | undefined;
    if (!m) {
      m = new Map();
      for (const d of this.maps[c].values()) {
        if (d._del) continue;
        // The stored document itself serves as the typed one: the extra bookkeeping keys are harmless to the rules.
        m.set(d.id, map ? { ...map(fieldsOf(d) as Record<string, unknown>), id: d.id } as W<T> : (d as unknown as W<T>));
      }
      this.cache.set(c, m);
    }
    return m;
  }

  /** The cards as they are stored, each on its own clock: what a change-set reads and writes. */
  get stored() { return this.live<Task>('tasks'); }
  /**
   * The cards on the person's day and clock, as every screen of the app reads them (src/domain/cardZone.ts). Cards closed long ago keep
   * their own: nothing reads their hour, and each conversion costs CPU the free plan counts.
   */
  get tasks(): Map<string, W<Task>> {
    return this.once('local', () => {
      const since = addDays(this.today, -30), recent = new Map<string, W<Task>>();
      for (const [id, t] of this.stored) if ((t.at || t.dueAt) && (t.status === 'open' || (t.due ?? '') >= since)) recent.set(id, t);
      const local = localCards(recent, this.places, this.projects, this.zones);
      if (local === recent) return this.stored;
      const out = new Map(this.stored);
      for (const [id, t] of local) out.set(id, t);
      return out;
    });
  }
  get zones(): Zones { return this.once('zones', () => zonesFor(this.places, this.stays.values(), this.settings.here, this.settings.dayStart)); }
  /** One card, stored or about to be, on the person's clock. */
  localize<T extends Task>(t: T): T { return localCard(t, this.places, this.projects, this.zones); }
  get sessions() { return this.live<Session>('sessions'); }
  get projects() { return this.live<Project>('projects'); }
  get days() { return this.live<Day>('days', normDay); }
  get places() { return this.live<Place>('places'); }
  get stays() { return this.live<Stay>('stays'); }
  get decisions() { return this.live<Decision>('decisions', normDecision); }
  get memory() { return this.live<MemoryNote>('memory', normNote); }
  get exchanges() { return this.live<Exchange>('exchanges', normExchange); }
  /** Read only to write the calendar feed (an event's place); no tool shows addresses. */
  get addresses() { return this.live<Address>('addresses'); }

  // Each of these is asked for again and again (a step line asks for `data`, which asks for today,
  // which builds an Intl formatter), so they are worked out once per View.
  private memo = new Map<string, unknown>();
  private once<T>(key: string, make: () => T): T {
    if (!this.memo.has(key)) this.memo.set(key, make());
    return this.memo.get(key) as T;
  }

  get settings(): Settings {
    return this.once('settings', () => {
      const d = this.maps.meta.get('settings');
      return withDefaults(d && !d._del ? (fieldsOf(d) as Partial<Settings>) : undefined);
    });
  }

  /** Today (day-start rule, in the current place's time zone) and the place the person is in. */
  get where() {
    return this.once('where', () => {
      const s = this.settings;
      return whereNow(this.at, { here: s.here, dayStart: s.dayStart }, id => zoneOfPlace(this.places, id), this.stays.values());
    });
  }
  get today() { return this.where.today; }
  get zone(): string { return zoneOfPlace(this.places, this.where.here) ?? 'UTC'; }
  /** The clock the three rules read (src/domain/slots.ts): today, the reading where the person is, the day-start rule. */
  get clock(): Clock { return { today: this.today, now: wallOf(this.at.getTime(), this.zone), dayStart: this.settings.dayStart }; }

  get data(): Data {
    const v = this;
    // `memory` is read only by a change that names a note: building the notes costs nothing for the calls that don't.
    return this.once('data', () => ({ today: this.today, tasks: this.tasks, sessions: this.sessions, projects: this.projects, days: this.days, decisions: this.decisions, places: this.places, stays: this.stays, get memory() { return v.memory; } }));
  }

  /** What the change-set planner checks a change-set against. */
  snapshot(): Snapshot {
    const v = this;
    return { today: this.today, tasks: this.stored, zones: this.zones, projects: this.projects, days: this.days, decisions: this.decisions, places: this.places, stays: this.stays, get memory() { return v.memory; } };
  }
}
