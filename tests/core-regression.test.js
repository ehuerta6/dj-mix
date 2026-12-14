import { test, expect } from "bun:test";
const C = require("../src/core.js");

test("Camelot mapping matches the wheel", () => {
  const cases = [
    [0, 1, "8B"], [9, 0, "8A"], [6, 0, "11A"], [3, 0, "2A"],
    [1, 1, "3B"], [7, 1, "9B"], [4, 0, "9A"], [11, 1, "1B"],
    [8, 0, "1A"], [3, 1, "5B"], [0, 0, "5A"], [5, 1, "7B"],
    [2, 0, "7A"], [9, 1, "11B"],
  ];
  for (const [key, mode, want] of cases) expect(C.camStr(C.camelot(key, mode))).toBe(want);
  expect(C.camelot(-1, 1)).toBeNull();
  expect(C.parseCamelot("13A")).toBeNull();
  expect(C.parseCamelot("8A")).toEqual({ n: 8, l: "A" });
});

test("directional and advanced Camelot transitions behave like real harmonic mixing", () => {
  const k = C.parseCamelot;
  expect(C.keyCost(k("8A"), k("8A"))).toBe(0);
  expect(C.keyCost(k("8A"), k("9A"))).toBe(0.1);
  expect(C.keyCost(k("8A"), k("8B"))).toBe(0.1);
  expect(C.keyCost(k("12A"), k("1A"))).toBe(0.1);
  expect(C.offWheel(k("8A"), k("2B"))).toBe(true);

  // Directional +1 vs -1 with energy slope
  expect(C.keyCost(k("8A"), k("9A"), { energyDelta: 0.1 })).toBeLessThan(
    C.keyCost(k("8A"), k("7A"), { energyDelta: 0.1 })
  );
  expect(C.keyCost(k("8A"), k("7A"), { energyDelta: -0.1 })).toBeLessThan(
    C.keyCost(k("8A"), k("9A"), { energyDelta: -0.1 })
  );

  // Advanced modulations beat dissonant clashes
  expect(C.keyCost(k("8A"), k("10A"), { energyDelta: 0.1 })).toBeLessThan(0.4); // +2 energy boost
  expect(C.keyCost(k("8A"), k("11B"))).toBeLessThan(0.5); // parallel major/minor (same root)
  expect(C.keyCost(k("8A"), k("3A"), { energyDelta: 0.1 })).toBeLessThan(0.6); // +7 Jaws semitone boost
  expect(C.keyCost(k("8A"), k("9B"))).toBeLessThan(C.keyCost(k("8A"), k("7B"))); // asymmetric diagonals

  // Cross-engine v2 vs v1 damping & percussive/rap tolerance
  const clashSameEngine = C.keyCost(k("8A"), k("2B"), { a: { keySource: "v2" }, b: { keySource: "v2" } });
  const clashCrossEngine = C.keyCost(k("8A"), k("2B"), { a: { keySource: "v2" }, b: { keySource: "v1" } });
  expect(clashCrossEngine).toBeLessThan(clashSameEngine);

  const clashMelodic = C.keyCost(k("8A"), k("2B"), { a: { speechiness: 0.04 }, b: { speechiness: 0.05 } });
  const clashRap = C.keyCost(k("8A"), k("2B"), { a: { speechiness: 0.45 }, b: { speechiness: 0.4 } });
  expect(clashRap).toBeLessThan(clashMelodic);
});

test("half-time/double-time BPM equivalence, percentage pitch scaling, and tempo-over-key hierarchy", () => {
  // 70 <-> 140 and 87 <-> 174 beatmatch with 0% pitch bend
  expect(C.bpmDiffPct(70, 140).pct).toBeCloseTo(0, 6);
  expect(C.bpmDiffPct(87, 174).pct).toBeCloseTo(0, 6);
  expect(C.bpmCost({ bpm: 70 }, { bpm: 140 })).toBeLessThan(0.3);

  // 5 BPM at 75 BPM (6.7%) must cost much more than 5 BPM at 170 BPM (2.9%)
  expect(C.bpmCost({ bpm: 75 }, { bpm: 80 })).toBeGreaterThan(C.bpmCost({ bpm: 170 }, { bpm: 175 }) * 3);

  // Convexity: two 5% steps beat one 10% cliff
  const twoSteps = C.bpmCost({ bpm: 100 }, { bpm: 105 }) + C.bpmCost({ bpm: 105 }, { bpm: 110 });
  const oneCliff = C.bpmCost({ bpm: 100 }, { bpm: 110 });
  expect(twoSteps).toBeLessThan(oneCliff);

  // Tempo beats key: a 14 BPM jump at 120 BPM (11.7%) must cost strictly more than a Camelot clash
  const bigBpmJump = 1.5 * C.bpmCost({ bpm: 120 }, { bpm: 134 });
  const keyClash = C.keyCost(C.parseCamelot("8A"), C.parseCamelot("2B"));
  expect(bigBpmJump).toBeGreaterThan(keyClash * 2);

  // Meter mismatch (3/4 vs 4/4) is heavily penalized even at identical BPM
  expect(C.bpmCost({ bpm: 120, timeSignature: 3 }, { bpm: 120, timeSignature: 4 })).toBeGreaterThanOrEqual(2.5);
});

test("null BPM and null key cannot be exploited as free wormholes", () => {
  const a = { bpm: 85, cam: C.parseCamelot("8A") };
  const c = { bpm: 135, cam: C.parseCamelot("2B") };
  const blank = { bpm: null, cam: null };

  // Key triangle inequality: routing through null key is NEVER cheaper than a direct clash
  const directKey = C.keyCost(a.cam, c.cam);
  const viaNullKey = C.keyCost(a.cam, blank.cam) + C.keyCost(blank.cam, c.cam);
  expect(viaNullKey).toBeGreaterThanOrEqual(directKey);

  // Null BPM must carry an uncertainty penalty, never 0
  expect(C.bpmCost(a, blank)).toBeGreaterThan(1.0);
  expect(C.bpmCost(blank, blank)).toBeGreaterThan(1.0);
});

