/**
 * A game of Incastro, without the DOM: the UI calls the actions and tick(ms) with the elapsed time,
 * so everything is deterministic and testable.
 */
import { Bag, type BagState } from "./bag";
import { COLS, Field, ROWS, wrapCol } from "./field";
import { PENTA_LEVEL, type Shape, STONE_KIND, shapeOf } from "./pieces";
import { Rng } from "./rng";

export interface Active {
  kind: number;
  rot: number;
  r: number;
  /** Always in [0, COLS). */
  c: number;
}

/**
 * "lampo": against the clock, every clear adds seconds, the speed grows with time.
 * "scavo": the field starts with rows of stone to clear, with as few pieces as possible.
 * "frana": like "scavo", with many more holes, a deep pile of stone that rises as it is cleared and
 * every few pieces on its own, the squares of every piece falling on their own like sand, and rows
 * cleared by a chain giving a piece back.
 * "sisma": like "frana", but pieces stay whole when they land; they all crumble when a row is
 * cleared and when the pile pushes (the field is shaken).
 */
export type Rules = "classic" | "lampo" | "scavo" | "frana" | "sisma";

/** The modes with the deep pile of stone below the field, the push and the chains giving pieces back. */
export const isPile = (rules: Rules): rules is "frana" | "sisma" => rules === "frana" || rules === "sisma";

/** Why a game ended: the field filled up, the clock ran out ("lampo"), the stone is gone ("scavo"). */
export type EndReason = "field" | "time" | "done";

export type GameEvent =
  /** seconds: added to the clock (only in "lampo", otherwise 0). */
  /** chain: rows completed by blocks falling after a clear ("scavo"), not by a piece. */
  | { type: "clear"; rows: number; name: string; points: number; seconds: number; chain: boolean }
  /** pentominoes: from this level the pentominoes come in (announced to the player). */
  | { type: "level"; level: number; pentominoes: boolean }
  /** "frana", "sisma": a row of stone came up on its own (the pile pushes; in "sisma" it shakes). */
  | { type: "push" }
  | { type: "over"; reason: EndReason };

/** Time on the ground before a piece locks, and how many moves can postpone it. */
export const LOCK_MS = 500;
export const MAX_LOCK_RESETS = 15;
/** Duration of the flash of the completed rows. */
export const CLEAR_MS = 220;
export const LINES_PER_LEVEL = 10;
export const PREVIEW = 2;

/** Points per number of rows cleared at once (times the level), and their names. */
const CLEAR_POINTS = [0, 100, 300, 500, 800, 1200];
const CLEAR_NAMES = ["", "Riga", "Doppia", "Tripla", "Quaterna", "Cinquina"];

/** "lampo": starting clock, first level (speed), one level more every LAMPO_STEP_MS. */
export const LAMPO_START_MS = 90_000;
export const LAMPO_LEVEL = 4;
export const LAMPO_STEP_MS = 30_000;
/** Seconds added per number of rows cleared at once. */
export const LAMPO_BONUS_S = [0, 2, 5, 9, 14, 20];

/** "scavo": rows of stone per difficulty (easy, medium, hard). */
export const SCAVO_DEPTHS = [4, 7, 10] as const;

/** "frana", "sisma": rows of stone in all per difficulty, how many are on the field at once, holes per row. */
export const FRANA_DEPTHS = [20, 30, 40] as const;
export const FRANA_VISIBLE = 8;
export const FRANA_HOLES_MIN = 3;
export const FRANA_HOLES_MAX = 5;
/** "frana", "sisma": every how many pieces a row of stone comes up on its own, per difficulty. */
export const FRANA_PUSH = [10, 8, 6] as const;

/** "frana": the pieces between two pushes at a depth. */
export function franaPushEvery(depth: number): number {
  return FRANA_PUSH[(FRANA_DEPTHS as readonly number[]).indexOf(depth)] ?? FRANA_PUSH[0];
}

/** Tests for a rotation: same place, then sideways, then one row up. */
const KICKS: readonly (readonly [number, number])[] = [
  [0, 0],
  [0, 1],
  [0, -1],
  [0, 2],
  [0, -2],
  [-1, 0],
  [-1, 1],
  [-1, -1],
];

