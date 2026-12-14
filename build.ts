// Bundle src/ into the single file Spicetify loads: bun build.ts (or node build.ts)
const { readFileSync, writeFileSync } = require("node:fs");

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const header = `// DJ Mix v${pkg.version} for Spicetify — ${pkg.homepage}\n// Orders a playlist like a DJ set: Camelot key, energy arc, smooth tempo & vibe. MIT License.\n`;
const core = readFileSync("src/core.js", "utf8").replace(/\nif \(typeof module[^\n]*\n?$/, "\n");
const crawler = readFileSync("src/crawler.js", "utf8").replace(/\nif \(typeof module[^\n]*\n?$/, "\n");
const crawlerAdapter = readFileSync("src/crawler-adapter.js", "utf8").replace(/\nif \(typeof module[^\n]*\n?$/, "\n");
const body = [
  core,
  crawler,
  crawlerAdapter,
  readFileSync("src/transitions.js", "utf8").split("\nif (typeof module")[0],
  readFileSync("src/filter.js", "utf8").split("\nif (typeof module")[0],
  readFileSync("src/ui.js", "utf8"),
  readFileSync("src/playlist.js", "utf8"),
  readFileSync("src/extension.js", "utf8"),
  readFileSync("src/year-column.js", "utf8"),
].join("\n");

writeFileSync("dj-mix.js", header + body);
console.log(`dj-mix.js v${pkg.version}: ${Buffer.byteLength(header + body)} bytes`);
