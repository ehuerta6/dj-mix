// Optional native Mix editor. All times are milliseconds in the source tracks.
// Keep Spotify's preset and its curves together with the overlap that produced it.
const DJMixTransitions = (() => {
  const finite = Number.isFinite;
  const length = t => t.duration?.milliseconds ?? t.durationMs;
  const context = (a,b) => ({trackAUid:a.uid, trackBUid:b.uid});
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

  // Retain timing only. Lines are an approximation, not isolated vocal stems.
  function intervals(lyrics, duration) {
    if (!["LINE_SYNCED","SYLLABLE_SYNCED"].includes(lyrics?.syncType) ||
        !Array.isArray(lyrics.lines) || !finite(duration)) return null;
    const result = [];
    let prev = -1;
    for (let i=0; i<lyrics.lines.length; i++) {
      const line = lyrics.lines[i];
      const start = Number(line?.startTimeMs);
      if (line?.startTimeMs == null || !finite(start) || start < prev || start < 0 || start > duration) return null;
      prev = start;
      if (!/[\p{L}\p{N}]/u.test(line.words || "")) continue;
      const end = Number(line.endTimeMs);
      const next = Number(lyrics.lines[i+1]?.startTimeMs);
      const until = end > start ? end : next > start ? next : Math.min(duration, start+6500);
      const last = result.at(-1);
      const stop = Math.min(duration, until+250);
      if (last && start-250 <= last[1]) last[1] = Math.max(last[1],stop);
      else result.push([Math.max(0,start-250),stop]);
    }
    return result.length ? result : null;
  }

  function clashMs(o, linesA, linesB) {
    if (!linesA || !linesB) return null;
    let total = 0;
    const speed = o.speedB || 1;
    for (const [from,to] of linesA) {
      if (to <= o.startAMs) continue;
      if (from >= o.startAMs+o.durationMs) break;
      for (const [start,end] of linesB) {
        if (end <= o.startBMs) continue;
        if (start >= o.startBMs + o.durationMs*speed) break;
        const lo = Math.max(0,from-o.startAMs,(start-o.startBMs)/speed);
        const hi = Math.min(o.durationMs,to-o.startAMs,(end-o.startBMs)/speed);
        total += Math.max(0,hi-lo);
      }
    }
    return Math.round(total);
  }

  function fits(o,a,b) {
    return !!o && !!a.uid && !!b.uid && a.uid !== b.uid &&
      (!o.trackARowId || o.trackARowId===a.uid) && (!o.trackBRowId || o.trackBRowId===b.uid) &&
      finite(length(a)) && finite(length(b)) && finite(o.speedB ?? 1) && (o.speedB ?? 1)>0 &&
      o.trackAUri === a.uri && o.trackBUri === b.uri &&
      finite(o.durationMs) && o.durationMs > 0 && finite(o.startAMs) && finite(o.startBMs) &&
      o.startAMs >= 0 && o.startBMs >= 0 && o.startAMs+o.durationMs <= length(a) &&
      o.startBMs+o.durationMs*(o.speedB || 1) <= length(b) &&
      (!o.isBeatmatched || (finite(o.speedB) && o.speedB>0 && Number.isInteger(o.durationBars) && o.durationBars>0));
  }

  function recipe(base,a,b,o) {
    if (base?.preset?.id == null || !fits(o,a,b)) return null;
    return {...base, isOverlapOverride:true, isPresetIdOverride:true,
      overlap:{...o,trackARowId:a.uid,trackBRowId:b.uid}};
  }

  // Search relative to Spotify's beat alignment. Move by whole bars only,
  // and charge for music lost to a late entry or early exit.
  function plan(a,b,current,candidates,linesA,linesB) {
    const original = current?.overlap;
    if (!original || original.trackAUri !== a.uri || original.trackBUri !== b.uri) return null;
    const initial = clashMs(original,linesA,linesB);
    if (initial == null || initial < 350) return null;
    let best = null, cost = initial;
    for (const base of [current,...candidates]) {
      const o = base?.overlap;
      if (!o || base.preset?.id == null || o.trackAUri !== a.uri || o.trackBUri !== b.uri) continue;
      function consider(window) {
        if (!fits(window,a,b) || window.durationMs > original.durationMs) return;
        const conflict = clashMs(window,linesA,linesB);
        const lost = Math.max(0,original.startAMs+original.durationMs-window.startAMs-window.durationMs)
          + Math.max(0,window.startBMs-original.startBMs);
        // Don't solve simultaneous singing by slicing through a vocal line.
        const exit=window.startAMs+window.durationMs;
        if (exit<original.startAMs+original.durationMs && linesA.some(([s,e])=>s<exit && exit<e)) return;
        if (window.startBMs>original.startBMs && linesB.some(([s,e])=>s<window.startBMs && window.startBMs<e)) return;
        const score = conflict + 0.09*lost + 0.04*(original.durationMs-window.durationMs);
        if (score >= cost || initial-conflict < 350) return;
        cost = score;
        best = {transition:recipe(base,a,b,window),initial,conflict};
      }
      consider(o);
      // Free fades have no grid. Test shorter tails and actual lyric boundaries.
      if (!o.isBeatmatched) {
        const end=Math.min(length(a),o.startAMs+o.durationMs);
        const exits=[end,...linesA.map(([start])=>start).filter(t=>t<=end && t>=end-30000)];
        const entries=[o.startBMs,...linesB.map(([,stop])=>stop).filter(t=>t>=o.startBMs && t<=o.startBMs+30000)];
        for (const durationMs of [o.durationMs,8000,4000,2000,1000]) {
          if (durationMs>o.durationMs) continue;
          for (const exit of exits) for (const startBMs of entries)
            consider({...o,startAMs:exit-durationMs,startBMs,durationMs,durationBars:0});
        }
        continue;
      }
      if (!finite(o.speedB) || o.speedB<=0 || !Number.isInteger(o.durationBars) ||
          o.durationBars<2 || o.durationBars>64 || !(o.durationMs>0)) continue;
      const bar = o.durationMs/o.durationBars;
      for (const n of new Set([o.durationBars,16,8,4,2])) {
        if (n>o.durationBars) continue;
        for (const x of [0,-2,2,-4,4,-8,8,-16,16,o.durationBars-n]) {
          for (const y of [0,-2,2,-4,4,-8,8,-16,16]) {
            consider({...o,startAMs:Math.round(o.startAMs+x*bar),startBMs:Math.round(o.startBMs+y*bar*o.speedB),
              durationBars:n,durationMs:Math.round(bar*n)});
          }
        }
      }
    }
    return best;
  }

  function sameRecipe(x,y) {
    const a=x?.overlap,b=y?.overlap;
    return !!a && !!b && x.preset?.id===y.preset?.id &&
      a.trackAUri===b.trackAUri && a.trackBUri===b.trackBUri &&
      (!a.trackARowId || !b.trackARowId || a.trackARowId===b.trackARowId) &&
      (!a.trackBRowId || !b.trackBRowId || a.trackBRowId===b.trackBRowId) &&
      a.isBeatmatched===b.isBeatmatched && a.durationBars===b.durationBars &&
      Math.abs(a.startAMs-b.startAMs)<=2 && Math.abs(a.startBMs-b.startBMs)<=2 &&
      Math.abs(a.durationMs-b.durationMs)<=2 && Math.abs((a.speedB||1)-(b.speedB||1))<0.0001;
  }

  function intersects(left,right) {
    return !!left && !!right && left.startBMs + left.durationMs*(left.speedB || 1) >= right.startAMs;
  }

  function collision(rows) {
    const byIndex=new Map(rows.map(r=>[r.index,r]));
    return rows.find(r=>intersects(r.transition?.overlap,byIndex.get(r.index+1)?.transition?.overlap));
  }

  async function save(api,uri,rows,read,progress) {
    if (collision(rows)) throw Error("Adjacent transitions overlap. Shorten them before saving.");
    let verified=0;
    for (const row of rows) {
      const {a,b,index,transition}=row;
      try {
        const live=await read();
        const matches=(track,i,items=live)=>items[i]?.uid===track.uid && items[i]?.uri===track.uri;
        if (!matches(a,index) || !matches(b,index+1) || !fits(transition.overlap,a,b) ||
            transition.overlap.trackARowId!==a.uid || transition.overlap.trackBRowId!==b.uid)
          throw Error("Track pair changed");
        const custom=async()=>{
          api.invalidateTransitionCache(uri);
          return api.getCustomTransitionForTrackPair(uri,a.uri,b.uri,context(a,b));
        };
        if (await custom()) throw Error("A custom transition appeared");
        async function neighbor(i) {
          const x=live[i], y=live[i+1];
          if (x?.type!=="track" || y?.type!=="track") return null;
          const t=await api.getComposedTransitionForTrackPair(uri,x.uri,y.uri,context(x,y));
          if (!t?.overlap) throw Error("Could not check adjacent transition");
          return t.overlap;
        }
        if (intersects(await neighbor(index-1),transition.overlap) ||
            intersects(transition.overlap,await neighbor(index+1)))
          throw Error("Edit overlaps an adjacent transition");
        await api.setTransitionForTrack(uri,a.uid,transition,{previousTransition:{type:"auto",transition:row.current}});
        let saved;
        for (const delay of [0,250,600,1200,2000]) {
          if (delay) await wait(delay);
          saved=await custom();
          if (saved) break;
        }
        if (!sameRecipe(saved,transition)) throw Error("Spotify did not confirm the transition");
        const after=await read();
        if (!matches(a,index,after) || !matches(b,index+1,after)) throw Error("Order changed while saving");
        verified++;
        progress?.(verified,rows.length);
      } catch (e) {
        throw Error(`Stopped at #${index+1} after ${verified} verified. ${e.message}. Check Spotify Mix before retrying.`);
      }
    }
    return verified;
  }
  return {intervals,clashMs,plan,recipe,save,context,collision};
})();
if (typeof module !== "undefined") module.exports = DJMixTransitions;
