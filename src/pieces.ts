/**
 * The pieces: trominoes and tetrominoes from the start, some pentominoes from higher levels. Each
 * kind has its own hue (deliberately not the colors of other falling-block games).
 */

export type Cell = readonly [r: number, c: number];

export interface Shape {
  readonly cells: readonly Cell[];
  readonly w: number;
  readonly h: number;
}

interface KindDef {
  readonly id: string;
  readonly rows: readonly string[];
  /** HSL hue, used by the renderer. */
  readonly hue: number;
}

const DEFS: readonly KindDef[] = [
  { id: "I3", rows: ["###"], hue: 80 },
  { id: "V3", rows: ["#.", "##"], hue: 345 },
  { id: "I4", rows: ["####"], hue: 12 },
  { id: "O4", rows: ["##", "##"], hue: 172 },
  { id: "T4", rows: ["###", ".#."], hue: 140 },
  { id: "S4", rows: [".##", "##."], hue: 212 },
  { id: "Z4", rows: ["##.", ".##"], hue: 38 },
  { id: "L4", rows: ["#..", "###"], hue: 318 },
  { id: "J4", rows: ["..#", "###"], hue: 252 },
  { id: "P5", rows: ["##", "##", "#."], hue: 282 },
  { id: "U5", rows: ["#.#", "###"], hue: 192 },
  { id: "V5", rows: ["#..", "#..", "###"], hue: 25 },
  { id: "X5", rows: [".#.", "###", ".#."], hue: 105 },
  { id: "T5", rows: ["###", ".#.", ".#."], hue: 0 },
];

/** Kind = index into this list (what the field and the saved game store). */
export const KIND_IDS: readonly string[] = DEFS.map((d) => d.id);
export const KIND_HUES: readonly number[] = DEFS.map((d) => d.hue);
export const KIND_COUNT = DEFS.length;
/** Kind of the stone blocks already on the field in "scavo" games (not a piece; drawn grey). */
export const STONE_KIND = KIND_COUNT;

/** Kinds always in the bag (trominoes and tetrominoes). */
export const BASE_KINDS: readonly number[] = DEFS.map((_, i) => i).filter(
  (i) => DEFS[i]!.id.endsWith("3") || DEFS[i]!.id.endsWith("4"),
);
export const PENTA_KINDS: readonly number[] = DEFS.map((_, i) => i).filter((i) => DEFS[i]!.id.endsWith("5"));

/** First level with pentominoes (announced to the player). */
export const PENTA_LEVEL = 5;
export const MAX_PENTA_PER_BAG = 3;

/**
 * Average number of pentominoes per bag at a given level: they come in gradually (decided by the
 * user), half a piece more per level, i.e. about one every two bags at level 5, two per bag at
 * level 8, three from level 10.
 */
export function pentominoesAt(level: number): number {
  if (level < PENTA_LEVEL) return 0;
  return Math.min(MAX_PENTA_PER_BAG, (level - PENTA_LEVEL + 1) * 0.5);
}

function normalize(cells: Cell[]): Shape {
  const minR = Math.min(...cells.map(([r]) => r));
  const minC = Math.min(...cells.map(([, c]) => c));
  const moved = cells.map(([r, c]) => [r - minR, c - minC] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  return {
    cells: moved,
    w: Math.max(...moved.map(([, c]) => c)) + 1,
    h: Math.max(...moved.map(([r]) => r)) + 1,
  };
}

/** Clockwise rotation: (r, c) → (c, h − 1 − r). */
export function rotateCw(shape: Shape): Shape {
  return normalize(shape.cells.map(([r, c]) => [c, shape.h - 1 - r] as const));
}

function parse(rows: readonly string[]): Shape {
  const cells: Cell[] = [];
  rows.forEach((row, r) => {
    [...row].forEach((ch, c) => {
      if (ch === "#") cells.push([r, c]);
    });
  });
  return normalize(cells);
}

/** The 4 rotations of every kind: ROTATIONS[kind][rot]. */
export const ROTATIONS: readonly (readonly Shape[])[] = DEFS.map((def) => {
  const shapes = [parse(def.rows)];
  for (let i = 1; i < 4; i++) shapes.push(rotateCw(shapes[i - 1]!));
  return shapes;
});

export function shapeOf(kind: number, rot: number): Shape {
  return ROTATIONS[kind]![((rot % 4) + 4) % 4]!;
}
