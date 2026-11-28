/** The page: game loop, overlay, buttons, saving, records, theme. */
import { type EndReason, FRANA_DEPTHS, Game, type GameEvent, isPile, type Rules, SCAVO_DEPTHS } from "./game";
import { attachKeyboard, type KeyActions } from "./input-keyboard";
import { attachTouch } from "./input-touch";
import { addDaily, addRanked, addScavo } from "./records";
import { Renderer } from "./render";
import { dayKey, daySeed, randomSeed } from "./rng";
import { GAME_KEY, RECORDS_KEY, readStored, removeKey, SETTINGS_KEY, writeJson } from "./storage";
import { type Mode, parseRecords, parseSavedState, parseSettings, type Theme } from "./stored";

type State = "ready" | "playing" | "paused" | "over";

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Elemento #${id} mancante`);
  return el as T;
}

const THEME_ICONS: Record<Theme, string> = {
  auto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/></svg>',
  light:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
};
const THEME_LABELS: Record<Theme, string> = { auto: "Tema: automatico", light: "Tema: chiaro", dark: "Tema: scuro" };
const NEXT_THEME: Record<Theme, Theme> = { auto: "light", light: "dark", dark: "auto" };

/** How often the game in progress is saved while playing. */
const SAVE_EVERY_MS = 1000;

const fmt = (n: number) => n.toLocaleString("it-IT");

/** "1:05" from milliseconds; the clock shows a second until it is over. */
function clock(ms: number, up = false): string {
  const s = up ? Math.floor(ms / 1000) : Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "scavo", "frana" and "sisma" difficulty names, by rows of stone. */
const DEPTH_NAMES: Record<number, string> = {
  4: "Facile",
  7: "Medio",
  10: "Difficile",
  20: "Facile",
  30: "Medio",
  40: "Difficile",
};
/** The modes with stone to clear: their names, and the depths they offer. */
const DIG_MODES = {
  scavo: { name: "Scavo", depths: SCAVO_DEPTHS },
  frana: { name: "Frana", depths: FRANA_DEPTHS },
  sisma: { name: "Sisma", depths: FRANA_DEPTHS },
};
const isDig = (mode: string): mode is keyof typeof DIG_MODES => mode === "scavo" || mode === "frana" || mode === "sisma";
const depthName = (depth: number) => DEPTH_NAMES[depth] ?? `${depth} righe`;

const END_TITLES: Record<EndReason, string> = {
  field: "Fine partita",
  time: "Tempo scaduto",
  done: "Campo liberato!",
};

/** Below this the clock turns red. */
const LOW_TIME_MS = 10_000;

/** "21 novembre" from YYYY-MM-DD. */
function dayLabel(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y!, m! - 1, d!).toLocaleDateString("it-IT", { day: "numeric", month: "long" });
}

function rulesOf(mode: Mode): Rules {
  return mode === "lampo" || isDig(mode) ? mode : "classic";
}

