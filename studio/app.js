"use strict";

const $ = id => document.getElementById(id);
const engine = (fn, ...args) => JSON.parse(globalThis[fn](...args));
const validate = raw => {
  const result = engine("validate_puzzle", raw);
  if (result.error) throw Error(result.error);
  return result.puzzle;
};
const builtins = builtInCatalog(engine);
const blankMarks = (width, height) => Array(width * height).fill(-1);
const formatTime = ms => {
  const seconds = Math.floor(ms / 1000);
  return Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
};
const dimensions = puzzle => `${puzzle.cols.length} × ${puzzle.rows.length}`;
const statusText = {
  Unique:"Unique solution", Multiple:"Multiple solutions", NoSolution:"No solution",
  Budget:"Search budget reached. Uniqueness is unknown. Try a smaller or simpler pattern."
};
let state = freshState(), route = "", routeVersion = 0, pendingBackup;
let game, drawing, gameGrid, drawGrid, activeSince = null, tool = 1;
let backupRequest = 0, campaignRun = false;

function feedback(id, text, kind = "") {
  const node = $(id);
  node.textContent = text;
  node.classList.toggle("error", kind === "error");
  node.classList.toggle("success", kind === "success");
  if (id === "notice") node.hidden = !text;
}
let currentRaw, goodRaw, saveTimer, dirty = false, storageLocked = false, newerSave = false;
// A read/check/write sequence in localStorage is not atomic across renderers.
let releaseWriter;
const otherWriter = "Another tab has the save open. Close it and reload to save here.";
async function claimWriter() {
  if (releaseWriter) return;
  if (!navigator.locks) return;
  let ready;
  const acquired = new Promise(resolve => { ready = resolve; });
  navigator.locks.request(storageKey,{ifAvailable:true},lock => {
    if (!lock) { ready(); return; }
    return new Promise(release => {
      releaseWriter = () => { releaseWriter = undefined; release(); };
      ready();
    });
  }).catch(error => { console.warn("Studio storage lock unavailable:",error.name); ready(); });
  await acquired;
}
function writerMessage() {
  return navigator.locks ? otherWriter : "This browser cannot safely lock the save. Use a backup file.";
}
function store(next = state, replace = false) {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  try {
    if (!releaseWriter) throw Error(writerMessage());
    if (localStorage.getItem(storageKey) !== currentRaw) {
      throw Error("Another tab changed the saved data. Download any unsaved work, reload, then try again.");
    }
    if (newerSave) throw Error("This save requires a newer Studio. The original data is still intact.");
    if (storageLocked && !replace) throw Error("Saved data is damaged. Restore a valid backup to replace it.");
    const raw = JSON.stringify(next);
    if (new TextEncoder().encode(raw).length > backupLimit) throw Error("The local data limit was reached.");
    if (raw !== currentRaw) {
      if (goodRaw && localStorage.getItem(recoveryKey) !== goodRaw) localStorage.setItem(recoveryKey, goodRaw);
      if (localStorage.getItem(storageKey) !== currentRaw) {
        throw Error("Another tab changed the saved data. Reload before saving.");
      }
      localStorage.setItem(storageKey, raw);
      checkpoint(raw);
    }
    currentRaw = goodRaw = raw;
    storageLocked = dirty = false;
    return true;
  } catch (error) {
    feedback("notice", "Autosave failed. " + error.message + " Download a backup in Settings.", "error");
    return false;
  }
}
function queueSave() {
  if (saveTimer === undefined) saveTimer = setTimeout(() => store(), 900);
  dirty = true;
}
function flushSave() {
  if (dirty) store();
}
async function verifiedLibrary(raw, current = () => true) {
  const next = verifyState(raw, builtins, validate);
  // Completed boards never belong in unfinished games or their undo stacks.
  const puzzles = new Map([...builtins,...next.custom].map(entry => [entry.id, entry.puzzle]));
  for (const progress of [next.progress, next.daily.progress]) {
    for (const [id, saved] of Object.entries(progress)) {
      const puzzle = progress === next.progress ? puzzles.get(id) : dailyEntry(id).puzzle;
      const frames = [packMarks(saved.marks), ...saved.undo, ...saved.redo];
      for (const packed of new Set(frames)) {
        if (packed.includes("0")) continue;
        const derived = engine("derive_grid",puzzle.cols.length,puzzle.rows.length,unpackMarks(packed).join(""));
        if (JSON.stringify(derived.rows) === JSON.stringify(puzzle.rows) &&
            JSON.stringify(derived.cols) === JSON.stringify(puzzle.cols)) {
          throw new InvalidEnvelope("Invalid Studio backup: completed board in unfinished progress.");
        }
      }
    }
  }
  const checked = new Set();
  for (const entry of next.custom) {
    if (!current()) throw Error("Backup verification cancelled.");
    const key = JSON.stringify(entry.puzzle);
    if (checked.has(key)) continue;
    let result;
    try { result = await analyze(entry.puzzle); }
    catch (error) { throw new InvalidEnvelope("Could not verify saved puzzle: " + error.message); }
    if (result.status !== "Unique") throw new InvalidEnvelope(entry.name + ": " + statusText[result.status]);
    checked.add(key);
  }
  return next;
}
async function loadState() {
  try {
    currentRaw = localStorage.getItem(storageKey);
    if (currentRaw !== null) {
      if (currentRaw.length > backupLimit) throw new InvalidEnvelope("Invalid JSON size.");
      const saved = JSON.parse(currentRaw);
      if (Number.isInteger(saved?.version) && saved.version > saveVersion) {
        newerSave = true;
        feedback("notice","This save was created by a newer Studio. Open that version to continue. The original data is still intact.","error");
      } else {
        state = await verifiedLibrary(currentRaw);
        goodRaw = currentRaw;
        if (saved.version !== state.version) queueSave();
      }
    }
  } catch (error) {
    storageLocked = true;
    try {
      const raw = localStorage.getItem(recoveryKey);
      if (error instanceof InvalidEnvelope || error.message.startsWith("Invalid clue:")) throw error;
      state = await verifiedLibrary(raw);
      goodRaw = raw;
      storageLocked = false;
      feedback("notice", "Damaged data detected. Recovered the previous valid autosave.", "error");
      queueSave();
    } catch {
      feedback("notice", (error instanceof InvalidEnvelope || error.message.startsWith("Invalid clue:") ? error.message + " " : "") +
        "Saved data is damaged. It has been preserved. Restore a valid backup in Settings to replace it.", "error");
    }
  }
}

// Propose deterministic rectangular patterns and let MoonBit verify each candidate.
function generateRectangle(width, height, seed, density, level, symmetric = false) {
  let random = seed || 1;
  const outcomes = {};
  let best, distance = Infinity;
  for (let attempt = 1; attempt <= 24; attempt++) {
    const samples = symmetric ? Math.ceil(width / 2) : width;
    const sample = Array.from({length:samples * height}, () => {
      random ^= random << 13;
      random ^= random >>> 17;
      random ^= random << 5;
      return (random >>> 0) % 100 < density ? "1" : "0";
    });
    const bits = Array.from({length:width * height}, (_,i) => {
      const x = i % width;
      return sample[Math.floor(i / width) * samples + (symmetric ? Math.min(x,width-1-x) : x)];
    }).join("");
    const raw = self.derive_grid(width, height, bits);
    const report = JSON.parse(self.analyze_puzzle(raw, false));
    outcomes[report.status] = (outcomes[report.status] ?? 0) + 1;
    if (report.status === "Unique" && (!level || report.difficulty.level === level)) {
      const actual = report.first.reduce((sum, cell) => sum + cell, 0) * 100 / bits.length;
      const gap = Math.abs(actual - density);
      if (!symmetric || gap <= 3) return {puzzle:report.puzzle, attempts:attempt};
      if (gap < distance) { best = report.puzzle; distance = gap; }
    }
  }
  if (best) return {puzzle:best, attempts:24, closest:true};
  return {error:"AttemptLimit", outcomes};
}