test("vibe, timbre, loudness shock, vocal clash, and era continuity separate incompatible tracks", () => {
  const folk = {
    title: "Folk", artists: ["A"], bpm: 122, cam: C.parseCamelot("8A"),
    energy: 0.65, acousticness: 0.9, danceability: 0.45, valence: 0.75,
    instrumentalness: 0.02, speechiness: 0.04, loudness: -13, year: 1972,
  };
  const techno = {
    title: "Techno", artists: ["B"], bpm: 122, cam: C.parseCamelot("8A"),
    energy: 0.65, acousticness: 0.02, danceability: 0.85, valence: 0.15,
    instrumentalness: 0.85, speechiness: 0.05, loudness: -4, year: 2025,
  };
  const deepHouse = {
    title: "Deep", artists: ["C"], bpm: 122, cam: C.parseCamelot("8A"),
    energy: 0.65, acousticness: 0.05, danceability: 0.82, valence: 0.22,
    instrumentalness: 0.78, speechiness: 0.04, loudness: -5.5, year: 2024,
  };

  expect(C.vibeCost(techno, deepHouse)).toBeLessThan(0.5);
  expect(C.vibeCost(folk, techno)).toBeGreaterThan(3.0);

  // Vocal clash penalty applies EVEN in the exact same key (two singers clash in 1-4 kHz)
  const v1 = { title: "Pop A (Radio Edit)", durationMs: 165000, instrumentalness: 0.0, speechiness: 0.12, cam: C.parseCamelot("8A") };
  const v2Same = { title: "Pop B (Radio Edit)", durationMs: 170000, instrumentalness: 0.0, speechiness: 0.12, cam: C.parseCamelot("8A") };
  const v2Clash = { title: "Pop C (Radio Edit)", durationMs: 170000, instrumentalness: 0.0, speechiness: 0.12, cam: C.parseCamelot("2B") };
  const v2Ext = { title: "Club D (Extended Mix)", durationMs: 360000, instrumentalness: 0.0, speechiness: 0.12, cam: C.parseCamelot("8A") };
  expect(C.vocalClashCost(v1, v2Same, 0)).toBeGreaterThan(1.5);
  expect(C.vocalClashCost(v1, v2Clash, 1.2)).toBeGreaterThan(C.vocalClashCost(v1, v2Same, 0));
  expect(C.vocalClashCost(v1, v2Ext, 0)).toBeLessThan(C.vocalClashCost(v1, v2Same, 0) * 0.4);
});

test("wall-of-sound density mud penalizes brickwalled overlaps and relieves asymmetric handoffs", () => {
  const brickA = { title: "Banger A", durationMs: 170000, loudness: -4.2, energy: 0.92, instrumentalness: 0.01 };
  const brickB = { title: "Banger B", durationMs: 175000, loudness: -4.5, energy: 0.90, instrumentalness: 0.02 };
  const stripped = { title: "Club Tool (Extended Mix)", durationMs: 380000, loudness: -7.5, energy: 0.72, instrumentalness: 0.85 };

  expect(C.densityMudCost(brickA, brickB)).toBeGreaterThan(0.9);
  expect(C.densityMudCost(brickA, stripped)).toBeLessThan(0.15);
});

test("rhythmic family and live-drummer drift separate quantized club from live organic grooves", () => {
  const techHouse = { title: "Tech House (Extended Mix)", durationMs: 360000, bpm: 124, danceability: 0.84, acousticness: 0.02, liveness: 0.08, instrumentalness: 0.75, year: 2024 };
  const liveFunk = { title: "70s Live Funk", durationMs: 210000, bpm: 124, danceability: 0.58, acousticness: 0.62, liveness: 0.45, instrumentalness: 0.1, year: 1976 };
  const ambient = { title: "Ambient Bridge", durationMs: 240000, bpm: 124, danceability: 0.25, acousticness: 0.4, energy: 0.22, instrumentalness: 0.88, year: 2022 };

  expect(C.grooveFamily(techHouse)).toBe("club_quantized");
  expect(C.grooveFamily(liveFunk)).toBe("live_organic");
  expect(C.grooveFamily(ambient)).toBe("beatless");
  expect(C.rhythmCost(techHouse, liveFunk)).toBeGreaterThan(1.5);
  expect(C.rhythmCost(techHouse, ambient)).toBeLessThan(0.3);

  // 70 BPM live acoustic ballad must NOT fold cheaply into 140 BPM techno
  const ballad = { title: "Acoustic Ballad", bpm: 70, danceability: 0.35, acousticness: 0.85, liveness: 0.2, year: 1995 };
  const techno = { title: "Peak Techno (Club Mix)", bpm: 140, danceability: 0.80, acousticness: 0.01, liveness: 0.08, instrumentalness: 0.8, year: 2025 };
  expect(C.bpmCost(ballad, techno)).toBeGreaterThan(0.75);
});

test("multi-style playlist fluidity: v3 cuts vocal clashes, mud, and drift clashes vs input order", async () => {
  // 24 tracks: vocal radio pop, extended club instrumentals, and live organic rock at similar BPMs
  const tracks = [];
  for (let i = 0; i < 8; i++) {
    tracks.push({
      title: `Pop Hit ${i} (Radio Edit)`, artists: [`PopStar ${i}`], durationMs: 165000,
      bpm: 122 + (i % 3), cam: C.parseCamelot("8A"), energy: 0.88, loudness: -4.5,
      danceability: 0.78, acousticness: 0.08, instrumentalness: 0.0, speechiness: 0.1, liveness: 0.1, year: 2024,
    });
    tracks.push({
      title: `Club Groove ${i} (Extended Mix)`, artists: [`HouseDJ ${i}`], durationMs: 360000,
      bpm: 123 + (i % 3), cam: C.parseCamelot("8A"), energy: 0.76, loudness: -6.5,
      danceability: 0.84, acousticness: 0.02, instrumentalness: 0.82, speechiness: 0.04, liveness: 0.08, year: 2024,
    });
    tracks.push({
      title: `Indie Live ${i}`, artists: [`Band ${i}`], durationMs: 210000,
      bpm: 122 + (i % 3), cam: C.parseCamelot("8A"), energy: 0.65, loudness: -9.5,
      danceability: 0.45, acousticness: 0.72, instrumentalness: 0.05, speechiness: 0.06, liveness: 0.48, year: 1984,
    });
  }
  const raw = C.check(tracks, tracks.map((_, i) => i));
  const o = await C.order(tracks, { yieldEvery: 0 });
  const r = C.check(tracks, o);

  expect(r.complete).toBe(true);
  expect(r.driftClashes).toBeLessThan(raw.driftClashes);
  // Pop vocal radio edits should interleave with extended club grooves rather than stacking back-to-back
  let popBackToBack = 0;
  for (let i = 1; i < o.length; i++) {
    if (tracks[o[i - 1]].title.startsWith("Pop Hit") && tracks[o[i]].title.startsWith("Pop Hit")) popBackToBack++;
  }
  expect(popBackToBack).toBeLessThanOrEqual(2);
  expect(r.fluidityScore).toBeGreaterThan(raw.fluidityScore);
});

test("anti-ping-pong variety breaks up A-B-A-B patterns and featured artist overlaps", async () => {
  // 16 tracks across 4 artists, all identical BPM/key/energy so only variety separates them
  const tracks = [];
  for (let i = 0; i < 16; i++) {
    const artist = `Artist ${i % 4}`;
    tracks.push({
      title: `Song ${i}`,
      artists: i % 4 === 0 ? [artist, "Shared Feat"] : [artist],
      artistIds: i % 4 === 0 ? [`id:${artist}`, "id:feat"] : [`id:${artist}`],
      album: `Album ${i % 4}`,
      bpm: 124,
      cam: C.parseCamelot("8A"),
      energy: 0.7,
    });
  }
  const o = await C.order(tracks, { yieldEvery: 0 });
  const r = C.check(tracks, o);
  expect(r.complete).toBe(true);
  expect(r.artistPingPongs).toBe(0);
});

