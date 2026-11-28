import { expect, type Page, test } from "@playwright/test";
import { Game } from "../src/game";
import { KIND_IDS, STONE_KIND } from "../src/pieces";

/** Opens the game with clean storage (only once: a reload keeps the saved data). */
async function open(page: Page): Promise<void> {
  page.on("pageerror", (error) => {
    throw error;
  });
  await page.addInitScript(() => {
    if (sessionStorage.getItem("e2e")) return;
    sessionStorage.setItem("e2e", "1");
    localStorage.clear();
  });
  await page.goto("/");
  await expect(board(page)).toHaveAttribute("data-state", "ready");
}

const board = (page: Page) => page.locator("#board-wrap");
const col = async (page: Page) => Number(await board(page).getAttribute("data-col"));
const score = async (page: Page) => Number((await page.locator("#score").textContent())!.replace(/\D/g, ""));

test("starts with a key and a piece leaving on the left comes back on the right", async ({ page }) => {
  await open(page);
  await expect(page.locator("#overlay-title")).toHaveText("Pronto?");
  await page.keyboard.press("ArrowDown");
  await expect(board(page)).toHaveAttribute("data-state", "playing");
  await expect(page.locator("#overlay")).toBeHidden();
  const start = await col(page);
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
  await expect.poll(() => col(page)).toBe((start - 8 + 12) % 12);
  for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowRight");
  await expect.poll(() => col(page)).toBe((start + 4) % 12);
});

test("the rules are closed at first and open with a tap; Space then still plays", async ({ page }) => {
  await open(page);
  const rules = page.locator("#rules");
  await expect(rules).not.toHaveAttribute("open");
  await expect(page.getByText("Da tastiera:")).toBeHidden();
  await page.locator("#rules summary").click();
  await expect(rules).toHaveAttribute("open");
  await expect(page.getByText("Da tastiera:")).toBeVisible();
  // With the title focused, Space drops the piece and leaves the rules as they are.
  await page.keyboard.press("Space"); // first key only starts
  await page.keyboard.press("Space");
  await expect.poll(() => score(page)).toBeGreaterThan(0);
  await expect(rules).toHaveAttribute("open");
});

test("hard drop scores; pause, reload and the game is resumed", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Space"); // first key only starts
  await page.keyboard.press("Space");
  await expect.poll(() => score(page)).toBeGreaterThan(0);
  const points = await score(page);
  await page.keyboard.press("p");
  await expect(page.locator("#overlay-title")).toHaveText("Pausa");
  await page.reload();
  await expect(page.locator("#overlay-title")).toHaveText("Partita ripresa");
  expect(await score(page)).toBe(points);
  await expect(page.locator("#pause")).toHaveText("Riprendi");
});

test("game over: record saved and shown", async ({ page }) => {
  await open(page);
  await page.keyboard.press("Space");
  const over = page.locator("#over");
  // Pieces piled up in the same column: the game ends within some tens of drops.
  for (let i = 0; i < 200 && (await board(page).getAttribute("data-state")) !== "over"; i++) await page.keyboard.press("Space");
  await expect(over).toBeVisible();
  // Space keeps being pressed to drop pieces: the dialog must stay open.
  await page.keyboard.press("Space");
  await expect(over).toBeVisible();
  await expect(page.locator("#over-record")).toHaveText("Nuovo record!");
  await page.locator("#over button[value=close]").click();
  await expect(board(page)).toHaveAttribute("data-state", "over");
  await page.locator("#records-btn").click();
  await expect(page.locator("#records-body td").nth(1)).toHaveText(String(await page.locator("#score").textContent()));
});

test("finger: tap starts, tap rotates", async ({ page }, info) => {
  test.skip(info.project.name !== "iphone", "touch only on the phone");
  await open(page);
  const box = (await board(page).boundingBox())!;
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.touchscreen.tap(center.x, center.y);
  await expect(board(page)).toHaveAttribute("data-state", "playing");
  const rot = await board(page).getAttribute("data-rot");
  await page.touchscreen.tap(center.x, center.y);
  await expect(board(page)).not.toHaveAttribute("data-rot", rot!);
});

test("daily game: same pieces for everyone on the same day", async ({ page }) => {
  await open(page);
  await page.locator("#daily").click();
  await expect(page.locator("#mode")).toContainText("Partita del giorno");
  const first = await board(page).getAttribute("data-pieces");
  await page.locator("#new").click();
  await page.locator("#choose button[value=free]").click();
  await expect(page.locator("#mode")).toHaveText("Partita libera");
  await page.locator("#daily").click();
  await expect(board(page)).toHaveAttribute("data-pieces", first!);
});

