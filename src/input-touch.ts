/**
 * Finger (and mouse) on the field. Each gesture picks its direction in the first few pixels and
 * then ignores the other axis (decided with the user: a drag down drifted sideways and moved the
 * piece by a column):
 * - sideways: moves one column at a time;
 * - down: soft drop while the finger is down;
 * - quick swipe up: rotates counterclockwise;
 * - tap: rotates clockwise.
 * The hard drop is the "Giù" bar under the field (no swipe: it was the source of misplaced drops).
 */
import type { KeyActions } from "./input-keyboard";

/** Movement after which the gesture's direction is decided. */
export const AXIS_LOCK_PX = 12;
/** Below this duration a gesture without direction is a tap. */
const TAP_MS = 300;
/** A swipe up rotates if longer than this many cells and faster than this (px/ms). */
const SWIPE_CELLS = 1.5;
const SWIPE_SPEED = 0.6;

export function attachTouch(el: HTMLElement, actions: KeyActions, cellSize: () => number): void {
  let g: {
    id: number;
    x0: number;
    y0: number;
    t0: number;
    anchorX: number;
    axis: "x" | "y" | undefined;
    soft: boolean;
    /** Last positions, for the speed at release. */
    trail: { y: number; t: number }[];
  } | null = null;

  el.addEventListener("pointerdown", (e) => {
    if (g || (e.pointerType === "mouse" && e.button !== 0)) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Without capture the gesture still works while the finger stays on the field.
    }
    g = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      t0: e.timeStamp,
      anchorX: e.clientX,
      axis: undefined,
      soft: false,
      trail: [{ y: e.clientY, t: e.timeStamp }],
    };
  });

  el.addEventListener("pointermove", (e) => {
    if (!g || e.pointerId !== g.id) return;
    g.trail.push({ y: e.clientY, t: e.timeStamp });
    if (g.trail.length > 6) g.trail.shift();
    if (!actions.playing()) return;
    const dx = e.clientX - g.x0;
    const dy = e.clientY - g.y0;
    if (!g.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= AXIS_LOCK_PX) g.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
    if (g.axis === "x") {
      const step = cellSize() * 0.9;
      while (e.clientX - g.anchorX >= step) {
        actions.move(1);
        g.anchorX += step;
      }
      while (g.anchorX - e.clientX >= step) {
        actions.move(-1);
        g.anchorX -= step;
      }
    } else if (g.axis === "y") {
      const down = dy > cellSize() * 0.8;
      if (down !== g.soft) {
        g.soft = down;
        actions.softDrop(down);
      }
    }
  });

  const end = (e: PointerEvent, cancelled: boolean) => {
    if (!g || e.pointerId !== g.id) return;
    const gesture = g;
    g = null;
    if (gesture.soft) actions.softDrop(false);
    if (cancelled) return;
    if (!actions.playing()) {
      if (!gesture.axis) actions.start();
      return;
    }
    if (!gesture.axis) {
      if (e.timeStamp - gesture.t0 < TAP_MS) actions.rotate(1);
      return;
    }
    if (gesture.axis !== "y") return;
    const first = gesture.trail[0]!;
    const speed = (e.clientY - first.y) / Math.max(1, e.timeStamp - first.t);
    const dy = e.clientY - gesture.y0;
    if (dy < -cellSize() * SWIPE_CELLS && speed < -SWIPE_SPEED) actions.rotate(-1);
  };
  el.addEventListener("pointerup", (e) => end(e, false));
  el.addEventListener("pointercancel", (e) => end(e, true));
}
