import { describe, expect, it } from "vitest";
import { Bag } from "../src/bag";
import { COLS, Field, ROWS, wrapCol } from "../src/field";
import {
  CLEAR_MS,
  FRANA_DEPTHS,
  FRANA_HOLES_MAX,
  FRANA_HOLES_MIN,
  FRANA_PUSH,
  FRANA_VISIBLE,
  fallInterval,
  Game,
  LAMPO_LEVEL,
  LAMPO_START_MS,
  LAMPO_STEP_MS,
  LOCK_MS,
  MAX_LOCK_RESETS,
  SCAVO_DEPTHS,
} from "../src/game";
import { BASE_KINDS, KIND_IDS, PENTA_KINDS, ROTATIONS, STONE_KIND, shapeOf } from "../src/pieces";
import { daySeed } from "../src/rng";

const kind = (id: string) => KIND_IDS.indexOf(id);

/** Fills a row except the given columns. */
function fillRow(field: Field, r: number, holes: number[] = []): void {
  for (let c = 0; c < field.cols; c++) {
    if (holes.includes(c)) continue;
    field.uid[r * field.cols + c] = 999;
  }
}

describe("pieces", () => {
  it("every rotation keeps the number of cells and four turns go back to the start", () => {
    ROTATIONS.forEach((rots) => {
      const n = rots[0]!.cells.length;
      for (const s of rots) expect(s.cells.length).toBe(n);
      expect(shapeOf(KIND_IDS.indexOf(KIND_IDS[ROTATIONS.indexOf(rots)]!), 4)).toEqual(rots[0]);
    });
  });

  it("the I4 lying down turns into a vertical stick", () => {
    expect(shapeOf(kind("I4"), 0)).toMatchObject({ w: 4, h: 1 });
    expect(shapeOf(kind("I4"), 1)).toMatchObject({ w: 1, h: 4 });
  });
});

/** Puts a block of the given id on the cells [r, c]. */
function put(field: Field, uid: number, cells: [number, number][], k = 0): void {
  for (const [r, c] of cells) {
    field.uid[r * field.cols + wrapCol(c)] = uid;
    field.kind[r * field.cols + wrapCol(c)] = k;
  }
}

describe("field", () => {
  it("wraps columns", () => {
    expect(wrapCol(-1)).toBe(COLS - 1);
    expect(wrapCol(COLS)).toBe(0);
    expect(wrapCol(-COLS - 2)).toBe(COLS - 2);
  });

  it("a piece across the seam fits and is placed on both sides", () => {
    const field = new Field();
    const i4 = shapeOf(kind("I4"), 0);
    expect(field.fits(i4, ROWS - 1, COLS - 2)).toBe(true);
    field.place(i4, ROWS - 1, COLS - 2, kind("I4"), 1);
    expect([COLS - 2, COLS - 1, 0, 1].map((c) => field.at(ROWS - 1, c))).toEqual([1, 1, 1, 1]);
    expect(field.at(ROWS - 1, 2)).toBe(0);
    // A block at column 0 blocks a piece coming from the far right.
    expect(field.fits(i4, ROWS - 1, COLS - 3)).toBe(false);
  });

  it("gravity: a hanging block falls until it rests on something", () => {
    const field = new Field();
    put(field, 5, [
      [10, 3],
      [10, 4],
    ]);
    put(field, 6, [[ROWS - 1, 4]]);
    expect(field.settle()).toBe(true);
    expect(field.at(ROWS - 2, 3)).toBe(5);
    expect(field.at(ROWS - 2, 4)).toBe(5);
    expect(field.at(10, 3)).toBe(0);
    expect(field.settle()).toBe(false);
  });

  it("gravity: a wide block stays on a single support; parts of a piece no longer touching fall apart", () => {
    const field = new Field();
    put(field, 6, [[ROWS - 1, 4]]);
    put(field, 5, [
      [ROWS - 2, 3],
      [ROWS - 2, 4],
      [ROWS - 2, 5],
    ]);
    // Two cells of the same piece, not touching any more: one rests on the block, the other falls.
    put(field, 7, [
      [ROWS - 3, 4],
      [ROWS - 6, 8],
    ]);
    expect(field.settle()).toBe(true);
    expect(field.at(ROWS - 2, 3)).toBe(5);
    expect(field.at(ROWS - 3, 4)).toBe(7);
    expect(field.at(ROWS - 1, 8)).toBe(7);
  });

  it("gravity: a block across the seam falls as one", () => {
    const field = new Field();
    put(field, 8, [
      [5, COLS - 1],
      [5, 0],
    ]);
    put(field, 9, [[ROWS - 1, 0]]);
    field.settle();
    expect(field.at(ROWS - 2, COLS - 1)).toBe(8);
    expect(field.at(ROWS - 2, 0)).toBe(8);
    expect(field.at(ROWS - 1, COLS - 1)).toBe(0);
  });

  it("removes full rows and drops the ones above", () => {
    const field = new Field();
    fillRow(field, ROWS - 1);
    fillRow(field, ROWS - 2, [3]);
    fillRow(field, ROWS - 3);
    expect(field.fullRows()).toEqual([ROWS - 3, ROWS - 1]);
    field.removeRows(field.fullRows());
    expect(field.at(ROWS - 1, 3)).toBe(0);
    expect(field.at(ROWS - 1, 4)).toBe(999);
    expect(field.at(ROWS - 2, 4)).toBe(0);
  });
});

