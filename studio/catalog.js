"use strict";

// Original pixel drawings. The MoonBit bridge derives their clues at startup.
const catalogArt = [
  ["diamond", "Little Diamond", "Shapes", "A small symmetric warm-up.", "◆", 5,
    ["..#..",".###.","#####",".###.","..#.."]],
  ["heart", "Pocket Heart", "Symbols", "Two round lobes meet at a point.", "♥", 10,
    ["..........",".###..###.","##########","##########","##########",".########.",
     "..######..","...####...","....##....",".........."]],
  ["pine", "Evergreen", "Nature", "A conifer with three tiers and a trunk.", "▲", 15,
    [".",".","3","5","7","5","7","9","7","9","11","13","3","3","7"]],
  ["hourglass", "Hourglass", "Objects", "Broad rims taper toward a narrow waist.", "⌛", 20,
    ["18","18","16","14","12","10","8","6","4","2","2","4","6","8","10","12","14","16","18","18"]]
];

// Each drawing has its own silhouette. Pixel scaling keeps the silhouette legible.
const pixelDrawings = [
  ["cross","Crossroads","Shapes","✚",5,["..#..","..#..","#####","..#..","..#.."]],
  ["letter-l","Letter L","Symbols","L",5,["##...","##...","##...","##...","#####"]],
  ["steps","Staircase","Shapes","▟",5,["#....","##...","###..","####.","#####"]],
  ["arrow","Up Arrow","Symbols","↑",5,["..#..",".###.","#####","..#..","..#.."]],
  ["cup","Teacup","Objects","♨",10,[".....","####.","#####","####.","....."]],
  ["key","Door Key","Objects","⚿",10,["###..","#####","###.#",".....","....."]],
  ["letter-t","Letter T","Symbols","T",10,["#####","..#..","..#..","..#..","..#.."]],
  ["boat","Sailboat","Objects","⛵",10,["..#..",".##..","###..","#####","#####"]],
  ["house","Garden House","Objects","⌂",15,["..#..",".###.","#####",".###.",".###."]],
  ["fork","Table Fork","Objects","⋔",15,["#.#.#","#.#.#","#####","..#..","..#.."]],
  ["cactus","Desert Cactus","Nature","♧",15,["..#..","#.#..","###.#","..###","..#.."]],
  ["lamp","Desk Lamp","Objects","◒",15,[".###.","#####","..#..","..#..",".###."]],
  ["umbrella","Umbrella","Objects","☂",20,["..#..",".###.","#####","..#..",".##.."]],
  ["fish","Lake Fish","Nature","◀",20,[".##.#","#####","####.",".##..","....."]],
  ["rocket","Rocket","Objects","▲",20,["..#..",".###.",".###.","#####","#.#.#"]],
  ["ring","Square Ring","Shapes","□",20,["#####","#...#","#...#","#...#","#####"]]
];
for (const [id,name,category,icon,width,lines] of pixelDrawings) {
  const scale = width / 5;
  const art = lines.flatMap(line => Array(scale).fill([...line].map(pixel => pixel.repeat(scale)).join("")));
  catalogArt.push([id,name,category,"",icon,width,art]);
}

function artBits(width, lines) {
  return lines.map(line => {
    if (line.length === width) return line.replaceAll("#", "1").replaceAll(".", "0");
    const count = Number(line) || 0;
    const left = Math.floor((width - count) / 2);
    return "0".repeat(left) + "1".repeat(count) + "0".repeat(width - left - count);
  }).join("");
}

function builtInCatalog(engine) {
  return catalogArt.map(([id, name, category, description, icon, width, lines]) => ({
    id, name, category, icon,
    description,
    workload: ({5:"Starter · Short lines",10:"Standard · Moderate grid",
      15:"Advanced · More clues",20:"Challenge · Long lines"})[width],
    puzzle: engine("derive_grid", width, lines.length, artBits(width, lines))
  }));
}
