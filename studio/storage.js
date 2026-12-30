"use strict";

const storageKey = "moonpicross-studio-v1";
const puzzleLimit = 150, recordLimit = 500, backupLimit = 2 * 1024 * 1024;
const recoveryKey = storageKey + "-recovery";
const draftLimit = 32, historyLimit = 24;
const packMarks = marks => marks.map(mark => mark + 1).join("");
const unpackMarks = packed => Array.from(packed, digit => Number(digit) - 1);
const packHistory = model => ({undo:model.undo.map(packMarks), redo:model.redo.map(packMarks)});
const unpackHistory = model => ({undo:model.undo.map(unpackMarks), redo:model.redo.map(unpackMarks)});
const saveVersion = 4;
const maxTime = 365 * 24 * 60 * 60 * 1000;
const freshState = () => ({version: saveVersion, daily:freshDaily(), drafts: {}, journey:freshJourney(), settings: {theme:"light", errors:true}, best:{}, custom: [], progress: {},
  favorites: [], recent: [], records: [], completed: []});

const tallyLimit = 1_000_000;
function addTally(value, increment = 1, limit = tallyLimit) {
  if (increment <= limit - value) return value + increment;
  feedback("notice","A statistics counter reached its maximum. Further increments are not recorded.","error");
  return limit;
}

// HTML text inputs remove line breaks and textareas normalize CRLF. Preserve
// original strings on a round trip unless the user edits that field.
const originalText = new WeakMap();
function putText(id, raw) {
  const field = $(id);
  field.value = raw;
  originalText.set(field, {raw, display:field.value});
}
function readText(id) {
  const field = $(id), original = originalText.get(field);
  return original?.display === field.value ? original.raw : field.value;
}

function isBetterScore(candidate, best) {
  return !best || candidate.elapsed < best.elapsed ||
    (candidate.elapsed === best.elapsed && (candidate.errors < best.errors ||
      (candidate.errors === best.errors && candidate.hints < best.hints)));
}
function puzzleExtras(entry, retainSource = true) {
  const extras = {};
  if (entry?.category !== undefined && entry.category !== "Custom") {
    if (!["Animals","Plants","Objects","Landscapes","Shapes","Symbols"].includes(entry.category)) throw Error("Invalid puzzle category.");
    extras.category = entry.category;
  }
  if (entry?.difficulty !== undefined && entry.difficulty !== "") {
    if (!["Starter","Standard","Advanced","Challenge"].includes(entry.difficulty)) throw Error("Invalid puzzle difficulty.");
    extras.difficulty = entry.difficulty;
  }
  if (entry?.author !== undefined) {
    if (typeof entry.author !== "string" || entry.author.length>60) throw Error("Invalid author alias.");
    extras.author=entry.author;
  }
  if (entry?.tags !== undefined) {
    if (!Array.isArray(entry.tags) || entry.tags.length>8 || !entry.tags.every(tag=>
      typeof tag==="string" && tag.trim() && tag.length<=24)) throw Error("Invalid sharing tags.");
    extras.tags=[...entry.tags];
  }
  if (retainSource && entry?.source !== undefined) {
    if (entry.source !== "image") throw Error("Invalid puzzle source.");
    extras.source = entry.source;
  }
  return extras;
}
// Save and share schemas use integers for all numeric fields. Validate the
// original tokens before using JSON.parse's numbers or its last-key-wins objects.
class InvalidEnvelope extends Error {}
function exactInputInteger(token) {
  if (!/^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(token)) return NaN;
  const [mantissa, exponent = "0"] = token.toLowerCase().split("e");
  const places = (mantissa.split(".")[1] ?? "").length;
  const digits = mantissa.replace(/[.-]/g,"");
  let trailing = 0;
  while (trailing < digits.length && digits[digits.length-1-trailing] === "0") trailing++;
  const number = Number(token);
  return Number.isSafeInteger(number) && (trailing === digits.length || Number(exponent) >= places-trailing) ? number : NaN;
}
function parseEnvelope(source, limit) {
  if (typeof source !== "string" || source.length > limit) throw new InvalidEnvelope("Invalid JSON size.");
  const data = JSON.parse(source);
  const stack = [];
  const tokens = /"(?:\\[\s\S]|[^"\\])*"\s*:?|[{}\[\]]|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  let clueKey = false;
  for (const [token] of source.matchAll(tokens)) {
    if (token[0] === '"') {
      if (!token.endsWith(":")) continue;
      const key = JSON.parse(token.slice(0,-1));
      const keys = stack.at(-1)?.keys;
      if (keys?.has(key)) throw new InvalidEnvelope("Duplicate JSON field: " + key);
      keys?.add(key);
      clueKey = key === "rows" || key === "cols";
    } else if (token === "{" || token === "[") {
      if (stack.length >= 16) throw new InvalidEnvelope("JSON nesting limit exceeded.");
      stack.push({keys:token === "{" ? new Set() : null, clues:clueKey || stack.at(-1)?.clues});
      clueKey = false;
    } else if (token === "}" || token === "]") {
      stack.pop();
    } else {
      if (!Number.isSafeInteger(exactInputInteger(token))) {
        throw new InvalidEnvelope(stack.at(-1)?.clues ? "Invalid clue: expected an exact positive integer." :
          "Expected an exact, safe integer in saved or shared data.");
      }
    }
  }
  return data;
}

