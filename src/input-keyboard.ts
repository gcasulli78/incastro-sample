/**
 * Keyboard: arrows (or A/D) to move with auto-repeat, up/X and Z to rotate, down for the soft
 * drop, space for the hard drop, P/Esc for the pause.
 */

export interface KeyActions {
  /** False when the game isn't running (paused, waiting, over): keys only start or resume. */
  playing(): boolean;
  start(): void;
  togglePause(): void;
  move(dx: number): void;
  rotate(dir: 1 | -1): void;
  softDrop(on: boolean): void;
  hardDrop(): void;
}

/** Delay before the auto-repeat of a held side key, and its interval. */
export const REPEAT_DELAY = 170;
export const REPEAT_EVERY = 50;

const LEFT = new Set(["ArrowLeft", "KeyA"]);
const RIGHT = new Set(["ArrowRight", "KeyD"]);
const DOWN = new Set(["ArrowDown", "KeyS"]);
const GAME_KEYS = new Set([...LEFT, ...RIGHT, ...DOWN, "ArrowUp", "KeyW", "KeyX", "KeyZ", "Space", "KeyP", "Escape"]);

export interface Keyboard {
  /** Advances the auto-repeat (call it every frame). */
  update(dt: number): void;
  /** Lets go of everything (pause, lost focus). */
  release(): void;
}

export function attachKeyboard(actions: KeyActions): Keyboard {
  let held: { dir: number; ms: number; code: string } | null = null;
  let softCode: string | null = null;

  const release = () => {
    held = null;
    if (softCode) actions.softDrop(false);
    softCode = null;
  };

  window.addEventListener("keydown", (e) => {
    if (!GAME_KEYS.has(e.code) || e.ctrlKey || e.metaKey || e.altKey) return;
    // Keys belong to the game only when no dialog is open.
    if (document.querySelector("dialog[open]")) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === "KeyP" || e.code === "Escape") {
      release();
      actions.togglePause();
      return;
    }
    if (!actions.playing()) {
      actions.start();
      return;
    }
    if (LEFT.has(e.code) || RIGHT.has(e.code)) {
      const dir = LEFT.has(e.code) ? -1 : 1;
      actions.move(dir);
      held = { dir, ms: 0, code: e.code };
    } else if (DOWN.has(e.code)) {
      softCode = e.code;
      actions.softDrop(true);
    } else if (e.code === "ArrowUp" || e.code === "KeyW" || e.code === "KeyX") actions.rotate(1);
    else if (e.code === "KeyZ") actions.rotate(-1);
    else if (e.code === "Space") actions.hardDrop();
  });

  window.addEventListener("keyup", (e) => {
    if (held && e.code === held.code) held = null;
    if (softCode && e.code === softCode) {
      softCode = null;
      actions.softDrop(false);
    }
  });
  window.addEventListener("blur", release);

  return {
    update(dt) {
      if (!held || !actions.playing()) return;
      const before = held.ms;
      held.ms += dt;
      const count = (t: number) => (t < REPEAT_DELAY ? 0 : Math.floor((t - REPEAT_DELAY) / REPEAT_EVERY) + 1);
      for (let i = count(before); i < count(held.ms); i++) actions.move(held.dir);
    },
    release,
  };
}
