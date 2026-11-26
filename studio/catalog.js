"use strict";

// Original pixel drawings. The MoonBit bridge derives their clues at startup.
const catalogArt = [
  ["diamond", "Little Diamond", "Shapes", "A small symmetric warm-up.", "◆", 5,
    ["..#..",".###.","#####",".###.","..#.."]],
  ["heart", "Pocket Heart", "Symbols", "Two round lobes meet at a point.", "♥", 10,
    ["..........",".###..###.","##########","##########","##########",".########.",
     "..######..","...####...","....##....",".........."]],
  ["pine", "Evergreen", "Plants", "A conifer with three tiers and a trunk.", "▲", 15,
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
  ["cactus","Desert Cactus","Plants","♧",15,["..#..","#.#..","###.#","..###","..#.."]],
  ["lamp","Desk Lamp","Objects","◒",15,[".###.","#####","..#..","..#..",".###."]],
  ["umbrella","Umbrella","Objects","☂",20,["..#..",".###.","#####","..#..",".##.."]],
  ["fish","Lake Fish","Animals","◀",20,[".##.#","#####","####.",".##..","....."]],
  ["rocket","Rocket","Objects","▲",20,["..#..",".###.",".###.","#####","#.#.#"]],
  ["ring","Square Ring","Shapes","□",20,["#####","#...#","#...#","#...#","#####"]]
];
for (const [id,name,category,icon,width,lines] of pixelDrawings) {
  const scale = width / 5;
  const art = lines.flatMap(line => Array(scale).fill([...line].map(pixel => pixel.repeat(scale)).join("")));
  catalogArt.push([id,name,category,"",icon,width,art]);
}

const themedDrawings = [
  ["cat","Windowsill Cat","Animals","Pointed ears above a broad face.","◇",10,["#.....#","#.....#","##...##","#######","#######",".#####.","..###.."]],
  ["whale","Blue Whale","Animals","A broad body with a raised tail.","◇",20,["......##",".....###","########",".######.","..####..","...##..."]],
  ["owl","Night Owl","Animals","A round body and two raised ear tufts.","◇",10,["##...##","#######",".#####.",".#####.",".#####.","..###..","..###.."]],
  ["snail","Garden Snail","Animals","A rounded shell rises above a long foot.","◇",20,["..###...",".#####..",".#####..",".######.","########"]],
  ["tulip","Spring Tulip","Plants","Three petal tips above a slender stem.","♧",10,["#..#..#","##.#.##","#######",".#####.","..###..","...#...","...#..."]],
  ["mushroom","Woodland Mushroom","Plants","A wide cap over a straight stem.","♧",20,["..###..",".#####.","#######","#######","...#...","...#...","..###.."]],
  ["oak","Old Oak","Plants","A spreading canopy over a short trunk.","♧",10,["..###..",".#####.","#######","#######",".#####.","...#...","...#...","..###.."]],
  ["reed","River Reed","Plants","A long stalk with a thick seed head.","♧",20,["...#...","..###..","..###..","..###..","...#...","...##..","...###.","...#..."]],
  ["vase","Clay Vase","Objects","A narrow neck above a round belly.","◩",10,["..###..","..###..","...#...","..###..",".#####.","#######","#######",".#####.","..###.."]],
  ["anchor","Harbor Anchor","Objects","A straight shank and curved flukes.","◩",20,["..###..","..###..","...#...",".#####.","...#...","#..#..#","#######",".#####."]],
  ["bell","Brass Bell","Objects","A flared bell with a small clapper.","◩",10,["...#...","..###..",".#####.",".#####.","#######","#######",".......","...#..."]],
  ["chair","Reading Chair","Objects","A tall back above a seat and two legs.","◩",20,["##.....","##.....","##.....","##.....","#######","#######","##...##","##...##"]],
  ["mountain","Mountain Ridge","Landscapes","An off-center summit and a long slope.","▲",10,["..#....",".###...",".####..","######.","#######","#######"]],
  ["island","Tidal Island","Landscapes","A low island with a darker tidal base.","▲",20,[".......","...#...","..###..",".#####.","#######","..###.."]],
  ["wave","Cresting Wave","Landscapes","A rising curl above the breaking surf.","▲",10,["....##.","...####","..#####",".####..","####...","#######"]],
  ["volcano","Volcano","Landscapes","Two crater edges above widening slopes.","▲",20,["..#.#..","..###..",".#####.",".#####.","#######","#######"]],
  ["chevron","Double Chevron","Shapes","Two diagonal wings surrounding a hollow center.","◆",10,["#.....#","##...##",".#####.","..###..","...#...","..###..",".#####."]],
  ["notch","Notched Block","Shapes","A broad block with a single stepped notch.","◆",20,["#######","#######","####...","####...","######.","######."]],
  ["spiral","Square Spiral","Shapes","A square path winds toward a closed center.","◆",10,["#######","#.....#","#.###.#","#.#...#","#.#####","#......","#######"]],
  ["kite","Twin Tails","Shapes","A broad geometric kite with two bottom tips.","◆",20,["...#...","..###..",".#####.","#######",".#####.","..#.#..","..#.#.."]]
];
for (const [id,name,category,description,icon,width,lines] of themedDrawings) {
  const scale = width / 10;
  const art = lines.flatMap(line => {
    const pixels = [...line].map(cell => cell.repeat(scale)).join("");
    const left = Math.floor((width - pixels.length) / 2);
    return Array(scale).fill(".".repeat(left) + pixels.padEnd(width-left, "."));
  });
  const border = Array.from({length:width-art.length}, () => ".".repeat(width));
  const middle = Math.floor(border.length / 2);
  catalogArt.push([id,name,category,description,icon,width,[...border.slice(0,middle),...art,...border.slice(middle)]]);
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