export function startApp(): void {
  const settings = readStored(SETTINGS_KEY, parseSettings);
  const records = readStored(RECORDS_KEY, parseRecords);
  const wrap = $<HTMLDivElement>("board-wrap");
  const overlay = $<HTMLDivElement>("overlay");
  const overlayTitle = $<HTMLParagraphElement>("overlay-title");
  const overlayText = $<HTMLParagraphElement>("overlay-text");
  const toast = $<HTMLParagraphElement>("toast");
  const pauseBtn = $<HTMLButtonElement>("pause");
  const modeEl = $<HTMLParagraphElement>("mode");
  const scoreEl = $("score");
  const linesEl = $("lines");
  const levelEl = $("level");
  const timeEl = $("time");
  const linesStat = $("lines-stat");
  const timeStat = $("time-stat");
  const chooseDialog = $<HTMLDialogElement>("choose");
  const scoreLabel = $("score-label");
  const linesLabel = $("lines-label");
  const overDialog = $<HTMLDialogElement>("over");
  const recordsDialog = $<HTMLDialogElement>("records");
  const themeBtn = $<HTMLButtonElement>("theme");
  $("version").textContent = `Versione ${__APP_VERSION__}`;

  const renderer = new Renderer($<HTMLCanvasElement>("field"), $<HTMLCanvasElement>("next"));
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  let game: Game;
  let mode: Mode = "free";
  let day: string | undefined;
  let state: State = "ready";
  let resumed = false;
  let sinceSave = 0;
  /** Why the last game ended. */
  let ended: EndReason = "field";

  // --- Theme ---
  const applyTheme = () => {
    if (settings.theme === "auto") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = settings.theme;
    themeBtn.innerHTML = THEME_ICONS[settings.theme];
    themeBtn.title = themeBtn.ariaLabel = THEME_LABELS[settings.theme];
    renderer.refreshPalette();
  };
  themeBtn.addEventListener("click", () => {
    settings.theme = NEXT_THEME[settings.theme];
    writeJson(SETTINGS_KEY, settings);
    applyTheme();
  });
  window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => renderer.refreshPalette());
  applyTheme();

  // --- Saving ---
  const save = () => {
    if (state === "over") return;
    writeJson(GAME_KEY, { mode, day, game: game.save() });
    sinceSave = 0;
  };

  // --- Screen state ---
  const showState = () => {
    wrap.dataset.state = state;
    overlay.hidden = state === "playing";
    const goOn = "Tocca il campo o premi un tasto per continuare.";
    if (state === "ready" && !resumed) {
      overlayTitle.textContent = "Pronto?";
      overlayText.textContent = "Tocca il campo o premi un tasto per iniziare.";
    } else if (state === "ready") {
      overlayTitle.textContent = "Partita ripresa";
      overlayText.textContent = goOn;
    } else if (state === "paused") {
      overlayTitle.textContent = "Pausa";
      overlayText.textContent = goOn;
    } else if (state === "over") {
      overlayTitle.textContent = END_TITLES[ended];
      overlayText.textContent = "Inizia una nuova partita con ⊕ in alto.";
    }
    pauseBtn.textContent = state === "playing" ? "Pausa" : state === "paused" || resumed ? "Riprendi" : "Gioca";
    pauseBtn.disabled = state === "over";
  };

  const showMode = () => {
    if (mode === "daily" && day) {
      const best = records.daily[day];
      modeEl.textContent = `Partita del giorno · ${dayLabel(day)}${best ? ` · record di oggi ${fmt(best)}` : ""}`;
    } else if (mode === "lampo") {
      const best = records.lampo[0];
      modeEl.textContent = `Lampo${best ? ` · record ${fmt(best.score)}` : ""}`;
    } else if (isDig(mode)) {
      const best = records[mode][game.depth];
      const record = best ? ` · record ${best.pieces} ${best.pieces === 1 ? "pezzo" : "pezzi"}` : "";
      modeEl.textContent = `${DIG_MODES[mode].name} · ${depthName(game.depth)}${record}`;
    } else modeEl.textContent = "Partita libera";
    // With stone to clear, the pieces used and the rows of stone left take the place of score and rows.
    const dig = isDig(mode);
    scoreLabel.textContent = dig ? "Pezzi" : "Punti";
    linesLabel.textContent = dig ? "Pietra" : "Righe";
    // In "lampo" the clock takes the place of the rows.
    const lampo = mode === "lampo";
    linesStat.hidden = lampo;
    timeStat.hidden = !lampo;
  };

  const showStats = () => {
    const set = (el: HTMLElement, text: string) => {
      if (el.textContent !== text) el.textContent = text;
    };
    const dig = isDig(game.rules);
    set(scoreEl, fmt(dig ? game.usedPieces : game.score));
    set(linesEl, fmt(dig ? game.stoneLeft : game.lines));
    set(levelEl, String(game.level));
    if (game.rules === "lampo") {
      set(timeEl, clock(game.timeMs));
      timeEl.classList.toggle("low", game.timeMs <= LOW_TIME_MS);
    }
    const a = game.active;
    wrap.dataset.col = a ? String(a.c) : "";
    wrap.dataset.row = a ? String(a.r) : "";
    wrap.dataset.rot = a ? String(a.rot) : "";
    // The pieces in play and coming next, for the UI tests.
    wrap.dataset.pieces = [a?.kind ?? "", ...game.preview].join(",");
    // "frana", "sisma": pieces left before the pile pushes, holes of the next row of stone.
    const pile = isPile(game.rules);
    wrap.dataset.pushIn = pile ? String(game.pushIn) : "";
    wrap.dataset.nextHoles = pile ? (game.reserve[0]?.join(",") ?? "") : "";
  };

  let toastTimer = 0;
  /** When the last message appeared (one right after it waits, not to hide it). */
  let toastAt = 0;
  /** A short message over the field; with a second line it stays longer, to be read. */
  const showToast = (text: string, sub?: string) => {
    toastAt = performance.now();
    toast.textContent = text;
    if (sub) {
      const line = document.createElement("span");
      line.className = "sub";
      line.textContent = sub;
      toast.append(line);
    }
    toast.classList.remove("show");
    toast.classList.toggle("long", !!sub);
    void toast.offsetWidth; // restarts the animation
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show"), sub ? 3200 : 1200);
  };

  // --- Game start and end ---
  const begin = (next: Game, nextMode: Mode, nextDay: string | undefined, wasResumed: boolean) => {
    game = next;
    mode = nextMode;
    day = nextDay;
    resumed = wasResumed;
    ended = game.rules === "lampo" && game.timeMs === 0 ? "time" : "field";
    state = game.over ? "over" : "ready";
    wrap.dataset.rules = game.rules;
    keyboard.release();
    renderer.snap(game);
    showMode();
    showStats();
    showState();
  };

  const newGame = (nextMode: Mode, depth?: number) => {
    const inProgress = state !== "over" && game.pieces > 0;
    if (inProgress && !window.confirm("Iniziare una nuova partita? Quella in corso andrà persa.")) return;
    const today = dayKey(new Date());
    begin(
      new Game(nextMode === "daily" ? daySeed(today) : randomSeed(), true, rulesOf(nextMode), depth),
      nextMode,
      nextMode === "daily" ? today : undefined,
      false,
    );
    save();
  };

  /** The line under the title of the end-of-game dialog. */
  const summary = (reason: EndReason): string => {
    if (game.rules === "lampo")
      return `Punti ${fmt(game.score)} · Righe ${fmt(game.lines)} · Durata ${clock(game.elapsedMs, true)}`;
    if (!isDig(game.rules)) return `Punti ${fmt(game.score)} · Righe ${fmt(game.lines)} · Livello ${game.level}`;
    // "frana", "sisma": the pieces given back by the chains, when there are any.
    const given = game.chainRows ? ` (${fmt(game.pieces)} − ${fmt(game.chainRows)} di catena)` : "";
    if (reason === "done") return `Pezzi ${fmt(game.usedPieces)}${given} · Righe ${fmt(game.lines)}`;
    const stone = game.stoneLeft;
    const left = stone === 1 ? "Restava 1 riga di pietra" : `Restavano ${stone} righe di pietra`;
    return `${left} · Pezzi ${fmt(game.usedPieces)}${given}`;
  };

  const finish = (reason: EndReason) => {
    state = "over";
    ended = reason;
    removeKey(GAME_KEY);
    keyboard.release();
    const today = dayKey(new Date());
    let note: string | undefined;
    if (isDig(mode)) {
      if (reason === "done" && addScavo(records, game.depth, game.usedPieces, today, mode))
        note = `Nuovo record (${depthName(game.depth)})!`;
    } else if (mode === "daily" && day) {
      if (game.score > 0 && addDaily(records, day, game.score)) note = "Nuovo record di oggi!";
    } else {
      const rank = addRanked(records, mode === "lampo" ? "lampo" : "best", {
        score: game.score,
        lines: game.lines,
        day: today,
      });
      if (rank === 0) note = "Nuovo record!";
      else if (rank !== undefined) note = `${rank + 1}° posto tra i tuoi record`;
    }
    writeJson(RECORDS_KEY, records);
    $("over-title").textContent = END_TITLES[reason];
    $("over-text").textContent = summary(reason);
    const recordEl = $("over-record");
    recordEl.hidden = !note;
    recordEl.textContent = note ?? "";
    showMode();
    showState();
    overDialog.showModal();
    // Focus on the dialog, not on a button: a Space pressed to drop the last piece must not close it.
    overDialog.focus();
  };

  /** "frana", "sisma": the pieces a chain gives back, "−1 pezzo", "−2 pezzi". */
  const givenBack = (event: { rows: number; chain: boolean }) =>
    isPile(game.rules) && event.chain ? ` −${event.rows} ${event.rows === 1 ? "pezzo" : "pezzi"}` : "";
  const handle = (event: GameEvent) => {
    if (event.type === "clear")
      showToast(
        isDig(game.rules)
          ? `${event.chain ? "Catena · " : ""}${event.name}!${givenBack(event)}`
          : `${event.name}! +${fmt(event.points)}${event.seconds ? ` · +${event.seconds} s` : ""}`,
      );
    else if (event.type === "push") {
      renderer.rise(reduceMotion.matches);
      const busy = performance.now() - toastAt < 700;
      const text = game.rules === "sisma" ? "Scossa!" : "La frana sale";
      window.setTimeout(() => showToast(text), busy ? 700 : 0);
    } else if (event.type === "level")
      window.setTimeout(
        () => showToast(`Livello ${event.level}`, event.pentominoes ? "Arrivano i pezzi da cinque" : undefined),
        700,
      );
    else if (event.type === "over") finish(event.reason);
  };

  // --- Commands ---
  const play = () => {
    if (state !== "ready" && state !== "paused") return;
    state = "playing";
    resumed = false;
    showState();
  };
  const pause = () => {
    if (state !== "playing") return;
    state = "paused";
    keyboard.release();
    game.softDrop(false);
    save();
    showState();
  };
  const actions: KeyActions = {
    playing: () => state === "playing",
    start: play,
    togglePause: () => (state === "playing" ? pause() : play()),
    move: (dx) => game.move(dx),
    rotate: (dir) => game.rotate(dir),
    softDrop: (on) => game.softDrop(on),
    hardDrop: () => game.hardDrop(),
  };
  const keyboard = attachKeyboard(actions);
  attachTouch(wrap, actions, () => renderer.cellSize);

  pauseBtn.addEventListener("click", () => actions.togglePause());
  // On pointerdown, without waiting for the finger to lift: the drop must be immediate. The click
  // only for the keyboard (detail 0), so a tap doesn't drop twice.
  const drop = () => (state === "playing" ? game.hardDrop() : play());
  const dropBtn = $<HTMLButtonElement>("drop");
  dropBtn.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    drop();
  });
  dropBtn.addEventListener("click", (e) => {
    if (e.detail === 0) drop();
  });
  // ⊕ asks which game: classic or "lampo".
  $("new").addEventListener("click", () => {
    pause();
    chooseDialog.returnValue = "";
    chooseDialog.showModal();
  });
  chooseDialog.addEventListener("close", () => {
    const choice = chooseDialog.returnValue;
    if (choice === "free" || choice === "lampo") newGame(choice);
    // "scavo-7", "frana-30", "sisma-40": the mode and its depth.
    const [dig, n] = choice.split("-");
    const depth = Number(n);
    if (dig && isDig(dig) && (DIG_MODES[dig].depths as readonly number[]).includes(depth)) newGame(dig, depth);
  });
  $("daily").addEventListener("click", () => newGame("daily"));
  overDialog.addEventListener("close", () => {
    if (overDialog.returnValue === "new") newGame(mode, game.depth);
  });
  $("records-btn").addEventListener("click", () => {
    pause();
    renderRecords();
    recordsDialog.showModal();
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      pause();
      save();
    }
  });
  window.addEventListener("pagehide", save);

  // --- Records ---
  const renderRecords = () => {
    const body = $("records-body");
    body.replaceChildren();
    const table = (head: string[], rows: string[][]) => {
      const t = document.createElement("table");
      const tr = t.createTHead().insertRow();
      for (const h of head) {
        const th = document.createElement("th");
        th.textContent = h;
        tr.append(th);
      }
      const tb = t.createTBody();
      for (const row of rows) {
        const r = tb.insertRow();
        for (const cell of row) r.insertCell().textContent = cell;
      }
      return t;
    };
    const section = (title: string, content: HTMLElement | string) => {
      const h = document.createElement("h3");
      h.textContent = title;
      body.append(h);
      if (typeof content === "string") {
        const p = document.createElement("p");
        p.className = "empty";
        p.textContent = content;
        body.append(p);
      } else body.append(content);
    };
    section(
      "Partite libere",
      records.best.length
        ? table(
            ["#", "Punti", "Righe", "Giorno"],
            records.best.map((e, i) => [String(i + 1), fmt(e.score), fmt(e.lines), dayLabel(e.day)]),
          )
        : "Nessuna partita finita.",
    );
    section(
      "Lampo",
      records.lampo.length
        ? table(
            ["#", "Punti", "Righe", "Giorno"],
            records.lampo.map((e, i) => [String(i + 1), fmt(e.score), fmt(e.lines), dayLabel(e.day)]),
          )
        : "Nessuna partita lampo finita.",
    );
    for (const key of ["scavo", "frana", "sisma"] as const) {
      const { name, depths } = DIG_MODES[key];
      const done = depths.filter((d) => records[key][d]);
      section(
        `${name} (meno pezzi)`,
        done.length
          ? table(
              ["Livello", "Pezzi", "Giorno"],
              done.map((d) => [depthName(d), fmt(records[key][d]!.pieces), dayLabel(records[key][d]!.day)]),
            )
          : `Nessuna partita ${name.toLowerCase()} completata.`,
      );
    }
    const days = Object.keys(records.daily).sort().reverse().slice(0, 7);
    section(
      "Partite del giorno",
      days.length
        ? table(
            ["Giorno", "Punti"],
            days.map((d) => [dayLabel(d), fmt(records.daily[d]!)]),
          )
        : "Nessuna partita del giorno finita.",
    );
  };

  // --- Startup: the saved game, otherwise a new free one ---
  const saved = readStored(GAME_KEY, parseSavedState);
  if (saved) begin(Game.restore(saved.game), saved.mode, saved.day, true);
  else begin(new Game(randomSeed()), "free", undefined, false);

  // --- Loop ---
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(100, Math.max(0, now - last));
    last = now;
    if (state === "playing") {
      keyboard.update(dt);
      game.tick(dt);
      for (const event of game.drain()) handle(event);
      sinceSave += dt;
      if (state === "playing" && sinceSave >= SAVE_EVERY_MS) save();
    }
    showStats();
    renderer.draw(game, dt, reduceMotion.matches);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}
