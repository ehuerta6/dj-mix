// Offline reproductions. Run with Node from the repository root. No account or network.
const C = require('../../src/core.js');
const G = require('../../src/crawler.js');
const A = require('../../src/crawler-adapter.js');
const album = 'spotify:album:TestAlbum';
const track = (id, similar = true) => ({
  uri: 'spotify:track:' + id, title: 'Song ' + id, artists: ['Solo'],
  artistIds: ['spotify:artist:Solo'], album, albumType: 'album', albumName: 'Example',
  bpm: 124, cam: C.parseCamelot('8A'), energy: .8, danceability: .82, valence: .4,
  acousticness: .04, instrumentalness: .72, speechiness: .05, loudness: -6,
  year: 2023, popularity: 35, durationMs: 210000,
  ...(!similar && { bpm: 83, energy: .08, danceability: .12, acousticness: .99, instrumentalness: 0 }),
});
async function crawl(seed, tracks) {
  return G.crawl([seed], {
    getArtistGraph: async () => ({ albums: [{ uri: album, type: 'album' }] }),
    getAlbumTracks: async () => ({ tracks }),
  }, { mode: 'tight', rounds: 2, targetSize: 30, includeSeeds: false });
}
async function main() {
  for (const n of [450, 451, 600]) {
    const tracks = Array.from({length:n}, (_,i)=>({title:'X'+i, artists:['A'+i], bpm:125,
      cam:{n:8,l:'A'}, energy:((i*137)%n)/(n-1), acousticness:.05, danceability:.9,
      instrumentalness:.9, valence:.9}));
    const o = await C.order(tracks, {preset:'journey', groupByVibe:true});
    console.log('Journey', n, 'last 10 mean energy', o.slice(-10).reduce((s,i)=>s+tracks[i].energy,0)/10,
      'fluidity', C.check(tracks, o).fluidityScore);
  }
  for (const n of [48,451]) {
    const t = Array.from({length:n}, (_,i)=>({...track(i), artists:['A'+i],artistIds:['a'+i],
      bpm:[96,111,128,145][i%4]}));
    const jumps = o => o.slice(1).filter((j,k)=>C.bpmDiffPct(t[o[k]].bpm,t[j].bpm).pct > .1).length;
    const o = await C.order(t);
    console.log('Auto', n, 'unique', new Set(o).size, 'jumps >10%', jumps(t.map((_,i)=>i)), jumps(o));
  }
  // Independent comparison. Same input and no time stretching or waveform data.
  for (const n of [302, 1000, 5000]) {
    let seed = 2026;
    const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
    const t = Array.from({length:n}, (_,i) => {
      const a = Math.floor(random()*50);
      return {...track(i), artists:['Artist'+a], artistIds:['id'+a], album:'album'+a,
        bpm:80+Math.floor(random()*81), cam:C.camelot(Math.floor(random()*12), Math.round(random())),
        energy:random(), danceability:random(), acousticness:random(), speechiness:random()*.25};
    });
    const stats = o => {
      let jumps = 0, incompatible = 0, repeats = 0;
      for (let i=1;i<n;i++) {
        const a=t[o[i-1]], b=t[o[i]];
        jumps += Math.abs(a.bpm-b.bpm)/Math.sqrt(a.bpm*b.bpm) > .06;
        const d=Math.abs(a.cam.n-b.cam.n);
        incompatible += !(d===0 || (a.cam.l===b.cam.l && (d===1 || d===11)));
        repeats += a.artistIds[0]===b.artistIds[0];
      }
      return [jumps,incompatible,repeats];
    };
    const ids=t.map((_,i)=>i);
    const start=performance.now();
    const auto=await C.order(t,{preset:"auto",groupByVibe:true});
    console.log(n, 'elapsed ms', Math.round(performance.now()-start), 'unique',new Set(auto).size,
      'input',stats(ids),'sorted BPM',stats(ids.sort((a,b)=>t[a].bpm-t[b].bpm)),'Auto+group',stats(auto));
  }
  for (const k of [0,9,10,30]) {
    const res = await crawl({type:'track', track:track('seed')}, Array.from({length:30},(_,i)=>track(i,i<k)));
    console.log('Tight', k, 'similar; returned', res.tracks.length, 'opposite', res.tracks.filter(t=>t.bpm===83).length, 'gate', res.stats.avgVibeGate);
  }
  const tracks = Array.from({length:60},(_,i)=>track(i+1));
  const res = await crawl({type:'playlist', tracks}, tracks);
  console.log('Excluded seeds returned', res.tracks.map(t=>t.uri.split(':').pop()));
  const group = roleTitle => ({credits:{roleCredits:[{roleTitle, artists:[{name:'Sam'}]}]}});
  for (const row of [group('Producer'), group('Produced by'),
    {creditsTrait:{contributors:{items:[{name:'Sam',role:'Producer'}]}}}]) {
    const adapter = A.create({Crawler:G, Core:C, Spicetify:{Platform:{}, GraphQL:{
      Definitions:{queryTrackCreditsGroupedModal:{}}, Request:async()=>({data:{trackUnion:row}})
    }}});
    console.log('Credits', JSON.stringify(row), await adapter.getTrackCredits('AAAAAAAAAAAAAAAAAAAAAA'));
  }
}
main().catch(err=>{ console.error(err); process.exitCode=1; });