test("multi-genre open-format playlist clusters into coherent BPM/vibe pockets", async () => {
  // 45 tracks: 15 hip-hop (90-94 BPM), 15 house (123-127 BPM), 15 DnB (172-176 BPM), interleaved
  const tracks = [];
  const keys = ["8A", "9A", "10A", "8B", "9B"];
  for (let i = 0; i < 15; i++) {
    tracks.push({
      title: `HipHop ${i}`, artists: [`Rapper ${i}`], bpm: 90 + (i % 5),
      cam: C.parseCamelot(keys[i % 5]), energy: 0.45 + (i % 5) * 0.04,
      danceability: 0.78, acousticness: 0.25, valence: 0.5, speechiness: 0.28, loudness: -7,
    });
    tracks.push({
      title: `House ${i}`, artists: [`DJ ${i}`], bpm: 123 + (i % 5),
      cam: C.parseCamelot(keys[(i + 1) % 5]), energy: 0.65 + (i % 5) * 0.04,
      danceability: 0.85, acousticness: 0.03, valence: 0.65, speechiness: 0.05, loudness: -5.5,
    });
    tracks.push({
      title: `DnB ${i}`, artists: [`Producer ${i}`], bpm: 172 + (i % 5),
      cam: C.parseCamelot(keys[(i + 2) % 5]), energy: 0.80 + (i % 5) * 0.04,
      danceability: 0.62, acousticness: 0.01, valence: 0.4, speechiness: 0.06, loudness: -4.5,
    });
  }

  const inputReport = C.check(tracks, tracks.map((_, i) => i));
  const o = await C.order(tracks, { yieldEvery: 0 });
  const r = C.check(tracks, o);

  expect(r.complete).toBe(true);
  // Interleaved input has ~44 catastrophic BPM jumps; pocketed mix should have <= 3 pocket boundaries
  expect(inputReport.badBpmJumps).toBeGreaterThan(35);
  expect(r.badBpmJumps).toBeLessThanOrEqual(4);
  expect(r.totalTransitionCost).toBeLessThan(inputReport.totalTransitionCost * 0.25);
});

test("adaptive energy arcs resolve with a real cooldown and scale to playlist size", () => {
  // Medium journey: calm start, high wave-2 peak, real cooldown at end (NOT 0.70!)
  expect(C.target(0.0, 40, "auto")).toBeLessThan(0.25);
  expect(C.target(0.76, 40, "auto")).toBeGreaterThan(0.85);
  expect(C.target(1.0, 40, "auto")).toBeLessThan(0.42);

  // Short playlist: single clean peak + cooldown
  expect(C.target(0.72, 10, "auto")).toBeGreaterThan(0.85);
  expect(C.target(1.0, 10, "auto")).toBeLessThan(0.58);

  // Long playlist (160 tracks): periodic waves instead of a single 7-hour low-energy slog
  const earlyPeak = Math.max(...Array.from({ length: 25 }, (_, i) => C.target(i / 159, 160, "auto")));
  expect(earlyPeak).toBeGreaterThan(0.7);
});

test("missing energy tracks stay null instead of being poisoned to 0.5", () => {
  const tracks = [
    { energy: 0.2 },
    { energy: null },
    { energy: 0.9 },
  ];
  const ranks = C.energyRank(tracks);
  expect(ranks[0]).toBe(0);
  expect(ranks[1]).toBeNull();
  expect(ranks[2]).toBe(1);
});

test("unmixable tracks (skits/spoken word) are quarantined away from the middle of the set", async () => {
  const tracks = Array.from({ length: 16 }, (_, i) => ({
    title: `Club ${i}`, artists: [`Artist ${i}`], bpm: 124 + (i % 3),
    cam: C.parseCamelot(`${(i % 4) + 7}A`), energy: 0.5 + (i % 5) * 0.08,
    danceability: 0.82, acousticness: 0.05, speechiness: 0.05, mixable: true,
  }));
  tracks.splice(5, 0, {
    title: "Spoken Skit", artists: ["Host"], bpm: null, cam: null,
    energy: 0.2, speechiness: 0.88, mixable: false,
  });

  const o = await C.order(tracks, { yieldEvery: 0 });
  const skitPos = o.indexOf(5);
  // Quarantined at start or end (within last 2 or first 2 slots)
  expect(skitPos <= 1 || skitPos >= tracks.length - 2).toBe(true);
});

const fake = (n) => Array.from({ length: n }, (_, i) => ({
  title: `Track ${i % 7 === 0 ? "Same" : i}${i % 7 === 0 ? ` (Remix ${i})` : ""}`,
  artists: [`Artist ${i % 5}`],
  cam: { n: (i * 5) % 12 + 1, l: i % 2 ? "A" : "B" },
  bpm: 120 + (i % 6),
  energy: ((i * 37) % 100) / 100,
}));

test("order is a full permutation, deterministic, and beats the input order", async () => {
  const t = fake(80);
  const o1 = await C.order(t, { steps: 60000, yieldEvery: 0 });
  const o2 = await C.order(t, { steps: 60000, yieldEvery: 0 });
  expect(o1).toEqual(o2);

  const r = C.check(t, o1);
  const raw = C.check(t, t.map((_, i) => i));
  expect(r.complete).toBe(true);
  expect(r.off).toBeLessThan(raw.off);
  expect(r.totalTransitionCost).toBeLessThan(raw.totalTransitionCost);
});

test("energy follows the journey arc: calm start, higher peak later", async () => {
  const t = fake(60);
  const o = await C.order(t, { steps: 60000, yieldEvery: 0, preset: "journey" });
  const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  expect(avg(o.slice(0, 6).map((i) => t[i].energy))).toBeLessThan(avg(o.slice(40, 50).map((i) => t[i].energy)));
});

test("200-track playlist optimizes cleanly in under 1.5 seconds", async () => {
  const t = fake(200);
  const t0 = performance.now();
  const o = await C.order(t, { yieldEvery: 0 });
  const elapsed = performance.now() - t0;
  expect(C.check(t, o).complete).toBe(true);
  expect(elapsed).toBeLessThan(1500);
});

test("unknown tempo cannot lower the direct tempo and meter cost", () => {
  for (const bpm of [40, 70, 80, 120, 160, 240]) {
    for (const next of [40, 80, 120, 240]) {
      const a = { bpm, timeSignature: 3 }, b = { bpm: next, timeSignature: 4 };
      for (const missing of [null, 0, NaN, Infinity, -3]) {
        const x = { bpm: missing };
        expect(C.bpmCost(a, x) + C.bpmCost(x, b)).toBeGreaterThanOrEqual(C.bpmCost(a, b));
      }
    }
  }
});

test("quarantine survives optimization, including short sets and multiple boundary entries", async () => {
  for (const n of [2, 12, 302]) {
    const tracks = Array.from({ length: n }, (_, i) => ({
      title: 'Track ' + i, artists: ['Art' + i], bpm: 80 + 2 * (i % 24),
      energy: (i % 10) / 10, cam: C.camelot(i % 12, 1), mixable: i !== (n === 2 ? 0 : 6),
    }));
    if (n > 2) tracks[2].speechiness = 0.8;
    const order = await C.order(tracks, { yieldEvery: 0 });
    expect(order.slice(n === 2 ? -1 : -2)).toEqual(n === 2 ? [0] : [2, 6]);
    expect(new Set(order).size).toBe(n);
  }
});