function verifyState(source, builtins, validate) {
  let data = parseEnvelope(source, backupLimit);
  if (data?.version === 1 && data.progress && typeof data.progress === "object" && !Array.isArray(data.progress)) {
    data = {...data, version:2, drafts:{},
      progress:Object.fromEntries(Object.entries(data.progress ?? {}).map(
        ([id, item]) => [id, {...item, undo:[], redo:[]}]))};
  }
  function require(ok) {
    if (!ok) throw Error("Invalid Studio backup or saved data.");
  }
  const object = v => v && typeof v === "object" && !Array.isArray(v);
  const text = (v, min, max) => typeof v === "string" && v.length >= min && v.length <= max;
  const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const tally = v => object(v) && int(v.elapsed, maxTime) &&
    ["errors", "hints", "undos"].every(k => int(v[k], tallyLimit));
  require(object(data) && [2,3,4].includes(data.version) && object(data.settings) &&
    ["light","dark"].includes(data.settings.theme));
  require(Array.isArray(data.custom) && data.custom.length <= puzzleLimit);
  const puzzles = new Map(builtins.map(entry => [entry.id, entry.puzzle]));
  const custom = data.custom.map(entry => {
    require(object(entry) && typeof entry.id === "string" && /^custom-[a-f0-9-]{36}$/.test(entry.id) && !puzzles.has(entry.id) &&
      text(entry.name, 1, 80) && entry.name.trim() && text(entry.description, 0, 500));
    const puzzle = validate(JSON.stringify(entry.puzzle));
    require(puzzle && !puzzle.error);
    puzzles.set(entry.id, puzzle);
    const extras = puzzleExtras(entry);
    let pattern;
    if (extras.source === "image") {
      const width = puzzle.cols.length, height = puzzle.rows.length;
      require(text(entry.pattern,width*height,width*height) && /^[12]+$/.test(entry.pattern));
      pattern = entry.pattern;
      const clues = JSON.parse(globalThis.derive_grid(width,height,pattern.replaceAll("1","0").replaceAll("2","1")));
      require(JSON.stringify(clues) === JSON.stringify(puzzle));
    }
    return {id:entry.id, name:entry.name, description:entry.description, puzzle,...extras,pattern};
  });
  const ids = entries => {
    require(Array.isArray(entries) && entries.length <= puzzles.size &&
      entries.every(id => typeof id === "string" && puzzles.has(id)) && new Set(entries).size === entries.length);
    return [...entries];
  };
  require(object(data.progress) && Array.isArray(data.records) && data.records.length <= recordLimit);
  function history(model, length) {
    return Object.fromEntries(["undo", "redo"].map(key => {
      require(Array.isArray(model[key]) && model[key].length <= historyLimit &&
        model[key].every(frame => text(frame, length, length) && /^[012]+$/.test(frame)));
      return [key, [...model[key]]];
    }));
  }
  require(object(data.drafts) && Object.keys(data.drafts).length <= draftLimit);
  const drafts = Object.fromEntries(Object.entries(data.drafts).map(([key, draft]) => {
    require(/^[a-f0-9-]{36}$/.test(key) && object(draft) &&
      (draft.id === undefined || custom.some(entry => entry.id === draft.id)) &&
      text(draft.name, 0, 80) && text(draft.description, 0, 500) &&
      int(draft.width, 30) && draft.width > 0 && int(draft.height, 30) && draft.height > 0 &&
      typeof draft.preview === "boolean");
    const length = draft.width * draft.height;
    require(text(draft.marks, length, length) && /^[012]+$/.test(draft.marks));
    return [key, {id:draft.id || undefined, name:draft.name, description:draft.description,
      width:draft.width, height:draft.height, marks:draft.marks, preview:draft.preview, ...puzzleExtras(draft),
      ...history(draft, length)}];
  }));
  function verifyProgress(puzzle,draft) {
    require(puzzle && tally(draft) && (draft.paused === undefined || typeof draft.paused === "boolean") && Array.isArray(draft.marks) &&
      draft.marks.length === puzzle.cols.length * puzzle.rows.length &&
      draft.marks.every(mark => [-1, 0, 1].includes(mark)));
    return {marks:draft.marks, elapsed:draft.elapsed, paused:draft.paused === true, errors:draft.errors,
      hints:draft.hints, undos:draft.undos, ...history(draft,draft.marks.length)};
  }
  const progress=Object.fromEntries(Object.entries(data.progress).map(([id,draft])=>[id,verifyProgress(puzzles.get(id),draft)]));
  const completed = new Set();
  const records = data.records.map(record => {
    require(tally(record) && text(record.id, 1, 80) && text(record.name, 1, 80) &&
      int(record.width, 30) && record.width > 0 && int(record.height, 30) && record.height > 0 &&
      int(record.completedAt, 8640000000000000) && typeof record.first === "boolean" &&
      (!record.first || !completed.has(record.id)));
    completed.add(record.id);
    return {id:record.id, name:record.name, width:record.width, height:record.height,
      completedAt:record.completedAt, first:record.first, elapsed:record.elapsed,
      errors:record.errors, hints:record.hints, undos:record.undos};
  });
  const settings = {...data.settings};
  require(settings.errors === undefined || typeof settings.errors === "boolean");
  for (const key of ["zoom","draw-zoom"]) {
    require(settings[key] === undefined || (int(settings[key], 44) && settings[key] >= 18));
  }
  const best = Object.create(null);
  if (data.best !== undefined) {
    require(object(data.best));
    for (const [id, score] of Object.entries(data.best)) {
      require(puzzles.has(id) && tally(score));
      best[id] = {elapsed:score.elapsed, errors:score.errors, hints:score.hints, undos:score.undos};
    }
  } else {
    for (const score of records) {
      if (puzzles.has(score.id) && isBetterScore(score,best[score.id])) best[score.id] = score;
    }
  }
  let journey = freshJourney();
  if (data.version === 2) {
    for (const score of records) recordJourney(journey,score,builtins);
    for (const id of ids(data.completed)) if (!journey.finished.includes(id)) journey.finished.push(id);
    for (const entry of custom) recordCreation(journey,entry.id);
  } else {
    const input = data.journey;
    const builtinIds = new Set(builtins.map(entry=>entry.id));
    const known = id => typeof id === "string" && (builtinIds.has(id) || /^custom-[a-f0-9-]{36}$/.test(id));
    function list(values, predicate, max=50000, unique=true) {
      require(Array.isArray(values) && values.length<=max && values.every(predicate) &&
        (!unique || new Set(values).size===values.length));
      return [...values];
    }
    require(object(input) && object(input.levels) && int(input.attempts,Number.MAX_SAFE_INTEGER) &&
      int(input.elapsed,Number.MAX_SAFE_INTEGER));
    let gap = false;
    const levels = {};
    for (const entry of chapters.flatMap(chapter=>journeyLevels(chapter,builtins))) {
      if (!Object.hasOwn(input.levels,entry.id)) { gap = true; continue; }
      const score = input.levels[entry.id];
      require(!gap && tally(score));
      levels[entry.id] = {elapsed:score.elapsed,hints:score.hints,errors:score.errors,undos:score.undos};
    }
    require(Object.keys(levels).length === Object.keys(input.levels).length);
    journey = {levels, badges:list(input.badges,id=>badges.some(([key])=>key===id),badges.length),
      created:list(input.created,id=>known(id)&&!builtinIds.has(id)),
      images:list(input.images,id=>known(id)&&!builtinIds.has(id)),
      finished:list(input.finished,known),recent:list(input.recent,known,3,false),
      attempts:input.attempts,elapsed:input.elapsed};
    const created = new Set(journey.created), finished = new Set(journey.finished);
    require(journey.images.every(id=>created.has(id)) && [...Object.keys(levels),...journey.recent].every(id=>finished.has(id)));
  }
  const daily=freshDaily();
  if (data.version===saveVersion) {
    require(object(data.daily) && object(data.daily.progress) && object(data.daily.records));
    for (const [date,draft] of Object.entries(data.daily.progress)) {
      require(dailyDate(date)!==null);
      daily.progress[date]=verifyProgress(dailyEntry(date).puzzle,draft);
    }
    function score(value) {
      require(tally(value));
      return {elapsed:value.elapsed,hints:value.hints,errors:value.errors,undos:value.undos};
    }
    for (const [date,record] of Object.entries(data.daily.records)) {
      require(dailyDate(date)!==null && object(record) && int(record.attempts,tallyLimit) && record.attempts>0 &&
        int(record.clean,record.attempts) && int(record.hints,Number.MAX_SAFE_INTEGER));
      const first=score(record.first),best=score(record.best);
      require(!isBetterScore(first,best) && record.hints>=Math.max(best.hints,first.hints) &&
        ((first.errors>0 && best.errors>0) || record.clean>=1));
      daily.records[date]={first,best,attempts:record.attempts,clean:record.clean,hints:record.hints};
    }
  }
  return {version:saveVersion, drafts, journey, daily, settings:{theme:settings.theme, errors:settings.errors ?? true,
    zoom:settings.zoom, "draw-zoom":settings["draw-zoom"]}, best, custom, progress,
    favorites:ids(data.favorites), recent:ids(data.recent), completed:ids(data.completed), records};
}