/** Milliseconds per row at a given level (without soft drop). */
export function fallInterval(level: number): number {
  return Math.max(60, Math.round(800 * 0.85 ** (level - 1)));
}

export interface SavedGame {
  v: 1;
  uid: number[];
  kind: number[];
  active: Active | null;
  bag: BagState;
  score: number;
  lines: number;
  nextUid: number;
  spawnCol: number;
  clearing: number[] | null;
  over: boolean;
  /** Only in "lampo" and "scavo" games (absent in the classic ones, also in older saves). */
  rules?: "lampo" | "scavo" | "frana" | "sisma";
  timeMs?: number;
  elapsedMs?: number;
  depth?: number;
  pieces?: number;
  /** "frana", "sisma": the rows of stone still below the field, as lists of hole columns, next first. */
  reserve?: number[][];
  /** "frana", "sisma": pieces left before the next push, rows cleared by chains (absent in older saves). */
  pushIn?: number;
  chainRows?: number;
}

export class Game {
  readonly field = new Field(COLS, ROWS);
  active: Active | null = null;
  score = 0;
  lines = 0;
  over = false;
  /** Rows that are flashing before disappearing (gameplay waits). */
  clearing: number[] | null = null;
  readonly events: GameEvent[] = [];
  readonly rules: Rules;
  /** "lampo": time left on the clock and time played. */
  timeMs = LAMPO_START_MS;
  elapsedMs = 0;
  /** "scavo": rows of stone at the start, pieces locked so far. */
  depth = 0;
  pieces = 0;
  /** "frana", "sisma": rows of stone still to come up from below (hole columns of each). */
  reserve: number[][] = [];
  /** "frana", "sisma": pieces left before a row of stone comes up on its own. */
  pushIn = 0;
  /** "frana", "sisma": rows cleared by chains, each one gives a piece back. */
  chainRows = 0;

  private bag: Bag;
  private nextUid = 1;
  /** New pieces appear above the column where the last one was: the view doesn't jump. */
  private spawnCol = Math.floor(COLS / 2);
  private fallMs = 0;
  private lockMs = 0;
  private lockResets = 0;
  private lowestR = 0;
  private clearMs = 0;
  private soft = false;

  constructor(seed: number, start = true, rules: Rules = "classic", depth: number = SCAVO_DEPTHS[0]) {
    this.rules = rules;
    this.bag = new Bag(seed);
    if (rules === "scavo" && start) {
      this.depth = depth;
      this.dig(new Rng((seed ^ 0x9e3779b9) >>> 0));
    }
    if (isPile(rules) && start) {
      this.depth = depth;
      const rng = new Rng((seed ^ 0x85ebca6b) >>> 0);
      this.reserve = Array.from({ length: depth }, () => {
        const count = FRANA_HOLES_MIN + rng.int(FRANA_HOLES_MAX - FRANA_HOLES_MIN + 1);
        return rng.shuffle([...Array(COLS).keys()]).slice(0, count);
      });
      for (let i = 0; i < Math.min(FRANA_VISIBLE, depth); i++) this.raise();
      this.pushIn = franaPushEvery(depth);
    }
    if (start) this.spawn();
  }

  static restore(data: SavedGame): Game {
    const game = new Game(0, false, data.rules ?? "classic");
    game.field.uid.set(data.uid);
    game.field.kind.set(data.kind);
    game.active = data.active ? { ...data.active } : null;
    game.bag = Bag.restore(data.bag);
    game.score = data.score;
    game.lines = data.lines;
    game.nextUid = data.nextUid;
    game.spawnCol = data.spawnCol;
    game.over = data.over;
    if (data.rules === "lampo") {
      game.timeMs = data.timeMs ?? LAMPO_START_MS;
      game.elapsedMs = data.elapsedMs ?? 0;
    }
    if (data.rules === "scavo" || isPile(game.rules)) {
      game.depth = data.depth ?? 0;
      game.pieces = data.pieces ?? 0;
      game.reserve = (data.reserve ?? []).map((holes) => [...holes]);
    }
    if (isPile(game.rules)) {
      game.pushIn = data.pushIn ?? franaPushEvery(game.depth);
      game.chainRows = data.chainRows ?? 0;
    }
    if (data.clearing) {
      game.clearing = [...data.clearing];
      game.clearMs = CLEAR_MS;
    }
    if (game.active) game.lowestR = game.active.r;
    else if (!game.clearing && !game.over) game.next();
    return game;
  }