describe("bag", () => {
  it("each bag contains every tromino and tetromino once", () => {
    const bag = new Bag(42);
    const first = Array.from({ length: BASE_KINDS.length }, () => bag.next(1));
    expect([...first].sort((a, b) => a - b)).toEqual([...BASE_KINDS]);
  });

  it("no pentominoes before level 5, in any bag", () => {
    for (let seed = 0; seed < 50; seed++) {
      const bag = new Bag(seed);
      for (let level = 1; level <= 4; level++) {
        for (let i = 0; i < 30; i++) expect(PENTA_KINDS).not.toContain(bag.next(level));
      }
    }
  });

  /** Average pentominoes per bag at a level, over many bags. */
  function averagePenta(level: number): number {
    const bag = new Bag(123);
    let penta = 0;
    let base = 0;
    while (base < BASE_KINDS.length * 400) {
      if (PENTA_KINDS.includes(bag.next(level))) penta++;
      else base++;
    }
    return penta / 400;
  }

  it("pentominoes come in gradually from level 5", () => {
    expect(averagePenta(5)).toBeCloseTo(0.5, 1);
    expect(averagePenta(6)).toBeCloseTo(1, 1);
    expect(averagePenta(8)).toBe(2);
    expect(averagePenta(10)).toBe(3);
    expect(averagePenta(15)).toBe(3);
  });

  it("same seed, same sequence; save and restore continue identically", () => {
    const a = new Bag(daySeed("2026-11-21"));
    const b = new Bag(daySeed("2026-11-21"));
    for (let i = 0; i < 5; i++) expect(a.next(1)).toBe(b.next(1));
    const c = Bag.restore(a.save());
    for (let i = 0; i < 30; i++) expect(c.next(3)).toBe(a.next(3));
  });
});

/** A game with a chosen piece in play. */
function gameWith(id: string, c: number, rot = 0): Game {
  const game = new Game(1);
  game.active = { kind: kind(id), rot, r: 0, c };
  return game;
}

