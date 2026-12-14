// Usage: node catalog.cjs path/to/spotify_songs.csv [development|validation|reserve] [delayed] [targetSize]
// Source and limitations in follow-up.md. Only the evaluator sees playlist membership.
const {execFileSync} = require("node:child_process");
const {createHash} = require("node:crypto");
const assert = require("node:assert/strict");
const G = require("../../src/crawler.js");
const C = require("../../src/core.js");
const targetSize = Number(process.argv[5] || 20);
assert(Number.isInteger(targetSize) && targetSize >= 10 && targetSize <= 200);
const split = process.argv[3] || "development";
const delayed = process.argv[4] === "delayed";
assert(["development","validation","reserve"].includes(split));
const rows = JSON.parse(execFileSync("python3", ["-c", `
import csv,json,sys
with open(sys.argv[1], encoding="utf-8-sig",newline="") as f:
 json.dump(list(csv.DictReader(f)),sys.stdout)
`, process.argv[2]],{maxBuffer:64*1024*1024}));
const hash = x => createHash("sha256").update(x).digest("hex");
const byId = new Map(), lists = new Map(), artists = new Map(), albums = new Map();
const fields = ["energy","danceability","acousticness","instrumentalness","valence","speechiness","liveness","loudness"];
function add(map, key, value) {
  if (!map.has(key)) map.set(key,[]);
  map.get(key).push(value);
}
for (const r of rows) {
  if (!r.track_id || !r.track_artist || r.track_artist === "NA" || !+r.tempo) continue;
  const uri = "spotify:track:"+r.track_id;
  if (!byId.has(uri)) {
    const t = {uri,title:r.track_name, artists:[r.track_artist], artistIds:["spotify:artist:"+hash(r.track_artist).slice(0,22)],
      album:"spotify:album:"+r.track_album_id, albumName:r.track_album_name,
      year:+r.track_album_release_date.slice(0,4)||null, popularity:+r.track_popularity, bpm:+r.tempo,
      durationMs:+r.duration_ms, cam:C.camelot(+r.key,+r.mode),keySource:"v1"};
    for (const k of fields) t[k]=+r[k];
    byId.set(uri,t);
    add(artists,t.artistIds[0],t);
    add(albums,t.album,t);
  }
  if (!lists.has(r.playlist_id)) lists.set(r.playlist_id,{genre:r.playlist_genre,ids:new Set()});
  lists.get(r.playlist_id).ids.add(uri);
}
const groups = new Map();
for (const [id,l] of lists) if (l.ids.size>=50 && l.ids.size<=150) add(groups,l.genre,id);
const byPop = (a,b)=>b.popularity-a.popularity || a.uri.localeCompare(b.uri);
const vec = t => [t.bpm/100,t.energy,t.danceability,t.acousticness,t.valence,t.instrumentalness,t.speechiness];
const distance = (a,b) => a.reduce((s,x,i)=>s+(x-b[i])**2,0);
const centers = new Map();
for (const [id,tracks] of artists) {
  tracks.sort(byPop);
  const vs = tracks.map(vec);
  centers.set(id, vs[0].map((_,i)=>vs.reduce((s,v)=>s+v[i],0)/vs.length));
}
// No related-artist data in the CSV. Approximate this one edge by artist audio centroids.
const related = new Map();
function graph(id) {
  if (!related.has(id)) {
    const nearest = [];
    for (const [other,center] of centers) if (other!==id && artists.get(other).length>=3)
      nearest.push({uri:other,d:distance(center,centers.get(id))});
    related.set(id,nearest.sort((a,b)=>a.d-b.d).slice(0,12));
  }
  const tracks = artists.get(id);
  return {topTracks:tracks.slice(0,10), relatedArtists:related.get(id),
    albums:[...new Set(tracks.map(t=>t.album))].map(uri=>({uri,year:albums.get(uri)[0].year}))};
}
const reports = {};
function record(label,row) {
  const sums = reports[label] ??= {n:0};
  sums.n++;
  for (const [k,x] of Object.entries(row)) sums[k]=(sums[k]||0)+x;
}
function transitions(label,tracks) {
  let jumps=0, folded=0, repeats=0, clashes=0, energy=0;
  for (let i=1;i<tracks.length;i++) {
    const a=tracks[i-1], b=tracks[i];
    jumps += Math.abs(a.bpm-b.bpm)/Math.sqrt(a.bpm*b.bpm)>.06;
    folded += [0.5,1,2].every(f=>Math.abs(a.bpm-b.bpm*f)/Math.sqrt(a.bpm*b.bpm*f)>.06);
    energy += Math.abs(a.energy-b.energy);
    repeats += a.artistIds[0]===b.artistIds[0];
    const d=Math.abs(a.cam.n-b.cam.n);
    clashes += !(d===0 || (a.cam.l===b.cam.l && [1,11].includes(d)));
  }
  const pct = v=>100*v/(tracks.length-1);
  record(label,{jumps:pct(jumps), folded:pct(folded), energy:pct(energy), repeats:pct(repeats), clashes:pct(clashes)});
}
async function run(id) {
  const input = [...lists.get(id).ids].map(uri=>byId.get(uri));
  const dna=C.analyzePlaylist(input);
  const order = await C.order(input,{preset:"auto",dna,groupByVibe:dna.effectiveVibes>=2 || dna.mixProfile==="open_format"});
  assert.deepEqual([...order].sort((a,b)=>a-b),input.map((_,i)=>i));
  transitions("original",input);
  transitions("tempo",input.slice().sort((a,b)=>a.bpm-b.bpm));
  transitions("auto",order.map(i=>input[i]));
  const shuffled = input.map(t=>[hash(id+t.uri),t]).sort(([a],[b])=>a.localeCompare(b)).map(x=>x[1]);
  const seeds = shuffled.slice(0,10), held = new Set(shuffled.slice(10).map(t=>t.uri));
  const excluded = new Set(seeds.map(t=>t.uri));
  const refs = seeds.map(vec);
  const knownArtists = new Set(seeds.map(t=>t.artistIds[0]));
  const novel = t => !knownArtists.has(t.artistIds[0]);
  function visible(t) {
    if (!delayed) return t;
    const copy = {...t};
    for (const field of [...fields,"cam","keySource","bpm"]) delete copy[field];
    return copy;
  }
  function score(label,tracks) {
    const top = tracks.slice(0,20);
    assert.equal(new Set(top.map(t=>t.uri)).size,top.length);
    assert(!top.some(t=>excluded.has(t.uri)));
    const dcg = top.reduce((s,t,i)=>s+Number(held.has(t.uri))/Math.log2(i+2),0);
    record(label,{precision:top.filter(t=>held.has(t.uri)).length/20,
      ndcg:dcg/Array.from({length:20},(_,i)=>1/Math.log2(i+2)).reduce((a,b)=>a+b),
      artists:new Set(top.map(t=>t.artistIds[0])).size, fill:top.length/20});
  }
  for (const mode of ["balanced","tight","deep"]) {
    const seen = new Map();
    function observe(ts) { for(const t of ts) if(!excluded.has(t.uri)) seen.set(t.uri,t); }
    const adapter = {
      getArtistGraph:async uri=>{const g=graph(uri);observe(g.topTracks.slice(0,mode==="deep"?10:8));return {...g,topTracks:g.topTracks.map(visible)};},
      getAlbumTracks:async uri=>{const tracks=albums.get(uri); observe(tracks);return {uri,tracks:tracks.map(visible)};},
      enrichAudioFeatures: async ids=>Object.fromEntries(ids.map(id=>{
        const t=byId.get("spotify:track:"+id);
        return [id,Object.fromEntries([...fields,"cam","keySource","bpm"].map(k=>[k,t[k]]))];
      })),
    };
    const res = await G.crawl([{type:"playlist",tracks:seeds.map(visible)}],adapter,{mode,includeSeeds:false,rounds:3,targetSize});
    score(mode,res.tracks);
    if (targetSize !== 20) {
      assert.equal(new Set(res.tracks.map(t=>t.uri)).size,res.tracks.length);
      assert(!res.tracks.some(t=>excluded.has(t.uri)));
      record(mode+"-target",{fraction:res.tracks.length/targetSize,full:Number(res.tracks.length===targetSize)});
    }
    const pool = [...seen.values()];
    score(mode+"-popular",pool.sort(byPop));
    const dist = new Map(pool.map(t=>[t.uri,Math.min(...refs.map(v=>distance(vec(t),v)))]));
    score(mode+"-audio",pool.sort((a,b)=>dist.get(a.uri)-dist.get(b.uri)));
    const eligible = res.tracks.filter(novel);
    const matched = pool.filter(novel).slice(0,eligible.length);
    const hits = ts=>ts.filter(t=>held.has(t.uri)).length;
    record(mode+"-novel",{slots:eligible.length,hits:hits(eligible),audioHits:hits(matched)});
  }
}
(async()=>{
  for(const ids of groups.values()) {
    ids.sort((a,b)=>hash(a).localeCompare(hash(b)));
    const sample = split==="reserve" ? ids.slice(18) : split==="development" ? ids.slice(0,6) : ids.slice(6,18);
    for(const id of sample) await run(id);
  }
  for (const [label,row] of Object.entries(reports)) if (!label.endsWith("-novel")) for(const k of Object.keys(row)) if(k!=="n") row[k]=+(row[k]/row.n).toFixed(4);
  console.log(JSON.stringify({split,delayed,targetSize,tracks:byId.size,genres:[...groups.keys()],reports},null,2));
})().catch(e=>{console.error(e);process.exitCode=1;});