test("lampo: chosen from ⊕, with the clock in place of the rows", async ({ page }) => {
  await open(page);
  await expect(page.locator("#time-stat")).toBeHidden();
  await page.locator("#new").click();
  await page.locator("#choose button[value=lampo]").click();
  await expect(page.locator("#mode")).toHaveText("Lampo");
  await expect(page.locator("#time")).toHaveText("1:30");
  await expect(page.locator("#lines-stat")).toBeHidden();
  await expect(page.locator("#level")).toHaveText("4");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#time")).not.toHaveText("1:30");
});

test("lampo: the game ends when the clock runs out", async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  // A saved "lampo" game with less than a second left.
  const saved = { mode: "lampo", game: { ...new Game(1, true, "lampo").save(), timeMs: 800 } };
  await page.addInitScript((value) => localStorage.setItem("incastro:game", value), JSON.stringify(saved));
  await page.goto("/");
  await expect(page.locator("#overlay-title")).toHaveText("Partita ripresa");
  await expect(page.locator("#time")).toHaveText("0:01");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator("#over")).toBeVisible();
  await expect(page.locator("#over-title")).toHaveText("Tempo scaduto");
  await page.locator("#over button[value=close]").click();
  await expect(page.locator("#overlay-title")).toHaveText("Tempo scaduto");
  await expect(page.locator("#time")).toHaveText("0:00");
});

test("scavo: chosen with its difficulty, counts pieces and rows of stone", async ({ page }) => {
  await open(page);
  await page.locator("#new").click();
  await page.locator("#choose button[value=scavo-7]").click();
  await expect(page.locator("#mode")).toHaveText("Scavo · Medio");
  await expect(page.locator("#score-label")).toHaveText("Pezzi");
  await expect(page.locator("#lines-label")).toHaveText("Pietra");
  await expect(page.locator("#lines")).toHaveText("7");
  await page.keyboard.press("Space"); // first key only starts
  await page.keyboard.press("Space");
  await expect(page.locator("#score")).toHaveText("1");
});

test("frana: chosen with its depth, the whole pile is counted", async ({ page }) => {
  await open(page);
  await page.locator("#new").click();
  await page.locator("#choose button[value=frana-30]").click();
  await expect(page.locator("#mode")).toHaveText("Frana · Medio");
  await expect(page.locator("#lines-label")).toHaveText("Pietra");
  await expect(page.locator("#lines")).toHaveText("30");
  await page.keyboard.press("Space");
  await page.keyboard.press("Space");
  await expect(page.locator("#score")).toHaveText("1");
  await page.keyboard.press("p");
  await page.reload();
  await expect(page.locator("#mode")).toHaveText("Frana · Medio");
  await expect(page.locator("#score")).toHaveText("1");
});

test("frana: the next row of stone is shown and the pile pushes after a few pieces", async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  // A saved easy "frana" one piece away from the push.
  const game = new Game(1, true, "frana", 20);
  game.pushIn = 1;
  const next = game.reserve[0]!.join(",");
  const saved = JSON.stringify({ mode: "frana", game: game.save() });
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("e2e")) return;
    sessionStorage.setItem("e2e", "1");
    localStorage.clear();
    localStorage.setItem("incastro:game", value);
  }, saved);
  await page.goto("/");
  await expect(board(page)).toHaveAttribute("data-rules", "frana");
  await expect(board(page)).toHaveAttribute("data-next-holes", next);
  await expect(board(page)).toHaveAttribute("data-push-in", "1");
  await page.keyboard.press("Space"); // first key only resumes
  await page.keyboard.press("Space");
  await expect(page.locator("#toast")).toHaveText("La frana sale");
  await expect(board(page)).toHaveAttribute("data-push-in", "10");
  await expect(board(page)).not.toHaveAttribute("data-next-holes", next);
});

test("sisma: chosen from ⊕ with its difficulty", async ({ page }) => {
  await open(page);
  await page.locator("#new").click();
  await page.locator("#choose button[value=sisma-20]").click();
  await expect(page.locator("#mode")).toHaveText("Sisma · Facile");
  await expect(board(page)).toHaveAttribute("data-rules", "sisma");
  await expect(page.locator("#lines")).toHaveText("20");
  await expect(board(page)).toHaveAttribute("data-push-in", "10");
  await page.keyboard.press("Space"); // first key only starts
  await page.keyboard.press("Space");
  await expect(board(page)).toHaveAttribute("data-push-in", "9");
});

