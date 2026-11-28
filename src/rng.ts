/**
 * Seeded pseudo-random generator (mulberry32) with a visible state, so a game in progress can be
 * saved and resumed with exactly the same upcoming pieces.
 */
export class Rng {
  constructor(public state: number) {
    this.state = state >>> 0;
  }

  /** Number in [0, 1). */
  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  int(n: number): number {
    return Math.floor(this.next() * n);
  }

  shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i--) {
      const j = this.int(i + 1);
      [items[i], items[j]] = [items[j]!, items[i]!];
    }
    return items;
  }
}

export function randomSeed(): number {
  return (Math.random() * 4294967296) >>> 0;
}

/** Local date as YYYY-MM-DD: the day of the daily game. */
export function dayKey(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Seed of the daily game: the same for everyone on the same day (FNV-1a of the date). */
export function daySeed(day: string): number {
  let h = 0x811c9dc5;
  for (const ch of `incastro:${day}`) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
