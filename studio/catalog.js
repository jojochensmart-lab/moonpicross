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
    id, name, category, description, icon,
    puzzle: engine("derive_grid", width, lines.length, artBits(width, lines))
  }));
}
