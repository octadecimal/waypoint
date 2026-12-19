import { type Audience, maySee, type Section, type SectionContent, type SectionName, sectionSchema, type Stale } from "../../shared/sections.ts";

interface Held {
  section: Section;
  /** The data as text, to tell whether new data says anything else. */
  data: string;
  /** When the data was last known to be right. */
  confirmedAt: string;
}

/** The current state of the dashboard, as named sections. Only a change reaches the listeners. */
export class SectionStore {
  readonly #now: () => number;
  readonly #held = new Map<SectionName, Held>();
  /** The last revision of each name. It outlives the section, so that a revision is never used twice. */
  readonly #revisions = new Map<SectionName, number>();
  readonly #listeners = new Set<(section: Section) => void>();

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** Stores a section's newest data. It throws when the data breaks the contract, and the last good data stays. */
  set(content: SectionContent): void {
    const at = this.#time();
    const before = this.#held.get(content.name);
    const section = sectionSchema.parse({ ...content, revision: this.#nextRevision(content.name), changedAt: at, stale: null });
    const data = JSON.stringify(section.data);
    if (before?.data !== data) this.#publish({ section, data, confirmedAt: at });
    else if (before.section.stale !== null) this.#publish({ section: { ...section, changedAt: before.section.changedAt }, data, confirmedAt: at });
    else before.confirmedAt = at;
  }

  /** Keeps the last good data of a section that cannot be read now, and marks its age. */
  markStale(name: SectionName, reason: NonNullable<Stale>["reason"]): void {
    const held = this.#held.get(name);
    if (held === undefined || held.section.stale?.reason === reason) return;
    this.#publish({ ...held, section: { ...held.section, revision: this.#nextRevision(name), stale: { since: held.confirmedAt, reason } } });
  }

  /** Forgets a section. Nothing is sent: `overview` tells which projects are left. */
  remove(name: SectionName): void {
    this.#held.delete(name);
  }

  get(name: SectionName): Section | undefined {
    return this.#held.get(name)?.section;
  }

  /** Every section that a session of this kind may see. */
  list(audience: Audience): Section[] {
    return [...this.#held.values()].flatMap(({ section }) => maySee(audience, section.name) ? [section] : []);
  }

  subscribe(changed: (section: Section) => void): () => void {
    this.#listeners.add(changed);
    return () => { this.#listeners.delete(changed); };
  }

  #publish(held: Held): void {
    const { section } = held;
    this.#held.set(section.name, held);
    this.#revisions.set(section.name, section.revision);
    for (const changed of this.#listeners) changed(section);
  }

  #nextRevision(name: SectionName): number {
    return (this.#revisions.get(name) ?? 0) + 1;
  }

  #time(): string {
    return new Date(this.#now()).toISOString();
  }
}