describe("game", () => {
  it("moving left from column 0 goes to the last column", () => {
    const game = gameWith("O4", 0);
    expect(game.move(-1)).toBe(true);
    expect(game.active!.c).toBe(COLS - 1);
    expect(game.move(1)).toBe(true);
    expect(game.active!.c).toBe(0);
  });

  it("rotates across the seam", () => {
    const game = gameWith("I4", COLS - 2);
    game.active!.r = 5;
    expect(game.rotate(1)).toBe(true);
    expect(game.rotate(1)).toBe(true);
    const shape = game.shape()!;
    const cols = shape.cells.map(([, dc]) => wrapCol(game.active!.c + dc));
    expect(cols).toHaveLength(4);
  });

  it("rotation tries to the side when blocked", () => {
    const game = gameWith("I4", 4, 1); // vertical stick in column 4
    game.active!.r = ROWS - 4;
    // Wall on the left: the horizontal stick moves two columns right.
    for (let r = ROWS - 4; r < ROWS; r++) game.field.uid[r * COLS + 3] = 999;
    expect(game.rotate(1)).toBe(true);
    const cols = game.shape()!.cells.map(([, dc]) => wrapCol(game.active!.c + dc));
    expect(cols).toEqual([4, 5, 6, 7]);
  });

  it("falls with time and locks after the delay on the ground", () => {
    const game = gameWith("O4", 3);
    game.hardDrop();
    expect(game.field.at(ROWS - 1, 3)).not.toBe(0);
    expect(game.active).not.toBeNull();
    const before = game.active!.r;
    game.tick(800);
    expect(game.active!.r).toBe(before + 1);
  });

  it("moves on the ground postpone the lock only a limited number of times", () => {
    const game = gameWith("O4", 3);
    game.active!.r = ROWS - 2;
    for (let i = 0; i < MAX_LOCK_RESETS; i++) {
      game.tick(LOCK_MS - 10);
      game.move(i % 2 ? 1 : -1);
    }
    const uid = game.active;
    game.tick(LOCK_MS - 10);
    game.move(1);
    game.tick(20);
    expect(game.active).not.toBe(uid);
  });

  it("clears a full row (also with a piece across the seam) and scores", () => {
    const game = gameWith("I4", COLS - 2);
    fillRow(game.field, ROWS - 1, [COLS - 2, COLS - 1, 0, 1]);
    game.hardDrop();
    expect(game.clearing).toEqual([ROWS - 1]);
    expect(game.lines).toBe(1);
    expect(game.drain()).toContainEqual({ type: "clear", rows: 1, name: "Riga", points: 100, seconds: 0, chain: false });
    game.tick(CLEAR_MS);
    expect(game.clearing).toBeNull();
    expect(game.field.fullRows()).toEqual([]);
    expect(game.field.at(ROWS - 1, 5)).toBe(0);
    expect(game.active).not.toBeNull();
  });

  it("announces the pentominoes when reaching level 5, only then", () => {
    const game = gameWith("I4", COLS - 2);
    game.lines = 39; // level 5 starts at 40 rows
    fillRow(game.field, ROWS - 1, [COLS - 2, COLS - 1, 0, 1]);
    game.hardDrop();
    expect(game.drain()).toContainEqual({ type: "level", level: 5, pentominoes: true });
    game.tick(CLEAR_MS);
    game.lines = 49;
    game.active = { kind: kind("I4"), rot: 0, r: 0, c: COLS - 2 };
    fillRow(game.field, ROWS - 1, [COLS - 2, COLS - 1, 0, 1]);
    game.hardDrop();
    expect(game.drain()).toContainEqual({ type: "level", level: 6, pentominoes: false });
  });

  it("ends when a new piece no longer fits", () => {
    const game = new Game(3);
    for (let r = 0; r < ROWS; r++) fillRow(game.field, r, [r % COLS]);
    game.active = null;
    game.hardDrop(); // nothing in play: ignored
    const fresh = Game.restore({ ...game.save(), active: null });
    expect(fresh.over).toBe(true);
    expect(fresh.drain()).toContainEqual({ type: "over", reason: "field" });
  });

  it("save and restore give the same game", () => {
    const game = new Game(99);
    game.move(-2);
    game.hardDrop();
    game.tick(1000);
    const copy = Game.restore(JSON.parse(JSON.stringify(game.save())));
    expect(copy.save()).toEqual(game.save());
    copy.hardDrop();
    game.hardDrop();
    expect(copy.save()).toEqual(game.save());
  });
});

