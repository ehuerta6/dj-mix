import {test, expect} from "bun:test";
import {readFileSync} from "node:fs";

// Expose the private cost functions in the test copy only. For small sets,
// compare every possible incremental move against recomputing the whole set.
const start = "    // --- Multi-Start Late Acceptance Hill Climbing (LAHC) ---";
const source = readFileSync("src/core.js","utf8").replace(start,
  "    return {fullCost, evalReverse, evalBlockSwap, evalSwap, evalOrOpt, o};");
const inspect = require("../src/core.js");
const section = new Function(source.replace("    camelot,\n", "    orderSection, camelot,\n")+"\nreturn DJMixCore.orderSection;")();

test("incremental scoring agrees with full scoring across cuts, repeats, missing BPM and arc positions", async () => {
  for (const n of [3, 5, 9, 16, 23]) {
    const tracks = Array.from({length:n},(_,i)=>({
      title:"Song "+(i%6), artistIds:["artist"+(i%3)], album:"album"+(i%4),
      bpm:i%7 ? 80+(i*19)%69 : null, cam:inspect.camelot(i%12,i%2),
      energy:((i*13)%23)/23, danceability:.85,
    }));
    const {o, fullCost, evalSwap, evalReverse, evalBlockSwap, evalOrOpt} = await section(tracks,{preset:"journey"});
    const base = Array.from(o);
    const initial = fullCost(base);
    let maxError = 0;
    function compare(predicted, actual) {
      maxError = Math.max(maxError, Math.abs(predicted-(fullCost(actual)-initial)));
    }
    for (let a=0;a<n;a++) for (let b=a;b<n;b++) {
      const swapped=base.slice();
      [swapped[a],swapped[b]]=[base[b],base[a]];
      compare(evalSwap(o,a,b), swapped);
      compare(evalReverse(o,a,b), [...base.slice(0,a), ...base.slice(a,b+1).reverse(), ...base.slice(b+1)]);
      for (let c=b+1;c<n;c++) {
        const moved=[...base.slice(0,a), ...base.slice(b+1,c+1), ...base.slice(a,b+1), ...base.slice(c+1)];
        compare(evalBlockSwap(o,a,b,c),moved);
        compare(evalOrOpt(o,a,b-a+1,a+c-b),moved);
        compare(evalOrOpt(o,b+1,c-b,a),moved);
      }
    }
    expect(maxError).toBeLessThan(1e-5);
    expect(Array.from(o)).toEqual(base);
  }
});
