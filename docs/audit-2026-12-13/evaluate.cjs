// Local evaluation only. Optionally pass a JSON file with seed tracks, heldOut
// URIs and artist graphs in the same format as the crawler's adapter.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const Crawler = require("../../src/crawler.js");
const Core = require("../../src/core.js");

function fixture() {
  // Membership is defined separately from the ranking algorithm. Popular
  // outliers and acoustically close non-members compete with the held-out set.
  const seeds = [], heldOut = [], artists = {};
  for (let a = 0; a < 12; a++) {
    const artist = "spotify:artist:A" + a;
    const topTracks = Array.from({length: 8}, (_, i) => ({
      uri: "spotify:track:A" + a + "T" + i, title: "Song " + a + " " + i,
      artistIds: [artist], artists: ["Artist " + a], durationMs: 200000,
      bpm: i < 2 ? 87 : 119 + (i * 13 + a) % 11,
      energy: i < 2 ? .17 : .65 + (i * a % 15) / 100,
      danceability: .6 + i / 30, acousticness: i < 2 ? .9 : .11,
      valence: .5, popularity: 95 - 8 * i, year: 2022,
    }));
    artists[artist] = { topTracks, relatedArtists: [{uri: "spotify:artist:A" + ((a + 1) % 12)}] };
    if (a % 2 === 0) seeds.push(topTracks[4]);
    heldOut.push(topTracks[3].uri, topTracks[5].uri);
  }
  return {seeds, heldOut, artists};
}

function metrics(list, truth, known) {
  const top = list.slice(0,20), seen = new Set();
  let hits = 0, dcg = 0, unknown = 0, blocked = 0;
  for (const [i,t] of top.entries()) {
    if (!seen.has(t.uri) && truth.has(t.uri)) { hits++; dcg += 1 / Math.log2(i + 2); }
    seen.add(t.uri);
    if (!known.has(t.artistIds[0])) unknown++;
    if (!Crawler.available(t)) blocked++;
  }
  const ideal = Array.from({length:Math.min(truth.size,20)}, (_,i)=>1/Math.log2(i+2)).reduce((a,b)=>a+b,0);
  const round = x => Number(x.toFixed(3));
  return {precision: hits/20, recall: round(hits/truth.size), ndcg: round(dcg/ideal),
    meanPopularity: round(top.reduce((n,t)=>n+t.popularity,0)/Math.max(1,top.length)), fill: top.length/20, artists: new Set(top.map(t=>t.artistIds[0])).size,
    newArtistShare: round(unknown/Math.max(1,top.length)), duplicates: top.length-seen.size, blocked};
}

async function evaluate({seeds,heldOut,artists,albums = {}, listeningTracks, smartOrder}) {
  const truth = new Set(heldOut), exclude = new Set(seeds.map(t=>t.uri));
  assert(truth.size && seeds.length && !seeds.some(t=>truth.has(t.uri)), "Overlapping or empty split");
  const known = new Set(seeds.flatMap(t=>t.artistIds));
  let calls = 0;
  const adapter = {
    getArtistGraph: async uri => { calls++; return structuredClone(artists[uri]); },
    getAlbumTracks: async uri => { calls++; return structuredClone(albums[uri]); },
  };
  const rows = [...Object.values(artists).flatMap(a=>a.topTracks || []), ...Object.values(albums).flatMap(a=>a.tracks || [])];
  const catalog = [...new Map(rows.filter(t=>!exclude.has(t.uri) && Crawler.available(t)).map(t=>[t.uri,t])).values()];
  const distance = t => Math.min(...seeds.map(s=>Math.hypot((s.bpm-t.bpm)/60,s.energy-t.energy,s.danceability-t.danceability)));
  const scores = {
    popular: metrics(catalog.filter(t=>known.has(t.artistIds[0])).sort((a,b)=>b.popularity-a.popularity),truth,known),
    audio: metrics(catalog.filter(t=>Number.isFinite(distance(t))).sort((a,b)=>distance(a)-distance(b)),truth,known),
  };
  for (const mode of ["balanced","tight","deep"]) {
    calls = 0;
    const start = performance.now();
    const {tracks} = await Crawler.crawl([{type:"playlist",tracks:structuredClone(seeds)}],adapter,
      {includeSeeds:false, rounds:3, targetSize:20, mode});
    const report = metrics(tracks,truth,known);
    assert(!report.duplicates && !report.blocked && !tracks.some(t=>exclude.has(t.uri)));
    scores[mode] = {...report, calls, ms:Math.round(performance.now()-start)};
  }
  console.table(scores);
  if (listeningTracks?.length >= 3) {
    const ids = listeningTracks.map((_,i)=>i);
    const dna = Core.analyzePlaylist(listeningTracks);
    const orders = {original:ids, tempo:ids.slice().sort((a,b)=>listeningTracks[a].bpm-listeningTracks[b].bpm),
      auto:await Core.order(listeningTracks, {preset:"auto",dna,groupByVibe:dna.effectiveVibes>=2 || dna.mixProfile==="open_format"})};
    if (smartOrder != null) {
      assert(Array.isArray(smartOrder) && smartOrder.every(Number.isInteger), "Expected zero-based Smart Reorder indices");
      assert.deepEqual(smartOrder.slice().sort((a,b)=>a-b),ids,"Smart Reorder must preserve every original occurrence");
      orders.smartReorder = smartOrder;
    }
    const names = Object.keys(orders);
    const {randomInt} = require("node:crypto");
    for (let i=names.length-1;i>0;i--) { const j=randomInt(i+1); [names[i],names[j]]=[names[j],names[i]]; }
    const dir = fs.mkdtempSync("listening-");
    fs.writeFileSync(dir+"/sets.json", JSON.stringify(names.map(name=>orders[name].map(i=>listeningTracks[i].uri))));
    fs.writeFileSync(dir+"/key.json", JSON.stringify(names));
    console.log("Listening orders saved locally in",dir);
  }
}
const file = process.argv[2];
console.log(file ? "Local evaluation at 20" : "Synthetic smoke test at 20. No listener ratings.");
evaluate(file ? JSON.parse(fs.readFileSync(file,"utf8")) : fixture()).catch(e=>{console.error(e);process.exitCode=1;});