describe("lampo", () => {
  /** A "lampo" game with a chosen piece in play. */
  function lampoWith(id: string, c: number): Game {
    const game = new Game(1, true, "lampo");
    game.active = { kind: kind(id), rot: 0, r: 0, c };
    return game;
  }

  it("starts fast with the clock full; the clock stops only with the game", () => {
    const game = new Game(1, true, "lampo");
    expect(game.level).toBe(LAMPO_LEVEL);
    expect(game.timeMs).toBe(LAMPO_START_MS);
    game.tick(1000);
    expect(game.timeMs).toBe(LAMPO_START_MS - 1000);
    expect(new Game(1).timeMs).toBe(LAMPO_START_MS); // classic: the clock never moves
    const classic = new Game(1);
    classic.tick(1000);
    expect(classic.timeMs).toBe(LAMPO_START_MS);
  });

  it("speeds up with time, and announces the pentominoes when reaching level 5", () => {
    const game = lampoWith("I4", 0);
    game.active!.r = ROWS - 1; // on the ground: no row gets cleared meanwhile
    game.drain();
    game.elapsedMs = LAMPO_STEP_MS - 10;
    game.tick(20);
    expect(game.level).toBe(LAMPO_LEVEL + 1);
    expect(game.drain()).toContainEqual({ type: "level", level: 5, pentominoes: true });
    expect(fallInterval(game.level)).toBeLessThan(fallInterval(LAMPO_LEVEL));
  });

  it("every clear adds seconds, more for more rows at once", () => {
    const game = lampoWith("I4", COLS - 2);
    fillRow(game.field, ROWS - 1, [COLS - 2, COLS - 1, 0, 1]);
    game.hardDrop();
    expect(game.drain()).toContainEqual({ type: "clear", rows: 1, name: "Riga", points: 400, seconds: 2, chain: false });
    expect(game.timeMs).toBe(LAMPO_START_MS + 2000);
    game.tick(CLEAR_MS);
    // Four rows at once with a vertical stick.
    game.active = { kind: kind("I4"), rot: 1, r: 0, c: 5 };
    for (let r = ROWS - 4; r < ROWS; r++) fillRow(game.field, r, [5]);
    const before = game.timeMs;
    game.hardDrop();
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 4, seconds: 14 }));
    expect(game.timeMs).toBe(before + 14_000);
  });

  it("ends when the clock runs out", () => {
    const game = new Game(1, true, "lampo");
    game.timeMs = 500;
    game.tick(400);
    expect(game.over).toBe(false);
    game.tick(200);
    expect(game.over).toBe(true);
    expect(game.timeMs).toBe(0);
    expect(game.drain()).toContainEqual({ type: "over", reason: "time" });
    game.tick(1000); // nothing more happens
    expect(game.timeMs).toBe(0);
  });

  it("save and restore keep the rules and the clock", () => {
    const game = new Game(7, true, "lampo");
    game.tick(12_345);
    const copy = Game.restore(JSON.parse(JSON.stringify(game.save())));
    expect(copy.rules).toBe("lampo");
    expect(copy.timeMs).toBe(game.timeMs);
    expect(copy.elapsedMs).toBe(12_345);
    expect(copy.save()).toEqual(game.save());
    expect(new Game(7).save()).not.toHaveProperty("rules");
  });
});

