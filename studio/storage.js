"use strict";

const storageKey = "moonpicross-studio-v1";
const puzzleLimit = 150, recordLimit = 500, backupLimit = 2 * 1024 * 1024;
const maxTime = 365 * 24 * 60 * 60 * 1000;
const freshState = () => ({version: 1, settings: {theme:"light"}, custom: [], progress: {},
  favorites: [], recent: [], records: [], completed: []});

function verifyState(data, builtins, validate) {
  function require(ok) {
    if (!ok) throw Error("Invalid Studio backup or saved data.");
  }
  const object = v => v && typeof v === "object" && !Array.isArray(v);
  const text = (v, min, max) => typeof v === "string" && v.length >= min && v.length <= max;
  const int = (v, max) => Number.isInteger(v) && v >= 0 && v <= max;
  const tally = v => object(v) && int(v.elapsed, maxTime) &&
    ["errors", "hints", "undos"].every(k => int(v[k], 1000000));
  require(object(data) && data.version === 1 && object(data.settings) &&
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
  const progress = Object.fromEntries(Object.entries(data.progress).map(([id, draft]) => {
    const puzzle = puzzles.get(id);
    require(puzzle && tally(draft) && Array.isArray(draft.marks) &&
      draft.marks.length === puzzle.cols.length * puzzle.rows.length &&
      draft.marks.every(mark => [-1, 0, 1].includes(mark)));
    return [id, {marks:draft.marks, elapsed:draft.elapsed, errors:draft.errors, hints:draft.hints, undos:draft.undos}];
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
  return {version:1, settings:{theme:data.settings.theme}, custom, progress,
    favorites:ids(data.favorites), recent:ids(data.recent), completed:ids(data.completed), records};
}
