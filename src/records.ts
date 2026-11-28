/** Records: the best free, "lampo", "scavo", "frana" and "sisma" games and the best score of each daily game. DOM-free. */
import { MAX_BEST, MAX_DAYS, type RecordEntry, type Records } from "./stored";

/** Adds a finished free or "lampo" game to its ranking; returns its position if it entered it. */
export function addRanked(records: Records, list: "best" | "lampo", entry: RecordEntry): number | undefined {
  if (entry.score <= 0) return undefined;
  const best = [...records[list], entry].sort((a, b) => b.score - a.score).slice(0, MAX_BEST);
  records[list] = best;
  const rank = best.indexOf(entry);
  return rank >= 0 ? rank : undefined;
}

/** Adds a "scavo", "frana" or "sisma" game that cleared the stone; true if it used fewer pieces than the record. */
export function addScavo(
  records: Records,
  depth: number,
  pieces: number,
  day: string,
  list: "scavo" | "frana" | "sisma" = "scavo",
): boolean {
  const previous = records[list][depth];
  if (previous && previous.pieces <= pieces) return false;
  records[list][depth] = { pieces, day };
  return true;
}

/** Adds a finished daily game; true if it beat the best of that day. */
export function addDaily(records: Records, day: string, score: number): boolean {
  const previous = records.daily[day];
  if (previous !== undefined && previous >= score) return false;
  records.daily[day] = score;
  const days = Object.keys(records.daily).sort();
  for (const old of days.slice(0, Math.max(0, days.length - MAX_DAYS))) delete records.daily[old];
  return true;
}
