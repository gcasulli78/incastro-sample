import { describe, expect, it } from "vitest";
import { Game } from "../src/game";
import { addDaily, addRanked, addScavo } from "../src/records";
import { parseRecords, parseSavedState, parseSettings } from "../src/stored";

describe("stored", () => {
  it("settings: unknown theme becomes auto", () => {
    expect(parseSettings({ theme: "dark" })).toEqual({ theme: "dark" });
    expect(parseSettings({ theme: "<img>" })).toEqual({ theme: "auto" });
    expect(parseSettings(undefined)).toEqual({ theme: "auto" });
  });

  it("a saved game goes through unchanged", () => {
    const game = new Game(5).save();
    const state = { mode: "daily", day: "2026-11-21", game };
    expect(parseSavedState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it("a lampo game goes through with its clock; mode and rules must agree", () => {
    const game = new Game(5, true, "lampo");
    game.tick(3000);
    const saved = game.save();
    const state = { mode: "lampo", game: saved };
    expect(parseSavedState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(parseSavedState({ mode: "free", game: saved })).toBeUndefined();
    expect(parseSavedState({ mode: "lampo", game: new Game(5).save() })).toBeUndefined();
    expect(parseSavedState({ mode: "lampo", game: { ...saved, timeMs: -1 } })).toBeUndefined();
    expect(parseSavedState({ mode: "lampo", game: { ...saved, rules: "veloce" } })).toBeUndefined();
  });

  it("a scavo game goes through with its stone; the difficulty must be a known one", () => {
    const saved = new Game(5, true, "scavo", 7).save();
    const state = { mode: "scavo", game: saved };
    expect(parseSavedState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(parseSavedState({ mode: "free", game: saved })).toBeUndefined();
    expect(parseSavedState({ mode: "scavo", game: { ...saved, depth: 5 } })).toBeUndefined();
    expect(parseSavedState({ mode: "scavo", game: { ...saved, pieces: "3" } })).toBeUndefined();
  });

  it("a frana game goes through with the pile below; a broken pile is rejected", () => {
    const saved = new Game(5, true, "frana", 20).save();
    const state = { mode: "frana", game: saved };
    expect(parseSavedState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(parseSavedState({ mode: "scavo", game: saved })).toBeUndefined();
    expect(parseSavedState({ mode: "frana", game: { ...saved, depth: 7 } })).toBeUndefined();
    expect(parseSavedState({ mode: "frana", game: { ...saved, reserve: [[99]] } })).toBeUndefined();
    expect(parseSavedState({ mode: "frana", game: { ...saved, reserve: undefined } })).toBeUndefined();
  });

  it("frana: the count of the push and the chain rows are checked, absent in older saves", () => {
    const saved = new Game(5, true, "frana", 30).save();
    expect(saved.pushIn).toBe(8);
    expect(saved.chainRows).toBe(0);
    expect(parseSavedState({ mode: "frana", game: { ...saved, pushIn: 99 } })).toBeUndefined();
    expect(parseSavedState({ mode: "frana", game: { ...saved, pushIn: -1 } })).toBeUndefined();
    expect(parseSavedState({ mode: "frana", game: { ...saved, chainRows: 1.5 } })).toBeUndefined();
    const { pushIn: _p, chainRows: _c, ...old } = saved;
    const state = parseSavedState({ mode: "frana", game: old });
    expect(state?.game.pushIn).toBeUndefined();
    const game = Game.restore(state!.game);
    expect(game.pushIn).toBe(8);
    expect(game.chainRows).toBe(0);
  });

  it("a sisma game goes through as such, and only with its own mode", () => {
    const saved = new Game(5, true, "sisma", 40).save();
    const state = { mode: "sisma", game: saved };
    expect(parseSavedState(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(parseSavedState({ mode: "frana", game: saved })).toBeUndefined();
    expect(parseSavedState({ mode: "sisma", game: { ...saved, depth: 7 } })).toBeUndefined();
    expect(parseSavedState({ mode: "sisma", game: { ...saved, reserve: undefined } })).toBeUndefined();
  });

  it("rejects corrupted games", () => {
    const game = new Game(5).save();
    expect(parseSavedState({ mode: "free", game: { ...game, uid: game.uid.slice(1) } })).toBeUndefined();
    expect(parseSavedState({ mode: "free", game: { ...game, kind: game.kind.map(() => 99) } })).toBeUndefined();
    expect(parseSavedState({ mode: "free", game: { ...game, active: { kind: 0, rot: 7, r: 0, c: 0 } } })).toBeUndefined();
    expect(parseSavedState({ mode: "daily", game })).toBeUndefined();
    expect(parseSavedState({ mode: "other", game })).toBeUndefined();
    expect(parseSavedState("x")).toBeUndefined();
  });

  it("records: keeps only valid entries", () => {
    const records = parseRecords({
      best: [{ score: 10, lines: 1, day: "2026-11-20" }, { score: "x" }, { score: 50, lines: 4, day: "2026-11-21" }],
      daily: { "2026-11-21": 300, bad: 5, "2026-11-22": -1 },
    });
    expect(records.best.map((e) => e.score)).toEqual([50, 10]);
    expect(records.daily).toEqual({ "2026-11-21": 300 });
  });
});

describe("records", () => {
  it("free ranking keeps the best five", () => {
    const records = parseRecords(undefined);
    for (const score of [100, 500, 300, 200, 400]) addRanked(records, "best", { score, lines: 1, day: "2026-11-21" });
    expect(addRanked(records, "best", { score: 50, lines: 0, day: "2026-11-21" })).toBeUndefined();
    expect(addRanked(records, "best", { score: 450, lines: 0, day: "2026-11-21" })).toBe(1);
    expect(records.best.map((e) => e.score)).toEqual([500, 450, 400, 300, 200]);
    expect(addRanked(records, "best", { score: 0, lines: 0, day: "2026-11-21" })).toBeUndefined();
  });

  it("lampo has its own ranking", () => {
    const records = parseRecords({ lampo: [{ score: 70, lines: 3, day: "2026-11-21" }, { score: -1 }] });
    expect(records.lampo.map((e) => e.score)).toEqual([70]);
    expect(addRanked(records, "lampo", { score: 90, lines: 5, day: "2026-11-21" })).toBe(0);
    expect(records.best).toEqual([]);
  });

  it("scavo keeps the fewest pieces per difficulty", () => {
    const records = parseRecords({ scavo: { 4: { pieces: 20, day: "2026-11-20" }, 5: { pieces: 1, day: "2026-11-20" } } });
    expect(Object.keys(records.scavo)).toEqual(["4"]);
    expect(addScavo(records, 4, 25, "2026-11-21")).toBe(false);
    expect(addScavo(records, 4, 18, "2026-11-21")).toBe(true);
    expect(addScavo(records, 7, 40, "2026-11-21")).toBe(true);
    expect(records.scavo).toEqual({ 4: { pieces: 18, day: "2026-11-21" }, 7: { pieces: 40, day: "2026-11-21" } });
  });

  it("frana has its own records, apart from scavo", () => {
    const records = parseRecords({ v: 2, frana: { 30: { pieces: 90, day: "2026-11-21" }, 4: { pieces: 1, day: "2026-11-21" } } });
    expect(records.frana).toEqual({ 30: { pieces: 90, day: "2026-11-21" } });
    expect(addScavo(records, 30, 80, "2026-11-21", "frana")).toBe(true);
    expect(records.scavo).toEqual({});
  });

  it("the frana records of before 0.3.0 (other rules) are dropped, the others stay", () => {
    const old = {
      best: [{ score: 500, lines: 4, day: "2026-11-21" }],
      scavo: { 7: { pieces: 30, day: "2026-11-21" } },
      frana: { 30: { pieces: 90, day: "2026-11-21" } },
    };
    const records = parseRecords(old);
    expect(records.v).toBe(2);
    expect(records.frana).toEqual({});
    expect(records.scavo).toEqual({ 7: { pieces: 30, day: "2026-11-21" } });
    expect(records.best).toHaveLength(1);
    // Written back with v: 2, they are read as new ones.
    addScavo(records, 30, 70, "2026-11-22", "frana");
    expect(parseRecords(JSON.parse(JSON.stringify(records))).frana).toEqual({ 30: { pieces: 70, day: "2026-11-22" } });
  });

  it("sisma has its own records, apart from frana", () => {
    const records = parseRecords({
      v: 2,
      sisma: { 40: { pieces: 120, day: "2026-11-28" }, 7: { pieces: 1, day: "2026-11-28" } },
    });
    expect(records.sisma).toEqual({ 40: { pieces: 120, day: "2026-11-28" } });
    expect(addScavo(records, 40, 110, "2026-11-28", "sisma")).toBe(true);
    expect(records.frana).toEqual({});
  });

  it("daily keeps the best of the day", () => {
    const records = parseRecords(undefined);
    expect(addDaily(records, "2026-11-21", 300)).toBe(true);
    expect(addDaily(records, "2026-11-21", 200)).toBe(false);
    expect(addDaily(records, "2026-11-21", 400)).toBe(true);
    expect(records.daily["2026-11-21"]).toBe(400);
  });
});