describe("scavo", () => {
  /** Columns of the holes in a row. */
  const holes = (game: Game, r: number) => [...Array(COLS).keys()].filter((c) => game.field.at(r, c) === 0);

  it("starts with rows of stone at the bottom, one or two holes each, never under another hole", () => {
    for (const depth of SCAVO_DEPTHS) {
      for (let seed = 0; seed < 30; seed++) {
        const game = new Game(seed, true, "scavo", depth);
        expect(game.field.stoneRows()).toBe(depth);
        for (let r = 0; r < ROWS - depth; r++) expect(holes(game, r)).toHaveLength(COLS);
        for (let r = ROWS - depth; r < ROWS; r++) {
          const here = holes(game, r);
          expect(here.length).toBeGreaterThanOrEqual(1);
          expect(here.length).toBeLessThanOrEqual(2);
          for (let c = 0; c < COLS; c++) if (game.field.at(r, c)) expect(game.field.kindAt(r, c)).toBe(STONE_KIND);
          if (r > ROWS - depth) for (const c of here) expect(holes(game, r - 1)).not.toContain(c);
        }
      }
    }
  });

  it("every stretch of stone rests on the row below: nothing falls before the first clear", () => {
    for (const depth of SCAVO_DEPTHS) {
      for (let seed = 0; seed < 100; seed++) expect(new Game(seed, true, "scavo", depth).field.settle()).toBe(false);
    }
  });

  it("after a clear the blocks fall, and the rows they complete go too (chain)", () => {
    const game = new Game(1, true, "scavo", 4);
    const f = game.field;
    f.uid.fill(0);
    const stone = (uid: number, r: number, cols: number[]) =>
      put(
        f,
        uid,
        cols.map((c) => [r, c] as [number, number]),
        STONE_KIND,
      );
    stone(100, ROWS - 1, [0, 1, 2, 3, 4]); // bottom row, hole in column 5
    stone(101, ROWS - 1, [6, 7, 8, 9, 10, 11]);
    stone(102, ROWS - 2, [0, 1, 2, 3, 4, 5, 6, 7]); // hole in 8..11
    put(f, 103, [[ROWS - 3, 5]], kind("T4")); // a leftover cell above the hole
    game.active = { kind: kind("I4"), rot: 0, r: 0, c: 8 };
    game.hardDrop();
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 1, chain: false }));
    game.tick(CLEAR_MS);
    // The leftover cell fell into the hole and completed the bottom row.
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 1, chain: true }));
    expect(game.active).toBeNull();
    game.tick(CLEAR_MS);
    expect(game.over).toBe(true);
    expect(game.drain()).toContainEqual({ type: "over", reason: "done" });
    expect(game.pieces).toBe(1);
  });

  it("same seed, same field", () => {
    expect(new Game(9, true, "scavo", 7).save()).toEqual(new Game(9, true, "scavo", 7).save());
  });

  it("counts the pieces and ends, won, when the last stone is gone", () => {
    const game = new Game(1, true, "scavo", 4);
    game.field.uid.fill(0);
    // A single row of stone left, with a hole across the seam.
    for (let c = 2; c < COLS - 2; c++) {
      game.field.uid[(ROWS - 1) * COLS + c] = 999;
      game.field.kind[(ROWS - 1) * COLS + c] = STONE_KIND;
    }
    game.active = { kind: kind("O4"), rot: 0, r: 0, c: 4 };
    game.hardDrop(); // on the stone, nothing cleared
    expect(game.pieces).toBe(1);
    game.active = { kind: kind("I4"), rot: 0, r: 0, c: COLS - 2 };
    game.hardDrop();
    expect(game.pieces).toBe(2);
    game.tick(CLEAR_MS);
    expect(game.field.stoneRows()).toBe(0);
    expect(game.over).toBe(true);
    expect(game.drain()).toContainEqual({ type: "over", reason: "done" });
  });

  it("save and restore keep difficulty, pieces and stone", () => {
    const game = new Game(4, true, "scavo", 10);
    game.hardDrop();
    const copy = Game.restore(JSON.parse(JSON.stringify(game.save())));
    expect(copy.rules).toBe("scavo");
    expect(copy.depth).toBe(10);
    expect(copy.pieces).toBe(1);
    expect(copy.save()).toEqual(game.save());
  });
});