let worker;
// WebKit fetches the blob asynchronously after the Worker constructor returns.
let workerURL;
function releaseWorkerURL() {
  if (workerURL) URL.revokeObjectURL(workerURL);
  workerURL = undefined;
}
let jobId = 0;
const jobs = new Map();
function stopWorker(message) {
  if (worker) {
    worker.onerror = worker.onmessage = worker.onmessageerror = null;
    worker.terminate();
  }
  worker = undefined;
  releaseWorkerURL();
  for (const job of jobs.values()) job.fail(Error(message));
  jobs.clear();
}
function compute(fn, ...args) {
  return new Promise((resolve, reject) => {
    if (!worker) {
      const body = "const installMoonPicross = (" + globalThis.installMoonPicross.toString() + ");" + `
        installMoonPicross();
        const generateRectangle = ${generateRectangle.toString()};
        self.generate_rectangle = (...args) => JSON.stringify(generateRectangle(...args));
        self.onmessage = ({data:{id,fn,args}}) => {
          try { self.postMessage({id,result:JSON.parse(self[fn](...args))}); }
          catch (error) { self.postMessage({id,error:error.message}); }
        };
        self.postMessage({ready:true});`;
      workerURL = URL.createObjectURL(new Blob([body], {type:"text/javascript"}));
      try { worker = new Worker(workerURL); }
      catch (error) { releaseWorkerURL(); throw error; }
      worker.onmessage = ({data}) => {
        if (data.ready) { releaseWorkerURL(); return; }
        const job = jobs.get(data.id);
        if (!job) return;
        jobs.delete(data.id);
        if (data.error) job.fail(Error(data.error));
        else job.done(data.result);
      };
      worker.onmessageerror = () => stopWorker("Cannot read the puzzle engine response.");
      worker.onerror = () => stopWorker("The browser could not start the offline puzzle engine.");
    }
    const id = ++jobId;
    const timeout = setTimeout(() => stopWorker("Puzzle calculation timed out. Try a smaller board."), 20000);
    jobs.set(id, {
      done: value => { clearTimeout(timeout); resolve(value); },
      fail: error => { clearTimeout(timeout); reject(error); }
    });
    try { worker.postMessage({id,fn,args}); }
    catch (error) {
      clearTimeout(timeout);
      jobs.delete(id);
      reject(error);
    }
  });
}
async function analyze(puzzle, trace = false) {
  const start = performance.now();
  const result = await compute("analyze_puzzle", JSON.stringify(puzzle), trace);
  if (result.error) throw Error(result.error);
  return {...result, ms: performance.now() - start};
}
function stats(puzzle, report) {
  const groups = [...puzzle.rows, ...puzzle.cols].flat();
  const black = puzzle.rows.flat().reduce((sum, size) => sum + size, 0);
  const density = Math.round(100 * black / (puzzle.rows.length * puzzle.cols.length));
  const structure = `${dimensions(puzzle)} · ${groups.length} clue groups · ${density}% filled`;
  if (!report?.difficulty) return structure;
  const d = report.difficulty;
  return `${structure} · Solver: ${d.level}, ${d.nodes} nodes, ${d.backtracks} backtracks, ${d.rounds} rounds, ${d.candidates} candidates`;
}