  save(): SavedGame {
    const data: SavedGame = {
      v: 1,
      uid: [...this.field.uid],
      kind: [...this.field.kind],
      active: this.active ? { ...this.active } : null,
      bag: this.bag.save(),
      score: this.score,
      lines: this.lines,
      nextUid: this.nextUid,
      spawnCol: this.spawnCol,
      clearing: this.clearing ? [...this.clearing] : null,
      over: this.over,
    };
    if (this.rules === "lampo") Object.assign(data, { rules: "lampo", timeMs: this.timeMs, elapsedMs: this.elapsedMs });
    if (this.rules === "scavo") Object.assign(data, { rules: "scavo", depth: this.depth, pieces: this.pieces });
    if (isPile(this.rules)) {
      const reserve = this.reserve.map((holes) => [...holes]);
      const { depth, pieces, pushIn, chainRows } = this;
      Object.assign(data, { rules: this.rules, depth, pieces, reserve, pushIn, chainRows });
    }
    return data;
  }

  get level(): number {
    if (this.rules === "lampo") return LAMPO_LEVEL + Math.floor(this.elapsedMs / LAMPO_STEP_MS);
    return 1 + Math.floor(this.lines / LINES_PER_LEVEL);
  }

  /** The upcoming pieces (kinds). */
  get preview(): number[] {
    return this.bag.peek(PREVIEW, this.level);
  }

  shape(a: Active | null = this.active): Shape | null {
    return a ? shapeOf(a.kind, a.rot) : null;
  }

  /** Row where the active piece would land (for the drop shadow). */
  ghostRow(): number | null {
    const a = this.active;
    const shape = this.shape();
    if (!a || !shape) return null;
    let r = a.r;
    while (this.field.fits(shape, r + 1, a.c)) r++;
    return r;
  }

  /** The pieces that count for the record: in "frana" and "sisma" the rows of the chains give pieces back. */
  get usedPieces(): number {
    return Math.max(0, this.pieces - this.chainRows);
  }

  /** "frana", "sisma": the pieces between two pushes. */
  get pushEvery(): number {
    return franaPushEvery(this.depth);
  }

  private get playing(): boolean {
    return !this.over && !this.clearing && this.active !== null;
  }

  /**
   * Between two pieces. "frana", "sisma": when the count of pieces is over, a row of stone comes up
   * on its own (if the pile below has any left); if that pushes something out at the top, the game is
   * lost. "sisma": the push shakes the field, every piece crumbles, and the rows completed this way
   * clear as a chain (the new piece comes after it).
   */
  private next(): void {
    if (isPile(this.rules) && this.pushIn <= 0) {
      this.pushIn = this.pushEvery;
      if (this.reserve.length) {
        if (!this.raise()) {
          this.endGame();
          return;
        }
        this.events.push({ type: "push" });
        if (this.rules === "sisma") {
          this.field.settleCells();
          const full = this.field.fullRows();
          if (full.length) {
            this.clearRows(full, true);
            return;
          }
        }
      }
    }
    this.spawn();
  }

  private spawn(): void {
    const kind = this.bag.next(this.level);
    const shape = shapeOf(kind, 0);
    const piece: Active = { kind, rot: 0, r: 0, c: wrapCol(this.spawnCol - Math.floor((shape.w - 1) / 2)) };
    this.fallMs = 0;
    this.lockMs = 0;
    this.lockResets = 0;
    this.lowestR = 0;
    if (!this.field.fits(shape, piece.r, piece.c)) {
      this.active = null;
      this.endGame();
      return;
    }
    this.active = piece;
  }