test("bounded sections preserve every index and share the selected energy arc", async () => {
  const tracks = Array.from({ length: 1031 }, (_, i) => ({
    title: String(i), bpm: 100, energy: i % 13 ? (i * 73 % 1031) / 1031 : null,
  }));
  for (const preset of ["warmup", "cooldown"]) {
    const order = await C.order(tracks, { steps: 100, yieldEvery: 0, preset });
    expect(order.slice().sort((a, b) => a - b)).toEqual(tracks.map((_, i) => i));
    const mean = (ids) => ids.reduce((sum, i) => sum + (tracks[i].energy ?? 0), 0) / ids.length;
    const delta = mean(order.slice(-300)) - mean(order.slice(0, 300));
    expect(preset === "warmup" ? delta : -delta).toBeGreaterThan(0.35);
  }
});

test("comparison excludes missing data and counts only measured transitions", () => {
  const tracks = [{ bpm: 80, energy: 0, cam: C.parseCamelot("1A") },
    { bpm: 120, energy: 1, cam: C.parseCamelot("6B") }, {}];
  const r = C.check(tracks, [0, 1, 2]);
  expect([r.keyPairs, r.off, r.bpmPairs, r.badBpmJumps]).toEqual([1, 1, 1, 1]);
  expect(r.meanEnergyStep).toBeCloseTo(C.dancefloorEnergy(tracks[1]) - C.dancefloorEnergy(tracks[0]));
  expect(C.check(tracks, [0, 2, 1]).meanEnergyStep).toBeNull();
});

test("Spotify Mix transition advisor matches real Spotify Mix presets, 16-bar threshold, and (Mixed) cuts", () => {
  // Pre-mixed compilation track gets low runway prior
  expect(C.classifyStructure({ title: "Club Anthem (Mixed)" })).toBe("mixed_comp");
  expect(C.runwayPrior({ title: "Club Anthem (Mixed)", durationMs: 360000 })).toBeLessThanOrEqual(0.2);

  // Extended club tracks >110 BPM within 4% -> Blend 16 bars with beatmatch
  const extA = { title: "Track A (Extended Mix)", durationMs: 360000, bpm: 124, cam: C.parseCamelot("8A"), energy: 0.72, loudness: -7, danceability: 0.84, acousticness: 0.02, instrumentalness: 0.8, liveness: 0.08, year: 2024 };
  const extB = { title: "Track B (Club Mix)", durationMs: 370000, bpm: 126, cam: C.parseCamelot("9A"), energy: 0.74, loudness: -7, danceability: 0.84, acousticness: 0.02, instrumentalness: 0.8, liveness: 0.08, year: 2024 };
  const sClub = C.suggestSpotifyTransition(extA, extB);
  expect(sClub.preset).toBe("Blend");
  expect(sClub.bars).toBe(16);
  expect(sClub.beatmatch).toBe(true);

  // Rap / vocal-heavy tracks -> Slam 2 bars (manual)
  const rapA = { title: "Bars A", durationMs: 170000, bpm: 94, cam: C.parseCamelot("8A"), energy: 0.8, danceability: 0.8, speechiness: 0.32, instrumentalness: 0.0 };
  const rapB = { title: "Bars B", durationMs: 175000, bpm: 96, cam: C.parseCamelot("8A"), energy: 0.8, danceability: 0.8, speechiness: 0.28, instrumentalness: 0.0 };
  const sRap = C.suggestSpotifyTransition(rapA, rapB);
  expect(sRap.preset).toBe("Slam");
  expect(sRap.bars).toBe(2);
  expect(sRap.manual).toBe(true);

  // Live organic rock -> Smooth Crossfade with beatmatch off
  const rockA = { title: "Live Rock A", bpm: 122, cam: C.parseCamelot("8A"), danceability: 0.45, acousticness: 0.72, liveness: 0.5, year: 1978 };
  const rockB = { title: "Live Rock B", bpm: 124, cam: C.parseCamelot("8A"), danceability: 0.48, acousticness: 0.68, liveness: 0.45, year: 1980 };
  const sRock = C.suggestSpotifyTransition(rockA, rockB);
  expect(sRock.preset).toBe("Smooth Crossfade");
  expect(sRock.beatmatch).toBe(false);

  // Ambient / beatless -> Melt 4 bars with beatmatch off
  const amb = { title: "Ambient Intro", bpm: 100, energy: 0.2, danceability: 0.25, instrumentalness: 0.9 };
  const sAmb = C.suggestSpotifyTransition(amb, extA);
  expect(sAmb.preset).toBe("Melt");
  expect(sAmb.beatmatch).toBe(false);

  // analyzeTransitions returns n-1 entries
  const plan = C.analyzeTransitions([amb, extA, extB], [0, 1, 2]);
  expect(plan.length).toBe(2);
  expect(plan[1].preset).toBe("Blend");
});

test("probabilistic vibe classifier disambiguates Reggaeton vs Hip-Hop, House vs Techno, and Rock vs EDM", () => {
  const reggaeton = { bpm: 96, energy: 0.80, danceability: 0.83, acousticness: 0.14, instrumentalness: 0.0, speechiness: 0.11, valence: 0.78, durationMs: 195000 };
  const hiphop = { bpm: 94, energy: 0.66, danceability: 0.80, acousticness: 0.10, instrumentalness: 0.0, speechiness: 0.34, valence: 0.40, durationMs: 185000 };
  const house = { bpm: 124, energy: 0.82, danceability: 0.80, acousticness: 0.02, instrumentalness: 0.35, speechiness: 0.05, valence: 0.56, durationMs: 280000 };
  const techno = { bpm: 136, energy: 0.90, danceability: 0.66, acousticness: 0.01, instrumentalness: 0.82, speechiness: 0.05, valence: 0.16, durationMs: 360000 };
  const rock = { bpm: 126, energy: 0.85, danceability: 0.42, acousticness: 0.08, instrumentalness: 0.05, speechiness: 0.06, valence: 0.45, durationMs: 230000 };
  const lofi = { bpm: 78, energy: 0.24, danceability: 0.52, acousticness: 0.72, instrumentalness: 0.85, speechiness: 0.04, valence: 0.25, durationMs: 165000 };

  expect(C.classifyTrackVibe(reggaeton).top).toBe("latin");
  expect(C.classifyTrackVibe(hiphop).top).toBe("hiphop");
  expect(C.classifyTrackVibe(house).top).toBe("house");
  expect(C.classifyTrackVibe(techno).top).toBe("techno");
  expect(C.classifyTrackVibe(rock).top).toBe("rock");
  expect(C.classifyTrackVibe(lofi).top).toBe("chill");
});

