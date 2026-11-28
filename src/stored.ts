/**
 * Checks on what is read back from localStorage: it may be corrupted or written by another page of
 * the same origin (with file:// that is every local file). Anything wrong is discarded.
 */
import { COLS, ROWS } from "./field";
import { type Active, FRANA_DEPTHS, FRANA_PUSH, type SavedGame, SCAVO_DEPTHS } from "./game";
import { STONE_KIND } from "./pieces";

export type Theme = "auto" | "light" | "dark";
export type Mode = "free" | "daily" | "lampo" | "scavo" | "frana" | "sisma";

export interface Settings {
  theme: Theme;
}

export interface SavedState {
  mode: Mode;
  /** Day of the daily game (YYYY-MM-DD), only with mode "daily". */
  day?: string;
  game: SavedGame;
}

export interface RecordEntry {
  score: number;
  lines: number;
  /** Day the game ended (YYYY-MM-DD). */
  day: string;
}

export interface ScavoEntry {
  pieces: number;
  day: string;
}

export interface Records {
  /**
   * 2: the "frana" records follow the rules of version 0.3.0 (the pile pushes, chains give pieces
   * back). Records without it are older: their "frana" entries are dropped, as decided with the user.
   */
  v: 2;
  /** Best free games, highest first. */
  best: RecordEntry[];
  /** Best "lampo" games, highest first. */
  lampo: RecordEntry[];
  /** "scavo": fewest pieces that cleared the stone, by difficulty (rows of stone). */
  scavo: Record<string, ScavoEntry>;
  /** "frana": the same (pieces less the rows of the chains), by difficulty. */
  frana: Record<string, ScavoEntry>;
  /** "sisma": the same, by difficulty. */
  sisma: Record<string, ScavoEntry>;
  /** Best score of each daily game, by day. */
  daily: Record<string, number>;
}

export const MAX_BEST = 5;
export const MAX_DAYS = 60;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const BIG = 2 ** 31 - 1;

export function parseSettings(raw: unknown): Settings {
  const theme = isObject(raw) ? raw.theme : undefined;
  return { theme: theme === "light" || theme === "dark" ? theme : "auto" };
}

function parseActive(raw: unknown): Active | null | undefined {
  if (raw === null) return null;
  if (!isObject(raw)) return undefined;
  const { kind, rot, r, c } = raw;
  if (!isInt(kind, 0, STONE_KIND - 1) || !isInt(rot, 0, 3) || !isInt(r, -5, ROWS) || !isInt(c, 0, COLS - 1)) return undefined;
  return { kind, rot, r, c };
}