  /**
   * The rows of stone at the bottom: one or two holes each, never under a hole of the row above (no
   * shaft for a single stick), and every stretch of stone resting on the row below (gravity would
   * otherwise drop it at the first clear). Each stretch between holes is one block, also across the
   * seam, drawn joined.
   */
  private dig(rng: Rng): void {
    let above: number[] = [];
    for (let r = ROWS - this.depth; r < ROWS; r++) {
      const free = [...Array(COLS).keys()].filter((c) => !above.includes(c));
      let holes: number[] = [];
      for (let attempt = 0; attempt < 50; attempt++) {
        holes = rng.shuffle([...free]).slice(0, rng.next() < 0.4 ? 2 : 1);
        if (r === ROWS - this.depth || this.stretches(above).every((s) => s.some((c) => !holes.includes(c)))) break;
      }
      for (const stretch of this.stretches(holes)) {
        const uid = this.nextUid++;
        for (const c of stretch) {
          this.field.uid[r * COLS + c] = uid;
          this.field.kind[r * COLS + c] = STONE_KIND;
        }
      }
      above = holes;
    }
  }

  /** Rows of stone left, on the field and below it ("scavo", "frana", "sisma"). */
  get stoneLeft(): number {
    return this.field.stoneRows() + this.reserve.length;
  }

  /**
   * "frana", "sisma": the next row of stone comes up from below, pushing everything up one row. False if
   * that pushes something out at the top (the game is lost).
   */
  private raise(): boolean {
    const holes = this.reserve.shift();
    if (!holes) return true;
    const lost = this.field.shiftUp();
    for (const stretch of this.stretches(holes)) {
      const uid = this.nextUid++;
      for (const c of stretch) {
        this.field.uid[(ROWS - 1) * COLS + c] = uid;
        this.field.kind[(ROWS - 1) * COLS + c] = STONE_KIND;
      }
    }
    return !lost;
  }

  /** The stretches of a row between the given holes (columns, also across the seam). */
  private stretches(holes: readonly number[]): number[][] {
    const out: number[][] = [];
    let current: number[] = [];
    const start = holes[0] ?? 0;
    for (let k = 1; k <= COLS; k++) {
      const c = wrapCol(start + k);
      if (holes.includes(c)) {
        if (current.length) out.push(current);
        current = [];
      } else current.push(c);
    }
    if (current.length) out.push(current);
    return out;
  }

  private endGame(reason: EndReason = "field"): void {
    this.over = true;
    this.events.push({ type: "over", reason });
  }

  private grounded(): boolean {
    const a = this.active!;
    return !this.field.fits(this.shape()!, a.r + 1, a.c);
  }

  /** A successful move or rotation on the ground postpones the lock, a limited number of times. */
  private moved(): void {
    if (this.lockResets < MAX_LOCK_RESETS && this.grounded()) {
      this.lockMs = 0;
      this.lockResets++;
    }
  }

  move(dx: number): boolean {
    if (!this.playing) return false;
    const a = this.active!;
    if (!this.field.fits(this.shape()!, a.r, a.c + dx)) return false;
    a.c = wrapCol(a.c + dx);
    this.moved();
    return true;
  }

  /** dir 1 = clockwise, -1 = counterclockwise. */
  rotate(dir: 1 | -1): boolean {
    if (!this.playing) return false;
    const a = this.active!;
    const from = this.shape()!;
    const rot = (a.rot + dir + 4) % 4;
    const to = shapeOf(a.kind, rot);
    // Keep the piece's center where it was.
    const r = a.r + Math.floor(from.h / 2) - Math.floor(to.h / 2);
    const c = a.c + Math.floor(from.w / 2) - Math.floor(to.w / 2);
    for (const [dr, dc] of KICKS) {
      if (this.field.fits(to, r + dr, c + dc)) {
        a.rot = rot;
        a.r = r + dr;
        a.c = wrapCol(c + dc);
        this.moved();
        return true;
      }
    }
    return false;
  }

  softDrop(on: boolean): void {
    this.soft = on;
  }

