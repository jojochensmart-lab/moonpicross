"use strict";

const chapters = [
  {name:"Animal World", category:"Animals", icon:"♧", copy:"From a windowsill cat to a whale at sea."},
  {name:"Botanical Garden", category:"Plants", icon:"✿", copy:"Tracing petals, stems and canopies."},
  {name:"Everyday Objects", category:"Objects", icon:"▣", copy:"Familiar silhouettes from home and harbor."},
  {name:"Landscape Trails", category:"Landscapes", icon:"▲", copy:"Follow shorelines, ridges and flowing water."},
  {name:"Geometric Space", category:"Shapes", icon:"◆", copy:"Discover forms through symmetry and negative space."}
];
const badges = [
  ["first","First steps","Finish one puzzle."],
  ["five","Apprentice","Finish five different puzzles."],
  ["twenty","Picross enthusiast","Finish twenty different puzzles."],
  ["all","Library complete","Finish all 40 built-in puzzles."],
  ["solo","Independent thinker","Finish a puzzle without hints."],
  ["clean","Flawless","Finish a puzzle with no incorrect moves."],
  ["fast","Quick diamond","Finish Little Diamond within 60 seconds without hints."],
  ["streak","Three in a row","Finish three different puzzles in three successive games."],
  ["large","Big board","Finish a 20 × 20 puzzle."],
  ["maker","Puzzle maker","Save ten distinct original puzzles."],
  ["photo","Image magician","Save an image puzzle after verifying uniqueness."],
  ["chapter","Chapter master","Finish every level of one chapter."]
];
function journeyLevels(chapter, entries = builtins) {
  return entries.filter(entry => entry.category === chapter.category)
    .sort((a,b) => a.puzzle.rows.length - b.puzzle.rows.length);
}
function freshJourney() {
  return {levels:{}, badges:[], created:[], images:[], finished:[], recent:[], attempts:0, elapsed:0};
}
function award(journey, id) {
  if (!journey.badges.includes(id)) journey.badges.push(id);
}
function recordJourney(journey, score, entries) {
  const {id,hints,errors,elapsed,width,height} = score;
  if (!journey.finished.includes(id)) journey.finished.push(id);
  journey.attempts = addTally(journey.attempts,1,Number.MAX_SAFE_INTEGER);
  journey.elapsed = addTally(journey.elapsed,elapsed,Number.MAX_SAFE_INTEGER);
  journey.recent = [...journey.recent.slice(-2), id];
  for (const [ok, badge] of [[journey.finished.length >= 1,"first"],[journey.finished.length >= 5,"five"],
    [journey.finished.length >= 20,"twenty"],[entries.every(entry => journey.finished.includes(entry.id)),"all"],
    [hints === 0,"solo"],[errors === 0,"clean"],[id === "diamond" && elapsed <= 60000 && hints === 0,"fast"],
    [new Set(journey.recent).size === 3,"streak"],[width === 20 && height === 20,"large"]]) {
    if (ok) award(journey,badge);
  }
}
function campaignOpen(id) {
  const levels = chapters.flatMap(chapter => journeyLevels(chapter));
  const index = levels.findIndex(entry => entry.id === id);
  return index >= 0 && (index === 0 || Object.hasOwn(state.journey.levels,id) ||
    Object.hasOwn(state.journey.levels,levels[index-1].id));
}
function saveLevel(score) {
  if (!Object.hasOwn(state.journey.levels, score.id)) state.journey.levels[score.id] =
    {elapsed:score.elapsed, errors:score.errors, hints:score.hints, undos:score.undos};
  if (chapters.some(chapter => journeyLevels(chapter).every(entry => Object.hasOwn(state.journey.levels,entry.id)))) {
    award(state.journey,"chapter");
  }
}
function recordCreation(journey, id, image = false) {
  if (!journey.created.includes(id)) journey.created.push(id);
  if (image && !journey.images.includes(id)) journey.images.push(id);
  if (journey.created.length >= 10) award(journey,"maker");
  if (journey.images.length) award(journey,"photo");
}
function levelThumbnail(entry) {
  const [, , , , , width, rows] = catalogArt.find(value=>value[0]===entry.id);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = rows.length;
  canvas.className = "level-thumbnail";
  canvas.setAttribute("aria-hidden","true");
  const context = canvas.getContext("2d");
  context.fillStyle = "#52796a";
  const bits = artBits(width,rows);
  // Reveal the silhouette only after its first campaign clear.
  for (let i=0;i<bits.length;i++) {
    if (bits[i]==="1") context.fillRect(i%width,Math.floor(i/width),1,1);
  }
  return canvas;
}
function renderCampaign() {
  $("chapters").replaceChildren(...chapters.map((chapter,index) => {
    const levels = journeyLevels(chapter);
    const scores = levels.map(entry => state.journey.levels[entry.id]).filter(Boolean);
    const complete = scores.length === levels.length;
    const summary = complete ? "Chapter complete · Chapter ribbon earned · " +
      formatTime(scores.reduce((sum,score) => sum + score.elapsed,0)) + " · " +
      scores.reduce((sum,score) => sum + score.hints,0) + " hints · " +
      scores.reduce((sum,score) => sum + score.errors,0) + " errors" : "Complete each level to open the next.";
    const section = element("section","","surface chapter");
    const banner = element("header","","chapter-banner");
    banner.dataset.theme = chapter.category;
    banner.append(element("span",chapter.icon,"chapter-icon"),
      element("h2",(index+1) + ". " + chapter.name),element("p",chapter.copy));
    section.append(banner,element("p", scores.length + " / " + levels.length + " complete · " + summary));
    const map = element("ol","","level-map");
    for (const [i,entry] of levels.entries()) {
      const item = element("li","","level-card");
      const active = campaignOpen(entry.id);
      const launch = button(active ? "Play" : "Locked", () => go("play",entry.id + "/chapter"));
      launch.disabled = !active;
      const score = state.best[entry.id];
      item.append(element("span",(i+1) + " " + entry.icon,"level-icon"),element("h3",entry.name),
        element("p",dimensions(entry.puzzle) + " · " + entry.workload),
        element("p",Object.hasOwn(state.journey.levels,entry.id) ? "Completed" : active ? "Available" : "Locked"),
        element("p",score ? "Best " + formatTime(score.elapsed) : ""),launch);
      if (Object.hasOwn(state.journey.levels,entry.id)) item.prepend(levelThumbnail(entry));
      item.dataset.level = entry.id;
      map.append(item);
    }
    section.append(map);
    return section;
  }));
}
function renderProfile() {
  const j = state.journey;
  const times = Object.entries(state.best).sort(([,a],[,b])=>a.elapsed-b.elapsed);
  const fastest = times.length ? allPuzzles().find(entry=>entry.id===times[0][0]) : null;
  $("profile-stats").replaceChildren(...Object.entries({
    "Different puzzles finished":j.finished.length, "Games finished":j.attempts,
    "Total play time":formatTime(j.elapsed+Object.values(state.progress).reduce((sum,score)=>sum+score.elapsed,0)), Favorites:state.favorites.length,
    "Saved image creations":j.images.length, Achievements:j.badges.length + " / " + badges.length,
    "Chapter levels complete":Object.keys(j.levels).length,
    "Fastest result":fastest ? fastest.name + " · " + formatTime(times[0][1].elapsed) : "No result yet"
  }).flatMap(([name,value]) => [element("dt",name),element("dd",String(value))]));
  $("profile-chapters").replaceChildren(...chapters.map(chapter => {
    const levels = journeyLevels(chapter);
    return element("li",chapter.name + " — " + levels.filter(entry=>j.levels[entry.id]).length + "/" + levels.length);
  }));
  $("badges").replaceChildren(...badges.map(([id,name,copy]) => {
    const earned = j.badges.includes(id);
    const item = element("article","","card badge");
    item.dataset.badge = id;
    item.dataset.earned = String(earned);
    item.append(element("span",earned ? "◆" : "◇","icon"),element("h3",name),
      element("p",copy),element("p",earned ? "Unlocked" : "Locked","meta"));
    return item;
  }));
  $("profile-recent").replaceChildren(...state.recent.slice(0,6).map(id =>
    element("li", allPuzzles().find(entry=>entry.id===id).name)));
}
