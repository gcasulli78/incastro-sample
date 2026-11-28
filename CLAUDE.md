# Incastro — notes for Claude

Falling-block game in the browser and on phones, for personal use and with friends. Sister project of `../shikaku` (same stack and conventions). UI text and commit messages in Italian; code comments and this file in English. No sound, by the user's choice.

## Identity: not a copy of Tetris

Decided with the user (2026-11-21): the genre mechanics (falling pieces, full rows disappear) are free to use, but the name, look and terms must be our own.
- Name **Incastro**; never "-tris", "Tetr-", "Tetra-"; no "T-spin" or "Tetris" for 4 rows (ours: "Riga", "Doppia", "Tripla", "Quaterna").
- Core twist: **cylindrical field**, 12 × 18 (not 10 × 20), wrapped horizontally (`wrapCol`, `field.ts`). The view follows the active piece with a still zone (`followCamera`, `render.ts`): it stays put while the piece is in the middle 9 columns and shifts just enough when the piece reaches `CAMERA_MARGIN` from an edge (reported by the user on 2026-11-21: a view always centered on the piece slid at every rotation and move, disorienting). 1.5 faded columns per side and a dot per column above the field (bigger on column 0) show it turning.
- Pieces: 2 trominoes + 7 tetrominoes, pentominoes from level 5 (`PENTA_LEVEL`, reached at 40 rows). They come in gradually (decided by the user): `pentominoesAt` gives the average per bag, +0.5 per level up to 3 from level 10; the fraction is the chance of one more (`Bag.refill`). Reaching level 5 shows "Livello 5 / Arrivano i pezzi da cinque" (level event with `pentominoes: true`, two-line toast that stays 3 s). Own hues per kind (`KIND_HUES`), not the classic colors. Pieces are drawn as joined shapes with rounded outer corners (`drawCell`), drop shadow as a dashed outline.
- No bonus for single-color rows: planned at first, dropped by the user (2026-11-28) as too complex.

## Commands

```sh
npm test            # Vitest (logic)
npm run test:e2e    # Playwright: Chromium, WebKit and iPhone (builds by itself)
npm run typecheck
npm run lint        # Biome
npm run format
npm run build       # dist/index.html, single file
npm run dev
```

On Windows, if `npm` isn't found: `$env:PATH = "C:\Program Files\nodejs;$env:PATH"` (PowerShell).

## Architecture

