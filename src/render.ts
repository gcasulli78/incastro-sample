/**
 * Drawing on canvas. The view follows the active piece horizontally: the cylinder turns under it,
 * and a column and a half more on each side (faded) shows that the field continues. Pieces are
 * drawn as joined shapes (no lines between the cells of the same piece), with flat colors.
 */
import { COLS, ROWS, wrapCol } from "./field";
import type { Game } from "./game";
import { KIND_HUES, type Shape, STONE_KIND, shapeOf } from "./pieces";

/** Columns visible at once: the whole field plus a faded strip on each side. */
export const VIEW_COLS = COLS + 3;
const FADE_COLS = 2;
/** Speed at which the view reaches its target (fraction per millisecond). */
const CAMERA_SPEED = 0.012;
/**
 * Columns on each side of the view where the piece pushes the view along. In the middle the view
 * stays still: moving and rotating there don't shift the field (a view always centered on the
 * piece slid at every rotation, reported by the user as disorienting).
 */
export const CAMERA_MARGIN = FADE_COLS + 1;

/**
 * Where the view must go so the piece (columns col..col+w−1, field coordinates) stays inside the
 * still zone: unchanged if it is already there, otherwise shifted just enough. The piece is taken
 * at its copy closest to the view, so across the seam the view keeps turning the same way.
 */
export function followCamera(camera: number, col: number, w: number): number {
  const start = col + Math.round((camera - (col + w / 2)) / COLS) * COLS;
  const lo = camera - VIEW_COLS / 2 + CAMERA_MARGIN;
  const hi = camera + VIEW_COLS / 2 - CAMERA_MARGIN;
  if (start < lo) return camera - (lo - start);
  if (start + w > hi) return camera + (start + w - hi);
  return camera;
}

interface Palette {
  bg: string;
  /** The background color, fully transparent (end of the side fades). */
  bgClear: string;
  surface: string;
  grid: string;
  muted: string;
  flash: string;
  stone: string;
  s: number;
  l: number;
  ghostL: number;
}

function readPalette(el: Element): Palette {
  const css = getComputedStyle(el);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    bg: v("--bg") || "#f6f5f1",
    bgClear: v("--bg-clear") || "rgb(246 245 241 / 0)",
    surface: v("--surface") || "#fff",
    grid: v("--grid") || "#e4e1d9",
    muted: v("--muted") || "#6a6f76",
    flash: v("--flash") || "#fff",
    stone: v("--stone") || "#a29d93",
    s: Number.parseFloat(v("--piece-s")) || 62,
    l: Number.parseFloat(v("--piece-l")) || 58,
    ghostL: Number.parseFloat(v("--ghost-l")) || 45,
  };
}

export function pieceColor(p: Palette, kind: number): string {
  if (kind === STONE_KIND) return p.stone;
  return `hsl(${KIND_HUES[kind] ?? 0} ${p.s}% ${p.l}%)`;
}