test("analyzePlaylist detects Vibe DNA, mixing profile, and auto-selects matching energy arc", () => {
  // 1) Peak-hour dark techno crate -> club_blend + peak + Dark / Tense
  const technoCrate = Array.from({ length: 12 }, (_, i) => ({
    bpm: 132 + (i % 5), energy: 0.84 + (i % 4) * 0.03, danceability: 0.72,
    acousticness: 0.01, instrumentalness: 0.78, speechiness: 0.05, valence: 0.18,
    loudness: -5.5, liveness: 0.1, durationMs: 350000,
  }));
  const dnaClub = C.analyzePlaylist(technoCrate);
  expect(dnaClub.mixProfile).toBe("club_blend");
  expect(dnaClub.recommendedPreset).toBe("peak");
  expect(dnaClub.mood).toBe("Dark / Tense");
  expect(dnaClub.topVibes[0].id).toBe("techno");

  // 2) Low-energy lo-fi / acoustic crate -> chill_acoustic + chill
  const chillCrate = Array.from({ length: 12 }, (_, i) => ({
    bpm: 78 + (i % 6), energy: 0.24 + (i % 3) * 0.04, danceability: 0.50,
    acousticness: 0.76, instrumentalness: 0.80, speechiness: 0.04, valence: 0.30,
    loudness: -14, liveness: 0.1, durationMs: 175000,
  }));
  const dnaChill = C.analyzePlaylist(chillCrate);
  expect(dnaChill.mixProfile).toBe("chill_acoustic");
  expect(dnaChill.recommendedPreset).toBe("chill");

  // 3) Multi-genre open-format party crate -> open_format + higher entropy
  const partyCrate = [
    ...Array.from({ length: 5 }, (_, i) => ({ bpm: 94 + i, energy: 0.75, danceability: 0.82, acousticness: 0.12, instrumentalness: 0.0, speechiness: 0.30, valence: 0.48 })),
    ...Array.from({ length: 5 }, (_, i) => ({ bpm: 124 + i, energy: 0.84, danceability: 0.80, acousticness: 0.02, instrumentalness: 0.40, speechiness: 0.05, valence: 0.62 })),
    ...Array.from({ length: 5 }, (_, i) => ({ bpm: 170 + i, energy: 0.92, danceability: 0.54, acousticness: 0.01, instrumentalness: 0.45, speechiness: 0.07, valence: 0.35 })),
  ];
  const dnaParty = C.analyzePlaylist(partyCrate);
  expect(dnaParty.mixProfile).toBe("open_format");
  expect(dnaParty.entropy).toBeGreaterThan(dnaClub.entropy);
});

test("regression: harmonic key, asymmetric Outro->Intro phrasing, and vocal clash never get drowned out", () => {
  const k = C.parseCamelot;

  // 1) Off-wheel key clash must outweigh moderate valence/danceability differences across every profile
  const a = { bpm: 122, cam: k("8A"), energy: 0.78, danceability: 0.80, valence: 0.72, acousticness: 0.10, instrumentalness: 0.0, speechiness: 0.10, durationMs: 210000 };
  const inKeyDiffVibe = { bpm: 122, cam: k("9A"), energy: 0.78, danceability: 0.65, valence: 0.35, acousticness: 0.18, instrumentalness: 0.0, speechiness: 0.10, durationMs: 210000 };
  const offKeySameVibe = { bpm: 122, cam: k("2B"), energy: 0.78, danceability: 0.80, valence: 0.72, acousticness: 0.10, instrumentalness: 0.0, speechiness: 0.10, durationMs: 210000 };
  for (const prof of Object.values(C.PROFILE_WEIGHTS)) {
    expect(C.transitionCost(a, inKeyDiffVibe, 0, prof)).toBeLessThan(C.transitionCost(a, offKeySameVibe, 0, prof));
  }

  // 2) Asymmetric Outro -> Intro cuepoints: clean outro (18s) into clean intro (16s) beats cold outro (2s) into cold intro (2s)
  const cleanOutColdIn = { bpm: 124, cam: k("8A"), durationMs: 200000, cueFadeIn: 2, cueFadeOut: 182, instrumentalness: 0.0, speechiness: 0.12 };
  const cleanInColdOut = { bpm: 124, cam: k("8A"), durationMs: 200000, cueFadeIn: 16, cueFadeOut: 198, instrumentalness: 0.0, speechiness: 0.12 };
  expect(C.vocalClashCost(cleanOutColdIn, cleanInColdOut, 0)).toBeLessThan(0.2);
  expect(C.vocalClashCost(cleanInColdOut, cleanOutColdIn, 0)).toBeGreaterThan(2.0);
  expect(C.transitionCost(cleanOutColdIn, cleanInColdOut, 0)).toBeLessThan(C.transitionCost(cleanInColdOut, cleanOutColdIn, 0) - 2.0);

  // 3) No handoff ceiling: vocal clash + dissonant key strictly worse than vocal clash in same key
  const coldA = { title: "Hit A (Radio Edit)", bpm: 124, cam: k("8A"), durationMs: 165000, energy: 0.88, loudness: -4.5, instrumentalness: 0.0, speechiness: 0.12 };
  const coldBSameKey = { title: "Hit B (Radio Edit)", bpm: 124, cam: k("8A"), durationMs: 165000, energy: 0.88, loudness: -4.5, instrumentalness: 0.0, speechiness: 0.12 };
  const coldBOffKey = { title: "Hit C (Radio Edit)", bpm: 124, cam: k("2B"), durationMs: 165000, energy: 0.88, loudness: -4.5, instrumentalness: 0.0, speechiness: 0.12 };
  expect(C.transitionCost(coldA, coldBOffKey, 0)).toBeGreaterThan(C.transitionCost(coldA, coldBSameKey, 0) + 3.0);

  // 4) No fake 110 BPM rhythm cliff between adjacent-BPM urban/pop tracks
  const t109 = { bpm: 109, danceability: 0.78, acousticness: 0.12, speechiness: 0.14, instrumentalness: 0.02 };
  const t111 = { bpm: 111, danceability: 0.76, acousticness: 0.12, speechiness: 0.10, instrumentalness: 0.02 };
  expect(C.rhythmCost(t109, t111)).toBeLessThan(0.2);
});

