import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, unlink, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

async function waitFor(check, label = "browser response", timeout = 15000) {
  const deadline = Date.now() + timeout;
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
const playCrash = process.argv.includes("--play");
const resumeCrash = process.argv.includes("--resume-crash");
const crash = process.argv.includes("--crash");
const logic = process.argv.includes("--logic");
const folder = resumeCrash ? process.env.STUDIO_CRASH_TEST_FOLDER : await mkdtemp(resolve("_build/edge-files-"));
const downloads = join(folder, "downloads");
await mkdir(downloads,{recursive:true});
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
    const activePort = (await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0];
    const response = await fetch("http://127.0.0.1:" + activePort + "/json/list",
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
    const answer = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise:true });
    if (answer.exceptionDetails) {
      const details = answer.exceptionDetails;
      throw new Error(details.exception?.description ?? details.text);
    }
    return answer.result.value;
  }
  async function reloadStudio() {
    // Page.reload only acknowledges navigation. Do not read a previous
    // document or an intermediate DOM, even if its URL already matches.
    await evaluate("window.__beforeStudioReload = true");
    await send("Page.reload");
    await waitFor(()=>evaluate('!window.__beforeStudioReload && document.readyState==="complete" && !!document.getElementById("settings-page")'),"new Studio document");
  }
  await send("Page.enable");
  await send("Network.enable");
  await send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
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
  if (crash || resumeCrash) {
    if (resumeCrash && await evaluate('!!document.querySelector("#checkpoint:not([hidden])")')) {
      await click("#review-checkpoint");
      await has("#notice","Backup is valid");
      await click("#apply-backup");
      await has("#notice","Backup restored");
      console.log("Recovered from confirmed disk checkpoint");
    }
    await go(playCrash ? "play/diamond" : "create");
    await count(playCrash ? "#board .cell" : "#drawing .cell",25);
    if (crash) {
      if (playCrash) {
        await evaluate('const playCells=document.querySelectorAll("#board .cell"); playCells[2].click(); playCells[6].click()');
      } else {
        await click("#drawing .cell");
        await waitFor(()=>evaluate('Object.values(JSON.parse(localStorage.getItem(storageKey) || "{}").drafts || {}).some(d=>d.marks[0]==="2")'));
        await click("#drawing .cell:nth-child(2)");
      }
      await delay(350);
      const exited=once(browser,"exit",{signal:AbortSignal.timeout(5000)});
      browser.kill("SIGKILL");
      await exited;
      const result=spawnSync(process.execPath,[process.argv[1],"--resume-crash",...(playCrash ? ["--play"] : [])],{
        env:{...process.env,STUDIO_CRASH_TEST_FOLDER:folder},windowsHide:true,stdio:"inherit",timeout:45000
      });
      assert.equal(result.status,0,"fresh browser must recover both edits and the lock");
    } else if (playCrash) {
      const recovered=await evaluate("[game.marks[2], game.marks[6], game.undo.length, !!releaseWriter]");
      console.log("Crash recovery (game)",JSON.stringify(recovered));
      assert.deepEqual(recovered,[1,1,2,true]);
      await click("#undo");
      assert.deepEqual(await evaluate("[game.marks[2],game.marks[6]]"),[1,-1]);
    } else {
      const recovered=await evaluate("[drawing.marks.slice(0,2),drawing.undo.length,!!releaseWriter]");
      console.log("Crash recovery (two marks, undo count, writer lock)",JSON.stringify(recovered));
      assert.deepEqual(recovered,[[1,1],2,true]);
      await click("#draw-undo");
      assert.deepEqual(await evaluate("drawing.marks.slice(0,2)"),[1,-1]);
    }
  } else if (process.argv.includes("--review")) {
    // Public UI and downloaded files only. Never read application internals.
    assert.equal(await evaluate('document.querySelector("meta[name=moonpicross-studio-version]").content'),"1.0.1");
    await count("#custom .card",0);
    await click("#sample");
    await count("#board .cell",25);
    await indexBoard();
    await mark(0); await has("#status","conflicts");
    await click("#undo"); await count("#board .black",0);
    await click("#redo"); await count("#board .black",1);
    await click("#hint"); await count("#board .white",1);
    await has("#status","answer key");
    await confirmClick("#reset"); await count("#board .white",0);
    await click("#hint"); await has("#status","Logic hint:");
    await count("#board .black",1);
    await confirmClick("#reset"); await count("#board .black",0);
    await indexBoard();
    const diamond="0010001110111110111000100";
    for (const digit of ["1","0"]) {
      await click(digit==="1" ? "#fill-mode" : "#cross-mode");
      for (let i=0;i<25;i++) if (diamond[i]===digit) await mark(i);
    }
    await has("#status","Puzzle completed");
    const nav=async page=>{
      await click('nav [data-route="'+page+'"]');
      await waitFor(()=>evaluate('!document.getElementById("'+page+'-page").hidden'),page);
    };
    const backup=async()=>{
      await nav("settings");
      const output=join(downloads,"moonpicross-backup.json");
      await click("#backup");
      const content=JSON.parse(await waitFor(()=>readFile(output,"utf8")));
      await unlink(output);
      return content;
    };
    await nav("create");
    await chooseFile(source); await has("#create-status","Unique solution");
    await click("#save-custom"); await has("#create-status","Saved");
    const before=await backup();
    assert.equal(before.custom.length,1);
    assert.deepEqual(before.custom[0].puzzle,puzzle);
    await nav("create"); await has("#create-status","Draft restored");
    const one='{"version":1,"rows":[[1]],"cols":[[1]]';
    const cases=[
      ...["1.5","1.00000000000000001","15e-1","1e-99999","1e99999","9007199254740993","4294967297","-0","null",'"1"'].map(
        value=>['{"version":1,"rows":[['+value+']],"cols":[[1]]}',"Invalid clue"]),
      [one+',"rows":[[1]]}',"InvalidFormat"],
      [one+',"r\\u006fws":[[1]]}',"InvalidFormat"],
      [one+',"width":2}',"InvalidDimensions"],
      [one+',"height":1.00000000000000001}',"InvalidDimensions"],
      [one,"InvalidFormat"]
    ];
    for (const [raw,expected] of cases) {
      const path=join(folder,"rejected.json");
      await writeFile(path,raw);
      // Two successive errors may use identical text. Wait for this file's own DOM update.
      await evaluate('window.reviewChange=false; new MutationObserver((_,obs)=>{window.reviewChange=true;obs.disconnect()}).observe(document.querySelector("#create-status"),{childList:true})');
      await chooseFile(path);
      await waitFor(()=>evaluate('window.reviewChange && !document.querySelector("#create-status").textContent.includes("Validating")'),raw);
      const status=await evaluate('document.querySelector("#create-status").textContent');
      assert.ok(status.includes(expected) && !/unique|multiple/i.test(status),raw+" -> "+status);
      await count("#drawing .cell.black",2);
      console.log("Rejected",raw,status);
    }
    assert.deepEqual(await backup(),before,"rejected input altered the backup");
    await nav("create");
    const stress=join(folder,"limit.json");
    const lines=Array.from({length:30},()=>[1,1,1,1,1,1,1]);
    await writeFile(stress,JSON.stringify({version:1,rows:lines,cols:lines}));
    await chooseFile(stress); await has("#create-status","Search budget reached");
    assert.ok(await evaluate('document.querySelector("#save-custom").disabled'));
    await chooseFile(source); await has("#create-status","Unique solution");
    await click("#export-custom");
    const exported=JSON.parse(await waitFor(()=>readFile(join(downloads,"imported-puzzle.json"),"utf8")));
    assert.deepEqual(exported,{...puzzle,name:"Imported puzzle",description:""});
    console.log("Black-box review passed: play, 15 rejected files, unchanged backup, Budget recovery and JSON export");
  } else if (logic) {
    // Worker construction is synchronous, loading its blob is not.
    assert.equal(await evaluate('(()=>{const p=compute("derive_grid",1,1,"1"); window.warmed=p; return !!workerURL})()'),true);
    await evaluate("window.warmed");
    assert.equal(await evaluate("!!workerURL"),false);
    const failures=[];
    function check(label,actual,expected) {
      console.log(label, JSON.stringify(actual));
      try { assert.deepEqual(actual,expected,label); }
      catch(error) { failures.push(error); }
    }
    await go("create"); await count("#drawing .cell",25);
    await click("#drawing .cell"); await click("#derive"); await click("#drawing .cell:nth-child(2)");
    await click("#draw-undo");
    check("live clues after undo",await evaluate('drawing.puzzle?.rows[0] ?? null'),[1]);
    await click("#draw-redo");
    check("live clues after redo",await evaluate('drawing.puzzle?.rows[0] ?? null'),[2]);
    await fill("size","5.00000000000000001");
    await click("#generate");
    await waitFor(()=>evaluate("!drawing.busy"));
    check("fractional dimensions rejected",await evaluate('$("create-status").classList.contains("error")'),true);
    await fill("size","5");
    // Start two genuine requests in one task, so the earlier Worker cannot finish before the input event.
    await evaluate('document.getElementById("generate").click(); $("puzzle-name").value="Unsaved work"; $("puzzle-name").dispatchEvent(new Event("input"))');
    await waitFor(()=>evaluate('!drawing.busy && jobs.size===0'));
    check("edits supersede old generation",await evaluate('$("puzzle-name").value'),"Unsaved work");
    await evaluate('worker?.terminate(); stopWorker("test setup"); const originalPost=Worker.prototype.postMessage; Worker.prototype.postMessage=function(){throw new DOMException("test failure","DataCloneError")}; $("verify").click(); Worker.prototype.postMessage=originalPost');
    await waitFor(()=>evaluate('!drawing.busy'));
    check("worker send failure leaves no job",await evaluate("jobs.size"),0);
    await click("#verify"); await has("#create-status","Unique solution");
    for (const [action,expected] of [["rotate",[23,24]],["invert",Array.from({length:23},(_,i)=>i)],["invert",[23,24]],["mirror",[20,21]]]) {
      await fill("draw-transform",action);
      await evaluate('$("draw-transform").dispatchEvent(new Event("change"))');
      const bits=Array.from({length:25},(_,i)=>Number(expected.includes(i)));
      check("transform "+action,await evaluate("drawing.marks.map(v=>Number(v===1))"),bits);
      check("transform clues "+action,await evaluate("drawing.puzzle"),await evaluate('engine("derive_grid",5,5,"'+bits.join("")+'")'));
    }
    await go("play/diamond"); await count("#board .cell",25);
    await evaluate('$("solve").click(); $("board").querySelector(".cell").click()');
    await waitFor(()=>evaluate("jobs.size===0"));
    check("play edit supersedes old trace",await evaluate("!!game.preview"),false);
    if (await evaluate("!!game.preview")) await click("#solve");
    await click("#undo");
    await evaluate('document.querySelectorAll("#board .cell")[24].dispatchEvent(new PointerEvent("pointerdown",{pointerType:"touch"}))');
    await go("play/tulip"); await waitFor(()=>evaluate("game?.entry.id==='tulip'"));
    await delay(500);
    check("previous board long press cancelled",await evaluate('game.marks.every(n=>n===-1)'),true);
    if (await evaluate("game.undo.length")) await click("#undo");
    await go("settings"); await waitFor(()=>evaluate('route==="settings"'));
    const raw=await evaluate("JSON.stringify(state)");
    const file=join(folder,"forged-progress.json");
    const forged=JSON.parse(raw);
    forged.progress.diamond={marks:[..."0010001110111110111000100"].map(Number),hints:0,errors:0,elapsed:0,undos:0,undo:[],redo:[]};
    await writeFile(file,JSON.stringify(forged));
    await chooseFile(file,"#restore");
    await waitFor(()=>evaluate('/Backup (is valid|rejected)/.test($("notice").textContent)'));
    check("completed game injected as progress rejected",await evaluate('$("apply-backup").hidden'),true);
    await evaluate('feedback("notice","")');
    const fakeUndo=JSON.parse(raw);
    fakeUndo.progress.diamond.undo=[forged.progress.diamond.marks.map(bit=>bit+1).join("")];
    await writeFile(file,JSON.stringify(fakeUndo));
    await chooseFile(file,"#restore");
    await waitFor(()=>evaluate('/Backup (is valid|rejected)/.test($("notice").textContent)'));
    check("completed history rejected",await evaluate('$("apply-backup").hidden'),true);
    await evaluate('feedback("notice","")');
    const nested=JSON.parse(raw);
    nested.extra=JSON.parse("[".repeat(1000)+"0"+"]".repeat(1000));
    await writeFile(file,JSON.stringify(nested)); await chooseFile(file,"#restore"); await has("#notice","nesting limit");
    assert.equal(await evaluate("JSON.stringify(state)"),raw);
    await evaluate('const priorStorage=Object.getOwnPropertyDescriptor(window,"localStorage");Object.defineProperty(window,"localStorage",{configurable:true,get(){throw new DOMException("Access denied","SecurityError")}});$("error-feedback").click()');
    await has("#notice","Autosave failed");
    await evaluate('Object.defineProperty(window,"localStorage",priorStorage); true');
    await go("image"); await waitFor(()=>evaluate('route==="image"'));
    const png=join(folder,"solid.png");
    const bytes=await evaluate('document.createElement("canvas").toDataURL().split(",")[1]');
    await writeFile(png,Buffer.from(bytes,"base64"));
    await chooseFile(png,"#photo-file"); await count("#photo-board .cell",100);
    await click("#photo-verify"); await has("#photo-status","Unique solution");
    check("photo review invalidated before next frame",await evaluate('$("photo-threshold").value="40"; $("photo-threshold").dispatchEvent(new Event("input")); $("photo-save").disabled'),true);
    await evaluate('$("photo-region").value="1.5"; $("photo-region").dispatchEvent(new Event("input"));');
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
    check("photo region rejects fractions",await evaluate('!photoPuzzle && $("photo-status").classList.contains("error")'),true);
    await go("create"); await waitFor(()=>evaluate('route==="create"'));
    const meta={name:"A\nB",description:"row\r\ncolumn",author:"Li\nWu",tags:["blue\nsky"]};
    const multi=join(folder,"metadata.json");
    await writeFile(multi,JSON.stringify({...puzzle,...meta}));
    await chooseFile(multi); await has("#create-status","Unique solution");
    await click("#save-custom"); await has("#create-status","Saved");
    const mid=await evaluate("drawing.id");
    await go("share/"+mid); await waitFor(()=>evaluate('route==="share"'));
    await click("#build-share"); await has("#share-status","Share code ready");
    const shared=await evaluate('decodeShare($("share-output").value)');
    for (const key of Object.keys(meta)) check("unaltered "+key, shared[key],meta[key]);
    await go("play/diamond"); await waitFor(()=>evaluate('game?.entry.id==="diamond"'));
    await evaluate('game.errors=1000000; $("board").querySelector(".cell").click(); flushSave()');
    check("counter limit keeps a reloadable save",await evaluate('JSON.parse(localStorage.getItem(storageKey)).progress.diamond.errors<=1000000'),true);
    if (failures.length) throw new AggregateError(failures,"Studio logic regressions");
    {
      // Abrupt worker termination produces no error event. Exercise the real watchdog.
      await evaluate('$("solve").click();worker.terminate()');
      await waitFor(()=>evaluate('$("status").textContent.includes("timed out")'),"Worker timeout",25000);
      assert.equal(await evaluate("jobs.size"),0);
      await click("#solve"); await has("#status","Solution preview");
      await click("#solve");
      assert.equal(await evaluate("game.preview"),null);
      console.log("Worker timeout and restart passed");
    }
    console.log("Studio logic checks passed");
  } else {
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
  await fill("difficulty-filter","Starter");
  await evaluate('document.getElementById("difficulty-filter").dispatchEvent(new Event("input"))');
  await count("#builtins .card",0);
  await fill("difficulty-filter","");
  await evaluate('document.getElementById("difficulty-filter").dispatchEvent(new Event("input"))');
  await fill("dimension", "");
  await evaluate('document.querySelector("#dimension").dispatchEvent(new Event("input"))');

  await click("#sample");
  await count("#board .cell", 25);
  async function strokePoints(selector,start,end) {
    return evaluate(`(async () => {
      const cells = document.querySelectorAll(${JSON.stringify(selector)});
      cells[${start}].scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      return [${start}, ${end}].map(index => {
        const cell = cells[index];
        const r = cell.getBoundingClientRect();
        const x = Math.floor(r.x+r.width/2), y = Math.floor(r.y+r.height/2);
        if (document.elementFromPoint(x,y)?.closest(".cell") !== cell) {
          throw Error("Cell " + index + " is outside the input hit area at " + x + "," + y);
        }
        return {x,y};
      });
    })()`);
  }
  async function mouseStroke(selector,start,end,button="left") {
    const [from,to] = await strokePoints(selector,start,end);
    const buttons = button === "left" ? 1 : 2;
    await send("Input.dispatchMouseEvent",{type:"mouseMoved",...from,buttons:0});
    await send("Input.dispatchMouseEvent",{type:"mousePressed",...from,button,buttons,clickCount:1});
    await waitFor(()=>evaluate(`document.querySelectorAll(${JSON.stringify(selector)})[${start}].hasAttribute("data-stroke")`), "mouse stroke start");
    await send("Input.dispatchMouseEvent",{type:"mouseMoved",...to,buttons});
    await send("Input.dispatchMouseEvent",{type:"mouseReleased",...to,button,buttons:0,clickCount:1});
  }
  await mouseStroke("#board .cell",0,3);
  await count("#board .cell.black",4);
  await click("#undo");
  await count("#board .cell.black",0);
  await click("#redo");
  await count("#board .cell.black",4);
  await mouseStroke("#board .cell",5,8,"right");
  await count("#board .cell.white",4);
  await click("#undo");
  await count("#board .cell.white",0);
  await send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:1});
  await click("#play-drag");
  const [touchStart,touchEnd]=await strokePoints("#board .cell",10,13);
  await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[touchStart]});
  await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[touchEnd]});
  await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]});
  await count("#board .cell.black",8);
  await click("#undo");
  await count("#board .cell.black",4);
  await click("#play-drag");
  await send("Emulation.setTouchEmulationEnabled",{enabled:false});
  await confirmClick("#reset");
  await count("#board .cell.black",0);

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
  await reloadStudio();
  await has("#pause-game", "Continue");
  assert.equal(await evaluate('document.querySelector("#board-shell").hidden'), true);
  assert.equal(await evaluate("elapsed()"), pausedElapsed);
  await click("#pause-game");
  await click("#undo");
  await click("#redo");
  await click("#hint");
  await has("#status", "One cell revealed");
  await waitFor(() => evaluate('document.querySelector("#clock").textContent !== "0:00"'), "timer tick");
  await reloadStudio();
  await count("#board .cell", 25);
  await indexBoard();
  assert.deepEqual(await evaluate('Array.from(document.querySelectorAll("#game-tallies dd"), el => el.textContent)'), ["12", "1", "1"]);
  assert.equal(await evaluate('document.querySelectorAll("#board .cell.white").length'), 1);
  assert.notEqual(await evaluate('document.querySelector("#clock").textContent'), "0:00");
  assert.equal(await evaluate('document.querySelector("#undo").disabled'), false);
  await click("#solve");
  await waitFor(()=>evaluate('!document.querySelector("#solve").disabled'), "solver trace render");
  assert.match(await evaluate('document.querySelector("#status").textContent'),/Solution preview\./);
  await has("#steps", "Answer preview");
  await click("#trace-next");
  await has("#steps", "Constraint propagation on row");
  const deduction = await evaluate("game.analysis.steps[0]");
  assert.ok(deduction.indices.length > 0);
  assert.deepEqual(await evaluate(`Array.from(document.querySelectorAll("#board .cell")).flatMap((node,i) =>
    node.classList.contains("trace-cell") ? [[i, Number(node.classList.contains("black"))]] : [])`),
    deduction.indices.map((index,i)=>[index,deduction.values[i]]));
  await click("#trace-prev");
  await has("#steps", "All cells are unknown");
  await count("#board .cell.black", 0);
  await click("#trace-answer");
  await count("#board .cell.black", 13);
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

  await go("play/tulip");
  await waitFor(()=>evaluate('typeof game !== "undefined" && game?.entry.id === "tulip"'));
  await click("#solve");
  await has("#status","Unique solution");
  const traceStep = await evaluate('game.analysis.steps.findIndex(step => step.kind === "branch") + 1');
  assert.ok(traceStep > 0);
  const seek = index => evaluate(`(() => {
    const slider = document.getElementById("trace-position");
    slider.value = ${index};
    slider.dispatchEvent(new Event("input"));
  })()`);
  await seek(traceStep-1);
  const parent = await evaluate("game.preview");
  await click("#trace-next");
  await has("#steps","DFS branch");
  await count("#board .trace-cell",1);
  const branch = await evaluate('game.analysis.steps[game.tracePosition-1]');
  assert.equal(await evaluate(`game.preview[${branch.indices[0]}]`),branch.values[0]);
  const backtrack = await evaluate(`game.analysis.steps.findIndex((step,i) => i >= ${traceStep} && step.kind === "backtrack" && step.depth === ${branch.depth}) + 1`);
  assert.ok(backtrack > traceStep);
  await seek(await evaluate("game.analysis.steps.length"));
  await has("#steps","Search finished. Unique solution");
  assert.deepEqual(await evaluate("game.preview"),await evaluate("game.analysis.first"));
  await seek(backtrack);
  await has("#steps","DFS backtrack");
  assert.deepEqual(await evaluate("game.preview"),parent);
  const column = await evaluate('game.analysis.steps.findIndex(step => step.kind === "column") + 1');
  assert.ok(column > 0);
  await seek(column);
  await has("#steps","Constraint propagation on column");
  await has("#metrics","backtracks");
  await click("#solve");
  await count("#board .trace-cell",0);
  assert.equal(await evaluate("game.marks.every(value=>value===-1) && !game.done"),true);

  await go("create");
  await count("#drawing .cell", 25);
  await fill("width", "3");
  await fill("height", "2");
  await click("#edit");
  await count("#drawing .cell", 6);
  await click("#drawing button:nth-child(1)");
  await click("#drawing button:nth-child(2)");
  await fill("draw-transform","mirror");
  await evaluate('document.getElementById("draw-transform").dispatchEvent(new Event("change"))');
  assert.equal(await evaluate("drawing.marks.join(',')"),"-1,1,1,-1,-1,-1");
  await click("#draw-undo");
  await click("#draw-undo");
  await reloadStudio();
  await has("#create-status", "Draft restored");
  await count("#drawing .cell", 6);
  await count("#drawing .cell.black", 1);
  await click("#draw-redo");
  await count("#drawing .cell.black", 2);
  await click("#derive");
  await reloadStudio();
  await has("#create-status", "Draft restored");
  await count("#preview .cell", 6);
  await count("#preview .cell", 6);
  await click("#verify");
  await has("#create-status", "Unique solution");
  await fill("puzzle-name", "Test Rectangle");
  await click("#save-custom");
  await has("#create-status", "Saved");
  assert.equal(await evaluate('document.getElementById("draw-share").hidden'),false);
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
  await writeFile(bad," ".repeat(32769));
  await chooseFile(bad); await has("#create-status","exceeds 32 KiB");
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
  await reloadStudio();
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
  await go("image");
  await waitFor(() => evaluate('!document.getElementById("image-page").hidden'));
  const makePhoto = async (name, width, height, bits, mime) => {
    const encoded = await evaluate(`(() => {
      const canvas = document.createElement("canvas"), scale = 16;
      canvas.width = ${width} * scale; canvas.height = ${height} * scale;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle="white"; ctx.fillRect(0,0,canvas.width,canvas.height);
      ctx.fillStyle="#383838";
      [...${JSON.stringify(bits)}].forEach((value,i) => {
        if (value === "1") ctx.fillRect((i % ${width})*scale,Math.floor(i/${width})*scale,scale,scale);
      });
      return canvas.toDataURL(${JSON.stringify(mime)},0.98);
    })()`);
    assert.ok(encoded.startsWith("data:"+mime+";base64,"));
    const path = join(folder,name);
    await writeFile(path,Buffer.from(encoded.split(",")[1],"base64"));
    return path;
  };
  const change = async (id,value) => {
    await fill(id,value);
    await evaluate(`document.getElementById(${JSON.stringify(id)}).dispatchEvent(new Event("input"))`);
  };
  await change("photo-width","5");
  await change("photo-height","5");
  for (const [filename,mime] of [["test-png.png","image/png"],["test-jpeg.jpg","image/jpeg"],["test-webp.webp","image/webp"]]) {
    const file = await makePhoto(filename,5,5,"0010001110111110111000100",mime);
    await chooseFile(file,"#photo-file");
    await waitFor(() => evaluate(`photoSeedName === ${JSON.stringify(filename.split(".")[0])} && !!photoPuzzle`), "photo decoded");
    await count("#photo-board .cell.black",13);
  }
  await click("#photo-average");
  await has("#photo-crop-info","area averaging");
  await count("#photo-board .cell.black",13);
  await click("#photo-average");
  await change("photo-threshold","40");
  await count("#photo-board .cell.black",0);
  await change("photo-threshold","128");
  await count("#photo-board .cell.black",13);
  await click("#photo-invert");
  await count("#photo-board .cell.black",12);
  await click("#photo-invert");
  await count("#photo-board .cell.black",13);
  await change("photo-bright","100");
  await count("#photo-board .cell.black",0);
  await change("photo-bright","0");
  await count("#photo-board .cell.black",13);
  await change("photo-ratio","custom");
  await has("#photo-crop-info","80 × 60");
  await change("photo-ratio","board");
  await change("photo-zoom","200");
  await has("#photo-crop-info","40 × 40");
  await change("photo-zoom","100");
  await change("photo-width","7");
  await count("#photo-board .cell",35);
  await change("photo-width","5");
  await count("#photo-board .cell.black",13);
  await click("#photo-verify");
  await has("#photo-status","Unique solution");
  await click("#photo-board button:first-of-type");
  assert.equal(await evaluate('document.getElementById("photo-save").disabled'),true);
  await click("#photo-board button:first-of-type");
  await click("#photo-verify");
  await has("#photo-status","Unique solution");
  await fill("photo-name","Camera Diamond");
  await fill("photo-category","Shapes");
  await fill("photo-difficulty","Starter");
  await click("#photo-save");
  await has("#photo-status","Unique image puzzle saved");
  await change("photo-description","Revised after saving");
  await click("#photo-save");
  assert.equal(await evaluate('state.custom.filter(entry=>entry.name==="Camera Diamond").length'),1);
  assert.equal(await evaluate('state.custom.find(entry=>entry.id===photoSaved).description'),"Revised after saving");
  await click("#photo-export");
  const camera = join(downloads,"camera-diamond.json");
  const cameraJson = JSON.parse(await waitFor(() => readFile(camera,"utf8")));
  assert.equal(cameraJson.category,"Shapes");
  assert.equal(cameraJson.difficulty,"Starter");
  await click("#photo-play");
  await has("#game-title","Camera Diamond");
  await count("#board .cell",25);
  await go("image");
  await waitFor(() => evaluate('!document.getElementById("image-page").hidden'));
  await click("#photo-editor");
  await has("#create-status","Draft restored");
  await count("#drawing .cell.black",13);
  await chooseFile(camera);
  await has("#create-status","Unique solution");
  await go("image");
  await waitFor(() => evaluate('!document.getElementById("image-page").hidden'));
  const invalidPhoto = join(folder,"broken.png");
  await writeFile(invalidPhoto,"not a PNG file");
  await chooseFile(invalidPhoto,"#photo-file");
  await has("#photo-status","Invalid or unsupported image");
  const over = join(folder,"huge.png");
  const bytes = Buffer.from("89504e470d0a1a0a0000000d494844520000300000003000","hex");
  await writeFile(over,bytes);
  await chooseFile(over,"#photo-file");
  await has("#photo-status","exceeds 16 megapixels");
  await change("photo-width","2");
  await change("photo-height","2");
  const ambiguous = await makePhoto("ambiguous.png",2,2,"1001","image/png");
  await chooseFile(ambiguous,"#photo-file");
  await waitFor(() => evaluate('photoSeedName === "ambiguous" && photoPuzzle?.rows.length === 2'));
  await click("#photo-verify");
  await has("#photo-status","Multiple solutions");
  assert.equal(await evaluate('document.getElementById("photo-save").disabled'),true);
  await change("photo-width","30");
  await change("photo-height","30");
  const largePhoto = await makePhoto("budget.png",30,30,bits,"image/png");
  await chooseFile(largePhoto,"#photo-file");
  await waitFor(() => evaluate('photoSeedName === "budget" && photoPuzzle?.rows.length === 30'));
  await click("#photo-verify");
  await has("#photo-status","Search budget reached");
  assert.equal(await evaluate('document.getElementById("photo-save").disabled'),true);

  await go("campaign");
  await count("#chapters .chapter",5);
  await count(".level-thumbnail",0);
  const campaignIds = await evaluate('Array.from(document.querySelector("#chapters .chapter").querySelectorAll("[data-level]"), el=>el.dataset.level)');
  const playLevel = async id => {
    await click(`[data-level="${id}"] button`);
    await waitFor(() => evaluate(`game?.entry.id === ${JSON.stringify(id)} && campaignRun`),id);
    await evaluate(`(() => {
      document.getElementById("fill-mode").click();
      const cells = Array.from(document.querySelectorAll("#board .cell"));
      cells.forEach((cell,i)=>{if (game.solution[i]===1) cell.click()});
      document.getElementById("cross-mode").click();
      cells.forEach((cell,i)=>{if (game.solution[i]===0) cell.click()});
    })()`);
    await has("#status","Puzzle completed");
    await go("campaign");
    await waitFor(() => evaluate('!document.getElementById("campaign-page").hidden'));
  };
  assert.equal(await evaluate(`document.querySelector('[data-level="${campaignIds[1]}"] button').disabled`),true);
  for (const id of campaignIds) await playLevel(id);
  await has("#chapters","Chapter ribbon earned");
  await count(".level-thumbnail",campaignIds.length);
  const firstScore = await evaluate(`JSON.stringify(state.journey.levels[${JSON.stringify(campaignIds[0])}])`);
  await playLevel(campaignIds[0]);
  assert.equal(await evaluate(`JSON.stringify(state.journey.levels[${JSON.stringify(campaignIds[0])}])`),firstScore);
  await reloadStudio();
  await has("#chapters","Chapter ribbon earned");
  assert.equal(await evaluate('document.querySelectorAll(".chapter")[1].querySelector("button").disabled'),false);
  await go("records");
  for (const id of ["first","five","solo","clean","streak","large","photo","chapter"]) {
    await has(`[data-badge="${id}"]`,"Unlocked");
  }
  await go("settings");
  await waitFor(() => evaluate('!document.getElementById("settings-page").hidden'));
  const modernBackup = join(downloads,"moonpicross-backup.json");
  await unlink(modernBackup);
  await click("#backup");
  const modern = JSON.parse(await waitFor(() => readFile(modernBackup,"utf8")));
  assert.equal(modern.version,4);
  assert.equal(modern.journey.images.length,1);
  assert.equal(Object.keys(modern.journey.levels).length,campaignIds.length);
  assert.equal(modern.journey.badges.length,new Set(modern.journey.badges).size);
  assert.ok(!JSON.stringify(modern).includes("data:image"));
  await chooseFile(modernBackup,"#restore");
  await has("#notice","Backup is valid");
  await click("#apply-backup");
  await has("#notice","Backup restored");
  await go("records");
  await has('[data-badge="chapter"]',"Unlocked");

  await go("share");
  await waitFor(()=>evaluate('!document.querySelector("#share-page").hidden'));
  const shareId = await evaluate('state.custom.find(entry=>entry.name==="Camera Diamond").id');
  await fill("share-select",shareId);
  await evaluate('document.querySelector("#share-select").onchange()');
  await fill("share-author","Puzzle Studio");
  await fill("share-tags","camera, classic");
  await click("#build-share");
  await has("#share-status","Share code ready");
  const code=await evaluate('document.querySelector("#share-output").value');
  assert.match(code,/^MP2\./);
  await click("#copy-share");
  await waitFor(()=>evaluate('document.querySelector("#share-status").textContent.match(/copied|selected/i)?.[0]'));
  await click("#download-card");
  await click("#download-qr");
  const cardFile=join(downloads,"moonpicross-card.png"), qrFile=join(downloads,"moonpicross-qr.png");
  for (const file of [cardFile,qrFile]) {
    const png=await waitFor(()=>readFile(file));
    assert.equal(png.subarray(0,8).toString("hex"),"89504e470d0a1a0a");
  }
  await chooseFile(join(folder,"test-png.png"),"#qr-import");
  await has("#import-status","No supported, readable share QR");
  await chooseFile(qrFile,"#qr-import");
  await has("#import-status","Verified puzzle added");
  assert.equal(await evaluate('document.querySelector("#share-input").value'), code);
  await click("#share-import");
  await has("#import-status","already in your library");
  await fill("share-input",code.slice(0,-1)+(code.endsWith("0")?"1":"0"));
  await click("#share-import");
  await has("#import-status","checksum mismatch");
  await fill("share-input","A".repeat(24001));
  await click("#share-import");
  await has("#import-status","exceeds the input limit");
  await evaluate("flushSave()");
  const beforeBad = await evaluate('[localStorage.getItem(storageKey), JSON.stringify(state.custom)]');
  await evaluate(`(() => {
    const original = analyze;
    window.rejectedSolveCalls = 0;
    analyze = (...args) => { window.rejectedSolveCalls++; return original(...args); };
    window.restoreAnalyze = () => { analyze = original; };
  })()`);
  const badClue = "1.00000000000000001";
  const badShare = version => evaluate(`(async()=>{
    const raw = '{"version":'+${version}+',"width":1,"height":1,"name":"Fractional","description":"","author":"","tags":[],"rows":[[${badClue}]],"cols":[[1]]}';
    const bytes = shareEncoder.encode(raw);
    const packed = ${version}===2 ? await shareTransform(bytes,new CompressionStream("deflate"),shareJSONMax) : bytes;
    return "MP"+${version}+"."+shareBase64(packed)+"."+await shareDigest(packed);
  })()`);
  for (const version of [1,2]) {
    await fill("share-input",await badShare(version));
    await click("#share-import");
    await has("#import-status","Invalid clue:");
  }
  await unlink(qrFile);
  await evaluate(`shareQR(${JSON.stringify(await badShare(2))})`);
  await click("#download-qr");
  await waitFor(()=>readFile(qrFile));
  await evaluate('feedback("import-status","")');
  await chooseFile(qrFile,"#qr-import");
  await has("#import-status","Invalid clue:");
  assert.deepEqual(await evaluate('[localStorage.getItem(storageKey), JSON.stringify(state.custom)]'),beforeBad);
  await go("create");
  for (const value of ["1.5",badClue]) {
    const invalidFile=join(folder,"fractional.json");
    await writeFile(invalidFile,'{"version":1,"rows":[['+value+']],"cols":[[1]]}');
    await chooseFile(invalidFile);
    await has("#create-status","Invalid clue:");
  }
  await go("settings");
  const fractionalBackup=join(folder,"fractional-backup.json");
  const invalidSave=JSON.parse(beforeBad[0]);
  invalidSave.custom[0].puzzle={version:1,rows:[["RAW_CLUE"]],cols:[[1]]};
  await writeFile(fractionalBackup,JSON.stringify(invalidSave).replace('"RAW_CLUE"',badClue));
  await chooseFile(fractionalBackup,"#restore");
  await has("#notice","Backup rejected. Invalid clue:");
  assert.equal(await evaluate('document.getElementById("apply-backup").hidden'),true);
  assert.deepEqual(await evaluate('[localStorage.getItem(storageKey), JSON.stringify(state.custom)]'),beforeBad);
  assert.equal(await evaluate("window.rejectedSolveCalls"),0);
  await evaluate("window.restoreAnalyze()");
  const fractionalSave=await readFile(fractionalBackup,"utf8");
  const beforeRecovery=await evaluate("localStorage.getItem(recoveryKey)");
  await evaluate(`localStorage.setItem(recoveryKey,${JSON.stringify(beforeBad[0])}); localStorage.setItem(storageKey,${JSON.stringify(fractionalSave)})`);
  await reloadStudio();
  await has("#notice","Invalid clue:");
  assert.deepEqual(await evaluate("[localStorage.getItem(storageKey),localStorage.getItem(recoveryKey),state.custom.length]"),
    [fractionalSave,beforeBad[0],0]);
  await evaluate(`localStorage.setItem(storageKey,${JSON.stringify(beforeBad[0])}); {
    const prior=${JSON.stringify(beforeRecovery)};
    if (prior===null) localStorage.removeItem(recoveryKey);
    else localStorage.setItem(recoveryKey,prior);
  }`);
  await reloadStudio();
  await waitFor(()=>evaluate('document.readyState==="complete" && typeof state !== "undefined" && state.custom.length>0'));
  await go("share");
  const legacyCode = await evaluate(`encodeShare({...state.custom.find(entry=>entry.id===${JSON.stringify(shareId)}),
    name:"Legacy MP1 Photo",author:"",tags:[]},1)`);
  await fill("share-input",legacyCode);
  await click("#share-import");
  await has("#import-status","Verified puzzle added");
  await fill("share-input",await evaluate(`encodeShare({name:"Unverified",description:"",author:"",tags:[],
    puzzle:{version:1,rows:[[1],[1]],cols:[[1],[1]]}})`));
  await click("#share-import");
  await has("#import-status","Multiple solutions");
  await fill("share-input",await evaluate(`(async()=>{
    const packed=await shareTransform(shareEncoder.encode("x".repeat(12500)),new CompressionStream("deflate"),12000);
    return "MP2."+shareBase64(packed)+"."+await shareDigest(packed);
  })()`));
  await click("#share-import");
  await has("#import-status","oversized share payload");
  await evaluate('shareQR("A".repeat(1601))');
  await has("#qr-status","Use the full text code.");

  await go("library");
  await count("#builtins .card",40);
  await fill("search","classic");
  await evaluate('document.getElementById("search").dispatchEvent(new Event("input"))');
  await count("#custom .card",1);
  await has("#custom","#classic");
  await fill("search","");
  await evaluate('document.getElementById("search").dispatchEvent(new Event("input"))');
  await go("daily");
  await waitFor(()=>evaluate('!document.querySelector("#daily-page").hidden'));
  const today=await evaluate("dailyToday()");
  assert.equal(await evaluate('document.querySelector("#daily-date").value'),today);
  const beforeMidnight = await evaluate('dateFromTime(Date.parse("2026-03-31T23:59:59.999Z"))');
  assert.equal(beforeMidnight,"2026-03-31");
  assert.equal(await evaluate('dateFromTime(Date.parse("2026-04-01T00:00:00.000Z"))'),"2026-04-01");
  const todayPuzzle = await evaluate("JSON.stringify(dailyEntry(dailyToday()))");
  for (const timezoneId of ["Asia/Shanghai","America/Los_Angeles","Etc/UTC"]) {
    await send("Emulation.setTimezoneOverride",{timezoneId});
    assert.equal(await evaluate("JSON.stringify(dailyEntry(dailyToday()))"),todayPuzzle);
  }
  const ordinary = await evaluate("JSON.stringify([state.records,state.best,state.journey.levels])");
  const playDay = async (date, assisted = false) => {
    await go("daily/"+date);
    await has("#daily-name",date);
    await click("#daily-start");
    await waitFor(()=>evaluate(`game?.entry.daily && game.entry.id===${JSON.stringify(date)}`),date);
    await evaluate(`(()=>{
      const cells=Array.from(document.querySelectorAll("#board .cell"));
      if (${assisted}) {
        document.getElementById(game.solution[0] ? "cross-mode" : "fill-mode").click();
        cells[0].click();
        document.getElementById("hint").click();
      }
    })()`);
    if (assisted) await has("#status","answer key");
    await evaluate(`(()=>{
      const cells=Array.from(document.querySelectorAll("#board .cell"));
      document.getElementById("fill-mode").click();
      cells.forEach((cell,i)=>{if (game.solution[i]===1 && game.marks[i]!==1) cell.click()});
      document.getElementById("cross-mode").click();
      cells.forEach((cell,i)=>{if (game.solution[i]===0 && game.marks[i]!==0) cell.click()});
    })()`);
    await has("#finish-summary","Daily challenge");
    await click("#open-result");
    await has("#daily-history",date);
  };
  await playDay("2026-02-01",true);
  await playDay("2026-02-02");
  await playDay("2026-02-02");
  await has("#daily-history","2 attempts");
  assert.equal(await evaluate("JSON.stringify([state.records,state.best,state.journey.levels])"),ordinary);
  await reloadStudio();
  await has("#daily-history","2026-02-01");
  await has("#daily-stats","2 days");
  await go("settings");
  await waitFor(()=>evaluate('!document.querySelector("#settings-page").hidden'));
  await unlink(modernBackup);
  await click("#backup");
  const sharedBackup=JSON.parse(await waitFor(()=>readFile(modernBackup,"utf8")));
  assert.equal(sharedBackup.version,4);
  assert.equal(sharedBackup.daily.records["2026-02-02"].attempts,2);
  assert.equal(sharedBackup.daily.records["2026-02-01"].hints,1);
  assert.equal(sharedBackup.daily.records["2026-02-01"].first.errors,1);
  assert.equal(sharedBackup.daily.records["2026-02-02"].clean,2);
  assert.ok(sharedBackup.custom.some(puzzle=>puzzle.author==="Puzzle Studio" && puzzle.tags.includes("camera")));
  await chooseFile(modernBackup,"#restore");
  await has("#notice","Backup is valid");
  await click("#apply-backup");
  await has("#notice","Backup restored");
  await go("daily-records");
  await has("#daily-history","2026-02-02");

  await go("records");
  await has("#results","First completion");
  const key = "moonpicross-studio-v1";
  await evaluate('localStorage.setItem("moonpicross-studio-v1", "{ damaged")');
  await reloadStudio();
  await has("#notice", "Recovered the previous valid autosave");
  await has("#results", "First completion");
  await evaluate('localStorage.clear()');
  const legacy = {version:1, settings:{theme:"dark"}, custom:[], progress:{}, favorites:["diamond"], recent:[], records:[], completed:[]};
  await evaluate("localStorage.setItem(" + JSON.stringify(key) + "," + JSON.stringify(JSON.stringify(legacy)) + ")");
  await reloadStudio();
  await waitFor(
    () => evaluate('document.readyState === "complete" && document.documentElement?.dataset?.theme === "dark"'),
    "legacy theme after document and app initialization",
  );
  await go("library");
  await waitFor(() => evaluate(`document.querySelector('[data-id="diamond"] .card-head button')?.getAttribute("aria-pressed") === "true"`), "legacy favorite");
  await evaluate('localStorage.setItem("moonpicross-studio-v1", "{broken"); localStorage.setItem("moonpicross-studio-v1-recovery", "{also broken")');
  await reloadStudio();
  await has("#notice", "It has been preserved");
  await click('[data-id="diamond"] .card-head button');
  await has("#notice", "Autosave failed");
  assert.equal(await evaluate('localStorage.getItem("moonpicross-studio-v1")'), "{broken");
  const v2 = {...legacy,version:2,drafts:{},progress:{
    diamond:{marks:[1,...Array(24).fill(-1)],elapsed:3000,errors:1,hints:0,undos:1,
      undo:["0".repeat(25)],redo:[]}
  }};
  const v2Raw=JSON.stringify(v2);
  await evaluate("localStorage.setItem("+JSON.stringify(key)+","+JSON.stringify(v2Raw)+")");
  await reloadStudio();
  await waitFor(()=>evaluate('JSON.parse(localStorage.getItem("moonpicross-studio-v1")).version===4'),"v2 migration persisted");
  assert.equal(await evaluate('state.progress.diamond.marks[0]'),1);
  assert.equal(await evaluate('state.progress.diamond.undo.length'),1);
  assert.equal(await evaluate('localStorage.getItem("moonpicross-studio-v1-recovery")'),v2Raw);
  const v3Path=join(folder,"legacy-v3-backup.json");
  const {daily:ignoredDaily,...v3}=sharedBackup;
  await writeFile(v3Path,JSON.stringify({...v3,version:3}));
  await go("settings");
  await waitFor(()=>evaluate('!document.getElementById("settings-page").hidden'));
  await chooseFile(v3Path,"#restore");
  await has("#notice","Backup is valid");
  await click("#apply-backup");
  await has("#notice","Backup restored");
  assert.equal(await evaluate("state.version"),4);
  assert.ok(await evaluate('state.journey.images.length>0 && state.journey.badges.includes("chapter")'));
  assert.equal(await evaluate("Object.keys(state.daily.records).length"),0);
  const validOther=await evaluate('JSON.stringify({...state,settings:{...state.settings,theme:"light"}})');
  await chooseFile(modernBackup,"#restore");
  await has("#notice","Backup is valid");
  await evaluate("localStorage.setItem("+JSON.stringify(key)+","+JSON.stringify(validOther)+")");
  await click("#apply-backup");
  await has("#notice","Another tab changed");
  assert.equal(await evaluate('localStorage.getItem("moonpicross-studio-v1")'),validOther);
  await reloadStudio();
  await waitFor(()=>evaluate('!document.getElementById("settings-page").hidden'));
  await chooseFile(modernBackup,"#restore");
  await has("#notice","Backup is valid");
  await click("#apply-backup");
  await has("#notice","Backup restored");
  await waitFor(()=>evaluate('document.readyState === "complete" && typeof state !== "undefined" && Object.keys(state.daily.records).length===2'));
  const actualSave = await evaluate('localStorage.getItem("moonpicross-studio-v1")');
  await chooseFile(modernBackup,"#restore");
  await has("#notice","Backup is valid");
  await evaluate(`(() => {
    const write = Storage.prototype.setItem;
    window.restoreStorageWriter = () => { Storage.prototype.setItem = write; };
    Storage.prototype.setItem = function(key,value) {
      if (key === "moonpicross-studio-v1") throw new DOMException("simulated quota","QuotaExceededError");
      return write.call(this,key,value);
    };
  })()`);
  // Make the restore perform a real write, rather than a no-op byte-for-byte replacement.
  const changedBackup=join(folder,"quota-restore.json");
  const otherTheme=JSON.parse(actualSave).settings.theme==="dark" ? "light" : "dark";
  await writeFile(changedBackup,JSON.stringify({...sharedBackup,settings:{...sharedBackup.settings,theme:otherTheme}}));
  await evaluate('feedback("notice","")');
  await chooseFile(changedBackup,"#restore");
  await has("#notice","Backup is valid");
  await click("#apply-backup");
  await has("#notice","simulated quota");
  assert.equal(await evaluate('localStorage.getItem("moonpicross-studio-v1")'),actualSave);
  await evaluate("restoreStorageWriter()");
  const future = JSON.stringify({...sharedBackup,version:999}).replace('"version":999','"futureValue":1.00000000000000001,"version":999');
  await evaluate("localStorage.setItem("+JSON.stringify(key)+","+JSON.stringify(future)+")");
  await reloadStudio();
  await has("#notice","newer Studio");
  await click("#backup");
  assert.equal(await waitFor(()=>readFile(join(downloads,"moonpicross-newer-save.json"),"utf8")),future);
  await chooseFile(modernBackup,"#restore");
  await has("#notice","Backup is valid");
  await click("#apply-backup");
  await has("#notice","Autosave failed");
  assert.equal(await evaluate('localStorage.getItem("moonpicross-studio-v1")'),future);
  await evaluate("localStorage.setItem("+JSON.stringify(key)+","+JSON.stringify(actualSave)+")");
  await reloadStudio();
  await waitFor(()=>evaluate('document.readyState === "complete" && typeof state !== "undefined" && Object.keys(state.daily.records).length===2'));
  await go("create");
  await waitFor(()=>evaluate('!document.querySelector("#create-page").hidden && Boolean(drawing)'));
  await click("#draw-copy");
  await has("#create-status","separate draft copy");
  const savedOriginal=await evaluate("drawing.key");
  await fill("width","7");
  await fill("height","9");
  await click("#draw-resize");
  await has("#create-status","Resized copy");
  await count("#drawing .cell",63);
  assert.equal(await evaluate(`Object.hasOwn(state.drafts,${JSON.stringify(savedOriginal)})`),true);
  const routes=await evaluate('Array.from(document.querySelectorAll("nav [data-route]"), link=>link.dataset.route)');
  assert.equal(new Set(routes).size,routes.length);
  for (const name of routes) {
    await go(name);
    await waitFor(()=>evaluate(`!document.getElementById(${JSON.stringify(name+"-page")}).hidden && document.title.endsWith("MoonPicross Studio")`),name+" route");
  }
  assert.equal(await evaluate('performance.getEntriesByType("resource").some(({name})=>/^https?:/.test(name))'),false);

  // Accepted metadata must survive disk, restore, an editor round trip and MP2.
  const art={version:1,rows:[[2]],cols:[[1],[1]],name:"Ink drawing",description:"  Two cells.  ",
    author:"Studio author",tags:["pen, ink","蓝色"],category:"Objects",difficulty:"Starter"};
  const artFile=join(folder,"authored.json");
  await writeFile(artFile,JSON.stringify(art));
  await go("create");
  await waitFor(()=>evaluate('route==="create"'));
  await chooseFile(artFile); await has("#create-status","Unique solution");
  await click("#save-custom"); await has("#create-status","Saved");
  const artId=await evaluate("drawing.id");
  await reloadStudio(); await has("#create-status","Draft restored");
  await go("create/"+artId); await has("#create-status","Draft restored");
  await click("#verify"); await has("#create-status","Unique solution");
  await click("#export-custom");
  const exportedArt=join(downloads,"ink-drawing.json");
  assert.deepEqual(JSON.parse(await waitFor(()=>readFile(exportedArt,"utf8"))),art);
  await chooseFile(exportedArt); await has("#create-status","Unique solution");
  assert.equal(await evaluate("drawing.marks.join('')"),"11");
  await go("share/"+artId); await waitFor(()=>evaluate('route==="share"'));
  await click("#build-share"); await has("#share-status","Share code ready");
  const encodedArt=await evaluate('document.getElementById("share-output").value');
  assert.deepEqual(await evaluate('decodeShare('+JSON.stringify(encodedArt)+')'),{
    puzzle:{version:1,rows:art.rows,cols:art.cols},name:art.name,description:art.description,
    author:art.author,tags:art.tags,category:art.category,difficulty:art.difficulty});
  await evaluate('flushSave()');
  const initial=await evaluate("localStorage.getItem(storageKey)");
  const dup='"rows":[[0]],"r\\u006fws":[[1]]';
  for (const version of [1,2]) {
    const raw='{"version":'+version+',"name":"Collision","description":"","author":"","tags":[],"width":1,"height":1,'+dup+',"cols":[[1]]}';
    const code=await evaluate('(async()=>{const b=shareEncoder.encode('+JSON.stringify(raw)+'); const data='+
      (version===2?'await shareTransform(b,new CompressionStream("deflate"),12000)':'b')+
      ';return "MP'+version+'."+shareBase64(data)+"."+await shareDigest(data)})()');
    await fill("share-input",code);
    await evaluate('feedback("import-status","")');
    await click("#share-import"); await has("#import-status","Duplicate JSON field");
  }
  await go("settings"); await waitFor(()=>evaluate('route==="settings"'));
  for (const [puzzle,reason] of [
    ['{"version":1,'+dup+',"cols":[[1]]}',"Duplicate JSON field"],
    ['{"version":1,"rows":[[1],[1]],"cols":[[1],[1]]}',"Multiple solutions"],
    ['{"version":1,"rows":[[1]],"cols":[[]]}',"No solution"],
    [await readFile(limitPuzzle,"utf8"),"Search budget reached"]
  ]) {
    const bad=JSON.parse(initial);
    bad.custom.push({id:"custom-"+crypto.randomUUID(),name:"Test",description:"",puzzle:"PUZZLE_HERE"});
    const text=JSON.stringify(bad).replace('"PUZZLE_HERE"',puzzle);
    const path=join(folder,"rejected-library.json");
    await writeFile(path,text);
    await chooseFile(path,"#restore"); await has("#notice",reason);
    assert.equal(await evaluate('document.getElementById("apply-backup").hidden'),true);
    assert.equal(await evaluate("localStorage.getItem(storageKey)"),initial);
  }
  const invalidId=JSON.parse(initial);
  invalidId.custom[0].id=[invalidId.custom[0].id];
  const invalidIdFile=join(folder,"array-id.json");
  await writeFile(invalidIdFile,JSON.stringify(invalidId));
  await chooseFile(invalidIdFile,"#restore"); await has("#notice","Invalid Studio backup");
  assert.equal(await evaluate("localStorage.getItem(storageKey)"),initial);
  // Start from empty storage; the shared puzzle and the full backup must each stand alone.
  await evaluate('localStorage.clear()');
  await reloadStudio(); await waitFor(()=>evaluate('document.readyState==="complete" && typeof route!=="undefined" && route==="settings" && !document.body.inert'));
  await go("share"); await waitFor(()=>evaluate('route==="share"'));
  await fill("share-input",encodedArt); await click("#share-import"); await has("#import-status","Verified puzzle added");
  const imported=await evaluate('state.custom.map(({id,...entry})=>entry)');
  assert.deepEqual(imported,[{puzzle:{version:1,rows:art.rows,cols:art.cols},name:art.name,
    description:art.description,author:art.author,tags:art.tags,category:art.category,difficulty:art.difficulty}]);
  await go("settings"); await waitFor(()=>evaluate('route==="settings"'));
  const fullBackup=join(folder,"lifecycle-backup.json");
  await writeFile(fullBackup,initial);
  await chooseFile(fullBackup,"#restore"); await has("#notice","Backup is valid"); await click("#apply-backup");
  await has("#notice","Backup restored");
  assert.deepEqual(JSON.parse(await evaluate("localStorage.getItem(storageKey)")),JSON.parse(initial));
  // Two real tabs attempt to write the same file-origin store.
  const extra=await send("Target.createTarget",{url:pathToFileURL(resolve("studio/index.html")).href+"#settings"});
  const otherPage=await waitFor(async()=>(await (await fetch("http://127.0.0.1:"+port+"/json/list")).json())
    .find(item=>item.id===extra.targetId)?.webSocketDebuggerUrl,"second Studio tab");
  const other=new WebSocket(otherPage);
  try {
    await once(other,"open",{signal:AbortSignal.timeout(5000)});
    let seq=0;
    async function otherValue(expression) {
      const reply=once(other,"message",{signal:AbortSignal.timeout(5000)});
      other.send(JSON.stringify({id:++seq,method:"Runtime.evaluate",params:{expression,returnByValue:true}}));
      const out=JSON.parse((await reply)[0].data);
      assert.ok(!out.result.exceptionDetails,JSON.stringify(out.result.exceptionDetails));
      return out.result.result.value;
    }
    await waitFor(()=>otherValue('typeof route!=="undefined" && route==="settings"'),"second tab initialized");
    assert.equal(await otherValue("localStorage.getItem(storageKey)"),await evaluate("localStorage.getItem(storageKey)"));
    const beforeWrite=await evaluate("localStorage.getItem(storageKey)");
    assert.equal(await otherValue('document.getElementById("error-feedback").click();localStorage.getItem(storageKey)'),beforeWrite);
    assert.match(await otherValue('document.getElementById("notice").textContent'),/Another tab has the save open/);
    await click("#error-feedback");
    const changed=await evaluate("localStorage.getItem(storageKey)");
    assert.notEqual(changed,beforeWrite);
    await otherValue('document.getElementById("theme").onchange()');
    assert.equal(await evaluate("localStorage.getItem(storageKey)"),changed);
  } finally { other.close(); await send("Target.closeTarget",{targetId:extra.targetId}); }
  // An abandoned worker must settle before it can update a later screen.
  assert.match(await evaluate('(async()=>{ const work=compute("generate_square",20,7,"",45).then(()=> "completed", e=>e.message); history.replaceState(null,"","#library");routePage();return await work })()'),/cancelled/);
  assert.equal(await evaluate('jobs.size'),0);
  passed = true;
  console.log("Studio product and disk round trip passed: " + folder);
  }
} finally {
  // SIGKILL leaves exitCode null on POSIX. The crash probe already awaited
  // exit, and its CDP socket may still look open after the synchronous restart.
  if (socket?.readyState === WebSocket.OPEN && browser.exitCode === null && browser.signalCode === null) {
    try {
      socket.send(JSON.stringify({id: -1, method: "Browser.close"}));
      await once(browser, "exit", {signal: AbortSignal.timeout(2500)});
    } catch {
      // A stalled or already disconnected browser falls back to terminating our child.
    }
  }
  if (browser.exitCode === null && browser.signalCode === null) {
    const exit = once(browser, "exit", {signal: AbortSignal.timeout(5000)});
    browser.kill();
    try {
      await exit;
    } catch (error) {
      if (passed) throw error;
    }
  }
  socket?.close();
  if (passed) {
    const reopen=spawn(edge,[...runnerFlags,"--headless=new","--no-first-run","--disable-background-networking",
      "--remote-debugging-port=0","--user-data-dir="+profile,pathToFileURL(resolve("studio/index.html")).href+"#daily-records"],
      {windowsHide:true,stdio:["ignore","ignore","inherit"]});
    let client;
    try {
      const endpoint = await waitFor(async()=>{
        if (reopen.exitCode !== null) throw Error("Browser restart failed: "+reopen.exitCode);
        const port=(await readFile(join(profile,"DevToolsActivePort"),"utf8")).split("\n")[0];
        const list=await (await fetch("http://127.0.0.1:"+port+"/json/list",{signal:AbortSignal.timeout(2000)})).json();
        return list.find(target=>target.url.endsWith("#daily-records"))?.webSocketDebuggerUrl;
      },"reopened offline page");
      client=new WebSocket(endpoint);
      await once(client,"open",{signal:AbortSignal.timeout(5000)});
      await waitFor(async()=>{
        const reply=once(client,"message",{signal:AbortSignal.timeout(2000)});
        client.send(JSON.stringify({id:1,method:"Runtime.evaluate",params:{
          expression:'document.querySelector("#daily-history")?.textContent.includes("2026-02-02 UTC")',returnByValue:true}}));
        return JSON.parse((await reply)[0].data).result?.result?.value;
      },"saved daily history after a full browser restart");
    } finally {
      if (client?.readyState===WebSocket.OPEN) client.send(JSON.stringify({id:2,method:"Browser.close"}));
      try { if (reopen.exitCode===null) await once(reopen,"exit",{signal:AbortSignal.timeout(3000)}); }
      finally { if (reopen.exitCode===null) reopen.kill(); client?.close(); }
    }
    console.log("Offline candidate and persisted browser profile passed");
    const anchor = await realpath(folder);
    const target = await realpath(profile);
    if (relative(anchor, target) !== "profile") throw new Error("Unexpected browser profile path");
    await rm(target, {recursive:true, force:true, maxRetries:4, retryDelay:100});
  }
}