function button(text, action) {
  const node = document.createElement("button");
  node.type = "button";
  node.textContent = text;
  node.onclick = action;
  return node;
}
function element(tag, text, className = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}
function download(name, data) {
  downloadJSONText(name, JSON.stringify(data, null, 2));
}
function downloadJSONText(name, text) {
  const url = URL.createObjectURL(new Blob([text], {type:"application/json"}));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function exportPuzzle(entry) {
  const slug = entry.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  download((slug || "moonpicross") + ".json", {
    ...entry.puzzle, name:entry.name, description:entry.description,
    ...(entry.category && entry.category !== "Custom" ? {category:entry.category} : {}),
    ...(entry.difficulty ? {difficulty:entry.difficulty} : {}),
    ...(entry.author !== undefined ? {author:entry.author} : {}),
    ...(entry.tags !== undefined ? {tags:entry.tags} : {})
  });
}
async function readFile(file, limit) {
  if (file.size > limit) throw Error(`File exceeds ${limit / 1024} KiB.`);
  try { return new TextDecoder("utf-8", {fatal:true}).decode(await file.arrayBuffer()); }
  catch { throw Error("File is not valid UTF-8."); }
}

function allPuzzles() { return [...builtins, ...state.custom.map(entry => ({...entry, category:entry.category ?? "Custom", icon:"✎", custom:true}))]; }
function go(page, id) { location.hash = id !== undefined ? page + "/" + id : page; }
function paintLibrary() {
  const query = $("search").value.trim().toLowerCase(), size = $("dimension").value, category = $("category").value;
  const difficulty = $("difficulty-filter").value;
  const knownSizes = ["5 × 5", "10 × 10", "15 × 15", "20 × 20"];
  $("builtins").replaceChildren();
  $("custom").replaceChildren();
  const entries = allPuzzles();
  for (const entry of entries) {
    const dim = dimensions(entry.puzzle);
    const favorite = state.favorites.includes(entry.id);
    if (query && ![entry.name,entry.description,entry.category,...(entry.tags ?? [])].some(v=>v.toLowerCase().includes(query))) continue;
    if (difficulty && (entry.difficulty ?? entry.workload?.split(" · ")[0] ?? "Unrated") !== difficulty) continue;
    if (category && !(category === "Custom" ? entry.custom : entry.category === category)) continue;
    if (size && (size === "other" ? knownSizes.includes(dim) : size !== dim)) continue;
    if ($("favorites-only").checked && !favorite) continue;
    const card = element("article", "", "card");
    card.dataset.id = entry.id;
    const head = element("div", "", "card-head");
    const mark = button(favorite ? "★" : "☆", () => {
      const favorites = favorite ? state.favorites.filter(id => id !== entry.id) : [...state.favorites, entry.id];
      const next = {...state,favorites};
      if (!store(next)) return;
      state = next;
      paintLibrary();
      document.querySelector(`[data-id="${entry.id}"] .card-head button`)?.focus();
    });
    mark.setAttribute("aria-pressed", String(favorite));
    mark.setAttribute("aria-label", `${favorite ? "Unfavorite" : "Favorite"} ${entry.name}`);
    const icon = element("span", entry.icon, "icon");
    icon.setAttribute("aria-hidden", "true");
    head.append(icon, mark);
    const activity = state.progress[entry.id] ? " · In progress" : state.completed.includes(entry.id) ? " · Completed" : "";
    const actions = element("div", "", "toolbar");
    actions.append(button(state.progress[entry.id] ? "Continue" : "Play", () => go("play", entry.id)));
    if (entry.custom) {
      actions.append(button("Share", () => go("share", entry.id)), button("Edit", () => go("create", entry.id)), button("Export", () => exportPuzzle(entry)),
        button("Delete", () => {
          if (!confirm(`Delete “${entry.name}” and its saved progress? Play records will remain.`) || !confirm("Confirm permanent deletion of this custom puzzle.")) return;
          const next = structuredClone(state);
          next.custom = next.custom.filter(puzzle => puzzle.id !== entry.id);
          for (const key of ["favorites", "recent", "completed"]) next[key] = next[key].filter(id => id !== entry.id);
          delete next.progress[entry.id];
          delete next.best[entry.id];
          for (const draft of Object.values(next.drafts)) {
            if (draft.id === entry.id) draft.id = undefined;
          }
          if (!store(next)) return;
          state = next;
          paintLibrary();
        }));
    }
    card.append(head, element("h4", entry.name), element("p", `${dim} · ${entry.category}${activity}`, "meta"),
      ...[entry.workload ?? entry.difficulty, entry.description].filter(Boolean).map(text => element("p", text)), actions);
    if (entry.tags?.length) card.insertBefore(element("p",entry.tags.map(tag=>"#"+tag).join(" "),"meta"),actions);
    $(entry.custom ? "custom" : "builtins").append(card);
  }
  for (const [id, empty] of [["builtins", "No built-in puzzle matches."], ["custom", "No matching custom puzzles."]]) {
    if (!$(id).children.length) $(id).append(element("p", empty));
  }
  const recent = state.recent.slice(0, 6).map(id => {
    const item = document.createElement("li");
    item.append(button(entries.find(entry => entry.id === id).name, () => go("play", id)));
    return item;
  });
  $("recent").replaceChildren(...(recent.length ? recent : [element("li", "No games played yet.")]));
  const last = state.recent.find(id => state.progress[id]);
  $("resume").hidden = !last;
  $("resume").onclick = () => go("play", last);
}

function bindStroke(container, cells, width, controls) {
  let stroke, suppressClick = false;
  const cellIndex = new Map();
  const cancel = () => {
    const previous = stroke;
    stroke = null;
    for (const index of previous?.indices ?? []) cells[index].removeAttribute("data-stroke");
    return previous;
  };
  function sample(index) {
    if (index === undefined || !stroke) return;
    const x = index % width, y = Math.floor(index / width);
    const fromX = stroke.last % width, fromY = Math.floor(stroke.last / width);
    const steps = Math.max(1, Math.abs(x-fromX), Math.abs(y-fromY));
    for (let step=0; step<=steps; step++) {
      const col = Math.round(fromX + (x-fromX)*step/steps);
      const row = Math.round(fromY + (y-fromY)*step/steps);
      const cell = row*width + col;
      stroke.indices.add(cell);
      cells[cell].dataset.stroke = String(stroke.value);
    }
    stroke.last = index;
  }
  container.onpointerdown = event => {
    if (stroke) return;
    suppressClick = false;
    const index = cellIndex.get(event.target.closest(".cell"));
    const direct = event.pointerType !== "touch" || controls.touch.checked;
    if (!direct || !event.isPrimary || ![0,2].includes(event.button) || index === undefined) return;
    const value = controls.value(index, event.button === 2 ? 0 : null);
    if (value === undefined) return;
    event.preventDefault();
    cells[index].focus({preventScroll:true});
    stroke = {pointer:event.pointerId,last:index,indices:new Set(),value};
    suppressClick = true;
    container.setPointerCapture(event.pointerId);
    sample(index);
  };
  container.onpointermove = event => {
    if (stroke?.pointer === event.pointerId) {
      sample(cellIndex.get(document.elementFromPoint(event.clientX,event.clientY)?.closest(".cell")));
    }
  };
  container.onpointerup = event => {
    if (stroke?.pointer !== event.pointerId) return;
    container.onpointermove(event);
    const ended = cancel();
    controls.commit([...ended.indices],ended.value);
  };
  container.onpointercancel = event => {
    if (stroke?.pointer === event.pointerId) cancel();
  };
  container.onlostpointercapture = event => {
    // Mouse pointers reuse their ID. A delayed loss from an earlier stroke can arrive after recapture.
    if (stroke?.pointer === event.pointerId && !container.hasPointerCapture(event.pointerId)) cancel();
  };
  container.oncontextmenu = event => event.preventDefault();
  container.onclick = event => {
    if (suppressClick && event.detail > 0) event.preventDefault();
    suppressClick = false;
  };
  return {
    register: (node,index) => cellIndex.set(node,index),
    handlesTouch: () => controls.touch.checked,
    handledClick: event => suppressClick && event.detail > 0
  };
}

function grid(container, width, height, clues, onMark, strokeControls) {
  container.replaceChildren();
  container.style.gridTemplateColumns = (clues ? "max-content " : "") + `repeat(${width},var(--cell))`;
  const cells = [], rowLabels = [], colLabels = [];
  const stroke = strokeControls ? bindStroke(container,cells,width,strokeControls) : null;
  function clue(line, kind) {
    const span = element("span", line.length ? line.join(kind === "row" ? " " : "\n") : "0", "clue " + kind);
    container.append(span);
    return span;
  }
  if (clues) {
    container.append(element("span", "", "clue"));
    clues.cols.forEach(line => colLabels.push(clue(line, "column")));
  }
  function highlight(index) {
    rowLabels.forEach((node, i) => node.classList.toggle("active-line", i === Math.floor(index / width)));
    colLabels.forEach((node, i) => node.classList.toggle("active-line", i === index % width));
  }
  let tabStop=0;
  function focus(index) { cells[index]?.focus(); }
  for (let row = 0; row < height; row++) {
    if (clues) rowLabels.push(clue(clues.rows[row], "row"));
    for (let col = 0; col < width; col++) {
      const index = row * width + col;
      const node = onMark ? button("", () => onMark(index, null)) : element("span", "");
      node.className = "cell" + ((row + 1) % 5 ? "" : " major-row") + ((col + 1) % 5 ? "" : " major-col");
      if (onMark) {
        let press, longPress = false;
        function cancelPress() { clearTimeout(press?.timer); press = null; }
        node.onpointerdown = event => {
          cancelPress();
          longPress = false;
          if (event.pointerType !== "touch" || stroke?.handlesTouch()) return;
          const {clientX:x, clientY:y} = event;
          const epoch = routeVersion;
          press = {x,y,timer:setTimeout(() => {
            if (!node.isConnected || routeVersion !== epoch || document.hidden) return;
            longPress = true;
            onMark(index, 0);
          }, 420)};
        };
        node.onpointermove = event => {
          if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 8) cancelPress();
        };
        node.onpointercancel = node.onpointerup = cancelPress;
        node.onclick = event => {
          if (stroke?.handledClick(event)) return;
          if (longPress && event.detail > 0) {
            longPress = false;
            return;
          }
          onMark(index, null);
        };
        node.tabIndex = index ? -1 : 0;
        node.onfocus = () => {
          if (index !== tabStop) {
            cells[tabStop].tabIndex = -1;
            node.tabIndex = 0;
            tabStop = index;
          }
          highlight(index);
        };
        node.onpointerenter = () => highlight(index);
        node.oncontextmenu = event => {
          event.preventDefault();
          if (press || longPress || (strokeControls && event.isTrusted && event.button === 2)) return;
          if (event.pointerType !== "touch" && !event.sourceCapabilities?.firesTouchEvents) onMark(index, 0);
        };
        node.onkeydown = event => {
          const move = {ArrowLeft:col > 0 ? -1 : 0, ArrowRight:col < width - 1 ? 1 : 0,
            ArrowUp:-width, ArrowDown:width};
          if (Object.hasOwn(move, event.key)) {
            event.preventDefault();
            focus(index + move[event.key]);
          } else if (event.key.toLowerCase() === "x") {
            event.preventDefault();
            onMark(index, 0);
          }
        };
      }
      stroke?.register(node,index);
      cells.push(node);
      container.append(node);
    }
  }
  return {cells,rowLabels,colLabels,width,height,focus};
}
function paintGrid(board, marks, expected, flagged = -1, hinted = -1, reveal = false) {
  for (const [i, cell] of board.cells.entries()) {
    const mark = marks[i];
    cell.classList.toggle("black", mark === 1);
    cell.classList.toggle("white", mark === 0);
    cell.classList.toggle("wrong", i === flagged || (reveal && mark !== -1 && mark !== expected[i]));
    cell.classList.toggle("hinted", i === hinted);
    cell.textContent = mark === 0 ? "×" : "";
    cell.setAttribute("aria-label", `Row ${Math.floor(i / board.width) + 1}, column ${i % board.width + 1}, ${["unmarked","empty","filled"][mark + 1]}`);
  }
  if (expected) {
    const blackMatch = i => (marks[i] === 1) === (expected[i] === 1);
    board.rowLabels.forEach((label, y) => label.classList.toggle("satisfied",
      Array.from({length:board.width}, (_, x) => blackMatch(y * board.width + x)).every(Boolean)));
    board.colLabels.forEach((label, x) => label.classList.toggle("satisfied",
      Array.from({length:board.height}, (_, y) => blackMatch(y * board.width + x)).every(Boolean)));
  }
}
function remember(stack, marks) {
  if (stack.length === historyLimit) stack.shift();
  stack.push(marks);
}
function restoreHistory(model, redo) {
  const from = redo ? model.redo : model.undo;
  if (!from.length) return false;
  remember(redo ? model.undo : model.redo, model.marks);
  model.marks = from.pop();
  return true;
}

