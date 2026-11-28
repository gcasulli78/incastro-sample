/**
 * The playing field, wrapped horizontally like a cylinder: the column to the left of 0 is the last
 * one. Every cell stores the id of the piece it came from (to draw pieces as joined shapes) and its
 * kind (for the color).
 */
import { type Shape, STONE_KIND } from "./pieces";

export const COLS = 12;
export const ROWS = 18;

export function wrapCol(c: number, cols = COLS): number {
  return ((c % cols) + cols) % cols;
}

export class Field {
  /** Piece id per cell, 0 = empty. Index r * cols + c. */
  readonly uid: Int32Array;
  /** Piece kind per cell (meaningless where uid is 0). */
  readonly kind: Int8Array;

  constructor(
    readonly cols = COLS,
    readonly rows = ROWS,
  ) {
    this.uid = new Int32Array(cols * rows);
    this.kind = new Int8Array(cols * rows);
  }

  index(r: number, c: number): number {
    return r * this.cols + wrapCol(c, this.cols);
  }

  /** Piece id at (r, c), with wrapped column; 0 outside the rows. */
  at(r: number, c: number): number {
    if (r < 0 || r >= this.rows) return 0;
    return this.uid[this.index(r, c)]!;
  }

  kindAt(r: number, c: number): number {
    return this.kind[this.index(r, c)]!;
  }

  /** Blocked: below the floor or occupied. Above the top is free (pieces enter from there). */
  blocked(r: number, c: number): boolean {
    if (r >= this.rows) return true;
    if (r < 0) return false;
    return this.uid[this.index(r, c)] !== 0;
  }

  fits(shape: Shape, r: number, c: number): boolean {
    return shape.cells.every(([dr, dc]) => !this.blocked(r + dr, c + dc));
  }

  /** Fixes a piece in place. Returns false if part of it stays above the top (game over). */
  place(shape: Shape, r: number, c: number, kind: number, uid: number): boolean {
    let inside = true;
    for (const [dr, dc] of shape.cells) {
      if (r + dr < 0) {
        inside = false;
        continue;
      }
      const i = this.index(r + dr, c + dc);
      this.uid[i] = uid;
      this.kind[i] = kind;
    }
    return inside;
  }

  fullRows(): number[] {
    const full: number[] = [];
    for (let r = 0; r < this.rows; r++) {
      let filled = true;
      for (let c = 0; c < this.cols && filled; c++) filled = this.uid[r * this.cols + c] !== 0;
      if (filled) full.push(r);
    }
    return full;
  }

  /** Rows that still contain stone ("scavo"). */
  stoneRows(): number {
    let count = 0;
    for (let r = 0; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const i = r * this.cols + c;
        if (this.uid[i] !== 0 && this.kind[i] === STONE_KIND) {
          count++;
          break;
        }
      }
    }
    return count;
  }

  /**
   * Gravity ("scavo"): every block (connected cells of the same piece, across the seam too) falls
   * until one of its cells rests on something. Repeats until nothing moves; true if anything fell.
   */
  settle(): boolean {
    let any = false;
    for (;;) {
      let moved = false;
      for (const cells of this.blocks()) {
        const own = new Set(cells.map(([r, c]) => r * this.cols + c));
        const free = (r: number, c: number) => r < this.rows && (this.uid[this.index(r, c)] === 0 || own.has(this.index(r, c)));
        let drop = 0;
        while (cells.every(([r, c]) => free(r + drop + 1, c))) drop++;
        if (drop === 0) continue;
        const i0 = this.index(cells[0]![0], cells[0]![1]);
        const uid = this.uid[i0]!;
        const kinds = cells.map(([r, c]) => this.kind[this.index(r, c)]!);
        for (const [r, c] of cells) this.uid[this.index(r, c)] = 0;
        cells.forEach(([r, c], k) => {
          const i = this.index(r + drop, c);
          this.uid[i] = uid;
          this.kind[i] = kinds[k]!;
        });
        moved = true;
      }
      if (!moved) return any;
      any = true;
    }
  }

  /**
   * Sand gravity ("frana"): every square of a piece falls on its own, down its column, until it rests
   * on something. Stone never moves. True if anything fell.
   */
  settleCells(): boolean {
    let any = false;
    for (let c = 0; c < this.cols; c++) {
      for (let r = this.rows - 2; r >= 0; r--) {
        const i = r * this.cols + c;
        if (!this.uid[i] || this.kind[i] === STONE_KIND) continue;
        let to = r;
        while (to + 1 < this.rows && !this.uid[(to + 1) * this.cols + c]) to++;
        if (to === r) continue;
        const j = to * this.cols + c;
        this.uid[j] = this.uid[i]!;
        this.kind[j] = this.kind[i]!;
        this.uid[i] = 0;
        any = true;
      }
    }
    return any;
  }

  /** Moves everything up one row, freeing the bottom one; true if something was pushed out at the top. */
  shiftUp(): boolean {
    const lost = this.uid.subarray(0, this.cols).some((v) => v !== 0);
    this.uid.copyWithin(0, this.cols);
    this.kind.copyWithin(0, this.cols);
    this.uid.fill(0, (this.rows - 1) * this.cols);
    this.kind.fill(0, (this.rows - 1) * this.cols);
    return lost;
  }

  /** The blocks on the field, lowest first: groups of touching cells with the same piece id. */
  private blocks(): [number, number][][] {
    const seen = new Uint8Array(this.uid.length);
    const blocks: [number, number][][] = [];
    for (let i = 0; i < this.uid.length; i++) {
      if (!this.uid[i] || seen[i]) continue;
      const uid = this.uid[i];
      const cells: [number, number][] = [];
      const stack = [i];
      seen[i] = 1;
      while (stack.length) {
        const j = stack.pop()!;
        const r = Math.floor(j / this.cols);
        const c = j % this.cols;
        cells.push([r, c]);
        for (const [nr, nc] of [
          [r - 1, c],
          [r + 1, c],
          [r, c - 1],
          [r, c + 1],
        ] as const) {
          if (nr < 0 || nr >= this.rows) continue;
          const k = this.index(nr, nc);
          if (!seen[k] && this.uid[k] === uid) {
            seen[k] = 1;
            stack.push(k);
          }
        }
      }
      blocks.push(cells);
    }
    const bottom = (cells: [number, number][]) => Math.max(...cells.map(([r]) => r));
    return blocks.sort((a, b) => bottom(b) - bottom(a));
  }

  /** Removes the given rows; everything above drops down. */
  removeRows(rows: readonly number[]): void {
    const gone = new Set(rows);
    let write = this.rows - 1;
    for (let r = this.rows - 1; r >= 0; r--) {
      if (gone.has(r)) continue;
      if (write !== r) {
        this.uid.copyWithin(write * this.cols, r * this.cols, (r + 1) * this.cols);
        this.kind.copyWithin(write * this.cols, r * this.cols, (r + 1) * this.cols);
      }
      write--;
    }
    this.uid.fill(0, 0, (write + 1) * this.cols);
    this.kind.fill(0, 0, (write + 1) * this.cols);
  }
}
