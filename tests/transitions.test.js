import { test, expect } from "bun:test";
const T=require("../src/transitions.js");
const C=require("../src/core.js");

const track=uid=>({uid,type:"track",uri:"spotify:track:"+uid,duration:{milliseconds:180000}});
const a=track("one"),b=track("two");
const overlap={trackAUri:a.uri,trackBUri:b.uri,startAMs:164000,startBMs:0,
  durationMs:16000,durationBars:8,speedB:1,isBeatmatched:true};
const current={overlap,preset:{id:1}};
const lines=T.intervals({syncType:"LINE_SYNCED",lines:[
  {startTimeMs:"0",endTimeMs:"10000",words:"intro"},
  {startTimeMs:"165000",endTimeMs:"172000",words:"outro"}
]},180000);
const suggestion=T.plan(a,b,current,[],lines,lines);
const row={index:0,a,b,current,transition:suggestion.transition};

test("unknown lyric timing never counts as silence",()=>{
  expect(T.intervals({syncType:"UNSYNCED",lines:[]},180000)).toBeNull();
  expect(T.intervals({syncType:"LINE_SYNCED",lines:[{startTimeMs:null,words:"hey"}]},180000)).toBeNull();
  expect(T.plan(a,b,current,[],null,lines)).toBeNull();
  expect(T.clashMs(overlap,lines,null)).toBeNull();
  expect(T.clashMs({...overlap,speedB:2},[[164000,180000]],[[0,10000]])).toBe(5000);
});

test("bar search removes the simulated clash without negative entry or clipping the ending",()=>{
  expect(suggestion.initial).toBe(7500);
  expect(suggestion.conflict).toBe(0);
  expect(suggestion.transition.overlap).toMatchObject({durationMs:4000,durationBars:2,startAMs:176000,startBMs:0});
  expect(T.plan(a,b,suggestion.transition,[],lines,lines)).toBeNull();
});

test("free timing can also avoid simultaneous vocals",()=>{
  const free={...current,overlap:{...overlap,isBeatmatched:false,durationBars:0}};
  expect(T.plan(a,b,free,[],lines,lines).conflict).toBe(0);
  for(const invalid of [{startBMs:-1},{startAMs:165000},{speedB:0},{startBMs:170000},{trackARowId:"other"}])
    expect(T.recipe(current,a,b,{...overlap,...invalid})).toBeNull();
});

test("the final pair of 302 tracks is repaired even in a pinned energy section",async()=>{
  const tracks=Array.from({length:302},(_,i)=>({bpm:120,cam:C.parseCamelot("8A"),
    durationMs:180000,cueFadeIn:1,cueFadeOut:179,energy:.7,vocalActivity:i>=300?1:0,
    artistIds:[String(i)],title:"song"+String.fromCharCode(0x4e00+i)}));
  const order=tracks.map((_,i)=>i);
  const out=await C.repairVocalRuns(tracks,order,undefined,48);
  expect(C.vocalClashCost(tracks[300],tracks[301])).toBeGreaterThan(1.8);
  expect(out.slice(0,-48)).toEqual(order.slice(0,-48));
  expect([...out].sort((x,y)=>x-y)).toEqual(order);
  expect(out.slice(1).every((id,i)=>C.vocalClashCost(tracks[out[i]],tracks[id])===0)).toBe(true);
});

function setup(){
  const state={writes:0,items:[a,b]};
  const api={invalidateTransitionCache(){},getCustomTransitionForTrackPair:async()=>state.saved,
    setTransitionForTrack:async(_,uid,t)=>{state.writes++;state.uid=uid;state.saved=t;}};
  return {api,state,save:(rows=[row])=>T.save(api,"playlist",rows,async()=>state.items)};
}

test("saves by occurrence, checks custom readback and preserves previous edits",async()=>{
  const {save,state}=setup();
  expect(await save()).toBe(1);
  expect(state.uid).toBe(a.uid);
  await expect(save()).rejects.toThrow("custom transition appeared");
  expect(state.writes).toBe(1);
});

test("stale row and conflicting adjacent edits stop before writing",async()=>{
  const {save,state}=setup();
  state.items=[{...a,uid:"duplicate"},b];
  await expect(save()).rejects.toThrow("Track pair changed");
  await expect(save([row,{index:1,transition:{overlap:{startAMs:3000}}}])).rejects.toThrow("Adjacent");
  expect(state.writes).toBe(0);
});

test("ambiguous write, changed order or incorrect confirmation never triggers another write",async()=>{
  for(const mode of ["error","order","wrong"]){
    const {api,state,save}=setup();
    const write=api.setTransitionForTrack;
    api.setTransitionForTrack=async(...args)=>{
      await write(...args);
      if(mode==="error") throw Error("timeout");
      if(mode==="order") state.items=[b,a];
      if(mode==="wrong") state.saved=current;
    };
    await expect(save()).rejects.toThrow("0 verified");
    expect(state.writes).toBe(1);
  }
});