function parseGame(raw: unknown): SavedGame | undefined {
  if (!isObject(raw) || raw.v !== 1) return undefined;
  const { uid, kind, bag, score, lines, nextUid, spawnCol, clearing, over } = raw;
  const n = COLS * ROWS;
  if (!Array.isArray(uid) || uid.length !== n || !uid.every((v) => isInt(v, 0, BIG))) return undefined;
  if (!Array.isArray(kind) || kind.length !== n || !kind.every((v) => isInt(v, 0, STONE_KIND))) return undefined;
  const active = parseActive(raw.active);
  if (active === undefined) return undefined;
  if (!isObject(bag) || !isInt(bag.state, 0, 2 ** 32 - 1)) return undefined;
  const queue = bag.queue;
  if (!Array.isArray(queue) || queue.length > 64 || !queue.every((v) => isInt(v, 0, STONE_KIND - 1))) return undefined;
  if (!isInt(score, 0, BIG) || !isInt(lines, 0, BIG) || !isInt(nextUid, 1, BIG) || !isInt(spawnCol, 0, COLS - 1))
    return undefined;
  if (clearing !== null && (!Array.isArray(clearing) || clearing.length > ROWS || !clearing.every((v) => isInt(v, 0, ROWS - 1))))
    return undefined;
  if (typeof over !== "boolean") return undefined;
  const { rules } = raw;
  if (rules !== undefined && rules !== "lampo" && rules !== "scavo" && rules !== "frana" && rules !== "sisma") return undefined;
  if (rules === "lampo" && (!isInt(raw.timeMs, 0, BIG) || !isInt(raw.elapsedMs, 0, BIG))) return undefined;
  const pile = rules === "frana" || rules === "sisma";
  const depths: readonly unknown[] = pile ? FRANA_DEPTHS : SCAVO_DEPTHS;
  if ((rules === "scavo" || pile) && (!depths.includes(raw.depth) || !isInt(raw.pieces, 0, BIG))) return undefined;
  const reserve = raw.reserve;
  const holesOk = (v: unknown) => Array.isArray(v) && v.length >= 1 && v.length < COLS && v.every((c) => isInt(c, 0, COLS - 1));
  if (pile && (!Array.isArray(reserve) || reserve.length > (raw.depth as number) || !reserve.every(holesOk))) return undefined;
  // Absent in the "frana" games saved before 0.3.0.
  const { pushIn, chainRows } = raw;
  if (pile && pushIn !== undefined && !isInt(pushIn, 0, Math.max(...FRANA_PUSH))) return undefined;
  if (pile && chainRows !== undefined && !isInt(chainRows, 0, BIG)) return undefined;
  const game: SavedGame = {
    v: 1,
    uid: uid as number[],
    kind: kind as number[],
    active,
    bag: { state: bag.state, queue: queue as number[] },
    score,
    lines,
    nextUid,
    spawnCol,
    clearing: clearing as number[] | null,
    over,
  };
  if (rules === "lampo") Object.assign(game, { rules, timeMs: raw.timeMs, elapsedMs: raw.elapsedMs });
  if (rules === "scavo") Object.assign(game, { rules, depth: raw.depth, pieces: raw.pieces });
  if (pile) {
    Object.assign(game, { rules, depth: raw.depth, pieces: raw.pieces, reserve });
    if (pushIn !== undefined) game.pushIn = pushIn as number;
    if (chainRows !== undefined) game.chainRows = chainRows as number;
  }
  return game;
}

export function parseSavedState(raw: unknown): SavedState | undefined {
  if (!isObject(raw)) return undefined;
  const game = parseGame(raw.game);
  if (!game) return undefined;
  // The mode and the rules of the game must agree.
  const special =
    raw.mode === "lampo" || raw.mode === "scavo" || raw.mode === "frana" || raw.mode === "sisma" ? raw.mode : undefined;
  if (special !== game.rules) return undefined;
  if (raw.mode === "daily") return isDay(raw.day) ? { mode: "daily", day: raw.day, game } : undefined;
  if (special) return { mode: special, game };
  return raw.mode === "free" ? { mode: "free", game } : undefined;
}

export function parseRecords(raw: unknown): Records {
  const records: Records = { v: 2, best: [], lampo: [], scavo: {}, frana: {}, sisma: {}, daily: {} };
  if (!isObject(raw)) return records;
  for (const key of ["best", "lampo"] as const) {
    const list = raw[key];
    if (!Array.isArray(list)) continue;
    for (const e of list.slice(0, MAX_BEST)) {
      if (isObject(e) && isInt(e.score, 0, BIG) && isInt(e.lines, 0, BIG) && isDay(e.day))
        records[key].push({ score: e.score, lines: e.lines, day: e.day });
    }
    records[key].sort((a, b) => b.score - a.score);
  }
  for (const [key, depths] of [
    ["scavo", SCAVO_DEPTHS],
    ["frana", FRANA_DEPTHS],
    ["sisma", FRANA_DEPTHS],
  ] as const) {
    const saved = raw[key];
    if (!isObject(saved) || (key === "frana" && raw.v !== 2)) continue;
    for (const depth of depths) {
      const e = saved[depth];
      if (isObject(e) && isInt(e.pieces, 1, BIG) && isDay(e.day)) records[key][depth] = { pieces: e.pieces, day: e.day };
    }
  }
  if (isObject(raw.daily)) {
    for (const [day, score] of Object.entries(raw.daily).slice(-MAX_DAYS)) {
      if (isDay(day) && isInt(score, 0, BIG)) records.daily[day] = score;
    }
  }
  return records;
}