  hardDrop(): void {
    if (!this.playing) return;
    const a = this.active!;
    const target = this.ghostRow()!;
    this.score += 2 * (target - a.r);
    a.r = target;
    this.lock();
  }

  private lock(): void {
    const a = this.active!;
    const shape = this.shape()!;
    const inside = this.field.place(shape, a.r, a.c, a.kind, this.nextUid++);
    this.pieces++;
    if (isPile(this.rules)) this.pushIn--;
    this.spawnCol = wrapCol(a.c + Math.floor((shape.w - 1) / 2));
    this.active = null;
    if (!inside) {
      this.endGame();
      return;
    }
    // "frana": the piece crumbles, its squares fall into the holes below ("sisma": it stays whole).
    if (this.rules === "frana") this.field.settleCells();
    const full = this.field.fullRows();
    if (full.length === 0) {
      this.next();
      return;
    }
    this.clearRows(full, false);
  }

  /** Starts the flash of the full rows, with score, clock bonus and level. */
  private clearRows(full: number[], chain: boolean): void {
    const before = this.level;
    const points = (CLEAR_POINTS[full.length] ?? CLEAR_POINTS.at(-1)!) * before;
    this.score += points;
    this.lines += full.length;
    if (chain && isPile(this.rules)) this.chainRows += full.length;
    const seconds = this.rules === "lampo" ? (LAMPO_BONUS_S[full.length] ?? LAMPO_BONUS_S.at(-1)!) : 0;
    this.timeMs += seconds * 1000;
    this.events.push({ type: "clear", rows: full.length, name: CLEAR_NAMES[full.length] ?? "", points, seconds, chain });
    this.levelUp(before);
    this.clearing = full;
    this.clearMs = CLEAR_MS;
  }

  private levelUp(before: number): void {
    if (this.level > before)
      this.events.push({ type: "level", level: this.level, pentominoes: before < PENTA_LEVEL && this.level >= PENTA_LEVEL });
  }

  /** Advances the game by ms milliseconds. */
  tick(ms: number): void {
    if (this.over) return;
    if (this.rules === "lampo") {
      const before = this.level;
      this.elapsedMs += ms;
      this.timeMs -= ms;
      this.levelUp(before);
      if (this.timeMs <= 0) {
        this.timeMs = 0;
        this.endGame("time");
        return;
      }
    }
    if (this.clearing) {
      this.clearMs -= ms;
      if (this.clearMs > 0) return;
      this.field.removeRows(this.clearing);
      this.clearing = null;
      if (this.rules === "scavo" || isPile(this.rules)) {
        // The blocks (squares in "frana" and "sisma") left fall; if they complete rows, these go too (a chain),
        // without a new piece.
        if (this.rules === "scavo") this.field.settle();
        else this.field.settleCells();
        const full = this.field.fullRows();
        if (full.length) {
          this.clearRows(full, true);
          return;
        }
        // "frana", "sisma": new stone comes up from below, to keep the field as deep as before.
        while (isPile(this.rules) && this.reserve.length && this.field.stoneRows() < FRANA_VISIBLE) {
          if (!this.raise()) {
            this.endGame();
            return;
          }
        }
        if (this.stoneLeft === 0) {
          this.endGame("done");
          return;
        }
      }
      this.next();
      return;
    }
    if (!this.active) return;
    const a = this.active;
    if (this.grounded()) {
      this.fallMs = 0;
      this.lockMs += ms;
      if (this.lockMs >= LOCK_MS) this.lock();
      return;
    }
    this.lockMs = 0;
    const interval = this.soft ? Math.min(40, fallInterval(this.level)) : fallInterval(this.level);
    this.fallMs += ms;
    while (this.fallMs >= interval) {
      this.fallMs -= interval;
      if (this.grounded()) {
        this.fallMs = 0;
        break;
      }
      a.r++;
      if (this.soft) this.score++;
      if (a.r > this.lowestR) {
        this.lowestR = a.r;
        this.lockResets = 0;
      }
    }
  }

  /** Takes the events produced since the last call. */
  drain(): GameEvent[] {
    return this.events.splice(0);
  }
}