- DOM-free logic, covered by `tests/`: `pieces.ts` (shapes, rotations), `field.ts` (wrapped grid, piece ids per cell), `bag.ts` (seeded bags, saveable state), `rng.ts` (mulberry32 with visible state, daily seed), `game.ts` (`tick(ms)` deterministic, actions, lock delay, scoring, events drained by the UI), `records.ts`, `stored.ts`.
- UI: `render.ts` (canvas), `input-keyboard.ts` (auto-repeat in `update(dt)` called by the loop), `input-touch.ts` (pointer events: drag sideways, tap rotates, quick swipe up rotates back, drag down soft drop). Each gesture locks its axis after `AXIS_LOCK_PX` and ignores the other one; the hard drop is the "Giù" bar under the field (`#drop`, on `pointerdown`, shown only with `any-pointer: coarse`). Decided with the user (2026-11-21): a drag down drifted sideways and moved the piece, so the axis lock was added and the quick swipe down removed. "Nuova partita" and "Partita del giorno" are icon buttons in the header, away from the drop bar, `ui.ts` (loop, overlay, buttons, saving, records, theme).
- The rules and commands under the field are in `<details id="rules">` ("Regole e comandi"), closed at first (asked by the user, 2026-11-28); Space keeps playing with its title focused (the keyboard handler prevents the default).
- `#board-wrap` carries `data-state`, `data-col`, `data-row`, `data-rot`, `data-pieces`, `data-rules` and in "frana" `data-push-in`, `data-next-holes` for the UI tests (the canvas can't be inspected).
- The build is **a single HTML file** that works from `file://`, with a CSP (`vite.config.ts`). `localStorage` always in try/catch (`storage.ts`) and everything read back goes through `stored.ts`. No `innerHTML` with variable text.
- Colors: pieces in HSL from CSS variables (`--piece-s`, `--piece-l`, `--ghost-l`), read by `readPalette`; on a theme change call `renderer.refreshPalette()`.

## Game rules

- Game states: `ready` (overlay "Pronto?" or "Partita ripresa"), `playing`, `paused`, `over`. The first key or tap only starts/resumes. Hidden tab → pause.
- Lock: 500 ms on the ground, postponed by moves/rotations at most 15 times (reset when the piece goes lower). Rotation keeps the center, then tries 0, ±1, ±2 columns, then one row up.
- New pieces appear above the column of the last locked one (the view doesn't jump).
- Score: 100/300/500/800 × level for 1–4 rows, +1 per soft-drop row, +2 per hard-drop row; level every 10 rows, speed `fallInterval`.
- "Lampo" mode (decided with the user, 2026-11-21): `Game` with rules `"lampo"`. Clock starts at `LAMPO_START_MS` (90 s), each clear adds `LAMPO_BONUS_S` seconds (2/5/9/14/20), level = `LAMPO_LEVEL` (4) + one per `LAMPO_STEP_MS` (30 s) of play, so pentominoes come in from 30 s. Ends when the clock reaches 0 (`over` event with reason `"time"`). The clock replaces the rows in the stats; own ranking `records.lampo`. ⊕ opens the `#choose` dialog (Classica / Lampo / Scavo, Frana and Sisma with three difficulties; it scrolls on small screens). Saved games carry `rules`, `timeMs`, `elapsedMs` only in "lampo" (older saves still load); mode and rules must agree (`parseSavedState`).
- "Scavo" mode (decided with the user, 2026-11-21): rules `"scavo"`, the field starts with `depth` rows of stone (`SCAVO_DEPTHS` 4/7/10 = Facile/Medio/Difficile), generated by `Game.dig` from the seed: one or two holes per row, never under a hole of the row above; each stretch of stone is one uid (drawn joined), kind `STONE_KIND` (grey `--stone`). Wins when `field.stoneRows()` reaches 0 (`over` with reason `"done"`); the record is the fewest pieces (`game.pieces`), one per difficulty (`records.scavo`). Stats show Pezzi / Pietra instead of Punti / Righe.
- Gravity in "scavo" (decided with the user, 2026-11-21: "pezzi interi + catene"): after each clear `Field.settle()` drops every block (connected cells with the same uid, across the seam; split parts of a piece fall separately) until one of its cells rests on something; rows completed this way clear again (`clear` event with `chain: true`, toast "Catena · Riga!") without a new piece, until nothing moves. `dig` makes every stretch of stone rest on the row below, so nothing falls before the first clear. Classic and "lampo" keep the usual row drop.
- "Frana" mode (decided with the user, 2026-11-21): rules `"frana"`, `depth` in `FRANA_DEPTHS` (20/30/40) rows of stone in all, `FRANA_HOLES_MIN`–`MAX` (3–5) holes per row, generated up front into `game.reserve` (hole lists, saved). `FRANA_VISIBLE` (8) rows are on the field; after a clear, rows come up from below (`raise` → `Field.shiftUp`) until 8 are back. Stone never moves; the squares of every piece fall on their own (`Field.settleCells`) right after it locks and after every clear, with chains. "Pietra" shows `game.stoneLeft` (field + reserve). The drop shadow still shows the whole piece, before it crumbles.
- Frana pressure and chains (decided with the user, 2026-11-28, version 0.3.0): every `FRANA_PUSH` (10/8/6 by difficulty) pieces a row comes up from the reserve on its own (`pushIn` counts down at each lock; `Game.next()` raises between two pieces, after clears and chains, never with a piece falling; `push` event, toast "La frana sale"). The count is fixed, it does not restart on a clear. If the push sends something out at the top the game is lost (`over` with reason `"field"`). Under the field (`STRIP_ROWS`, `.board-wrap[data-rules="frana"]` is taller) the top of `reserve[0]` peeks out, blinking at the last piece, with one dot per piece of the count. Each row cleared by a chain gives a piece back: `chainRows`, record and "Pezzi" use `game.usedPieces` (pieces − chainRows). Records `records.frana`; `Records.v` = 2 marks records written with these rules: older "frana" entries are dropped (asked by the user). Saves carry `pushIn` and `chainRows` (absent in older ones: full count, 0).
- "Sisma" mode (decided with the user, 2026-11-28, version 0.4.0, a new mode so Frana stays as it is): rules `"sisma"`, everything as "frana" (`isPile` covers both: depths, reserve, push, strip, chains giving pieces back) except that pieces stay whole when they lock (no `settleCells`). Every piece crumbles after a clear and when the pile pushes: in `Game.next()` the push is followed by `settleCells`, and the rows completed this way clear as a chain before the new piece (event order: `push`, then `clear` with `chain: true`). Toast "Scossa!" instead of "La frana sale". Same `FRANA_PUSH` counts; own records `records.sisma`.
- Daily game: seed from the local date (`daySeed`), separate record per day. Later it will hook into the server planned for Shikaku (`../shikaku/docs/piano-server.md`).
- Saved game in `incastro:game` (every second while playing, on pause, hidden tab, page close; removed at game over); records in `incastro:records` (top 5 free, best per day for 60 days); theme in `incastro:settings`.

## Way of working

Same as Shikaku: present the plan before important changes; open questions answered in words; after a change lint, typecheck, tests, build, and `npm run test:e2e` for UI behavior. Version in `package.json` shown at the bottom of the page, with `CHANGELOG.md` in Italian.
