import { describe, expect, it } from "vitest";
import { CAMERA_MARGIN, followCamera, VIEW_COLS } from "../src/render";

// With the view centered on 6 the still zone is columns 1.5 … 10.5.
const lo = 6 - VIEW_COLS / 2 + CAMERA_MARGIN;
const hi = 6 + VIEW_COLS / 2 - CAMERA_MARGIN;

describe("camera", () => {
  it("still zone is 1.5 … 10.5 around 6", () => {
    expect([lo, hi]).toEqual([1.5, 10.5]);
  });

  it("doesn't move when a piece rotates or moves in the middle", () => {
    expect(followCamera(6, 4, 4)).toBe(6); // horizontal stick
    expect(followCamera(6, 5, 1)).toBe(6); // same stick, vertical
    expect(followCamera(6, 3, 3)).toBe(6);
  });

  it("shifts just enough when the piece reaches an edge", () => {
    expect(followCamera(6, 0, 3)).toBe(4.5);
    expect(followCamera(6, 9, 3)).toBe(7.5);
  });

  it("across the seam it uses the copy of the piece closest to the view", () => {
    // View on 1: still zone −3.5 … 5.5. Column 11 is column −1 here.
    expect(followCamera(1, 11, 2)).toBe(1);
    expect(followCamera(1, 8, 2)).toBe(0.5); // columns −4 … −3
    // Past the seam the view keeps going the same way (no jump of 12 columns).
    expect(followCamera(13, 0, 2)).toBe(13);
  });
});