// localStorage acknowledgement can precede the browser's disk flush. Keep
// one strictly committed checkpoint, never silently prefer it over another save.
let checkpointDB, divergentCheckpoint;
async function openCheckpoint() {
  if (!releaseWriter || storageLocked || newerSave || checkpointDB) return;
  try {
    const row = await new Promise((resolve,reject) => {
      const open = indexedDB.open(storageKey + "-checkpoint",1);
      open.onupgradeneeded = () => open.result.createObjectStore("snapshots");
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(Error("Recovery storage blocked"));
      open.onsuccess = () => {
        checkpointDB = open.result;
        checkpointDB.onversionchange = () => { checkpointDB.close(); checkpointDB = null; };
        const read = checkpointDB.transaction("snapshots").objectStore("snapshots").get("latest");
        read.onerror = () => reject(read.error);
        read.onsuccess = () => resolve(read.result);
      };
    });
    if (row && typeof row.raw === "string" && row.raw !== currentRaw && Number.isFinite(row.time)) {
      divergentCheckpoint = row.raw;
      $("checkpoint-time").textContent = new Date(row.time).toLocaleString();
      $("checkpoint").hidden = false;
    }
  } catch (error) { checkpointWarning(error); }
}
function checkpointWarning(error) {
  feedback("notice","Crash recovery unavailable (" + error.name + "). Keep a backup in Settings.","error");
}
function checkpoint(raw) {
  if (!checkpointDB || divergentCheckpoint) return;
  try {
    const tx = checkpointDB.transaction("snapshots","readwrite",{durability:"strict"});
    tx.onabort = () => checkpointWarning(tx.error ?? Error("Recovery write failed"));
    tx.objectStore("snapshots").put({raw,time:Date.now()},"latest");
  } catch (error) { checkpointWarning(error); }
}