test("sisma: the push shakes the field", async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  // A saved "sisma" one piece away from the push.
  const game = new Game(1, true, "sisma", 30);
  game.pushIn = 1;
  const saved = JSON.stringify({ mode: "sisma", game: game.save() });
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("e2e")) return;
    sessionStorage.setItem("e2e", "1");
    localStorage.clear();
    localStorage.setItem("incastro:game", value);
  }, saved);
  await page.goto("/");
  await expect(page.locator("#mode")).toHaveText("Sisma · Medio");
  await page.keyboard.press("Space"); // first key only resumes
  await page.keyboard.press("Space");
  await expect(page.locator("#toast")).toHaveText(/Scossa!|Catena/);
  await expect(board(page)).toHaveAttribute("data-push-in", "8");
});

test("scavo: clearing the last stone wins and sets the record", async ({ page }) => {
  page.on("pageerror", (error) => {
    throw error;
  });
  // A saved easy "scavo" with one row of stone left, a hole across the seam and a stick above it.
  const game = new Game(1, true, "scavo", 4);
  game.field.uid.fill(0);
  for (let c = 2; c < 10; c++) {
    game.field.uid[17 * 12 + c] = 999;
    game.field.kind[17 * 12 + c] = STONE_KIND;
  }
  game.active = { kind: KIND_IDS.indexOf("I4"), rot: 0, r: 0, c: 10 };
  const saved = JSON.stringify({ mode: "scavo", game: game.save() });
  await page.addInitScript((value) => {
    if (sessionStorage.getItem("e2e")) return;
    sessionStorage.setItem("e2e", "1");
    localStorage.clear();
    localStorage.setItem("incastro:game", value);
  }, saved);
  await page.goto("/");
  await expect(page.locator("#lines")).toHaveText("1");
  await page.keyboard.press("Space");
  await page.keyboard.press("Space");
  await expect(page.locator("#over")).toBeVisible();
  await expect(page.locator("#over-title")).toHaveText("Campo liberato!");
  await expect(page.locator("#over-record")).toHaveText("Nuovo record (Facile)!");
  await page.locator("#over button[value=close]").click();
  await expect(page.locator("#mode")).toHaveText("Scavo · Facile · record 1 pezzo");
});

/**
 * A finger gesture on the field, as pointer events: from the center, through the given offsets (px),
 * with a pause (ms) between steps, then lifted.
 */
async function swipe(page: Page, steps: [number, number][], pause = 30, hold = 0): Promise<void> {
  await page.locator("#board-wrap").evaluate(
    async (el, { steps, pause, hold }) => {
      const box = el.getBoundingClientRect();
      const x0 = box.x + box.width / 2;
      const y0 = box.y + box.height / 2;
      const fire = (type: string, dx: number, dy: number) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 7,
            pointerType: "touch",
            isPrimary: true,
            bubbles: true,
            clientX: x0 + dx,
            clientY: y0 + dy,
          }),
        );
      const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
      fire("pointerdown", 0, 0);
      let last: [number, number] = [0, 0];
      for (const step of steps) {
        await wait(pause);
        fire("pointermove", ...step);
        last = step;
      }
      await wait(hold);
      fire("pointerup", ...last);
    },
    { steps, pause, hold },
  );
}

const row = async (page: Page) => Number(await board(page).getAttribute("data-row"));

test("finger: a drag down that drifts sideways doesn't move the piece", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ArrowDown");
  const start = await col(page);
  const top = await row(page);
  // Down 150 px with the thumb's arc 40 px to the right: before, the piece moved a column.
  await swipe(
    page,
    [
      [6, 14],
      [25, 40],
      [35, 60],
      [40, 150],
    ],
    30,
    300,
  );
  expect(await col(page)).toBe(start);
  expect(await row(page)).toBeGreaterThan(top + 2);
});

test("finger: a drag sideways moves the piece and doesn't drop it", async ({ page }) => {
  await open(page);
  await page.keyboard.press("ArrowDown");
  const start = await col(page);
  const cell = (await board(page).boundingBox())!.width / 15;
  await swipe(page, [
    [cell * 0.6, 4],
    [cell * 1.5, 10],
    [cell * 3, 20],
  ]);
  await expect.poll(() => col(page)).toBe((start + 3) % 12);
});

test("the Giù bar drops the piece, only on touch screens", async ({ page }, info) => {
  await open(page);
  const drop = page.locator("#drop");
  if (info.project.name !== "iphone") {
    await expect(drop).toBeHidden();
    return;
  }
  await drop.tap(); // first tap only starts
  await expect(board(page)).toHaveAttribute("data-state", "playing");
  expect(await score(page)).toBe(0);
  await drop.tap();
  await expect.poll(() => score(page)).toBeGreaterThan(0);
});
