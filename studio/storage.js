"use strict";

const storageKey = "moonpicross-studio-v1";
const puzzleLimit = 150, recordLimit = 500, backupLimit = 2 * 1024 * 1024;
const recoveryKey = storageKey + "-recovery";
const draftLimit = 32, historyLimit = 24;
const packMarks = marks => marks.map(mark => mark + 1).join("");
const unpackMarks = packed => Array.from(packed, digit => Number(digit) - 1);
const packHistory = model => ({undo:model.undo.map(packMarks), redo:model.redo.map(packMarks)});
const unpackHistory = model => ({undo:model.undo.map(unpackMarks), redo:model.redo.map(unpackMarks)});
const maxTime = 365 * 24 * 60 * 60 * 1000;
const freshState = () => ({version: 2, drafts: {}, settings: {theme:"light", errors:true}, best:{}, custom: [], progress: {},
  favorites: [], recent: [], records: [], completed: []});

function isBetterScore(candidate, best) {
  return !best || candidate.elapsed < best.elapsed ||
    (candidate.elapsed === best.elapsed && (candidate.errors < best.errors ||
      (candidate.errors === best.errors && candidate.hints < best.hints)));
}
function verifyState(data, builtins, validate) {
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
    ["errors", "hints", "undos"].every(k => int(v[k], 1000000));
  require(object(data) && data.version === 2 && object(data.settings) &&
    ["light","dark"].includes(data.settings.theme));
  require(Array.isArray(data.custom) && data.custom.length <= puzzleLimit);
  const puzzles = new Map(builtins.map(entry => [entry.id, entry.puzzle]));
  const custom = data.custom.map(entry => {
    require(object(entry) && /^custom-[a-f0-9-]{36}$/.test(entry.id) && !puzzles.has(entry.id) &&
      text(entry.name, 1, 80) && entry.name.trim() && text(entry.description, 0, 500));
    const puzzle = validate(JSON.stringify(entry.puzzle));
    require(puzzle && !puzzle.error);
    puzzles.set(entry.id, puzzle);
    return {id:entry.id, name:entry.name, description:entry.description, puzzle};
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
      width:draft.width, height:draft.height, marks:draft.marks, preview:draft.preview,
      ...history(draft, length)}];
  }));
  const progress = Object.fromEntries(Object.entries(data.progress).map(([id, draft]) => {
    const puzzle = puzzles.get(id);
    require(puzzle && tally(draft) && (draft.paused === undefined || typeof draft.paused === "boolean") && Array.isArray(draft.marks) &&
      draft.marks.length === puzzle.cols.length * puzzle.rows.length &&
      draft.marks.every(mark => [-1, 0, 1].includes(mark)));
    return [id, {marks:draft.marks, elapsed:draft.elapsed, paused:draft.paused === true, errors:draft.errors, hints:draft.hints, undos:draft.undos, ...history(draft, draft.marks.length)}];
  }));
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
  return {version:2, drafts, settings:{theme:settings.theme, errors:settings.errors ?? true,
    zoom:settings.zoom, "draw-zoom":settings["draw-zoom"]}, best, custom, progress,
    favorites:ids(data.favorites), recent:ids(data.recent), completed:ids(data.completed), records};
}