function elapsed() {
  return Math.min(maxTime, (game?.elapsed ?? 0) + (activeSince === null ? 0 : performance.now() - activeSince));
}
function syncClock() {
  if (game && route === "play") $("clock").textContent = formatTime(elapsed());
}
function pause() {
  if (activeSince !== null) game.elapsed = Math.round(elapsed());
  activeSince = null;
}
function resume() {
  if (game && !game.done && !game.paused && !game.preview && !document.hidden && route === "play" && activeSince === null) {
    activeSince = performance.now();
  }
}
function saveProgress() {
  if (!game || game.done) return;
  const {entry, marks, errors, hints, undos} = game;
  const progress = entry.daily ? state.daily.progress : state.progress;
  progress[entry.id] = {marks, errors, hints, undos, elapsed:Math.round(elapsed()), paused:game.paused, ...packHistory(game)};
  store();
}
function newProgress(length) {
  return {paused:false, marks:Array(length).fill(-1), elapsed:0, errors:0, hints:0, undos:0};
}
function resetGame(entry, solution, saved) {
  game = {revision:0, entry, solution, ...(saved ?? newProgress(solution.length)),
    ...(saved ? unpackHistory(saved) : {undo:[],redo:[]}), flag:-1, hinted:-1, reveal:false, preview:null, analysis:null, done:false};
  $("trace").open = false;
  $("trace").hidden = true;
  $("steps").replaceChildren();
  $("metrics").textContent = stats(entry.puzzle);
  gameGrid = grid($("board"), entry.puzzle.cols.length, entry.puzzle.rows.length, entry.puzzle, playMark, {touch:$("play-drag"),value:playValue,commit:markMany});
  resume();
  renderGame();
  completeGame();
}
function scoreSummary(score) {
  return formatTime(score.elapsed) + " · " + score.errors + " errors · " + score.hints + " hints · " + score.undos + " undos";
}
function renderGame() {
  $("finish-summary").hidden = !game.done;
  const best = game.entry.daily ? state.daily.records[game.entry.id]?.best : state.best[game.entry.id];
  $("best-score").textContent = best ? "Best time: " + scoreSummary(best) : "No personal best yet.";
  $("open-result").hidden = !game.done;
  const {entry,marks,solution,flag,hinted,reveal,preview,done,undo,redo,errors,hints,undos} = game;
  const paused = game.paused;
  $("pause-game").textContent = paused ? "Continue" : "Pause";
  $("pause-game").disabled = done || Boolean(preview);
  $("paused-cover").hidden = !paused;
  $("board-shell").hidden = paused;
  paintGrid(gameGrid, preview ?? marks, preview ? undefined : solution,
    preview || !state.settings.errors ? -1 : flag, preview ? -1 : hinted, !preview && reveal);
  if (preview) {
    for (const label of [...gameGrid.rowLabels, ...gameGrid.colLabels]) label.classList.remove("satisfied");
  }
  $("fill-mode").setAttribute("aria-pressed", String(tool === 1));
  $("cross-mode").setAttribute("aria-pressed", String(tool === 0));
  $("undo").disabled = done || paused || Boolean(preview) || !undo.length;
  $("redo").disabled = done || paused || Boolean(preview) || !redo.length;
  $("hint").disabled = $("check").disabled = done || paused || Boolean(preview);
  $("reset").disabled = $("solve").disabled = $("save").disabled = false;
  $("solve").disabled = paused || Boolean(game.entry.daily);
  $("solve").textContent = preview ? "Return to game" : "Analyze and preview solution";
  $("game-tallies").replaceChildren(...Object.entries({Errors:state.settings.errors || done ? errors : "Hidden",Hints:hints,Undos:undos}).flatMap(
    ([name, count]) => [element("dt", name), element("dd", String(count))]));
  $("game-info").textContent = stats(entry.puzzle);
  syncClock();
}
function completeGame() {
  if (game.done || !game.marks.every((value, i) => value === game.solution[i])) return false;
  pause();
  game.done = true;
  const {entry, elapsed, errors, hints, undos} = game;
  if (entry.daily) {
    recordDaily({elapsed,errors,hints,undos},entry.id);
    return true;
  }
  delete state.progress[entry.id];
  const first = !state.completed.includes(entry.id);
  if (first) state.completed.push(entry.id);
  state.records.push({id:entry.id, name:entry.name, width:entry.puzzle.cols.length, height:entry.puzzle.rows.length,
    elapsed, errors, hints, undos, first, completedAt:Date.now()});
  const score = {elapsed,errors,hints,undos};
  const personalBest = isBetterScore(score,state.best[entry.id]);
  if (personalBest) state.best[entry.id] = score;
  $("finish-summary").textContent = scoreSummary(score) + (personalBest ? " · Personal best" : "");
  recordJourney(state.journey,state.records.at(-1),builtins);
  if (campaignRun) saveLevel(state.records.at(-1));
  if (state.records.length > recordLimit) state.records.shift();
  const saved = store();
  renderGame();
  feedback("status", saved ? `Puzzle completed in ${formatTime(elapsed)}!` :
    "Puzzle completed in this session. The score could not be saved. Download a backup.", saved ? "success" : "error");
  $("open-result").onclick = () => go("result", state.records.length - 1);
  return true;
}
function markMany(indices, value, hint = false) {
  if (!game || game.done || game.paused || game.preview) return;
  const changed = indices.filter(index => game.marks[index] !== value);
  if (!changed.length) return;
  game.revision++;
  remember(game.undo, game.marks);
  game.redo = [];
  game.marks = game.marks.slice();
  game.flag = game.hinted = -1;
  for (const index of changed) {
    game.marks[index] = value;
    if (!hint && value !== -1 && value !== game.solution[index]) {
      game.errors = addTally(game.errors);
      game.flag = index;
    }
  }
  const wrong = game.flag !== -1;
  if (hint) { game.hints = addTally(game.hints); game.hinted = changed[0]; }
  renderGame();
  if (completeGame()) return;
  feedback("status", wrong && state.settings.errors ? "That mark conflicts with the solution." : hint ? "One cell revealed. The highlighted cell now matches the solution." : "", wrong && state.settings.errors ? "error" : "");
  saveProgress();
}
function playValue(index, force) {
  if (!game || game.done || game.paused || game.preview) return;
  const mark = force ?? tool;
  return game.marks[index] === mark ? -1 : mark;
}
function playMark(index,force) { markMany([index],playValue(index,force)); }
async function startGame(entry, epoch) {
  $("board").replaceChildren();
  for (const id of ["pause-game","finish-summary","paused-cover","open-result"]) $(id).hidden = true;
  $("board-shell").hidden = false;
  $("game-title").textContent = entry.name;
  const back=document.querySelector("#play-page .back");
  back.href=entry.daily ? "#daily/"+entry.id : "#library";
  back.textContent=entry.daily ? "← Daily challenge" : "← Library";
  $("game-info").textContent = stats(entry.puzzle);
  $("game-tallies").replaceChildren();
  $("clock").textContent = "0:00";
  $("metrics").textContent = "";
  $("steps").replaceChildren();
  for (const id of ["reset","undo","redo","hint","check","solve","save"]) $(id).disabled = true;
  feedback("status", "Checking the puzzle…");
  try {
    const report = await analyze(entry.puzzle);
    if (epoch !== routeVersion) return;
    if (report.status !== "Unique") throw Error(statusText[report.status] ?? report.status);
    feedback("status", "");
    if (!entry.daily) state.recent = [entry.id, ...state.recent.filter(id => id !== entry.id)];
    $("pause-game").hidden = false;
    resetGame(entry, report.first, (entry.daily ? state.daily.progress : state.progress)[entry.id]);
    $("metrics").textContent = stats(entry.puzzle, report);
    saveProgress();
  } catch (error) {
    if (epoch === routeVersion) feedback("status", error.message, "error");
  }
}
function gameHistory(redo) {
  if (!game || game.done || game.paused || game.preview || !restoreHistory(game, redo)) return;
  game.revision++;
  if (!redo) game.undos = addTally(game.undos);
  game.flag = game.hinted = -1;
  renderGame();
  feedback("status", redo ? "Move redone." : "Move undone.");
  if (!completeGame()) saveProgress();
}
$("pause-game").onclick = () => {
  if (!game || game.done || game.preview) return;
  if (!game.paused) pause();
  game.revision++;
  game.paused = !game.paused;
  resume();
  saveProgress();
  flushSave();
  renderGame();
  feedback("status", game.paused ? "Timer stopped." : "Game resumed.");
};
$("undo").onclick = () => gameHistory(false);
$("redo").onclick = () => gameHistory(true);
$("hint").onclick = async () => {
  if (!game || game.done || game.paused || game.preview) return;
  const current=game, rev=game.revision, epoch=routeVersion;
  const active=()=>game===current && epoch===routeVersion && rev===game.revision && !game.paused && !game.preview && !game.done;
  const marks=game.marks.map(x=>x===-1?"?":x).join("");
  try {
    const answer=await compute("partial_puzzle",JSON.stringify(current.entry.puzzle),marks,true);
    if (!active()) return;
    if (answer.error) throw Error(answer.error);
    let index, value, reason;
    if (answer.status==="Forced") {
      const step=answer.step, row=step.kind==="row";
      const line=step.line-(row?0:game.entry.puzzle.rows.length)+1;
      index=step.indices[0]; value=step.values[0];
      reason="Logic hint: "+(row?"row ":"column ")+line+" · all "+step.candidates+
        " matching patterns require "+(value?"black":"white")+" here.";
    } else if (answer.status==="Contradiction") {
      index=game.marks.findIndex((x,i)=>x!==-1 && x!==game.solution[i]);
      if (index<0) throw Error("Contradictory board. Undo a mark.");
      value=game.solution[index];
      reason="One cell revealed. Contradiction: corrected from the answer key.";
    } else if (answer.status==="NeedSearch") {
      if (!confirm("No forced line move. Search is needed. Reveal one cell from the answer key?") || !active()) return;
      index=game.marks.indexOf(-1); value=game.solution[index];
      reason="One cell revealed from the answer key (no line deduction).";
    } else {
      feedback("status", answer.status==="Budget"?"Hint budget reached. No change.":answer.status);
      return;
    }
    markMany([index],value,true);
    if (!current.done) feedback("status",reason);
    gameGrid.focus(index);
  } catch (error) {
    if (active()) feedback("status",error.message,"error");
  }
};
$("check").onclick = () => {
  if (!game) return;
  game.reveal = true;
  renderGame();
  const count = game.marks.filter((value, i) => value !== -1 && value !== game.solution[i]).length;
  feedback("status", count ? `${count} conflicting marks.` : "All current marks agree with the solution.");
};
$("reset").onclick = () => {
  if (!game || !confirm("Restart this game and clear its current progress?")) return;
  pause();
  resetGame(game.entry, game.solution);
  feedback("status", "Game restarted.");
  saveProgress();
};
$("fill-mode").onclick = () => { tool = 1; if (game) renderGame(); };
$("cross-mode").onclick = () => { tool = 0; if (game) renderGame(); };
$("save").onclick = () => { if (game) exportPuzzle(game.entry); };
function renderTrace(position) {
  const {steps, first} = game.analysis;
  const answer = position === null;
  const index = position ?? 0;
  const branches = [];
  // Replay only emitted events. Each DFS branch carries the parent board it must restore.
  let board = blankMarks(gameGrid.width,gameGrid.height);
  for (const step of steps.slice(0,index)) {
    if (step.kind === "backtrack") {
      board = branches.pop();
    } else {
      if (step.kind === "branch") branches.push(board.slice());
      step.indices.forEach((cell,i) => { board[cell] = step.values[i]; });
    }
  }
  const step = steps[index-1];
  game.tracePosition = index;
  game.preview = (answer || step?.kind === "finish" && game.analysis.status === "Unique") && first.length ? first : board;
  renderGame();
  const affected = new Set(step?.indices ?? []);
  gameGrid.cells.forEach((cell,i) => cell.classList.toggle("trace-cell", !answer && affected.has(i)));
  const width = gameGrid.width, height = gameGrid.height;
  const line = step && (step.line < height ? "row " + (step.line+1) : "column " + (step.line-height+1));
  const cell = i => "R" + (Math.floor(i/width)+1) + "C" + (i%width+1);
  const descriptions = step && {
    finish: "Search finished. " + statusText[game.analysis.status] + " · Solutions found: " + step.candidates + ".",
    row: `Constraint propagation on ${line}: ${step.candidates} compatible patterns.`,
    column: `Constraint propagation on ${line}: ${step.candidates} compatible patterns.`,
    contradiction: `Contradiction on ${line}: no compatible pattern remains.`,
    branch: `DFS branch: try ${step.values[0] ? "filled" : "empty"} at ${cell(step.indices[0])}.`,
    backtrack: `DFS backtrack: restore the board before trying ${cell(step.indices[0])}.`,
  };
  const markChanges = step && (step.kind === "row" || step.kind === "column") ?
    " " + step.indices.map((i,j) => `${cell(i)} ${step.values[j] ? "filled" : "empty"}`).join(", ") + "." : "";
  $("steps").textContent = answer ? "Answer preview. Move to the next step to replay the search." : step ?
    `Step ${index} of ${steps.length} · Depth ${step.depth} · ${descriptions[step.kind]}${markChanges}` :
    `Step 0 of ${steps.length} · All cells are unknown before the search.`;
  $("trace-position").max = steps.length;
  $("trace-position").value = index;
  $("trace-position").disabled = !steps.length;
  $("trace-prev").disabled = !index;
  $("trace-next").disabled = index === steps.length;
  $("trace-answer").disabled = answer || !first.length;
}