test("regression v4.2: 12-inch regex, NaN/out-of-range sanitization, bpmCost symmetry/monotonicity, null-key vocal clash, and check alignment", () => {
  const k = C.parseCamelot;

  // 1) 12" vinyl mix regex matches quotes without relying on \b after punctuation
  expect(C.classifyStructure({ title: 'Blue Monday (12" Mix)' })).toBe("extended");
  expect(C.classifyStructure({ title: "Track 12” Version" })).toBe("extended");
  expect(C.classifyStructure({ title: "Track 12" })).toBe("standard");

  // 2) Strict camelot validation & NaN/out-of-range sanitization never produce NaN
  expect(C.camelot(NaN, 1)).toBeNull();
  expect(C.camelot(12, 1)).toBeNull();
  expect(C.camelot(0, 2)).toBeNull();
  expect(C.camelot(1.5, 1)).toBeNull();
  const dirtyA = {
    title: "Dirty A", bpm: NaN, cam: null, durationMs: -500,
    energy: NaN, danceability: Infinity, valence: -Infinity,
    acousticness: NaN, instrumentalness: 1.5, speechiness: -0.2,
    loudness: NaN, liveness: NaN, timeSignature: -4, year: NaN,
  };
  const dirtyB = {
    title: "Dirty B", bpm: 124, cam: k("8A"), durationMs: 200000,
    energy: 0.7, danceability: 0.8, valence: 0.5, acousticness: 0.1,
    instrumentalness: 0.0, speechiness: 0.1, loudness: -6, timeSignature: 4, year: 2024,
  };
  expect(Number.isFinite(C.transitionCost(dirtyA, dirtyB, NaN))).toBe(true);
  expect(Number.isFinite(C.transitionCost(dirtyB, dirtyA, 0))).toBe(true);
  expect(C.suggestSpotifyTransition(dirtyA, dirtyB).preset).toBeTruthy();
  expect(Number.isFinite(C.check([dirtyA, dirtyB], [0, 1]).totalTransitionCost)).toBe(true);

  // 3) bpmDiffPct is symmetric and bpmCost is monotonic across -8%
  expect(C.bpmDiffPct(120, 132).pct).toBeCloseTo(C.bpmDiffPct(132, 120).pct, 10);
  expect(C.bpmCost({ bpm: 120 }, { bpm: 110.40 })).toBeLessThanOrEqual(C.bpmCost({ bpm: 120 }, { bpm: 110.35 }));

  // 4) Null key must not inflate vocalClashCost inside transitionCost
  const vSameA = { bpm: 124, cam: k("8A"), durationMs: 165000, instrumentalness: 0.0, speechiness: 0.12 };
  const vSameB = { bpm: 124, cam: k("8A"), durationMs: 165000, instrumentalness: 0.0, speechiness: 0.12 };
  const vNullA = { bpm: 124, cam: null, durationMs: 165000, instrumentalness: 0.0, speechiness: 0.12 };
  const vNullB = { bpm: 124, cam: null, durationMs: 165000, instrumentalness: 0.0, speechiness: 0.12 };
  const diffKeyOnly = C.PROFILE_WEIGHTS.balanced.key * (C.keyCost(null, null) - C.keyCost(k("8A"), k("8A")));
  expect(C.transitionCost(vNullA, vNullB) - C.transitionCost(vSameA, vSameB)).toBeCloseTo(diffKeyOnly, 6);

  // 5) Double-time pop (171 BPM, vocal, mid-energy) stays pop_club; beatless gets attenuated bpmCost
  const fastPop = { bpm: 171, energy: 0.73, danceability: 0.65, acousticness: 0.08, instrumentalness: 0.0, speechiness: 0.05 };
  const dnb = { bpm: 174, energy: 0.90, danceability: 0.58, acousticness: 0.01, instrumentalness: 0.45, speechiness: 0.06 };
  expect(C.grooveFamily(fastPop)).toBe("pop_club");
  expect(C.grooveFamily(dnb)).toBe("bass_fast");
  const beatless = { bpm: 90, energy: 0.2, danceability: 0.25, instrumentalness: 0.9 };
  const club = { bpm: 124, energy: 0.8, danceability: 0.82, instrumentalness: 0.5 };
  expect(C.bpmCost(beatless, club)).toBeLessThan(2.0);

  // 6) Single-sided cueFadeIn honored by runwayPrior; phrasingCost ignores cueFadeOut without durationMs
  expect(C.runwayPrior({ cueFadeIn: 16, durationMs: 150000, title: "Short (Radio Edit)" })).toBeGreaterThan(0.35);
  expect(C.phrasingCost({ cueFadeOut: 120 }, { cueFadeIn: 1 })).toBe(0);

  // 7) check() matches orderSection's mixProfile weights and actual energy delta
  const pair = [
    { bpm: 124, cam: k("8A"), energy: 0.72, danceability: 0.82, acousticness: 0.02, instrumentalness: 0.75, speechiness: 0.04, valence: 0.25, durationMs: 360000 },
    { bpm: 126, cam: k("9A"), energy: 0.86, danceability: 0.80, acousticness: 0.02, instrumentalness: 0.78, speechiness: 0.04, valence: 0.22, durationMs: 360000 },
  ];
  const dna = C.analyzePlaylist(pair);
  const w = C.PROFILE_WEIGHTS[dna.mixProfile] || C.PROFILE_WEIGHTS.balanced;
  const eDelta = C.dancefloorEnergy(pair[1]) - C.dancefloorEnergy(pair[0]);
  expect(C.check(pair, [0, 1], { dna }).totalTransitionCost).toBeCloseTo(C.transitionCost(pair[0], pair[1], eDelta, w), 6);
});

test("v5 Phase 1 & 2: meanEnergyStep abs fix, Ishizaki asymmetry, anti-deflation, Reggaeton clamp, and overlapAlpha", () => {
  const k = C.parseCamelot;

  // 1) meanEnergyStep uses Math.abs(eDelta) so oscillating playlists don't cancel to 0%
  const osc = [
    { bpm: 120, energy: 0.2, cam: k("8A") },
    { bpm: 120, energy: 0.8, cam: k("8A") },
    { bpm: 120, energy: 0.2, cam: k("8A") },
    { bpm: 120, energy: 0.8, cam: k("8A") },
  ];
  expect(C.check(osc, [0, 1, 2, 3]).meanEnergyStep).toBeGreaterThan(0.4);

  // 2) Reggaeton / Latin double-BPM clamp (144-204 BPM -> half-time 72-102 BPM)
  const regDouble = {
    bpm: 188, energy: 0.78, danceability: 0.84, acousticness: 0.12,
    instrumentalness: 0.0, speechiness: 0.12, valence: 0.76, durationMs: 195000,
  };
  expect(C.effectiveBpm(regDouble)).toBe(94);
  expect(C.grooveFamily(regDouble)).toBe("urban_rhythmic");
  expect(C.tempoLane(regDouble)).toBe(0);

  // 3) Ishizaki asymmetric slowdown discomfort: slowing down 5% costs more than speeding up 5%
  expect(C.bpmCost({ bpm: 120 }, { bpm: 114 })).toBeGreaterThan(C.bpmCost({ bpm: 120 }, { bpm: 126 }));

  // 4) Anti-deflation: speeding up BPM while dropping energy costs more than speeding up with rising energy
  const baseA = { bpm: 120, cam: k("8A"), energy: 0.70, danceability: 0.8, valence: 0.6, instrumentalness: 0.6, durationMs: 320000 };
  const fasterDrop = { bpm: 125, cam: k("8A"), energy: 0.45, danceability: 0.8, valence: 0.6, instrumentalness: 0.6, durationMs: 320000 };
  const fasterRise = { bpm: 125, cam: k("8A"), energy: 0.95, danceability: 0.8, valence: 0.6, instrumentalness: 0.6, durationMs: 320000 };
  expect(C.transitionCost(baseA, fasterDrop, -0.25)).toBeGreaterThan(C.transitionCost(baseA, fasterRise, 0.25));

  // 5) overlapAlpha differentiates rapid Slam 2b from long Blend 16b
  expect(C.overlapAlpha({ preset: "Slam", bars: 2 })).toBeLessThan(0.25);
  expect(C.overlapAlpha({ preset: "Blend", bars: 16 })).toBeGreaterThan(0.9);
});