describe("frana", () => {
  const stone = (f: Field, uid: number, r: number, cols: number[]) =>
    put(
      f,
      uid,
      cols.map((c) => [r, c] as [number, number]),
      STONE_KIND,
    );
  const holesOf = (f: Field, r: number) => [...Array(COLS).keys()].filter((c) => f.at(r, c) === 0);

  it("sand gravity: the squares of a piece fall on their own, the stone never moves", () => {
    const field = new Field();
    stone(field, 1, 10, [3]); // stone hanging in the air stays there
    put(field, 2, [
      [ROWS - 3, 4],
      [ROWS - 3, 5],
      [ROWS - 3, 6],
    ]);
    put(field, 3, [[ROWS - 1, 5]]);
    expect(field.settleCells()).toBe(true);
    expect(field.at(10, 3)).toBe(1);
    expect([field.at(ROWS - 1, 4), field.at(ROWS - 2, 5), field.at(ROWS - 1, 6)]).toEqual([2, 2, 2]);
    expect(field.settleCells()).toBe(false);
  });

  it("starts with part of the deep pile on the field, many holes per row, the rest below", () => {
    for (const depth of FRANA_DEPTHS) {
      for (let seed = 0; seed < 20; seed++) {
        const game = new Game(seed, true, "frana", depth);
        expect(game.field.stoneRows()).toBe(FRANA_VISIBLE);
        expect(game.reserve).toHaveLength(depth - FRANA_VISIBLE);
        expect(game.stoneLeft).toBe(depth);
        for (let r = ROWS - FRANA_VISIBLE; r < ROWS; r++) {
          const n = holesOf(game.field, r).length;
          expect(n).toBeGreaterThanOrEqual(FRANA_HOLES_MIN);
          expect(n).toBeLessThanOrEqual(FRANA_HOLES_MAX);
        }
      }
    }
  });

  it("a piece crumbles into the holes as soon as it lands", () => {
    const game = new Game(1, true, "frana", 20);
    const f = game.field;
    f.uid.fill(0);
    game.reserve = [];
    stone(f, 100, ROWS - 1, [0, 1, 2, 3, 5, 7, 8, 9, 10, 11]); // holes in 4 and 6
    game.active = { kind: kind("T4"), rot: 0, r: 0, c: 4 }; // ### over .#.: lands on the stone
    game.hardDrop();
    // The arms of the piece fell into the two holes: the row is complete.
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 1, chain: false }));
  });

  it("after a clear a new row of stone comes up from below", () => {
    const game = new Game(1, true, "frana", 20);
    const f = game.field;
    f.uid.fill(0);
    game.reserve = [[0, 1, 2]];
    stone(f, 100, ROWS - 1, [2, 3, 4, 5, 6, 7, 8, 9]);
    game.active = { kind: kind("I4"), rot: 0, r: 0, c: COLS - 2 };
    game.hardDrop();
    game.tick(CLEAR_MS);
    expect(game.reserve).toEqual([]);
    expect(holesOf(f, ROWS - 1)).toEqual([0, 1, 2]);
    expect(game.stoneLeft).toBe(1);
    expect(game.over).toBe(false);
    expect(game.active).not.toBeNull();
  });

  it("the stone that comes up never pushes anything out: at most one row per row cleared", () => {
    const game = new Game(1, true, "frana", 20);
    const f = game.field;
    f.uid.fill(0);
    game.reserve = [[0], [0]];
    // The field holds FRANA_VISIBLE rows of stone, as in a real game.
    for (let r = ROWS - FRANA_VISIBLE; r < ROWS - 1; r++) stone(f, 200 + r, r, [5]);
    stone(f, 100, ROWS - 1, [2, 3, 4, 5, 6, 7, 8, 9]);
    game.active = { kind: kind("I4"), rot: 0, r: 0, c: COLS - 2 };
    game.hardDrop();
    game.tick(CLEAR_MS);
    expect(game.over).toBe(false);
    expect(game.reserve).toHaveLength(1);
    expect(f.at(ROWS - FRANA_VISIBLE, 5)).not.toBe(0); // the stone went down one row and came back up one
    expect(f.at(0, 5)).toBe(0);
  });

  /** Locks the active piece where it is: a vertical stick dropped in column c, on an empty field. */
  const dropStick = (game: Game, c: number) => {
    game.active = { kind: kind("I4"), rot: 1, r: 0, c };
    game.hardDrop();
  };

  it("the pile pushes on its own every few pieces, by difficulty, between two pieces", () => {
    FRANA_DEPTHS.forEach((depth, i) => {
      const game = new Game(2, true, "frana", depth);
      const every = FRANA_PUSH[i]!;
      expect(game.pushIn).toBe(every);
      const f = game.field;
      f.uid.fill(0);
      f.kind.fill(0);
      const next = game.reserve[0]!;
      for (let k = 1; k < every; k++) {
        dropStick(game, 0);
        f.uid.fill(0); // keeps the field empty, only the count matters
        expect(game.pushIn).toBe(every - k);
      }
      expect(game.drain().some((e) => e.type === "push")).toBe(false);
      const before = game.reserve.length;
      dropStick(game, 0);
      expect(game.drain()).toContainEqual({ type: "push" });
      expect(game.reserve).toHaveLength(before - 1);
      expect(holesOf(f, ROWS - 1)).toEqual([...next].sort((a, b) => a - b));
      expect(game.pushIn).toBe(every);
      // The new piece came after the push, so it does not overlap anything.
      expect(game.active).not.toBeNull();
      expect(game.field.fits(game.shape()!, game.active!.r, game.active!.c)).toBe(true);
    });
  });

  it("a push waits for the end of a clear and its chains", () => {
    const game = new Game(1, true, "frana", 20);
    const f = game.field;
    f.uid.fill(0);
    game.reserve = [[0, 1, 2], [5]];
    game.pushIn = 1;
    // FRANA_VISIBLE rows of stone, as in a real game: the clear brings up only one from the pile.
    for (let r = ROWS - FRANA_VISIBLE; r < ROWS - 1; r++) stone(f, 200 + r, r, [5]);
    stone(f, 100, ROWS - 1, [2, 3, 4, 5, 6, 7, 8, 9]);
    game.active = { kind: kind("I4"), rot: 0, r: 0, c: COLS - 2 };
    game.hardDrop();
    expect(game.clearing).not.toBeNull();
    expect(game.drain().some((e) => e.type === "push")).toBe(false);
    game.tick(CLEAR_MS);
    // The cleared row is replaced from the pile, then the push brings up one more.
    expect(game.drain()).toContainEqual({ type: "push" });
    expect(game.reserve).toEqual([]);
    expect(holesOf(f, ROWS - 1)).toEqual([5]);
    expect(holesOf(f, ROWS - 2)).toEqual([0, 1, 2]);
  });

  it("a push that sends something out at the top loses the game", () => {
    const game = new Game(1, true, "frana", 20);
    const f = game.field;
    f.uid.fill(0);
    game.reserve = [[0]];
    game.pushIn = 1;
    stone(f, 300, 0, [6]); // stone on the top row (it never falls)
    dropStick(game, 0);
    expect(game.over).toBe(true);
    expect(game.drain()).toContainEqual({ type: "over", reason: "field" });
  });

  it("with the pile below empty nothing comes up, the count starts again", () => {
    const game = new Game(1, true, "frana", 20);
    game.field.uid.fill(0);
    game.reserve = [];
    game.pushIn = 1;
    dropStick(game, 0);
    expect(game.drain().some((e) => e.type === "push")).toBe(false);
    expect(game.pushIn).toBe(FRANA_PUSH[0]);
  });

  it("the rows cleared by a chain give pieces back", () => {
    const game = new Game(1, true, "frana", 20);
    const f = game.field;
    f.uid.fill(0);
    game.reserve = [];
    const all = [...Array(COLS).keys()];
    stone(
      f,
      100,
      ROWS - 1,
      all.filter((c) => c !== 6),
    ); // a hole in 6, still empty
    stone(
      f,
      101,
      ROWS - 2,
      all.filter((c) => c > 2),
    ); // holes in 0, 1, 2
    put(f, 102, [[ROWS - 3, 6]]); // a square resting on the stone above the hole in 6
    // A three-long piece fills the holes of row ROWS - 2: one row by the piece.
    game.active = { kind: kind("I3"), rot: 0, r: 0, c: 0 };
    game.hardDrop();
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 1, chain: false }));
    game.tick(CLEAR_MS);
    // Row ROWS - 2 is gone, the square came down and fell into the hole in 6: a row by the chain.
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 1, chain: true }));
    expect(game.chainRows).toBe(1);
    expect(game.pieces).toBe(1);
    expect(game.usedPieces).toBe(0);
  });

  it("save and restore keep the pile below", () => {
    const game = new Game(3, true, "frana", 30);
    game.hardDrop();
    const copy = Game.restore(JSON.parse(JSON.stringify(game.save())));
    expect(copy.rules).toBe("frana");
    expect(copy.reserve).toEqual(game.reserve);
    expect(copy.pushIn).toBe(game.pushIn);
    expect(copy.chainRows).toBe(game.chainRows);
    expect(copy.stoneLeft).toBe(game.stoneLeft);
    expect(copy.save()).toEqual(game.save());
  });
});