$("trace-prev").onclick = () => renderTrace(game.tracePosition-1);
$("trace-next").onclick = () => renderTrace(game.tracePosition+1);
$("trace-position").oninput = () => renderTrace(Number($("trace-position").value));
$("trace-answer").onclick = () => renderTrace(null);

$("solve").onclick = async () => {
  if (!game) return;
  if (game.preview) {
    game.preview = game.analysis = null;
    $("trace").hidden = true;
    $("trace").open = false;
    gameGrid.cells.forEach(cell => cell.classList.remove("trace-cell"));
    feedback("status", game.done ? "Puzzle completed." : "Back to your board.");
    resume();
    renderGame();
    return;
  }
  const current = game, revision = ++game.revision;
  $("solve").disabled = true;
  feedback("status", "Building a solver trace…");
  try {
    const report = await analyze(current.entry.puzzle, true);
    if (game !== current || game.revision !== revision || game.paused) return;
    pause();
    game.analysis = report;
    renderTrace(report.first.length ? null : 0);
    $("trace").hidden = false;
    $("trace").open = true;
    $("trace-limit").hidden = !report.trace_truncated;
    $("metrics").textContent = stats(game.entry.puzzle, report);
    feedback("status", (report.first.length ? "Solution preview. " : "") +
      (statusText[report.status] ?? report.status) + " · Your marks and result are unchanged.");
  } catch (error) {
    if (game === current && game.revision === revision) {
      game.preview = game.analysis = null;
      $("trace").hidden = true;
      resume();
      renderGame();
      feedback("status", error.message, "error");
    }
  }
};