/** Fits a canvas to its CSS size at the screen's pixel density; returns the 2D context. */
function fitCanvas(canvas: HTMLCanvasElement): { ctx: CanvasRenderingContext2D; w: number; h: number } {
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const pw = Math.max(1, Math.round(w * dpr));
  const ph = Math.max(1, Math.round(h * dpr));
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

/**
 * One cell of a piece: the sides joined to cells of the same piece reach the edge of the cell
 * (no gap), the others keep a small gap; corners are rounded only where both sides are free.
 */
function drawCell(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  join: { up: boolean; down: boolean; left: boolean; right: boolean },
): void {
  const gap = Math.max(1, size * 0.06);
  const radius = size * 0.22;
  // Joined sides overlap the neighbor by half a pixel: no hairline between cells of a piece.
  const x0 = x + (join.left ? -0.5 : gap);
  const y0 = y + (join.up ? -0.5 : gap);
  const x1 = x + size + (join.right ? 0.5 : -gap);
  const y1 = y + size + (join.down ? 0.5 : -gap);
  const r = (a: boolean, b: boolean) => (a || b ? 0 : radius);
  ctx.beginPath();
  ctx.roundRect(x0, y0, x1 - x0, y1 - y0, [
    r(join.up, join.left),
    r(join.up, join.right),
    r(join.down, join.right),
    r(join.down, join.left),
  ]);
  ctx.fill();
}

/** A whole shape at (x, y) in pixels, for the preview and the active piece. */
function drawShape(ctx: CanvasRenderingContext2D, shape: Shape, x: number, y: number, size: number): void {
  const has = (r: number, c: number) => shape.cells.some(([cr, cc]) => cr === r && cc === c);
  for (const [r, c] of shape.cells) {
    drawCell(ctx, x + c * size, y + r * size, size, {
      up: has(r - 1, c),
      down: has(r + 1, c),
      left: has(r, c - 1),
      right: has(r, c + 1),
    });
  }
}

export class Renderer {
  private palette: Palette;
  /** Center of the view in columns, not wrapped (it can grow past COLS: the field repeats). */
  private camera = COLS / 2;
  private flashMs = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly next: HTMLCanvasElement,
  ) {
    this.palette = readPalette(canvas);
  }

  /** To call when the theme changes. */
  refreshPalette(): void {
    this.palette = readPalette(this.canvas);
  }

  /** Size of a cell in CSS pixels (for touch gestures). */
  get cellSize(): number {
    return this.canvas.clientWidth / VIEW_COLS;
  }

  /** Puts the view centered on the active piece at once (new game, resumed game). */
  snap(game: Game): void {
    const a = game.active;
    const shape = game.shape();
    if (a && shape) this.camera = a.c + shape.w / 2;
  }

  draw(game: Game, dt: number, reduceMotion: boolean): void {
    const a = game.active;
    const shape = game.shape();
    const target = a && shape ? followCamera(this.camera, a.c, shape.w) : undefined;
    if (target !== undefined) {
      const k = reduceMotion ? 1 : Math.min(1, dt * CAMERA_SPEED);
      this.camera += (target - this.camera) * k;
    }
    if (game.clearing) this.flashMs += dt;
    else this.flashMs = 0;
    this.drawField(game);
    this.drawNext(game);
  }

  private drawField(game: Game): void {
    const { ctx, w, h } = fitCanvas(this.canvas);
    const p = this.palette;
    const size = w / VIEW_COLS;
    const top = h - ROWS * size;
    const left = this.camera - VIEW_COLS / 2;
    const xOf = (col: number) => (col - left) * size;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = p.surface;
    ctx.fillRect(0, top, w, ROWS * size);

    // Dashed grid.
    ctx.strokeStyle = p.grid;
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    const first = Math.floor(left);
    for (let col = first; col <= first + VIEW_COLS + 1; col++) {
      const x = Math.round(xOf(col)) + 0.5;
      ctx.moveTo(x, top);
      ctx.lineTo(x, h);
    }
    for (let r = 1; r < ROWS; r++) {
      const y = Math.round(top + r * size) + 0.5;
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    // Locked pieces.
    const f = game.field;
    for (let col = first - 1; col <= first + VIEW_COLS + 1; col++) {
      const c = wrapCol(col);
      for (let r = 0; r < ROWS; r++) {
        const uid = f.at(r, c);
        if (!uid) continue;
        ctx.fillStyle = pieceColor(p, f.kindAt(r, c));
        drawCell(ctx, xOf(col), top + r * size, size, {
          up: f.at(r - 1, c) === uid,
          down: f.at(r + 1, c) === uid,
          left: f.at(r, c - 1) === uid,
          right: f.at(r, c + 1) === uid,
        });
      }
    }

    // Active piece and its shadow, drawn at the copy closest to the center of the view.
    const a = game.active;
    if (a) {
      const shape = shapeOf(a.kind, a.rot);
      let col = a.c;
      col += Math.round((this.camera - (col + shape.w / 2)) / COLS) * COLS;
      const ghost = game.ghostRow();
      for (const copy of [col - COLS, col, col + COLS]) {
        if (ghost !== null && ghost > a.r) {
          ctx.strokeStyle = `hsl(${KIND_HUES[a.kind]} ${p.s}% ${p.ghostL}%)`;
          ctx.lineWidth = Math.max(1.5, size * 0.07);
          ctx.setLineDash([size * 0.18, size * 0.14]);
          for (const [dr, dc] of shape.cells) {
            const inset = size * 0.14;
            ctx.beginPath();
            ctx.roundRect(
              xOf(copy + dc) + inset,
              top + (ghost + dr) * size + inset,
              size - 2 * inset,
              size - 2 * inset,
              size * 0.16,
            );
            ctx.stroke();
          }
          ctx.setLineDash([]);
        }
        ctx.fillStyle = pieceColor(p, a.kind);
        drawShape(ctx, shape, xOf(copy), top + a.r * size, size);
      }
    }

    // Completed rows flashing.
    if (game.clearing) {
      const alpha = 0.5 + 0.4 * Math.sin(this.flashMs / 30);
      ctx.fillStyle = p.flash;
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      for (const r of game.clearing) ctx.fillRect(0, top + r * size, w, size);
      ctx.globalAlpha = 1;
    }

    // Side fades: the field continues beyond the edges.
    const fade = FADE_COLS * size;
    for (const [x0, x1] of [
      [0, fade],
      [w, w - fade],
    ] as const) {
      const g = ctx.createLinearGradient(x0, 0, x1, 0);
      g.addColorStop(0, p.bg);
      g.addColorStop(1, p.bgClear);
      ctx.fillStyle = g;
      ctx.fillRect(Math.min(x0, x1), 0, fade, h);
    }

    // Marks under the field: one dot per column, a bigger one at column 0, to see it turning.
    ctx.fillStyle = p.muted;
    for (let col = first - 1; col <= first + VIEW_COLS + 1; col++) {
      const big = wrapCol(col) === 0;
      ctx.beginPath();
      ctx.arc(xOf(col + 0.5), top - size * 0.35, big ? size * 0.13 : size * 0.05, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  private drawNext(game: Game): void {
    const { ctx, w, h } = fitCanvas(this.next);
    ctx.clearRect(0, 0, w, h);
    const kinds = game.over ? [] : game.preview;
    const slot = w / kinds.length || w;
    const size = Math.min(h / 3.4, slot / 4);
    kinds.forEach((kind, i) => {
      const shape = shapeOf(kind, 0);
      const x = i * slot + (slot - shape.w * size) / 2;
      const y = (h - shape.h * size) / 2;
      ctx.fillStyle = pieceColor(this.palette, kind);
      drawShape(ctx, shape, x, y, size);
    });
  }
}