describe("sisma", () => {
  const stone = (f: Field, uid: number, r: number, cols: number[]) =>
    put(
      f,
      uid,
      cols.map((c) => [r, c] as [number, number]),
      STONE_KIND,
    );
  const holesOf = (f: Field, r: number) => [...Array(COLS).keys()].filter((c) => f.at(r, c) === 0);
  const all = [...Array(COLS).keys()];

  /** A field with one row of stone with holes in 4 and 6, and a T (###/.#.) about to land over it. */
  const setup = () => {
    const game = new Game(1, true, "sisma", 20);
    const f = game.field;
    f.uid.fill(0);
    f.kind.fill(0);
    game.reserve = [[0]];
    stone(
      f,
      100,
      ROWS - 1,
      all.filter((c) => c !== 4 && c !== 6),
    );
    game.active = { kind: kind("T4"), rot: 0, r: 0, c: 4 };
    return { game, f };
  };

  it("starts like frana, with the pile below and the same count", () => {
    const game = new Game(3, true, "sisma", 30);
    expect(game.field.stoneRows()).toBe(FRANA_VISIBLE);
    expect(game.stoneLeft).toBe(30);
    expect(game.pushIn).toBe(FRANA_PUSH[1]);
  });

  it("a piece stays whole when it lands: the holes it covers stay empty", () => {
    const { game, f } = setup();
    game.hardDrop();
    expect(game.drain().some((e) => e.type === "clear")).toBe(false);
    expect(holesOf(f, ROWS - 1)).toEqual([4, 6]);
    expect([f.at(ROWS - 3, 4), f.at(ROWS - 3, 6), f.at(ROWS - 2, 5)].every((v) => v !== 0)).toBe(true);
  });

  it("the push shakes the field: the pieces crumble and the rows they complete clear as a chain", () => {
    const { game, f } = setup();
    game.pushIn = 1;
    game.hardDrop();
    const events = game.drain();
    const push = events.findIndex((e) => e.type === "push");
    const clear = events.findIndex((e) => e.type === "clear");
    expect(push).toBeGreaterThanOrEqual(0);
    expect(clear).toBeGreaterThan(push);
    expect(events[clear]).toEqual(expect.objectContaining({ rows: 1, chain: true }));
    // The old row went up one with the push; the arms of the T fell into its holes.
    expect(game.clearing).toEqual([ROWS - 2]);
    expect(holesOf(f, ROWS - 2)).toEqual([]);
    expect(game.active).toBeNull();
    game.tick(CLEAR_MS);
    expect(game.chainRows).toBe(1);
    expect(game.usedPieces).toBe(0);
    expect(game.active).not.toBeNull();
    expect(game.pushIn).toBe(FRANA_PUSH[0]); // the new piece did not start another push
  });

  it("after a clear every piece crumbles, as in frana", () => {
    const game = new Game(1, true, "sisma", 20);
    const f = game.field;
    f.uid.fill(0);
    game.reserve = [];
    stone(
      f,
      100,
      ROWS - 1,
      all.filter((c) => c !== 6),
    ); // a hole in 6
    stone(
      f,
      101,
      ROWS - 2,
      all.filter((c) => c > 2),
    ); // holes in 0, 1, 2
    put(f, 102, [
      [ROWS - 3, 5],
      [ROWS - 3, 6],
      [ROWS - 3, 7],
    ]); // a whole piece over the hole in 6, two rows up
    game.active = { kind: kind("I3"), rot: 0, r: 0, c: 0 };
    game.hardDrop();
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 1, chain: false }));
    game.tick(CLEAR_MS);
    // The piece came down and crumbled: its middle square fell into the hole, a row by the chain.
    expect(game.drain()).toContainEqual(expect.objectContaining({ type: "clear", rows: 1, chain: true }));
    expect(game.chainRows).toBe(1);
  });

  it("save and restore keep the rules, the pile and the count", () => {
    const game = new Game(3, true, "sisma", 40);
    game.hardDrop();
    const copy = Game.restore(JSON.parse(JSON.stringify(game.save())));
    expect(copy.rules).toBe("sisma");
    expect(copy.pushIn).toBe(FRANA_PUSH[2] - 1);
    expect(copy.save()).toEqual(game.save());
  });
});