function setDrawing(width, height, entry, solution, key, history = {undo:[], redo:[]}) {
  drawing = {width,height,id:entry?.id,extras:puzzleExtras(entry),key,marks:solution ?? blankMarks(width,height),...history,
    report:null,puzzle:null,revision:0,busy:false};
  $("width").value = width;
  $("height").value = height;
  putText("puzzle-name",entry?.name ?? "");
  putText("description",entry?.description ?? "");
  const value = (index,force) => force === 0 || $("draw-erase").checked || drawing.marks[index] === 1 ? -1 : 1;
  const commit = (indices,mark) => {
    const next = drawing.marks.slice();
    for (const index of indices) next[index] = mark;
    changeDrawing(next);
  };
  drawGrid = grid($("drawing"),width,height,null,(index,force)=>commit([index],value(index,force)),
    {touch:$("draw-drag"),value,commit});
  invalidateDrawing();
  feedback("create-status", "Fill the canvas, then preview the clues.");
}
function changeDrawing(next) {
  if (next.every((value,index)=>value === drawing.marks[index])) return;
  remember(drawing.undo,drawing.marks);
  drawing.redo = [];
  const hadPreview = Boolean(drawing.puzzle);
  drawing.marks = next;
  invalidateDrawing();
  if (hadPreview) previewDrawing();
  captureDraft();
}
for (const [id, board] of [["play-drag","board"],["draw-drag","drawing"]]) {
  $(id).onchange = () => $(board).classList.toggle("touch-draw",$(id).checked);
}
$("draw-transform").onchange = event => {
  const action = event.target.value;
  event.target.value = "";
  const {width,height,marks} = drawing;
  const transforms = {
    mirror: i => marks[Math.floor(i/width)*width + width-1-i%width],
    rotate: i => marks[width*height-1-i],
    invert: i => marks[i] === 1 ? -1 : 1,
    clear: () => -1
  };
  if (Object.hasOwn(transforms,action)) changeDrawing(marks.map((_,i)=>transforms[action](i)));
};

function copyDrawing(width,height,resize) {
  if (Object.keys(state.drafts).length + (drawing.key ? 1 : 2) > draftLimit) {
    feedback("create-status","Clear a draft before creating another copy.","error");
    return;
  }
  captureDraft();
  const entry = {...drawing.extras,name:(( readText("puzzle-name") || "Untitled").slice(0,73)+" (copy)"),
    description:readText("description")};
  const {width:oldWidth,height:oldHeight,marks} = drawing;
  const next = Array.from({length:width*height},(_,i)=>{
    const row=Math.floor(i/width), col=i%width;
    return row<oldHeight && col<oldWidth ? marks[row*oldWidth+col] : -1;
  });
  setDrawing(width,height,entry,next);
  previewDrawing();
  captureDraft();
  feedback("create-status",resize ? "Resized copy saved as a draft. The original is preserved." : "A separate draft copy is ready.");
}
$("draw-copy").onclick = () => copyDrawing(drawing.width,drawing.height,false);
$("draw-resize").onclick = () => {
  const width=exactInputInteger($("width").value), height=exactInputInteger($("height").value);
  if (![width,height].every(n=>Number.isInteger(n) && n>=1 && n<=30)) {
    feedback("create-status","Choose dimensions from 1 to 30.","error");
    return;
  }
  copyDrawing(width,height,true);
};

function listDrafts() {
  const options = Object.entries(state.drafts).reverse().map(([key,draft]) => {
    const option = element("option", draft.name || "Untitled draft");
    option.value = key;
    return option;
  });
  $("drafts").replaceChildren(element("option", "Choose a draft"), ...options);
  $("drafts").options[0].value = "";
  $("drafts").value = drawing?.key ?? "";
  $("discard-draft").disabled = !drawing?.key;
}
function captureDraft() {
  const {width,height,id,marks,puzzle} = drawing;
  if (!drawing.key && Object.keys(state.drafts).length >= draftLimit) {
    feedback("notice", "Draft limit reached. Clear a saved draft before autosaving this canvas.", "error");
    return;
  }
  drawing.key ??= crypto.randomUUID();
  delete state.drafts[drawing.key];
  state.drafts[drawing.key] = {width,height,id,...drawing.extras,marks:packMarks(marks),preview:Boolean(puzzle),
    name:readText("puzzle-name"),description:readText("description"),...packHistory(drawing)};
  listDrafts();
  store();
}
function restoreDraft(key) {
  const draft = state.drafts[key];
  if (!draft) return;
  setDrawing(draft.width, draft.height, draft, unpackMarks(draft.marks), key, unpackHistory(draft));
  if (draft.preview) previewDrawing();
  feedback("create-status", "Draft restored. Check uniqueness again to save.", "success");
  if (Object.keys(state.drafts).at(-1) !== key) {
    delete state.drafts[key];
    state.drafts[key] = draft;
    queueSave();
  }
  listDrafts();
}
$("drafts").onchange = () => restoreDraft($("drafts").value);
$("discard-draft").onclick = () => {
  if (!drawing.key || !confirm("Permanently clear this saved draft?")) return;
  const {id, key} = drawing;
  const next = {...state,drafts:{...state.drafts}};
  delete next.drafts[key];
  if (!store(next)) return;
  state = next;
  setDrawing(5, 5);
  if (id) {
    const entry = state.custom.find(item => item.id === id);
    const current = drawing, revision = drawing.revision, epoch = routeVersion;
    const valid = () => current === drawing && revision === drawing.revision && epoch === routeVersion;
    if (entry) populateEditor(entry, valid, false).catch(error => {
      if (valid()) feedback("create-status", error.message, "error");
    });
  }
  listDrafts();
};
for (const id of ["puzzle-name","description"]) $(id).oninput = () => {
  originalText.delete($(id));
  drawing.revision++;
  if (drawing.busy) feedback("create-status", "Edit kept. Previous calculation cancelled.");
  drawing.busy = false;
  drawing.savedId = null;
  drawControls();
  captureDraft();
};

function drawControls() {
  $("draw-undo").disabled = !drawing.undo.length;
  $("draw-redo").disabled = !drawing.redo.length;
  $("save-custom").disabled = drawing.busy || drawing.report?.status !== "Unique";
  $("draw-play").hidden = $("draw-share").hidden = !drawing.savedId;
  $("export-custom").disabled = drawing.busy || !drawing.puzzle;
  $("verify").disabled = drawing.busy;
  $("generate").disabled = drawing.busy;
}
function invalidateDrawing() {
  drawing.revision++;
  drawing.savedId = null;
  drawing.report = drawing.puzzle = null;
  drawing.busy = false;
  $("preview-section").hidden = true;
  $("create-metrics").textContent = "";
  feedback("create-status", "");
  paintGrid(drawGrid, drawing.marks);
  drawControls();
}
function previewDrawing() {
  const {width,height,marks} = drawing;
  const result = engine("derive_grid", width, height, marks.map(v => v === 1 ? "1" : "0").join(""));
  if (result.error) throw Error(result.error);
  drawing.puzzle = result;
  grid($("preview"), width, height, result, null);
  $("preview-section").hidden = false;
  $("create-metrics").textContent = stats(result);
  drawControls();
  return result;
}
function showDrawingReport(report) {
  drawing.report = report;
  drawControls();
  $("create-metrics").textContent = stats(drawing.puzzle, report);
  feedback("create-status", statusText[report.status] ?? report.status,
    report.status === "Unique" ? "success" : "error");
}
$("edit").onclick = () => {
  const width = exactInputInteger($("width").value), height = exactInputInteger($("height").value);
  if (![width,height].every(value => Number.isInteger(value) && value >= 1 && value <= 30)) {
    feedback("create-status", "Choose whole dimensions between 1 and 30.", "error");
    return;
  }
  setDrawing(width, height);
  captureDraft();
};
for (const [id, redo] of [["draw-undo",false],["draw-redo",true]]) {
  $(id).onclick = () => {
    if (!restoreHistory(drawing, redo)) return;
    const preview = Boolean(drawing.puzzle);
    invalidateDrawing();
    if (preview) previewDrawing();
    captureDraft();
  };
}
$("derive").onclick = () => {
  try {
    previewDrawing();
    captureDraft();
    feedback("create-status", "Clues are ready. Check uniqueness before saving.");
  } catch (error) { feedback("create-status", error.message, "error"); }
};
$("verify").onclick = async () => {
  const current = drawing, revision = ++drawing.revision, epoch = routeVersion;
  const valid = () => drawing === current && current.revision === revision && epoch === routeVersion;
  try {
    const puzzle = previewDrawing();
    captureDraft();
    current.busy = true;
    drawControls();
    feedback("create-status", "Checking uniqueness…");
    const result = await analyze(puzzle);
    if (valid()) showDrawingReport(result);
  } catch (error) {
    if (valid()) feedback("create-status", error.message, "error");
  } finally {
    if (valid()) { current.busy = false; drawControls(); }
  }
};
function draftEntry() {
  return {id:drawing.id, ...drawing.extras,
    ...(drawing.extras.source === "image" ? {pattern:packMarks(drawing.marks.map(bit=>Number(bit===1)))} : {}), name:readText("puzzle-name").trim() ? readText("puzzle-name") : "Untitled puzzle",
    description:readText("description"), puzzle:drawing.puzzle};
}
$("export-custom").onclick = () => exportPuzzle(draftEntry());
$("save-custom").onclick = () => {
  if (drawing.report?.status !== "Unique") return;
  const entry = draftEntry();
  const old = state.custom.find(item => item.id === entry.id);
  const next = structuredClone(state);
  if (!old && state.custom.length >= puzzleLimit) {
    feedback("create-status", "The custom library is full. Export and remove a puzzle first.", "error");
    return;
  }
  entry.id ??= "custom-" + crypto.randomUUID();
  if (old && JSON.stringify(old.puzzle) !== JSON.stringify(entry.puzzle)) {
    if (state.progress[entry.id] && !confirm("Changing the clues clears saved progress for this puzzle. Continue?")) return;
    delete next.progress[entry.id];
    delete next.best[entry.id];
  }
  const duplicate = state.custom.find(item=>item.id!==entry.id &&
    JSON.stringify(item.puzzle)===JSON.stringify(entry.puzzle));
  next.custom = [...next.custom.filter(item=>item.id!==entry.id),entry];
  recordCreation(next.journey,entry.id,entry.source==="image");
  if (next.drafts[drawing.key]) Object.assign(next.drafts[drawing.key],
    {id:entry.id,name:entry.name,description:entry.description});
  if (store(next)) {
    state=next;
    drawing.id=entry.id;
    drawing.savedId = entry.id;
    listDrafts();
    drawControls();
    feedback("create-status", `Saved “${entry.name}” in My puzzles.` +
      (duplicate ? ` Shares the same clues as “${duplicate.name}”.` : ""), "success");
  }
};