test("v5 large-scale (>450 tracks) Open-Format BPM/groove partitioning + Portal Stitching + POPMUSIC", async () => {
  // 600 tracks interleaved across 3 tempo lanes (95 BPM, 124 BPM, 172 BPM), 98% vocal
  const tracks = [];
  const keys = ["8A", "9A", "10A", "11A", "8B", "9B", "10B", "11B"];
  for (let i = 0; i < 200; i++) {
    tracks.push({
      title: `Reggaeton ${i}`, artists: [`LatArtist ${i % 45}`], bpm: 92 + (i % 7),
      cam: C.parseCamelot(keys[i % keys.length]), energy: 0.55 + (i % 8) * 0.04,
      danceability: 0.82, acousticness: 0.14, valence: 0.72, speechiness: 0.14,
      instrumentalness: 0.0, loudness: -5.5, durationMs: 195000,
    });
    tracks.push({
      title: `HousePop ${i}`, artists: [`PopDJ ${i % 45}`], bpm: 122 + (i % 6),
      cam: C.parseCamelot(keys[(i + 2) % keys.length]), energy: 0.65 + (i % 8) * 0.04,
      danceability: 0.80, acousticness: 0.05, valence: 0.62, speechiness: 0.08,
      instrumentalness: 0.0, loudness: -5.0, durationMs: 190000,
    });
    tracks.push({
      title: `DnB ${i}`, artists: [`BassProd ${i % 45}`], bpm: 170 + (i % 6),
      cam: C.parseCamelot(keys[(i + 4) % keys.length]), energy: 0.72 + (i % 7) * 0.04,
      danceability: 0.62, acousticness: 0.02, valence: 0.45, speechiness: 0.07,
      instrumentalness: 0.05, loudness: -4.5, durationMs: 210000,
    });
  }

  const dna = C.analyzePlaylist(tracks);
  const raw = C.check(tracks, tracks.map((_, i) => i), { dna });
  const t0 = performance.now();
  const order = await C.order(tracks, { yieldEvery: 0, dna });
  const elapsed = performance.now() - t0;
  const res = C.check(tracks, order, { dna });

  expect(res.complete).toBe(true);
  expect(raw.badBpmJumps).toBeGreaterThan(500);
  expect(res.badBpmJumps).toBeLessThanOrEqual(10);
  expect(res.fluidityScore).toBeGreaterThanOrEqual(75);
  expect(res.fluidityScore).toBeGreaterThan(raw.fluidityScore + 35);
  expect(elapsed).toBeLessThan(6000);

  // Permutation-invariance: re-evaluating the already-mixed playlist as "Before" MUST match Preview "After" identically
  const reorderedTracks = order.map((i) => tracks[i]);
  const recheck = C.check(reorderedTracks, reorderedTracks.map((_, i) => i));
  expect(recheck.fluidityScore).toBe(res.fluidityScore);
});

test("groupByVibe separates multi-vibe playlists into cohesive chapters and cuepoint timing penalizes abrupt mismatches", async () => {
  const k = C.parseCamelot;
  // 1) Cuepoint timing: aligned 10s tail -> 10s intro beats double-short 1.5s -> 1.5s abrupt cut
  const smoothA = { bpm: 124, cam: k("8A"), durationMs: 200000, cueFadeOut: 190, cueFadeIn: 10 };
  const smoothB = { bpm: 124, cam: k("8A"), durationMs: 200000, cueFadeOut: 190, cueFadeIn: 10 };
  const abruptA = { bpm: 124, cam: k("8A"), durationMs: 200000, cueFadeOut: 198.5, cueFadeIn: 1.5 };
  const abruptB = { bpm: 124, cam: k("8A"), durationMs: 200000, cueFadeOut: 198.5, cueFadeIn: 1.5 };
  expect(C.phrasingCost(abruptA, abruptB)).toBeGreaterThan(C.phrasingCost(smoothA, smoothB) + 1.0);

  // 2) Same-BPM multi-vibe playlist (Techno + Indie/Rock + Acoustic at 124 BPM) separates into clean vibe chapters
  const tracks = [];
  for (let i = 0; i < 8; i++) {
    tracks.push({
      title: `Techno ${i}`, artists: [`TechDJ ${i}`], bpm: 126, cam: k("8A"),
      energy: 0.88, danceability: 0.68, acousticness: 0.01, instrumentalness: 0.82,
      speechiness: 0.04, valence: 0.18, loudness: -5.5, durationMs: 350000,
    });
    tracks.push({
      title: `Latin ${i}`, artists: [`LatAct ${i}`], bpm: 98, cam: k("8A"),
      energy: 0.78, danceability: 0.83, acousticness: 0.14, instrumentalness: 0.0,
      speechiness: 0.11, valence: 0.78, loudness: -5.5, durationMs: 195000,
    });
    tracks.push({
      title: `Chill ${i}`, artists: [`LoFi ${i}`], bpm: 80, cam: k("8A"),
      energy: 0.25, danceability: 0.48, acousticness: 0.72, instrumentalness: 0.82,
      speechiness: 0.04, valence: 0.24, loudness: -13, durationMs: 175000,
    });
  }
  const order = await C.order(tracks, { yieldEvery: 0, groupByVibe: true });
  let switches = 0;
  for (let i = 1; i < order.length; i++) {
    if (C.classifyTrackVibe(tracks[order[i - 1]]).top !== C.classifyTrackVibe(tracks[order[i]]).top) switches++;
  }
  // 3 distinct vibes -> ideal is 2 chapter boundaries (vs 23 switches in interleaved input!)
  expect(switches).toBeLessThanOrEqual(3);
});

test("parseCamelot handles Spotify v2 object payloads and check() is strictly invariant with duplicates/sparse/unmixable tracks", async () => {
  expect(C.parseCamelot({ value: "12A", color: "#ff0000" })).toEqual({ n: 12, l: "A" });
  expect(C.parseCamelot({ camelotKey: " 8b " })).toEqual({ n: 8, l: "B" });
  expect(C.parseCamelot({ value: "13A" })).toBeNull();
  expect(C.parseCamelot(null)).toBeNull();

  // Playlist with duplicate URIs, missing fields, and an unmixable track
  const tracks = Array.from({ length: 18 }, (_, i) => ({
    uri: `spotify:track:t${i % 14}`,
    uid: `uid_${i}`,
    title: `Song ${i % 14}`,
    artists: [`Art ${i % 6}`],
    bpm: i % 5 === 0 ? null : 95 + (i % 7) * 5,
    cam: i % 4 === 0 ? null : C.parseCamelot(`${(i % 12) + 1}${i % 2 ? "A" : "B"}`),
    energy: i % 5 === 0 ? null : 0.3 + (i % 7) * 0.1,
    danceability: 0.72,
    valence: 0.55,
    acousticness: 0.15,
    instrumentalness: 0.1,
    speechiness: i === 17 ? 0.85 : 0.08,
    mixable: i !== 17,
    durationMs: 195000,
    year: 2020 + (i % 5),
  }));
  const dna = C.analyzePlaylist(tracks);
  const order = await C.order(tracks, { yieldEvery: 0, dna, groupByVibe: true });
  const after = C.check(tracks, order, { dna });
  const reordered = order.map((idx, pos) => ({ ...tracks[idx], uid: `copy_${pos}` }));
  const beforeReopen = C.check(reordered, reordered.map((_, i) => i), { dna: C.analyzePlaylist(reordered) });
  expect(beforeReopen.fluidityScore).toBe(after.fluidityScore);
});

