import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

async function waitFor(check, label = "browser response") {
  const deadline = Date.now() + 15000;
  do {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof TypeError) && error.name !== "TimeoutError") throw error;
    }
    await delay(100);
  } while (Date.now() < deadline);
  throw new Error("Timed out waiting for " + label);
}

const edge = process.env.MOONPICROSS_EDGE ?? join(process.env["ProgramFiles(x86)"],
  "Microsoft", "Edge", "Application", "msedge.exe");
await mkdir("_build", { recursive: true });
const folder = await mkdtemp(resolve("_build/edge-files-"));
const downloads = join(folder, "downloads");
await mkdir(downloads);
const source = join(folder, "source.json");
const puzzle = { version: 1, rows: [[2]], cols: [[1], [1]] };
await writeFile(source, JSON.stringify(puzzle));
const profile = join(folder, "profile");
const runnerFlags = process.platform === "linux" && process.env.GITHUB_ACTIONS === "true"
  ? ["--no-sandbox", "--disable-dev-shm-usage"] : [];
const browser = spawn(edge, [
  ...runnerFlags,
  "--headless=new", "--no-first-run", "--disable-background-networking",
  "--remote-debugging-port=0", "--user-data-dir=" + profile,
  pathToFileURL(resolve("studio/index.html")).href
], { windowsHide: true, stdio: ["ignore", "ignore", "inherit"] });
let socket;
let launchError;
let passed = false;
browser.on("error", error => { launchError = error; });
try {
  const port = await waitFor(async () => {
    if (launchError) throw new Error("Browser launch failed", {cause: launchError});
    if (browser.exitCode !== null) throw new Error("Browser exited before DevTools started: " + browser.exitCode);
    return (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
  }, "browser DevToolsActivePort");
  const page = await waitFor(async () => {
    if (browser.exitCode !== null) throw new Error("Browser exited before DevTools target discovery: " + browser.exitCode);
    const response = await fetch("http://127.0.0.1:" + port + "/json/list",
      {signal: AbortSignal.timeout(3000)});
    return (await response.json()).find(target => new URL(target.url).pathname.endsWith("/studio/index.html"));
  }, "Studio DevTools target");
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await once(socket, "open", {signal: AbortSignal.timeout(10000)});
  let id = 0;
  const pending = new Map();
  const events = new Map();
  socket.addEventListener("close", () => {
    for (const finish of pending.values()) finish({error: {message: "DevTools socket closed"}});
    pending.clear();
  });
  socket.addEventListener("message", event => {
    const msg = JSON.parse(event.data);
    if (msg.id) {
      pending.get(msg.id)?.(msg);
      pending.delete(msg.id);
    } else {
      events.get(msg.method)?.(msg.params);
      events.delete(msg.method);
    }
  });
  function send(method, params = {}) {
    const request = ++id;
    return new Promise((done, fail) => {
      const timeout = setTimeout(() => {
        pending.delete(request);
        fail(new Error("Edge command timed out: " + method));
      }, 10000);
      pending.set(request, msg => {
        clearTimeout(timeout);
        if (msg.error) fail(new Error(msg.error.message));
        else done(msg.result);
      });
      socket.send(JSON.stringify({ id: request, method, params }));
    });
  }
  async function evaluate(expression) {
    const answer = await send("Runtime.evaluate", { expression, returnByValue: true });
    if (answer.exceptionDetails) {
      const details = answer.exceptionDetails;
      throw new Error(details.exception?.description ?? details.text);
    }
    return answer.result.value;
  }
  await send("Page.enable");
  await send("Page.setInterceptFileChooserDialog", { enabled: true });
  await send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads });
  async function click(selector) {
    assert.equal(await evaluate(`(() => { const node = document.querySelector(${JSON.stringify(selector)}); if (!node || node.disabled) return false; node.click(); return true; })()`), true, selector);
  }
  async function confirmClick(selector, dialogs = 1, accept = true) {
    let dialog = new Promise(done => events.set("Page.javascriptDialogOpening", done));
    const action = click(selector);
    for (let i = 0; i < dialogs; i++) {
      const opened = await Promise.race([dialog, delay(5000, null, {ref:false})]);
      assert.equal(opened?.type, "confirm", selector);
      if (i + 1 < dialogs) dialog = new Promise(done => events.set("Page.javascriptDialogOpening", done));
      await send("Page.handleJavaScriptDialog", {accept});
    }
    await action;
  }
  async function fill(id, value) {
    await evaluate(`document.getElementById(${JSON.stringify(id)}).value = ${JSON.stringify(value)}`);
  }
  async function chooseFile(path, selector = "#load") {
    const chosen = new Promise(resolveEvent => events.set("Page.fileChooserOpened", resolveEvent));
    const {x,y} = await evaluate(`(() => {
      const input = document.querySelector(${JSON.stringify(selector)});
      input.scrollIntoView({block:"center"});
      const r = input.getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    })()`);
    await send("Input.dispatchMouseEvent", {type:"mousePressed",button:"left",clickCount:1,x,y});
    await send("Input.dispatchMouseEvent", {type:"mouseReleased",button:"left",clickCount:1,x,y});
    const {backendNodeId} = await Promise.race([chosen, delay(5000, null, {ref:false})]) ?? {};
    assert.ok(backendNodeId, "Browser must open the file input");
    await send("DOM.setFileInputFiles", {files:[path],backendNodeId});
  }
  const count = (selector, amount) => waitFor(() => evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length === ${amount}`), selector);
  const has = (selector, fragment) => waitFor(() => evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(fragment)})`), fragment);
  const go = hash => evaluate("location.hash = " + JSON.stringify(hash));
  const mark = index => click(`#board button.cell[data-probe-index="${index}"]`);
  const indexBoard = () => evaluate("document.querySelectorAll('#board button.cell').forEach((node,i)=>node.dataset.probeIndex=i)");
  await waitFor(() => evaluate('document.readyState === "complete" && !!document.querySelector("#builtins .card")'));
  await count("#builtins .card", 40);
  const homeShot = await send("Page.captureScreenshot");
  await writeFile(join(folder, "library.png"), Buffer.from(homeShot.data, "base64"));
  await click('[data-id="diamond"] .card-head button');
  await click("#favorites-only");
  await count("#builtins .card", 1);
  await click("#favorites-only");
  await fill("search", "Evergreen");
  await evaluate('document.querySelector("#search").dispatchEvent(new Event("input"))');
  await count("#builtins .card", 1);
  await has("#builtins", "Evergreen");
  await fill("search", "");
  await fill("dimension", "20 × 20");
  await evaluate('document.querySelector("#dimension").dispatchEvent(new Event("input"))');
  await count("#builtins .card", 15);
  await has("#builtins", "Hourglass");
  await fill("dimension", "");
  await evaluate('document.querySelector("#dimension").dispatchEvent(new Event("input"))');

  await click("#sample");
  await count("#board .cell", 25);
  await indexBoard();
  for (let i = 0; i < 25; i++) await mark(i);
  assert.notEqual(await evaluate("document.querySelector('#status').classList.contains('success')"), true,
    "filling all cells incorrectly must not win");
  await has("#status", "conflicts");
  await confirmClick("#play-page .back", 1, false);
  await waitFor(() => evaluate('location.hash === "#play/diamond"'), "cancel game exit");
  await click("#pause-game");
  await has("#paused-cover", "Game paused");
  const pausedElapsed = await evaluate("elapsed()");
  await delay(1050);
  assert.equal(await evaluate("elapsed()"), pausedElapsed);
  await send("Page.reload");
  await has("#pause-game", "Continue");
  assert.equal(await evaluate('document.querySelector("#board-shell").hidden'), true);
  assert.equal(await evaluate("elapsed()"), pausedElapsed);
  await click("#pause-game");
  await click("#undo");
  await click("#redo");
  await click("#hint");
  await has("#status", "One cell revealed");
  await waitFor(() => evaluate('document.querySelector("#clock").textContent !== "0:00"'), "timer tick");
  await send("Page.reload");
  await count("#board .cell", 25);
  await indexBoard();
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#game-tallies dd"), el => el.textContent)'), ["12", "1", "1"]);
  assert.equal(await evaluate('document.querySelectorAll("#board .cell.white").length'), 1);
  assert.notEqual(await evaluate('document.querySelector("#clock").textContent'), "0:00");
  assert.equal(await evaluate('document.querySelector("#undo").disabled'), false);
  await click("#solve");
  await has("#status", "Solution preview.");
  assert.ok(await evaluate('document.querySelector("#steps").children.length'));
  await click("#solve");
  await has("#status", "Back to your board.");
  await click("#cross-mode");
  for (const i of [1,3,4,5,9,15,19,20,21,23,24]) await mark(i);
  await has("#status", "Puzzle completed");
  await has("#finish-summary", "Personal best");
  await click("#open-result");
  await has("#result-detail", "First completion");
  await has("#result-best", "Best time:");
  await click("#replay");
  await count("#board .cell",25);
  await count("#board .cell.black",0);
  await go("settings");
  await waitFor(() => evaluate('!document.querySelector("#settings-page").hidden'));
  await click("#error-feedback");
  await go("play/diamond");
  await count("#board .cell",25);
  await click("#fill-mode");
  await click("#board .cell");
  assert.equal(await evaluate("game.errors"),1);
  await count("#board .cell.wrong",0);
  await confirmClick("#play-page .back");
  await has("#recent","Little Diamond");
  await go("records");
  await has("#results", "First completion");
  await has("#results", "12 errors · 1 hints · 1 undos");

  await go("create");
  await count("#drawing .cell", 25);
  await fill("width", "3");
  await fill("height", "2");
  await click("#edit");
  await count("#drawing .cell", 6);
  await click("#drawing button:nth-child(1)");
  await click("#drawing button:nth-child(2)");
  await click("#draw-undo");
  await send("Page.reload");
  await has("#create-status", "Draft restored");
  await count("#drawing .cell", 6);
  await count("#drawing .cell.black", 1);
  await click("#draw-redo");
  await count("#drawing .cell.black", 2);
  await click("#derive");
  await send("Page.reload");
  await has("#create-status", "Draft restored");
  await count("#preview .cell", 6);
  await count("#preview .cell", 6);
  await click("#verify");
  await has("#create-status", "Unique solution");
  await fill("puzzle-name", "Test Rectangle");
  await click("#save-custom");
  await has("#create-status", "Saved");
  await click("#export-custom");
  const exported = join(downloads, "test-rectangle.json");
  const content = JSON.parse(await waitFor(() => readFile(exported, "utf8")));
  assert.deepEqual(content, {version:1, rows:[[2],[]], cols:[[1],[1],[]], name:"Test Rectangle",description:""});
  await go("library");
  await has("#custom", "Test Rectangle");
  await evaluate('Array.from(document.querySelectorAll("#custom button")).find(b => b.textContent === "Edit").click()');
  await has("#create-status", "Draft restored");
  await click("#verify");
  await has("#create-status", "Unique solution");
  assert.equal(await evaluate('document.querySelector("#puzzle-name").value'), "Test Rectangle");
  assert.equal(await evaluate('document.querySelectorAll("#drawing .black").length'), 2);
  await fill("description", "Edited from the library");
  await click("#save-custom");
  await has("#create-status", "Saved");
  await chooseFile(source);
  await has("#create-status", "Unique solution");
  await count("#drawing .cell", 2);
  await chooseFile(exported);
  await count("#drawing .cell", 6);
  await has("#create-status", "Unique solution");
  const bad = join(folder, "bad.json");
  await writeFile(bad, "{ broken");
  await chooseFile(bad);
  await has("#create-status", "InvalidFormat");
  await writeFile(bad, Buffer.from([0xc3, 0x28]));
  await chooseFile(bad);
  await has("#create-status", "UTF-8");
  await count("#drawing .cell", 6);
  const multiple = join(folder, "multiple.json");
  await writeFile(multiple, JSON.stringify({version:1,rows:[[1],[1]],cols:[[1],[1]]}));
  await chooseFile(multiple);
  await has("#create-status", "Multiple solutions");
  assert.equal(await evaluate('document.querySelector("#save-custom").disabled'), true);
  const impossible = join(folder, "impossible.json");
  await writeFile(impossible, JSON.stringify({version:1,rows:[[1]],cols:[[]]}));
  await chooseFile(impossible);
  await has("#create-status", "No solution");
  const limitPuzzle = join(folder, "budget.json");
  await import("../studio/engine.js");
  let seed = 1;
  const bits = Array.from({length:900}, () => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return seed > 2 ** 31 ? "1" : "0";
  }).join("");
  await writeFile(limitPuzzle, globalThis.derive_grid(30, 30, bits));
  await chooseFile(limitPuzzle);
  await has("#create-status", "Search budget reached");
  assert.equal(await evaluate('document.querySelector("#save-custom").disabled'), true);
  await fill("gen-height", "7");
  await click("#symmetry");
  await click("#generate");
  await has("#create-status", "Unique puzzle generated");
  await count("#drawing .cell", 35);
  const rectangle = await evaluate("JSON.stringify(drawing.puzzle)");
  await click("#generate");
  await has("#create-status", "Unique puzzle generated");
  assert.equal(await evaluate("JSON.stringify(drawing.puzzle)"), rectangle);
  await has("#create-status", "target 45%");
  assert.equal(await evaluate('Array.from({length:7}, (_,i) => drawing.marks.slice(i*5,i*5+5)).every(row => row.join("") === row.slice().reverse().join(""))'),true);

  await go("settings");
  await fill("theme", "dark");
  await evaluate('document.querySelector("#theme").dispatchEvent(new Event("change"))');
  assert.equal(await evaluate("document.documentElement.dataset.theme"), "dark");
  await click("#backup");
  const backup = join(downloads, "moonpicross-backup.json");
  const saved = JSON.parse(await waitFor(() => readFile(backup, "utf8")));
  assert.equal(saved.settings.theme, "dark");
  assert.equal(saved.custom[0].description, "Edited from the library");
  assert.ok(saved.favorites.includes("diamond"));
  const invalidBackup = join(folder, "invalid-backup.json");
  await writeFile(invalidBackup, JSON.stringify({...saved, progress:{diamond:{marks:[1]}}}));
  await chooseFile(invalidBackup, "#restore");
  await has("#notice", "Backup rejected");
  assert.equal(await evaluate("document.documentElement.dataset.theme"), "dark");
  assert.equal(await evaluate('document.querySelector("#apply-backup").hidden'), true);
  await fill("theme", "light");
  await evaluate('document.querySelector("#theme").dispatchEvent(new Event("change"))');
  await chooseFile(backup, "#restore");
  await has("#notice", "Backup is valid");
  await click("#apply-backup");
  await has("#notice", "Backup restored");
  assert.equal(await evaluate("document.documentElement.dataset.theme"), "dark");

  await send("Emulation.setDeviceMetricsOverride", {width:420,height:850,deviceScaleFactor:1,mobile:true});
  await send("Emulation.setTouchEmulationEnabled", {enabled:true,maxTouchPoints:1});
  for (const [id, size] of [["pine",15],["hourglass",20]]) {
    await go("play/" + id);
    await count("#board .cell", size * size);
    assert.equal(await evaluate('document.querySelector("#board-shell").scrollWidth > document.querySelector("#board-shell").clientWidth'), true);
  }
  await click("#cross-mode");
  const center = await evaluate(`(() => {
    const first = document.querySelector("#board .cell");
    first.scrollIntoView({block:"center"});
    const r = first.getBoundingClientRect();
    return {x:r.left+r.width/2,y:r.top+r.height/2};
  })()`);
  await send("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:[center]});
  await send("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
  await count("#board .cell.white", 1);
  await click("#fill-mode");
  const nextCell = {x:center.x + 29, y:center.y};
  await send("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:[nextCell]});
  await delay(525);
  await send("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
  await count("#board .cell.white", 2);
  await count("#board .cell.black", 0);
  await click("#undo");
  await count("#board .cell.white", 1);
  await fill("zoom", "38");
  await evaluate('document.querySelector("#zoom").dispatchEvent(new Event("input"))');
  assert.equal(await evaluate('document.querySelector("#board .cell").getBoundingClientRect().width'), 38);
  const gesture = await evaluate(`(() => {
    const shell = document.querySelector("#board-shell");
    shell.scrollIntoView({block:"center"});
    const rect = shell.getBoundingClientRect();
    return {x:rect.left+rect.width-32,y:Math.min(rect.top+110,innerHeight-32)};
  })()`);
  const pageBefore = await evaluate("scrollY");
  await send("Input.dispatchTouchEvent", {type:"touchStart",touchPoints:[gesture]});
  for (const dx of [22,53,90,135]) {
    await send("Input.dispatchTouchEvent", {type:"touchMove",touchPoints:[{x:gesture.x-dx,y:gesture.y}]});
    await delay(20);
  }
  await send("Input.dispatchTouchEvent", {type:"touchEnd",touchPoints:[]});
  await waitFor(() => evaluate('document.querySelector("#board-shell").scrollLeft > 0'), "touch pan of grid");
  await count("#board .cell.white", 1);
  await count("#board .cell.black", 0);
  assert.equal(await evaluate("scrollY"), pageBefore);
  await send("Emulation.setDeviceMetricsOverride", {width:850,height:420,deviceScaleFactor:1,mobile:true});
  await count("#board .cell", 400);
  assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  await evaluate('document.querySelector("#board-shell").scrollLeft = 0');
  await evaluate("document.querySelector('#board .cell').focus()");
  await send("Input.dispatchKeyEvent", {type:"rawKeyDown",key:"ArrowLeft",code:"ArrowLeft",windowsVirtualKeyCode:37});
  assert.match(await evaluate("document.activeElement.getAttribute('aria-label')"), /^Row 1, column 1/);
  await send("Input.dispatchKeyEvent", {type:"rawKeyDown",key:"ArrowRight",code:"ArrowRight",windowsVirtualKeyCode:39});
  assert.match(await evaluate("document.activeElement.getAttribute('aria-label')"), /^Row 1, column 2/);
  await count("#board .active-line", 2);
  const screenshot = await send("Page.captureScreenshot");
  await writeFile(join(folder, "20x20.png"), Buffer.from(screenshot.data, "base64"));
  await send("Page.reload");
  await count("#board .cell", 400);
  await count("#board .cell.white", 1);
  assert.equal(await evaluate('document.querySelector("#zoom").value'),"38");
  await confirmClick("#reset");
  await has("#status", "Game restarted");
  await count("#board .cell.white", 0);
  await go("library");
  await has("#recent", "Hourglass");
  await has("#custom", "Test Rectangle");
  await evaluate('document.querySelector("#custom .toolbar button:last-child").id = "probe-delete"');
  await confirmClick("#probe-delete", 2);
  await has("#custom", "No matching custom puzzles");
  await go("create");
  await has("#create-status", "Draft restored");
  await fill("width", "30");
  await fill("height", "24");
  await click("#edit");
  await count("#drawing .cell", 720);
  await click("#drawing .cell");
  await count("#drawing .cell.black", 1);
  await confirmClick("#discard-draft");
  await count("#drawing .cell", 25);
  await go("records");
  await has("#results", "First completion");
  const key = "moonpicross-studio-v1";
  await evaluate('localStorage.setItem("moonpicross-studio-v1", "{ damaged")');
  await send("Page.reload");
  await has("#notice", "Recovered the previous valid autosave");
  await has("#results", "First completion");
  await evaluate('localStorage.clear()');
  const legacy = {version:1, settings:{theme:"dark"}, custom:[], progress:{}, favorites:["diamond"], recent:[], records:[], completed:[]};
  await evaluate("localStorage.setItem(" + JSON.stringify(key) + "," + JSON.stringify(JSON.stringify(legacy)) + ")");
  await send("Page.reload");
  await waitFor(() => evaluate('document.documentElement.dataset.theme === "dark"'), "legacy theme");
  await go("library");
  await waitFor(() => evaluate(`document.querySelector('[data-id="diamond"] .card-head button')?.getAttribute("aria-pressed") === "true"`), "legacy favorite");
  await evaluate('localStorage.setItem("moonpicross-studio-v1", "{broken"); localStorage.setItem("moonpicross-studio-v1-recovery", "{also broken")');
  await send("Page.reload");
  await has("#notice", "It has been preserved");
  await click('[data-id="diamond"] .card-head button');
  await has("#notice", "Autosave failed");
  assert.equal(await evaluate('localStorage.getItem("moonpicross-studio-v1")'), "{broken");
  passed = true;
  console.log("Studio product and disk round trip passed: " + folder);
} finally {
  if (socket?.readyState === WebSocket.OPEN && browser.exitCode === null) {
    try {
      socket.send(JSON.stringify({id: -1, method: "Browser.close"}));
      await once(browser, "exit", {signal: AbortSignal.timeout(2500)});
    } catch {
      // A stalled or already disconnected browser falls back to terminating our child.
    }
  }
  if (browser.exitCode === null && browser.signalCode === null) browser.kill();
  socket?.close();
  if (passed && (browser.exitCode !== null || browser.signalCode !== null)) {
    const anchor = await realpath(folder);
    const target = await realpath(profile);
    if (relative(anchor, target) !== "profile") throw new Error("Unexpected browser profile path");
    await rm(target, {recursive:true, force:true, maxRetries:4, retryDelay:100});
  }
}