$("draw-play").onclick = () => { if (drawing.savedId) go("play",drawing.savedId); };
$("draw-share").onclick = () => { if (drawing.savedId) go("share",drawing.savedId); };

function metadata(source) {
  const input = JSON.parse(source);
  const name = input.name === undefined ? "Imported puzzle" : input.name;
  const description = input.description === undefined ? "" : input.description;
  if (typeof name !== "string" || name.length > 80 || typeof description !== "string" || description.length > 500) {
    throw Error("Invalid puzzle name or description.");
  }
  return {name:name.trim() ? name : "Imported puzzle", description, ...puzzleExtras(input,false)};
}
async function populateEditor(entry, isCurrent, autosave = true) {
  const report = await analyze(entry.puzzle);
  if (!isCurrent()) return;
  if (!report.first.length) throw Error(statusText[report.status] ?? report.status);
  setDrawing(entry.puzzle.cols.length, entry.puzzle.rows.length, entry, report.first);
  const derived = previewDrawing();
  if (JSON.stringify(derived) !== JSON.stringify(entry.puzzle)) throw Error("The drawing does not reproduce the imported clues.");
  showDrawingReport(report);
  if (autosave) captureDraft();
  return true;
}
$("load").onchange = async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file) return;
  const current = drawing, revision = ++current.revision, epoch = routeVersion;
  const valid = () => current === drawing && revision === drawing.revision && epoch === routeVersion;
  current.busy = false;
  drawControls();
  feedback("create-status", "Validating puzzle file…");
  try {
    const raw = await readFile(file, 32768);
    const puzzle = validate(raw);
    if (valid()) await populateEditor({...metadata(raw), puzzle}, valid);
  } catch (error) {
    if (valid()) feedback("create-status", error.message, "error");
  }
};
$("generate").onclick = async () => {
  const width = exactInputInteger($("size").value), height = exactInputInteger($("gen-height").value || $("size").value);
  const seed = exactInputInteger($("seed").value), density = exactInputInteger($("density").value);
  if (![width,height].every(n => Number.isInteger(n) && n >= 5 && n <= 20) ||
      !Number.isInteger(density) || density < 20 || density > 75 ||
      !Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
    feedback("create-status", "Use dimensions 5–20, density 20–75%, and an unsigned 32-bit seed.", "error");
    return;
  }
  const current = drawing, revision = ++current.revision, epoch = routeVersion;
  const valid = () => current === drawing && revision === drawing.revision && epoch === routeVersion;
  current.busy = true;
  drawControls();
  feedback("create-status", "Generating a unique puzzle…");
  try {
    const level = $("level").value;
    const symmetric = $("symmetry").checked;
    const result = width === height && !symmetric ? await compute("generate_square", width, seed, level, density) :
      await compute("generate_rectangle", width, height, seed, density, level, symmetric);
    if (!valid()) return;
    if (result.error === "AttemptLimit") {
      const counts = result.outcomes ?? {};
      throw Error(`No matching unique puzzle in 24 attempts. Solver outcomes: ${counts.Budget ?? 0} budget limits, ${counts.Multiple ?? 0} multiple solutions, ${counts.NoSolution ?? 0} no solution, ${counts.Unique ?? 0} unique. Try another seed, size or complexity.`);
    }
    if (result.error) throw Error(result.error);
    const applied = await populateEditor({name:`Seed ${seed}`, description:"", puzzle:result.puzzle}, valid);
    if (applied && epoch === routeVersion) feedback("create-status",
      `Unique puzzle generated in ${result.attempts} attempts. Fill: ${Math.round(
        100 * result.puzzle.rows.flat().reduce((sum,v) => sum+v,0) / (width*height))}% (target ${density}%).` +
      (result.closest ? " Closest verified match within the attempt limit." : ""), "success");
  } catch (error) {
    if (valid()) feedback("create-status", error.message, "error");
  } finally {
    if (valid()) { current.busy = false; drawControls(); }
  }
};

function renderRecords() {
  const records = state.records.map((record, index) => ({record,index})).reverse().map(({record,index}) => {
    const result = element("article", "", "result");
    const date = new Date(record.completedAt);
    result.append(element("h2", record.name),
      element("p", `${record.width} × ${record.height} · ${date.toLocaleDateString()} · ${record.first ? "First completion" : "Replay"}`),
      element("p", `${formatTime(record.elapsed)} · ${record.errors} errors · ${record.hints} hints · ${record.undos} undos`));
    result.append(button("View result", () => go("result", index)));
    return result;
  });
  $("results").replaceChildren(...(records.length ? records : [element("p", "No completions yet.")]));
}
function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme;
  $("theme").value = state.settings.theme;
  $("error-feedback").checked = state.settings.errors;
  for (const [id, board] of zoomControls) {
    $(id).value = state.settings[id] ?? 30;
    $(board).style.setProperty("--zoom-cell", state.settings[id] ? state.settings[id] + "px" : "");
  }
}
$("theme").onchange = () => {
  const next = {...state,settings:{...state.settings,theme:$("theme").value}};
  if (store(next)) state = next;
  applyTheme();
};
$("backup").onclick = () => {
  if (newerSave) downloadJSONText("moonpicross-newer-save.json",currentRaw);
  else downloadJSONText("moonpicross-backup.json",JSON.stringify(state));
};
$("preserved-backup").onclick = () => {
  if (storageLocked && currentRaw != null) downloadJSONText("moonpicross-preserved-save.json",currentRaw);
};
function finishRecovery() {
  if (!divergentCheckpoint) return;
  divergentCheckpoint = undefined;
  $("checkpoint").hidden = true;
  checkpoint(currentRaw);
}
$("keep-current").onclick = () => {
  if (!confirm("Keep the current data and discard the recovery copy?")) return;
  if (store()) {
    backupRequest++;
    pendingBackup = undefined;
    $("apply-backup").hidden = true;
    finishRecovery();
  }
};
$("review-checkpoint").onclick = () => {
  if (route === "settings") reviewBackup(() => divergentCheckpoint);
  else go("settings","recovery");
};
$("restore").onchange = event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) reviewBackup(() => readFile(file, backupLimit));
};
async function reviewBackup(read) {
  const request = ++backupRequest;
  pendingBackup = undefined;
  $("apply-backup").hidden = true;
  try {
    const raw = await read();
    if (request !== backupRequest) return;
    const verified = await verifiedLibrary(raw, () => request === backupRequest);
    if (request !== backupRequest) return;
    pendingBackup = verified;
    feedback("notice", "Backup is valid. Confirm replacement to apply it. " +
      verified.custom.length + " custom puzzles, " + Object.keys(verified.drafts).length + " drafts, " +
      (Object.keys(verified.progress).length + Object.keys(verified.daily.progress).length) + " games in progress.");
    $("apply-backup").hidden = false;
  } catch (error) {
    if (request === backupRequest) feedback("notice", "Backup rejected. " + error.message, "error");
  }
};
$("apply-backup").onclick = () => {
  if (!pendingBackup || !store(pendingBackup, true)) return;
  $("preserved-backup").hidden = true;
  state = pendingBackup;
  finishRecovery();
  photoSaved = null;
  photoControls();
  pendingBackup = undefined;
  $("apply-backup").hidden = true;
  applyTheme();
  feedback("notice", "Backup restored.", "success");
};