test("v5.1 regression: baseTitle separates sequel/remix variants, large groupByVibe preserves BPM corridors, and auto never regresses", async () => {
  // 1) baseTitle normalization catches sequel, version, remix, and feat. suffixes generically
  expect(C.baseTitle({ title: "Rover" })).toBe(C.baseTitle({ title: "Rover 2.0 (feat. 21 Savage)" }));
  expect(C.baseTitle({ title: "Midnight City" })).toBe(C.baseTitle({ title: "Midnight City - Slowed + Reverb" }));
  expect(C.baseTitle({ title: "Dreams" })).toBe(C.baseTitle({ title: "Dreams Pt. 2 (VIP Remix)" }));
  expect(C.baseTitle({ title: "Starboy" })).not.toBe(C.baseTitle({ title: "Starlight" }));

  // 2) Large-scale (>450) Open-Format playlist with groupByVibe: true keeps BPM corridors, separates twins, and never regresses on re-mix
  const k = C.parseCamelot;
  const keys = ["8A", "9A", "10A", "11A", "8B", "9B", "10B", "11B"];
  const tracks = [];
  for (let i = 0; i < 600; i++) {
    const bucket = i % 3;
    const bpm = bucket === 0 ? 92 + (i % 8) : bucket === 1 ? 122 + (i % 7) : 138 + (i % 6);
    const speech = bucket === 0 ? 0.30 : bucket === 1 ? 0.06 : 0.22;
    const val = bucket === 0 ? 0.40 : bucket === 1 ? 0.72 : 0.32;
    tracks.push({
      title: i === 10 ? "Rover" : i === 11 ? "Rover 2.0 (feat. Guest)" : `Track ${i}`,
      artists: i === 10 ? ["BlocBoy JB"] : i === 11 ? ["BlocBoy JB", "Guest"] : [`Artist ${i % 90}`],
      bpm: i === 10 || i === 11 ? 140 : bpm,
      cam: i === 10 || i === 11 ? k("7A") : k(keys[i % keys.length]),
      energy: 0.45 + (i % 10) * 0.05,
      danceability: 0.76,
      acousticness: bucket === 1 ? 0.04 : 0.14,
      instrumentalness: 0.02,
      speechiness: speech,
      valence: val,
      loudness: -5.5,
      durationMs: 195000,
    });
  }

  const dna = C.analyzePlaylist(tracks);
  const firstOrder = await C.order(tracks, { yieldEvery: 0, dna, groupByVibe: true, preset: "auto" });
  const firstReport = C.check(tracks, firstOrder, { dna });
  expect(firstReport.complete).toBe(true);
  expect(firstReport.badBpmJumps).toBeLessThanOrEqual(12);
  expect(firstReport.fluidityScore).toBeGreaterThanOrEqual(78);
  expect(firstReport.artistPingPongs).toBeLessThanOrEqual(5);

  // Rover and Rover 2.0 must not be adjacent
  const posA = firstOrder.indexOf(10);
  const posB = firstOrder.indexOf(11);
  expect(Math.abs(posA - posB)).toBeGreaterThan(1);

  // Re-mixing an already-mixed playlist in Automatic mode must NEVER regress fluidityScore
  const alreadyMixed = firstOrder.map((i) => tracks[i]);
  const dna2 = C.analyzePlaylist(alreadyMixed);
  const before2 = C.check(alreadyMixed, alreadyMixed.map((_, i) => i), { dna: dna2 });
  const secondOrder = await C.order(alreadyMixed, { yieldEvery: 0, dna: dna2, groupByVibe: true, preset: "auto" });
  const after2 = C.check(alreadyMixed, secondOrder, { dna: dna2 });
  expect(after2.fluidityScore).toBeGreaterThanOrEqual(before2.fluidityScore);
});

test("exact metrical matches in either direction beat approximate double-time", () => {
  for (const bpm of [70,87,94,100]) {
    for (const [a,b] of [[bpm,bpm*2],[bpm*2,bpm]]) {
      const exact = C.bpmCost({bpm:a},{bpm:b});
      expect(exact).toBeLessThan(.3);
      expect(exact).toBeLessThan(C.bpmCost({bpm:a},{bpm:b*1.03}));
    }
  }
});

test("transition advice fits both cue windows in bars and flags uncertain handoffs", () => {
  const a = {title:"A (Extended Mix)", durationMs:300000, bpm:120, timeSignature:4,
    danceability:.92,energy:.75,instrumentalness:.95,cam:C.parseCamelot("8A")};
  const advise = (left,right) => C.suggestSpotifyTransition({...a,...left},{...a,...right});
  expect(advise({cueFadeOut:288},{cueFadeIn:12})).toMatchObject({bars:4,manual:true});
  expect(advise({cueFadeOut:284},{cueFadeIn:32}).bars).toBe(8);
  expect(advise({}, {cueFadeIn:3})).toMatchObject({bars:0,beatmatch:false,manual:true});
  expect(advise({timeSignature:3},{timeSignature:3,cueFadeIn:12}).bars).toBe(8);
  expect(advise({}, {bpm:60})).toMatchObject({manual:true,beatmatch:false});
  expect(advise({}, {mixable:false})).toMatchObject({bars:0,beatmatch:false});
  for (const cam of [null,C.parseCamelot("3A")]) {
    expect(advise({}, {cam})).toMatchObject({manual:true,bars:2});
  }
});

test("manual cuts do not erase measured vocal risk from the estimate", () => {
  const track = {bpm:120,timeSignature:4,cam:C.parseCamelot("8A"),durationMs:300000,
    energy:.75,danceability:.92,vocalActivity:1};
  expect(C.suggestSpotifyTransition(track,track).manual).toBe(true);
  for(const n of [2,8]) {
    const list = Array.from({length:10},(_,i)=>({...track,title:String(i),cueFadeIn:n,cueFadeOut:300-n}));
    const order = list.map((_,i)=>i);
    const report = C.check(list,order);
    expect(report.coverage).toMatchObject({pairs:9,measuredPairs:9,cuePairs:9});
    expect(report.vocalClashes).toBe(9);
    expect(report.fluidityScore).toBeLessThan(100);
    expect(C.analyzeTransitions(list,order).every(c=>c.manual)).toBe(true);
  }
});