const zoomControls = [["zoom","board"],["draw-zoom","drawing"]];
$("error-feedback").onchange = () => {
  const next = {...state,settings:{...state.settings,errors:$("error-feedback").checked}};
  if (store(next)) state = next;
  applyTheme();
};
function routePage() {
  const [page, id, mode] = location.hash.slice(1).split("/");
  const next = ["library","play","create","records","settings","result","image","campaign","share","daily","daily-records"].includes(page) ? page : "library";
  if (route === "play") {
    if (game && !game.done && game.marks.some(mark => mark !== -1) &&
        !confirm("Leave this game? Your progress will stay saved.")) {
      history.replaceState(null, "", "#play/" + game.entry.id + (game.entry.daily ? "/daily" : campaignRun ? "/chapter" : ""));
      return;
    }
    pause();
    saveProgress();
    flushSave();
    game = null;
  }
  if (route === "settings") { backupRequest++; pendingBackup = undefined; $("apply-backup").hidden = true; }
  if (jobs.size) stopWorker("Calculation cancelled on navigation.");
  route = next;
  const epoch = ++routeVersion;
  const titles = {library:"Library",play:"Play",create:"Create",records:"Profile",settings:"Settings",
    result:"Result",image:"Image to Picross",campaign:"Chapters",share:"Share",daily:"Daily challenge",
    "daily-records":"Challenge records"};
  document.title = titles[next] + " · MoonPicross Studio";
  document.querySelectorAll("[data-page]").forEach(section => { section.hidden = section.id !== next + "-page"; });
  for (const link of document.querySelectorAll("[data-route]")) {
    if (link.dataset.route === (next === "play" ? "library" : next)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  if (next === "settings" && id === "recovery" && divergentCheckpoint) reviewBackup(() => divergentCheckpoint);
  const entry = allPuzzles().find(item => item.id === id);
  if (next === "play") {
    if (mode === "daily") {
      campaignRun = false;
      const challenge = dailyDate(id) !== null && id <= dailyToday() ? dailyEntry(id) : null;
      if (challenge) startGame(challenge,epoch);
      else go("daily");
      return;
    }
    campaignRun = mode === "chapter";
    if (campaignRun && !campaignOpen(id)) { go("campaign"); return; }
    if (entry) startGame(entry, epoch);
    else go("library");
  } else if (next === "create") {
    const saved = Object.keys(state.drafts).reverse().find(key =>
      !entry || state.drafts[key].id === entry.id);
    if (saved) { restoreDraft(saved); return; }
    setDrawing(5, 5);
    listDrafts();
    if (entry?.custom) {
      const current = drawing, revision = current.revision;
      const valid = () => epoch === routeVersion && current === drawing && revision === drawing.revision;
      feedback("create-status", "Loading the saved puzzle…");
      populateEditor(entry, valid, false).catch(error => {
        if (valid()) feedback("create-status", error.message, "error");
      });
    }
  } else if (next === "result") {
    const record = /^[0-9]+$/.test(id ?? "") ? state.records[Number(id)] : null;
    if (!record) { go("records"); return; }
    $("result-title").textContent = record.name;
    const available = allPuzzles().some(entry => entry.id === record.id);
    $("replay").hidden = !available;
    $("replay").onclick = () => {
      if (state.progress[record.id] && !confirm("Replace the active game with a new attempt?")) return;
      const next = {...state,progress:{...state.progress}};
      delete next.progress[record.id];
      if (!store(next)) return;
      state = next;
      go("play", record.id);
    };
    $("result-best").textContent = state.best[record.id] ? "Best time: " + scoreSummary(state.best[record.id]) : "";
    $("result-detail").replaceChildren(...Object.entries({
      Board: record.width + " × " + record.height, Time:formatTime(record.elapsed),
      Errors:record.errors, Hints:record.hints, Undos:record.undos,
      Completed:new Date(record.completedAt).toLocaleString(),
      Attempt:record.first ? "First completion" : "Replay"
    }).flatMap(([name,value]) => [element("dt",name), element("dd",String(value))]));
  } else if (next === "share") renderShare(id);
  else if (next === "daily") renderDaily(id);
  else if (next === "daily-records") renderDailyRecords(id);
  else if (next === "campaign") renderCampaign();
  else if (next === "records") { renderProfile(); renderRecords(); }
  else if (next === "library") paintLibrary();
}
for (const id of ["search","dimension","category","difficulty-filter","favorites-only"]) $(id).oninput = paintLibrary;
$("sample").onclick = () => go("play", "diamond");
document.addEventListener("visibilitychange", () => {
  if (document.hidden) { pause(); saveProgress(); flushSave(); }
  else resume();
});
window.addEventListener("pagehide", () => { pause(); saveProgress(); flushSave(); releaseWriter?.(); if (worker) stopWorker("Page closed."); });
window.addEventListener("pageshow", async event => {
  if (event.persisted) {
    await claimWriter();
    await openCheckpoint();
    if (!releaseWriter) feedback("notice",writerMessage(),"error");
  }
  resume();
});
window.addEventListener("keydown", event => {
  if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z" ||
     event.target.closest("input,textarea,[contenteditable]")) return;
  if (route !== "play" && route !== "create") return;
  event.preventDefault();
  $(route === "play" ? (event.shiftKey ? "redo" : "undo") : (event.shiftKey ? "draw-redo" : "draw-undo")).click();
});
setInterval(syncClock, 250);
setInterval(() => { if (activeSince !== null) saveProgress(); }, 5000);
for (const bit of "0001100000011000001111001111111100111100000110000011110000000000") {
  $("hero-art").append(element("span", "", bit === "1" ? "on" : ""));
}
for (const [id,board] of zoomControls) {
  $(id).oninput = () => {
    state.settings[id] = Number($(id).value);
    $(board).style.setProperty("--zoom-cell", $(id).value + "px");
    queueSave();
  };
}
document.addEventListener("DOMContentLoaded", async () => {
  document.body.inert = true;
  try { await claimWriter(); await loadState(); await openCheckpoint(); }
  finally { document.body.inert = false; }
  if (!releaseWriter && !$("notice").textContent) feedback("notice",writerMessage(),"error");
  $("preserved-backup").hidden = !storageLocked || currentRaw == null;
  applyTheme();
  routePage();
  window.addEventListener("hashchange", routePage);
},{once:true});
setInterval(()=>{
  if (route==="daily" && location.hash==="#daily" && $("daily-date").max!==dailyToday()) renderDaily();
},15000);
