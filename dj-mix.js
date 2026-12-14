// DJ Mix v1.2.0 for Spicetify — https://github.com/smixs/dj-mix
// Orders a playlist like a DJ set: Camelot key, energy arc, smooth tempo & vibe. MIT License.
// DJ Mix core: fluid, multi-genre DJ sequencing engine with no Spotify dependency.
// Models tempo/meter, rhythmic/groove family, boundary runway (Outro -> Intro),
// vocal-clash & wall-of-sound density mud avoidance, directional Camelot harmony,
// and adaptive energy arcs. Runs inside Spicetify and under Bun/Node for tests.
const DJMixCore = (() => {
  const num = (x) => typeof x === "number" && Number.isFinite(x);
  const clip = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const ramp = (x, lo, hi) => clip((x - lo) / (hi - lo), 0, 1);
  const sigmoid = (z) => 1 / (1 + Math.exp(-z));

  // --- 1. Camelot Wheel & Directional Harmonic Mixing ---

  // Spotify key = 0..11 (C..B), mode = 1 major / 0 minor. Camelot: C major = 8B, +1 per fifth.
  function camelot(key, mode) {
    if (!Number.isInteger(key) || key < 0 || key > 11 || (mode !== 0 && mode !== 1)) return null;
    const root = mode === 1 ? key : (key + 3) % 12;
    return { n: (((7 * root) % 12) + 7) % 12 + 1, l: mode === 1 ? "B" : "A" };
  }

  const parseCamelot = (s) => {
    const raw = typeof s === "string"
      ? s
      : (s && typeof s === "object" ? (s.value ?? s.camelotKey ?? s.key ?? "") : "");
    const m = /^(\d{1,2})([AB])$/.exec(String(raw).trim().toUpperCase());
    return m && +m[1] >= 1 && +m[1] <= 12 ? { n: +m[1], l: m[2] } : null;
  };

  const camStr = (c) => (c ? `${c.n}${c.l}` : "?");

  // Directional, context-aware Camelot transition cost.
  // Satisfies triangle inequality for nulls (2 * 1.15 >= 2.20) to prevent null-key wormholes.
  // Core 4 Camelot moves (same, relative A<->B, +/-1 same letter, +2 lift) stay low;
  // dissonant off-wheel clashes carry a strong 2.2 penalty so harmony is never drowned out by vibe.
  function keyCost(a, b, ctx) {
    if (!a && !b) return 1.6;
    if (!a || !b) return 1.15;

    const dn = (b.n - a.n + 12) % 12;
    const sameLetter = a.l === b.l;
    const eDelta = num(ctx?.energyDelta) ? ctx.energyDelta : 0;

    let base;
    if (dn === 0 && sameLetter) {
      base = 0.0; // exact match
    } else if (dn === 0 && !sameLetter) {
      base = 0.1; // relative major/minor (8A <-> 8B)
    } else if (dn === 1 && sameLetter) {
      base = eDelta > 0.03 ? 0.07 : eDelta < -0.03 ? 0.14 : 0.1; // +1 lifts tension
    } else if (dn === 11 && sameLetter) {
      base = eDelta < -0.03 ? 0.07 : eDelta > 0.03 ? 0.14 : 0.1; // -1 relaxes
    } else if ((a.l === "A" && b.l === "B" && dn === 1) || (a.l === "B" && b.l === "A" && dn === 11)) {
      base = 0.28; // smooth asymmetric diagonal (8A -> 9B, 8B -> 7A)
    } else if (dn === 2 && sameLetter) {
      base = eDelta >= 0 ? 0.35 : 0.75; // +2 whole-tone energy boost
    } else if ((a.l === "A" && b.l === "B" && dn === 3) || (a.l === "B" && b.l === "A" && dn === 9)) {
      base = 0.46; // parallel major/minor (same root note, e.g. 8A -> 11B)
    } else if ((dn === 1 || dn === 11) && !sameLetter) {
      base = 0.65; // secondary diagonal
    } else if (dn === 10 && sameLetter) {
      base = 0.70; // -2 energy drop
    } else if (dn === 7 && sameLetter) {
      base = eDelta > 0.05 ? 0.56 : 1.25; // +7 / -5 semitone "Jaws" boost (only on deliberate lift)
    } else {
      base = 2.2; // dissonant harmonic clash
    }

    if (!ctx) return base;

    let scale = 1.0;
    const spA = num(ctx.a?.speechiness) ? clip(ctx.a.speechiness, 0, 1) : 0;
    const spB = num(ctx.b?.speechiness) ? clip(ctx.b.speechiness, 0, 1) : 0;
    const sp = Math.max(spA, spB);
    if (sp > 0.25) {
      // Rap/percussive tracks tolerate harmonic shifts slightly better, but never ignore dissonant keys
      scale *= 0.72 + 0.28 * (1 - sp);
    }

    // When both tracks are melodic/vocal (low instrumentalness), harmonic clashes are extra exposed
    const instA = num(ctx.a?.instrumentalness) ? clip(ctx.a.instrumentalness, 0, 1) : null;
    const instB = num(ctx.b?.instrumentalness) ? clip(ctx.b.instrumentalness, 0, 1) : null;
    if (base >= 0.45 && instA != null && instB != null && instA < 0.25 && instB < 0.25) {
      scale *= 1.18;
    }

    // Cross-engine damping: Spotify AUDIO_ATTRIBUTES_V2 and legacy v1 audio-features can disagree.
    if (ctx.a?.keySource && ctx.b?.keySource && ctx.a.keySource !== ctx.b.keySource) {
      scale *= 0.75;
    }

    return base * scale;
  }

  const offWheel = (a, b) => !!a && !!b && keyCost(a, b) >= 2.0;

  // --- 2. Structural Runway (Asymmetric Outro -> Intro), Quantization & Groove Family ---

  // Classifies DJ-friendly Extended/Club mixes vs cold-open Radio Edits and pre-mixed compilation cuts.
  function classifyStructure(t) {
    const title = (t.title || "").toLowerCase();
    if (/\((?:mixed|continuous\s+mix)\)|\bmixed\b\s*$/.test(title)) {
      return "mixed_comp";
    }
    if (/\b(?:extended|club\s*mix|dub\s*mix|original\s*mix|vip\s*mix|instrumental)\b|\b12["”'](?=\s|$|\))/.test(title)) {
      return "extended";
    }
    if (/\b(radio\s*edit|single\s*version|short\s*edit|sped\s*up|tiktok)\b/.test(title)) {
      return "radio";
    }
    const mins = num(t.durationMs) && t.durationMs > 0 ? t.durationMs / 60000 : null;
    if (mins != null) {
      if (mins >= 4.75 && validBpm(t.bpm) && t.bpm >= 112 && t.bpm <= 150) return "likely_extended";
      if (mins <= 3.15) return "likely_radio";
    }
    return "standard";
  }

  function heuristicRunway(t) {
    const kind = classifyStructure(t);
    const durS = num(t.durationMs) && t.durationMs > 0 ? t.durationMs / 1000 : 225;
    const durScore = sigmoid((durS - 190) / 40);
    const inst = num(t.instrumentalness) ? clip(t.instrumentalness, 0, 1) : 0.15;
    const sp = num(t.speechiness) ? clip(t.speechiness, 0, 1) : 0.06;
    let base = 0.66 * durScore + 0.24 * inst + 0.10 * (1 - sp);
    if (kind === "extended") base = Math.max(base, 0.85);
    else if (kind === "likely_extended") base = Math.max(base, 0.72);
    else if (kind === "mixed_comp") base = Math.min(base, 0.20);
    else if (kind === "radio") base = Math.min(base, 0.22);
    else if (kind === "likely_radio") base = Math.min(base, 0.42);
    return clip(base, 0.05, 1.0);
  }

  // Asymmetric runway: outroRunway(a) governs Track A exiting; introRunway(b) governs Track B entering.
  function introRunway(t) {
    if (num(t.cueFadeIn) && t.cueFadeIn >= 0) return clip(t.cueFadeIn / 16, 0.05, 1.0);
    return heuristicRunway(t);
  }

  function outroRunway(t) {
    if (num(t.cueFadeOut) && t.cueFadeOut >= 0 && num(t.durationMs) && t.durationMs > 0) {
      const tail = Math.max(0, t.durationMs / 1000 - t.cueFadeOut);
      return clip(tail / 16, 0.05, 1.0);
    }
    return heuristicRunway(t);
  }

  // Structural runway prior in [0, 1]: overall probability of clean intro/outro breathing room.
  function runwayPrior(t) {
    const hasIn = num(t.cueFadeIn) && t.cueFadeIn >= 0;
    const hasOut = num(t.cueFadeOut) && t.cueFadeOut >= 0 && num(t.durationMs) && t.durationMs > 0;
    if (hasIn || hasOut) {
      const iR = introRunway(t), oR = outroRunway(t);
      return clip(0.65 * Math.min(iR, oR) + 0.35 * Math.max(iR, oR), 0.05, 1.0);
    }
    return heuristicRunway(t);
  }

  // Quantization / beatgrid stability Q in [0, 1].
  // High (~0.85+) for quantized club/electronic; low (<0.45) for live-drummer rock/funk/classic disco.
  function gridStability(t) {
    if (!num(t.danceability) && !num(t.acousticness) && !num(t.liveness)) return 0.7;
    const dance = num(t.danceability) ? clip(t.danceability, 0, 1) : 0.6;
    const ac = num(t.acousticness) ? clip(t.acousticness, 0, 1) : 0.15;
    const live = num(t.liveness) ? clip(t.liveness, 0, 1) : 0.12;
    const modern = num(t.year) && t.year > 1900 ? (t.year >= 1992 ? 1.0 : t.year >= 1982 ? 0.65 : 0.25) : 0.8;
    return clip(0.48 * dance + 0.27 * (1 - ac) + 0.15 * (1 - live) + 0.10 * modern, 0.05, 1.0);
  }

  // Reggaeton / Latin double-BPM clamp: detects 176-204 BPM tracks with dembow/latin groove signature
  // and maps them to their felt 88-102 BPM pulse without halving 144-175 BPM trap/pop.
  function effectiveBpm(t) {
    if (!validBpm(t.bpm)) return null;
    if (t.bpm >= 176 && t.bpm <= 204) {
      const dance = num(t.danceability) ? clip(t.danceability, 0, 1) : 0;
      const val = num(t.valence) ? clip(t.valence, 0, 1) : 0;
      const ac = num(t.acousticness) ? clip(t.acousticness, 0, 1) : 0.2;
      const inst = num(t.instrumentalness) ? clip(t.instrumentalness, 0, 1) : 0.2;
      const sp = num(t.speechiness) ? clip(t.speechiness, 0, 1) : 0.1;
      if (dance >= 0.70 && val >= 0.50 && ac < 0.35 && inst < 0.12 && sp < 0.26) {
        return t.bpm * 0.5;
      }
    }
    return t.bpm;
  }

  // Open-format macro tempo lane: 0 = Slow (<112), 1 = House/Mid (112-136), 2 = Heavy/Fast (>136).
  function tempoLane(t) {
    const bpm = effectiveBpm(t);
    if (bpm == null) return -1;
    if (bpm < 112) return 0;
    if (bpm <= 136) return 1;
    return 2;
  }

  // Coarse rhythmic/groove family to stop dembow vs 4-on-the-floor vs live-rock flamming.
  function grooveFamily(t) {
    const bpm = effectiveBpm(t);
    const ac = num(t.acousticness) ? clip(t.acousticness, 0, 1) : 0.15;
    const dance = num(t.danceability) ? clip(t.danceability, 0, 1) : 0.6;
    const sp = num(t.speechiness) ? clip(t.speechiness, 0, 1) : 0.06;
    const inst = num(t.instrumentalness) ? clip(t.instrumentalness, 0, 1) : 0.1;
    const energy = num(t.energy) ? clip(t.energy, 0, 1) : 0.6;
    const q = gridStability(t);

    if ((energy < 0.30 && dance < 0.42) || (inst > 0.65 && dance < 0.35)) return "beatless";
    if (ac > 0.55 || q < 0.46) return "live_organic";
    if (bpm && bpm >= 152 && (inst >= 0.15 || energy >= 0.80)) return "bass_fast";
    if (bpm && bpm < 114 && (sp >= 0.12 || dance >= 0.66)) return "urban_rhythmic";
    if (bpm && bpm >= 114 && bpm <= 152 && ac < 0.25 && dance >= 0.55) {
      if (sp >= 0.18 && inst < 0.1) return "urban_rhythmic";
      return inst >= 0.25 || classifyStructure(t) === "extended" ? "club_quantized" : "pop_club";
    }
    return "pop_club";
  }

  // Pairwise rhythmic family & live-drummer drift compatibility cost (0 = locked groove, high = flamming).
  // Smooths boundary transitions between adjacent-BPM urban/pop tracks and live-drummer drift ramps.
  function rhythmCost(a, b) {
    const fa = grooveFamily(a), fb = grooveFamily(b);
    const qa = gridStability(a), qb = gridStability(b);

    let familyPenalty = 0;
    if (fa !== fb) {
      if (fa === "beatless" || fb === "beatless") {
        familyPenalty = 0.15;
      } else if ((fa === "club_quantized" && fb === "pop_club") || (fa === "pop_club" && fb === "club_quantized")) {
        familyPenalty = 0.18;
      } else if ((fa === "urban_rhythmic" && fb === "bass_fast") || (fa === "bass_fast" && fb === "urban_rhythmic")) {
        familyPenalty = 0.45;
      } else if ((fa === "urban_rhythmic" && fb === "pop_club") || (fa === "pop_club" && fb === "urban_rhythmic")) {
        const spA = num(a.speechiness) ? clip(a.speechiness, 0, 1) : 0.08;
        const spB = num(b.speechiness) ? clip(b.speechiness, 0, 1) : 0.08;
        const spDiff = Math.abs(spA - spB);
        const eA = effectiveBpm(a), eB = effectiveBpm(b);
        const bpmGap = (eA != null && eB != null) ? Math.abs(eA - eB) : 0;
        familyPenalty = 0.12 + 0.43 * Math.max(ramp(spDiff, 0.08, 0.16), ramp(bpmGap, 6, 14));
      } else if (fa === "live_organic" || fb === "live_organic") {
        familyPenalty = 1.45;
      } else {
        familyPenalty = 0.85;
      }
    }

    let driftPenalty = 0;
    if (fa !== "beatless" && fb !== "beatless") {
      const minQ = Math.min(qa, qb);
      const maxQ = Math.max(qa, qb);
      const gap = maxQ - minQ;
      // Penalize mixing a quantized grid into a live-drummer track, not two acoustic/live tracks together
      const mismatch = ramp(maxQ, 0.66, 0.78) * ramp(0.58 - minQ, 0, 0.12) * ramp(gap, 0.18, 0.28);
      driftPenalty = 1.15 * gap * mismatch;
    }

    return familyPenalty + driftPenalty;
  }

  // --- 3. Octave-Folded Relative Tempo & Meter ---

  const validBpm = (x) => num(x) && x > 0;

  // Symmetric octave-folded tempo difference using geometric mean so +X% and -X% are balanced.
  function bpmDiffPct(a, b) {
    if (!validBpm(a) || !validBpm(b)) return { pct: null, mult: 1 };
    let bestPct = Infinity;
    let bestMult = 1;
    for (const mult of [1, 2, 0.5]) {
      const bm = b * mult;
      const pct = Math.abs(bm - a) / Math.sqrt(a * bm);
      if (pct < bestPct) {
        bestPct = pct;
        bestMult = mult;
      }
    }
    return { pct: bestPct, mult: bestMult };
  }

  function foldBpm(bpm) {
    if (!validBpm(bpm)) return null;
    let x = bpm;
    while (x < 70) x *= 2;
    while (x >= 140) x /= 2;
    return x;
  }

  function bpmCost(a, b) {
    let meter = 0;
    if (num(a.timeSignature) && a.timeSignature > 0 && num(b.timeSignature) && b.timeSignature > 0 && a.timeSignature !== b.timeSignature) {
      meter = 2.5;
    }
    // Triangle inequality: max known cost is <= 6.0 + 3.60 + 0.45 + 2.5 = 12.55 <= 2 * 6.3.
    if (!validBpm(a.bpm) || !validBpm(b.bpm)) return 6.3 + meter;

    const { pct, mult } = bpmDiffPct(a.bpm, b.bpm);
    const fa = grooveFamily(a), fb = grooveFamily(b);
    const minQ = Math.min(gridStability(a), gridStability(b));

    let halfPenalty = 0;
    if (mult !== 1) {
      const compatHalf = (fa === fb) ||
        (fa === "urban_rhythmic" && fb === "bass_fast") || (fa === "bass_fast" && fb === "urban_rhythmic") ||
        (fa === "club_quantized" && fb === "bass_fast") || (fa === "bass_fast" && fb === "club_quantized") ||
        (((fa === "pop_club" && fb === "bass_fast") || (fa === "bass_fast" && fb === "pop_club")) && minQ >= 0.60) ||
        (((fa === "urban_rhythmic" && fb === "pop_club") || (fa === "pop_club" && fb === "urban_rhythmic")) && minQ >= 0.55);
      // A precise 2:1 match needs little pitch adjustment. Retain the
      // separate preference for nearby raw tempos in densely populated sets.
      halfPenalty = compatHalf ? 0.25 + 2.15 * ramp(pct, 0.003, 0.025) : 3.60;
    }

    const signed = mult === 1 ? Math.log(b.bpm / a.bpm) : 0;
    const deadband = minQ < 0.48 ? 0.007 : 0.015;

    // Heuristic pitch adjustment bands, not published Spotify thresholds.
    let curve;
    if (pct <= deadband) {
      curve = 0.05 * (pct / deadband);
    } else if (pct <= 0.04) {
      const u = (pct - deadband) / (0.04 - deadband);
      curve = 0.05 + 0.16 * u + 0.35 * u * u;
    } else if (pct <= 0.06) {
      const u = (pct - 0.04) / 0.02;
      curve = 0.56 + 0.72 * (0.4 * u + 0.6 * u * u);
    } else if (pct <= 0.10) {
      const u = (pct - 0.06) / 0.04;
      curve = 1.28 + 2.57 * (0.35 * u + 0.65 * u * u);
    } else {
      curve = Math.min(6.0, 3.85 + 16.0 * (pct - 0.10));
    }

    // Ishizaki et al. (ISMIR 2009) asymmetric tempo discomfort: slowing down hurts ~30% more than speeding up.
    const dragPenalty = signed < -0.006 ? Math.min(0.45, (0.08 + curve * 0.28) * ramp(-signed, 0.006, 0.05)) : 0;

    // Beatless/ambient tracks do not rely on a strict beatgrid
    if (fa === "beatless" || fb === "beatless") {
      return 0.25 * curve + meter;
    }

    return curve + halfPenalty + dragPenalty + meter;
  }

  // --- 4. Asymmetric Vocal Clash, Phrasing Runway & Wall-of-Sound Density Mud ---

  function boundaryVocal(t, side) {
    let raw;
    if (num(t.vocalActivity)) {
      raw = clip(t.vocalActivity, 0, 1);
    } else if (!num(t.instrumentalness) && !(num(t.speechiness) && t.speechiness >= 0.15)) {
      return null;
    } else {
      const sp = num(t.speechiness) ? clip(t.speechiness, 0, 1) : 0.05;
      const inst = num(t.instrumentalness) ? clip(t.instrumentalness, 0, 1) : 0.1;
      raw = clip(Math.pow(1 - inst, 0.7) * (0.78 + 0.22 * Math.min(1, 2.5 * sp)), 0, 1);
    }
    const rw = side === "outro" ? outroRunway(t) : side === "intro" ? introRunway(t) : runwayPrior(t);
    const boundaryScale = 1.0 - 0.85 * ramp(rw, 0.26, 0.92);
    return clip(raw * boundaryScale, 0, 1);
  }

  // Asymmetric, key-aware vocal clash penalty: checks Track A's OUTRO against Track B's INTRO.
  // Two overlapping singers clash even in the same key, and sound far worse in dissonant keys.
  function vocalClashCost(a, b, kCost = 0) {
    const va = boundaryVocal(a, "outro"), vb = boundaryVocal(b, "intro");
    if (va == null || vb == null) return 0;
    const pA = ramp(va, 0.28, 0.76);
    const pB = ramp(vb, 0.28, 0.76);
    if (pA <= 0 || pB <= 0) return 0;
    const safeK = num(kCost) && kCost > 0 ? kCost : 0;
    const keyMult = 1.0 + 0.8 * Math.min(1, safeK / 2.2);
    return 3.0 * (pA * pB) * keyMult;
  }

  // Short tails and intros may leave little room before the next vocal.
  function phrasingCost(a, b) {
    const hasDurA = num(a.durationMs) && a.durationMs > 0;
    const hasDurB = num(b.durationMs) && b.durationMs > 0;
    const hasStructA = hasDurA || classifyStructure(a) !== "standard";
    const hasStructB = (num(b.cueFadeIn) && b.cueFadeIn >= 0) || hasDurB || classifyStructure(b) !== "standard";
    if (!hasStructA || !hasStructB) return 0;
    const oA = outroRunway(a), iB = introRunway(b);
    const deficitA = ramp(0.48 - oA, 0, 0.43);
    const deficitB = ramp(0.48 - iB, 0, 0.43);
    let cost = 1.35 * deficitA * deficitB;
    // Cue markers are approximate. Give a small preference to room for
    // four whole bars on each side, with no assumptions about downbeats.
    if (hasDurA && num(a.cueFadeOut) && a.cueFadeOut >= 0 && num(b.cueFadeIn) && b.cueFadeIn >= 0) {
      const tailA = Math.max(0, a.durationMs / 1000 - a.cueFadeOut);
      const inB = b.cueFadeIn;
      const minRun = Math.min(tailA, inB);
      if (validBpm(a.bpm) && validBpm(b.bpm)) {
        const room = Math.min(estimatedBars(a, tailA), estimatedBars(b, inB));
        cost += 0.35 * ramp(4 - room, 0, 4);
      }
      if (tailA < 5 && inB < 5) {
        cost += 0.45 * ramp(5 - tailA, 0, 4) * ramp(5 - inB, 0, 4);
      } else if (minRun < 3.5 && Math.abs(tailA - inB) > 10) {
        cost += 0.28 * ramp(Math.abs(tailA - inB), 10, 20);
      }
    }
    return cost;
  }

  function boundaryDensity(t, side) {
    let sum = 0, w = 0;
    if (num(t.loudness)) { sum += 0.42 * clip((t.loudness + 14) / 10, 0, 1); w += 0.42; }
    if (num(t.energy)) { sum += 0.33 * clip(t.energy, 0, 1); w += 0.33; }
    if (num(t.instrumentalness)) { sum += 0.25 * (1 - clip(t.instrumentalness, 0, 1)); w += 0.25; }
    if (w === 0) return null;
    const raw = sum / w;
    const rw = side === "outro" ? outroRunway(t) : side === "intro" ? introRunway(t) : runwayPrior(t);
    const boundaryScale = 1.0 - 0.45 * Math.max(0, rw - 0.4) / 0.6;
    return clip(raw * boundaryScale, 0, 1);
  }

  function densityMudCost(a, b) {
    const da = boundaryDensity(a, "outro"), db = boundaryDensity(b, "intro");
    if (da == null || db == null) return 0;
    const joint = da + db;
    const excess = Math.max(0, joint - 1.28);
    const contrastRelief = 0.18 * Math.abs(da - db);
    return Math.max(0, 4.0 * excess * excess - contrastRelief);
  }

  // --- 5. Vibe, Timbre, Loudness & Era Continuity ---

  function vibeCost(a, b) {
    let cost = 0;
    if (num(a.acousticness) && num(b.acousticness)) {
      cost += 1.2 * Math.abs(a.acousticness - b.acousticness);
    } else if (num(a.acousticness) !== num(b.acousticness)) {
      cost += 0.12;
    }
    if (num(a.danceability) && num(b.danceability)) {
      cost += 1.0 * Math.abs(a.danceability - b.danceability);
    } else if (num(a.danceability) !== num(b.danceability)) {
      cost += 0.12;
    }
    if (num(a.valence) && num(b.valence)) {
      cost += 0.85 * Math.abs(a.valence - b.valence);
    } else if (num(a.valence) !== num(b.valence)) {
      cost += 0.10;
    }
    if (num(a.instrumentalness) && num(b.instrumentalness)) {
      cost += 0.25 * Math.abs(a.instrumentalness - b.instrumentalness);
    }
    if (num(a.liveness) && num(b.liveness)) {
      cost += 0.5 * Math.abs(a.liveness - b.liveness);
    }
    if (num(a.loudness) && num(b.loudness)) {
      const dl = Math.abs(a.loudness - b.loudness);
      if (dl > 2.8) cost += 0.2 * (dl - 2.8);
    }
    if (num(a.year) && a.year > 1900 && num(b.year) && b.year > 1900) {
      cost += 0.25 * Math.min(1, Math.abs(a.year - b.year) / 25);
    }
    return cost;
  }

  // Profile-specific preferences. Tempo and harmony get the largest weights.
  const PROFILE_WEIGHTS = {
    club_blend:     { bpm: 2.35, key: 2.05, vocal: 0.40, phrase: 0.30, mud: 0.35, rhythm: 0.60, vibe: 0.32 },
    groove_cut:     { bpm: 2.40, key: 1.75, vocal: 0.48, phrase: 0.35, mud: 0.38, rhythm: 0.55, vibe: 0.35 },
    chill_acoustic: { bpm: 1.75, key: 1.80, vocal: 0.35, phrase: 0.25, mud: 0.30, rhythm: 0.55, vibe: 0.60 },
    open_format:    { bpm: 2.45, key: 1.85, vocal: 0.42, phrase: 0.30, mud: 0.32, rhythm: 0.55, vibe: 0.38 },
    pop_vocal:      { bpm: 2.30, key: 1.95, vocal: 0.48, phrase: 0.35, mud: 0.35, rhythm: 0.55, vibe: 0.35 },
    balanced:       { bpm: 2.35, key: 1.90, vocal: 0.42, phrase: 0.30, mud: 0.35, rhythm: 0.55, vibe: 0.38 },
  };

  // Total-Variation distance between probabilistic vibe distributions (0 = identical vibe, ~1.25 = hard chapter switch)
  function vibeClusterCost(va, vb) {
    if (!va?.probs || !vb?.probs) return 0;
    let l1 = 0;
    let maxA = 0, maxB = 0;
    for (let c = 0; c < va.probs.length; c++) {
      const pa = va.probs[c], pb = vb.probs[c];
      l1 += Math.abs(pa - pb);
      if (pa > maxA) maxA = pa;
      if (pb > maxB) maxB = pb;
    }
    const tv = 0.5 * l1;
    const switchStep = (va.top !== vb.top && maxA >= 0.42 && maxB >= 0.42) ? 0.25 : 0;
    return tv + switchStep;
  }

  // Directed transition scorer for playlist order, independent of playback.
  // Includes anti-deflation (speeding up while energy drops) and open-format mini-set lane cohesion.
  function transitionCost(a, b, eDelta = 0, w = PROFILE_WEIGHTS.balanced) {
    const safeDelta = num(eDelta) ? eDelta : 0;
    const cBpm = bpmCost(a, b);
    const cKey = keyCost(a.cam, b.cam, { a, b, energyDelta: safeDelta });
    const cVibe = vibeCost(a, b);
    const cRhythm = rhythmCost(a, b);
    const knownKeyCost = a.cam && b.cam ? cKey : 0;
    const cVocal = vocalClashCost(a, b, knownKeyCost);
    const cPhrase = phrasingCost(a, b);
    const cMud = densityMudCost(a, b);
    const cStep = Math.abs(safeDelta) > 0.14 ? 1.8 * (Math.abs(safeDelta) - 0.14) : 0;
    const wPhrase = w.phrase ?? 1.0;

    // Anti-deflation & mini-set tempo-lane cohesion (independent of key so null-key invariant holds).
    let cFlow = 0;
    if (validBpm(a.bpm) && validBpm(b.bpm)) {
      const { pct, mult } = bpmDiffPct(a.bpm, b.bpm);
      if (mult === 1) {
        const signed = Math.log(b.bpm / a.bpm);
        if (signed > 0.035 && safeDelta < -0.12) {
          cFlow += 1.1 * ramp(signed, 0.035, 0.09) * ramp(-safeDelta, 0.12, 0.30);
        }
        if (w === PROFILE_WEIGHTS.open_format && pct > 0.06) {
          const la = tempoLane(a), lb = tempoLane(b);
          if (la >= 0 && lb >= 0 && la !== lb) cFlow += 0.22;
        }
      }
    }

    return w.bpm * cBpm + w.key * cKey + w.vocal * cVocal + wPhrase * cPhrase + w.mud * cMud + w.rhythm * cRhythm + w.vibe * cVibe + cStep + cFlow;
  }

  // --- 6. Composite Dancefloor Energy & Adaptive Set Arcs ---

  function dancefloorEnergy(t) {
    let sum = 0, w = 0;
    if (num(t.energy)) { sum += 0.45 * clip(t.energy, 0, 1); w += 0.45; }
    if (num(t.danceability)) { sum += 0.25 * clip(t.danceability, 0, 1); w += 0.25; }
    if (num(t.loudness)) { sum += 0.15 * clip((t.loudness + 16) / 14, 0, 1); w += 0.15; }
    if (validBpm(t.bpm) && w > 0) {
      const fb = foldBpm(t.bpm);
      sum += 0.15 * clip((fb - 70) / 70, 0, 1);
      w += 0.15;
    }
    return w > 0 ? sum / w : null;
  }

  function energyRank(tracks) {
    const scored = tracks.map((t, i) => [dancefloorEnergy(t), i]);
    const valid = scored.filter(([v]) => v != null).sort((p, q) => p[0] - q[0]);
    const r = new Array(tracks.length).fill(null);
    for (let lo = 0; lo < valid.length;) {
      let hi = lo + 1;
      while (hi < valid.length && valid[hi][0] === valid[lo][0]) hi++;
      const rank = valid.length > 1 ? (lo + hi - 1) / (2 * (valid.length - 1)) : 0.5;
      for (let k = lo; k < hi; k++) r[valid[k][1]] = rank;
      lo = hi;
    }
    return r;
  }

  const ARC_PRESETS = ["auto", "journey", "warmup", "peak", "cooldown", "chill"];

  function target(x, n = 40, preset = "auto") {
    const u = clip(x, 0, 1);
    const mode = preset === "auto"
      ? (n <= 12 ? "short" : n > 60 ? "periodic" : "journey")
      : preset;

    if (mode === "chill") return 0.5 + 0.05 * Math.sin(u * 2 * Math.PI);
    if (mode === "warmup") return clip(0.15 + 0.72 * u + 0.06 * Math.sin(u * 4 * Math.PI), 0.05, 0.95);
    if (mode === "cooldown") return clip(0.85 - 0.65 * u + 0.05 * Math.sin(u * 3 * Math.PI), 0.1, 0.95);
    if (mode === "peak") return clip(0.65 + 0.25 * Math.sin(u * Math.PI) + 0.06 * Math.sin(u * 4 * Math.PI), 0.4, 0.98);
    if (mode === "short") {
      const peak = Math.exp(-Math.pow((u - 0.72) / 0.34, 2));
      return clip(0.2 + 0.72 * peak, 0.15, 0.95);
    }
    if (mode === "periodic") {
      const cycles = Math.max(2, Math.round(n / 32));
      const phase = (u * cycles) % 1;
      const wave = 0.5 - 0.5 * Math.cos(phase * 2 * Math.PI);
      const envelope = 0.85 + 0.15 * Math.sin(u * Math.PI);
      return clip(0.22 + 0.68 * wave * envelope, 0.15, 0.95);
    }
    const w1 = 0.42 * Math.exp(-Math.pow((u - 0.26) / 0.16, 2));
    const w2 = 0.76 * Math.exp(-Math.pow((u - 0.76) / 0.18, 2));
    return clip(0.18 + w1 + w2, 0.15, 0.96);
  }

  // --- 7. Metadata Normalization & Windowed Variety ---

  function baseTitle(t) {
    let s = (t.title || "").toLowerCase();
    s = s.replace(/\s*[(\[].*$/, "").replace(/\s+[-–—]\s+.*$/, "");
    s = s.replace(/\s+(?:feat\.?|ft\.?|featuring|with)\s+.*$/, "");
    s = s.replace(/\s+(?:v?\d+\.\d+|(?:pt\.?|part)\s*(?:\d+|[ivx]+)|remix|vip|edit|rework|bootleg|dub|mix|version|nightcore|slowed|sped\s*up|acoustic|live|instrumental|unplugged|remaster(?:ed)?)\b.*$/, "");
    return s.replace(/[^\p{L}\p{N}\s]/gu, "").replace(/\s+/g, " ").trim();
  }

  function trackArtistKeys(t) {
    if (Array.isArray(t.artistIds) && t.artistIds.length) {
      return t.artistIds.map((x) => String(x).toLowerCase());
    }
    return (t.artists || []).filter(Boolean).map((x) => String(x).toLowerCase());
  }

  function hasArtistOverlap(aKeys, bKeys) {
    if (!aKeys.length || !bKeys.length) return false;
    for (let i = 0; i < aKeys.length; i++) {
      for (let j = 0; j < bKeys.length; j++) {
        if (aKeys[i] === bKeys[j]) return true;
      }
    }
    return false;
  }

  // --- 8. Deterministic PRNG, Mixable Pocket Clustering & HAM-2 Warm Start ---

  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function percentile(arr, p) {
    if (!arr.length) return 0;
    const s = arr.slice().sort((a, b) => a - b);
    const idx = Math.min(s.length - 1, Math.max(0, Math.floor(p * (s.length - 1))));
    return s[idx];
  }

  function stdDev(vals) {
    if (vals.length < 2) return 0;
    const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
    const v = vals.reduce((a, b) => a + (b - mean) * (b - mean), 0) / vals.length;
    return Math.sqrt(v);
  }

  function clusterPockets(tracks, rnd, opts = {}) {
    const n = tracks.length;
    const groupByVibe = !!opts.groupByVibe;
    if (n < (groupByVibe ? 9 : 16)) return [tracks.map((_, i) => i)];

    // When Group by Vibe is enabled, form substantial vibe chapters without isolating tiny BPM outliers,
    // absorb minor/unclassified tracks by BPM-corridor + vibe fit, and chain by best actual bridge transition.
    if (groupByVibe && n >= 40) {
      const vibes = opts.trackVibes || tracks.map(classifyTrackVibe);
      const weights = opts.weights || PROFILE_WEIGHTS.balanced;
      const byTop = new Map();
      const unclassified = [];
      for (let i = 0; i < n; i++) {
        const v = vibes[i];
        if (!v) { unclassified.push(i); continue; }
        if (!byTop.has(v.top)) byTop.set(v.top, []);
        byTop.get(v.top).push(i);
      }
      const minChapter = Math.max(10, Math.min(18, Math.round(n * 0.12)));
      const major = [...byTop.entries()].filter(([, arr]) => arr.length >= minChapter);
      if (major.length >= 2) {
        const minor = [...byTop.entries()].filter(([, arr]) => arr.length < minChapter).flatMap(([, arr]) => arr).concat(unclassified);
        const centroids = major.map(([, arr]) => {
          const avg = new Float64Array(VIBE_ARCHETYPES.length);
          const bpms = [];
          for (const idx of arr) {
            const p = vibes[idx].probs;
            for (let c = 0; c < avg.length; c++) avg[c] += p[c] / arr.length;
            const fb = effectiveBpm(tracks[idx]);
            if (fb != null) bpms.push(fb);
          }
          return { top: vibes[arr[0]].top, probs: avg, medBpm: bpms.length ? percentile(bpms, 0.5) : 110 };
        });
        const chapters = major.map(([, arr]) => arr.slice());
        for (const idx of minor) {
          const fb = effectiveBpm(tracks[idx]);
          let bestC = 0, bestD = Infinity;
          for (let c = 0; c < centroids.length; c++) {
            const bpmD = fb != null ? Math.abs(Math.log2(fb / centroids[c].medBpm)) * 3.2 : 0;
            const vibeD = vibes[idx] ? vibeClusterCost(vibes[idx], centroids[c]) : Math.abs((dancefloorEnergy(tracks[idx]) ?? 0.5) - 0.5);
            const d = bpmD + 0.85 * vibeD;
            if (d < bestD) { bestD = d; bestC = c; }
          }
          chapters[bestC].push(idx);
        }
        // Chain chapters from lowest energy starting chapter by best bridge-pair transition cost (BPM/key/vibe)
        const chapterE = chapters.map((arr) => percentile(arr.map((i) => dancefloorEnergy(tracks[i]) ?? 0.5), 0.5));
        let startC = 0;
        for (let c = 1; c < chapters.length; c++) if (chapterE[c] < chapterE[startC]) startC = c;
        const bridgeCost = (arrA, arrB) => {
          const stepA = Math.max(1, Math.floor(arrA.length / 10));
          const stepB = Math.max(1, Math.floor(arrB.length / 10));
          let best = Infinity;
          for (let ia = 0; ia < arrA.length; ia += stepA) {
            const ta = tracks[arrA[ia]], ea = dancefloorEnergy(ta);
            for (let ib = 0; ib < arrB.length; ib += stepB) {
              const tb = tracks[arrB[ib]], eb = dancefloorEnergy(tb);
              const c = transitionCost(ta, tb, (ea != null && eb != null) ? (eb - ea) : 0, weights);
              if (c < best) best = c;
            }
          }
          return best;
        };
        const used = new Uint8Array(chapters.length);
        const ordered = [chapters[startC]];
        used[startC] = 1;
        let prevC = startC;
        while (ordered.length < chapters.length) {
          let nextC = -1, bestD = Infinity;
          for (let c = 0; c < chapters.length; c++) {
            if (used[c]) continue;
            const d = bridgeCost(chapters[prevC], chapters[c]) + 0.45 * vibeClusterCost(centroids[prevC], centroids[c]) + 0.30 * Math.abs(chapterE[c] - chapterE[prevC]);
            if (d < bestD) { bestD = d; nextC = c; }
          }
          used[nextC] = 1;
          ordered.push(chapters[nextC]);
          prevC = nextC;
        }
        return ordered;
      }
    }

    const bpms = tracks.map((t) => t.bpm).filter((x) => x != null && x > 0);
    if (bpms.length < 8) return [tracks.map((_, i) => i)];

    const p25 = percentile(bpms, 0.25);
    const p75 = percentile(bpms, 0.75);
    const bpmIqrPct = p25 > 0 ? (p75 - p25) / p25 : 0;

    const acs = tracks.map((t) => t.acousticness).filter((x) => x != null);
    const acSpread = acs.length >= 8 ? stdDev(acs) : 0;

    if (bpmIqrPct < 0.14 && acSpread < 0.26) {
      return [tracks.map((_, i) => i)];
    }

    const k = Math.max(2, Math.min(5, Math.floor(n / 12)));
    const medBpm = percentile(bpms, 0.5) || 120;
    const feats = tracks.map((t) => {
      const bpm = t.bpm && t.bpm > 0 ? t.bpm : medBpm;
      return [
        Math.log2(bpm / 100) * 1.9,
        gridStability(t) * 1.5,
        (t.acousticness ?? 0.2) * 1.4,
        (t.speechiness ?? 0.06) * 1.3,
        (t.danceability ?? 0.6) * 1.0,
        (t.valence ?? 0.5) * 1.1,
        (t.energy ?? 0.6) * 1.0,
        (t.instrumentalness ?? 0.1) * 0.9,
      ];
    });

    const dist2 = (u, v) => {
      let s = 0;
      for (let d = 0; d < u.length; d++) { const df = u[d] - v[d]; s += df * df; }
      return s;
    };

    const centers = [feats[Math.floor(rnd() * n)].slice()];
    while (centers.length < k) {
      const d2 = feats.map((f) => Math.min(...centers.map((c) => dist2(f, c))));
      const total = d2.reduce((a, b) => a + b, 0);
      if (total <= 1e-9) break;
      let r = rnd() * total;
      let chosen = n - 1;
      for (let i = 0; i < n; i++) {
        r -= d2[i];
        if (r <= 0) { chosen = i; break; }
      }
      centers.push(feats[chosen].slice());
    }

    const assign = new Int32Array(n);
    const dim = feats[0].length;
    for (let iter = 0; iter < 12; iter++) {
      let changed = false;
      for (let i = 0; i < n; i++) {
        let best = 0, bestD = Infinity;
        for (let c = 0; c < centers.length; c++) {
          const d = dist2(feats[i], centers[c]);
          if (d < bestD) { bestD = d; best = c; }
        }
        if (assign[i] !== best) { assign[i] = best; changed = true; }
      }
      if (!changed) break;
      const sums = centers.map(() => new Array(dim).fill(0));
      const counts = new Int32Array(centers.length);
      for (let i = 0; i < n; i++) {
        const c = assign[i];
        counts[c]++;
        for (let d = 0; d < dim; d++) sums[c][d] += feats[i][d];
      }
      for (let c = 0; c < centers.length; c++) {
        if (counts[c] > 0) {
          for (let d = 0; d < dim; d++) centers[c][d] = sums[c][d] / counts[c];
        }
      }
    }

    const buckets = Array.from({ length: centers.length }, () => []);
    for (let i = 0; i < n; i++) buckets[assign[i]].push(i);
    const kept = buckets.filter((b) => b.length >= 3);
    if (kept.length <= 1) return [tracks.map((_, i) => i)];
    const small = buckets.filter((b) => b.length > 0 && b.length < 3).flat();
    for (const idx of small) {
      let best = 0, bestD = Infinity;
      for (let b = 0; b < kept.length; b++) {
        const d = dist2(feats[idx], feats[kept[b][0]]);
        if (d < bestD) { bestD = d; best = b; }
      }
      kept[best].push(idx);
    }

    kept.sort((a, b) => {
      const ea = percentile(a.map((i) => dancefloorEnergy(tracks[i]) ?? 0.5), 0.5);
      const eb = percentile(b.map((i) => dancefloorEnergy(tracks[i]) ?? 0.5), 0.5);
      return ea - eb;
    });
    return kept;
  }

  function ham2(indices, W, n, startNode = null) {
    if (indices.length <= 2) return indices.slice();
    const unvisited = new Set(indices);
    let head;
    if (startNode != null && unvisited.has(startNode)) {
      head = startNode;
    } else {
      let best = indices[0], bestW = Infinity;
      for (const u of indices) {
        let minOut = Infinity;
        for (const v of indices) {
          if (u !== v && W[u * n + v] < minOut) minOut = W[u * n + v];
        }
        if (minOut < bestW) { bestW = minOut; best = u; }
      }
      head = best;
    }
    unvisited.delete(head);
    const path = [head];
    while (unvisited.size > 0) {
      const left = path[0];
      const right = path[path.length - 1];
      let bestNode = -1, bestCost = Infinity, atLeft = false;
      for (const u of unvisited) {
        const cRight = W[right * n + u];
        if (cRight < bestCost) { bestCost = cRight; bestNode = u; atLeft = false; }
        if (startNode == null) {
          const cLeft = W[u * n + left];
          if (cLeft < bestCost) { bestCost = cLeft; bestNode = u; atLeft = true; }
        }
      }
      unvisited.delete(bestNode);
      if (atLeft) path.unshift(bestNode);
      else path.push(bestNode);
    }
    return path;
  }

  // --- 9. Main Optimizer: Multi-Operator SA + Ben-Ameur Calibration + Deterministic Polish ---

  // --- 8b. Probabilistic Genre/Vibe Classifier & Playlist Vibe DNA ---

  const VIBE_ARCHETYPES = [
    { id: "house",    label: "House",       oct: false, mu: { bpm: 123, energy: 0.82, danceability: 0.77, acousticness: 0.04, instrumentalness: 0.35, speechiness: 0.05, valence: 0.52, durMin: 4.5 }, sd: { bpm: 6,  energy: 0.10, danceability: 0.09, acousticness: 0.08, instrumentalness: 0.32, speechiness: 0.05, valence: 0.18, durMin: 1.5 } },
    { id: "techno",   label: "Techno",      oct: false, mu: { bpm: 134, energy: 0.87, danceability: 0.66, acousticness: 0.02, instrumentalness: 0.72, speechiness: 0.05, valence: 0.22, durMin: 5.8 }, sd: { bpm: 9,  energy: 0.09, danceability: 0.11, acousticness: 0.06, instrumentalness: 0.24, speechiness: 0.05, valence: 0.14, durMin: 1.6 } },
    { id: "dnb",      label: "DnB / Hard",  oct: true,  mu: { bpm: 168, energy: 0.92, danceability: 0.55, acousticness: 0.02, instrumentalness: 0.45, speechiness: 0.08, valence: 0.32, durMin: 4.3 }, sd: { bpm: 12, energy: 0.08, danceability: 0.11, acousticness: 0.06, instrumentalness: 0.32, speechiness: 0.07, valence: 0.18, durMin: 1.2 } },
    { id: "latin",    label: "Latin / Afro",oct: true,  mu: { bpm: 98,  energy: 0.77, danceability: 0.81, acousticness: 0.16, instrumentalness: 0.01, speechiness: 0.12, valence: 0.74, durMin: 3.3 }, sd: { bpm: 10, energy: 0.11, danceability: 0.09, acousticness: 0.15, instrumentalness: 0.06, speechiness: 0.08, valence: 0.15, durMin: 0.8 } },
    { id: "hiphop",   label: "Hip-Hop",     oct: true,  mu: { bpm: 93,  energy: 0.65, danceability: 0.79, acousticness: 0.12, instrumentalness: 0.01, speechiness: 0.28, valence: 0.46, durMin: 3.2 }, sd: { bpm: 14, energy: 0.14, danceability: 0.10, acousticness: 0.14, instrumentalness: 0.06, speechiness: 0.12, valence: 0.18, durMin: 0.9 } },
    { id: "pop",      label: "Pop",         oct: false, mu: { bpm: 115, energy: 0.71, danceability: 0.69, acousticness: 0.18, instrumentalness: 0.01, speechiness: 0.06, valence: 0.62, durMin: 3.3 }, sd: { bpm: 14, energy: 0.12, danceability: 0.10, acousticness: 0.16, instrumentalness: 0.06, speechiness: 0.05, valence: 0.17, durMin: 0.8 } },
    { id: "rnb",      label: "R&B / Soul",  oct: false, mu: { bpm: 88,  energy: 0.53, danceability: 0.68, acousticness: 0.34, instrumentalness: 0.02, speechiness: 0.09, valence: 0.45, durMin: 4.0 }, sd: { bpm: 16, energy: 0.13, danceability: 0.11, acousticness: 0.20, instrumentalness: 0.08, speechiness: 0.07, valence: 0.17, durMin: 1.0 } },
    { id: "rock",     label: "Indie / Rock",oct: false, mu: { bpm: 125, energy: 0.80, danceability: 0.46, acousticness: 0.12, instrumentalness: 0.10, speechiness: 0.06, valence: 0.45, durMin: 3.9 }, sd: { bpm: 22, energy: 0.15, danceability: 0.11, acousticness: 0.16, instrumentalness: 0.18, speechiness: 0.05, valence: 0.20, durMin: 1.1 } },
    { id: "chill",    label: "Lo-Fi / Chill",oct: false, mu: { bpm: 80, energy: 0.27, danceability: 0.48, acousticness: 0.65, instrumentalness: 0.72, speechiness: 0.04, valence: 0.26, durMin: 3.0 }, sd: { bpm: 16, energy: 0.16, danceability: 0.20, acousticness: 0.26, instrumentalness: 0.24, speechiness: 0.04, valence: 0.18, durMin: 1.2 } },
    { id: "acoustic", label: "Acoustic",    oct: false, mu: { bpm: 102, energy: 0.34, danceability: 0.51, acousticness: 0.82, instrumentalness: 0.25, speechiness: 0.04, valence: 0.48, durMin: 3.8 }, sd: { bpm: 22, energy: 0.17, danceability: 0.14, acousticness: 0.16, instrumentalness: 0.32, speechiness: 0.04, valence: 0.22, durMin: 1.2 } },
  ];

  const VIBE_FEAT_WEIGHTS = {
    speechiness: 1.35,
    danceability: 1.25,
    bpm: 1.20,
    acousticness: 1.20,
    energy: 1.15,
    instrumentalness: 1.10,
    valence: 0.75,
    durMin: 0.45,
  };

  const PROFILE_LABELS = {
    club_blend: "Club Blend",
    groove_cut: "Groove Cut",
    chill_acoustic: "Chill / Acoustic",
    open_format: "Open-Format",
    pop_vocal: "Pop / Vocal",
    balanced: "Balanced",
  };

  function classifyTrackVibe(t) {
    const x = {
      bpm: validBpm(t.bpm) ? t.bpm : null,
      energy: t.energy ?? null,
      danceability: t.danceability ?? null,
      acousticness: t.acousticness ?? null,
      instrumentalness: t.instrumentalness ?? null,
      speechiness: t.speechiness ?? null,
      valence: t.valence ?? null,
      durMin: t.durationMs ? Math.min(8.6, t.durationMs / 60000) : null,
    };
    let available = 0;
    for (const k in VIBE_FEAT_WEIGHTS) if (x[k] != null) available++;
    if (available < 3) return null;

    const logits = new Float64Array(VIBE_ARCHETYPES.length);
    let maxLogit = -Infinity;
    for (let c = 0; c < VIBE_ARCHETYPES.length; c++) {
      const arch = VIBE_ARCHETYPES[c];
      let d2 = 0, wSum = 0;
      for (const f in VIBE_FEAT_WEIGHTS) {
        if (x[f] == null) continue;
        const w = VIBE_FEAT_WEIGHTS[f];
        let diff;
        if (f === "bpm" && arch.oct) {
          diff = Math.min(Math.abs(x.bpm - arch.mu.bpm), Math.abs(x.bpm * 2 - arch.mu.bpm), Math.abs(x.bpm * 0.5 - arch.mu.bpm));
        } else {
          diff = Math.abs(x[f] - arch.mu[f]);
        }
        const z = diff / arch.sd[f];
        d2 += w * z * z;
        wSum += w;
      }
      let bias = 0;
      if (arch.id === "hiphop" && x.speechiness != null && x.speechiness >= 0.22) bias += 0.65;
      if (arch.id === "latin" && x.bpm != null && x.bpm >= 88 && x.bpm <= 104 && (x.valence ?? 0) >= 0.58 && (x.speechiness ?? 0) < 0.18) bias += 0.65;
      if (arch.id === "house" && x.bpm != null && x.bpm >= 118 && x.bpm <= 129 && (x.acousticness ?? 1) < 0.08 && (x.instrumentalness ?? 0) >= 0.03) bias += 0.4;
      if (arch.id === "techno" && x.bpm != null && x.bpm >= 127 && x.bpm <= 146 && (x.instrumentalness ?? 0) >= 0.45 && (x.valence ?? 1) < 0.38) bias += 0.5;
      if (arch.id === "rock" && (x.danceability ?? 1) < 0.54 && (x.energy ?? 0) >= 0.62 && (x.acousticness ?? 1) < 0.35) bias += 0.45;
      if (arch.id === "chill" && (x.instrumentalness ?? 0) >= 0.50 && (x.energy ?? 1) < 0.45) bias += 0.55;
      if ((arch.id === "house" || arch.id === "techno" || arch.id === "latin") && t.timeSignature && t.timeSignature !== 4) bias -= 1.0;
      if ((arch.id === "rock" || arch.id === "acoustic") && (t.liveness ?? 0) >= 0.80) bias += 0.35;

      const logit = -0.5 * (d2 / wSum) + bias;
      logits[c] = logit;
      if (logit > maxLogit) maxLogit = logit;
    }

    let sumExp = 0;
    const probs = new Float64Array(VIBE_ARCHETYPES.length);
    for (let c = 0; c < VIBE_ARCHETYPES.length; c++) {
      probs[c] = Math.exp(logits[c] - maxLogit);
      sumExp += probs[c];
    }
    const scores = {};
    let bestIdx = 0;
    for (let c = 0; c < VIBE_ARCHETYPES.length; c++) {
      probs[c] /= sumExp;
      scores[VIBE_ARCHETYPES[c].id] = probs[c];
      if (probs[c] > probs[bestIdx]) bestIdx = c;
    }
    return { top: VIBE_ARCHETYPES[bestIdx].id, label: VIBE_ARCHETYPES[bestIdx].label, scores, probs };
  }

  function analyzePlaylist(tracks) {
    const n = tracks.length;
    const K = VIBE_ARCHETYPES.length;
    const agg = new Float64Array(K);
    let weightTotal = 0, classifiedCount = 0, trackEntropySum = 0;

    const bpms = [], energies = [], valences = [], louds = [], years = [];
    let vocalCnt = 0, vocalMeas = 0, rapCnt = 0, rapMeas = 0;
    let acoustCnt = 0, acoustMeas = 0, driftCnt = 0, driftMeas = 0;

    for (let i = 0; i < n; i++) {
      const t = tracks[i];
      if (validBpm(t.bpm)) bpms.push(t.bpm);
      const e = dancefloorEnergy(t);
      if (e != null) energies.push(e);
      if (t.valence != null) valences.push(t.valence);
      if (t.loudness != null) louds.push(t.loudness);
      if (t.year) years.push(t.year);
      if (t.instrumentalness != null) { vocalMeas++; if (t.instrumentalness < 0.50) vocalCnt++; }
      if (t.speechiness != null) { rapMeas++; if (t.speechiness >= 0.22) rapCnt++; }
      if (t.acousticness != null) { acoustMeas++; if (t.acousticness >= 0.50) acoustCnt++; }
      if (t.danceability != null || t.acousticness != null || t.liveness != null) {
        driftMeas++;
        if (gridStability(t) < 0.50) driftCnt++;
      }
      const v = classifyTrackVibe(t);
      if (v) {
        const w = t.durationMs ? clip(t.durationMs / 210000, 0.5, 2.0) : 1;
        weightTotal += w;
        classifiedCount++;
        let h = 0;
        for (let c = 0; c < K; c++) {
          agg[c] += w * v.probs[c];
          if (v.probs[c] > 1e-9) h -= v.probs[c] * Math.log(v.probs[c]);
        }
        trackEntropySum += h;
      }
    }

    const vibeDistribution = [];
    let entropyRaw = 0;
    if (weightTotal > 0) {
      for (let c = 0; c < K; c++) {
        const share = agg[c] / weightTotal;
        if (share > 1e-9) entropyRaw -= share * Math.log(share);
        vibeDistribution.push({ id: VIBE_ARCHETYPES[c].id, label: VIBE_ARCHETYPES[c].label, share });
      }
      vibeDistribution.sort((a, b) => b.share - a.share);
    }
    const entropy = weightTotal > 0 ? entropyRaw / Math.log(K) : 0;
    const effectiveVibes = weightTotal > 0 ? Math.exp(entropyRaw) : 0;
    const openFormatDivergence = classifiedCount > 0 ? Math.max(0, entropyRaw - trackEntropySum / classifiedCount) : 0;

    const medianBpm = bpms.length ? percentile(bpms, 0.5) : null;
    const bpmIqr = bpms.length >= 4 ? percentile(bpms, 0.75) - percentile(bpms, 0.25) : 0;
    const loudnessIqr = louds.length >= 4 ? percentile(louds, 0.75) - percentile(louds, 0.25) : 0;
    const eraIqr = years.length >= 4 ? percentile(years, 0.75) - percentile(years, 0.25) : 0;

    const energyMean = energies.length ? energies.reduce((a, b) => a + b, 0) / energies.length : null;
    const energyStd = stdDev(energies);
    const energyP10 = energies.length >= 4 ? percentile(energies, 0.10) : null;
    const energyP25 = energies.length >= 4 ? percentile(energies, 0.25) : null;
    const energyP90 = energies.length >= 4 ? percentile(energies, 0.90) : null;
    let energySkew = 0;
    if (energies.length >= 6 && energyStd > 1e-4) {
      let m3 = 0;
      for (let i = 0; i < energies.length; i++) m3 += Math.pow((energies[i] - energyMean) / energyStd, 3);
      energySkew = m3 / energies.length;
    }

    const valenceMean = valences.length ? valences.reduce((a, b) => a + b, 0) / valences.length : null;
    let mood = "Balanced";
    if (valenceMean != null && energyMean != null) {
      if (valenceMean >= 0.55 && energyMean >= 0.55) mood = "Euphoric";
      else if (valenceMean < 0.45 && energyMean >= 0.55) mood = "Dark / Tense";
      else if (valenceMean >= 0.55 && energyMean < 0.45) mood = "Chill / Peaceful";
      else if (valenceMean < 0.45 && energyMean < 0.45) mood = "Melancholic";
    }

    const vocalRatio = vocalMeas ? vocalCnt / vocalMeas : null;
    const rapRatio = rapMeas ? rapCnt / rapMeas : null;
    const acousticRatio = acoustMeas ? acoustCnt / acoustMeas : null;
    const liveDriftRatio = driftMeas ? driftCnt / driftMeas : null;

    const topId = vibeDistribution[0]?.id || null;
    let mixProfile = "balanced";
    if (bpmIqr > 14 || eraIqr >= 15 || (entropy > 0.65 && openFormatDivergence > 0.16)) {
      mixProfile = "open_format";
    } else if ((energyMean != null && energyMean < 0.48) || (acousticRatio != null && acousticRatio >= 0.45) || (liveDriftRatio != null && liveDriftRatio >= 0.35)) {
      mixProfile = "chill_acoustic";
    } else if (medianBpm != null && medianBpm >= 116 && medianBpm <= 148 && bpmIqr <= 10 && (acousticRatio == null || acousticRatio < 0.25) && (liveDriftRatio == null || liveDriftRatio < 0.20) && (topId === "house" || topId === "techno" || topId === "dnb" || (vocalRatio != null && vocalRatio < 0.72))) {
      mixProfile = "club_blend";
    } else if ((rapRatio != null && rapRatio >= 0.28) || topId === "hiphop" || topId === "latin") {
      mixProfile = "groove_cut";
    } else if ((vocalRatio != null && vocalRatio >= 0.72) || topId === "pop" || topId === "rnb") {
      mixProfile = "pop_vocal";
    }

    // Auto-select the best energy arc from playlist-level distribution.
    let recommendedPreset = "journey";
    if (energies.length >= 6) {
      if (energyMean >= 0.72 && (energyP25 ?? 0) >= 0.62 && (energyStd < 0.16 || energySkew <= -0.45)) {
        recommendedPreset = "peak";
      } else if ((energyMean < 0.48 && energyStd < 0.14) || ((acousticRatio ?? 0) >= 0.55 && energyMean < 0.55) || (energyStd < 0.06 && energyMean < 0.60)) {
        recommendedPreset = "chill";
      } else if (energyMean >= 0.45 && energyMean < 0.68 && (energyP90 ?? 1) < 0.78 && energyStd >= 0.12) {
        recommendedPreset = "warmup";
      } else if (energySkew >= 0.45 && (energyP10 ?? 1) < 0.35 && (energyP90 ?? 0) >= 0.75) {
        recommendedPreset = "cooldown";
      }
    }

    const flags = [];
    if (vocalRatio != null && vocalRatio >= 0.75) flags.push(`${Math.round(vocalRatio * 100)}% Vocal`);
    if (liveDriftRatio != null && liveDriftRatio >= 0.25) flags.push(`${Math.round(liveDriftRatio * 100)}% Live Drums`);
    if (acousticRatio != null && acousticRatio >= 0.45) flags.push(`${Math.round(acousticRatio * 100)}% Acoustic`);
    if (loudnessIqr > 3.5) flags.push(`Loudness Δ ${loudnessIqr.toFixed(1)} dB`);

    return {
      hasData: classifiedCount >= 3 || energies.length >= 3,
      topVibes: vibeDistribution.filter((v) => v.share >= 0.12).slice(0, 3),
      vibeDistribution,
      entropy,
      effectiveVibes,
      openFormatDivergence,
      medianBpm,
      bpmIqr,
      energyMean,
      energyStd,
      energySkew,
      mood,
      vocalRatio,
      rapRatio,
      acousticRatio,
      liveDriftRatio,
      loudnessIqr,
      eraIqr,
      mixProfile,
      mixProfileLabel: PROFILE_LABELS[mixProfile],
      recommendedPreset,
      flags,
    };
  }

  // O(N log N) two-pointer count of other tracks within +/-6% raw BPM for each track.
  function computeRawBpmDensity(tracks, indices = null) {
    const m = indices ? indices.length : tracks.length;
    const density = new Int32Array(m);
    const valid = [];
    for (let i = 0; i < m; i++) {
      const b = tracks[indices ? indices[i] : i].bpm;
      if (validBpm(b)) valid.push([b, i]);
    }
    valid.sort((a, b) => a[0] - b[0]);
    let l = 0, r = 0;
    for (let i = 0; i < valid.length; i++) {
      const b = valid[i][0];
      while (l < valid.length && valid[l][0] < b * 0.94) l++;
      while (r < valid.length && valid[r][0] <= b * 1.06) r++;
      density[valid[i][1]] = Math.max(0, r - l - 1);
    }
    return density;
  }

  // Sparse k-NN candidate graph in O(m log m) via raw-BPM, Camelot, and energy buckets (zero O(m^2) matrix).
  async function buildSparseNeighbors(tracks, indices, dna, weights, k = 28, opts = {}) {
    const m = indices.length;
    const rawE = indices.map((idx) => dancefloorEnergy(tracks[idx]));
    const vibeW = opts.groupByVibe ? 0.32 : 0;
    const vibes = vibeW > 0 ? (opts.trackVibes || indices.map((idx) => classifyTrackVibe(tracks[idx]))) : null;
    const rawDens = computeRawBpmDensity(tracks, indices);
    const bpmList = indices.map((idx, li) => [validBpm(tracks[idx].bpm) ? tracks[idx].bpm : 110, li]).sort((a, b) => a[0] - b[0]);
    const bpmPos = new Int32Array(m);
    for (let p = 0; p < m; p++) bpmPos[bpmList[p][1]] = p;

    const camBuckets = Array.from({ length: 24 }, () => []);
    for (let li = 0; li < m; li++) {
      const c = tracks[indices[li]].cam;
      if (c) camBuckets[(c.n - 1) * 2 + (c.l === "B" ? 1 : 0)].push(li);
    }

    const adj = new Array(m);
    const seen = new Int32Array(m).fill(-1);
    for (let li = 0; li < m; li++) {
      if (li && li % 256 === 0) await new Promise(resolve => setTimeout(resolve, 0));
      const cands = [];
      const addCand = (v) => {
        if (v !== li && seen[v] !== li) { seen[v] = li; cands.push(v); }
      };
      // 1) Closest raw-BPM neighbors
      const bp = bpmPos[li];
      const rad = Math.min(34, m - 1);
      for (let d = 1; d <= rad; d++) {
        if (bp - d >= 0) addCand(bpmList[bp - d][1]);
        if (bp + d < m) addCand(bpmList[bp + d][1]);
      }
      // 2) Compatible Camelot neighbors (same, +/-1, relative A<->B), gated against cross-corridor jumps in dense pockets
      const tu = tracks[indices[li]];
      const c = tu.cam;
      if (c) {
        const compatIds = [
          (c.n - 1) * 2 + (c.l === "B" ? 1 : 0),
          (c.n - 1) * 2 + (c.l === "B" ? 0 : 1),
          (c.n % 12) * 2 + (c.l === "B" ? 1 : 0),
          ((c.n + 10) % 12) * 2 + (c.l === "B" ? 1 : 0),
        ];
        for (const bid of compatIds) {
          const bkt = camBuckets[bid];
          if (!bkt.length) continue;
          const step = Math.max(1, Math.floor(bkt.length / 8));
          for (let j = 0; j < bkt.length && cands.length < 110; j += step) {
            const v = bkt[j];
            const tv = tracks[indices[v]];
            if (rawDens[li] >= 4 && validBpm(tu.bpm) && validBpm(tv.bpm) && Math.abs(tv.bpm - tu.bpm) / Math.sqrt(tu.bpm * tv.bpm) > 0.08) {
              continue;
            }
            addCand(v);
          }
        }
      }
      const eu = rawE[li];
      const vu = vibes ? vibes[li] : null;
      const scored = cands.map((v) => {
        const tv = tracks[indices[v]];
        const eDelta = (rawE[v] != null && eu != null) ? (rawE[v] - eu) : 0;
        const vc = vibeW > 0 ? vibeW * vibeClusterCost(vu, vibes[v]) : 0;
        const { mult } = bpmDiffPct(tu.bpm, tv.bpm);
        const halfExtra = mult !== 1 && Math.min(rawDens[li], rawDens[v]) >= 6 ? 1.85 : 0;
        return [transitionCost(tu, tv, eDelta, weights) + vc + halfExtra, v];
      });
      scored.sort((a, b) => a[0] - b[0]);
      adj[li] = scored.slice(0, k);
    }
    return adj;
  }

  // --- 9. Main Optimizer (v5): Multi-Start + LAHC + O(1) Prefix Sums + DLB + GLS ---

  async function orderSection(tracks, opts = {}) {
    const n = tracks.length;
    if (n < 3) return tracks.map((_, i) => i);

    const {
      steps = Math.max(55000, Math.min(220000, n * 850)),
      yieldEvery = 15000,
      preset = "auto",
      seed = 1,
      pinEnds = false,
      startNode = null,
      skipArc = false,
      groupByVibe = false,
      initOrder: customInit = null,
    } = opts;

    if (pinEnds && n <= 3) return tracks.map((_, i) => i);

    const rnd = mulberry32(seed);
    const dna = opts.dna || analyzePlaylist(tracks);
    const weights = PROFILE_WEIGHTS[dna.mixProfile] || PROFILE_WEIGHTS.balanced;
    const trackVibes = tracks.map(classifyTrackVibe);
    // Bounded soft vibe cohesion: groups compatible-BPM/key tracks into vibe chapters,
    // strictly below BPM jumps, off-wheel Camelot clashes, and artist/title repeats.
    const vibeChapterW = groupByVibe ? 0.32 : 0.10;
    const rawEnergy = tracks.map(dancefloorEnergy);
    const E = opts.sectionArc?.ranks ?? energyRank(tracks);
    const validRaw = rawEnergy.filter((v) => v != null);
    const energyStd = stdDev(validRaw);

    const autoResolved = dna.recommendedPreset === "journey" ? "auto" : dna.recommendedPreset;
    const effectivePreset = preset === "auto" ? autoResolved : preset;
    const arcScale = skipArc ? 0 : (opts.sectionArc ? 1 : effectivePreset === "chill" ? 0.2 : validRaw.length < 3 ? 0 : clip(energyStd / 0.14, 0.15, 1.0));

    const T = new Float32Array(n);
    for (let i = 0; i < n; i++) T[i] = opts.sectionArc?.targets[i] ?? target(i / (n - 1), n, effectivePreset);

    const DEADBAND = 0.12;
    const ARC_CAP = 0.95;
    const arcW = (groupByVibe ? 0.85 : (dna.mixProfile === "open_format" ? 0.95 : 1.5)) * arcScale;
    const arcMat = new Float32Array(n * n);
    if (arcW > 0) {
      for (let u = 0; u < n; u++) {
        const eu = E[u];
        if (eu == null) continue;
        const base = u * n;
        for (let pos = 0; pos < n; pos++) {
          const diff = Math.abs(eu - T[pos]);
          if (diff > DEADBAND) {
            const excess = diff - DEADBAND;
            arcMat[base + pos] = Math.min(ARC_CAP, arcW * (excess * excess * 3.5 + 0.45 * excess));
          }
        }
      }
    }

    const titles = tracks.map(baseTitle);
    const artists = tracks.map(trackArtistKeys);
    const albums = tracks.map((t) => (t.album || "").toLowerCase());
    const rawDens = computeRawBpmDensity(tracks);
    const bpms = new Float64Array(n);
    for (let i = 0; i < n; i++) bpms[i] = validBpm(tracks[i].bpm) ? tracks[i].bpm : 0;

    // O(1) strictly reversal-invariant tempo-sawtooth penalty on consecutive triples (u, v, w)
    function sawTriple(u, v, w) {
      const bu = bpms[u], bv = bpms[v], bw = bpms[w];
      if (bu > 0 && bv > 0 && bw > 0) {
        const d1 = bv - bu, d2 = bw - bv;
        if (d1 * d2 < 0) {
          const minStep = Math.min(Math.abs(d1), Math.abs(d2)) / bv;
          if (minStep > 0.0065) return Math.min(0.45, 11.0 * (minStep - 0.0065));
        }
      }
      return 0;
    }

    const W = new Float32Array(n * n);
    for (let u = 0; u < n; u++) {
      const tu = tracks[u];
      const vu = trackVibes[u];
      const base = u * n;
      for (let v = 0; v < n; v++) {
        if (u === v) continue;
        const tv = tracks[v];
        const eDelta = (rawEnergy[v] != null && rawEnergy[u] != null) ? (rawEnergy[v] - rawEnergy[u]) : 0;
        const { pct, mult } = bpmDiffPct(tu.bpm, tv.bpm);
        const minDens = Math.min(rawDens[u], rawDens[v]);
        const halfRisk = mult !== 1 ? (minDens >= 6 ? 1.85 : minDens >= 3 ? 1.05 : 0.45) : 0;
        const tempoRisk = pct == null ? 0.55 : halfRisk + 0.95 * ramp(pct, 0.045, 0.075);
        const keyRisk = !tu.cam || !tv.cam ? 0.225 : (offWheel(tu.cam, tv.cam) ? 0.85 : keyCost(tu.cam, tv.cam) > 0.14 ? 0.45 : 0);
        W[base + v] = transitionCost(tu, tv, eDelta, weights) + vibeChapterW * vibeClusterCost(vu, trackVibes[v])
          + tempoRisk + keyRisk;
      }
    }

    const R = new Float32Array(n * n);
    for (let u = 0; u < n; u++) {
      const base = u * n;
      for (let v = u + 1; v < n; v++) {
        let rep = 0;
        if (titles[u] && titles[u] === titles[v]) rep += 5.6;
        else if (hasArtistOverlap(artists[u], artists[v])) rep += 3.6;
        if (albums[u] && albums[u] === albums[v]) rep += 0.55;
        if (rep >= 2.1) {
          W[base + v] += 0.55;
          W[v * n + u] += 0.55;
        }
        R[base + v] = rep;
        R[v * n + u] = rep;
      }
    }

    const K = Math.min(5, Math.max(1, Math.floor(n / 4)));
    // Steep repetition decay: back-to-back (1.0) and A-B-A ping-pong (0.65) decisively outweigh soft vibe cohesion
    const repDecay = [0, 1.0, 0.65, 0.25, 0.10, 0.04];

    function fullCost(arr) {
      let c = 0;
      for (let i = 0; i < n; i++) {
        const u = arr[i];
        if (arcW > 0) c += arcMat[u * n + i];
        if (i > 0) c += W[arr[i - 1] * n + u];
        if (i >= 2) c += sawTriple(arr[i - 2], arr[i - 1], u);
        const lim = Math.min(K, i);
        for (let d = 1; d <= lim; d++) {
          const r = R[arr[i - d] * n + u];
          if (r) c += r * repDecay[d];
        }
      }
      return c;
    }

    let initOrder;
    if (Array.isArray(customInit) && customInit.length === n) {
      initOrder = customInit.slice();
    } else if (pinEnds) {
      initOrder = Array.from({ length: n }, (_, i) => i);
    } else {
      const localPockets = clusterPockets(tracks, rnd, { groupByVibe, trackVibes, weights });
      if (startNode != null && localPockets.length > 1) {
        const pIdx = localPockets.findIndex((p) => p.includes(startNode));
        if (pIdx > 0) {
          const [firstP] = localPockets.splice(pIdx, 1);
          localPockets.unshift(firstP);
        }
      }
      initOrder = [];
      for (let p = 0; p < localPockets.length; p++) {
        let sNode = p === 0 ? startNode : null;
        if (initOrder.length > 0) {
          const prev = initOrder[initOrder.length - 1];
          let best = localPockets[p][0], bestC = Infinity;
          for (const cand of localPockets[p]) {
            if (W[prev * n + cand] < bestC) { bestC = W[prev * n + cand]; best = cand; }
          }
          sNode = best;
        }
        initOrder.push(...ham2(localPockets[p], W, n, sNode));
      }

      // Multi-start warm start for small playlists (n <= 40): compare pocket HAM-2 against alternative anchors
      if (n <= 40 && startNode == null) {
        const allIdx = Array.from({ length: n }, (_, i) => i);
        let bestInit = initOrder;
        let bestInitC = fullCost(initOrder);
        const altStarts = [null];
        let minE = Infinity, minEi = 0, maxE = -Infinity, maxEi = 0;
        for (let i = 0; i < n; i++) {
          const e = rawEnergy[i];
          if (e != null) {
            if (e < minE) { minE = e; minEi = i; }
            if (e > maxE) { maxE = e; maxEi = i; }
          }
        }
        altStarts.push(minEi, maxEi);
        for (const sNode of altStarts) {
          const cand = ham2(allIdx, W, n, sNode);
          const cc = fullCost(cand);
          if (cc < bestInitC) { bestInitC = cc; bestInit = cand; }
        }
        initOrder = bestInit;
      }
    }

    const o = Int32Array.from(initOrder);
    const minPos = pinEnds ? 1 : 0;
    const maxPos = pinEnds ? n - 2 : n - 1;
    const span = maxPos - minPos + 1;

    // O(1) asymmetric 2-opt prefix sums: fwd[p] = sum_{t<p} W[o[t], o[t+1]], rev[p] = sum_{t<p} W[o[t+1], o[t]]
    const fwd = new Float64Array(n);
    const rev = new Float64Array(n);
    function rebuildPrefix(from = 1) {
      const start = Math.max(1, from);
      if (start === 1) { fwd[0] = 0; rev[0] = 0; }
      for (let p = start; p < n; p++) {
        const a = o[p - 1], b = o[p];
        fwd[p] = fwd[p - 1] + W[a * n + b];
        rev[p] = rev[p - 1] + W[b * n + a];
      }
    }
    rebuildPrefix(1);

    function repeatRange(arr, lo, hi) {
      const start = Math.max(0, lo - K);
      const end = Math.min(n - 1, hi + K);
      let c = 0;
      for (let i = start; i <= end; i++) {
        const u = arr[i];
        const maxJ = Math.min(end, i + K);
        for (let j = i + 1; j <= maxJ; j++) {
          if (j < lo || i > hi || (i < lo && j > hi)) continue;
          const r = R[u * n + arr[j]];
          if (r) c += r * repDecay[j - i];
        }
      }
      return c;
    }

    function rangeCost(arr, lo, hi) {
      let c = repeatRange(arr, lo, hi);
      if (lo > 0) c += W[arr[lo - 1] * n + arr[lo]];
      for (let i = lo; i <= hi; i++) {
        if (arcW > 0) c += arcMat[arr[i] * n + i];
        if (i < hi) c += W[arr[i] * n + arr[i + 1]];
      }
      if (hi < n - 1) c += W[arr[hi] * n + arr[hi + 1]];
      const sLo = Math.max(1, lo - 1), sHi = Math.min(n - 2, hi + 1);
      for (let p = sLo; p <= sHi; p++) c += sawTriple(arr[p - 1], arr[p], arr[p + 1]);
      return c;
    }

    function evalSwap(arr, i, j) {
      if (i === j) return 0;
      if (i > j) { const t = i; i = j; j = t; }
      if (j - i <= K + 1) {
        const before = rangeCost(arr, i, j);
        const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
        const after = rangeCost(arr, i, j);
        arr[j] = arr[i]; arr[i] = tmp;
        return after - before;
      }
      const before = rangeCost(arr, i, i) + rangeCost(arr, j, j);
      const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
      const after = rangeCost(arr, i, i) + rangeCost(arr, j, j);
      arr[j] = arr[i]; arr[i] = tmp;
      return after - before;
    }

    function applyReverse(arr, i, j) {
      for (let l = i, r = j; l < r; l++, r--) {
        const tmp = arr[l]; arr[l] = arr[r]; arr[r] = tmp;
      }
    }

    // O(1) asymmetric edge delta via fwd/rev prefix sums + O(K^2) boundary-only artist repetition delta
    function evalReverse(arr, i, j) {
      let d = (rev[j] - rev[i]) - (fwd[j] - fwd[i]);
      if (i > 0) d += W[arr[i - 1] * n + arr[j]] - W[arr[i - 1] * n + arr[i]];
      if (j < n - 1) d += W[arr[i] * n + arr[j + 1]] - W[arr[j] * n + arr[j + 1]];

      if (arcW > 0) {
        for (let p = i; p <= j; p++) {
          d += arcMat[arr[i + j - p] * n + p] - arcMat[arr[p] * n + p];
        }
      }

      const leftStart = Math.max(0, i - K);
      for (let p = leftStart; p < i; p++) {
        const u = arr[p];
        const qMax = Math.min(j, p + K);
        for (let q = i; q <= qMax; q++) {
          const dec = repDecay[q - p];
          const rB = R[u * n + arr[q]];
          const rA = R[u * n + arr[i + j - q]];
          if (rA !== rB) d += (rA - rB) * dec;
        }
      }
      const rightEnd = Math.min(n - 1, j + K);
      for (let q = j + 1; q <= rightEnd; q++) {
        const v = arr[q];
        const pMin = Math.max(i, q - K);
        for (let p = pMin; p <= j; p++) {
          const dec = repDecay[q - p];
          const rB = R[arr[p] * n + v];
          const rA = R[arr[i + j - p] * n + v];
          if (rA !== rB) d += (rA - rB) * dec;
        }
      }
      const atRev = (pos) => (pos >= i && pos <= j ? arr[i + j - pos] : arr[pos]);
      const c0 = i - 1, c1 = i, c2 = j, c3 = j + 1;
      if (c0 >= 1 && c0 <= n - 2) d += sawTriple(atRev(c0 - 1), atRev(c0), atRev(c0 + 1)) - sawTriple(arr[c0 - 1], arr[c0], arr[c0 + 1]);
      if (c1 >= 1 && c1 <= n - 2 && c1 !== c0) d += sawTriple(atRev(c1 - 1), atRev(c1), atRev(c1 + 1)) - sawTriple(arr[c1 - 1], arr[c1], arr[c1 + 1]);
      if (c2 >= 1 && c2 <= n - 2 && c2 !== c0 && c2 !== c1) d += sawTriple(atRev(c2 - 1), atRev(c2), atRev(c2 + 1)) - sawTriple(arr[c2 - 1], arr[c2], arr[c2 + 1]);
      if (c3 >= 1 && c3 <= n - 2 && c3 !== c0 && c3 !== c1 && c3 !== c2) d += sawTriple(atRev(c3 - 1), atRev(c3), atRev(c3 + 1)) - sawTriple(arr[c3 - 1], arr[c3], arr[c3 + 1]);
      return d;
    }

    const tmpBlock = new Int32Array(4);
    function applyOrOpt(arr, i, len, newPos) {
      for (let t = 0; t < len; t++) tmpBlock[t] = arr[i + t];
      if (newPos < i) {
        for (let k = i - 1; k >= newPos; k--) arr[k + len] = arr[k];
      } else {
        for (let k = i + len; k < newPos + len; k++) arr[k - len] = arr[k];
      }
      for (let t = 0; t < len; t++) arr[newPos + t] = tmpBlock[t];
    }

    const swapBuf = new Int32Array(n);
    // Swaps contiguous blocks [a..b] and [b+1..c] in-place (orientation-preserving 3-opt / Or-opt)
    function applyBlockSwap(arr, a, b, c) {
      let w = 0;
      for (let k = b + 1; k <= c; k++) swapBuf[w++] = arr[k];
      for (let k = a; k <= b; k++) swapBuf[w++] = arr[k];
      for (let k = 0; k < w; k++) arr[a + k] = swapBuf[k];
    }

    // Strictly O(K^2) repeat sum across 3 segment cuts [0..cut1-1], [cut1..cut2-1], [cut2..cut3-1], [cut3..n-1]
    function crossCutRepeats(atFn, cut1, cut2, cut3) {
      let s = 0;
      const b0 = 0, b1 = cut1, b2 = cut2, b3 = cut3, b4 = n;
      const segs = [b0, b1, b2, b3, b4];
      for (let s1 = 0; s1 < 4; s1++) {
        const lo1 = segs[s1], hi1 = segs[s1 + 1] - 1;
        if (lo1 > hi1) continue;
        for (let s2 = s1 + 1; s2 < 4; s2++) {
          const lo2 = segs[s2], hi2 = segs[s2 + 1] - 1;
          if (lo2 > hi2 || lo2 - hi1 > K) continue;
          const pStart = Math.max(lo1, lo2 - K);
          for (let p = pStart; p <= hi1; p++) {
            const u = atFn(p);
            const qEnd = Math.min(hi2, p + K);
            for (let q = lo2; q <= qEnd; q++) {
              const r = R[u * n + atFn(q)];
              if (r) s += r * repDecay[q - p];
            }
          }
        }
      }
      return s;
    }

    // Zero-mutation O(K^2) exact delta for swapping blocks [a..b] and [b+1..c]
    function evalBlockSwap(arr, a, b, c, earlyCutoff = Infinity) {
      const lenA = b - a + 1;
      const lenB = c - b;
      const mid = a + lenB;
      let d = W[arr[c] * n + arr[a]] - W[arr[b] * n + arr[b + 1]];
      if (a > 0) d += W[arr[a - 1] * n + arr[b + 1]] - W[arr[a - 1] * n + arr[a]];
      if (c < n - 1) d += W[arr[b] * n + arr[c + 1]] - W[arr[c] * n + arr[c + 1]];

      const atBefore = (pos) => arr[pos];
      const atAfter = (pos) => {
        if (pos < a || pos > c) return arr[pos];
        return pos < mid ? arr[pos + lenA] : arr[pos - lenB];
      };

      if (arcW > 0) {
        for (let p = a; p <= c; p++) {
          d += arcMat[atAfter(p) * n + p] - arcMat[arr[p] * n + p];
        }
      }

      // Sawtooth boundary centers: before {a-1, a, b, b+1, c, c+1}, after {a-1, a, mid-1, mid, c, c+1}
      const addSaw = (atFn, p0, p1, p2, p3, p4, p5) => {
        let s = 0;
        if (p0 >= 1 && p0 <= n - 2) s += sawTriple(atFn(p0 - 1), atFn(p0), atFn(p0 + 1));
        if (p1 >= 1 && p1 <= n - 2 && p1 !== p0) s += sawTriple(atFn(p1 - 1), atFn(p1), atFn(p1 + 1));
        if (p2 >= 1 && p2 <= n - 2 && p2 !== p0 && p2 !== p1) s += sawTriple(atFn(p2 - 1), atFn(p2), atFn(p2 + 1));
        if (p3 >= 1 && p3 <= n - 2 && p3 !== p0 && p3 !== p1 && p3 !== p2) s += sawTriple(atFn(p3 - 1), atFn(p3), atFn(p3 + 1));
        if (p4 >= 1 && p4 <= n - 2 && p4 !== p0 && p4 !== p1 && p4 !== p2 && p4 !== p3) s += sawTriple(atFn(p4 - 1), atFn(p4), atFn(p4 + 1));
        if (p5 >= 1 && p5 <= n - 2 && p5 !== p0 && p5 !== p1 && p5 !== p2 && p5 !== p3 && p5 !== p4) s += sawTriple(atFn(p5 - 1), atFn(p5), atFn(p5 + 1));
        return s;
      };
      d += addSaw(atAfter, a - 1, a, mid - 1, mid, c, c + 1) - addSaw(atBefore, a - 1, a, b, b + 1, c, c + 1);

      const repBefore = crossCutRepeats(atBefore, a, b + 1, c + 1);
      if (d - repBefore >= earlyCutoff) return d - repBefore;
      const repAfter = crossCutRepeats(atAfter, a, mid, c + 1);
      return d + (repAfter - repBefore);
    }

    function evalOrOpt(arr, i, len, newPos) {
      if (newPos === i) return 0;
      if (newPos < i) return evalBlockSwap(arr, newPos, i - 1, i + len - 1);
      return evalBlockSwap(arr, i, i + len - 1, newPos + len - 1);
    }

    // --- Multi-Start Late Acceptance Hill Climbing (LAHC) ---
    let bestCost = fullCost(o);
    const best = Int32Array.from(o);

    const numStarts = (!pinEnds && n <= 48 && steps >= 2000 && !customInit) ? 3 : 1;
    const startSeeds = [initOrder];
    if (numStarts > 1) {
      const allIdx = Array.from({ length: n }, (_, i) => i);
      let minB = Infinity, minBi = 0, maxB = -Infinity, maxBi = 0;
      for (let i = 0; i < n; i++) {
        const b = bpms[i] || 110;
        if (b < minB) { minB = b; minBi = i; }
        if (b > maxB) { maxB = b; maxBi = i; }
      }
      startSeeds.push(ham2(allIdx, W, n, minBi), ham2(allIdx, W, n, maxBi));
    }

    const L = Math.min(180, Math.max(40, Math.floor(n * 0.6)));
    const hist = new Float64Array(L);
    const maxRevLen = Math.min(22, Math.max(2, span - 1));
    const maxOrLen = Math.min(3, Math.max(1, span - 2));
    const stepsPerStart = Math.floor(steps / numStarts);

    for (let st = 0; st < numStarts; st++) {
      o.set(startSeeds[st]);
      rebuildPrefix(1);
      let curCost = fullCost(o);
      if (curCost < bestCost) { bestCost = curCost; best.set(o); }
      hist.fill(curCost);

      for (let s = 0; s < stepsPerStart; s++) {
        if (yieldEvery && s > 0 && s % yieldEvery === 0) {
          await new Promise((r) => setTimeout(r, 0));
        }
        const vIdx = s % L;
        const refCost = hist[vIdx];
        const mv = rnd();

        if (mv < 0.45 && span >= 4) {
          const len = 1 + Math.floor(rnd() * maxOrLen);
          const i = minPos + Math.floor(rnd() * (span - len + 1));
          const dist = s > stepsPerStart * 0.65 ? Math.min(20, span - len) : span - len;
          const lo = Math.max(minPos, i - dist);
          const hi = Math.min(maxPos - len + 1, i + dist);
          const p = lo + Math.floor(rnd() * (hi - lo + 1));
          if (p === i) continue;
          const d = evalOrOpt(o, i, len, p);
          const candCost = curCost + d;
          if (d <= 0 || candCost <= refCost) {
            applyOrOpt(o, i, len, p);
            curCost = candCost;
            rebuildPrefix(Math.min(i, p));
            if (curCost < bestCost) { bestCost = curCost; best.set(o); }
          }
        } else if (mv < 0.80 && span >= 3) {
          const len = 2 + Math.floor(rnd() * Math.max(1, maxRevLen - 1));
          const i = minPos + Math.floor(rnd() * (span - len + 1));
          const j = i + len - 1;
          const d = evalReverse(o, i, j);
          const candCost = curCost + d;
          if (d <= 0 || candCost <= refCost) {
            applyReverse(o, i, j);
            curCost = candCost;
            rebuildPrefix(i);
            if (curCost < bestCost) { bestCost = curCost; best.set(o); }
          }
        } else if (mv < 0.95 && span >= 2) {
          let i = minPos + Math.floor(rnd() * span);
          let j = minPos + Math.floor(rnd() * span);
          if (i === j) continue;
          if (i > j) { const t = i; i = j; j = t; }
          const d = evalSwap(o, i, j);
          const candCost = curCost + d;
          if (d <= 0 || candCost <= refCost) {
            const t = o[i]; o[i] = o[j]; o[j] = t;
            curCost = candCost;
            rebuildPrefix(i);
            if (curCost < bestCost) { bestCost = curCost; best.set(o); }
          }
        } else if (span >= 2) {
          const i = minPos + Math.floor(rnd() * (span - 1));
          const d = evalSwap(o, i, i + 1);
          const candCost = curCost + d;
          if (d <= 0 || candCost <= refCost) {
            const t = o[i]; o[i] = o[i + 1]; o[i + 1] = t;
            curCost = candCost;
            rebuildPrefix(i);
            if (curCost < bestCost) { bestCost = curCost; best.set(o); }
          }
        }
        hist[vIdx] = curCost;
      }
    }

    o.set(best);
    rebuildPrefix(1);

    // --- Candidate-List Don't-Look Bits (DLB) Local Search + Guided Local Search (GLS) Clunker-Breaker ---
    const candK = Math.min(26, n - 1);
    const posOf = new Int32Array(n);
    const rebuildPos = () => { for (let i = 0; i < n; i++) posOf[o[i]] = i; };
    const neighbors = Array.from({ length: n }, (_, u) => {
      const idx = [];
      for (let v = 0; v < n; v++) if (v !== u) idx.push(v);
      idx.sort((a, b) => W[u * n + a] - W[u * n + b]);
      return idx.slice(0, candK);
    });

    function runDlbPolish(maxPasses) {
      const dlb = new Uint8Array(n);
      const wake = (p) => {
        for (let k = Math.max(0, p - 2); k <= Math.min(n - 1, p + 2); k++) dlb[o[k]] = 0;
      };
      for (let pass = 0; pass < maxPasses; pass++) {
        let improved = false;
        rebuildPos();
        for (let i = minPos; i < maxPos; i++) {
          if (evalSwap(o, i, i + 1) < -1e-6) {
            const t = o[i]; o[i] = o[i + 1]; o[i + 1] = t;
            posOf[o[i]] = i; posOf[o[i + 1]] = i + 1;
            rebuildPrefix(i);
            wake(i);
            improved = true;
          }
        }
        for (let i = minPos; i < maxPos; i++) {
          const u = o[i];
          if (dlb[u]) continue;
          let nodeImproved = false;
          const cands = neighbors[u];
          for (let c = 0; c < cands.length; c++) {
            const j = posOf[cands[c]];
            if (j < minPos || j > maxPos || j === i + 1 || j === i) continue;
            if (j > i + 1 && j - (i + 1) <= 32) {
              if (evalReverse(o, i + 1, j) < -1e-6) {
                applyReverse(o, i + 1, j);
                rebuildPrefix(i + 1);
                rebuildPos();
                wake(i + 1); wake(j);
                improved = true; nodeImproved = true;
                break;
              }
            }
            if (j > i + 1 && evalSwap(o, i + 1, j) < -1e-6) {
              const t = o[i + 1]; o[i + 1] = o[j]; o[j] = t;
              posOf[o[i + 1]] = i + 1; posOf[o[j]] = j;
              rebuildPrefix(i + 1);
              wake(i + 1); wake(j);
              improved = true; nodeImproved = true;
              break;
            }
            const newPos = j > i ? i + 1 : i;
            if (newPos >= minPos && newPos <= maxPos && newPos !== j && evalOrOpt(o, j, 1, newPos) < -1e-6) {
              applyOrOpt(o, j, 1, newPos);
              rebuildPrefix(Math.min(j, newPos));
              rebuildPos();
              wake(j); wake(newPos);
              improved = true; nodeImproved = true;
              break;
            }
            if (j + 1 <= maxPos && newPos >= minPos && newPos + 1 <= maxPos && newPos !== j && newPos !== j + 1) {
              if (evalOrOpt(o, j, 2, newPos) < -1e-6) {
                applyOrOpt(o, j, 2, newPos);
                rebuildPrefix(Math.min(j, newPos));
                rebuildPos();
                wake(j); wake(newPos);
                improved = true; nodeImproved = true;
                break;
              }
            }
            if (j + 2 <= maxPos && newPos >= minPos && newPos + 2 <= maxPos && (newPos < j || newPos > j + 2)) {
              if (evalOrOpt(o, j, 3, newPos) < -1e-6) {
                applyOrOpt(o, j, 3, newPos);
                rebuildPrefix(Math.min(j, newPos));
                rebuildPos();
                wake(j); wake(newPos);
                improved = true; nodeImproved = true;
                break;
              }
            }
            // Non-reversing 3-opt (contiguous block swap [i+1..j-1] <-> [j..end])
            if (j > i + 2 && j - i <= 28) {
              const endLim = Math.min(maxPos, j + 10);
              const edgeBase = W[o[i] * n + o[j]] - W[o[i] * n + o[i + 1]] - W[o[j - 1] * n + o[j]];
              const fastThresh = arcW > 0 ? 0.35 : 0.08;
              let did3Opt = false;
              for (let end = j + 1; end <= endLim; end++) {
                let fastD = edgeBase + W[o[end] * n + o[i + 1]];
                if (end < n - 1) fastD += W[o[j - 1] * n + o[end + 1]] - W[o[end] * n + o[end + 1]];
                if (fastD < fastThresh && evalBlockSwap(o, i + 1, j - 1, end, -1e-6) < -1e-6) {
                  applyBlockSwap(o, i + 1, j - 1, end);
                  rebuildPrefix(i + 1);
                  rebuildPos();
                  wake(i + 1); wake(j); wake(end);
                  improved = true; nodeImproved = true; did3Opt = true;
                  break;
                }
              }
              if (did3Opt) break;
            }
          }
          if (!nodeImproved) dlb[u] = 1;
        }
        if (!improved) break;
      }
    }

    runDlbPolish(pinEnds ? 2 : 5);
    bestCost = fullCost(o);
    best.set(o);

    // Iterated Local Search (ILS) with orientation-preserving Double-Bridge 4-opt perturbation:
    // escapes local optima that 2-opt/Or-opt cannot reach while preserving >95% of good directed edges.
    if (!pinEnds && n >= 16 && steps >= 2000 && span >= 12) {
      const ilsRounds = n <= 120 ? 5 : n <= 260 ? 3 : 2;
      const buf = new Int32Array(n);
      for (let r = 0; r < ilsRounds; r++) {
        const badEdges = [];
        for (let i = minPos; i < maxPos; i++) badEdges.push([W[o[i] * n + o[i + 1]], i]);
        badEdges.sort((a, b) => b[0] - a[0]);
        const cuts = new Set();
        const topPool = Math.min(badEdges.length, 8);
        if (topPool >= 2) {
          cuts.add(badEdges[r % topPool][1]);
          cuts.add(badEdges[(r + 1 + Math.floor(rnd() * (topPool - 1))) % topPool][1]);
        }
        let tries = 0;
        while (cuts.size < 3 && tries++ < 40) {
          const c = minPos + 1 + Math.floor(rnd() * (span - 3));
          let tooClose = false;
          for (const prev of cuts) if (Math.abs(prev - c) < 2) { tooClose = true; break; }
          if (!tooClose) cuts.add(c);
        }
        if (cuts.size < 3) break;
        const [c1, c2, c3] = [...cuts].sort((a, b) => a - b);
        // Orientation-preserving 4-segment reconnection: [prefix][A][B][C][D][suffix] -> [prefix][A][C][B][D][suffix]
        let wIdx = 0;
        for (let k = 0; k <= c1; k++) buf[wIdx++] = o[k];
        for (let k = c2 + 1; k <= c3; k++) buf[wIdx++] = o[k];
        for (let k = c1 + 1; k <= c2; k++) buf[wIdx++] = o[k];
        for (let k = c3 + 1; k < n; k++) buf[wIdx++] = o[k];
        o.set(buf);
        rebuildPrefix(1);
        runDlbPolish(3);
        const tc = fullCost(o);
        if (tc < bestCost - 1e-6) {
          bestCost = tc;
          best.set(o);
        } else {
          o.set(best);
          rebuildPrefix(1);
        }
      }
    }

    // Guided Local Search (GLS): penalize the worst "clunker" transitions to escape local traps
    if (!pinEnds && n >= 16 && steps >= 2000 && span >= 10) {
      const glsRounds = n <= 260 ? 2 : 1;
      for (let g = 0; g < glsRounds; g++) {
        const edges = [];
        for (let i = minPos; i < maxPos; i++) {
          const idx = o[i] * n + o[i + 1];
          edges.push([W[idx], idx]);
        }
        edges.sort((a, b) => b[0] - a[0]);
        const bumped = edges.slice(0, Math.min(4, edges.length));
        if (!bumped.length || bumped[0][0] < 1.5) break;
        const orig = bumped.map(([, idx]) => [idx, W[idx]]);
        for (const [idx, val] of orig) W[idx] = val + 2.0;
        rebuildPrefix(1);
        runDlbPolish(2);
        for (const [idx, val] of orig) W[idx] = val;
        rebuildPrefix(1);
        runDlbPolish(2);
        const tc = fullCost(o);
        if (tc < bestCost - 1e-6) {
          bestCost = tc;
          best.set(o);
        } else {
          o.set(best);
          rebuildPrefix(1);
        }
      }
    }

    // Targeted SISRs Ruin-and-Recreate with Regret-2 insertion around worst defects
    const hasWindowDefect = (arr) => {
      for (let i = 0; i < n - 1; i++) {
        const u = arr[i], v = arr[i + 1];
        const { pct, mult } = bpmDiffPct(tracks[u].bpm, tracks[v].bpm);
        if ((pct != null && pct > 0.06) || mult !== 1) return true;
        if (tracks[u].cam && tracks[v].cam && offWheel(tracks[u].cam, tracks[v].cam)) return true;
        if (R[u * n + v] >= 2.1) return true;
        if (i + 2 < n && R[u * n + arr[i + 2]] >= 2.1) return true;
      }
      return false;
    };

    if (n >= 14 && steps >= 2000 && span >= 10 && (!pinEnds || hasWindowDefect(o))) {
      const sisrRounds = pinEnds ? 1 : (n <= 120 ? 4 : n <= 260 ? 3 : 2);
      for (let sr = 0; sr < sisrRounds; sr++) {
        const edgeScores = [];
        for (let i = minPos; i < maxPos; i++) {
          const u = o[i], v = o[i + 1];
          let sc = W[u * n + v] + R[u * n + v];
          if (i + 2 <= maxPos) sc += 0.5 * R[u * n + o[i + 2]];
          edgeScores.push([sc, i]);
        }
        edgeScores.sort((a, b) => b[0] - a[0]);
        if (!edgeScores.length || edgeScores[0][0] < 1.2) break;

        const removedSet = new Uint8Array(n);
        const removed = [];
        const targetRuin = Math.min(Math.max(4, Math.floor(span * 0.14)), 14);
        const seedIdx = edgeScores[sr % Math.min(4, edgeScores.length)][1];
        const seedPos = Math.max(minPos, Math.min(maxPos, seedIdx));
        const strLen = Math.min(targetRuin, Math.max(3, Math.floor(targetRuin * 0.6)));
        const sStart = Math.max(minPos, Math.min(maxPos - strLen + 1, seedPos - Math.floor(strLen / 2)));
        for (let p = sStart; p < sStart + strLen; p++) {
          removedSet[o[p]] = 1;
          removed.push(o[p]);
        }
        for (let e = 0; e < edgeScores.length && removed.length < targetRuin; e++) {
          const p = edgeScores[e][1] + (rnd() < 0.5 ? 0 : 1);
          if (p >= minPos && p <= maxPos && !removedSet[o[p]]) {
            removedSet[o[p]] = 1;
            removed.push(o[p]);
          }
        }
        if (removed.length < 2) break;

        const partial = [];
        for (let i = 0; i < n; i++) if (!removedSet[o[i]]) partial.push(o[i]);

        const insDelta = (seq, pos, u) => {
          const mLen = seq.length;
          let d = 0;
          if (pos > 0 && pos < mLen) d -= W[seq[pos - 1] * n + seq[pos]];
          if (pos > 0) d += W[seq[pos - 1] * n + u];
          if (pos < mLen) d += W[u * n + seq[pos]];
          if (arcW > 0) d += arcMat[u * n + Math.min(n - 1, pos)];
          for (let dist = 1; dist <= K; dist++) {
            if (pos - dist >= 0) {
              const r = R[seq[pos - dist] * n + u];
              if (r) d += r * repDecay[dist];
            }
            if (pos + dist - 1 < mLen) {
              const r = R[u * n + seq[pos + dist - 1]];
              if (r) d += r * repDecay[dist];
            }
          }
          return d;
        };

        // Regret-2 greedy reinsertion
        const pool = removed.slice();
        while (pool.length > 0) {
          const insLo = pinEnds ? 1 : 0;
          const insHi = pinEnds ? partial.length - 1 : partial.length;
          let pickIdx = 0, pickPos = insLo, bestRegret = -Infinity, pickBestC = Infinity;
          for (let pi = 0; pi < pool.length; pi++) {
            const u = pool[pi];
            let b1 = Infinity, b2 = Infinity, p1 = insLo;
            for (let pos = insLo; pos <= insHi; pos++) {
              const c = insDelta(partial, pos, u);
              if (c < b1) { b2 = b1; b1 = c; p1 = pos; }
              else if (c < b2) { b2 = c; }
            }
            const regret = (b2 < Infinity ? b2 - b1 : 0);
            if (regret > bestRegret + 1e-9 || (Math.abs(regret - bestRegret) <= 1e-9 && b1 < pickBestC)) {
              bestRegret = regret; pickIdx = pi; pickPos = p1; pickBestC = b1;
            }
          }
          partial.splice(pickPos, 0, pool[pickIdx]);
          pool.splice(pickIdx, 1);
        }

        for (let i = 0; i < n; i++) o[i] = partial[i];
        rebuildPrefix(1);
        runDlbPolish(pinEnds ? 2 : 3);
        const tc = fullCost(o);
        if (tc < bestCost - 1e-6) {
          bestCost = tc;
          best.set(o);
        } else {
          o.set(best);
          rebuildPrefix(1);
        }
      }
    }

    // Orientation check: if an isolated BPM-outlier stub (>12% cliff) sits at the opening
    // while the tail is smooth, flip to the clean-opening orientation and re-polish directed edges.
    if (!pinEnds && startNode == null && n >= 12 && effectivePreset !== "warmup" && effectivePreset !== "cooldown") {
      const hasCliff = (arr, lo, hi) => {
        for (let i = Math.max(1, lo); i <= Math.min(n - 1, hi); i++) {
          const { pct } = bpmDiffPct(tracks[arr[i - 1]].bpm, tracks[arr[i]].bpm);
          if (pct != null && pct > 0.12) return true;
        }
        return false;
      };
      if (hasCliff(best, 1, 4) && !hasCliff(best, n - 4, n - 1)) {
        const revCand = Int32Array.from(best).reverse();
        o.set(revCand);
        rebuildPrefix(1);
        runDlbPolish(3);
        const revCost = fullCost(o);
        if (!hasCliff(o, 1, 4) && revCost <= bestCost * 1.03 + 1.5) {
          best.set(o);
          bestCost = revCost;
        }
      }
    }

    return Array.from(best);
  }

  // Fast, non-destructive local artist/title collision repair: eliminates remaining back-to-back
  // or A-B-A ping-pong repeats via nearby swaps that never introduce new >6% BPM or off-wheel clashes.
  async function repairArtistCollisions(tracks, arr, dna, weights, opts = {}) {
    const len = arr.length;
    if (len < 6) return arr;
    const pinEdgeCount = opts.pinEdgeCount || 0;
    const loBound = pinEdgeCount;
    const hiBound = len - 1 - pinEdgeCount;
    if (hiBound - loBound < 4) return arr;

    const titles = tracks.map(baseTitle);
    const artists = tracks.map(trackArtistKeys);
    const energies = tracks.map(dancefloorEnergy);
    const out = arr.slice();

    const sameArtist = artists[arr[0]].some(id => arr.every(i => artists[i].includes(id)));
    const titleSet = new Set(arr.map(i => titles[i]).filter(Boolean));
    if (sameArtist && (titleSet.size === len || titleSet.size <= 1)) return arr;

    const posOf = new Map();
    for (let i = 0; i < len; i++) posOf.set(out[i], i);
    const bpmSorted = out.slice().sort((a, b) => (validBpm(tracks[a].bpm) ? tracks[a].bpm : 110) - (validBpm(tracks[b].bpm) ? tracks[b].bpm : 110));
    const bpmRankOf = new Map();
    for (let i = 0; i < bpmSorted.length; i++) bpmRankOf.set(bpmSorted[i], i);

    const pairRepVal = (u, v, dist) => {
      const w = dist === 1 ? 1.0 : 0.72;
      if (titles[u] && titles[u] === titles[v]) return 5.8 * w;
      if (hasArtistOverlap(artists[u], artists[v])) return 4.2 * w;
      return 0;
    };

    const repScore = (pos) => {
      const u = out[pos];
      let s = 0;
      for (const d of [-2, -1, 1, 2]) {
        const q = pos + d;
        if (q < 0 || q >= len) continue;
        s += pairRepVal(u, out[q], Math.abs(d));
      }
      return s;
    };

    const edgeInfo = (u, v) => {
      const a = tracks[u], b = tracks[v];
      const ea = energies[u], eb = energies[v];
      const eDelta = (ea != null && eb != null) ? (eb - ea) : 0;
      const { pct, mult } = bpmDiffPct(a.bpm, b.bpm);
      return {
        cost: transitionCost(a, b, eDelta, weights),
        badBpm: pct != null && pct > 0.06 ? 1 : 0,
        offKey: a.cam && b.cam && offWheel(a.cam, b.cam) ? 1 : 0,
        half: mult !== 1 ? 1 : 0,
      };
    };

    const localStats = (p1, p2) => {
      const touched = new Set();
      for (const p of [p1, p2]) {
        if (p > 0) touched.add(p - 1);
        if (p < len - 1) touched.add(p);
      }
      let cost = 0, badBpm = 0, offKey = 0, half = 0;
      for (const e of touched) {
        const info = edgeInfo(out[e], out[e + 1]);
        cost += info.cost; badBpm += info.badBpm; offKey += info.offKey; half += info.half;
      }
      // Sum unique (a, b) pairs with 1 <= b - a <= 2 touching {p1, p2}
      let rep = 0;
      const seenPair = new Set();
      for (const p of [p1, p2]) {
        for (const d of [-2, -1, 1, 2]) {
          const q = p + d;
          if (q < 0 || q >= len) continue;
          const a = p < q ? p : q, b = p < q ? q : p;
          const key = a * len + b;
          if (seenPair.has(key)) continue;
          seenPair.add(key);
          rep += pairRepVal(out[a], out[b], b - a);
        }
      }
      return { cost, badBpm, offKey, half, rep };
    };

    const gatherCandidates = (p) => {
      const cands = [];
      if (len <= 160) {
        for (let j = loBound; j <= hiBound; j++) {
          if (Math.abs(j - p) > 1) cands.push(j);
        }
        return cands;
      }
      const seen = new Set();
      const addJ = (j) => {
        if (j >= loBound && j <= hiBound && Math.abs(j - p) > 1 && !seen.has(j)) {
          seen.add(j);
          cands.push(j);
        }
      };
      const lo = Math.max(loBound, p - 40);
      const hi = Math.min(hiBound, p + 40);
      for (let j = lo; j <= hi; j++) addJ(j);
      const rk = bpmRankOf.get(out[p]);
      if (rk != null) {
        const bLo = Math.max(0, rk - 52);
        const bHi = Math.min(bpmSorted.length - 1, rk + 52);
        for (let r = bLo; r <= bHi; r++) {
          const j = posOf.get(bpmSorted[r]);
          if (j != null) addJ(j);
        }
      }
      return cands;
    };

    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      for (let i = Math.max(1, loBound); i <= hiBound; i++) {
        if (i % 64 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        const u = out[i], prev = out[i - 1];
        const isTwin = !!(titles[u] && titles[u] === titles[prev]);
        const isArtAdj = hasArtistOverlap(artists[u], artists[prev]);
        const isArt2 = i >= 2 && hasArtistOverlap(artists[u], artists[out[i - 2]]);
        if (!isTwin && (sameArtist || (!isArtAdj && !isArt2))) continue;

        const maxCostSlip = isTwin ? 2.4 : (isArtAdj ? 2.1 : 1.75);
        const movePositions = [];
        if (i >= loBound && i <= hiBound) movePositions.push(i);
        if (i - 1 >= loBound && i - 1 <= hiBound) movePositions.push(i - 1);
        if (isArt2 && i - 2 >= loBound && i - 2 <= hiBound) movePositions.push(i - 2);

        let bestP = -1, bestJ = -1, bestGain = 0;
        for (const p of movePositions) {
          const cands = gatherCandidates(p);
          for (let ci = 0; ci < cands.length; ci++) {
            const j = cands[ci];
            const before = localStats(p, j);
            const tmp = out[p]; out[p] = out[j]; out[j] = tmp;
            const after = localStats(p, j);
            out[j] = out[p]; out[p] = tmp;
            if (after.badBpm > before.badBpm || after.offKey > before.offKey || after.half > before.half) continue;
            const repDrop = before.rep - after.rep;
            const costDelta = after.cost - before.cost;
            if (repDrop > 0.4 && costDelta <= maxCostSlip) {
              const gain = repDrop - costDelta;
              if (gain > bestGain) { bestGain = gain; bestP = p; bestJ = j; }
            }
          }
        }
        if (bestJ !== -1) {
          const u1 = out[bestP], u2 = out[bestJ];
          out[bestP] = u2; out[bestJ] = u1;
          posOf.set(u2, bestP); posOf.set(u1, bestJ);
          changed = true;
          continue;
        }
        // Fallback: 1-track relocation (Or-opt(1)) when a symmetric swap is over-constrained
        let bestMoveP = -1, bestMoveTo = -1, bestMoveGain = 0;
        for (const p of movePositions) {
          const trackU = out[p];
          const oldRep = repScore(p);
          if (oldRep <= 0) continue;
          const prevRem = p > 0 ? edgeInfo(out[p - 1], trackU) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
          const nextRem = p < len - 1 ? edgeInfo(trackU, out[p + 1]) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
          const bridgeAdd = (p > 0 && p < len - 1) ? edgeInfo(out[p - 1], out[p + 1]) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
          const cands = gatherCandidates(p);
          for (let ci = 0; ci < cands.length; ci++) {
            const ins = cands[ci];
            if (Math.abs(ins - p) <= 2) continue;
            const leftIdx = ins > 0 ? (ins - 1 === p ? p - 1 : ins - 1) : -1;
            const rightIdx = ins === p ? p + 1 : ins;
            if (leftIdx === p || rightIdx === p || rightIdx >= len) continue;
            let newRep = 0;
            for (const q of [leftIdx - 1, leftIdx, rightIdx, rightIdx + 1]) {
              if (q < 0 || q >= len || q === p) continue;
              const dist = (q === leftIdx || q === rightIdx) ? 1 : 2;
              newRep += pairRepVal(trackU, out[q], dist);
            }
            if (newRep >= oldRep - 0.4) continue;
            const splitRem = leftIdx >= 0 ? edgeInfo(out[leftIdx], out[rightIdx]) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
            const insLeft = leftIdx >= 0 ? edgeInfo(out[leftIdx], trackU) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
            const insRight = edgeInfo(trackU, out[rightIdx]);
            const badBpmDelta = (bridgeAdd.badBpm + insLeft.badBpm + insRight.badBpm) - (prevRem.badBpm + nextRem.badBpm + splitRem.badBpm);
            const offKeyDelta = (bridgeAdd.offKey + insLeft.offKey + insRight.offKey) - (prevRem.offKey + nextRem.offKey + splitRem.offKey);
            const halfDelta = (bridgeAdd.half + insLeft.half + insRight.half) - (prevRem.half + nextRem.half + splitRem.half);
            if (badBpmDelta > 0 || offKeyDelta > 0 || halfDelta > 0) continue;
            const costDelta = (bridgeAdd.cost + insLeft.cost + insRight.cost) - (prevRem.cost + nextRem.cost + splitRem.cost);
            if (costDelta <= maxCostSlip) {
              const gain = (oldRep - newRep) - costDelta;
              if (gain > bestMoveGain) { bestMoveGain = gain; bestMoveP = p; bestMoveTo = ins; }
            }
          }
        }
        if (bestMoveP !== -1) {
          const [moved] = out.splice(bestMoveP, 1);
          const targetIdx = bestMoveTo > bestMoveP ? bestMoveTo - 1 : bestMoveTo;
          out.splice(targetIdx, 0, moved);
          const loUp = Math.min(bestMoveP, targetIdx), hiUp = Math.max(bestMoveP, targetIdx);
          for (let k = loUp; k <= hiUp; k++) posOf.set(out[k], k);
          changed = true;
        }
      }
      if (!changed) break;
    }
    return out;
  }

  // Global sparse candidate-list local search for large (>450) playlists:
  // eliminates cross-bucket border suboptimality in O(m * k) time without an O(m^2) matrix.
  async function globalSparsePolish(tracks, arr, dna, weights, opts = {}) {
    const len = arr.length;
    if (len < 16) return arr;
    const pinEdgeCount = opts.pinEdgeCount || 0;
    const loBound = pinEdgeCount;
    const hiBound = len - 1 - pinEdgeCount;
    if (hiBound - loBound < 6) return arr;

    const out = arr.slice();
    const energies = tracks.map(dancefloorEnergy);
    const titles = tracks.map(baseTitle);
    const artists = tracks.map(trackArtistKeys);
    const vibeW = opts.groupByVibe ? 0.32 : 0;
    const vibes = vibeW > 0 ? tracks.map(classifyTrackVibe) : null;
    const rankById = opts.rankById || null;
    const targets = opts.targets || null;
    const arcW = (rankById && targets && opts.arcW > 0) ? opts.arcW : 0;

    const adj = await buildSparseNeighbors(tracks, out, dna, weights, 24, { groupByVibe: !!opts.groupByVibe });
    const posOf = new Map();
    for (let i = 0; i < len; i++) posOf.set(out[i], i);
    const globalAdj = new Map();
    for (let li = 0; li < len; li++) {
      globalAdj.set(out[li], adj[li].map(([, v]) => out[v]));
    }

    const pairRep = (u, v, dist) => {
      const w = dist === 1 ? 1.0 : 0.72;
      if (titles[u] && titles[u] === titles[v]) return 5.8 * w;
      if (hasArtistOverlap(artists[u], artists[v])) return 4.2 * w;
      return 0;
    };

    const arcCostAt = (u, pos) => {
      if (arcW <= 0) return 0;
      const r = rankById.get(u);
      if (r == null) return 0;
      const diff = Math.abs(r - targets[pos]);
      if (diff <= 0.12) return 0;
      const ex = diff - 0.12;
      return Math.min(0.95, arcW * (ex * ex * 3.5 + 0.45 * ex));
    };

    const edgeInfo = (u, v) => {
      const a = tracks[u], b = tracks[v];
      const ea = energies[u], eb = energies[v];
      const eDelta = (ea != null && eb != null) ? (eb - ea) : 0;
      const { pct, mult } = bpmDiffPct(a.bpm, b.bpm);
      const vc = vibeW > 0 ? vibeW * vibeClusterCost(vibes[u], vibes[v]) : 0;
      return {
        cost: transitionCost(a, b, eDelta, weights) + vc + pairRep(u, v, 1),
        badBpm: pct != null && pct > 0.06 ? 1 : 0,
        offKey: a.cam && b.cam && offWheel(a.cam, b.cam) ? 1 : 0,
        half: mult !== 1 ? 1 : 0,
      };
    };

    const d2RepAt = (p1, p2) => {
      let s = 0;
      const seen = new Set();
      for (const p of [p1, p2]) {
        for (const d of [-2, 2]) {
          const q = p + d;
          if (q < 0 || q >= len) continue;
          const a = p < q ? p : q, b = p < q ? q : p;
          const key = a * len + b;
          if (seen.has(key)) continue;
          seen.add(key);
          s += pairRep(out[a], out[b], 2);
        }
      }
      return s;
    };

    const swapEval = (p1, p2) => {
      const touched = new Set();
      for (const p of [p1, p2]) {
        if (p > 0) touched.add(p - 1);
        if (p < len - 1) touched.add(p);
      }
      let bC = d2RepAt(p1, p2) + arcCostAt(out[p1], p1) + arcCostAt(out[p2], p2);
      let bBpm = 0, bKey = 0, bHalf = 0;
      for (const e of touched) {
        const inf = edgeInfo(out[e], out[e + 1]);
        bC += inf.cost; bBpm += inf.badBpm; bKey += inf.offKey; bHalf += inf.half;
      }
      const tmp = out[p1]; out[p1] = out[p2]; out[p2] = tmp;
      let aC = d2RepAt(p1, p2) + arcCostAt(out[p1], p1) + arcCostAt(out[p2], p2);
      let aBpm = 0, aKey = 0, aHalf = 0;
      for (const e of touched) {
        const inf = edgeInfo(out[e], out[e + 1]);
        aC += inf.cost; aBpm += inf.badBpm; aKey += inf.offKey; aHalf += inf.half;
      }
      out[p2] = out[p1]; out[p1] = tmp;
      if (aBpm > bBpm || aKey > bKey || aHalf > bHalf) return 0;
      return aC - bC;
    };

    // Candidate-driven Or-opt(1): move track at `from` to right after `afterPos` (so new edge is out[afterPos] -> out[from])
    const relocateEval = (from, afterPos) => {
      if (from < loBound || from > hiBound || afterPos < loBound - 1 || afterPos >= hiBound) return 0;
      if (from === afterPos || from === afterPos + 1) return 0;
      const u = out[from];
      const prevRem = from > 0 ? edgeInfo(out[from - 1], u) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
      const nextRem = from < len - 1 ? edgeInfo(u, out[from + 1]) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
      const bridgeAdd = (from > 0 && from < len - 1) ? edgeInfo(out[from - 1], out[from + 1]) : { cost: 0, badBpm: 0, offKey: 0, half: 0 };
      const splitRem = edgeInfo(out[afterPos], out[afterPos + 1]);
      const insLeft = edgeInfo(out[afterPos], u);
      const insRight = edgeInfo(u, out[afterPos + 1]);

      const badBpmD = (bridgeAdd.badBpm + insLeft.badBpm + insRight.badBpm) - (prevRem.badBpm + nextRem.badBpm + splitRem.badBpm);
      const offKeyD = (bridgeAdd.offKey + insLeft.offKey + insRight.offKey) - (prevRem.offKey + nextRem.offKey + splitRem.offKey);
      const halfD = (bridgeAdd.half + insLeft.half + insRight.half) - (prevRem.half + nextRem.half + splitRem.half);
      if (badBpmD > 0 || offKeyD > 0 || halfD > 0) return 0;

      let d = (bridgeAdd.cost + insLeft.cost + insRight.cost) - (prevRem.cost + nextRem.cost + splitRem.cost);
      // Local d=2 repeat delta
      if (from >= 2) d -= pairRep(out[from - 2], u, 2);
      if (from + 2 < len) d -= pairRep(u, out[from + 2], 2);
      if (from > 0 && from + 2 < len) d += pairRep(out[from - 1], out[from + 2], 2);
      if (from >= 2 && from + 1 < len) d += pairRep(out[from - 2], out[from + 1], 2);
      if (afterPos >= 1) d += pairRep(out[afterPos - 1], u, 2) - pairRep(out[afterPos - 1], out[afterPos + 1], 2);
      if (afterPos + 2 < len) d += pairRep(u, out[afterPos + 2], 2) - pairRep(out[afterPos], out[afterPos + 2], 2);
      if (arcW > 0) {
        const newPos = from < afterPos ? afterPos : afterPos + 1;
        d += arcCostAt(u, newPos) - arcCostAt(u, from);
      }
      return d;
    };

    for (let pass = 0; pass < 2; pass++) {
      let improved = false;
      for (let i = Math.max(0, loBound - 1); i < hiBound; i++) {
        if (i && i % 128 === 0) await new Promise(resolve => setTimeout(resolve, 0));
        const curEdge = edgeInfo(out[i], out[i + 1]);
        if (curEdge.cost < 0.45 && curEdge.badBpm === 0 && curEdge.offKey === 0 && curEdge.half === 0) continue;
        const cands = globalAdj.get(out[i]);
        if (!cands) continue;
        let bestType = 0, bestJ = -1, bestDelta = -1e-4;
        for (let c = 0; c < cands.length; c++) {
          const j = posOf.get(cands[c]);
          if (j == null || j < loBound || j > hiBound || j === i || j === i + 1) continue;
          if (i + 1 >= loBound && i + 1 <= hiBound) {
            const ds = swapEval(i + 1, j);
            if (ds < bestDelta) { bestDelta = ds; bestJ = j; bestType = 1; }
          }
          const dr = relocateEval(j, i);
          if (dr < bestDelta) { bestDelta = dr; bestJ = j; bestType = 2; }
        }
        if (bestType === 1) {
          const u1 = out[i + 1], u2 = out[bestJ];
          out[i + 1] = u2; out[bestJ] = u1;
          posOf.set(u2, i + 1); posOf.set(u1, bestJ);
          improved = true;
        } else if (bestType === 2) {
          const [moved] = out.splice(bestJ, 1);
          const targetIdx = bestJ < i ? i : i + 1;
          out.splice(targetIdx, 0, moved);
          const loUp = Math.min(bestJ, targetIdx), hiUp = Math.max(bestJ, targetIdx);
          for (let k = loUp; k <= hiUp; k++) posOf.set(out[k], k);
          improved = true;
        }
      }
      if (!improved) break;
    }
    return out;
  }

  function isBetterMixReport(a, b) {
    if (a.fluidityScore !== b.fluidityScore) return a.fluidityScore > b.fluidityScore;
    const aHard = (a.badBpmJumps || 0) + (a.off || 0);
    const bHard = (b.badBpmJumps || 0) + (b.off || 0);
    if (aHard !== bHard) return aHard < bHard;
    if (a.badBpmJumps !== b.badBpmJumps) return a.badBpmJumps < b.badBpmJumps;
    if ((a.off || 0) !== (b.off || 0)) return (a.off || 0) < (b.off || 0);
    if (a.twins !== b.twins) return a.twins < b.twins;
    if (a.artistPingPongs !== b.artistPingPongs) return a.artistPingPongs < b.artistPingPongs;
    if (a.arcFit != null && b.arcFit != null && a.arcFit !== b.arcFit) return a.arcFit > b.arcFit;
    return a.totalTransitionCost < b.totalTransitionCost;
  }

  // A good mean score can hide a run of difficult transitions. Work backwards
  // so the final track gets the same checks as the opening. A swap must clear
  // the problem edge without moving a new vocal clash to another position.
  async function repairVocalRuns(tracks, order, weights, pin=0) {
    const out=order.slice();
    const artists=tracks.map(trackArtistKeys), energies=tracks.map(dancefloorEnergy);
    const clash=(u,v)=> {
      const a=tracks[u], b=tracks[v];
      if (boundaryVocal(a,"outro")==null || boundaryVocal(b,"intro")==null) return false;
      const delta=energies[u]!=null && energies[v]!=null ? energies[v]-energies[u] : 0;
      return vocalClashCost(a,b,a.cam && b.cam ? keyCost(a.cam,b.cam,{a,b,energyDelta:delta}) : 0)>=1.8;
    };
    const cost=(u,v)=>transitionCost(tracks[u],tracks[v],
      energies[u]!=null && energies[v]!=null ? energies[v]-energies[u] : 0,weights);
    const last=out.length-1;
    for(let i=last;i>=1;i--){
      if (i%128===0) await new Promise(resolve=>setTimeout(resolve,0));
      if (!clash(out[i-1],out[i])) continue;
      let best=null, bestGain=0;
      for(const p of [i,i-1]){
        // Keep the energy anchors intact as sets, but allow repairs within each end.
        const lo=p<pin ? 0 : p>last-pin ? last-pin+1 : pin;
        const hi=p<pin ? pin-1 : p>last-pin ? last : last-pin;
        for(let j=Math.max(lo,p-16);j<=Math.min(hi,p+16);j++){
          if (j===p || (energies[out[p]]!=null && energies[out[j]]!=null && Math.abs(energies[out[p]]-energies[out[j]])>0.15)) continue;
          const at=k=>out[k===p?j:k===j?p:k];
          if (clash(at(i-1),at(i))) continue;
          let gain=0, valid=true;
          for(const k of new Set([p-1,p,j-1,j])){
            if(k<0 || k>=last) continue;
            const u=at(k), v=at(k+1), a=tracks[u], b=tracks[v];
            if ((clash(u,v) && !clash(out[k],out[k+1])) || offWheel(a.cam,b.cam) ||
                !validBpm(a.bpm) || !validBpm(b.bpm) || bpmDiffPct(a.bpm,b.bpm).pct>0.06 ||
                (baseTitle(a) && baseTitle(a)===baseTitle(b))) {valid=false;break;}
            gain+=cost(out[k],out[k+1])-cost(u,v);
          }
          if (!valid || gain<=bestGain) continue;
          for(const k of [p,j]) for(const d of [-2,-1,1,2]) {
            if(k+d>=0 && k+d<=last && hasArtistOverlap(artists[at(k)],artists[at(k+d)]) &&
                !hasArtistOverlap(artists[out[k]],artists[out[k+d]])) valid=false;
          }
          if(valid){best=[p,j];bestGain=gain;}
        }
      }
      if(best){const [p,j]=best; [out[p],out[j]]=[out[j],out[p]];}
    }
    return out;
  }

  // Public optimizer: enforces strict quarantine of unmixable tracks at the end
  // and scales seamlessly from small (<=50) to huge (500-5,000+) playlists via
  // sparse k-NN + BPM-corridor-first partitioning + Portal Boundary Stitching + POPMUSIC overlapping windows.
  async function order(tracks, opts = {}) {
    const n = tracks.length;
    const mixIndices = [];
    const unmixIndices = [];
    for (let i = 0; i < n; i++) {
      const t = tracks[i];
      const isMixable = t.mixable !== false && (t.speechiness == null || t.speechiness <= 0.66);
      (isMixable ? mixIndices : unmixIndices).push(i);
    }

    const m = mixIndices.length;
    if (m < 3) return mixIndices.concat(unmixIndices);

    const { preset = "auto", seed = 1 } = opts;
    const mixTracks = mixIndices.map((i) => tracks[i]);
    const dna = opts.dna || analyzePlaylist(mixTracks);
    const weights = PROFILE_WEIGHTS[dna.mixProfile] || PROFILE_WEIGHTS.balanced;

    const refine = async (ids,pin=0) => {
      const spaced = await repairArtistCollisions(tracks,ids,dna,weights,{pinEdgeCount:pin});
      return repairVocalRuns(tracks,spaced,weights,pin);
    };
    const MAX_SECTION = 450;
    if (m <= MAX_SECTION) {
      const local = await orderSection(mixTracks, { ...opts, dna });
      let out = await refine(local.map(li => mixIndices[li]));
      if (preset === "auto") {
        const candFull = out.concat(unmixIndices);
        const inputFull = mixIndices.concat(unmixIndices);
        const candRep = check(tracks, candFull, { dna });
        const inputRep = check(tracks, inputFull, { dna });
        if (!isBetterMixReport(candRep, inputRep)) {
          const polishSteps = opts.steps != null ? Math.min(12000, opts.steps) : Math.min(25000, m * 250);
          const polishedLocal = await orderSection(mixTracks, {
            ...opts,
            dna,
            steps: polishSteps,
            initOrder: Array.from({ length: m }, (_, i) => i),
            seed: seed + 997,
          });
          const polishedOut = await refine(polishedLocal.map(li => mixIndices[li]));
          const polishedFull = polishedOut.concat(unmixIndices);
          const polishedRep = check(tracks, polishedFull, { dna });
          let bestFull = isBetterMixReport(candRep, inputRep) ? candFull : inputFull;
          let bestRep = isBetterMixReport(candRep, inputRep) ? candRep : inputRep;
          if (isBetterMixReport(polishedRep, bestRep)) bestFull = polishedFull;
          return bestFull;
        }
      }
      return out.concat(unmixIndices);
    }

    const autoResolved = dna.recommendedPreset === "journey" ? "auto" : dna.recommendedPreset;
    const effectivePreset = preset === "auto" ? autoResolved : preset;
    const anchorEnds = (preset === "peak" || preset === "chill") && mixTracks.filter(t => dancefloorEnergy(t) != null).length >= 3;
    const numSec = Math.ceil(m / 220) + (anchorEnds ? 2 : 0);
    const secTargets = Array.from({ length: numSec }, (_, s) => target((s + 0.5) / numSec, m, effectivePreset));

    const buckets = Array.from({ length: numSec }, () => []);

    // Allocate tracks to positions on the full energy curve, then optimize
    // transitions within each section using global ranks and global targets.
    const ranks = energyRank(mixTracks);
    const rankById = new Map(mixIndices.map((id, i) => [id, ranks[i]]));
    const globalArc = preset !== "auto" && ranks.filter(num).length >= 3;
    const targets = mixIndices.map((_, i) => target(i / (m - 1), m, effectivePreset));
    const hasRanks = ranks.filter(num).length >= 3;
    let anchorPin = 0;
    if (globalArc) {
      // A narrow target (Chill) should distribute the extremes across the
      // set instead of stretching a tiny oscillation into a full energy ramp.
      const slots = targets.map((_, i) => i);
      if (preset === "chill") slots.sort((a,b) => (a % 12) - (b % 12) || a - b);
      else slots.sort((a, b) => targets[a] - targets[b]);
      const sorted = mixIndices.filter(id => rankById.get(id) != null).sort((a, b) => rankById.get(a) - rankById.get(b));
      const unknown = mixIndices.filter(id => rankById.get(id) == null);
      // Peak and Chill have many more low-energy tracks than low-energy
      // slots. Give the opening and closing their own short sections.
      const cap = anchorEnds ? Math.min(48, Math.floor(sorted.length / 6)) : 0;
      anchorPin = cap;
      if (cap) {
        for (const [bucket, aim] of [[buckets[0], targets[0]], [buckets[numSec - 1], targets[m - 1]]]) {
          const start = clip(Math.round(aim * sorted.length - cap / 2), 0, sorted.length - cap);
          bucket.push(...sorted.splice(start, cap));
        }
      }
      const middle = slots.filter(pos => pos >= cap && pos < m - cap);
      let k = 0, u = 0;
      for (let i = 0; i < middle.length; i++) {
        const id = Math.floor((i + 1) * unknown.length / middle.length) > u ? unknown[u++] : sorted[k++];
        const section = Math.floor((middle[i] - cap) * (numSec - (cap ? 2 : 0)) / middle.length);
        buckets[section + (cap ? 1 : 0)].push(id);
      }
    } else if (effectivePreset === "warmup" || effectivePreset === "cooldown") {
      // Explicit monotonic energy arcs: allocate by global energy while preserving BPM locality inside each bucket
      const secOrderByEnergy = Array.from({ length: numSec }, (_, s) => s)
        .sort((a, b) => secTargets[a] - secTargets[b]);
      const measured = [];
      const unmeasured = [];
      for (const idx of mixIndices) {
        const e = dancefloorEnergy(tracks[idx]);
        if (e != null) measured.push([e, idx]);
        else unmeasured.push(idx);
      }
      measured.sort((a, b) => a[0] - b[0]);
      const baseSize = Math.floor(measured.length / numSec);
      const rem = measured.length % numSec;
      let cursor = 0;
      for (let k = 0; k < numSec; k++) {
        const s = secOrderByEnergy[k];
        const take = baseSize + (k < rem ? 1 : 0);
        for (let j = 0; j < take; j++) buckets[s].push(measured[cursor++][1]);
      }
      for (let i = 0; i < unmeasured.length; i++) buckets[i % numSec].push(unmeasured[i]);
    } else {
      // Contiguous raw-BPM corridor slices with soft vibe & groove tie-breaking (prevents orphan cliffs)
      const localToGlobal = mixIndices;
      const localVibeObjs = opts.groupByVibe ? localToGlobal.map((gi) => classifyTrackVibe(tracks[gi])) : null;
      const laneRank = { beatless: 0, live_organic: 1, urban_rhythmic: 2, pop_club: 3, club_quantized: 4, bass_fast: 5 };
      const vibeOrder = { chill: 0, acoustic: 1, rnb: 2, hiphop: 3, latin: 4, pop: 5, rock: 6, house: 7, techno: 8, dnb: 9 };
      const sortedLocal = Array.from({ length: m }, (_, li) => li).sort((a, b) => {
        const ta = tracks[localToGlobal[a]], tb = tracks[localToGlobal[b]];
        const fa = validBpm(ta.bpm) ? ta.bpm : 110;
        const fb = validBpm(tb.bpm) ? tb.bpm : 110;
        if (Math.abs(fa - fb) > 2.5) return fa - fb;
        if (localVibeObjs) {
          const va = vibeOrder[localVibeObjs[a]?.top || "pop"] ?? 5;
          const vb = vibeOrder[localVibeObjs[b]?.top || "pop"] ?? 5;
          if (va !== vb) return va - vb;
        }
        const ga = laneRank[grooveFamily(ta)] ?? 3, gb = laneRank[grooveFamily(tb)] ?? 3;
        if (ga !== gb) return ga - gb;
        return fa - fb;
      });
      const rawBuckets = [];
      const baseSz = Math.floor(m / numSec);
      const remSz = m % numSec;
      let cursor = 0;
      for (let s = 0; s < numSec; s++) {
        const take = baseSz + (s < remSz ? 1 : 0);
        const bkt = [];
        for (let j = 0; j < take && cursor < m; j++) bkt.push(localToGlobal[sortedLocal[cursor++]]);
        if (bkt.length) rawBuckets.push(bkt);
      }
      // Chain sections from lowest-energy start by best bridge-pair transition cost (avoids BPM cliffs between buckets)
      const bktE = rawBuckets.map((arr) => percentile(arr.map((i) => dancefloorEnergy(tracks[i]) ?? 0.5), 0.5));
      let startB = 0;
      for (let b = 1; b < rawBuckets.length; b++) if (bktE[b] < bktE[startB]) startB = b;
      const bridgeCost = (arrA, arrB) => {
        const stepA = Math.max(1, Math.floor(arrA.length / 14));
        const stepB = Math.max(1, Math.floor(arrB.length / 14));
        let best = Infinity;
        for (let ia = 0; ia < arrA.length; ia += stepA) {
          const ta = tracks[arrA[ia]], ea = dancefloorEnergy(ta);
          for (let ib = 0; ib < arrB.length; ib += stepB) {
            const tb = tracks[arrB[ib]], eb = dancefloorEnergy(tb);
            const c = transitionCost(ta, tb, (ea != null && eb != null) ? (eb - ea) : 0, weights);
            if (c < best) best = c;
          }
        }
        return best;
      };
      const usedB = new Uint8Array(rawBuckets.length);
      const chained = [rawBuckets[startB]];
      usedB[startB] = 1;
      let prevB = startB;
      while (chained.length < rawBuckets.length) {
        let nextB = -1, bestD = Infinity;
        for (let b = 0; b < rawBuckets.length; b++) {
          if (usedB[b]) continue;
          const d = bridgeCost(rawBuckets[prevB], rawBuckets[b]) + 0.25 * Math.abs(bktE[b] - bktE[prevB]);
          if (d < bestD) { bestD = d; nextB = b; }
        }
        usedB[nextB] = 1;
        chained.push(rawBuckets[nextB]);
        prevB = nextB;
      }
      for (let s = 0; s < chained.length; s++) buckets[s] = chained[s];
    }

    // Optimize each section with Portal Boundary Stitching (pick best entry portal from previous section's exit)
    let out = [];
    const seamPositions = [];
    for (let s = 0; s < numSec; s++) {
      const ids = buckets[s];
      if (!ids || ids.length === 0) continue;
      if (out.length > 0) seamPositions.push(out.length);
      if (ids.length < 3) {
        out.push(...ids);
      } else {
        let startLocal = null;
        if (out.length > 0) {
          const prevTrack = tracks[out[out.length - 1]];
          const prevE = dancefloorEnergy(prevTrack);
          let bestLi = 0, bestC = Infinity;
          for (let li = 0; li < ids.length; li++) {
            const cand = tracks[ids[li]];
            const ce = dancefloorEnergy(cand);
            const eDelta = (prevE != null && ce != null) ? (ce - prevE) : 0;
            const c = transitionCost(prevTrack, cand, eDelta, weights);
            if (c < bestC) { bestC = c; bestLi = li; }
          }
          startLocal = bestLi;
        }
        const sub = ids.map((i) => tracks[i]);
        const perSecSteps = opts.steps != null
          ? Math.max(50, Math.floor(opts.steps / numSec))
          : Math.max(35000, Math.min(95000, ids.length * 480));
        let secPreset = "chill";
        if (effectivePreset === "warmup" || effectivePreset === "cooldown") {
          secPreset = effectivePreset;
        } else {
          const prevT = s > 0 ? secTargets[s - 1] : secTargets[s];
          const nextT = s < numSec - 1 ? secTargets[s + 1] : secTargets[s];
          const slope = nextT - prevT;
          if (slope > 0.08) secPreset = "warmup";
          else if (slope < -0.08) secPreset = "cooldown";
        }
        const local = await orderSection(sub, {
          ...opts,
          dna,
          steps: perSecSteps,
          preset: globalArc ? preset : secPreset,
          sectionArc: hasRanks ? {
            ranks: ids.map(id => rankById.get(id)),
            targets: targets.slice(out.length, out.length + ids.length),
          } : null,
          seed: seed + s * 31,
          startNode: startLocal,
        });
        out.push(...local.map((li) => ids[li]));
      }
    }

    // POPMUSIC overlapping sliding-window optimization:
    // 1) Polish +-28-track windows centered on EVERY section seam (dissolves boundary jumps)
    const popSteps = opts.steps != null ? Math.min(3000, Math.max(50, Math.floor(opts.steps / 4))) : 7500;
    const halfWin = 28;
    for (let k = 0; k < seamPositions.length; k++) {
      const seam = seamPositions[k];
      const lo = Math.max(0, seam - halfWin);
      const hi = Math.min(out.length - 1, seam + halfWin);
      if (hi - lo + 1 < 6) continue;
      const winIds = out.slice(lo, hi + 1);
      const winTracks = winIds.map((i) => tracks[i]);
      const local = await orderSection(winTracks, {
        ...opts,
        dna,
        steps: popSteps,
        pinEnds: true,
        skipArc: !hasRanks,
        sectionArc: hasRanks ? {
          ranks: winIds.map(id => rankById.get(id)),
          targets: targets.slice(lo, hi + 1),
        } : null,
        seed: seed + 701 + k * 17,
      });
      for (let p = 0; p < local.length; p++) out[lo + p] = winIds[local[p]];
    }

    // 2) Strided POPMUSIC sweep over the worst remaining high-cost windows
    async function polishWorstWindows(seq, maxWins, stepBudget, seedBase) {
      const copy = seq.slice();
      const winSize = 48;
      const stride = 32;
      const winScores = [];
      const minLo = anchorPin;
      const maxLo = copy.length - anchorPin - winSize;
      for (let lo = minLo; lo <= maxLo; lo = Math.min(maxLo, lo + stride)) {
        let sum = 0;
        for (let p = lo; p < lo + winSize - 1; p++) {
          const a = tracks[copy[p]], b = tracks[copy[p + 1]];
          const ea = dancefloorEnergy(a), eb = dancefloorEnergy(b);
          sum += transitionCost(a, b, (ea != null && eb != null) ? (eb - ea) : 0, weights);
        }
        winScores.push([sum, lo]);
        if (lo === maxLo) break;
      }
      winScores.sort((a, b) => b[0] - a[0]);
      const count = Math.min(maxWins, winScores.length);
      for (let wIdx = 0; wIdx < count; wIdx++) {
        const lo = winScores[wIdx][1];
        const winIds = copy.slice(lo, lo + winSize);
        const winTracks = winIds.map((i) => tracks[i]);
        const local = await orderSection(winTracks, {
          ...opts,
          dna,
          steps: stepBudget,
          pinEnds: true,
          skipArc: !hasRanks,
          sectionArc: hasRanks ? {
            ranks: winIds.map(id => rankById.get(id)),
            targets: targets.slice(lo, lo + winSize),
          } : null,
          seed: seedBase + wIdx * 29,
        });
        for (let p = 0; p < local.length; p++) copy[lo + p] = winIds[local[p]];
      }
      return copy;
    }

    if (out.length >= 60 && popSteps >= 500) {
      out = await polishWorstWindows(out, 10, Math.floor(popSteps * 0.8), seed + 1301);
    }
    const polishedOrder = await globalSparsePolish(tracks, out, dna, weights, {
      ...opts,
      pinEdgeCount: anchorPin,
      rankById: hasRanks ? rankById : null,
      targets: hasRanks ? targets : null,
      arcW: globalArc ? 0.85 : (hasRanks ? 0.45 : 0),
    });
    const arcError = list => list.reduce((sum, id, pos) => {
      const r = rankById.get(id);
      if (r == null) return sum;
      const diff = r - targets[pos];
      return sum + diff * diff;
    }, 0);
    const endMean = (list, start, count) => {
      let s = 0, c = 0;
      for (let i = start; i < start + count && i < list.length; i++) {
        const r = rankById.get(list[i]);
        if (r != null) { s += r; c++; }
      }
      return c ? s / c : 0.5;
    };
    const endGuardOk = !anchorEnds || anchorPin <= 0 || (
      Math.abs(endMean(polishedOrder, 0, anchorPin) - targets[0]) <= Math.abs(endMean(out, 0, anchorPin) - targets[0]) + 0.02 &&
      Math.abs(endMean(polishedOrder, m - anchorPin, anchorPin) - targets[m - 1]) <= Math.abs(endMean(out, m - anchorPin, anchorPin) - targets[m - 1]) + 0.02
    );
    if ((!globalArc || arcError(polishedOrder) <= arcError(out) + 0.005 * m) && endGuardOk) out = polishedOrder;
    out = await refine(out, anchorPin);

    // No-regression safeguard for Automatic mode: never degrade an already well-ordered playlist
    if (preset === "auto") {
      const candFull = out.concat(unmixIndices);
      const inputFull = mixIndices.concat(unmixIndices);
      const candRep = check(tracks, candFull, { dna });
      const inputRep = check(tracks, inputFull, { dna });
      if (!isBetterMixReport(candRep, inputRep)) {
        let polished = mixIndices.slice();
        if (polished.length >= 60 && popSteps >= 500) {
          polished = await polishWorstWindows(polished, 8, Math.floor(popSteps * 0.7), seed + 2111);
        }
        polished = await refine(polished);
        const polishedFull = polished.concat(unmixIndices);
        const polishedRep = check(tracks, polishedFull, { dna });
        let bestFull = isBetterMixReport(candRep, inputRep) ? candFull : inputFull;
        let bestRep = isBetterMixReport(candRep, inputRep) ? candRep : inputRep;
        if (isBetterMixReport(polishedRep, bestRep)) bestFull = polishedFull;
        return bestFull;
      }
    }

    return out.concat(unmixIndices);
  }

  // --- 10. Diagnostics & Dual-Calibrated Fluidity Metrics ---

  // Fade markers suggest room for overlap, not downbeats or detected phrases.
  // Convert each side at its own tempo. Assume 4 beats per bar when unspecified.
  function estimatedBars(t, seconds) {
    if (!validBpm(t.bpm) || !num(seconds)) return Infinity;
    const beats = Number.isInteger(t.timeSignature) && t.timeSignature > 0 ? t.timeSignature : 4;
    return Math.max(0, seconds) * t.bpm / (60 * beats);
  }

  function suggestSpotifyTransition(a, b) {
    const cut = reason => ({ preset: "Cut", bars: 0, beatmatch: false, manual: true, reason });
    if (a.mixable === false || b.mixable === false || a.speechiness > 0.66 || b.speechiness > 0.66)
      return cut("speech or unmixable track");
    const advice = transitionStyle(a, b);
    const tail = num(a.cueFadeOut) && a.cueFadeOut >= 0 && a.durationMs > 0
      ? a.durationMs / 1000 - a.cueFadeOut : null;
    const intro = num(b.cueFadeIn) && b.cueFadeIn >= 0 ? b.cueFadeIn : null;
    const room = Math.min(estimatedBars(a, tail), estimatedBars(b, intro));
    if (room < 2) return cut("short cue window");
    if (advice.bars >= 8 && (tail == null || intro == null)) {
      advice.manual = true;
      advice.reason = "verify intro and outro by ear";
    }
    if (room < advice.bars) {
      advice.bars = [8, 4, 2].find(n => n <= room);
      advice.manual = true;
      advice.reason = "short cue window";
    }
    return advice;
  }

  function transitionStyle(a, b) {
    if (!validBpm(a.bpm) || !validBpm(b.bpm))
      return { preset: "Fade", bars: 2, beatmatch: false, manual: true, reason: "tempo unavailable" };
    const fa = grooveFamily(a), fb = grooveFamily(b);
    const { pct } = bpmDiffPct(a.bpm, b.bpm);
    const ea = dancefloorEnergy(a), eb = dancefloorEnergy(b);
    const eDelta = (ea != null && eb != null) ? (eb - ea) : 0;
    const kC = keyCost(a.cam, b.cam, { a, b, energyDelta: eDelta });
    const vClash = vocalClashCost(a, b, a.cam && b.cam ? kC : 0);
    const mud = densityMudCost(a, b);
    const rC = rhythmCost(a, b);
    const maxBpm = Math.max(validBpm(a.bpm) ? a.bpm : 0, validBpm(b.bpm) ? b.bpm : 0);
    const can16 = maxBpm > 110;
    const meterClash = !!(num(a.timeSignature) && a.timeSignature > 0 && num(b.timeSignature) && b.timeSignature > 0 && a.timeSignature !== b.timeSignature);

    if (fa === "beatless" || fb === "beatless") {
      return { preset: "Melt", bars: 4, beatmatch: false, manual: false, reason: "ambient melt" };
    }
    if (meterClash || (pct != null && pct > 0.10)) {
      return { preset: "Smooth Crossfade", bars: 2, beatmatch: false, manual: true, reason: meterClash ? "meter change" : "tempo >10%" };
    }
    if (bpmDiffPct(a.bpm, b.bpm).mult !== 1)
      return { preset: "Fade", bars: 2, beatmatch: false, manual: true, reason: "check half/double-time pulse" };
    if (fa === "live_organic" || fb === "live_organic" || rC >= 1.2) {
      return { preset: "Smooth Crossfade", bars: 2, beatmatch: false, manual: true, reason: "live drums / grid drift" };
    }
    const maxSp = Math.max(num(a.speechiness) ? a.speechiness : 0, num(b.speechiness) ? b.speechiness : 0);
    const rapCut = (fa === "urban_rhythmic" || fb === "urban_rhythmic") && maxSp >= 0.26;
    if (rapCut || vClash >= 1.8 || (offWheel(a.cam, b.cam) && vClash >= 0.8)) {
      return { preset: "Slam", bars: 2, beatmatch: pct == null || pct <= 0.08, manual: true, reason: "avoid vocal clash" };
    }
    if (!a.cam || !b.cam || keyCost(a.cam, b.cam) > 0.14)
      return { preset: "Fade", bars: 2, beatmatch: pct <= 0.04, manual: true,
        reason: !a.cam || !b.cam ? "key unavailable" : "check harmony by ear" };
    const minRunway = Math.min(outroRunway(a), introRunway(b));
    if ((pct == null || pct <= 0.04) && !offWheel(a.cam, b.cam) && vClash < 0.6 && mud < 0.45 && minRunway >= 0.62) {
      return {
        preset: "Blend",
        bars: can16 && minRunway >= 0.72 ? 16 : 8,
        beatmatch: true,
        manual: false,
        reason: "clean extended blend",
      };
    }
    if (eDelta > 0.06 && (pct == null || pct <= 0.06)) {
      return { preset: "Rise", bars: can16 && minRunway >= 0.5 ? 8 : 4, beatmatch: true, manual: false, reason: "energy lift" };
    }
    if (eDelta < -0.06 && (pct == null || pct <= 0.06)) {
      return { preset: "Wave", bars: can16 && minRunway >= 0.5 ? 8 : 4, beatmatch: true, manual: false, reason: "cooldown sweep" };
    }
    if (vClash >= 0.85 || mud >= 0.75) {
      return { preset: "Fade", bars: 4, beatmatch: pct == null || pct <= 0.06, manual: offWheel(a.cam, b.cam) || mud >= 1.1, reason: "dense vocal/mix boundary" };
    }
    return {
      preset: "Fade",
      bars: can16 && minRunway >= 0.5 ? 8 : 4,
      beatmatch: pct == null || pct <= 0.08,
      manual: false,
      reason: "balanced crossfade",
    };
  }

  // Overlap fraction alpha in [0.18, 1.0] for the planned transition type (short cuts overlap far less than long blends).
  function overlapAlpha(advice) {
    if (!advice) return 0.65;
    if (advice.bars === 0) return 0;
    if (advice.preset === "Slam") return 0.18;
    if (advice.preset === "Smooth Crossfade") return 0.22;
    if (advice.preset === "Melt") return 0.35;
    if (advice.preset === "Fade") return advice.bars <= 4 ? 0.50 : 0.70;
    if (advice.preset === "Rise" || advice.preset === "Wave") return 0.78;
    return advice.bars <= 4 ? 0.5 : 1.0; // Blend
  }

  function analyzeTransitions(tracks, o) {
    const plan = [];
    for (let i = 1; i < o.length; i++) {
      const a = tracks[o[i - 1]], b = tracks[o[i]];
      plan.push({
        index: i,
        from: a.title || "Untitled",
        to: b.title || "Untitled",
        ...suggestSpotifyTransition(a, b),
      });
    }
    return plan;
  }

  // Perceptual transition friction with human-noticeable deadbands:
  // A genuinely beatmatched, harmonically compatible, groove-matched transition scores 0.0 friction
  // (so a truly seamless set can reach 98-100/100), while real BPM cliffs, off-wheel clashes, live-drum
  // drift, and vocal/timbre shocks still carry full penalties. Also prevents v1 audio-features load
  // from causing a false 99 -> 79 cliff on clean mixes.
  function perceptualEdgeCost(a, b, eDelta, dna) {
    const kC = keyCost(a.cam, b.cam, { a, b, energyDelta: eDelta });
    const knownKeyC = a.cam && b.cam ? kC : 0;
    const vClash = vocalClashCost(a, b, knownKeyC);
    const mud = densityMudCost(a, b);
    const rC = rhythmCost(a, b);
    const cPhrase = phrasingCost(a, b);
    const cVibe = vibeCost(a, b);
    const cStep = Math.abs(eDelta) > 0.22 ? 1.2 * (Math.abs(eDelta) - 0.22) : 0;

    const advice = suggestSpotifyTransition(a, b);
    // Suggested cuts are not applied by this extension. Do not erase
    // overlap risk just because we can recommend a manual workaround.
    const alpha = Math.max(0.5, overlapAlpha(advice));

    // Estimate the stress of a tempo change independently of Spotify playback.
    // Half/double-time bridges carry moderate perceptual friction (0.55 compat / 1.45 incompat)
    // separate from the optimizer's stricter halfPenalty so 1-2 pocket bridges don't crater scores.
    let fBpm = 0.15;
    if (validBpm(a.bpm) && validBpm(b.bpm)) {
      const { pct, mult } = bpmDiffPct(a.bpm, b.bpm);
      const fa = grooveFamily(a), fb = grooveFamily(b);
      const minQ = Math.min(gridStability(a), gridStability(b));
      let pCurve = 0;
      if (pct <= 0.025) {
        pCurve = 0;
      } else if (pct <= 0.04) {
        const u = (pct - 0.025) / 0.015;
        pCurve = 0.16 * u * u;
      } else if (pct <= 0.06) {
        const u = (pct - 0.04) / 0.02;
        pCurve = 0.16 + 0.49 * (0.45 * u + 0.55 * u * u);
      } else if (pct <= 0.10) {
        const u = (pct - 0.06) / 0.04;
        pCurve = 0.65 + 1.50 * (0.35 * u + 0.65 * u * u);
      } else {
        pCurve = Math.min(3.6, 2.15 + 12.0 * (pct - 0.10));
      }
      let pHalf = 0;
      if (mult !== 1) {
        const compatHalf = (fa === fb) ||
          (fa === "urban_rhythmic" && fb === "bass_fast") || (fa === "bass_fast" && fb === "urban_rhythmic") ||
          (fa === "club_quantized" && fb === "bass_fast") || (fa === "bass_fast" && fb === "club_quantized") ||
          (((fa === "pop_club" && fb === "bass_fast") || (fa === "bass_fast" && fb === "pop_club")) && minQ >= 0.60) ||
          (((fa === "urban_rhythmic" && fb === "pop_club") || (fa === "pop_club" && fb === "urban_rhythmic")) && minQ >= 0.55);
        pHalf = compatHalf ? 0.55 : 1.45;
      }
      const pMeter = (num(a.timeSignature) && a.timeSignature > 0 && num(b.timeSignature) && b.timeSignature > 0 && a.timeSignature !== b.timeSignature) ? 1.6 : 0;
      fBpm = (fa === "beatless" || fb === "beatless")
        ? 0.25 * pCurve + pMeter
        : Math.min(3.6, pCurve + pHalf + pMeter);
    }

    // Core 4 Camelot moves (<= 0.14) = 0 friction; smooth DJ modulations (<= 0.46) = light friction;
    // off-wheel clashes (>= 2.0) keep full harmonic penalty.
    const keyAtten = alpha <= 0.25 ? 0.50 : (0.60 + 0.40 * alpha);
    let fKey = 0.10;
    if (a.cam && b.cam) {
      if (kC <= 0.14) fKey = 0;
      else if (kC <= 0.46) fKey = 0.35 * (kC - 0.14) * keyAtten;
      else fKey = (0.112 + (kC - 0.46)) * keyAtten;
    }

    const fRhythm = 0.35 * Math.max(0, rC - 0.45);
    const vibeScale = dna.mixProfile === "open_format" ? 0.16
      : (dna.mixProfile === "groove_cut" || dna.mixProfile === "pop_vocal") ? 0.20 : 0.25;
    const fVibe = vibeScale * Math.max(0, cVibe - 0.85);
    const fVocal = knownKeyC >= 1.0
      ? alpha * 0.35 * vClash
      : alpha * (num(a.vocalActivity) && num(b.vocalActivity)
          ? 0.32 * Math.max(0, vClash - 1.4)
          : 0.08 * Math.max(0, vClash - 1.8));
    const fBoundary = knownKeyC >= 1.0
      ? alpha * 0.22 * Math.max(0, mud + cPhrase - 0.70)
      : alpha * 0.06 * Math.max(0, mud + cPhrase - 1.40);

    return {
      kC, vClash, mud, rC, cVibe,
      edgeCost: fBpm + fKey + fRhythm + fVibe + 0.55 * cStep + fVocal + fBoundary,
    };
  }

  function check(tracks, o, opts = {}) {
    let basicPairs = 0, measuredPairs = 0, cuePairs = 0;
    let off = 0, keyPairs = 0, twins = 0, badBpmJumps = 0, artistPingPongs = 0, artistPairs = 0;
    let vocalClashes = 0, muddyTransitions = 0, driftClashes = 0;
    let bpmPctSum = 0, bpmPctCount = 0, maxBpmDiffPct = 0;
    let energyStepSum = 0, energyStepCount = 0;
    let vibeSum = 0, totalTransitionCost = 0, fluidityCostSum = 0, clunkers = 0;

    const dna = opts.dna || analyzePlaylist(tracks);
    const weights = PROFILE_WEIGHTS[dna.mixProfile] || PROFILE_WEIGHTS.balanced;
    const artistLists = tracks.map(trackArtistKeys);
    const energies = tracks.map(dancefloorEnergy);
    const edgeQualities = [];

    for (let i = 1; i < o.length; i++) {
      const a = tracks[o[i - 1]], b = tracks[o[i]];
      const ea = energies[o[i - 1]], eb = energies[o[i]];
      const eDelta = (ea != null && eb != null) ? (eb - ea) : 0;
      if (a.cam && b.cam) {
        keyPairs++;
        if (offWheel(a.cam, b.cam)) off++;
        if (keyCost(a.cam, b.cam) <= 0.14) basicPairs++;
        if (validBpm(a.bpm) && validBpm(b.bpm)) measuredPairs++;
      }
      if (num(a.cueFadeOut) && a.durationMs > 0 && num(b.cueFadeIn)) cuePairs++;
      if (baseTitle(a) && baseTitle(a) === baseTitle(b)) twins++;

      const { pct } = bpmDiffPct(a.bpm, b.bpm);
      if (pct != null) {
        bpmPctSum += pct;
        bpmPctCount++;
        if (pct > maxBpmDiffPct) maxBpmDiffPct = pct;
        if (pct > 0.06) badBpmJumps++;
      }

      if (ea != null && eb != null) {
        energyStepSum += Math.abs(eDelta);
        energyStepCount++;
      }

      const pe = perceptualEdgeCost(a, b, eDelta, dna);
      if (pe.vClash >= 1.8) vocalClashes++;
      if (pe.mud >= 0.75) muddyTransitions++;
      if (pe.rC >= 1.2) driftClashes++;
      if (pe.edgeCost > 1.6) clunkers++;

      vibeSum += pe.cVibe;
      totalTransitionCost += transitionCost(a, b, eDelta, weights);
      fluidityCostSum += pe.edgeCost;
      edgeQualities.push(Math.exp(-pe.edgeCost / 2.2));

      const hasA = artistLists[o[i - 1]].length > 0;
      const hasB = artistLists[o[i]].length > 0;
      if (hasA && hasB) artistPairs++;
      if (hasArtistOverlap(artistLists[o[i - 1]], artistLists[o[i]])) artistPingPongs++;
      else if (i >= 2 && hasArtistOverlap(artistLists[o[i - 2]], artistLists[o[i]])) artistPingPongs++;
    }

    const edges = Math.max(1, o.length - 1);
    const avgFluidityCost = fluidityCostSum / edges;
    const meanQ = edgeQualities.length ? edgeQualities.reduce((s, v) => s + v, 0) / edgeQualities.length : 1;
    const clunkerRate = clunkers / edges;
    const qAbs = meanQ * (1 - 0.22 * clunkerRate);

    // Dual-calibrated Fluidity Score: combines clunker-aware absolute quality (Q_abs)
    // with diversity-gated ordering efficiency (E_order) relative to a strictly
    // permutation-invariant canonical baseline (so Preview "After" === re-opened "Before").
    let fluidityNorm = qAbs;
    if (o.length >= 6) {
      const m = o.length;
      const sigs = o.map((idx) => {
        const t = tracks[idx];
        return t.uri || `${t.title || ""}|${(t.artists || []).join(",")}|${t.bpm ?? ""}|${t.energy ?? ""}|${t.cam ? camStr(t.cam) : ""}`;
      });
      const canon = Array.from({ length: m }, (_, k) => k)
        .sort((a, b) => (sigs[a] < sigs[b] ? -1 : sigs[a] > sigs[b] ? 1 : 0))
        .map((k) => o[k]);

      const sampleCount = Math.min(m - 1, 18);
      let randSum = 0, randSqSum = 0, randN = 0, lbSum = 0;
      const stride = m > 1 ? Math.max(1, Math.floor(m / sampleCount)) : 1;
      for (let u = 0; u < m; u++) {
        const tu = tracks[canon[u]];
        const eu = energies[canon[u]];
        let bestU = Infinity;
        for (let s = 1; s <= sampleCount; s++) {
          const v = (u + s * stride + ((u * 7 + s * 13) % Math.max(1, stride))) % m;
          if (v === u) continue;
          const tv = tracks[canon[v]];
          const ev = energies[canon[v]];
          const c = perceptualEdgeCost(tu, tv, (eu != null && ev != null) ? (ev - eu) : 0, dna).edgeCost;
          randSum += c;
          randSqSum += c * c;
          randN++;
          if (c < bestU) bestU = c;
        }
        if (bestU < Infinity) lbSum += bestU;
      }
      if (randN > 0) {
        const muRand = randSum / randN;
        const varPl = Math.max(0, randSqSum / randN - muRand * muRand);
        const cLB = lbSum / m;
        const gamma = varPl / (varPl + 0.35);
        const denom = muRand - cLB;
        const eOrder = denom > 1e-4 ? clip((muRand - avgFluidityCost) / denom, 0, 1) : qAbs;
        const beta = 0.18;
        fluidityNorm = (1 - beta * gamma) * qAbs + (beta * gamma) * eOrder;
        if (avgFluidityCost <= cLB + 0.03) fluidityNorm = Math.max(fluidityNorm, qAbs);
      }
    }

    const fluidityScore = Math.round(clip(100 * fluidityNorm, 0, 100));
    const complete = o.length === tracks.length && new Set(o).size === tracks.length;
    const arcTracks = o.map(i => tracks[i]).filter(t => t.mixable !== false && !(t.speechiness > 0.66));
    const ranks = energyRank(arcTracks);
    const preset = !opts.preset || opts.preset === "auto"
      ? (dna.recommendedPreset === "journey" ? "auto" : dna.recommendedPreset) : opts.preset;
    const errors = ranks.map((r, i) => r == null ? null : Math.abs(r - target(i / Math.max(1, ranks.length - 1), ranks.length, preset))).filter(num);
    const arcFit = errors.length >= 3 && new Set(ranks.filter(num)).size > 1
      ? Math.round(100 * (1 - errors.reduce((a,b) => a + b, 0) / errors.length)) : null;
    const coverage = {
      pairs: Math.max(0, o.length - 1), measuredPairs, cuePairs,
      total: tracks.length,
      tempo: tracks.filter(t => validBpm(t.bpm)).length,
      key: tracks.filter(t => t.cam).length,
      cues: tracks.filter(t => num(t.cueFadeIn) || num(t.cueFadeOut)).length,
      vocal: tracks.filter(t => t.vocalActivity != null).length,
      mixability: tracks.filter(t => typeof t.mixable === "boolean").length,
    };
    return {
      off,
      basicPairs, keyPairs,
      twins,
      complete,
      bpmPairs: bpmPctCount,
      badBpmJumps,
      artistPairs,
      artistPingPongs,
      vocalClashes,
      muddyTransitions,
      driftClashes,
      fluidityScore: bpmPctCount || keyPairs || energyStepCount ? fluidityScore : null,
      arcFit, coverage,
      meanEnergyStep: energyStepCount ? energyStepSum / energyStepCount : null,
      avgBpmDiffPct: bpmPctCount ? bpmPctSum / bpmPctCount : 0,
      maxBpmDiffPct,
      avgVibeDiff: o.length > 1 ? vibeSum / edges : 0,
      totalTransitionCost,
    };
  }

  return {
    camelot,
    parseCamelot,
    camStr,
    keyCost,
    offWheel,
    classifyStructure,
    introRunway,
    outroRunway,
    runwayPrior,
    gridStability,
    effectiveBpm,
    tempoLane,
    grooveFamily,
    rhythmCost,
    bpmDiffPct,
    foldBpm,
    bpmCost,
    boundaryVocal,
    vocalClashCost,
    repairVocalRuns,
    phrasingCost,
    boundaryDensity,
    densityMudCost,
    vibeCost,
    PROFILE_WEIGHTS,
    transitionCost,
    dancefloorEnergy,
    energyRank,
    target,
    ARC_PRESETS,
    VIBE_ARCHETYPES,
    classifyTrackVibe,
    analyzePlaylist,
    baseTitle,
    clusterPockets,
    order,
    suggestSpotifyTransition,
    overlapAlpha,
    analyzeTransitions,
    check,
  };
})();

// DJ Mix Multi-Round Seed Crawler v2 (Zero User Playlists):
// Pure musical/editorial heterogeneous knowledge graph:
//   Track <-> Artist (primary vs featured) <-> Related Artists (Mutual Proximity)
//   Track <-> Album <-> Record Label / Imprint (major-label dampened)
//   Track <-> Producer / Writer Credits
//   Artist <-> Micro-Genre Tags (IDF-weighted)
// Scored with Local Approximate PPR Push + RP3beta degree/popularity debiasing,
// 4-layer anti-drift firewall (feature-hop firewall, collaborator reciprocity,
// seed-anchored triangle closure, fixed seed-anchor Vibe DNA), strict ETI/catalog
// hygiene filters, canonical deduplication, and DJ-aware MMR selection.
const DJMixCrawler = (() => {
  const VARIOUS_ARTISTS_ID = "spotify:artist:0LyfQWJT6nXafLPZqxe9Of";

  const MODES = {
    tight: {
      label: "Tight (On-Vibe)",
      alpha: 0.38,
      betaShift: -0.06,
      sigmaVibe: 1.85,
      omega: 0.44,
      vibeMin: 0.80,
      mmrLambda: 0.80,
      quotas: [0.65, 0.25, 0.10, 0.0],
      maxAlbumsPerArtist: 2,
      maxRelatedExpand: 8,
    },
    balanced: {
      label: "Balanced Discovery",
      alpha: 0.28,
      betaShift: 0.02,
      sigmaVibe: 2.25,
      omega: 0.34,
      vibeMin: 0.62,
      mmrLambda: 0.70,
      quotas: [0.45, 0.35, 0.15, 0.05],
      maxAlbumsPerArtist: 3,
      maxRelatedExpand: 12,
    },
    deep: {
      label: "Deep Cuts (Underground)",
      alpha: 0.20,
      betaShift: 0.18,
      sigmaVibe: 2.50,
      omega: 0.28,
      vibeMin: 0.60,
      mmrLambda: 0.58,
      quotas: [0.30, 0.35, 0.25, 0.10],
      maxAlbumsPerArtist: 4,
      maxRelatedExpand: 14,
    },
  };

  const EDGE_TAU = {
    producer: 0.95,
    primary_artist: 0.90,
    related_artist: 0.85,
    imprint_label: 0.75,
    writer: 0.65,
    album_sibling: 0.62,
    micro_genre: 0.60,
    featured_artist: 0.50,
    track_sim: 0.82,
  };

  const MAJOR_LABEL_RE = /\b(universal|sony\s+music|warner|atlantic|republic|interscope|columbia|rca\s+records|capitol|def\s+jam|epic\s+records|virgin|emi|umg|sme|wmg|polydor|island\s+records|geffen|arista|elektra|parlophone)\b/i;

  // Stage 2: MusicBrainz / Apple Music ETI (Extra Title Information) pollution filters
  const ETI_EXTRACT_RE = /\(([^)]+)\)|\[([^\]]+)\]|\s+-\s+(.+)$/g;
  const VARIANT_ETI_RE = new RegExp(
    "\\b(?:" + [
      "sped\\s*up", "speed\\s*up", "slowed(?:\\s*(?:\\+|&|and|n|')\\s*reverb)?",
      "nightcore", "8d\\s*audio", "432\\s*hz", "pitched\\s*(?:up|down)",
      "chopped\\s*(?:&|and|n|'n'?)\\s*screwed", "tiktok\\s*(?:version|edit|remix)",
      "karaoke", "instrumental(?:\\s*version)?", "a\\s*cappella", "acapella",
      "clean(?:\\s*(?:version|edit|radio))?", "radio\\s*edit", "edited", "censored",
      "commentary", "track\\s*by\\s*track", "interview", "voice\\s*memo",
      "demo(?:\\s*version)?", "rehearsal", "outtake", "alternate\\s*take",
      "live(?:\\s+(?:at|in|from|on|version|session|recording))?",
      "unplugged", "tiny\\s*desk", "bbc\\s*radio\\s*1", "spotify\\s*singles?",
    ].join("|") + ")\\b",
    "i"
  );

  const HOLIDAY_HARD_RE = /\b(christmas|x-?mas|jingle\s*bells?|santa\s*claus|mistletoe|silent\s*night|feliz\s*navidad|navidad|winter\s*wonderland|sleigh\s*ride|reindeer|yuletide|hanukkah|chanukah|kwanzaa|holly\s*jolly|deck\s*the\s*halls|o\s*holy\s*night|frosty\s*the\s*snowman|rudolph|merry\s*little|no[eë]l)\b/i;
  const HOLIDAY_SOFT_RE = /\b(holiday|winter|festive|carol|snowfall)\b/i;
  const HOLIDAY_ALBUM_RE = /\b(christmas|x-?mas|holiday\s*(?:hits|classics|album|ep|special)|merry|festive|winter\s*wonderland|navidad)\b/i;

  const SOUNDTRACK_RE = /\b((?:original\s+(?:motion\s+picture|television|series|game|broadway|cast)\s+)?(?:soundtrack|score|o\.?s\.?t\.?)|from\s+the\s+(?:motion\s+picture|netflix|hbo|disney|film|movie|series|video\s+game)|music\s+(?:from|inspired\s+by)\s+the|main\s+title\s+theme|end\s+credits|score\s+suite)\b/i;
  const NON_MUSIC_RE = /\b(white\s*noise|brown\s*noise|pink\s*noise|rain\s*sounds?|ocean\s*waves|binaural\s*beats?|sleep\s*(?:sounds?|music)|guided\s*meditation|asmr|audiobook|podcast|stand-?up\s*comedy|chapter\s*\d+)\b/i;
  const SKIT_ETI_RE = /\b(skit|interlude)\b/i;

  // Coarse super-genre normalization for Spotify's 800+ hyper-specific genre strings
  const SUPER_GENRE_RULES = [
    ["hip-hop-trap", /\b(trap|hip\s*hop|rap|drill|plugg|rage|grime|boom\s*bap|gangsta|southern|atl|memphis|phonk|cloud\s*rap)\b/i],
    ["rnb-soul", /\b(r&b|rnb|soul|neo\s*soul|funk|motown|quiet\s*storm|contemporary\s*r&b)\b/i],
    ["latin-urban", /\b(reggaeton|urbano|latin|dembow|corrido|banda|bachata|salsa|cumbia|perreo|trap\s*latino)\b/i],
    ["electronic-club", /\b(house|techno|trance|edm|electro|dubstep|drum\s*and\s*bass|dnb|jungle|garage|ukg|hardstyle|industrial|ambient|idm|synthwave|breakbeat|disco|nu-?disco)\b/i],
    ["rock-alt", /\b(rock|metal|punk|grunge|shoegaze|post-?punk|emo|britpop|indie\s*rock|garage\s*rock|psychedelic|prog|hardcore)\b/i],
    ["pop", /\b(pop|dance\s*pop|synth-?pop|electropop|k-?pop|j-?pop|teen\s*pop|hyperpop|dream\s*pop|art\s*pop)\b/i],
    ["indie-folk", /\b(indie|folk|singer-?songwriter|americana|bedroom|lo-?fi|acoustic)\b/i],
    ["country", /\b(country|bluegrass|honky\s*tonk|outlaw\s*country|nashville)\b/i],
    ["jazz-classical", /\b(jazz|blues|bossa|classical|orchestra|opera|piano|chamber|soundtrack)\b/i],
    ["afro-caribbean", /\b(afrobeats?|afropop|amapiano|dancehall|reggae|dub|soca|calypso)\b/i],
  ];

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const fin = (x) => typeof x === "number" && Number.isFinite(x);

  function normalizeTitle(title) {
    return String(title || "")
      .toLowerCase()
      .replace(/\s*[\(\[]([^)\]]*(remaster|radio\s*edit|single\s*version|album\s*version|explicit|clean|deluxe|bonus|feat\.?|ft\.?|with\s+|mono|stereo|\d{4})[^)\]]*)[\)\]]/gi, "")
      .replace(/\s*-\s*(remaster(ed)?|radio\s*edit|single\s*version|\d{4}\s*remaster).*$/i, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
  }

  function primaryArtistKey(track) {
    const first = (track?.artists && track.artists[0]) || "";
    return String(first).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  }

  function trackDedupKey(track) {
    if (track?.isrc) return `isrc:${String(track.isrc).toUpperCase()}`;
    const a = primaryArtistKey(track);
    const t = normalizeTitle(track?.title || track?.name || "");
    if (a && t) return `at:${a}::${t}`;
    return track?.uri || track?.id || "";
  }

  function trackIdFromUri(uri) {
    if (!uri) return "";
    const s = String(uri);
    const m = s.match(/spotify:track:([a-zA-Z0-9]+)/) || s.match(/track\/([a-zA-Z0-9]+)/);
    return m ? m[1] : (/^[a-zA-Z0-9]{22}$/.test(s) ? s : "");
  }

  function artistIdFromUri(uri) {
    if (!uri) return "";
    const s = String(uri);
    const m = s.match(/spotify:artist:([a-zA-Z0-9]+)/) || s.match(/artist\/([a-zA-Z0-9]+)/);
    return m ? m[1] : "";
  }

  function extractETI(title) {
    const parts = [];
    const s = String(title || "");
    let m;
    ETI_EXTRACT_RE.lastIndex = 0;
    while ((m = ETI_EXTRACT_RE.exec(s)) !== null) {
      const seg = (m[1] || m[2] || m[3] || "").trim();
      if (seg) parts.push(seg);
    }
    return parts;
  }

  function toSuperGenres(genres) {
    const set = new Set();
    for (const raw of genres || []) {
      const g = String(raw || "").trim();
      if (!g) continue;
      for (const [sg, re] of SUPER_GENRE_RULES) {
        if (re.test(g)) set.add(sg);
      }
    }
    return set;
  }

  function jaccardSets(a, b) {
    if (!a?.size || !b?.size) return 0;
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    const union = a.size + b.size - inter;
    return union > 0 ? inter / union : 0;
  }

  function available(t) {
    return t?.isPlayable !== false && t?.is_playable !== false && t?.playability?.playable !== false &&
      t?.isLocal !== true && t?.is_local !== true && !t?.restrictions?.reason;
  }

  // Stage 1 & 2 Catalog Pollution Filter
  function isCleanTrack(track, opts = {}) {
    if (!track?.uri || !/^spotify:track:[a-zA-Z0-9_]+$/.test(track.uri)) return false;
    if (!available(track)) return false;

    const albType = String(track.albumType || track.album_type || "").toLowerCase();
    if (albType === "compilation") return false;

    const aIds = track.artistIds || [];
    const albArtists = track.albumArtistIds || [];
    if (aIds.includes(VARIOUS_ARTISTS_ID) || albArtists.includes(VARIOUS_ARTISTS_ID)) return false;
    if ((track.artists || []).some((n) => /^various artists$/i.test(String(n || "")))) return false;

    const maxDur = opts.allowLong ? 900_000 : 540_000;
    if (fin(track.durationMs) && (track.durationMs < 75_000 || track.durationMs > maxDur)) return false;

    const title = String(track.title || track.name || "");
    const albumName = String(track.albumName || "");
    const combined = `${title} ${albumName}`;

    if (NON_MUSIC_RE.test(combined)) return false;

    if (!opts.seedIsHoliday) {
      if (HOLIDAY_HARD_RE.test(combined)) return false;
      if (HOLIDAY_SOFT_RE.test(title) && HOLIDAY_ALBUM_RE.test(albumName)) return false;
      if (HOLIDAY_ALBUM_RE.test(albumName)) return false;
    }

    // ETI-only variant filter (avoids false positives on "Live Your Life", "Slow Dancing in the Dark", "Cleanin' Out My Closet")
    const etis = extractETI(title);
    for (const seg of etis) {
      if (VARIANT_ETI_RE.test(seg)) return false;
      if (SKIT_ETI_RE.test(seg) && (!fin(track.durationMs) || track.durationMs < 110_000)) return false;
    }
    // Also catch unparenthesized "sped up" / "slowed + reverb" / "karaoke" anywhere in album or title
    if (/\b(sped\s*up|slowed\s*(?:\+|&|and)\s*reverb|karaoke|nightcore|8d\s*audio)\b/i.test(combined)) return false;

    // Soundtracks: block unless album primary artist is in the seed scene (e.g. Metro Boomin Spider-Verse)
    if (SOUNDTRACK_RE.test(combined)) {
      const seedScene = opts.seedSceneArtists;
      const primaryAlbArt = albArtists[0] || aIds[0];
      if (!seedScene || !primaryAlbArt || !seedScene.has(primaryAlbArt)) return false;
    }

    return true;
  }

  // Canonical deduplication: prefers explicit > studio album > earlier release > higher score
  function dedupeCandidates(candidates) {
    const byIsrc = new Map();
    const byKey = new Map();

    const better = (a, b) => {
      const expA = a.track?.explicit === true ? 1 : 0;
      const expB = b.track?.explicit === true ? 1 : 0;
      if (expA !== expB) return expA > expB;
      const albA = String(a.track?.albumType || "").toLowerCase() === "album" ? 1 : 0;
      const albB = String(b.track?.albumType || "").toLowerCase() === "album" ? 1 : 0;
      if (albA !== albB) return albA > albB;
      const yA = fin(a.track?.year) ? a.track.year : 9999;
      const yB = fin(b.track?.year) ? b.track.year : 9999;
      if (yA !== yB && Math.abs(yA - yB) >= 1 && yA < 9999 && yB < 9999) return yA < yB;
      return (a.rel ?? a.debiased ?? 0) > (b.rel ?? b.debiased ?? 0);
    };

    for (const c of candidates) {
      const isrc = c.track?.isrc ? String(c.track.isrc).toUpperCase() : null;
      if (isrc) {
        const prev = byIsrc.get(isrc);
        if (!prev || better(c, prev)) byIsrc.set(isrc, c);
      } else {
        const key = trackDedupKey(c.track);
        const prev = byKey.get(key);
        if (!prev || better(c, prev)) byKey.set(key, c);
      }
    }

    // Merge ISRC survivors with normalized title key so clean/explicit or single/album pairs without shared ISRC still collapse
    const merged = new Map();
    for (const c of [...byIsrc.values(), ...byKey.values()]) {
      const a = primaryArtistKey(c.track);
      const t = normalizeTitle(c.track?.title || c.track?.name || "");
      const normKey = a && t ? `at:${a}::${t}` : trackDedupKey(c.track);
      const prev = merged.get(normKey);
      if (!prev || better(c, prev)) merged.set(normKey, c);
    }
    return [...merged.values()];
  }

  // 8D Acoustic Vibe DNA Vector & Shrinkage-Regularized Mahalanobis Gate
  const PRIOR_WEIGHTS = [1.45, 1.50, 1.20, 1.00, 1.25, 1.05, 0.85, 0.80];
  const PRIOR_STD = [0.22, 0.20, 0.16, 0.24, 0.28, 0.26, 0.14, 0.80];

  function bpmOctaveDiff(logA, logB) {
    const d0 = Math.abs(logA - logB);
    const d1 = Math.abs(logA - logB - 1);
    const dm1 = Math.abs(logA - logB + 1);
    return Math.min(d0, d1, dm1);
  }

  function extractVibeVector(track) {
    const bpm = fin(track?.bpm) && track.bpm > 30 && track.bpm < 260 ? Math.log2(track.bpm) : null;
    const vals = [
      bpm,
      fin(track?.energy) ? clamp(track.energy, 0, 1) : null,
      fin(track?.danceability) ? clamp(track.danceability, 0, 1) : null,
      fin(track?.valence) ? clamp(track.valence, 0, 1) : null,
      fin(track?.acousticness) ? clamp(track.acousticness, 0, 1) : null,
      fin(track?.instrumentalness) ? clamp(track.instrumentalness, 0, 1) : null,
      fin(track?.speechiness) ? clamp(track.speechiness, 0, 1) : null,
      fin(track?.year) && track.year > 1920 && track.year < 2100 ? (track.year - 2000) / 15 : null,
    ];
    let present = 0;
    for (let i = 0; i < vals.length; i++) if (vals[i] != null) present++;
    return { vals, present };
  }

  function weightedDistSq(vA, vB, varArr) {
    let sum = 0, usedW = 0, totalW = 0;
    for (let i = 0; i < PRIOR_WEIGHTS.length; i++) {
      totalW += PRIOR_WEIGHTS[i];
      if (vA.vals[i] == null || vB.vals[i] == null) continue;
      const diff = i === 0 ? bpmOctaveDiff(vA.vals[i], vB.vals[i]) : (vA.vals[i] - vB.vals[i]);
      const v = varArr ? varArr[i] : (PRIOR_STD[i] * PRIOR_STD[i]);
      sum += PRIOR_WEIGHTS[i] * ((diff * diff) / Math.max(1e-4, v));
      usedW += PRIOR_WEIGHTS[i];
    }
    if (usedW < 1e-6) return null;
    return sum * (totalW / usedW);
  }

  function fitCluster(vecs) {
    const d = PRIOR_WEIGHTS.length;
    const n = vecs.length;
    const mean = new Array(d).fill(null);
    const variance = new Array(d).fill(0);
    const lambda = d / (n + d);

    for (let i = 0; i < d; i++) {
      const xs = [];
      for (const v of vecs) if (v.vals[i] != null) xs.push(v.vals[i]);
      if (!xs.length) {
        variance[i] = PRIOR_STD[i] * PRIOR_STD[i];
        continue;
      }
      if (i === 0) {
        const ref = xs[0];
        let s = 0;
        for (const x of xs) {
          let folded = x;
          if (Math.abs(x - 1 - ref) < Math.abs(folded - ref)) folded = x - 1;
          if (Math.abs(x + 1 - ref) < Math.abs(folded - ref)) folded = x + 1;
          s += folded;
        }
        mean[i] = s / xs.length;
      } else {
        mean[i] = xs.reduce((a, b) => a + b, 0) / xs.length;
      }
      let ss = 0;
      for (const x of xs) {
        const diff = i === 0 ? bpmOctaveDiff(x, mean[i]) : (x - mean[i]);
        ss += diff * diff;
      }
      const empVar = xs.length > 1 ? ss / (xs.length - 1) : PRIOR_STD[i] * PRIOR_STD[i];
      const priorVar = PRIOR_STD[i] * PRIOR_STD[i];
      variance[i] = Math.max(priorVar * 0.28, (1 - lambda) * empVar + lambda * priorVar);
    }
    return { mean: { vals: mean, present: mean.filter((x) => x != null).length }, variance };
  }

  function fitVibeModel(seedTracks) {
    const vecs = (seedTracks || []).map(extractVibeVector).filter((v) => v.present >= 2);
    if (!vecs.length) return { clusters: [], hasFeatures: false };

    if (vecs.length >= 4) {
      let maxD = -1, p1 = 0, p2 = 1, sumD = 0, pairs = 0;
      for (let i = 0; i < vecs.length; i++) {
        for (let j = i + 1; j < vecs.length; j++) {
          const d2 = weightedDistSq(vecs[i], vecs[j], null);
          if (d2 == null) continue;
          const dist = Math.sqrt(d2);
          sumD += dist;
          pairs++;
          if (dist > maxD) { maxD = dist; p1 = i; p2 = j; }
        }
      }
      const meanDist = pairs ? sumD / pairs : 0;
      if (meanDist > 2.55 && maxD > 3.6) {
        let cA = vecs[p1], cB = vecs[p2];
        let gA = [], gB = [];
        for (let iter = 0; iter < 4; iter++) {
          gA = []; gB = [];
          for (const v of vecs) {
            const dA = weightedDistSq(v, cA, null) ?? 0;
            const dB = weightedDistSq(v, cB, null) ?? 0;
            if (dA <= dB) gA.push(v); else gB.push(v);
          }
          if (!gA.length || !gB.length) break;
          cA = fitCluster(gA).mean;
          cB = fitCluster(gB).mean;
        }
        if (gA.length >= 2 && gB.length >= 2) {
          return { clusters: [fitCluster(gA), fitCluster(gB)], hasFeatures: true, multimodal: true };
        }
      }
    }
    return { clusters: [fitCluster(vecs)], hasFeatures: true, multimodal: false };
  }

  function vibeGate(track, model, sigma = 2.25) {
    if (!model?.hasFeatures || !model.clusters?.length) return 0.72;
    const vec = extractVibeVector(track);
    if (vec.present < 2) return 0.62;
    let bestGate = 0;
    const denom = 2 * sigma * sigma;
    for (const c of model.clusters) {
      const d2 = weightedDistSq(vec, c.mean, c.variance);
      if (d2 == null) continue;
      const normD2 = d2 / PRIOR_WEIGHTS.length;
      const g = Math.exp(-normD2 / denom);
      if (g > bestGate) bestGate = g;
    }
    return clamp(bestGate, 0.02, 1.0);
  }

  function cosineSimVibe(trackA, trackB) {
    const vA = extractVibeVector(trackA);
    const vB = extractVibeVector(trackB);
    let dot = 0, nA = 0, nB = 0, dims = 0;
    for (let i = 0; i < PRIOR_WEIGHTS.length; i++) {
      if (vA.vals[i] == null || vB.vals[i] == null) continue;
      const a = i === 0 ? (vA.vals[i] - 6.9) / PRIOR_STD[0] : (vA.vals[i] - 0.5) / PRIOR_STD[i];
      const b = i === 0 ? (vB.vals[i] - 6.9) / PRIOR_STD[0] : (vB.vals[i] - 0.5) / PRIOR_STD[i];
      const w = PRIOR_WEIGHTS[i];
      dot += w * a * b;
      nA += w * a * a;
      nB += w * b * b;
      dims++;
    }
    if (dims < 2 || nA < 1e-6 || nB < 1e-6) return 0.5;
    return clamp((dot / Math.sqrt(nA * nB) + 1) / 2, 0, 1);
  }

  // Heterogeneous Editorial Music Graph with Local Approximate PPR Push
  class MusicGraph {
    constructor() {
      this.nodes = new Map();
      this.adj = new Map();
      this.collabPairs = new Map(); // "a|b" -> { count, aOnB, bOnA }
      this.relatedMap = new Map();  // artistUri -> Set(relatedUri)
      this.artistNeighbors = new Map(); // artistUri -> Set(connected artistUri)
      this.artistGenres = new Map();    // artistUri -> Set(superGenre)
    }

    ensureNode(id, type, data = null, round = 0) {
      if (!id) return null;
      let node = this.nodes.get(id);
      if (!node) {
        node = { id, type, data: data || {}, round, inDeg: 0 };
        this.nodes.set(id, node);
        this.adj.set(id, new Map());
      } else {
        if (data) {
          // Album responses may omit measurements already fetched for a top track.
          const present = Object.entries(data).filter(([, value]) => value != null && value !== "");
          node.data = { ...node.data, ...Object.fromEntries(present) };
        }
        if (round < node.round) node.round = round;
      }
      return node;
    }

    addEdge(u, v, rawWeight, edgeType, bidirectional = true) {
      if (!u || !v || u === v || !(rawWeight > 0)) return;
      const tau = EDGE_TAU[edgeType] ?? 0.6;
      const w = rawWeight * tau;
      const addDir = (from, to) => {
        const nbrs = this.adj.get(from);
        if (!nbrs) return;
        const prev = nbrs.get(to);
        if (!prev) {
          nbrs.set(to, { weight: w, types: new Set([edgeType]) });
          const target = this.nodes.get(to);
          if (target) target.inDeg++;
        } else {
          prev.weight += w;
          prev.types.add(edgeType);
        }
      };
      addDir(u, v);
      if (bidirectional) addDir(v, u);
    }

    recordCollab(artistIds, recording) {
      const unique = [...new Set((artistIds || []).filter(Boolean))];
      if (unique.length < 2) return;
      const primary = unique[0];
      for (let i = 0; i < unique.length; i++) {
        for (let j = i + 1; j < unique.length; j++) {
          const a = unique[i], b = unique[j];
          const [lo, hi] = a < b ? [a, b] : [b, a];
          const key = `${lo}|${hi}`;
          let rec = this.collabPairs.get(key);
          if (!rec) {
            rec = { recordings: new Set(), count: 0, loOnHi: false, hiOnLo: false };
            this.collabPairs.set(key, rec);
          }
          const keys = Array.isArray(recording) ? recording : [recording].filter(Boolean);
          const repeated = keys.some(k => rec.recordings.has(k));
          keys.forEach(k => rec.recordings.add(k));
          if (repeated) continue;
          rec.count++;
          if (primary === lo) rec.hiOnLo = true;
          if (primary === hi) rec.loOnHi = true;

          if (!this.artistNeighbors.has(a)) this.artistNeighbors.set(a, new Set());
          if (!this.artistNeighbors.has(b)) this.artistNeighbors.set(b, new Set());
          this.artistNeighbors.get(a).add(b);
          this.artistNeighbors.get(b).add(a);
        }
      }
    }

    getCollabInfo(a, b) {
      if (!a || !b || a === b) return { count: 0, mutual: false };
      const [lo, hi] = a < b ? [a, b] : [b, a];
      const rec = this.collabPairs.get(`${lo}|${hi}`);
      if (!rec) return { count: 0, mutual: false };
      return { count: rec.count, mutual: rec.loOnHi && rec.hiOnLo };
    }

    recordRelated(fromArtist, toArtist) {
      if (!fromArtist || !toArtist || fromArtist === toArtist) return false;
      if (!this.relatedMap.has(fromArtist)) this.relatedMap.set(fromArtist, new Set());
      this.relatedMap.get(fromArtist).add(toArtist);
      if (!this.artistNeighbors.has(fromArtist)) this.artistNeighbors.set(fromArtist, new Set());
      if (!this.artistNeighbors.has(toArtist)) this.artistNeighbors.set(toArtist, new Set());
      this.artistNeighbors.get(fromArtist).add(toArtist);
      this.artistNeighbors.get(toArtist).add(fromArtist);
      return Boolean(this.relatedMap.get(toArtist)?.has(fromArtist));
    }

    isMutualRelated(a, b) {
      return Boolean(this.relatedMap.get(a)?.has(b) && this.relatedMap.get(b)?.has(a));
    }

    seedTriangleCount(artistUri, seedNeighborhood) {
      const nbrs = this.artistNeighbors.get(artistUri);
      if (!nbrs || !seedNeighborhood?.size) return 0;
      let count = 0;
      for (const n of nbrs) {
        if (seedNeighborhood.has(n) && n !== artistUri) count++;
      }
      return count;
    }

    // Andersen-Chung-Lang Local Approximate PPR Push with bridge-degree dampening & feature-hop firewall
    runApproxPPR(seedDist, { alpha = 0.28, eps = 1e-4, gamma = 0.80, seedArtistIds = new Set(), seedTrackUris = new Set() } = {}) {
      const p = new Map();
      const r = new Map();
      const pathTypes = new Map();
      const queue = [];
      const inQueue = new Set();

      for (const [id, mass] of seedDist.entries()) {
        if (!(mass > 0)) continue;
        r.set(id, mass);
        pathTypes.set(id, new Set(["seed"]));
        queue.push(id);
        inQueue.add(id);
      }

      let head = 0;
      const maxPushes = 12000;
      let pushes = 0;

      while (head < queue.length && pushes < maxPushes) {
        const uId = queue[head++];
        inQueue.delete(uId);
        const uNode = this.nodes.get(uId);
        const nbrs = this.adj.get(uId);
        if (!uNode || !nbrs?.size) continue;

        const ru = r.get(uId) || 0;
        const uDeg = Math.max(1, uNode.inDeg || nbrs.size);
        if (ru / uDeg < eps) continue;

        pushes++;
        p.set(uId, (p.get(uId) || 0) + alpha * ru);
        r.set(uId, 0);

        const isSeedOrigin = seedTrackUris.has(uId) || seedArtistIds.has(uId);
        const entries = [];
        let totalW = 0;

        for (const [vId, info] of nbrs.entries()) {
          const vNode = this.nodes.get(vId);
          if (!vNode) continue;

          // Feature-hop firewall: never traverse out along a pure featured_artist edge past hop 1
          const onlyFeatured = info.types.size === 1 && info.types.has("featured_artist");
          if (onlyFeatured && !isSeedOrigin) continue;

          const vDeg = Math.max(1, vNode.inDeg || 1);
          const exp = (vNode.type === "label" || onlyFeatured) ? Math.max(gamma, 1.0) : gamma * 0.65;
          const w = info.weight / Math.pow(vDeg, exp);
          if (w > 0) {
            entries.push([vId, w, info.types]);
            totalW += w;
          }
        }
        if (totalW <= 0) continue;

        const pushMass = (1 - alpha) * ru;
        for (let i = 0; i < entries.length; i++) {
          const [vId, w, types] = entries[i];
          const delta = pushMass * (w / totalW);
          const nextR = (r.get(vId) || 0) + delta;
          r.set(vId, nextR);

          let pt = pathTypes.get(vId);
          if (!pt) { pt = new Set(); pathTypes.set(vId, pt); }
          for (const t of types) pt.add(t);

          const vNode = this.nodes.get(vId);
          const vDeg = Math.max(1, vNode?.inDeg || 1);
          if (nextR / vDeg >= eps && !inQueue.has(vId)) {
            queue.push(vId);
            inQueue.add(vId);
          }
        }
      }

      // Flush remaining residual into p (scaled by alpha) so shallow nodes keep their mass
      for (const [id, rem] of r.entries()) {
        if (rem > 1e-7) p.set(id, (p.get(id) || 0) + rem * alpha);
      }

      return { p, pathTypes };
    }
  }

  function computeBetaAdapt(seedMeanPop, modeCfg) {
    const base = 0.28 + 0.45 * (1 - clamp(seedMeanPop, 0, 100) / 100) + (modeCfg.betaShift || 0);
    return clamp(base, 0.22, 0.85);
  }

  function debiasFactor(track, crawlInDeg, betaAdapt) {
    const pop = fin(track?.popularity) ? clamp(track.popularity, 0, 100) : 48;
    // Keep the popularity advantage bounded even for zero-play releases.
    // The endpoints are at most 3^beta apart, preserving graph relevance.
    return 1 / (Math.pow(50 + pop, betaAdapt) * Math.pow(Math.log(2 + Math.max(0, crawlInDeg)), 0.22));
  }

  const artistKey = tr => tr.artistIds?.[0] || primaryArtistKey(tr) || tr.uri;

  function selectMMR(rankedCandidates, targetSize, opts = {}) {
    if (targetSize <= 0) return [];
    const K = Math.max(1, targetSize);
    const modeCfg = MODES[opts.mode] || MODES.balanced;
    const lambda = fin(opts.mmrLambda) ? opts.mmrLambda : modeCfg.mmrLambda;
    const maxPerArtist = Math.max(2, opts.maxPerArtist || Math.floor(0.10 * K));
    const seedArtistIds = new Set(opts.seedArtistIds || []);
    const seedArtistCap = opts.singleArtistSeed ? Math.min(3, maxPerArtist) : maxPerArtist;

    const pool = dedupeCandidates(rankedCandidates);
    if (!pool.length) return [];

    const quotas = (opts.quotas || modeCfg.quotas).map((q) => Math.ceil(q * K));
    const roundCounts = [0, 0, 0, 0, 0];
    const artistCounts = new Map();
    const albumCounts = new Map();
    const selected = [];
    const usedKeys = new Set();
    const maxSimilarity = new Float64Array(pool.length);

    let extraSlots = 0;
    const canTake = tr => {
      const ak = artistKey(tr);
      const baseCap = seedArtistIds.has(ak) ? seedArtistCap : maxPerArtist;
      if ((artistCounts.get(ak) || 0) >= baseCap + extraSlots) return false;
      const albCap = Math.max(2, Math.ceil(baseCap * 0.75));
      if (tr.album && (albumCounts.get(tr.album) || 0) >= albCap + extraSlots) return false;
      return true;
    };

    const pickOne = respectQuotas => {
      let bestIdx = -1;
      let bestScore = -Infinity;
      const lastSelected = selected.length ? selected[selected.length - 1].track : null;
      const lastArtist = lastSelected ? artistKey(lastSelected) : null;

      for (let i = 0; i < pool.length; i++) {
        const c = pool[i];
        const key = trackDedupKey(c.track);
        if (usedKeys.has(key)) continue;
        if (!canTake(c.track)) continue;

        const rBucket = clamp((c.round || 1) - 1, 0, 3);
        if (respectQuotas && roundCounts[rBucket] >= quotas[rBucket]) continue;

        const cArtist = artistKey(c.track);
        const maxSim = maxSimilarity[i];
        // Soft penalty against back-to-back same primary artist (except featured-artist bridge)
        const isFeatBridge = lastSelected && (lastSelected.artistIds || []).slice(1).includes(cArtist);
        const backToBackPen = (cArtist === lastArtist && !isFeatBridge) ? 0.35 : 0;
        const mmr = lambda * c.rel - (1 - lambda) * maxSim - backToBackPen;
        if (mmr > bestScore) {
          bestScore = mmr;
          bestIdx = i;
        }
      }
      if (bestIdx < 0) return false;
      const chosen = pool[bestIdx];
      usedKeys.add(trackDedupKey(chosen.track));
      const ak = artistKey(chosen.track);
      artistCounts.set(ak, (artistCounts.get(ak) || 0) + 1);
      if (chosen.track.album) albumCounts.set(chosen.track.album, (albumCounts.get(chosen.track.album) || 0) + 1);
      roundCounts[clamp((chosen.round || 1) - 1, 0, 3)]++;
      // Each remaining candidate only needs to compare against the new pick.
      for (let i = 0; i < pool.length; i++) {
        const t = pool[i].track;
        const sim = 0.55 * cosineSimVibe(t, chosen.track) + (artistKey(t) === ak ? 0.30 : 0)
          + (t.album && t.album === chosen.track.album ? 0.15 : 0);
        maxSimilarity[i] = Math.max(maxSimilarity[i], sim);
      }
      selected.push(chosen);
      return true;
    };

    while (selected.length < Math.min(K, pool.length)) {
      if (pickOne(true) || pickOne(false)) continue;
      // Raise both caps by one across the whole pool before repeating an
      // artist again. No excluded recording can re-enter through this step.
      if (opts.strictDiversity || extraSlots >= K) break;
      extraSlots++;
    }
    return selected;
  }

  async function crawl(seeds, adapter, opts = {}) {
    if (!Array.isArray(seeds) || !seeds.length) throw new Error("At least 1 seed is required");
    const mode = MODES[opts.mode] ? opts.mode : "balanced";
    const modeCfg = MODES[mode];
    const requestedRounds = clamp(Math.trunc(Number(opts.rounds)) || 3, 1, 6);
    const adaptive = opts.adaptive !== false;
    const limit = requestedRounds + (adaptive ? 2 : 0);
    let rounds = requestedRounds;
    const targetSize = clamp(Number(opts.targetSize) || 50, 10, 200);
    const includeSeeds = opts.includeSeeds !== false;
    const onProgress = opts.onProgress || (() => {});
    const beamWidths = opts.beamWidths || [20, 14, 10, 8];
    const kappas = [0.55, 1.0, 1.25, 1.4];

    const graph = new MusicGraph();
    const seedTrackUris = new Set();
    const seedArtistIds = new Set();
    const seedTracks = [];
    // Exclusion covers the full source, even when the graph uses a sample.
    const sourceKeys = new Set();
    const identities = t => [t.uri, trackDedupKey(t), trackDedupKey({ ...t, isrc: null })].filter(Boolean);
    const remember = t => identities(t).forEach(k => sourceKeys.add(k));
    const fromSource = t => identities(t).some(k => sourceKeys.has(k));
    function sampleEvenly(list, limit) {
      if (list.length <= limit) return list.slice();
      if (limit <= 1) return list.slice(0, limit);
      return Array.from({ length: limit }, (_, i) => list[Math.round(i * (list.length - 1) / (limit - 1))]);
    }
    const sampledKeys = new Set();
    function registerSeed(t) {
      remember(t);
      seedTrackUris.add(t.uri);
      const keys = identities(t);
      if (!keys.some(k => sampledKeys.has(k))) seedTracks.push(t);
      keys.forEach(k => sampledKeys.add(k));
    }
    function enrich(track, features) {
      for (const [key, value] of Object.entries(features || {})) {
        if (value != null && track[key] == null) track[key] = value;
      }
    }
    const seedGroups = [];
    const seedSuperGenres = new Set();
    const seedProducers = new Set();
    const seedIndieLabels = new Set();

    onProgress({ round: 0, totalRounds: rounds, phase: "Resolving seeds…", candidates: 0, artistsExpanded: 0 });

    for (const s of seeds) {
      const groupDist = new Map();
      if (s.type === "track") {
        if (s.uri) sourceKeys.add(s.uri);
        const tr = s.track || (adapter.getTrack ? await adapter.getTrack(s.uri) : null);
        if (tr?.uri && !available(tr)) remember(tr);
        if (tr?.uri && available(tr)) {
          graph.ensureNode(tr.uri, "track", tr, 0);
          registerSeed(tr);
          groupDist.set(tr.uri, 1.0);
          graph.recordCollab(tr.artistIds, identities(tr));
          (tr.artistIds || []).forEach((aId, idx) => {
            if (idx === 0) seedArtistIds.add(aId);
            graph.ensureNode(aId, "artist", { uri: aId }, 0);
            graph.addEdge(tr.uri, aId, idx === 0 ? 1.0 : 0.75, idx === 0 ? "primary_artist" : "featured_artist", true);
          });
          if (tr.label && !MAJOR_LABEL_RE.test(tr.label)) {
            const lblId = `label:${tr.label.toLowerCase().trim()}`;
            seedIndieLabels.add(lblId);
            graph.ensureNode(lblId, "label", { name: tr.label }, 0);
            graph.addEdge(tr.uri, lblId, 0.9, "imprint_label", true);
          }
        }
      } else if (s.type === "artist") {
        seedArtistIds.add(s.uri);
        graph.ensureNode(s.uri, "artist", { uri: s.uri, name: s.name || "" }, 0);
        const ag = adapter.getArtistGraph ? await adapter.getArtistGraph(s.uri) : null;
        if (ag?.genres?.length) {
          const sg = toSuperGenres(ag.genres);
          graph.artistGenres.set(s.uri, sg);
          for (const g of sg) seedSuperGenres.add(g);
        }
        const top = (ag?.topTracks || []).filter(t => t?.uri && available(t)).slice(0, 10);
        const chosen = [];
        if (top.length) {
          chosen.push(...top.slice(0, 2));
          const rest = top.slice(2).sort((a, b) => (a.popularity ?? 50) - (b.popularity ?? 50));
          chosen.push(...rest.slice(0, 3));
        }
        const totalMass = chosen.length || 1;
        for (const tr of chosen) {
          if (!tr?.uri || !available(tr)) continue;
          graph.ensureNode(tr.uri, "track", tr, 0);
          registerSeed(tr);
          graph.recordCollab(tr.artistIds, identities(tr));
          graph.addEdge(s.uri, tr.uri, 1.0, "primary_artist", true);
          groupDist.set(tr.uri, 1 / totalMass);
        }
        if (!chosen.length) groupDist.set(s.uri, 1.0);
      } else if (s.type === "playlist") {
        // Only reads the user's OWN seed playlist — never crawls other users' playlists
        const source = s.tracks ? { tracks: s.tracks } : await adapter.getPlaylistTracks?.(s.uri, 10000);
        if (!source?.tracks || (source.totalTracks != null && (source.readCount ?? source.tracks.length) !== source.totalTracks))
          throw Error("Incomplete seed playlist. Please reload it and try again.");
        for (const uri of source.uris || []) sourceKeys.add(uri);
        const plTracks = source.tracks.filter(t => t?.uri);
        plTracks.forEach(remember);
        const usable = plTracks.filter(available);
        const sampled = sampleEvenly(usable, 50);
        const mass = 1 / Math.max(1, sampled.length);
        for (const tr of sampled) {
          graph.ensureNode(tr.uri, "track", tr, 0);
          registerSeed(tr);
          graph.recordCollab(tr.artistIds, identities(tr));
          groupDist.set(tr.uri, (groupDist.get(tr.uri) || 0) + mass);
          (tr.artistIds || []).forEach((aId, idx) => {
            if (idx === 0) seedArtistIds.add(aId);
            graph.ensureNode(aId, "artist", { uri: aId }, 0);
            graph.addEdge(tr.uri, aId, idx === 0 ? 0.9 : 0.5, idx === 0 ? "primary_artist" : "featured_artist", true);
          });
        }
      }
      if (groupDist.size) seedGroups.push(groupDist);
    }

    if (!seedTracks.length && !seedGroups.length) {
      throw new Error("Could not resolve any tracks from the provided seeds");
    }

    if (adapter.enrichAudioFeatures && seedTracks.length) {
      const seedIds = seedTracks.map((t) => trackIdFromUri(t.uri)).filter(Boolean);
      const featMap = await adapter.enrichAudioFeatures(seedIds);
      for (const tr of seedTracks) {
        const f = featMap?.[trackIdFromUri(tr.uri)];
        if (f) {
          enrich(tr, f);
          graph.ensureNode(tr.uri, "track", tr, 0);
        }
      }
    }

    const seedIsHoliday = seedTracks.some((t) => HOLIDAY_HARD_RE.test(t.title || "") || HOLIDAY_ALBUM_RE.test(t.albumName || ""));
    const allowLong = seedTracks.some((t) => fin(t.durationMs) && t.durationMs > 540_000);
    const seedYears = seedTracks.map((t) => t.year).filter((y) => fin(y) && y > 1920 && y < 2100);
    const seedMeanYear = seedYears.length ? seedYears.reduce((a, b) => a + b, 0) / seedYears.length : null;
    const seedAlbums = new Set(seedTracks.map(t => t.album).filter(a => a?.startsWith("spotify:album:")));
    const yearSpread = seedYears.length >= 3
      ? Math.sqrt(seedYears.reduce((sum,y)=>sum + (y - seedMeanYear) ** 2, 0) / seedYears.length) : null;
    const audioDimensions = t => extractVibeVector(t).vals.slice(0, -1).filter(fin).length;
    const vibeModel = fitVibeModel(mode === "tight" ? seedTracks.filter(t => audioDimensions(t) >= 3) : seedTracks);
    if (mode === "tight" && !vibeModel.hasFeatures)
      throw Error("Tight needs at least three audio attributes per reference. Try Balanced or different seeds.");
    const pops = seedTracks.map((t) => t.popularity).filter(fin);
    const seedMeanPop = pops.length ? pops.reduce((a, b) => a + b, 0) / pops.length : 52;
    const betaAdapt = computeBetaAdapt(seedMeanPop, modeCfg);
    const alpha = seedGroups.length === 1 && seeds[0].type === "track"
      ? Math.min(0.42, modeCfg.alpha + 0.04)
      : modeCfg.alpha;

    const globalSeedDist = new Map();
    const gWeight = 1 / Math.max(1, seedGroups.length);
    for (const grp of seedGroups) {
      for (const [id, m] of grp.entries()) {
        globalSeedDist.set(id, (globalSeedDist.get(id) || 0) + m * gWeight);
      }
    }

    const expandedArtists = new Set();
    const expandedAlbums = new Set();
    const expandedTracks = new Set();
    const seedNeighborhood = new Set(seedArtistIds);
    const artistProducerHits = new Map(); // artistUri -> Set(producerId)
    const artistLabelHits = new Map();    // artistUri -> Set(indieLabelId)

    const cleanOpts = () => ({ seedIsHoliday, allowLong, seedSceneArtists: seedNeighborhood });

    function ingestTrack(tr, round, sourceWeight = 1.0, extraEdge = null) {
      if (!tr?.uri) return false;
      if (!seedTrackUris.has(tr.uri) && !isCleanTrack(tr, cleanOpts())) return false;
      graph.ensureNode(tr.uri, "track", tr, round);
      graph.recordCollab(tr.artistIds, identities(tr));

      (tr.artistIds || []).forEach((aId, idx) => {
        graph.ensureNode(aId, "artist", { uri: aId }, round);
        graph.addEdge(tr.uri, aId, (idx === 0 ? 1.0 : 0.55) * sourceWeight, idx === 0 ? "primary_artist" : "featured_artist", true);
      });

      if (tr.label) {
        const isMajor = MAJOR_LABEL_RE.test(tr.label);
        const lblId = `label:${tr.label.toLowerCase().trim()}`;
        graph.ensureNode(lblId, "label", { name: tr.label, isMajor }, round);
        graph.addEdge(tr.uri, lblId, isMajor ? 0.12 : 0.85, "imprint_label", true);
        if (!isMajor) {
          for (const aId of tr.artistIds || []) {
            if (!artistLabelHits.has(aId)) artistLabelHits.set(aId, new Set());
            artistLabelHits.get(aId).add(lblId);
          }
        }
      }

      if (extraEdge) {
        graph.addEdge(extraEdge.from, tr.uri, extraEdge.weight, extraEdge.type, true);
      }
      return true;
    }

    // 4-Layer Anti-Drift Gate for expanding a candidate artist in Round 2+
    function canExpandArtist(artistUri, round) {
      if (seedArtistIds.has(artistUri)) return true;
      if (round <= 1) return true;

      // Hard veto if candidate's super-genre is already known and completely disjoint from seed
      const candSG = graph.artistGenres.get(artistUri);
      const hasGenreData = seedSuperGenres.size > 0 && candSG && candSG.size > 0;
      const genreOverlap = hasGenreData ? jaccardSets(candSG, seedSuperGenres) : null;
      if (hasGenreData && genreOverlap === 0) return false;

      // Check shared producer or indie label with seed
      const sharesSeedProd = [...(artistProducerHits.get(artistUri) || [])].some((p) => seedProducers.has(p));
      const sharesSeedLabel = [...(artistLabelHits.get(artistUri) || [])].some((l) => seedIndieLabels.has(l));
      if (sharesSeedProd || sharesSeedLabel) return true;

      // Allow deferred members of the direct seedNeighborhood (Round-1 related artists / multi-track collabs) to expand so reciprocity & albums can be discovered
      if (seedNeighborhood.has(artistUri)) return true;

      // Check mutual related artist or multi-track/mutual collaboration with any seed artist
      for (const sa of seedArtistIds) {
        if (graph.isMutualRelated(sa, artistUri)) return true;
        const ci = graph.getCollabInfo(sa, artistUri);
        if (ci.count >= 2 || ci.mutual) return true;
      }

      // Seed-anchored triangle closure: must share >= 2 neighbors with seedNeighborhood
      const triangles = graph.seedTriangleCount(artistUri, seedNeighborhood);
      if (mode === "tight") return triangles >= 2;
      return triangles >= 2 || (triangles >= 1 && genreOverlap !== null && genreOverlap >= 0.35);
    }

    function scoreGraph() {
      const { p: piGlobal, pathTypes } = graph.runApproxPPR(globalSeedDist, {
        alpha,
        eps: 1e-4,
        gamma: mode === "deep" ? 0.95 : 0.78,
        seedArtistIds,
        seedTrackUris,
      });

      const perSeedPi = seedGroups.length > 1
        ? seedGroups.map((grp) => graph.runApproxPPR(grp, { alpha, eps: 2e-4, gamma: 0.80, seedArtistIds, seedTrackUris }).p)
        : [piGlobal];

      const scores = new Map();
      for (const [id, node] of graph.nodes.entries()) {
        if (node.type !== "track") continue;
        if (!seedTrackUris.has(id) && !isCleanTrack(node.data, cleanOpts())) continue;

        let graphScore = 0;
        let hitSeeds = 0;
        if (perSeedPi.length > 1) {
          let rootSum = 0;
          for (let sIdx = 0; sIdx < perSeedPi.length; sIdx++) {
            const pv = perSeedPi[sIdx].get(id) || 0;
            if (pv > 1e-5) {
              rootSum += Math.sqrt(pv);
              hitSeeds++;
            }
          }
          graphScore = (rootSum * rootSum) * (1 + 0.60 * Math.log(1 + Math.max(0, hitSeeds - 1)));
        } else {
          graphScore = piGlobal.get(id) || 0;
          hitSeeds = graphScore > 1e-5 ? 1 : 0;
        }
        if (graphScore <= 0 && !seedTrackUris.has(id)) continue;

        // Multi-path corroboration bonus (e.g., reached via producer + related_artist + primary_artist)
        const pTypes = pathTypes.get(id);
        const distinctTypes = pTypes ? Math.max(1, pTypes.size) : 1;
        graphScore *= (1 + 0.35 * (distinctTypes - 1));

        // Scene cohesion check on track's primary artist
        const aIds = node.data?.artistIds || [];
        const primaryA = aIds[0];
        const isSeedArt = aIds.some((a) => seedArtistIds.has(a));
        const inSeedHood = aIds.some((a) => seedNeighborhood.has(a));
        const triangles = primaryA ? graph.seedTriangleCount(primaryA, seedNeighborhood) : 0;

        // Super-genre alignment against fixed seed centroid (hard drop disjoint super-genres)
        let genreMult = 1.0;
        if (seedSuperGenres.size > 0 && primaryA) {
          const candSG = graph.artistGenres.get(primaryA);
          if (candSG && candSG.size > 0) {
            const j = jaccardSets(candSG, seedSuperGenres);
            if (j === 0 && !isSeedArt) continue;
            genreMult = 0.70 + 0.60 * j;
          }
        }

        // Anti-crossover-hub check: penalize tracks whose primary artist is NOT in seedNeighborhood and has < 2 triangles
        if (isSeedArt) graphScore *= (mode === "tight" ? 1.45 : 1.15);
        else if (inSeedHood || triangles >= 2) graphScore *= (mode === "tight" ? 1.30 : 1.15);
        else if (expandedArtists.size >= 3) {
          graphScore *= (mode === "tight" ? 0.08 : 0.35);
        }

        // Soft era tether (prevents 1970s/2000s whiplash unless seed spans eras)
        let eraMult = 1.0;
        if (seedMeanYear != null && fin(node.data?.year)) {
          const dy = Math.abs(node.data.year - seedMeanYear);
          const defaultWidth = mode === "tight" ? 10 : 16;
          // A playlist focused on one release period gives stronger evidence
          // about era than an equally sized collection spanning decades.
          const sigmaY = yearSpread == null ? defaultWidth : clamp(2 * yearSpread, 2, defaultWidth);
          eraMult = 0.55 + 0.45 * Math.exp(-(dy * dy) / (2 * sigmaY * sigmaY));
        }

        if (seedAlbums.has(node.data.album)) graphScore *= 1.25;
        const debiased = graphScore * genreMult * eraMult * debiasFactor(node.data, node.inDeg, betaAdapt);
        scores.set(id, {
          id,
          track: node.data,
          round: node.round,
          graphScore,
          debiased,
          hitSeeds,
          triangles,
          inSeedHood: isSeedArt || inSeedHood,
          distinctTypes,
          inDeg: node.inDeg,
        });
      }
      return { piGlobal, scores };
    }

    // Keep unvisited releases across rounds. An artist is fetched once, even
    // when its first release is empty or all top tracks are already seeds.
    const pendingAlbums = [];
    const featureRequests = new Set();
    async function hydrate(candidates) {
      if (!adapter.enrichAudioFeatures) return;
      const pending = new Map();
      for (const c of candidates) {
        if (audioDimensions(c.track) >= 3) continue;
        const id = trackIdFromUri(c.track.uri);
        if (!id || featureRequests.has(id)) continue;
        pending.set(id, c.track);
        featureRequests.add(id);
      }
      if (!pending.size) return;
      const features = await adapter.enrichAudioFeatures([...pending.keys()]);
      for (const [id, track] of pending) enrich(track, features?.[id]);
    }

    let selection;
    for (let r = 1; r <= limit; r++) {
      const kappa = kappas[Math.min(r - 1, kappas.length - 1)];
      const beam = beamWidths[Math.min(r - 1, beamWidths.length - 1)];

      let frontierTracks = [];
      let frontierArtists = [];

      if (r === 1) {
        // Avoid discarding the tail of a long playlist on the first expansion.
        const select = seeds.every(s => s.type === "playlist") ? sampleEvenly : (list, limit) => list.slice(0, limit);
        frontierTracks = select(seedTracks, beam);
        const aSet = new Set(seedArtistIds);
        for (const tr of frontierTracks) {
          for (const aId of tr.artistIds || []) aSet.add(aId);
        }
        frontierArtists = select([...aSet], Math.max(8, Math.ceil(beam * 0.6)));
      } else {
        const { scores } = scoreGraph();
        // Production catalog responses usually have no audio yet. Measure a
        // small graph shortlist before choosing which credits to follow.
        if ((adapter.getTrackCredits && r <= 2) || adapter.getExternalSimilar) {
          const shortlist = [...scores.values()]
            .filter(c => !expandedTracks.has(c.id) && !fromSource(c.track))
            .sort((a, b) => b.debiased - a.debiased).slice(0, beam * 2);
          await hydrate(shortlist);
        }
        const ranked = [...scores.values()]
          .filter((c) => !expandedTracks.has(c.id))
          .map((c) => ({
            ...c,
            frontier: c.debiased * Math.pow(vibeGate(c.track, vibeModel, modeCfg.sigmaVibe), kappa),
          }))
          .sort((a, b) => b.frontier - a.frontier);

        frontierTracks = ranked.slice(0, Math.ceil(beam * 0.5)).map((c) => c.track);

        // Candidate artists: combine top related artists + top-ranked track primary artists, gated by 4-layer anti-drift firewall
        const aCands = new Map();
        for (const c of ranked.slice(0, beam * 2)) {
          const aId = c.track.artistIds?.[0];
          if (aId && !expandedArtists.has(aId)) {
            aCands.set(aId, Math.max(aCands.get(aId) || 0, c.frontier));
          }
        }
        for (const sa of seedNeighborhood) {
          if (!expandedArtists.has(sa)) {
            aCands.set(sa, Math.max(aCands.get(sa) || 0, 0.01));
          }
        }
        for (const expA of expandedArtists) {
          for (const relA of graph.relatedMap.get(expA) || []) {
            if (!expandedArtists.has(relA)) {
              aCands.set(relA, Math.max(aCands.get(relA) || 0, 0.005));
            }
          }
        }

        const sortedArtists = [...aCands.entries()]
          .filter(([aId]) => canExpandArtist(aId, r))
          .sort((a, b) => {
            const triDiff = graph.seedTriangleCount(b[0], seedNeighborhood) - graph.seedTriangleCount(a[0], seedNeighborhood);
            if (triDiff !== 0 && r === 2) return triDiff;
            return b[1] - a[1];
          });

        // Spend more of the related-artist budget only on large, short results.
        const baseWidth = Math.min(modeCfg.maxRelatedExpand, Math.ceil(beam * 0.6));
        const width = r > requestedRounds ? Math.max(baseWidth, Math.min(18, Math.ceil(targetSize / 8))) : baseWidth;
        frontierArtists = sortedArtists.slice(0, width).map(([aId]) => aId);
      }

      if (r > requestedRounds) {
        const canScan = adapter.getAlbumTracks && pendingAlbums.some(item => !expandedAlbums.has(item.alb.uri));
        if (!(adapter.getArtistGraph && frontierArtists.length) && !canScan &&
            !(frontierTracks.length && (adapter.getExternalSimilar || (adapter.getTrackCredits && r <= 2)))) break;
        rounds = r;
      }
      onProgress({
        round: r,
        totalRounds: rounds,
        phase: `Round ${r}/${rounds}: crawling ${frontierArtists.length} artists & ${frontierTracks.length} tracks…`,
        candidates: [...graph.nodes.values()].filter((n) => n.type === "track").length,
        artistsExpanded: expandedArtists.size,
      });

      const albumsToScan = pendingAlbums;

      if (adapter.getArtistGraph) {
        for (const aUri of frontierArtists) {
          if (expandedArtists.has(aUri)) continue;
          expandedArtists.add(aUri);
          const ag = await adapter.getArtistGraph(aUri);
          if (!ag) continue;

          graph.ensureNode(aUri, "artist", { uri: aUri, name: ag.name || "", followers: ag.followers ?? null }, r);

          // Micro-genres -> super-genres + IDF-weighted tag nodes + hard disjoint super-genre veto
          if (Array.isArray(ag.genres) && ag.genres.length) {
            const sg = toSuperGenres(ag.genres);
            graph.artistGenres.set(aUri, sg);
            if (seedArtistIds.has(aUri)) {
              for (const g of sg) seedSuperGenres.add(g);
            } else if (seedSuperGenres.size > 0 && sg.size > 0 && jaccardSets(sg, seedSuperGenres) === 0) {
              seedNeighborhood.delete(aUri);
              continue;
            }
            for (const rawG of ag.genres.slice(0, 6)) {
              const gId = `genre:${String(rawG).toLowerCase().trim()}`;
              graph.ensureNode(gId, "genre", { name: rawG }, r);
              graph.addEdge(aUri, gId, 0.75, "micro_genre", true);
            }
          }

          // Top tracks (skip top-heavy hits in deep mode by keeping mix of top + lower-rank tracks)
          const topList = (ag.topTracks || []).slice(0, mode === "deep" ? 10 : 8);
          for (const tr of topList) {
            ingestTrack(tr, r, 0.90);
          }

          // Related artists (with Mutual Proximity boost when reciprocal)
          for (const rel of (ag.relatedArtists || []).slice(0, 12)) {
            if (!rel?.uri || rel.uri === aUri) continue;
            const mutual = graph.recordRelated(aUri, rel.uri);
            if (r === 1 && seedArtistIds.has(aUri)) seedNeighborhood.add(rel.uri);
            graph.ensureNode(rel.uri, "artist", rel, r);
            graph.addEdge(aUri, rel.uri, (rel.weight || 0.85) * (mutual ? 1.5 : 1.0), "related_artist", true);
          }

          // Artist's own studio albums & singles (deep cuts + true co-artist collaborators!)
          const ownAlbums = (ag.albums || [])
            .filter((alb) => alb?.uri && !expandedAlbums.has(alb.uri) && String(alb.type || "").toLowerCase() !== "compilation")
            .filter((alb) => seedIsHoliday || !HOLIDAY_ALBUM_RE.test(alb.name || ""))
            .sort((a, b) => {
              // Prefer studio albums over singles, and closer era to seed
              const typeScore = (x) => (String(x.type || "").toLowerCase() === "album" ? 1 : 0);
              if (typeScore(b) !== typeScore(a)) return typeScore(b) - typeScore(a);
              if (seedMeanYear != null) {
                const da = fin(a.year) ? Math.abs(a.year - seedMeanYear) : 20;
                const db = fin(b.year) ? Math.abs(b.year - seedMeanYear) : 20;
                return da - db;
              }
              return (b.year || 0) - (a.year || 0);
            });

          const maxAlb = seedArtistIds.has(aUri) ? modeCfg.maxAlbumsPerArtist + 1 : modeCfg.maxAlbumsPerArtist;
          const uniqueAlbums = [...new Map(ownAlbums.map(album => [album.uri, album])).values()];
          for (const [rank, alb] of uniqueAlbums.slice(0, maxAlb + (adaptive ? 4 : 0)).entries()) {
            albumsToScan.push({ alb, rank, priority: rank >= maxAlb ? 0 : seedArtistIds.has(aUri) ? 2 : 1 });
          }

          // AppearsOn (ONLY non-compilation, non-Various-Artists albums, strictly for seed artists in Round 1)
          if (r === 1 && seedArtistIds.has(aUri)) {
            const appears = (ag.appearsOn || [])
              .filter((alb) => alb?.uri && !expandedAlbums.has(alb.uri))
              .filter((alb) => !(alb.artistIds || []).includes(VARIOUS_ARTISTS_ID))
              .filter((alb) => seedIsHoliday || !HOLIDAY_ALBUM_RE.test(alb.name || ""))
              .slice(0, 3);
            for (const [rank, alb] of appears.entries()) {
              albumsToScan.push({ alb, rank, priority: 1.5, isAppearsOn: true });
            }
          }
        }
      }

      // Scan selected studio albums for deep cuts, album siblings, labels, and true collaborators
      if (adapter.getAlbumTracks && albumsToScan.length) {
        // First releases of new artists should beat the second releases
        // carried over from a crowded round. Keep bonus scans for last.
        albumsToScan.sort((a, b) => Number(a.priority === 0) - Number(b.priority === 0)
          || a.rank - b.rank || b.priority - a.priority);
        const budget = r === 1 ? 10 : r === 2 ? 8 : 5;
        // Keep room for deep cuts from the original artists alongside new neighbors.
        const bonus = r > requestedRounds ? Math.min(8, Math.floor(targetSize / 15)) : 0;
        let maxAlbumsThisRound = budget + bonus;
        if (adaptive && r > 1 && albumsToScan.slice(0, maxAlbumsThisRound).some(x => x.priority === 1)) {
          const backlog = albumsToScan.slice(maxAlbumsThisRound).filter(x => x.priority === 2 && x.rank > 0).slice(0, 3);
          for (const entry of backlog) albumsToScan.splice(albumsToScan.indexOf(entry), 1);
          albumsToScan.splice(maxAlbumsThisRound, 0, ...backlog);
          maxAlbumsThisRound += backlog.length;
        }
        let scannedAlb = 0;
        while (albumsToScan.length && scannedAlb < maxAlbumsThisRound) {
          const item = albumsToScan.shift();
          const albUri = item.alb.uri;
          if (expandedAlbums.has(albUri)) continue;
          expandedAlbums.add(albUri);
          scannedAlb++; // Empty and unavailable releases also consume request budget.

          const res = await adapter.getAlbumTracks(albUri);
          if (!res?.tracks?.length || String(res.type || "").toLowerCase() === "compilation") continue;

          graph.ensureNode(albUri, "album", { uri: albUri, name: res.name || item.alb.name || "", label: res.label || item.alb.label || null }, r);

          for (const tr of res.tracks) {
            // For appearsOn albums, only ingest tracks that actually feature a seed/scene artist (prevents off-genre album contamination)
            if (item.isAppearsOn) {
              const hasScene = (tr.artistIds || []).some((a) => seedNeighborhood.has(a) || seedArtistIds.has(a));
              if (!hasScene) continue;
            }
            const enriched = {
              ...tr,
              album: tr.album || albUri,
              albumName: tr.albumName || res.name || item.alb.name || "",
              albumType: tr.albumType || res.type || item.alb.type || "album",
              label: tr.label || res.label || item.alb.label || null,
              year: tr.year ?? res.year ?? item.alb.year ?? null,
            };
            ingestTrack(enriched, r, item.isAppearsOn ? 0.80 : 0.88, { from: albUri, weight: 0.70, type: "album_sibling" });
          }
        }
      }

      // Expand track credits (producers & writers) + optional external similar (e.g. Last.fm / MusicBrainz)
      const tracksToExpand = frontierTracks.filter((t) => t?.uri && !expandedTracks.has(t.uri)).slice(0, Math.max(5, Math.ceil(beam * 0.45)));
      for (const tr of tracksToExpand) {
        expandedTracks.add(tr.uri);
        if (adapter.getTrackCredits && r <= 2) {
          const credits = await adapter.getTrackCredits(trackIdFromUri(tr.uri));
          for (const cr of (credits || []).slice(0, 6)) {
            const role = String(cr.role || "producer").toLowerCase();
            const isProd = /prod/i.test(role);
            const cId = `credit:${isProd ? "producer" : "writer"}:${String(cr.name || "").toLowerCase().trim()}`;
            if (cId.endsWith(":")) continue;
            graph.ensureNode(cId, "credit", cr, r);
            graph.addEdge(tr.uri, cId, isProd ? 1.0 : 0.65, isProd ? "producer" : "writer", true);
            if (isProd) {
              if (seedTrackUris.has(tr.uri)) seedProducers.add(cId);
              for (const aId of tr.artistIds || []) {
                if (!artistProducerHits.has(aId)) artistProducerHits.set(aId, new Set());
                artistProducerHits.get(aId).add(cId);
              }
              // If the producer has a Spotify artist URI (e.g. Metro Boomin, Pi'erre Bourne, Kaytranada), add them to seedNeighborhood
              if (cr.uri && /^spotify:artist:/.test(cr.uri)) {
                if (seedTrackUris.has(tr.uri)) seedNeighborhood.add(cr.uri);
                graph.ensureNode(cr.uri, "artist", { uri: cr.uri, name: cr.name }, r);
                graph.addEdge(tr.uri, cr.uri, 0.95, "producer", true);
              }
            }
          }
        }
        if (adapter.getExternalSimilar) {
          const sims = await adapter.getExternalSimilar(tr, { round: r, mode });
          for (const hit of sims || []) {
            ingestTrack(hit, r, hit.weight || 0.85, { from: tr.uri, weight: hit.weight || 0.85, type: "track_sim" });
          }
        }
      }

      // Promote Round-1 multi-track collaborators into seedNeighborhood (never one-off crossover features!)
      if (r === 1) {
        for (const sa of seedArtistIds) {
          for (const nbr of graph.artistNeighbors.get(sa) || []) {
            const ci = graph.getCollabInfo(sa, nbr);
            if (ci.count >= 2 || ci.mutual || graph.isMutualRelated(sa, nbr)) {
              seedNeighborhood.add(nbr);
            }
          }
        }
      }

      if (r >= requestedRounds) {
        selection = await curate();
        if (selection.picked.length >= selection.needed) break;
      }
    }

    async function curate() {
      onProgress({
        round: rounds,
        totalRounds: rounds,
        phase: "Scoring Vibe DNA & curating final tracks…",
        candidates: [...graph.nodes.values()].filter((n) => n.type === "track").length,
        artistsExpanded: expandedArtists.size,
      });

      const { scores } = scoreGraph();
      const candidates = [...scores.values()].filter(c => !fromSource(c.track) && available(c.track));

      candidates.sort((a, b) => b.debiased - a.debiased);
      const enrichPool = candidates.slice(0, Math.max(targetSize * 3, 120));
      await hydrate(enrichPool);

      const maxDeb = enrichPool.reduce((m, c) => Math.max(m, c.debiased), 1e-9);
      const omega = modeCfg.omega;
      // Cluster fit rejects outliers. Within the cluster, also reward proximity
      // to an actual reference so popularity debiasing cannot dominate near ties.
      const references = seedTracks.map(extractVibeVector);
      function nearestReference(vec) {
        let nearest = Infinity;
        for (const ref of references) {
          if (vec.vals.slice(0, -1).filter((v,i) => fin(v) && fin(ref.vals[i])).length < 3) continue;
          const d2 = weightedDistSq(vec, ref);
          if (d2 != null) nearest = Math.min(nearest, d2);
        }
        return nearest;
      }
      function relevance(c, gate, nearest) {
        const normGraph = clamp(Math.pow(c.debiased / maxDeb, 0.55), 0.03, 1);
        // Missing data should not look like an excellent local match. A
        // partial observation gets less influence than a complete profile.
        const coverage = audioDimensions(c.track) / (PRIOR_WEIGHTS.length - 1);
        const local = fin(nearest) ? Math.exp(-nearest / 2) * (0.6 + 0.4 * coverage)
          : vibeModel.hasFeatures ? 0 : gate;
        return Math.pow(normGraph, 1 - omega) * Math.pow(gate, omega) * (1 - omega + omega * local);
      }

      const finalSeedTracks = includeSeeds
        ? seedTracks.slice(0, Math.max(1, Math.min(seedTracks.length, Math.floor(targetSize * 0.20))))
        : [];
      const eligible = c => {
        const nearest = nearestReference(extractVibeVector(c.track));
        const gate = vibeGate(c.track, vibeModel, modeCfg.sigmaVibe);
        // Use the same scale as vibeGate, but compare to an actual reference.
        // A centroid between distant styles can describe neither seed.
        const best = Math.exp(-nearest / (2 * PRIOR_WEIGHTS.length * modeCfg.sigmaVibe ** 2));
        if (mode === "tight") {
          if (best < modeCfg.vibeMin) return false;
        } else if (fin(nearest) && Math.max(best, gate) < modeCfg.vibeMin) {
          return false;
        }
        c.vibeGate = mode === "tight" ? best : gate;
        c.rel = relevance(c, c.vibeGate, nearest);
        return true;
      };
      const needed = Math.max(0, targetSize - finalSeedTracks.length);
      const options = {
        mode,
        seedArtistIds: [...seedArtistIds],
        singleArtistSeed: seeds.length === 1 && seeds[0].type === "artist",
      };
      const matches = enrichPool.filter(eligible);
      function selectStrict() {
        let discoveryPool = matches;
        if (expandedArtists.size >= 2) {
          const vetted = matches.filter(c => c.inSeedHood || c.triangles >= 2 || c.distinctTypes >= 2);
          if (vetted.length >= Math.min(targetSize, 12)) discoveryPool = vetted;
        }
        const picked = selectMMR(discoveryPool, needed, { ...options, strictDiversity: true });
        return { picked, discoveryPool };
      }

      // Count usable picks after artist and album caps. One prolific artist
      // can otherwise fill the entire shortlist and hide available alternatives.
      let { picked, discoveryPool } = selectStrict();
      if (adaptive && picked.length < needed && candidates.length > enrichPool.length) {
        const counts = new Map();
        function rankByArtist(c) {
          const key = artistKey(c.track);
          const rank = counts.get(key) || 0;
          counts.set(key, rank + 1);
          return { c, rank };
        }
        picked.forEach(rankByArtist);
        const next = candidates.slice(enrichPool.length).map(rankByArtist)
          .sort((a, b) => a.rank - b.rank).slice(0, Math.max(100, targetSize)).map(x => x.c);
        await hydrate(next);
        enrichPool.push(...next);
        matches.push(...next.filter(eligible));
        ({ picked, discoveryPool } = selectStrict());
      }
      return { picked, options, discoveryPool, needed, enrichPool, finalSeedTracks };
    }

    const { options, discoveryPool, needed, enrichPool, finalSeedTracks } = selection;
    let picked = selection.picked;
    if (!opts.strictDiversity && picked.length < needed && discoveryPool.length > picked.length) {
      picked = selectMMR(discoveryPool, needed, options);
    }
    const tracks = [...finalSeedTracks, ...picked.map((p) => p.track)];
    const roundBreakdown = { 0: finalSeedTracks.length, 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const p of picked) {
      const rb = p.round || 1;
      roundBreakdown[rb] = (roundBreakdown[rb] || 0) + 1;
    }

    return {
      tracks,
      vibeModel,
      stats: {
        mode,
        rounds,
        requestedRounds,
        extraRounds: rounds - requestedRounds,
        diversityRelaxed: picked.length > selection.picked.length,
        artistsExpanded: expandedArtists.size,
        albumsScanned: expandedAlbums.size,
        playlistsScanned: 0, // Zero user playlists crawled
        graphTracks: [...graph.nodes.values()].filter((n) => n.type === "track").length,
        graphArtists: [...graph.nodes.values()].filter((n) => n.type === "artist").length,
        selectedCount: tracks.length,
        targetSize,
        audioCoverage: tracks.length ? tracks.filter(t => audioDimensions(t) >= 3).length / tracks.length : 0,
        candidateAudioCoverage: enrichPool.length ? enrichPool.filter(c => audioDimensions(c.track) >= 3).length / enrichPool.length : 0,
        discoveries: picked.length,
        seedMeanPop: Math.round(seedMeanPop),
        betaAdapt: Number(betaAdapt.toFixed(2)),
        roundBreakdown,
        avgVibeGate: picked.length
          ? Number((picked.reduce((s, p) => s + (p.vibeGate || 0), 0) / picked.length).toFixed(2))
          : null,
      },
    };
  }

  // Offline playlist quality evaluator (for CI regression tests & diagnostics)
  function evaluatePlaylist(tracks, seedTracks = [], opts = {}) {
    const list = tracks || [];
    const n = list.length;
    if (!n) return { count: 0, pollutionRate: 0, duplicateCount: 0, maxArtistShare: 0, ils: 0, seedSimilarity: 0, epc: 0 };

    let polluted = 0;
    const keys = new Set();
    let duplicates = 0;
    const artistCounts = new Map();

    for (const t of list) {
      if (!isCleanTrack(t, opts)) polluted++;
      const k = trackDedupKey(t);
      if (keys.has(k)) duplicates++;
      else keys.add(k);
      const a = (t.artistIds && t.artistIds[0]) || primaryArtistKey(t) || t.uri;
      artistCounts.set(a, (artistCounts.get(a) || 0) + 1);
    }

    let maxArtist = 0;
    for (const cnt of artistCounts.values()) if (cnt > maxArtist) maxArtist = cnt;

    // Intra-List Similarity (ILS) via vibe cosine similarity
    let simSum = 0, pairs = 0;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        simSum += cosineSimVibe(list[i], list[j]);
        pairs++;
      }
    }
    const ils = pairs ? simSum / pairs : 1;

    // Seed-to-List Similarity
    const model = fitVibeModel(seedTracks.length ? seedTracks : list.slice(0, 1));
    const seedSimilarity = list.reduce((s, t) => s + vibeGate(t, model, 2.25), 0) / n;

    // Expected Popularity Complement (EPC@K, popularity-debiased novelty)
    let epcNum = 0, epcDen = 0;
    for (let k = 0; k < n; k++) {
      const disc = 1 / Math.log2(k + 2);
      const popNorm = fin(list[k].popularity) ? clamp(list[k].popularity / 100, 0, 1) : 0.5;
      epcNum += disc * (1 - popNorm);
      epcDen += disc;
    }

    return {
      count: n,
      pollutionRate: Number((polluted / n).toFixed(3)),
      duplicateCount: duplicates,
      maxArtistShare: Number((maxArtist / n).toFixed(3)),
      ils: Number(ils.toFixed(3)),
      seedSimilarity: Number(seedSimilarity.toFixed(3)),
      epc: epcDen ? Number((epcNum / epcDen).toFixed(3)) : 0,
    };
  }

  function createQueue({ concurrency = 4, minIntervalMs = 300 } = {}) {
    let running = 0;
    let lastStart = 0;
    let coolUntil = 0;
    const pending = [];

    const pump = () => {
      while (running < concurrency && pending.length) {
        const now = Date.now();
        const wait = Math.max(coolUntil - now, lastStart + minIntervalMs - now);
        if (wait > 0) {
          setTimeout(pump, Math.min(wait, 2147483647));
          return;
        }
        const job = pending.shift();
        running++;
        lastStart = Date.now();
        Promise.resolve().then(job.fn)
          .then(job.resolve, job.reject)
          .finally(() => {
            running--;
            pump();
          });
      }
    };

    return {
      run: (fn) => new Promise((resolve, reject) => { pending.push({ fn, resolve, reject }); pump(); }),
      backoff: (ms) => { coolUntil = Math.max(coolUntil, Date.now() + Math.max(ms, 500)); },
    };
  }

  return {
    MODES,
    EDGE_TAU,
    VARIOUS_ARTISTS_ID,
    normalizeTitle,
    trackDedupKey,
    trackIdFromUri,
    artistIdFromUri,
    extractETI,
    toSuperGenres,
    available,
    isCleanTrack,
    dedupeCandidates,
    extractVibeVector,
    fitVibeModel,
    vibeGate,
    MusicGraph,
    computeBetaAdapt,
    selectMMR,
    crawl,
    evaluatePlaylist,
    createQueue,
  };
})();


// Spicetify transport adapter for DJMixCrawler v2 (Zero User Playlists).
// Uses ONLY musical/editorial Spotify signals:
// - Spicetify.GraphQL Pathfinder (queryArtistOverview, getAlbum, queryTrackCreditsGroupedModal)
// - Spicetify.CosmosAsync + Bearer-token Web API fallback (tracks, artists, albums)
// - Platform.PlaylistAPI ONLY when the user explicitly supplies their own playlist as a seed.
const DJMixCrawlerAdapter = (() => {
  const VARIOUS_ARTISTS_ID = "spotify:artist:0LyfQWJT6nXafLPZqxe9Of";
  const CREDITS_CACHE_PREFIX = "djm-credits-v3:";
  const CREDITS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  const PRODUCER_ROLE_RE = /\b(produced by|producer|co-?producer|executive\s+producer|productor|produtor|producteur|produzent|beatmaker)\b/i;
  const WRITER_ROLE_RE = /\b(written by|writer|songwriter|composer|lyricist|compositor|autor|auteur)\b/i;

  let blockedUntil = 0;
  function checkQuota(response) {
    const error = response?.errors?.[0] || response?.error || response;
    const status = [response?.status, error?.status, error?.extensions?.http?.status, response?.response?.status, error?.code].some(n => Number(n) === 429);
    if (status || /rate[ _-]*limit|too many requests|\b429\b/i.test([error?.message, error?.extensions?.code].join(" "))) {
      const headers = response?.headers || response?.response?.headers || error?.headers;
      const raw = headers?.get?.("Retry-After") ?? headers?.["retry-after"] ?? headers?.["Retry-After"];
      const ms = Number.isFinite(Number(raw)) ? Number(raw) * 1000 : Date.parse(raw) - Date.now();
      blockedUntil = Math.max(blockedUntil, Date.now() + (ms > 0 ? ms : 30000));
    }
    const seconds = Math.ceil((blockedUntil - Date.now()) / 1000);
    if (seconds > 0) throw Error(`Spotify request limit reached. Try again in ${seconds}s.`);
  }

  function create({ Spicetify, Core, Crawler, audioFeatures, getToken, log = () => {} }) {
    const Platform = Spicetify.Platform;
    const spQueue = Crawler.createQueue({ concurrency: 4, minIntervalMs: 260 });
    const mem = new Map();
    const pending = new Map();
    const diag = { calls: 0, ok: 0, failures: 0, creditsRequested: 0, creditsFound: 0, errors: [] };

    const durations = [];
    async function request(operation) {
      checkQuota();
      const start = Date.now();
      diag.calls++;
      try {
        const result = await operation();
        checkQuota(result);
        return result;
      } catch (error) {
        checkQuota(error);
        throw error;
      } finally {
        durations.push(Date.now() - start);
      }
    }

    const recordErr = (tag, detail) => {
      diag.failures++;
      if (diag.errors.length < 15) diag.errors.push(`${tag}: ${detail}`);
    };

    const cached = async (key, fn) => {
      if (mem.has(key)) return mem.get(key);
      const failures = diag.failures;
      if (pending.has(key)) return pending.get(key);
      const task = fn();
      pending.set(key, task);
      try {
        const val = await task;
        if (diag.failures === failures && val && (!Array.isArray(val) || val.length)) {
          // Artist overviews can include a large discography on long playlist scans.
          if (mem.size >= 192) mem.delete(mem.keys().next().value);
          mem.set(key, val);
        }
        return val;
      } finally {
        pending.delete(key);
      }
    };

    function readLocalCache(key) {
      try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(CREDITS_CACHE_PREFIX + key) : null;
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && parsed.ts && Date.now() - parsed.ts < CREDITS_TTL_MS) return parsed.data;
      } catch { /* ignore */ }
      return null;
    }

    function writeLocalCache(key, data) {
      try {
        if (typeof localStorage !== "undefined") {
          localStorage.setItem(CREDITS_CACHE_PREFIX + key, JSON.stringify({ ts: Date.now(), data }));
        }
      } catch { /* ignore quota */ }
    }

    async function cosmosGet(url) {
      return spQueue.run(async () => {
        if (Spicetify.CosmosAsync?.get) {
          for (let attempt = 0; attempt < 2; attempt++) {
            try {
              const res = await request(() => Spicetify.CosmosAsync.get(url));
              const status = res?.status || res?.error?.status;
              if (res && !res.error && !(typeof status === "number" && status >= 400)) {
                diag.ok++;
                return res;
              }
              recordErr("cosmos", `${status || "err"} ${url.slice(0, 64)}`);
              break;
            } catch (e) {
              checkQuota(e);
              recordErr("cosmos-throw", `${e?.message || e} ${url.slice(0, 64)}`);
              if (attempt < 1) await new Promise((r) => setTimeout(r, 350));
            }
          }
        }
        if (getToken && typeof fetch === "function" && url.startsWith("https://api.spotify.com/")) {
          try {
            checkQuota();
            const tok = await getToken(false);
            if (tok) {
              const r = await request(() => fetch(url, { headers: { Authorization: `Bearer ${tok}` },
                signal: globalThis.AbortSignal?.timeout?.(12000) }));
              if (r.ok) {
                const json = await r.json();
                diag.ok++;
                return json;
              }
              recordErr("fetch", `${r.status} ${url.slice(0, 64)}`);
            }
          } catch (e) {
            checkQuota(e);
            recordErr("fetch-throw", `${e?.message || e} ${url.slice(0, 64)}`);
          }
        }
        return null;
      });
    }

    function findGqlDef(...names) {
      const defs = Spicetify.GraphQL?.Definitions;
      if (!defs) return null;
      for (const n of names) if (defs[n]) return defs[n];
      const lower = names.map((x) => x.toLowerCase());
      for (const k of Object.keys(defs)) if (lower.includes(k.toLowerCase())) return defs[k];
      return null;
    }

    async function gqlCall(defNames, variables, context) {
      const def = findGqlDef(...defNames);
      if (!def || !Spicetify.GraphQL?.Request) {
        recordErr("gql-missing", defNames.join("|"));
        return null;
      }
      return spQueue.run(async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const res = await request(() => context
              ? Spicetify.GraphQL.Request(def, variables, context)
              : Spicetify.GraphQL.Request(def, variables));
            if (res?.data) {
              diag.ok++;
              return res.data;
            }
            const errMsg = res?.errors?.[0]?.message || res?.error?.message || "no-data";
            recordErr("gql", `${def.name || defNames[0]}: ${errMsg}`);
            return null;
          } catch (e) {
            checkQuota(e);
            recordErr("gql-throw", `${def.name || defNames[0]}: ${e?.message || e}`);
            if (attempt < 1) await new Promise((r) => setTimeout(r, 350));
          }
        }
        return null;
      });
    }

    function normArtistUri(a) {
      if (!a) return null;
      if (a.uri && /^spotify:artist:[a-zA-Z0-9]+$/.test(a.uri)) return a.uri;
      if (a.id && /^[a-zA-Z0-9]{22}$/.test(a.id)) return `spotify:artist:${a.id}`;
      return null;
    }

    const itemsOf = value => Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : [];

    function parseYearFromRelease(obj) {
      if (!obj) return null;
      if (typeof obj.year === "number" && obj.year > 1900 && obj.year < 2100) return obj.year;
      const iso = obj.isoString || obj.releaseDate?.isoString || obj.release_date || obj.date?.isoString || "";
      if (iso) {
        const y = Number(String(iso).slice(0, 4));
        if (Number.isFinite(y) && y > 1900 && y < 2100) return y;
      }
      if (typeof obj.date?.year === "number" && obj.date.year > 1900 && obj.date.year < 2100) return obj.date.year;
      return null;
    }

    function normTrack(raw, albumCtx = null) {
      if (!raw) return null;
      const t = raw.track || raw.itemV2?.data || raw;
      const uri = t.uri;
      if (!uri || !/^spotify:track:[a-zA-Z0-9]+$/.test(uri)) return null;
      if (!Crawler.available(raw) || !Crawler.available(t)) return null;

      const rawArtists = [
        ...(Array.isArray(t.artists?.items) ? t.artists.items : Array.isArray(t.artists) ? t.artists : []),
        ...(Array.isArray(t.firstArtist?.items) ? t.firstArtist.items : []),
        ...(Array.isArray(t.otherArtists?.items) ? t.otherArtists.items : []),
        ...(Array.isArray(t.artistsWithRoles?.items) ? t.artistsWithRoles.items.map((x) => x.artist || x) : []),
      ];
      const seenA = new Set();
      const artists = [];
      const artistIds = [];
      for (const item of rawArtists) {
        const a = item?.artist || item;
        if (!a) continue;
        const aUri = normArtistUri(a);
        const aName = a.profile?.name || a.name || "";
        const dedupKey = aUri || aName.toLowerCase();
        if (!dedupKey || seenA.has(dedupKey)) continue;
        seenA.add(dedupKey);
        if (aName) artists.push(aName);
        if (aUri) artistIds.push(aUri);
      }

      const durMs = t.duration?.totalMilliseconds ?? t.duration?.milliseconds ?? t.duration_ms ?? null;
      const albObj = t.albumOfTrack || t.album || albumCtx || {};
      const yr = parseYearFromRelease(albObj) ?? parseYearFromRelease(t.release) ?? albumCtx?.year ?? null;
      const albTypeRaw = albObj.album_type || albObj.type || albumCtx?.type || "";
      const albumType = albTypeRaw ? String(albTypeRaw).toLowerCase() : null;
      const albumName = albObj.name || albumCtx?.name || "";
      const albumUri = albObj.uri || albumCtx?.uri || "";
      const label = albObj.label || albumCtx?.label || null;
      const albumArtistIds = itemsOf(albObj.artists ?? albumCtx?.artistIds)
        .map((a) => (typeof a === "string" ? a : normArtistUri(a)))
        .filter(Boolean);

      const playcount = Number(t.playcount);
      const pop = typeof t.popularity === "number" && Number.isFinite(t.popularity)
        ? t.popularity
        : (Number.isFinite(playcount) && playcount > 0 ? Math.max(5, Math.min(100, Math.round(Math.log10(playcount) * 11))) : null);

      const explicit = typeof t.explicit === "boolean"
        ? t.explicit
        : (t.contentRating?.label === "EXPLICIT" ? true : (t.contentRating?.label === "NONE" ? false : null));

      const attr = raw.playlistAudioAttributes || t.playlistAudioAttributes || raw.audioAttributes || t.audioAttributes || null;
      const cam = Core.parseCamelot(attr?.key?.camelotKey) || Core.parseCamelot(t.key?.camelotKey);

      return {
        uri,
        title: t.name || "",
        artists,
        artistIds,
        album: albumUri || albumName,
        albumName,
        albumType,
        albumArtistIds,
        label,
        explicit,
        durationMs: durMs,
        year: yr,
        popularity: pop,
        isrc: t.external_ids?.isrc || t.isrc || null,
        bpm: attr?.bpm || t.bpm || null,
        cam,
        keySource: cam ? "v2" : null,
      };
    }

    function extractReleases(groupItems, fallbackType = null) {
      const out = [];
      for (const item of groupItems || []) {
        const list = item?.releases?.items || (item?.uri ? [item] : []);
        for (const r of list) {
          if (!r?.uri || !/^spotify:album:[a-zA-Z0-9_]+$/.test(r.uri)) continue;
          const rType = String(r.album_type || r.type || fallbackType || "").toLowerCase();
          if (rType === "compilation" || r.album_group === "compilation" || !Crawler.available(r)) continue;
          const rArtists = itemsOf(r.artists).map(normArtistUri).filter(Boolean);
          if (rArtists.includes(VARIOUS_ARTISTS_ID)) continue;
          const rNames = itemsOf(r.artists).map((a) => a?.profile?.name || a?.name || "");
          if (rNames.some((n) => /^various artists$/i.test(n))) continue;
          out.push({
            uri: r.uri,
            name: r.name || "",
            type: rType || "album",
            label: r.label || null,
            year: parseYearFromRelease(r),
            totalTracks: r.tracks?.totalCount ?? r.total_tracks ?? null,
            artistIds: rArtists,
          });
        }
      }
      return out;
    }

    function artistGenres(artist) {
      const raw = artist?.profile?.genres ?? artist?.genres;
      const tags = new Map();
      for (const entry of itemsOf(raw)) {
        const name = typeof entry === "string" ? entry : entry?.name;
        if (typeof name === "string" && name.trim()) tags.set(name.trim().toLowerCase(), name.trim());
      }
      return [...tags.values()];
    }

    const overview = uri => cached(`overview:${uri}`, async () => {
      if (!findGqlDef("queryArtistOverview")) return null;
      const data = await gqlCall(["queryArtistOverview"], { uri, locale: "", includePrerelease: false, preReleaseV2: false, includeMusicVideoPreviews: false });
      return data?.artistUnion || (await gqlCall(["queryArtistOverview"], { uri, locale: "" }))?.artistUnion;
    });

    const webArtist = id => cached(`webArtist:${id}`, () => cosmosGet(`https://api.spotify.com/v1/artists/${id}`));

    const adapter = {
      getDiagnostics: () => ({
        ...diag, errors: [...diag.errors],
        p95Ms: durations.slice().sort((a,b)=>a-b)[Math.ceil(durations.length * 0.95) - 1] ?? null,
      }),

      getTrack: (uri) => cached(`tr:${uri}`, async () => {
        const data = await gqlCall(["getTrack", "fetchTrack"], { uri });
        if (!Crawler.available(data?.trackUnion || data?.track)) return null;
        const gqlTr = normTrack(data?.trackUnion || data?.track);
        if (gqlTr && gqlTr.artistIds.length) return gqlTr;
        const id = Crawler.trackIdFromUri(uri);
        if (id) {
          const web = await cosmosGet(`https://api.spotify.com/v1/tracks/${id}`);
          const webTr = normTrack(web);
          if (webTr) {
            return gqlTr
              ? {
                  ...gqlTr,
                  ...webTr,
                  artists: webTr.artists.length ? webTr.artists : gqlTr.artists,
                  artistIds: webTr.artistIds.length ? webTr.artistIds : gqlTr.artistIds,
                }
              : webTr;
          }
        }
        return gqlTr || null;
      }),

      // A missing genre is unknown. Avoid loading discography and top-track fallbacks for filters.
      getArtistGenres: (uri) => cached(`genres:${uri}`, async () => {
        if (!/^spotify:artist:[a-zA-Z0-9]+$/.test(uri)) return null;
        const known = mem.get(`art:${uri}`)?.genres;
        if (known?.length) return known;
        const genres = artistGenres(await overview(uri));
        if (genres.length) return genres;
        const fallback = artistGenres(await webArtist(Crawler.artistIdFromUri(uri)));
        return fallback.length ? fallback : null;
      }),

      getArtistGraph: (artistUri) => cached(`art:${artistUri}`, async () => {
        const id = Crawler.artistIdFromUri(artistUri);
        const u = await overview(artistUri);
        let name = u?.profile?.name || "";
        let genres = mem.get(`genres:${artistUri}`) || artistGenres(u);
        let followers = u?.stats?.followers ?? null;
        let topTracks = (u?.discography?.topTracks?.items || [])
          .map((it) => normTrack(it))
          .filter(Boolean);
        let relatedArtists = (u?.relatedContent?.relatedArtists?.items || [])
          .map((raw) => {
            const a = raw?.artist || raw;
            const uri = normArtistUri(a);
            return uri ? { uri, name: a?.profile?.name || a?.name || "", weight: 0.85 } : null;
          })
          .filter(Boolean);

        // Discography albums + singles ONLY (no compilations, no discoveredOn, no user playlists)
        const albums = [
          ...extractReleases(u?.discography?.albums?.items, "album"),
          ...extractReleases(u?.discography?.singles?.items, "single"),
          ...extractReleases(u?.discography?.popularReleasesAlbums?.items, "album"),
        ];
        const appearsOn = extractReleases(u?.relatedContent?.appearsOn?.items, "album");

        // Supplement with Web API /v1/artists/{id} for genres/followers/fallback metadata
        if (id && (!name || !topTracks.length)) {
          const webArt = await webArtist(id);
          if (webArt) {
            if (!name && webArt.name) name = webArt.name;
            if (!genres.length) genres = artistGenres(webArt);
            if (followers == null && typeof webArt.followers?.total === "number") followers = webArt.followers.total;
          }
          if (!topTracks.length) {
            const webTop = await cosmosGet(`https://api.spotify.com/v1/artists/${id}/top-tracks?market=from_token`)
              || await cosmosGet(`https://api.spotify.com/v1/artists/${id}/top-tracks`);
            topTracks = (webTop?.tracks || []).map((t) => normTrack(t)).filter(Boolean);
          }
        }
        if (id && !albums.length) {
          const webAlb = await cosmosGet(`https://api.spotify.com/v1/artists/${id}/albums?include_groups=album,single&limit=10`);
          albums.push(...extractReleases(webAlb?.items));
        }

        if (!name && !topTracks.length && !relatedArtists.length && !albums.length) return null;
        return {
          uri: artistUri,
          name,
          genres,
          followers,
          topTracks,
          relatedArtists,
          albums,
          appearsOn,
        };
      }),

      getAlbumTracks: (albumUri) => cached(`alb:${albumUri}`, async () => {
        const id = /^spotify:album:([a-zA-Z0-9_]+)$/.exec(albumUri)?.[1];
        const empty = { uri: albumUri, type: "album", tracks: [] };
        if (!id) return empty;
        const url = `https://api.spotify.com/v1/albums/${id}`;
        const data = await gqlCall(["getAlbum", "queryAlbumTracks"], { uri: albumUri, locale: "", offset: 0, limit: 50 }, { persistCache: true });
        let album = data?.albumUnion;
        if (album && !Crawler.available(album)) return empty;
        if (String(album?.type).toLowerCase() === "compilation") return { ...empty, type: "compilation" };
        let page = album?.tracksV2 || album?.tracks;
        // Some clients expose album metadata without its track connection.
        if (!page?.items?.length) {
          album = await cosmosGet(url);
          page = album?.tracks;
        }
        if (!album || !Crawler.available(album)) return empty;
        const artists = itemsOf(album.artists);
        const artistIds = artists.map(normArtistUri).filter(Boolean);
        const type = String(album.album_type || album.type || "album").toLowerCase();
        if (type === "compilation" || artistIds.includes(VARIOUS_ARTISTS_ID))
          return { ...empty, type: "compilation" };
        const ctx = { uri: albumUri, name: album.name || "", type, label: album.label || null,
          year: parseYearFromRelease(album), artistIds };
        const tracks = new Map();
        // Count raw rows for offsets, including unavailable and repeated tracks.
        // Bound very long releases and never follow URLs from catalog payloads.
        let offset = 0;
        const total = page?.totalCount ?? page?.total ?? album.total_tracks;
        for (let i = 0; i < 3; i++) {
          if (i) page = await cosmosGet(`${url}/tracks?offset=${offset}&limit=50`);
          if (!Array.isArray(page?.items) || !page.items.length || (page.offset ?? offset) !== offset) break;
          for (const item of page.items) {
            const track = normTrack(item, ctx);
            if (track && !tracks.has(track.uri)) tracks.set(track.uri, track);
          }
          offset += page.items.length;
          if (Number.isInteger(total) ? offset >= total : !page.next) break;
        }
        return { ...ctx, tracks: [...tracks.values()] };
      }),

      getTrackCredits: (trackUriOrId) => cached(`cr:${trackUriOrId}`, async () => {
        const id = Crawler.trackIdFromUri(trackUriOrId) || trackUriOrId;
        if (!id) return [];
        diag.creditsRequested++;
        const hit = readLocalCache(id);
        if (hit?.length) { diag.creditsFound++; return hit; }

        const uri = `spotify:track:${id}`;
        const data = await gqlCall(
          ["queryTrackCreditsGroupedModal", "queryTrackCredits", "getTrackCredits"],
          { trackUri: uri, uri, contributorsLimit: 100, contributorsOffset: 0 }
        );
        const credits = [];
        const groups = data?.trackUnion?.credits?.roleCredits
          || data?.track?.credits?.roleCredits
          || data?.trackCredits?.roleCredits
          || data?.credits?.roleCredits
          || [];
        const seen = new Map();
        const list = x => Array.isArray(x) ? x : x?.items || [];
        function add(entry, label) {
          const person = entry?.artist || entry?.contributor || entry;
          const name = person?.profile?.name || person?.name || entry?.name;
          const roleName = String(label?.name || label?.title || label?.role || label || "").replace(/_/g, " ");
          const role = PRODUCER_ROLE_RE.test(roleName) ? "producer" : WRITER_ROLE_RE.test(roleName) ? "writer" : null;
          const key = role + ":" + name;
          if (!role || !name) return;
          const uri = normArtistUri(person) || normArtistUri(person?.reference) || normArtistUri(entry) || normArtistUri(entry?.reference);
          if (seen.has(key)) {
            seen.get(key).uri ??= uri;
            return;
          }
          const credit = { role, name, uri };
          seen.set(key, credit);
          credits.push(credit);
        }
        for (const grp of list(groups)) {
          for (const entry of list(grp.artists || grp.contributors || grp.items)) add(entry, grp.roleTitle || grp.role);
        }
        for (const entry of list(data?.trackUnion?.creditsTrait?.contributors)) {
          add(entry, entry.role || entry.roleTitle);
          for (const role of list(entry.roles)) add(entry, role);
        }
        if (credits.length) { diag.creditsFound++; writeLocalCache(id, credits); }
        return credits;
      }),

      // Only used when the user explicitly picks one of their own playlists as a seed
      getPlaylistTracks: async playlistUri => {
        let contents;
        try {
          const read = extra => spQueue.run(() => request(() =>
            Platform.PlaylistAPI.getContents(playlistUri, { offset: 0, limit: 10000, filter: "", ...extra })));
          try {
            contents = await read({ trackExtensions: [222] });
          } catch (e) {
            checkQuota(e);
            contents = await read({});
          }
          if (contents?.items) diag.ok++;
        } catch (e) {
          checkQuota(e);
          recordErr("pl-api", e.message);
        }
        let items = contents?.items, totalTracks = contents?.totalLength;
        if (!Array.isArray(items) || items.length !== totalTracks || (contents.offset ?? 0) !== 0) {
          // Never combine pages from potentially different revisions.
          const data = await gqlCall(["fetchPlaylist"], { uri: playlistUri, offset: 0, limit: 10000 });
          items = data?.playlistV2?.content?.items;
          totalTracks = data?.playlistV2?.content?.totalCount;
        }
        if (!Array.isArray(items) || items.length !== totalTracks) throw Error("Incomplete seed playlist. Reload and try again.");
        const uris = items.map(i => (i?.track || i?.itemV2?.data || i)?.uri);
        if (uris.some(uri => !uri)) throw Error("Some seed entries could not be identified.");
        return { totalTracks, readCount: items.length, uris, tracks: items.map(it => normTrack(it)).filter(Boolean) };
      },

      enrichAudioFeatures: async (trackIds) => {
        const unique = [...new Set((trackIds || []).filter(Boolean))];
        if (!unique.length || !audioFeatures) return {};
        const out = {};
        try {
          const { features } = await audioFeatures(unique);
          for (const id of unique) {
            const a = features?.[id];
            if (!a) continue;
            out[id] = {
              bpm: a.tempo ?? null, cam: Core.camelot(a.key, a.mode), keySource: "v1",
              energy: a.energy ?? null, danceability: a.danceability ?? null, valence: a.valence ?? null,
              acousticness: a.acousticness ?? null, instrumentalness: a.instrumentalness ?? null,
              speechiness: a.speechiness ?? null, loudness: a.loudness ?? null, liveness: a.liveness ?? null,
              timeSignature: a.time_signature ?? null,
            };
          }
        } catch (e) {
          checkQuota(e);
          recordErr("audio", e.message);
        }
        return out;
      },
    };
    return adapter;
  }

  return { create, VARIOUS_ARTISTS_ID };
})();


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
// A filter describes what to keep. Missing evidence on any active dimension
// protects the row, even if a different dimension is outside the requested range.
const DJMixFilter = (() => {
  const labels = values => [...new Set((values || []).filter(x => typeof x === "string")
    .map(x => x.trim().toLowerCase()).filter(Boolean))];
  const supported = t => (t.type == null || t.type === "track") &&
    /^spotify:track:[a-zA-Z0-9]+$/.test(t.uri) && !t.isLocal && !t.is_local;
  const unit = x => Number.isFinite(x) && x >= 0 && x <= 1;
  const positive = x => Number.isFinite(x) && x > 0;
  const year = x => Number.isInteger(x) && x >= 1000 && x <= 9999;

  function classify(tracks, Core) {
    return tracks.map(t => {
      const features = {};
      for (const key of ["energy", "danceability", "acousticness", "instrumentalness", "speechiness", "valence"])
        if (unit(t[key])) features[key] = t[key];
      if (positive(t.bpm)) features.bpm = t.bpm;
      if (positive(t.durationMs)) features.durationMs = t.durationMs;
      return {
        ...t,
        genres: labels(t.genres),
        vibe: supported(t) ? Core.classifyTrackVibe(features)?.top ?? null : null,
      };
    });
  }

  function evaluate(tracks, filters = {}) {
    const vibes = new Set(labels(filters.vibes)), genres = new Set(labels(filters.genres));
    const bounds = [
      ["bpm", filters.minBpm, filters.maxBpm, positive],
      ["year", filters.minYear, filters.maxYear, year],
      ["energy", filters.minEnergy, filters.maxEnergy, unit],
    ].filter(([, min, max]) => min != null || max != null);
    for (const [field, min, max, valid] of bounds) {
      if ((min != null && !valid(min)) || (max != null && !valid(max)) ||
          (min != null && max != null && min > max)) throw Error("Invalid " + field + " range");
    }

    const keep = [], remove = [], unknown = [];
    for (const t of tracks) {
      let missing = !supported(t), matches = true;
      if (vibes.size && !t.vibe) missing = true;
      else if (vibes.size && !vibes.has(t.vibe)) matches = false;
      if (genres.size && !t.genres?.some(g => genres.has(g))) {
        if (!t.genres?.length || t.genresIncomplete) missing = true;
        else matches = false;
      }
      for (const [field, min, max, valid] of bounds) {
        const x = t[field];
        if (!valid(x)) missing = true;
        else if ((min != null && x < min) || (max != null && x > max)) matches = false;
      }
      if (missing) unknown.push(t);
      (missing || matches ? keep : remove).push(t);
    }
    return { keep, remove, unknown };
  }

  const same = (a, b) => a.length === b.length &&
    a.every((e, i) => e.uid === b[i].uid && e.uri === b[i].uri);

  // The caller holds the playlist lock and supplies the confirmed preview.
  // Spotify uses URI-based removal when no row UID is supplied.
  async function removeVerified(uri, snapshot, remove, playlists, api) {
    const before = snapshot.items.map(({ uid, uri }) => ({ uid, uri }));
    const rows = snapshot.items.filter(supported);
    const byUid = new Map(rows.map(t => [t.uid, t.uri]));
    const targets = remove.map(({ uid, uri }) => ({ uid, uri }));
    if (before.some(t => typeof t.uid !== "string" || !t.uid.trim() || !t.uri) ||
        new Set(before.map(t => t.uid)).size !== before.length ||
        targets.some(t => !t.uri || byUid.get(t.uid) !== t.uri || !byUid.delete(t.uid)))
      throw Error("Cannot verify playlist entries for removal");
    if (!targets.length) return snapshot;
    const removed = new Set(targets.map(t => t.uid));
    const expected = before.filter(t => !removed.has(t.uid));
    if (!expected.length) throw Error("Cannot remove the entire playlist");
    const current = await playlists.read(uri);
    if (!same(before, current.items)) throw Error("Playlist changed since preview. No removals sent.");

    // One write only. A stale read may be retried, never the removal itself.
    try {
      await api.remove(uri, targets);
      for (const delay of [0, 150, 350, 750, 1250]) {
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        const after = await playlists.read(uri);
        if (same(expected, after.items)) return after;
        if (!same(before, after.items)) throw Error("Unexpected playlist changes.");
      }
      throw Error("Spotify still shows the old playlist.");
    } catch (e) {
      throw Error("Removal unconfirmed. Check Custom order before retrying. " + e.message);
    }
  }

  return { classify, evaluate, removeVerified };
})();
// Keep extension styles local to the confirmation and transient progress strip.
const DJMixUI = (() => {
  const style = document.createElement("style");
  style.textContent = `
dialog.djm-confirm,.djm-progress{box-sizing:border-box;background:linear-gradient(155deg,#20332b,#1d1d1d 24%,#1d1d1d);color:#fff;border:1px solid #ffffff14;box-shadow:0 18px 64px #0009;font-family:inherit}
dialog.djm-confirm{margin:auto;padding:22px;width:min(496px,calc(100vw - 28px));max-height:90vh;border-radius:16px;overflow:auto}
.djm-confirm::backdrop{background:#000b;backdrop-filter:blur(4px)}
.djm-confirm .djm-brand,.djm-progress{display:flex;align-items:center;gap:10px}
.djm-confirm .djm-brand{letter-spacing:.25px;color:#48e782;font-size:14px;font-weight:700}
.djm-confirm .djm-disc,.djm-progress .djm-disc{display:block;flex:none;width:24px;height:24px;border-radius:50%;background:radial-gradient(circle,#171717 8%,#45e783 10% 33%,transparent 35%),repeating-radial-gradient(circle,transparent 0 3px,#ffffff30 3px 4px),conic-gradient(#111,#666,#111,#555,#111);box-shadow:0 0 0 1px #ffffff50}
.djm-confirm h2{font-family:inherit;font-weight:800;font-size:26px;line-height:1.18;margin:18px 0 6px;letter-spacing:-.6px;color:white}
.djm-confirm .djm-name,.djm-progress small{display:block;font-size:14px;color:#c4c4c4;overflow-wrap:anywhere;line-height:1.45}
.djm-confirm label{gap:10px;display:flex;align-items:center;justify-content:space-between;font-size:14px;font-weight:700;margin:16px 0 12px}
.djm-confirm select{max-width:62%;text-overflow:ellipsis;background:#161616;color:white;font:inherit;border:1px solid #696969;padding:8px 12px;border-radius:8px;cursor:pointer;color-scheme:dark}
.djm-confirm table{width:100%;font-size:14px;font-variant-numeric:tabular-nums;border-collapse:collapse}
.djm-confirm :is(th,td){color:#c9c9c9;text-align:right;padding:5px 0}
.djm-confirm :is(th,td):first-child{text-align:left}
.djm-confirm th{font-size:12px;border-bottom:1px solid #ffffff29;padding-bottom:8px}
.djm-confirm td:last-child{color:white;font-weight:700}
.djm-confirm th:last-child{color:#48e782}
.djm-confirm .djm-dna{background:#191919;border:1px solid #ffffff12;border-radius:10px;padding:10px 12px;margin:0 0 12px;font-size:12px;line-height:1.45}
.djm-confirm .djm-dna-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.djm-confirm .djm-dna-pill{background:#214434;color:#7ff5ab;font-weight:700;padding:2px 8px;border-radius:999px}
.djm-confirm .djm-dna-meta{color:#c9c9c9;font-variant-numeric:tabular-nums}
.djm-confirm .djm-dna-vibes{color:#e6e6e6;margin-top:5px}
.djm-confirm .djm-dna-flags{color:#f5c56b;margin-top:3px;font-size:11px}
.djm-confirm .djm-status{display:block;margin-top:8px;font-size:12px;line-height:1.4;color:#bbb}
.djm-confirm details{margin-top:10px;font-size:13px;color:#ddd}
.djm-confirm summary{cursor:pointer;color:#7ff5ab;padding:4px 0}
.djm-confirm .djm-review{max-height:175px;overflow:auto;overscroll-behavior:contain}
.djm-confirm .djm-review div{padding:7px 0;border-top:1px solid #ffffff20;overflow-wrap:anywhere}
.djm-confirm .djm-review small{display:block;color:#c5c5c5;margin-top:3px}
.djm-confirm input[type=number]{width:110px;color:white;background:#131313;padding:6px;border:1px solid #666;border-radius:6px}
.djm-confirm input[type=checkbox]{accent-color:#1ed760}
.djm-filter h2{overflow-wrap:anywhere}
.djm-filter strong{font-size:14px}
.djm-filter .djm-range{display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;align-items:center;margin:7px 0}
.djm-filter .djm-range input[type=number],.djm-filter input[type=text]{width:100%;box-sizing:border-box;min-width:0;font:inherit;color:#fff;background:#151515;padding:8px 10px;border:1px solid #555;border-radius:8px;color-scheme:dark}
.djm-filter input[type=text]{max-width:62%}
.djm-filter .djm-dna{margin:14px 0 4px;color:#7ff5ab;font-weight:700;font-size:13px}
.djm-filter .djm-pills{max-height:164px}
.djm-filter .djm-vibes{max-height:none}
.djm-filter .djm-pills:empty{display:none}
.djm-filter button:disabled{opacity:.58;cursor:default}
dialog.djm-confirm.djm-tune{width:min(568px,calc(100vw - 28px))}
.djm-confirm .djm-listen,.djm-confirm .djm-nav,.djm-confirm .djm-tabs{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
.djm-confirm .djm-tabs{margin:10px 0 6px}
.djm-confirm .djm-tabs button{background:#262626;color:#d0d0d0;padding:6px 12px;min-height:32px;font-size:12px}
.djm-confirm .djm-tabs button.djm-tab-on{background:#214434;color:#7ff5ab}
.djm-confirm .djm-pills{display:flex;flex-wrap:wrap;gap:5px;max-height:74px;overflow:auto;padding:4px 2px;margin:4px 0 8px;overscroll-behavior:contain}
.djm-confirm .djm-pill{display:inline-flex;align-items:center;gap:5px;background:#222;color:#d4d4d4;border:1px solid #ffffff16;border-radius:999px;padding:4px 10px;min-height:28px;font-size:12px;font-variant-numeric:tabular-nums}
.djm-confirm .djm-pill:hover:not(:disabled){background:#303030}
.djm-confirm .djm-pill.is-cur{border-color:#48e782;background:#1f382b;color:#fff;box-shadow:0 0 0 1px #48e78266}
.djm-confirm .djm-pill .djm-dot{width:7px;height:7px;border-radius:50%;background:#666;flex:none}
.djm-confirm .djm-pill.is-prop .djm-dot{background:#48e782}
.djm-confirm .djm-pill.is-edit .djm-dot{background:#f5c56b}
.djm-confirm .djm-pill.is-saved .djm-dot{background:#1ed760}
.djm-confirm .djm-nav{justify-content:space-between;background:#191919;border:1px solid #ffffff12;border-radius:10px;padding:6px 8px;margin:6px 0}
.djm-confirm .djm-nav button{background:#2c2c2c;color:white;padding:6px 12px;min-height:34px;font-size:13px}
.djm-confirm .djm-nav button:hover:not(:disabled){background:#3d3d3d}
.djm-confirm .djm-nav-mid{display:flex;align-items:center;gap:6px;font-size:12px;color:#cfcfcf;font-variant-numeric:tabular-nums}
.djm-confirm .djm-badge{background:#2b2b2b;color:#d8d8d8;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700}
.djm-confirm .djm-badge.is-prop{background:#214434;color:#7ff5ab}
.djm-confirm .djm-badge.is-edit{background:#3b3119;color:#f5c56b}
.djm-confirm .djm-badge.is-saved{background:#183a27;color:#48e782}
.djm-confirm .djm-ab{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}
.djm-confirm .djm-ab-col{background:#171717;border:1px solid #ffffff16;border-radius:10px;padding:10px 12px;font-size:12px;line-height:1.45;cursor:pointer;transition:border-color .15s,background .15s}
.djm-confirm .djm-ab-col:hover{background:#1f1f1f}
.djm-confirm .djm-ab-col.is-edit-card{border-color:#48e78244;background:#16241d}
.djm-confirm .djm-ab-col.is-custom-card{border-color:#f5c56b55;background:#242016}
.djm-confirm .djm-ab-col.is-playing-auto{border-color:#7cb7ff;box-shadow:0 0 0 1px #7cb7ff88;background:#16202e}
.djm-confirm .djm-ab-col.is-playing-edit{border-color:#1ed760;box-shadow:0 0 0 1px #1ed76099;background:#173123}
.djm-confirm .djm-ab-top{display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:4px;font-weight:700;font-size:11px;letter-spacing:.3px;text-transform:uppercase;color:#bdbdbd}
.djm-confirm .djm-ab-col.is-edit-card .djm-ab-top{color:#7ff5ab}
.djm-confirm .djm-ab-col.is-custom-card .djm-ab-top{color:#f5c56b}
.djm-confirm .djm-live{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;font-size:10px;font-weight:800;background:#1ed760;color:#051309}
.djm-confirm .djm-live.is-auto{background:#7cb7ff;color:#061324}
.djm-confirm .djm-ab-main{font-size:13px;font-weight:700;color:#fff;font-variant-numeric:tabular-nums}
.djm-confirm .djm-ab-sub{font-size:11px;color:#b8b8b8;font-variant-numeric:tabular-nums;margin-top:2px}
.djm-confirm .djm-grid3{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0}
.djm-confirm .djm-grid3 label{flex-direction:column;align-items:stretch;gap:4px;margin:0;font-size:12px;font-weight:600;color:#c9c9c9}
.djm-confirm .djm-grid3 input[type=number]{width:100%;box-sizing:border-box}
.djm-confirm .djm-listen{margin-top:8px}
.djm-confirm .djm-listen button{background:#333;color:white;padding:8px 14px;min-height:38px;font-size:13px}
.djm-confirm .djm-listen button:hover:not(:disabled){background:#444}
.djm-confirm .djm-listen button.djm-btn-accent{background:#214434;color:#7ff5ab}
.djm-confirm .djm-listen button.djm-btn-accent:hover:not(:disabled){background:#295742}
.djm-confirm .djm-listen button.is-playing-edit{background:#1ed760;color:#051309;box-shadow:0 0 0 2px #1ed76055}
.djm-confirm .djm-listen button.is-playing-auto{background:#7cb7ff;color:#061324;box-shadow:0 0 0 2px #7cb7ff55}
.djm-confirm .djm-listen button.djm-btn-save1{background:#1ed760;color:#051309;margin-left:auto}
.djm-confirm .djm-listen button.djm-btn-save1:hover:not(:disabled){background:#3be477}
.djm-confirm .djm-warn-row{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin:8px 0}
.djm-confirm .djm-warn-row p{margin:0;flex:1;font-size:13px}
.djm-confirm .djm-warn-row button{background:#3b3119;color:#f5c56b;padding:5px 10px;min-height:30px;font-size:12px}
.djm-confirm button:disabled{opacity:.45;cursor:not-allowed}
.djm-confirm ol{padding:4px 14px;margin:12px 0 0;background:#191919;border-radius:10px;list-style:none}
.djm-confirm li{display:flex;align-items:center;gap:12px;padding:10px 0;font-size:14px;line-height:1.4}
.djm-confirm li+li{border-top:1px solid #ffffff12}
.djm-confirm li span{flex:1;min-width:0}
.djm-confirm li strong,.djm-confirm li small{display:block;text-overflow:ellipsis;white-space:nowrap;overflow:hidden}
.djm-confirm li small,.djm-confirm li>i{color:#bcbcbc;font-size:12px;font-style:normal;font-variant-numeric:tabular-nums}
.djm-confirm li b{background:#214434;color:#7ff5ab;padding:2px 6px;font-size:12px;border-radius:4px}
.djm-confirm p{font-size:14px;line-height:1.5;margin:14px 0 16px;color:#ccc}
.djm-confirm footer{position:sticky;bottom:0;background:#1d1d1d;box-shadow:0 12px 0 12px #1d1d1d;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px}
.djm-confirm button{cursor:pointer;font-family:inherit;font-size:14px;font-weight:700;border:0;background:transparent;color:white;border-radius:30px;padding:12px 20px;min-height:44px}
.djm-confirm footer button:last-child{color:#051309;background:#1ed760}
.djm-confirm button:hover:not(:disabled){background:#383838}
.djm-confirm footer button:last-child:hover:not(:disabled){background:#3be477}
.djm-confirm button:focus-visible{outline:2px solid white;outline-offset:3px}
.djm-stack{position:fixed;z-index:99999;bottom:110px;left:50%;transform:translateX(-50%);width:min(340px,90vw);pointer-events:none}
.djm-progress{gap:16px;margin-top:8px;border-radius:12px;padding:15px 20px;font-size:14px}
.djm-progress .djm-disc{width:32px;height:32px}
@media(max-width:420px),(max-height:550px){
  dialog.djm-confirm{padding:18px}
  .djm-confirm h2{margin-top:12px;font-size:21px}
  .djm-confirm table{font-size:12px}
  .djm-confirm ol{margin-top:10px;padding:2px 10px}
  .djm-confirm li{gap:8px;padding:8px 0}
  .djm-confirm p{margin:14px 0 16px}
  .djm-confirm button{padding:9px 11px}
  .djm-confirm footer{gap:4px}
  .djm-confirm select{font-size:13px;padding:8px}
  .djm-confirm .djm-name{font-size:13px}
}
@media(max-height:930px){
  dialog.djm-confirm{padding:18px 22px}
  .djm-confirm h2{margin-top:10px;font-size:23px}
  .djm-confirm li{padding:6px 0}
  .djm-confirm label{margin:10px 0}
  .djm-confirm :is(th,td){padding:3px 0}
  .djm-confirm p{margin:10px 0;font-size:13px}
}
@media(max-height:760px){
  .djm-confirm ol{display:flex;gap:8px;padding:10px}
  .djm-confirm li{flex:1;min-width:0;padding:0}
  .djm-confirm li+li{border:0}
  .djm-confirm li i,.djm-confirm li b,.djm-confirm li small{display:none}
  .djm-confirm li strong{font-size:12px}
  .djm-confirm p{margin:10px 0;font-size:13px}
  .djm-confirm label{margin:8px 0}
}
@media(prefers-reduced-motion:no-preference){.djm-progress .djm-disc{animation:djm-spin 2s linear infinite}}
@keyframes djm-spin{to{transform:rotate(360deg)}}
`;
  document.head.append(style);

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  const stack = element("div", "", "djm-stack");
  const active = new Map();
  function progress(uri, title, detail) {
    if (!active.has(uri)) {
      const row = element("div", "", "djm-progress");
      row.setAttribute("role", "status");
      const text = element("div");
      const heading = element("strong"), sub = element("small");
      text.append(heading, sub);
      row.append(element("i", "", "djm-disc"), text);
      stack.append(row);
      if (!active.size) document.body.append(stack);
      active.set(uri, { row, heading, sub });
    }
    const { heading, sub } = active.get(uri);
    heading.textContent = title;
    sub.textContent = detail;
  }

  function clear(uri) {
    active.get(uri)?.row.remove();
    active.delete(uri);
    if (!active.size) stack.remove();
  }

  const presets = {
    auto: "Automatic", journey: "Journey", warmup: "Warm-up",
    peak: "Peak time", cooldown: "Cool-down", chill: "Chill",
  };

  function comparison(before, after) {
    const table = element("table");
    table.setAttribute("aria-label", "Mix comparison");
    const pct = (x) => Math.round(x * 100) + "%";
    const metrics = [
      ["Energy arc fit", r => r.arcFit == null ? "—" : r.arcFit + "/100"],
      ["Transition estimate", (r) => r.fluidityScore != null ? r.fluidityScore + "/100" : "—"],
      ["Basic Camelot matches", (r) => r.keyPairs ? pct(r.basicPairs / r.keyPairs) : "—"],
      ["Tempo jumps > 6% (folded)", (r) => r.bpmPairs ? r.badBpmJumps + " / " + r.bpmPairs : "—"],
      ["Avg. energy change", (r) => r.meanEnergyStep == null ? "—" : pct(r.meanEnergyStep)],
      ["Artist repeats", (r) => r.artistPairs ? String(r.artistPingPongs) : "—"],
    ];
    const head = element("tr");
    for (const text of ["Transitions", "Before", "After"]) head.append(element("th", text));
    table.append(head);
    for (const [name, format] of metrics) {
      const row = element("tr");
      row.append(element("td", name), element("td", format(before)), element("td", format(after)));
      table.append(row);
    }
    return table;
  }

  function cueText(cue) {
    const style = cue.preset === "Slam" ? "Quick cut" : cue.preset === "Smooth Crossfade" ? "Short fade" : cue.preset;
    return cue.bars ? style + " · " + cue.bars + " bars" : "Cut without overlap";
  }

  function manualReview(cues) {
    const details = element("details");
    details.append(element("summary", "Review by ear · " + cues.length + (cues.length === 1 ? " transition" : " transitions")));
    const rows = element("div", "", "djm-review");
    rows.setAttribute("tabindex", "0");
    details.append(rows);
    details.ontoggle = () => {
      if (!details.open || rows.children.length) return;
      for (const cue of cues) {
        const row = element("div", "#" + cue.index + " " + cue.from + " → " + cue.to);
        row.append(element("small", cueText(cue) + " · " + cue.reason));
        rows.append(row);
      }
    };
    return details;
  }

  function opening(tracks, cues = []) {
    const list = element("ol");
    list.setAttribute("aria-label", "First tracks in the mix");
    tracks.forEach((track, i) => {
      const row = element("li"), info = element("span");
      const position = track.position ?? i + 1;
      const cue = i > 0 ? cues.find(c => c.index === position - 1) : null;
      const sub = (track.artists || []).join(", ") + (cue ? ` · ${cueText(cue)}` : "");
      info.append(element("strong", track.title || "Untitled"), element("small", sub));
      row.append(element("i", String(position)), info);
      if (track.bpm) row.append(element("i", Math.round(track.bpm) + " BPM"));
      if (track.cam) row.append(element("b", DJMixCore.camStr(track.cam)));
      list.append(row);
    });
    return list;
  }

  function confirm(name, action, count, review, offerBalanced = false) {
    const dialog = element("dialog", "", "djm-confirm");
    dialog.setAttribute("aria-label", action);
    const brand = element("div", "", "djm-brand");
    brand.append(element("i", "", "djm-disc"), element("span", "DJ Mix"));
    dialog.append(brand, element("h2", action + "?"),
      element("div", `${name} · ${count} ${review ? "tracks" : "items"}`, "djm-name"));

    dialog.append(element("p", action.startsWith("Create ") ? "Your original playlist stays unchanged." :
      "This changes the order for everyone. Avoid edits until the update finishes."));
    const actions = element("footer");
    const label = review ? (review.existing ? "Apply mix" : "Create copy") :
      action.startsWith("Create ") ? "Create playlist" : action.startsWith("Restore ") ? "Restore order" : action;
    const cancel = element("button", "Cancel"), accept = element("button", label);
    let current = review?.first;
    let closed = false;
    if (review) {
      const field = element("label", "Energy arc");
      const select = element("select");
      for (const key of DJMixCore.ARC_PRESETS) {
        const option = element("option", presets[key]);
        option.value = key;
        select.append(option);
      }
      select.value = current.preset;
      field.append(select);
      const vibeField = element("label", "Group by vibe");
      const vibeBox = document.createElement("input");
      vibeBox.type = "checkbox";
      vibeBox.checked = !!current.groupByVibe;
      vibeBox.style.cssText = "width:18px;height:18px;accent-color:#1ed760;cursor:pointer";
      vibeField.append(vibeBox);
      const preview = element("div");
      const status = element("small", "", "djm-status");
      status.setAttribute("role", "status");
      function dnaCard(dna, activePreset) {
        if (!dna || !dna.hasData) return null;
        const box = element("div", "", "djm-dna");
        const top = element("div", "", "djm-dna-top");
        const recommended = dna.recommendedPreset === "journey" && count > 60 ? "Cycles" : presets[dna.recommendedPreset];
        const arcTag = activePreset === "auto" ? `Auto → ${recommended || "Journey"}` : (presets[activePreset] || activePreset);
        top.append(element("span", `${dna.mixProfileLabel} · ${arcTag}`, "djm-dna-pill"));
        const bpmStr = dna.medianBpm ? `${Math.round(dna.medianBpm)} BPM${dna.bpmIqr ? ` (IQR ${Math.round(dna.bpmIqr)})` : ""}` : "";
        top.append(element("span", [bpmStr, dna.mood].filter(Boolean).join(" · "), "djm-dna-meta"));
        box.append(top);
        if (dna.topVibes?.length) {
          const vibes = dna.topVibes.map((v) => `${v.label} ${Math.round(v.share * 100)}%`).join(" · ");
          box.append(element("div", vibes, "djm-dna-vibes"));
        }
        if (dna.flags?.length) {
          box.append(element("div", dna.flags.join(" · "), "djm-dna-flags"));
        }
        return box;
      }
      function render() {
        const card = dnaCard(review.dna, current.preset);
        const nodes = [comparison(current.before || review.before, current.report), opening(current.opening, current.cues)];
        if (card) nodes.unshift(card);
        const manual = (current.cues || []).filter(c => c.manual);
        if (manual.length) nodes.push(manualReview(manual));
        preview.replaceChildren(...nodes);
        const c = current.report.coverage;
        status.textContent = (c ? `Tempo + key on ${c.measuredPairs}/${c.pairs} transitions · Both cues on ${c.cuePairs}/${c.pairs}. Vocals ${c.vocal}/${c.total} · Mixability ${c.mixability}/${c.total}. ` : "") +
          "Estimates for music only. Spotify controls playback.";
      }
      render();
      const recalc = async () => {
        if (select.disabled || closed) return;
        select.disabled = vibeBox.disabled = accept.disabled = true;
        status.textContent = "Updating preview…";
        accept.textContent = "Calculating…";
        try {
          const next = await review.calculate(select.value, vibeBox.checked);
          if (closed) return;
          current = next;
          render();
        } catch {
          if (closed) return;
          select.value = current.preset;
          vibeBox.checked = !!current.groupByVibe;
          status.textContent = "Could not update. Showing the previous mix.";
        } finally {
          if (!closed) {
            select.disabled = vibeBox.disabled = accept.disabled = false;
            accept.textContent = label;
          }
        }
      };
      select.onchange = recalc;
      vibeBox.onchange = recalc;
      dialog.append(field, vibeField, preview, status);
    }
    cancel.onclick = () => dialog.close();
    accept.onclick = () => { if (!accept.disabled) dialog.close("apply"); };
    actions.append(cancel);
    if (offerBalanced) {
      dialog.append(element("p", "Try Balanced to search again with broader matches. You can review the count before saving."));
      const retry = element("button", "Try Balanced");
      retry.onclick = () => dialog.close("balanced");
      actions.append(retry);
    }
    actions.append(accept);
    dialog.append(actions);
    document.body.append(dialog);
    return new Promise((resolve) => {
      dialog.onclose = () => {
        closed = true;
        dialog.remove();
        if (offerBalanced && dialog.returnValue === "balanced") return resolve("balanced");
        resolve(dialog.returnValue === "apply" && (current ?? true));
      };
      dialog.showModal();
    });
  }

  function filterModal(snapshot, tracks, tagGenres) {
    const dialog = element("dialog", "", "djm-confirm djm-filter");
    dialog.setAttribute("aria-label", "Filter playlist");
    const brand = element("div", "", "djm-brand");
    brand.append(element("i", "", "djm-disc"), element("span", "DJ Mix · Filter playlist"));
    const controls = element("div"), summary = element("div", "", "djm-dna");
    summary.setAttribute("aria-live", "polite");
    const preview = element("div"), note = element("p"), footer = element("footer");
    const back = element("button", "Cancel"), next = element("button", "Review");
    footer.append(back, next);
    dialog.append(brand, element("h2", snapshot.name), controls, summary, preview, note, footer);
    let classified = DJMixFilter.classify(tracks, DJMixCore);
    let closed = false, loading = false, review = null, result = null;
    const vibes = new Set(), genres = new Set();
    const vibeList = element("div", "", "djm-pills djm-vibes"), genreList = element("div", "", "djm-pills");
    const tags = element("button", "Load artist genres", "djm-pill");
    function choices(list, selected, values, names = {}) {
      const counts = new Map();
      for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
      for (const [id, n] of [...counts].sort((a,b) => b[1] - a[1])) {
        const btn = element("button", (names[id] || id) + " · " + n, "djm-pill");
        btn.setAttribute("aria-pressed", "false");
        btn.onclick = () => {
          if (selected.has(id)) selected.delete(id);
          else selected.add(id);
          btn.setAttribute("aria-pressed", String(selected.has(id)));
          btn.className = "djm-pill" + (selected.has(id) ? " is-cur" : "");
          update();
        };
        list.append(btn);
      }
      return counts.size;
    }
    const labels = Object.fromEntries(DJMixCore.VIBE_ARCHETYPES.map(v => [v.id, v.label]));
    controls.append(element("p", "Keep any selected vibe and any selected genre within your ranges."),
      element("strong", "Estimated vibe"), vibeList, tags, genreList);
    if (!choices(vibeList, vibes, classified.map(t => t.vibe), labels))
      vibeList.append(element("small", "Not enough audio data", "djm-status"));
    tags.onclick = async () => {
      loading = tags.disabled = true;
      update();
      try {
        const tagged = await tagGenres(tracks, (n, total) => {
          tags.textContent = "Reading artists · " + n + " / " + total;
        }, () => closed);
        if (closed) return;
        classified = DJMixFilter.classify(tagged, DJMixCore);
        tags.textContent = choices(genreList, genres, classified.flatMap(t => t.genres))
          ? "Artist genres" : "No artist genres available";
      } catch {
        tags.textContent = "Genres unavailable · Retry";
        tags.disabled = false;
      } finally {
        loading = false;
        if (!closed) update();
      }
    };
    const fields = [];
    for (const [key, label, scale] of [["Bpm","BPM",1], ["Energy","Energy %",100], ["Year","Year",1]]) {
      const row = element("div", "", "djm-range");
      row.append(element("strong", label));
      for (const bound of ["min","max"]) {
        const input = element("input");
        input.type = "number";
        input.step = key === "Bpm" ? "any" : "1";
        input.placeholder = bound;
        input.setAttribute("aria-label", label + " " + bound);
        input.oninput = () => update();
        row.append(input);
        fields.push({input, key: bound + key, scale});
      }
      controls.append(row);
    }
    const target = element("select"), targetRow = element("label", "Destination");
    for (const [value, text] of [["copy","New playlist"],["existing","Current playlist"]]) {
      const option = element("option", text);
      option.value = value;
      option.disabled = value === "existing" && !snapshot.canEdit;
      target.append(option);
    }
    target.onchange = () => update();
    targetRow.append(target);
    const name = element("input"), nameRow = element("label", "Name");
    name.type = "text";
    name.maxLength = 100;
    name.value = (snapshot.name + " · Filtered").slice(0,100);
    name.oninput = () => update();
    nameRow.append(name);
    controls.append(targetRow, nameRow);
    const tracksByUid = new Set(tracks.map(t => t.uid));
    const other = snapshot.items.filter(t => !tracksByUid.has(t.uid));
    function update() {
      const existing = target.value === "existing";
      nameRow.style.display = existing ? "none" : "";
      const rules = { vibes: [...vibes], genres: [...genres] };
      next.disabled = true;
      note.textContent = existing ? "Unclassified entries stay in place. Review removals before saving."
        : "Only matches are copied. The copy gets new dates and attribution.";
      try {
        for (const {input, key, scale} of fields) {
          if (input.validity?.badInput || input.validity?.stepMismatch) throw Error("Check your ranges");
          if (input.value) rules[key] = Number(input.value) / scale;
        }
        const {keep, remove, unknown} = DJMixFilter.evaluate(classified, rules);
        const matches = keep.length - unknown.length;
        summary.textContent = matches + " matches · " + remove.length + " outside · " +
          (unknown.length + other.length) + " unclassified";
        next.disabled = loading || !matches || (existing ? !remove.length || !snapshot.canEdit : !name.value.trim()) ||
          (!vibes.size && !genres.size && Object.keys(rules).length === 2);
        return { existing, name: name.value.trim(), classified, rules, keep, remove, unknown };
      } catch (e) { summary.textContent = e.message; }
    }
    function showGroup(label, rows, open) {
      if (!rows.length) return;
      const group = element("details"), list = element("div", "", "djm-review");
      group.open = open;
      group.append(element("summary", label + " · " + rows.length), list);
      for (const t of rows) {
        const row = element("div", t.title || t.name || t.uri);
        row.append(element("small", [t.artists?.map(a => a.name || a).join(", "), labels[t.vibe],
          t.genres?.join(", "), t.bpm && Math.round(t.bpm) + " BPM",
          t.energy != null && Math.round(t.energy * 100) + "% energy", t.year].filter(Boolean).join(" · ")));
        list.append(row);
      }
      preview.append(group);
    }
    back.onclick = () => {
      if (!review) return dialog.close();
      review = null;
      preview.replaceChildren();
      controls.hidden = false;
      back.textContent = "Cancel";
      next.textContent = "Review";
      next.style.background = "";
      update();
    };
    next.onclick = event => {
      if (next.disabled || event?.detail > 1) return;
      if (review) { result = review; return dialog.close(); }
      const state = update();
      if (!state || next.disabled) return;
      review = state;
      controls.hidden = true;
      const { existing, keep, remove, unknown } = state;
      const uncertain = new Set(unknown.map(t => t.uid));
      const matches = keep.filter(t => !uncertain.has(t.uid));
      if (existing) showGroup("Remove", remove, true);
      showGroup(existing ? "Keep" : "Copy", matches, !existing);
      showGroup(existing ? "Keep unclassified" : "Skip unclassified", unknown.concat(other), false);
      note.textContent = existing
        ? "This removes tracks for everyone. DJ Mix cannot undo removals. Remaining entries keep their dates and contributors."
        : "Create “" + state.name + "” with new dates and attribution. The original stays untouched.";
      back.textContent = "Back";
      next.textContent = existing ? "Remove " + remove.length : "Create copy";
      next.style.background = existing ? "#ff948e" : "";
      dialog.scrollTop = 0;
      back.focus?.();
    };
    update();
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.onclose = () => { closed = true; dialog.remove(); resolve(result); };
      dialog.showModal();
    });
  }

  function crawlerModal(initialSeeds, { defaultName = "", onClearSeeds } = {}) {
    const dialog = element("dialog", "", "djm-confirm");
    dialog.setAttribute("aria-label", "DJ Mix Seed Crawler");
    const brand = element("div", "", "djm-brand");
    brand.append(element("i", "", "djm-disc"), element("span", "DJ Mix · Seed Crawler"));
    dialog.append(brand, element("h2", "Build playlist from seeds"));

    let seeds = [...initialSeeds];
    const seedWrap = element("div");
    seedWrap.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;margin:10px 0 14px";
    const typeTag = { track: "Track", artist: "Artist", playlist: "Playlist" };

    const actions = element("footer");
    const clearBtn = element("button", "Clear tray");
    const cancel = element("button", "Cancel");
    const accept = element("button", "Start crawl");

    const renderSeeds = () => {
      seedWrap.replaceChildren();
      if (!seeds.length) {
        seedWrap.append(element("small", "No seeds selected. Right-click any track, artist, or playlist to add seeds.", "djm-status"));
        accept.disabled = true;
        return;
      }
      accept.disabled = false;
      seeds.forEach((s, idx) => {
        const chip = element("span");
        chip.style.cssText = "display:inline-flex;align-items:center;gap:6px;background:#191919;border:1px solid #ffffff22;border-radius:999px;padding:4px 10px;font-size:12px;color:#eee;max-width:100%";
        const badge = element("b", typeTag[s.type] || s.type);
        badge.style.cssText = "color:#7ff5ab;font-size:10px;text-transform:uppercase;letter-spacing:.4px";
        const label = element("span", s.name || s.uri.split(":").pop());
        label.style.cssText = "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:180px";
        const rm = element("button", "×");
        rm.type = "button";
        rm.setAttribute("aria-label", "Remove " + (s.name || s.uri));
        rm.style.cssText = "min-height:0;padding:0 4px;font-size:15px;color:#aaa;background:transparent;border:0;cursor:pointer";
        rm.onclick = () => { seeds.splice(idx, 1); renderSeeds(); };
        chip.append(badge, label, rm);
        seedWrap.append(chip);
      });
    };

    const nameRow = element("label", "Playlist name");
    const nameInput = document.createElement("input");
    nameInput.type = "text";
    nameInput.value = defaultName || `DJ Crawl — ${seeds[0]?.name || "Custom Mix"}`;
    nameInput.style.cssText = "background:#161616;color:white;font:inherit;border:1px solid #696969;padding:8px 10px;border-radius:8px;width:58%;font-weight:400";
    nameRow.append(nameInput);

    const makeSelectRow = (labelText, options, value) => {
      const row = element("label", labelText);
      const sel = element("select");
      for (const [val, txt] of options) {
        const opt = element("option", txt);
        opt.value = String(val);
        sel.append(opt);
      }
      sel.value = String(value);
      row.append(sel);
      return { row, sel };
    };

    const roundsCtl = makeSelectRow("Initial rounds", [[1, "1 round (fast)"], [2, "2 rounds"], [3, "3 rounds"], [4, "4 rounds (deep)"]], 3);
    const sizeCtl = makeSelectRow("Target tracks", [[30, "30 tracks"], [50, "50 tracks"], [75, "75 tracks"], [100, "100 tracks"], [150, "150 tracks"]], 50);
    const modeCtl = makeSelectRow("Discovery mode", [
      ["tight", "Tight"],
      ["balanced", "Balanced"],
      ["deep", "Deep Cuts"],
    ], "balanced");

    const checkRow = (labelText, checked) => {
      const row = element("label", labelText);
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = checked;
      box.style.cssText = "width:18px;height:18px;accent-color:#1ed760;cursor:pointer";
      row.append(box);
      return { row, box };
    };
    const incSeedsCtl = checkRow("Include seed tracks", true);
    const autoMixCtl = checkRow("Order with DJ Mix", true);

    const note = element("p", "If needed, DJ Mix searches up to two extra rounds, then allows more repeats by artist. Tight requires matching audio. Review any shortfall before saving.");

    clearBtn.onclick = () => { seeds = []; onClearSeeds?.(); renderSeeds(); };
    cancel.onclick = () => dialog.close();
    accept.onclick = () => { if (!accept.disabled) dialog.close("crawl"); };
    actions.append(clearBtn, cancel, accept);

    dialog.append(seedWrap, nameRow, roundsCtl.row, sizeCtl.row, modeCtl.row, incSeedsCtl.row, autoMixCtl.row, note, actions);
    renderSeeds();
    document.body.append(dialog);
    return new Promise((resolve) => {
      dialog.onclose = () => {
        dialog.remove();
        if (dialog.returnValue !== "crawl" || !seeds.length) return resolve(null);
        resolve({
          seeds,
          name: nameInput.value.trim() || `DJ Crawl — ${seeds[0]?.name || "Custom Mix"}`,
          rounds: Number(roundsCtl.sel.value),
          targetSize: Number(sizeCtl.sel.value),
          mode: modeCtl.sel.value,
          includeSeeds: incSeedsCtl.box.checked,
          autoMix: autoMixCtl.box.checked,
        });
      };
      dialog.showModal();
    });
  }

  function scanStatus() {
    const box=element("dialog","","djm-confirm");
    const status=element("p"), cancel=element("button","Cancel scan");
    let cancelled=false;
    cancel.onclick=()=>box.close();
    box.onclose=()=>{cancelled=true;};
    box.append(element("h2","Checking transitions"),status,cancel);
    document.body.append(box);
    box.showModal();
    return {
      update:(i,n,count)=>{status.textContent=`Pair ${i} / ${n} · ${count} editable · No changes yet`;},
      cancelled:()=>cancelled || box.open===false,
      close:()=>{box.close();box.remove();},
    };
  }

  function tune(rows,stats,api,uri,onSave) {
    const T=DJMixTransitions;
    const box=element("dialog","","djm-confirm djm-tune");
    const pair=element("select"), style=element("select"), fields=element("div","","djm-grid3");
    const label=(text,control)=>{const el=element("label",text);el.append(control);return el;};
    const marked=element("input"), selectAll=element("input"), autoPlay=element("input");
    marked.type=selectAll.type=autoPlay.type="checkbox";
    const tabProp=element("button","Proposed & edited"), tabAll=element("button","All pairs");
    const tabs=element("div","","djm-tabs");
    tabs.append(tabProp,tabAll);
    const pills=element("div","","djm-pills");
    const prevBtn=element("button","← Prev"), nextBtn=element("button","Next →");
    const counter=element("span",""), badge=element("span","","djm-badge");
    const navMid=element("div","","djm-nav-mid");
    navMid.append(counter,badge);
    const nav=element("div","","djm-nav");
    nav.append(prevBtn,navMid,nextBtn);

    const abWrap=element("div","","djm-ab");
    const abAuto=element("div","","djm-ab-col"), abEdit=element("div","","djm-ab-col");
    abWrap.append(abAuto,abEdit);

    const notice=element("p"), jumpWarn=element("button","Jump to conflict");
    jumpWarn.style.display="none";
    const warnRow=element("div","","djm-warn-row");
    warnRow.append(notice,jumpWarn);
    const title=element("strong"), status=element("small","","djm-status");
    const preview=element("button","▶ Hear Edit","djm-btn-accent"), original=element("button","▶ Hear Auto"), stop=element("button","■ Stop");
    const reset=element("button","Reset"), saveOne=element("button","Save this edit","djm-btn-save1");
    const footer=element("footer"),cancel=element("button","Close"),save=element("button","Save");
    const input=()=>{const el=element("input");el.type="number";el.step="0.001";return el;};
    const startA=input(),startB=input(),duration=input();
    fields.append(label("Exit (s)",startA), label("Enter (s)",startB),label("Overlap (s)",duration));
    const actions=element("div","","djm-listen");
    actions.append(preview,original,stop,reset,saveOne);
    footer.append(cancel,save);
    const selectAllLabel=label("Select all proposed",selectAll);
    box.append(element("div","DJ MIX  /  TRANSITIONS","djm-brand"),element("h2","Tune transitions by ear"),
      element("small",`${rows.length} Auto · ${stats.custom} custom kept · ${stats.unavailable} unavailable · ${stats.missing} without synced timing`,"djm-status"),
      tabs,pills,nav,title,abWrap,actions,status,warnRow,
      label("Track pair",pair),label("Spotify style",style),fields,
      label("Auto-play edit when stepping",autoPlay),
      label("Include in Save All",marked),selectAllLabel,
      element("small","Click Auto/Edit card to A/B listen · ←/→ step · Space edit · A auto · Saves change playlist for everyone.","djm-status"),footer);

    let filterMode=rows.some(r=>r.suggested || r.selected)?"proposed":"all";
    let visibleIdx=[];
    let curRowIdx=Math.max(0,rows.findIndex(r=>r.suggested || r.selected));
    let row=rows[curRowIdx], bases=[], active=false, playingMode=null, pending=false, saving=false, closed=false;
    const isEdited=r=>!!r.suggested || r.transition!==r.base;
    const isCustomTweak=r=>r.transition!==r.base && (!r.suggested || r.transition!==r.suggested);
    const editableRows=()=>rows.filter(r=>!r.saved && r.transition && isEdited(r));
    const fmtTime=ms=>{if(!Number.isFinite(ms)) return "--"; const s=Math.max(0,ms)/1000; const m=Math.floor(s/60); return `${m}:${(s%60).toFixed(1).padStart(4,"0")}`;};
    const styleNameOf=t=>stats.styles.find(s=>s.id===t?.preset?.id)?.name ?? (t?.preset?.id!=null?`Preset ${t.preset.id}`:"Auto");
    const describeSide=(t,linesA,linesB)=>{
      if(!t?.overlap) return {main:"Invalid timing",sub:"Exceeds track or Spotify limits"};
      const o=t.overlap;
      const bars=o.isBeatmatched && o.durationBars>0 ? `${o.durationBars}b · ` : "Free · ";
      const clash=T.clashMs(o,linesA,linesB);
      const clashTxt=clash==null?"no lyrics":`${(clash/1000).toFixed(1)}s clash`;
      return {
        main:`${styleNameOf(t)} · ${bars}${(o.durationMs/1000).toFixed(1)}s`,
        sub:`${fmtTime(o.startAMs)} → ${fmtTime(o.startBMs)} · ${clashTxt}`
      };
    };

    function rebuildVisible() {
      const propList=rows.map((r,i)=>i).filter(i=>isEdited(rows[i]) || rows[i].selected || rows[i].saved);
      tabProp.textContent=`Proposed & edited (${propList.length})`;
      tabAll.textContent=`All pairs (${rows.length})`;
      tabProp.className=filterMode==="proposed"?"djm-tab-on":"";
      tabAll.className=filterMode==="all"?"djm-tab-on":"";
      visibleIdx=(filterMode==="proposed" && propList.length)?propList:rows.map((_,i)=>i);
      if (!visibleIdx.includes(curRowIdx)) curRowIdx=visibleIdx[0] ?? 0;
      pair.replaceChildren();
      pills.replaceChildren();
      const showPills=visibleIdx.length<=60;
      pills.style.display=showPills?"":"none";
      for (const idx of visibleIdx) {
        const r=rows[idx];
        const tag=r.saved?"✔ ":r.selected?"✓ ":r.suggested?"★ ":"";
        const opt=element("option",`${tag}#${r.index+1} · ${r.a.name} → ${r.b.name}`);
        opt.value=String(idx);
        pair.append(opt);
        if (showPills) {
          const p=element("button","","djm-pill");
          p.type="button";
          p.dataset.idx=String(idx);
          p.title=`#${r.index+1} · ${r.a.name} → ${r.b.name}`;
          p.append(element("span","","djm-dot"),element("span",`#${r.index+1}${r.saved?" ✓":""}`));
          p.onclick=()=>jumpTo(idx, autoPlay.checked);
          pills.append(p);
        }
      }
      pair.value=String(curRowIdx);
    }

    function refresh() {
      const busy=pending || saving;
      const selected=rows.filter(r=>r.selected && !r.saved);
      const validSelected=selected.filter(r=>!!r.transition);
      const collision=T.collision(validSelected);
      const editable=editableRows();
      const pos=visibleIdx.indexOf(curRowIdx);
      counter.textContent=visibleIdx.length?`${pos+1} / ${visibleIdx.length}`:"0 / 0";
      prevBtn.disabled=busy || pos<=0;
      nextBtn.disabled=busy || pos<0 || pos>=visibleIdx.length-1;

      const editedNow=isEdited(row);
      const customNow=isCustomTweak(row);
      if (row.saved) { badge.textContent="Saved ✓"; badge.className="djm-badge is-saved"; }
      else if (customNow) { badge.textContent="Custom edit"; badge.className="djm-badge is-edit"; }
      else if (row.suggested) { badge.textContent="Proposed edit"; badge.className="djm-badge is-prop"; }
      else { badge.textContent="Auto (unchanged)"; badge.className="djm-badge"; }

      // Update Auto vs Edit visual A/B comparison cards
      const autoInfo=describeSide(row.current,row.linesA,row.linesB);
      const editInfo=describeSide(row.transition,row.linesA,row.linesB);
      abAuto.className="djm-ab-col"+(playingMode==="auto"?" is-playing-auto":"");
      abAuto.replaceChildren();
      const aTop=element("div","","djm-ab-top");
      aTop.append(element("span","Original · Auto"));
      if (playingMode==="auto") aTop.append(element("span","● PLAYING","djm-live is-auto"));
      abAuto.append(aTop,element("div",autoInfo.main,"djm-ab-main"),element("div",autoInfo.sub,"djm-ab-sub"));

      const editKind=row.saved?"Saved Edit":customNow?"Custom Edit":row.suggested?"Proposed Edit":"Same as Auto";
      abEdit.className="djm-ab-col"+(customNow?" is-custom-card":editedNow?" is-edit-card":"")+(playingMode==="edit"?" is-playing-edit":"");
      abEdit.replaceChildren();
      const eTop=element("div","","djm-ab-top");
      eTop.append(element("span",editKind));
      if (playingMode==="edit") eTop.append(element("span","● PLAYING","djm-live"));
      abEdit.append(eTop,element("div",editInfo.main,"djm-ab-main"),element("div",editInfo.sub,"djm-ab-sub"));

      preview.textContent=playingMode==="edit"?"■ Playing Edit":"▶ Hear Edit";
      preview.className=playingMode==="edit"?"is-playing-edit":"djm-btn-accent";
      original.textContent=playingMode==="auto"?"■ Playing Auto":"▶ Hear Auto";
      original.className=playingMode==="auto"?"is-playing-auto":"";
      stop.disabled=!active || saving;

      save.textContent=selected.length===1?"Save 1 edit":`Save all (${selected.length})`;
      save.disabled=!selected.length || selected.length!==validSelected.length || busy || !!collision;
      saveOne.textContent=row.saved?"Saved ✓":"Save this edit";
      saveOne.disabled=!onSave || !!row.saved || !row.transition || busy;
      marked.checked=!!row.selected && !row.saved;
      marked.disabled=!row.transition || !!row.saved || busy;
      preview.disabled=!row.transition || busy;
      original.disabled=busy;
      reset.disabled=!!row.saved || busy;
      startA.disabled=startB.disabled=duration.disabled=style.disabled=!!row.saved || saving;

      selectAllLabel.firstChild.textContent=`Select all proposed (${editable.length})`;
      selectAll.disabled=!editable.length || busy;
      selectAll.checked=editable.length>0 && editable.every(r=>r.selected);

      for (const opt of pair.options) {
        const r=rows[+opt.value];
        const tag=r.saved?"✔ ":r.selected?"✓ ":r.suggested?"★ ":"";
        opt.textContent=`${tag}#${r.index+1} · ${r.a.name} → ${r.b.name}`;
      }
      for (const p of pills.children) {
        const idx=+p.dataset.idx, r=rows[idx];
        p.className="djm-pill"+(idx===curRowIdx?" is-cur":"")+(r.saved?" is-saved":isCustomTweak(r)?" is-edit":r.suggested?" is-prop":"");
        if (p.lastChild) p.lastChild.textContent=`#${r.index+1}${r.saved?" ✓":idx===curRowIdx && playingMode?(playingMode==="edit"?" ♪E":" ♪A"):""}`;
      }
      const conflict=o=>T.clashMs(o,row.linesA,row.linesB);
      const before=conflict(row.current.overlap);
      if (collision) {
        notice.textContent=`Edits #${collision.index+1} and #${collision.index+2} overlap. Shorten one or uncheck one.`;
        jumpWarn.style.display="";
        jumpWarn.onclick=()=>{
          const targetIdx=rows.indexOf(collision);
          if (targetIdx>=0) jumpTo(targetIdx);
        };
      } else {
        jumpWarn.style.display="none";
        notice.textContent=!row.transition ? "Timing exceeds track or Spotify limits." :
          row.saved ? "Saved to Spotify Mix. Revert in Spotify Mix with Auto if needed." :
          before==null ? "No synchronized lyrics for this pair. Compare Auto vs Edit by ear." :
          `Vocal overlap · ${(before/1000).toFixed(1)}s (Auto) → ${(conflict(row.transition.overlap)/1000).toFixed(1)}s (Edit)`;
      }
    }

    function render(autoListen=false) {
      rebuildVisible();
      row=rows[curRowIdx];
      title.textContent=`#${row.index+1} · ${row.a.name} → ${row.b.name}`;
      bases=[row.base,...row.choices.filter(c=>T.recipe(c,row.a,row.b,c.overlap))];
      for (const {id,name} of stats.styles) {
        if (!bases.some(c=>c.preset.id===id))
          bases.push({...row.base,preset:{id,type:row.base.preset.type},styleName:name});
      }
      style.replaceChildren();
      bases.forEach((base,i)=>{
        const name=stats.styles.find(s=>s.id===base.preset.id)?.name ?? base.preset.id;
        const option=element("option",base.styleName || `${i===0?"Auto":base.overlap.isBeatmatched?"Beatmatched":"Alternative"} · ${name}`);
        option.value=String(i);style.append(option);
      });
      const t=row.transition || row.base;
      let sIdx=bases.findIndex(c=>c.preset?.id===t.preset?.id && c.overlap.isBeatmatched===t.overlap.isBeatmatched);
      if (sIdx<0) sIdx=bases.findIndex(c=>c.preset?.id===t.preset?.id);
      style.value=String(Math.max(0,sIdx));
      startA.value=t.overlap.startAMs/1000;
      startB.value=t.overlap.startBMs/1000;
      duration.value=t.overlap.durationMs/1000;
      status.textContent="";
      refresh();
      if (autoListen && row.transition && !saving) listen(row.transition,"edit");
    }

    function edit(fromStyle=false){
      const base=bases[+style.value];
      if (fromStyle && !base.styleName) {
        startA.value=base.overlap.startAMs/1000;
        startB.value=base.overlap.startBMs/1000;
        duration.value=base.overlap.durationMs/1000;
      }
      const o={...base.overlap,startAMs:Math.round(startA.valueAsNumber*1000),startBMs:Math.round(startB.valueAsNumber*1000),
        durationMs:Math.round(duration.valueAsNumber*1000)};
      if(o.isBeatmatched) {
        const bars=o.durationMs*base.overlap.durationBars/base.overlap.durationMs;
        if(Math.abs(bars-Math.round(bars))<0.001) o.durationBars=Math.round(bars);
        else { o.isBeatmatched=false; o.speedB=1; o.durationBars=0; }
      }
      row.transition=stats.max>0 && o.durationMs>stats.max ? null : T.recipe(base,row.a,row.b,o);
      if (!row.saved) row.selected=!!row.transition;
      status.textContent=o.isBeatmatched?"Check beat alignment by ear.":"Free timing · beatmatching off";
      refresh();
    }
    startA.oninput=startB.oninput=duration.oninput=()=>edit(false);
    style.onchange=()=>edit(true);
    reset.onclick=()=>{
      if (row.saved) return;
      row.transition=row.suggested || row.base;
      row.selected=!!row.suggested;
      render(false);
    };
    marked.onchange=()=>{row.selected=marked.checked;refresh();};
    selectAll.onchange=()=>{
      for (const r of editableRows()) r.selected=selectAll.checked;
      refresh();
    };

    async function halt() {
      playingMode=null;
      if(active) {active=false;try { await api.stopTransitionPreview(); } catch {}}
      if(!closed) refresh();
    }
    async function listen(t, mode="edit"){
      if (!t || saving) return;
      if (active && playingMode===mode) { await halt(); return; }
      pending=true;refresh();
      const {a,b}=row;
      try {
        if (active) { active=false; try { await api.stopTransitionPreview(); } catch {} }
        if(closed) return;
        active=true;
        playingMode=mode;
        status.textContent=mode==="edit"?`Listening to EDIT for #${row.index+1}…`:`Listening to AUTO for #${row.index+1}…`;
        await api.playTransitionPreview(t,uri,a.uri,b.uri);
        if(closed) await halt();
      } catch {active=false;playingMode=null;status.textContent="Preview unavailable. Check local playback in Spotify.";}
      finally {pending=false;if(!closed) refresh();}
    }
    function jumpTo(targetRowIdx, autoListen=false) {
      halt();
      curRowIdx=targetRowIdx;
      if (!visibleIdx.includes(curRowIdx)) filterMode="all";
      render(autoListen);
    }
    function step(delta) {
      const pos=visibleIdx.indexOf(curRowIdx);
      const nextPos=pos+delta;
      if (nextPos<0 || nextPos>=visibleIdx.length) return;
      jumpTo(visibleIdx[nextPos], autoPlay.checked);
    }
    prevBtn.onclick=()=>step(-1);
    nextBtn.onclick=()=>step(1);
    tabProp.onclick=()=>{if(filterMode!=="proposed"){halt();filterMode="proposed";render(false);}};
    tabAll.onclick=()=>{if(filterMode!=="all"){halt();filterMode="all";render(false);}};
    original.onclick=()=>listen(row.current,"auto");
    preview.onclick=()=>listen(row.transition,"edit");
    abAuto.onclick=()=>listen(row.current,"auto");
    abEdit.onclick=()=>listen(row.transition,"edit");
    stop.onclick=()=>halt();
    pair.onchange=()=>{halt();curRowIdx=+pair.value;render(autoPlay.checked);};
    saveOne.onclick=async()=>{
      if (saveOne.disabled || !onSave) return;
      saving=true;
      status.textContent=`Saving #${row.index+1} to Spotify Mix…`;
      refresh();
      try {
        await halt();
        await onSave([row]);
        row.saved=true;
        row.selected=false;
        status.textContent=`Saved #${row.index+1} to Spotify Mix.`;
      } catch (e) {
        status.textContent=e?.message || "Could not save this transition.";
      } finally {
        saving=false;
        refresh();
      }
    };
    const onKeyDown=(e)=>{
      if (closed || saving) return;
      const tag=document.activeElement?.tagName;
      if (tag==="INPUT" || tag==="SELECT" || tag==="TEXTAREA") return;
      if (e.key==="ArrowLeft") { e.preventDefault(); step(-1); }
      else if (e.key==="ArrowRight") { e.preventDefault(); step(1); }
      else if (e.key===" ") { e.preventDefault(); listen(row.transition,"edit"); }
      else if (e.key==="a" || e.key==="A") { e.preventDefault(); listen(row.current,"auto"); }
    };
    box.addEventListener("keydown",onKeyDown);
    cancel.onclick=()=>box.close();
    save.onclick=()=>{if(!save.disabled) box.close("save");};
    render(false);
    document.body.append(box);
    return new Promise(resolve=>{
      box.onclose=async()=>{
        closed=true;
        box.removeEventListener("keydown",onKeyDown);
        await halt();
        box.remove();
        resolve(box.returnValue==="save"?rows.filter(r=>r.selected && !r.saved && r.transition):[]);
      };
      box.showModal();
    });
  }

  return { confirm, filterModal, crawlerModal, progress, clear, tune, scanStatus };
})();

// Shared by DJ Mix, Undo and the Year column. Keep only the latest undo in memory.
const DJMixPlaylist = (() => {
  const audioOptions = { trackExtensions: [28, 218, 219, 222] }; // CUEPOINTS, VOCAL_ACTIVITY, MIXABILITY, AUDIO_ATTRIBUTES_V2
  const fallbackAudioOptions = { trackExtensions: [222] }; // AUDIO_ATTRIBUTES_V2
  const busy = new Set();
  const id = (uri) => uri.split(":").pop(); // legacy user playlist and playlist URIs
  let undo;
  const interrupted = new Map();

  async function exclusive(uri, operation) {
    const key = id(uri);
    if (busy.has(key)) throw Error("playlist already in use");
    busy.add(key);
    try { return await operation(); }
    finally { busy.delete(key); DJMixUI.clear(uri); }
  }

  async function run(uri, operation) {
    try { return await exclusive(uri, operation); }
    catch (e) {
      console.error("[DJ Mix]", e);
      Spicetify.showNotification(`DJ Mix: ${e.message}`, true);
    }
  }

  // One response for both capabilities and custom order. Reject truncated or
  // ambiguous reads instead of combining pages from different revisions.
  async function read(uri, audio = false, { allowReadOnly = false } = {}) {
    const api = Spicetify.Platform.PlaylistAPI;
    let res;
    try {
      res = await api.getPlaylist(uri, {}, {
        offset: 0, limit: 10000, filter: "", ...(audio && audioOptions),
      });
    } catch (e) {
      if (!audio) throw e;
      res = await api.getPlaylist(uri, {}, {
        offset: 0, limit: 10000, filter: "", ...fallbackAudioOptions,
      });
    }
    const { metadata, contents } = res;
    if (!allowReadOnly && metadata.canEditItems !== true) throw Error("playlist edit permission required");
    const items = contents.items;
    if (!metadata.uri || id(metadata.uri) !== id(uri) || metadata.isLoaded !== true ||
        !Array.isArray(items) || items.length !== contents.totalLength ||
        items.length !== metadata.totalLength || contents.offset !== 0 ||
        api.getCapabilities?.().hasUidsGeneratedFromIndicies ||
        items.some((e) => !e?.uri || typeof e.uid !== "string" || !e.uid.trim()) ||
        new Set(items.map((e) => e.uid)).size !== items.length) {
      throw Error("cannot verify all playlist entries");
    }
    const isMix = metadata.formatListData?.attributes?.mix === "true";
    return {
      name: metadata.name,
      canEdit: metadata.canEditItems === true,
      isMix,
      customMix: metadata.isOwnedBySelf === true && isMix &&
        metadata.formatListData.attributes["mix-type"] !== "only-auto",
      isCollaborative: metadata.isCollaborative === true || metadata.isOwnedBySelf === false,
      items: items.map((item) => ({ ...item })),
    };
  }

  const entries = (items) => items.map(({ uid, uri }) => ({ uid, uri }));
  const same = (a, b) => a.length === b.length && a.every((e, i) => e.uid === b[i].uid && e.uri === b[i].uri);
  const sameEntrySet = (a, b) => {
    if (a.length !== b.length) return false;
    const byUid = new Map(a.map((e) => [e.uid, e.uri]));
    return b.every((e) => byUid.get(e.uid) === e.uri && byUid.delete(e.uid));
  };

  // Some clients may keep selected rows in playlist order. Split the target
  // into runs already in that order, then stably sort by run number, one bit
  // at a time. Both possible move semantics now give exactly the same result.
  function* moves(original, desired) {
    const index = new Map(original.map((e, i) => [e.uid, i]));
    if (index.size !== original.length || desired.length !== original.length) {
      throw Error("invalid playlist order");
    }
    const run = new Map();
    let last = -1, group = 0;
    for (const { uid } of desired) {
      const i = index.get(uid);
      if (i === undefined || run.has(uid)) throw Error("invalid playlist order");
      if (i < last) group++;
      run.set(uid, group);
      last = i;
    }
    let current = original;
    for (let bit = 1; bit <= group; bit *= 2) {
      const low = [], high = [];
      for (const row of current) (run.get(row.uid) & bit ? high : low).push(row);
      if (same(current, low.concat(high))) continue;
      let p = 0;
      while (p < low.length && current[p].uid === low[p].uid) p++;
      let s = 0;
      while (s < high.length && current[current.length - 1 - s].uid === high[high.length - 1 - s].uid) s++;
      const lowMove = low.slice(p);
      const highMove = high.slice(0, high.length - s);
      // Never include the "start" or "end" anchor inside the moved batch.
      const front = s > 0 || lowMove.length <= highMove.length;
      const rows = front ? lowMove : highMove;
      const anchor = front ? (p === 0 ? { before: "start" } : { after: current[p - 1] }) : { after: "end" };
      // Prepend chunks last-to-first (after prefix p), or append them first-to-last.
      for (let i = 0; i < rows.length; i += 500) {
        const end = rows.length - i;
        const batch = front ? rows.slice(Math.max(0, end - 500), end) : rows.slice(i, i + 500);
        const moved = new Set(batch.map((e) => e.uid));
        const rest = current.filter((e) => !moved.has(e.uid));
        const next = front
          ? rest.slice(0, p).concat(batch, rest.slice(p))
          : rest.concat(batch);
        if (same(current, next)) continue;
        yield { batch, position: anchor, next };
        current = next;
      }
    }
  }

  // Contiguous-block fallback: every move is a single contiguous slice placed
  // strictly after an already-settled prefix (never discontiguous, never collides with anchor).
  function* contiguousMoves(start, desired) {
    let cur = start.slice();
    let k = 0;
    while (k < desired.length) {
      while (k < desired.length && cur[k].uid === desired[k].uid) k++;
      if (k >= desired.length) break;
      const pos = cur.findIndex((e, idx) => idx >= k && e.uid === desired[k].uid);
      if (pos < 0) throw Error("invalid playlist order");
      let len = 1;
      while (pos + len < cur.length && k + len < desired.length && cur[pos + len].uid === desired[k + len].uid) len++;
      const batch = cur.slice(pos, pos + len);
      const position = k === 0 ? { before: "start" } : { after: cur[k - 1] };
      const next = cur.slice(0, k).concat(batch, cur.slice(k, pos), cur.slice(pos + len));
      yield { batch, position, next };
      cur = next;
      k += len;
    }
  }

  // Retain references to verified orders only. A replica may lag several
  // moves behind or momentarily expose a mid-batch order while Spotify
  // applies a multi-row move. Poll reads, never resend a write on an ambiguous result.
  async function verifyMove(uri, history, next, shared) {
    let lastItems = null;
    for (const delay of [shared ? 200 : 0, 200, 400, 800, 1600, 2400, 3200]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const { items } = await read(uri);
      if (same(items, next)) return items;
      if (!sameEntrySet(next, items)) {
        throw Error("Another order or different entries appeared. Check Custom order.");
      }
      lastItems = items;
    }
    if (lastItems && !history.some(order => same(lastItems, order))) {
      const err = Error("Another order or different entries appeared. Check Custom order.");
      err.settledItems = lastItems;
      throw err;
    }
    throw Error("Spotify is still showing an earlier order. Wait for sync.");
  }

  async function applyConfirmed(uri, snapshot, target, restoring = false, prior = null) {
    const original = entries(snapshot.items), desired = entries(target);
    if (!sameEntrySet(original, desired)) throw Error("invalid playlist order");
    const preRead = await read(uri);
    if (!same(original, preRead.items)) throw Error("Playlist changed before mixing. No moves sent.");
    if (same(original, desired)) {
      Spicetify.showNotification("DJ Mix: already in order");
      return true;
    }

    const isCollaborative = !!(snapshot.isCollaborative || preRead.isCollaborative);
    const isMix = !!(snapshot.isMix || preRead.isMix);
    const history = [original];
    let expected = original;
    let pending;
    const key = id(uri);
    interrupted.delete(key);
    let verified = 0;

    async function runStep(batch, position, next, label) {
      DJMixUI.progress(uri, "Updating playlist", label);
      if (verified && isCollaborative) await verifyMove(uri, history, expected, true);
      pending = next;
      // A transport timeout can occur after Spotify committed the move.
      // Never replay it. Require the same exact readback as a normal response.
      let timedOut = false;
      try {
        await Spicetify.Platform.PlaylistAPI.move(uri, batch, position);
      } catch (error) {
        if (error?.name !== "TimeoutError" && error?.code !== "ETIMEDOUT") throw error;
        timedOut = true;
      }
      await verifyMove(uri, history, next, isCollaborative || timedOut);
      if (timedOut) await verifyMove(uri, history, next, true);
      expected = next;
      verified++;
      history.push(next);
    }

    try {
      if (isMix) {
        // Spotify Mixed playlists do not reliably preserve discontiguous multi-row
        // batches (private or collaborative). Sync via single contiguous blocks directly.
        for (const { batch, position, next } of contiguousMoves(original, desired)) {
          await runStep(batch, position, next, `Syncing track block ${verified + 1}`);
        }
      } else {
        let fellBack = false;
        for (const { batch, position, next } of moves(original, desired)) {
          try {
            await runStep(batch, position, next, `Verifying move ${verified + 1}`);
          } catch (stepErr) {
            // On a private playlist, if Spotify's multi-row move settled to a valid
            // permutation of the exact same tracks, switch to contiguous-block moves.
            if (!isCollaborative && stepErr?.settledItems && sameEntrySet(original, stepErr.settledItems)) {
              console.warn("[DJ Mix] Multi-row move settled to unexpected order; switching to contiguous-block sync.");
              const live = entries(stepErr.settledItems);
              expected = live;
              history.push(live);
              fellBack = true;
              break;
            }
            throw stepErr;
          }
        }
        if (fellBack) {
          for (const { batch, position, next } of contiguousMoves(expected, desired)) {
            await runStep(batch, position, next, `Syncing track block ${verified + 1}`);
          }
        }
      }
      if (!same(expected, desired)) throw Error("unexpected final order");

      if (isCollaborative || verified > 1) {
        DJMixUI.progress(uri, "Verifying settled order", "Checking sync…");
        await verifyMove(uri, history, desired, true);
      }
    } catch (e) {
      const known = [...history, pending].filter(Boolean);
      interrupted.set(key, { original: prior?.original ?? original, desired, restoring, known });
      if (interrupted.size > 5) interrupted.delete(interrupted.keys().next().value);
      throw Error(`Paused after ${verified} verified move${verified === 1 ? "" : "s"}. ${e.message} Use DJ Mix → Resume if unchanged.`);
    } finally {
      DJMixUI.clear(uri);
    }
    if (restoring) {
      if (undo && id(undo.uri) === id(uri)) undo = undefined;
    } else undo = { uri, original: prior?.original ?? original, desired };
    return true;
  }

  function forgetOrder(uri) {
    interrupted.delete(id(uri));
    if (undo && id(undo.uri) === id(uri)) undo = undefined;
  }

  const canResume = uri => interrupted.has(id(uri));
  async function recover(uri, rollback = false) {
    const key = id(uri), saved = interrupted.get(key);
    const snapshot = await read(uri);
    if (saved && !sameEntrySet(saved.original, snapshot.items)) interrupted.delete(key);
    const matchesKnown = !!saved && (
      saved.known.some(order => same(order, snapshot.items)) ||
      (!snapshot.isCollaborative && sameEntrySet(saved.original, snapshot.items))
    );
    if (!matchesKnown)
      throw Error("Order differs from the last move. Wait for sync or start a new mix after reviewing Custom order.");
    const target = rollback ? saved.original : saved.desired;
    if (!await DJMixUI.confirm(snapshot.name, rollback ? "Restore order before interruption" : "Resume interrupted reorder", target.length)) return;
    await applyConfirmed(uri, snapshot, target, rollback || saved.restoring, saved);
    interrupted.delete(key);
    if (!rollback && !saved.restoring) undo = { uri, original: saved.original, desired: target };
    if (saved.restoring && !rollback && undo && id(undo.uri) === key) undo = undefined;
    Spicetify.showNotification("DJ Mix: order verified");
  }

  const canUndo = (uri) => !!undo && id(uri) === id(undo.uri);
  async function restore(uri) {
    const saved = undo;
    const snapshot = await read(uri);
    if (!saved || id(saved.uri) !== id(uri) || !same(saved.desired, snapshot.items))
      throw Error("playlist changed, cannot undo");
    if (!await DJMixUI.confirm(snapshot.name, "Restore previous order", saved.original.length)) return;
    if (await applyConfirmed(uri, snapshot, saved.original, true))
      Spicetify.showNotification("DJ Mix: previous order restored");
  }

  return { audioOptions, exclusive, run, read, forgetOrder, applyConfirmed, recover, canResume, canUndo, restore };
})();

// DJ Mix for Spicetify: "DJ Mix" in a playlist's context menu.
// Reads key, BPM, Mix extensions and full audio features from Spotify, caches them locally,
// orders tracks like a DJ set and either creates a copy or moves existing entries after confirmation.
(async function DJMix() {
  while (!window.Spicetify?.Platform?.PlaylistAPI || !Spicetify.ContextMenu || !Spicetify.showNotification || !Spicetify.URI) {
    await new Promise((r) => setTimeout(r, 300));
  }
  const { Platform, URI } = Spicetify;
  const Core = DJMixCore;
  const playlists = DJMixPlaylist;
  const say = (msg, isError = false) => Spicetify.showNotification(`DJ Mix: ${msg}`, isError);
  const log = (...a) => console.log("[DJ Mix]", ...a);

  // --- Local Audio-Features Cache (IndexedDB with in-memory fallback) ---
  const memCache = new Map();
  let dbPromise = null;

  function openCacheDB() {
    if (dbPromise) return dbPromise;
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    dbPromise = new Promise((resolve) => {
      try {
        const req = indexedDB.open("dj-mix-audio-cache", 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains("features")) db.createObjectStore("features");
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = req.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function cacheGet(ids) {
    const found = Object.create(null);
    const missing = [];
    for (const id of ids) {
      if (memCache.has(id)) found[id] = memCache.get(id);
      else missing.push(id);
    }
    if (!missing.length) return found;
    const db = await openCacheDB();
    if (!db) return found;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction("features", "readonly");
        const store = tx.objectStore("features");
        let left = missing.length;
        for (const id of missing) {
          const req = store.get(id);
          req.onsuccess = () => {
            if (req.result) { found[id] = req.result; memCache.set(id, req.result); }
            if (--left === 0) resolve();
          };
          req.onerror = () => { if (--left === 0) resolve(); };
        }
      } catch {
        resolve();
      }
    });
    return found;
  }

  async function cachePut(entries) {
    const keys = Object.keys(entries);
    if (!keys.length) return;
    for (const k of keys) memCache.set(k, entries[k]);
    const db = await openCacheDB();
    if (!db) return;
    await new Promise((resolve) => {
      try {
        const tx = db.transaction("features", "readwrite");
        const store = tx.objectStore("features");
        for (const k of keys) store.put(entries[k], k);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => resolve();
      } catch {
        resolve();
      }
    });
  }

  let tokenRefreshPromise = null;
  async function token(refresh = false) {
    if (refresh || !Platform.Session?.accessToken) {
      if (!tokenRefreshPromise) {
        tokenRefreshPromise = Spicetify.CosmosAsync.get("sp://auth/v2/token")
          .then((res) => {
            if (res?.accessToken) Platform.Session.accessToken = res.accessToken;
            return Platform.Session?.accessToken || "";
          })
          .finally(() => { tokenRefreshPromise = null; });
      }
      return tokenRefreshPromise;
    }
    return Platform.Session.accessToken;
  }

  function parseRetryAfterMs(hdr) {
    if (!hdr) return 0;
    const sec = Number(hdr);
    if (Number.isFinite(sec) && sec >= 0) return sec * 1000;
    const ts = Date.parse(hdr);
    if (Number.isFinite(ts)) return Math.max(0, ts - Date.now());
    return 0;
  }

  // Validate old cache entries as well as network responses. Some clients
  // return HTTP 200 with an empty object or an error envelope.
  function validatedAudio(data, id) {
    if (!data || typeof data !== "object" || Array.isArray(data) || data.error ||
        (data.id && data.id !== id) || (data.uri && data.uri !== "spotify:track:" + id)) return null;
    const result = {};
    for (const field of ["energy", "danceability", "valence", "acousticness", "instrumentalness", "speechiness", "liveness"]) {
      const v = data[field];
      if (Number.isFinite(v) && v >= 0 && v <= 1) result[field] = v;
    }
    if (Number.isFinite(data.tempo) && data.tempo > 0) result.tempo = data.tempo;
    if (Number.isFinite(data.loudness)) result.loudness = data.loudness;
    if (Number.isInteger(data.time_signature) && data.time_signature > 0) result.time_signature = data.time_signature;
    if (Core.camelot(data.key, data.mode)) {
      result.key = data.key;
      result.mode = data.mode;
    }
    if (!Object.keys(result).length) return null;
    if (Number.isFinite(data.duration_ms) && data.duration_ms > 0) result.duration_ms = data.duration_ms;
    return result;
  }

  // Full audio features per track from Spotify's internal endpoint with caching, concurrency cap, and 429 backoff.
  let rateLimitUntil = 0;
  async function audioFeatures(ids, progress) {
    const uniqueIds = [...new Set((ids || []).filter(Boolean))];
    const out = Object.create(null);
    try {
      const cached = await cacheGet(uniqueIds);
      for (const id of uniqueIds) {
        const valid = validatedAudio(cached[id], id);
        if (valid) out[id] = valid;
      }
    } catch { /* fetch without cache */ }
    const toFetch = uniqueIds.filter((id) => !out[id]);
    let done = uniqueIds.length - toFetch.length;
    progress?.(done, uniqueIds.length);
    const fresh = Object.create(null);
    let failed = 0;
    const unavailable = new Set();

    const one = async (id, maxAttempts = 4) => {
      let forceRefresh = false;
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        while (rateLimitUntil > Date.now()) {
          const cool = rateLimitUntil - Date.now();
          if (cool > 30000) return false;
          await new Promise(r => setTimeout(r, cool));
        }
        try {
          const tok = await token(forceRefresh);
          forceRefresh = false;
          if (rateLimitUntil > Date.now()) continue;
          const res = await fetch(`https://spclient.wg.spotify.com/audio-attributes/v1/audio-features/${id}`, {
            headers: { Authorization: `Bearer ${tok}` },
            signal: globalThis.AbortSignal?.timeout?.(12000),
          });
          if (res.status === 401) {
            forceRefresh = true;
            continue;
          }
          if (res.status === 429) {
            const retryMs = parseRetryAfterMs(res.headers?.get?.("Retry-After"));
            const jitter = Math.floor(Math.random() * 250);
            const waitMs = Math.max(retryMs, 600 * Math.pow(2, attempt) + jitter);
            rateLimitUntil = Math.max(rateLimitUntil, Date.now() + waitMs);
            if (waitMs > 30000) return false;
            continue;
          }
          if (res.ok) {
            const data = validatedAudio(await res.json(), id);
            if (data) {
              out[id] = data;
              fresh[id] = data;
              return true;
            }
            unavailable.add(id);
            return false;
          }
          if (res.status >= 400 && res.status < 500 && res.status !== 408) {
            unavailable.add(id);
            return false;
          }
        } catch {
          /* network hiccup: retry */
        }
        if (attempt < maxAttempts - 1) {
          await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt) + Math.floor(Math.random() * 150)));
        }
      }
      return false;
    };

    // 4-worker concurrent queue avoids 429 bursts while keeping spclient fast
    const failedIds = [];
    let nextIdx = 0;
    const workers = Array.from({ length: Math.min(4, toFetch.length) }, async () => {
      while (nextIdx < toFetch.length) {
        const id = toFetch[nextIdx++];
        if (!await one(id, 4)) {
          if (unavailable.has(id)) failed++;
          else failedIds.push(id);
        }
        progress?.(++done, uniqueIds.length);
      }
    });
    await Promise.all(workers);

    // Retry only transient failures, never empty responses or permanent client errors.
    if (failedIds.length > 0 && failedIds.length <= 25) {
      await new Promise((r) => setTimeout(r, 1500));
      for (const id of failedIds) {
        if (!await one(id, 2)) failed++;
      }
    } else {
      failed += failedIds.length;
    }

    if (Object.keys(fresh).length) {
      try { await cachePut(fresh); } catch { /* ignore storage quota errors */ }
    }
    return { features: out, failed, total: uniqueIds.length };
  }

  const supported = (it) => it?.type === "track" && /^spotify:track:[a-zA-Z0-9]+$/.test(it.uri);

  function parseYear(it) {
    const iso = it.release?.isoString || it.album?.releaseDate?.isoString;
    if (!iso) return null;
    const y = Number(iso.slice(0, 4));
    return Number.isFinite(y) && y > 1900 && y < 2100 ? y : null;
  }

  function parseMixable(it) {
    const m = it.mixability ?? it.playlistAudioAttributes?.mixability ?? it.audioAttributes?.mixability;
    if (m == null) return null;
    if (typeof m === "boolean") return m;
    if (typeof m === "object") {
      if (typeof m.isMixable === "boolean") return m.isMixable;
      if (typeof m.mixable === "boolean") return m.mixable;
    }
    return null;
  }

  function parseVocalActivity(it) {
    if (!it || typeof it !== "object") return null;
    const src = it.vocalActivity != null || it.vocal_activity != null
      ? it
      : (it.playlistAudioAttributes || it.audioAttributes || it);
    const v = src.vocalActivity ?? src.vocal_activity;
    if (v == null) return null;
    const finite = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    if (typeof v === "number") return finite(v);
    if (typeof v === "object") {
      return finite(v.ratio) ?? finite(v.score) ?? finite(v.activity);
    }
    return null;
  }

  function parseCuepoints(it, durationMs = null) {
    const c = it?.cuepoints || it?.cuePoints || it?.playlistAudioAttributes?.cuepoints || it?.audioAttributes?.cuepoints;
    if (!c || typeof c !== "object") return { cueFadeIn: null, cueFadeOut: null };
    const rawIn = c.best_fade_in ?? c.bestFadeIn ?? c.fadeIn ?? c.fade_in;
    const rawOut = c.best_fade_out ?? c.bestFadeOut ?? c.fadeOut ?? c.fade_out;
    const validRaw = (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
    const vIn = validRaw(rawIn), vOut = validRaw(rawOut);
    if (vIn == null && vOut == null) return { cueFadeIn: null, cueFadeOut: null };

    const durSec = typeof durationMs === "number" && Number.isFinite(durationMs) && durationMs > 0 ? durationMs / 1000 : null;
    const maxRaw = Math.max(vIn ?? 0, vOut ?? 0);
    const isMs = durSec != null ? maxRaw > durSec * 1.1 : maxRaw > 1000;
    const norm = (v) => {
      if (v == null) return null;
      const s = isMs ? v / 1000 : v;
      if (durSec != null && s > durSec * 1.05) return null;
      return s;
    };
    const cueFadeIn = norm(vIn);
    const cueFadeOut = norm(vOut);
    if (cueFadeIn != null && cueFadeOut != null && cueFadeIn >= cueFadeOut) {
      return { cueFadeIn: null, cueFadeOut: null };
    }
    return { cueFadeIn, cueFadeOut };
  }

  function parseBpmV2(it) {
    const raw = it.bpm ?? it.playlistAudioAttributes?.bpm ?? it.audioAttributes?.bpm;
    return typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? raw : null;
  }

  function parseCamelotV2(it) {
    return Core.parseCamelot(
      it.key?.camelotKey ?? it.playlistAudioAttributes?.key?.camelotKey ?? it.audioAttributes?.key?.camelotKey ?? it.camelotKey
    );
  }

  async function loadTracks(uri, progress) {
    let contents;
    try {
      contents = await Platform.PlaylistAPI.getContents(uri, { offset: 0, limit: 10000, filter: "", ...playlists.audioOptions });
    } catch {
      contents = await Platform.PlaylistAPI.getContents(uri, { offset: 0, limit: 10000, filter: "", trackExtensions: [222] });
    }
    if (!Array.isArray(contents.items) || contents.items.length !== contents.totalLength)
      throw Error("could not load the entire playlist");
    return describe(contents.items.filter(supported), progress);
  }

  async function describe(items, progress) {
    const ids = [...new Set(items.map((it) => it.uri.split(":")[2]))];
    const { features: f, failed, total } = await audioFeatures(ids, progress);
    if (total >= 5 && failed / total > 0.3) {
      say(`warning: audio features unavailable for ${failed}/${total} tracks (using available metadata)`);
    }
    const v2Keys = ids.map((id) => "v2:" + id);
    let v2Cached = {};
    try { v2Cached = await cacheGet(v2Keys); } catch { v2Cached = {}; }
    const v2Fresh = {};

    const described = items.map((it) => {
      const tid = it.uri.split(":")[2];
      const a = f[tid] || {};
      const prevV2 = v2Cached["v2:" + tid] || {};
      const rawDurationMs = it.duration?.milliseconds ?? a.duration_ms ?? null;
      const durationMs = rawDurationMs ?? prevV2.durationMs ?? null;
      const rawYear = parseYear(it);
      const rawCamV2 = parseCamelotV2(it);
      const rawBpmV2 = parseBpmV2(it);
      const rawCues = parseCuepoints(it, durationMs);
      const rawVocal = parseVocalActivity(it);
      const rawMixable = parseMixable(it);

      if (rawCamV2 || rawBpmV2 != null || rawCues.cueFadeIn != null || rawCues.cueFadeOut != null ||
          rawVocal != null || rawMixable != null || rawYear != null || rawDurationMs != null) {
        const merged = {
          camelotKey: rawCamV2 ? Core.camStr(rawCamV2) : prevV2.camelotKey ?? null,
          bpm: rawBpmV2 ?? prevV2.bpm ?? null,
          cueFadeIn: rawCues.cueFadeIn ?? prevV2.cueFadeIn ?? null,
          cueFadeOut: rawCues.cueFadeOut ?? prevV2.cueFadeOut ?? null,
          vocalActivity: rawVocal ?? prevV2.vocalActivity ?? null,
          mixable: rawMixable ?? prevV2.mixable ?? null,
          year: rawYear ?? prevV2.year ?? null,
          durationMs: rawDurationMs ?? prevV2.durationMs ?? null,
        };
        v2Fresh["v2:" + tid] = merged;
        v2Cached["v2:" + tid] = merged;
      }

      const effV2 = v2Cached["v2:" + tid] || {};
      const camV2 = rawCamV2 || Core.parseCamelot(effV2.camelotKey);
      const camV1 = camV2 ? null : Core.camelot(a.key, a.mode);
      return {
        uri: it.uri,
        uid: it.uid,
        title: it.name || "",
        artists: (it.artists || []).map((x) => x.name),
        artistIds: (it.artists || []).map((x) => x.uri || x.id || x.name).filter(Boolean),
        album: it.album?.uri || it.album?.name || "",
        durationMs,
        year: rawYear ?? effV2.year ?? null,
        cam: camV2 || camV1,
        keySource: camV2 ? "v2" : camV1 ? "v1" : null,
        bpm: rawBpmV2 ?? effV2.bpm ?? a.tempo ?? null,
        energy: a.energy ?? null,
        danceability: a.danceability ?? null,
        valence: a.valence ?? null,
        acousticness: a.acousticness ?? null,
        instrumentalness: a.instrumentalness ?? null,
        speechiness: a.speechiness ?? null,
        loudness: a.loudness ?? null,
        liveness: a.liveness ?? null,
        timeSignature: a.time_signature ?? null,
        mixable: rawMixable ?? effV2.mixable ?? null,
        vocalActivity: rawVocal ?? effV2.vocalActivity ?? null,
        cueFadeIn: rawCues.cueFadeIn ?? effV2.cueFadeIn ?? null,
        cueFadeOut: rawCues.cueFadeOut ?? effV2.cueFadeOut ?? null,
      };
    });
    if (Object.keys(v2Fresh).length) {
      try { await cachePut(v2Fresh); } catch { /* ignore storage quota errors */ }
    }
    return described;
  }

  function matchesCopy(items, uris) {
    return items.length === uris.length && items.every((item, i) => item.uri === uris[i]);
  }

  async function createPlaylist(sources, name, uris) {
    if (!uris.length) throw Error("No tracks to copy");
    const uri = await Platform.RootlistAPI.createPlaylist(name, { before: "start" });
    if (!uri || !URI.isPlaylistV1OrV2(uri) || sources.some(source => source.split(":").pop() === uri.split(":").pop()))
      throw Error("could not verify the new playlist");
    await new Promise((r) => setTimeout(r, 800));
    try {
      for (let i = 0; i < uris.length; i += 100) {
        await Platform.PlaylistAPI.add(uri, uris.slice(i, i + 100), { after: "end" });
        if (i + 100 < uris.length) await new Promise((r) => setTimeout(r, 200));
      }
    } catch (e) {
      throw Error(`copy created but may be incomplete. ${e.message}`);
    }
    for (const delay of [250, 500, 900, 1400, 2000]) {
      await new Promise(resolve => setTimeout(resolve, delay));
      try {
        if (matchesCopy((await playlists.read(uri)).items, uris)) return uri;
      } catch (error) { log("Waiting for copy", error.message); }
    }
    throw Error("Copy created, but Spotify did not confirm every track in order. Check Custom order.");
  }

  function validateOrder(tracks, order) {
    if (!Array.isArray(order) || order.length !== tracks.length || new Set(order).size !== tracks.length ||
        order.some((i) => !Number.isInteger(i) || i < 0 || i >= tracks.length))
      throw Error("could not order every track");
  }

  const mixSnapshots = new Map();
  const trackDigest = (t) => ({
    uri: t.uri, bpm: t.bpm, cam: Core.camStr(t.cam), ks: t.keySource,
    e: t.energy, d: t.danceability, v: t.valence, ac: t.acousticness,
    in: t.instrumentalness, sp: t.speechiness, ld: t.loudness,
    yr: t.year, dur: t.durationMs, cIn: t.cueFadeIn, cOut: t.cueFadeOut,
    voc: t.vocalActivity, mix: t.mixable,
  });

  async function mix(uri, existing, opts = {}) {
    DJMixUI.progress(uri, "Reading playlist", "Checking tracks…");
    const meta = existing ? await playlists.read(uri, true) : await Platform.PlaylistAPI.getMetadata(uri);
    if (!meta || (existing && !Array.isArray(meta.items))) throw Error("could not read playlist");
    const progress = (done, total) => DJMixUI.progress(uri, "Analyzing tracks", `${meta.name} · ${done} / ${total}`);
    const tracks = existing ? await describe(meta.items.filter(supported), progress) : await loadTracks(uri, progress);
    if (tracks.length < 3) return say("this playlist needs at least 3 tracks", true);

    const dna = Core.analyzePlaylist ? Core.analyzePlaylist(tracks) : null;
    const defaultGroupByVibe = typeof opts.groupByVibe === "boolean"
      ? opts.groupByVibe
      : !!(dna && (dna.effectiveVibes >= 2.0 || dna.mixProfile === "open_format"));
    const before = Core.check(tracks, tracks.map((_, i) => i), { dna });

    // Diagnostic check: if this playlist was just created/mixed by DJ Mix, verify Before === previous After
    const prevSnap = mixSnapshots.get(uri.split(":").pop());
    if (prevSnap && prevSnap.fluidityScore !== before.fluidityScore) {
      const orderDiffIdx = tracks.findIndex((t, i) => t.uri !== prevSnap.digests[i]?.uri);
      const fieldDiffs = [];
      if (orderDiffIdx === -1 && tracks.length === prevSnap.digests.length) {
        for (let i = 0; i < tracks.length && fieldDiffs.length < 5; i++) {
          const cur = trackDigest(tracks[i]), prev = prevSnap.digests[i];
          const changed = Object.keys(cur).filter((k) => cur[k] !== prev[k]);
          if (changed.length) fieldDiffs.push({ i, uri: cur.uri, changed, prev, cur });
        }
      }
      log("fluidity diff diagnostic", {
        expected: prevSnap.fluidityScore,
        actual: before.fluidityScore,
        prevProfile: prevSnap.profile,
        curProfile: dna?.mixProfile,
        lenDiff: [prevSnap.digests.length, tracks.length],
        orderDiffIdx,
        fieldDiffs,
      });
    }

    // In-place mixes leave episodes and local files in their existing slots.
    const slots = existing ? meta.items.flatMap((item, i) => supported(item) ? [i + 1] : []) : null;
    async function calculate(preset, groupByVibe = defaultGroupByVibe) {
      const order = await Core.order(tracks, { ...opts, preset, groupByVibe, dna });
      validateOrder(tracks, order);
      const cues = Core.analyzeTransitions(tracks, order).flatMap(cue => {
        const i = cue.index;
        if (slots && slots[i] !== slots[i - 1] + 1) return [];
        return [{ ...cue, index: slots ? slots[i - 1] : i }];
      });
      return { preset, groupByVibe, order, before: preset === "auto" ? before : Core.check(tracks, tracks.map((_, i) => i), { dna, preset }), report: Core.check(tracks, order, { dna, preset }), opening: order.slice(0, 3).map((i, j) => ({...tracks[i], position: slots?.[j] ?? j + 1})), cues };
    }

    DJMixUI.progress(uri, "Finding the best order", `${meta.name} · ${tracks.length} tracks`);
    const first = await calculate(Core.ARC_PRESETS.includes(opts.preset) ? opts.preset : "auto", defaultGroupByVibe);
    DJMixUI.clear(uri);
    const review = await DJMixUI.confirm(meta.name, existing ? "Mix existing playlist" : "Create mixed copy",
      tracks.length, { first, before, calculate, existing, dna });
    if (!review) return;
    const { order, report, preset, cues } = review;
    let newUri;
    if (existing) {
      let next = 0;
      const target = meta.items.map((item) => supported(item) ? tracks[order[next++]] : item);
      if (!await playlists.applyConfirmed(uri, meta, target)) return;
      mixSnapshots.set(uri.split(":").pop(), {
        fluidityScore: report.fluidityScore,
        profile: dna?.mixProfile,
        digests: order.map((i) => trackDigest(tracks[i])),
      });
    } else {
      DJMixUI.progress(uri, "Creating mixed copy", meta.name);
      newUri = await createPlaylist([uri], `DJ Mix — ${meta.name}`, order.map((i) => tracks[i].uri));
      mixSnapshots.set(newUri.split(":").pop(), {
        fluidityScore: report.fluidityScore,
        profile: dna?.mixProfile,
        digests: order.map((i) => trackDigest(tracks[i])),
      });
      Platform.History.push(URI.fromString(newUri).toURLPath(true));
    }
    window.DJMix.lastPlan = cues;
    window.DJMix.lastDNA = dna;
    log("done", {
      tracks: tracks.length,
      preset,
      profile: dna?.mixProfile,
      autoPreset: dna?.recommendedPreset,
      beforeFluidity: before.fluidityScore,
      afterFluidity: report.fluidityScore,
      v2Keys: tracks.filter((t) => t.keySource === "v2").length,
      bpmCount: tracks.filter((t) => t.bpm != null).length,
      cueCount: tracks.filter((t) => t.cueFadeIn != null || t.cueFadeOut != null).length,
      ...report,
      manualCues: (cues || []).filter((c) => c.manual).length,
    });
    say(`${existing ? "Playlist order verified" : "Mixed copy created"} · ${tracks.length} tracks · ${report.fluidityScore == null ? "limited data" : "fluidity " + report.fluidityScore + "/100"}`);
    return { newUri, order, tracks, preset, cues, dna, ...report };
  }

  const start = (uri, existing = false, opts = {}) => playlists.run(uri, () => mix(uri, existing, opts));

  // --- Multi-Round Seed Crawler Integration ---
  const TRAY_KEY = "dj-mix-seed-tray";
  function loadTray() {
    try { return JSON.parse(sessionStorage.getItem(TRAY_KEY) || "[]"); } catch { return []; }
  }
  function saveTray(list) {
    try { sessionStorage.setItem(TRAY_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  }

  function seedTypeFromUri(uri) {
    if (URI.isTrack(uri)) return "track";
    if (URI.isArtist(uri)) return "artist";
    if (URI.isPlaylistV1OrV2(uri)) return "playlist";
    return null;
  }

  const buildCrawlerAdapter = () => DJMixCrawlerAdapter.create({ Spicetify, Core, Crawler: DJMixCrawler, audioFeatures, getToken: token, log });

  // Resolve artist tags only on demand. An untagged collaborator may still match.
  async function tagGenres(tracks, progress, cancelled) {
    const adapter = buildCrawlerAdapter();
    const tags = new Map();
    const ids = [...new Set(tracks.flatMap(t => t.artistIds)
      .filter(id => /^spotify:artist:[a-zA-Z0-9]+$/.test(id)))];
    let cursor = 0;
    async function worker() {
      while (cursor < ids.length && !cancelled()) {
        const id = ids[cursor++];
        const genres = await adapter.getArtistGenres(id);
        tags.set(id, genres);
        progress(tags.size, ids.length);
      }
    }
    await Promise.all([worker(), worker()]);
    return tracks.map(t => ({
      ...t,
      genres: [...new Set(t.artistIds.flatMap(id => tags.get(id) || []))],
      genresIncomplete: !t.artistIds.length || t.artistIds.length < t.artists.length ||
        t.artistIds.some(id => !tags.get(id)?.length),
    }));
  }

  async function filterPlaylist(uri) {
    DJMixUI.progress(uri, "Reading playlist", "Checking track metadata…");
    const snapshot = await playlists.read(uri, true, { allowReadOnly: true });
    const rows = snapshot.items.filter(t => supported(t) && !t.isLocal && !t.is_local);
    const tracks = await describe(rows, (n, total) =>
      DJMixUI.progress(uri, "Analyzing tracks", n + " / " + total));
    if (!tracks.length) throw Error("No supported tracks to filter");
    DJMixUI.clear(uri);
    // Do not interpret a name used for mixer diversity as an artist ID.
    tracks.forEach((track, i) => {
      track.artistIds = (rows[i].artists || []).map(a =>
        a.uri || (/^[a-zA-Z0-9]{22}$/.test(a.id) ? "spotify:artist:" + a.id : null)).filter(Boolean);
    });
    const choice = await DJMixUI.filterModal(snapshot, tracks, tagGenres);
    if (!choice) return;
    const { rules, classified, existing, name } = choice;
    const { keep, remove, unknown } = DJMixFilter.evaluate(classified, rules);
    const unverified = new Set(unknown.map(t => t.uid));
    const matches = keep.filter(t => !unverified.has(t.uid));
    if (!matches.length) throw Error("No confirmed matches");
    if (existing) {
      if (!snapshot.canEdit || !remove.length) throw Error("No editable selection");
      DJMixUI.progress(uri, "Filtering playlist", "Verifying entries…");
      await DJMixFilter.removeVerified(uri, snapshot, remove, playlists, Platform.PlaylistAPI);
      playlists.forgetOrder(uri);
      say("Removed " + remove.length + " tracks · Remaining order verified");
    } else {
      DJMixUI.progress(uri, "Creating filtered copy", name);
      const copy = await createPlaylist([uri], name, matches.map(t => t.uri));
      Platform.History.push(URI.fromString(copy).toURLPath(true));
      say("Filtered copy verified · " + matches.length + " tracks");
    }
  }

  async function resolveSeedLabel(uri, type) {
    const adapter = buildCrawlerAdapter();
    try {
      if (type === "track") {
        const tr = await adapter.getTrack(uri);
        if (tr?.title) return `${tr.title}${tr.artists?.[0] ? ` — ${tr.artists[0]}` : ""}`;
      } else if (type === "artist") {
        const ag = await adapter.getArtistGraph(uri);
        if (ag?.name) return ag.name;
      } else if (type === "playlist") {
        const meta = await Platform.PlaylistAPI.getMetadata(uri);
        if (meta?.name) return meta.name;
      }
    } catch { /* fallback to ID */ }
    return uri.split(":").pop();
  }

  async function addToTray(uris) {
    const tray = loadTray();
    let added = 0;
    for (const uri of uris) {
      const type = seedTypeFromUri(uri);
      if (!type || tray.some((s) => s.uri === uri)) continue;
      const name = await resolveSeedLabel(uri, type);
      tray.push({ type, uri, name });
      added++;
    }
    saveTray(tray);
    say(added ? `Added ${added} seed${added === 1 ? "" : "s"} to Crawler tray (${tray.length} total)` : `Already in Crawler tray (${tray.length} seeds)`);
  }

  async function openCrawler(extraUris = []) {
    const tray = loadTray();
    const merged = [...tray];
    for (const uri of extraUris) {
      const type = seedTypeFromUri(uri);
      if (type && !merged.some((s) => s.uri === uri)) {
        merged.unshift({ type, uri, name: await resolveSeedLabel(uri, type) });
      }
    }
    const cfg = await DJMixUI.crawlerModal(merged, { onClearSeeds: () => saveTray([]) });
    if (!cfg) return;

    const jobKey = "crawler:" + Date.now();
    const adapter = buildCrawlerAdapter();
    try {
      log("crawl start", { seeds: cfg.seeds, rounds: cfg.rounds, targetSize: cfg.targetSize, mode: cfg.mode, includeSeeds: cfg.includeSeeds });
      const search = mode => DJMixCrawler.crawl(cfg.seeds, adapter, {
        rounds: cfg.rounds,
        targetSize: cfg.targetSize,
        mode,
        includeSeeds: cfg.includeSeeds,
        onProgress: (p) => DJMixUI.progress(jobKey, `Seed Crawler · Round ${p.round}/${p.totalRounds}`, `${p.phase} (${p.candidates} tracks · ${p.artistsExpanded ?? 0} artists)`),
      });
      let result = await search(cfg.mode);
      if (!result.tracks.length) {
        log("crawl empty", { stats: result.stats, diag: adapter.getDiagnostics?.() });
        throw Error(cfg.mode === "tight" ? "No verified matches in Tight. Try Balanced or different seeds." : "No tracks found from those seeds");
      }

      if (!result.stats.discoveries) throw Error("No new matches. Try Balanced or change your seeds.");
      if (result.tracks.length < cfg.targetSize) {
        DJMixUI.clear(jobKey);
        const decision = await DJMixUI.confirm(cfg.name, `Create ${result.tracks.length} of ${cfg.targetSize} requested tracks`,
          result.tracks.length, null, cfg.mode === "tight");
        if (!decision) return;
        if (decision === "balanced") {
          const wider = await search("balanced");
          DJMixUI.clear(jobKey);
          const improved = wider.stats.discoveries && wider.tracks.length > result.tracks.length;
          if (improved) result = wider;
          const label = improved ? "Balanced" : "Tight · Balanced found no more tracks";
          if (!await DJMixUI.confirm(cfg.name, `Create ${result.tracks.length} of ${cfg.targetSize} tracks (${label})`, result.tracks.length)) return;
        }
      }
      let finalTracks = result.tracks;
      let fluidityMsg = "";

      DJMixUI.progress(jobKey, "Creating playlist", cfg.name);
      const requested = finalTracks.map(t => t.uri);
      const sources = cfg.seeds.filter(s => s.type === "playlist" && s.uri).map(s => s.uri);
      const newUri = await createPlaylist(sources, cfg.name, requested);

      if (cfg.autoMix && finalTracks.length >= 3) {
        DJMixUI.progress(jobKey, "Mixing crawled playlist", `Loading Spotify v2 audio data & ordering ${finalTracks.length} tracks…`);
        await new Promise((r) => setTimeout(r, 900));
        try {
          await playlists.exclusive(newUri, async () => {
            const meta = await playlists.read(newUri, true);
            if (!matchesCopy(meta.items, requested) || !meta.items.every(supported)) throw Error("Playlist changed or contains unsupported tracks");
            const v2Tracks = await describe(meta.items);
            if (!matchesCopy(v2Tracks, requested)) throw Error("Incomplete audio metadata read");
            const dna = Core.analyzePlaylist(v2Tracks);
            const groupByVibe = !!(dna && (dna.effectiveVibes >= 2.0 || dna.mixProfile === "open_format"));
            const order = await Core.order(v2Tracks, { preset: "auto", groupByVibe, dna });
            validateOrder(v2Tracks, order);
            const rep = Core.check(v2Tracks, order, { dna });
            const target = order.map(i => v2Tracks[i]);
            DJMixUI.clear(jobKey);
            if (await playlists.applyConfirmed(newUri, meta, target)) {
              finalTracks = order.map((i) => v2Tracks[i]);
              fluidityMsg = rep.fluidityScore == null ? " · limited data" : ` · fluidity ${rep.fluidityScore}/100`;
              mixSnapshots.set(newUri.split(":").pop(), {
                fluidityScore: rep.fluidityScore,
                profile: dna?.mixProfile,
                digests: order.map((i) => trackDigest(v2Tracks[i])),
              });
            }
          });
        } catch (mixErr) {
          throw Error(`Playlist created. Auto Mix not verified. ${mixErr.message}`);
        }
      }

      Platform.History.push(URI.fromString(newUri).toURLPath(true));
      DJMixUI.clear(jobKey);
      const diagnostics = adapter.getDiagnostics();
      const expansion = result.stats.extraRounds ? " · +" + result.stats.extraRounds + " rounds" : "";
      const repeats = result.stats.diversityRelaxed ? " · Repeat limits eased" : "";
      const credits = diagnostics.creditsRequested ? ` · Credits ${diagnostics.creditsFound}/${diagnostics.creditsRequested}` : "";
      const audio = Math.round(result.stats.audioCoverage * 100);
      say(`Created "${cfg.name}" · ${finalTracks.length} tracks · Audio coverage ${audio}%${expansion}${repeats}${credits}${fluidityMsg}`);
      log("crawl done", result.stats, adapter.getDiagnostics?.());
      return { newUri, ...result, tracks: finalTracks };
    } catch (e) {
      DJMixUI.clear(jobKey);
      log("crawl error", e?.message || e, adapter.getDiagnostics?.());
      say(e.message || "crawler failed", true);
    }
  }

  async function tuneTransitions(uri) {
    const api = Platform.PlaylistMixingAPI;
    const T = DJMixTransitions;
    if (!["getComposedTransitionForTrackPair","getCustomTransitionForTrackPair","invalidateTransitionCache",
          "setTransitionForTrack","playTransitionPreview","stopTransitionPreview"].every(k => typeof api?.[k] === "function"))
      throw Error("This Spotify client does not expose the Mix editor.");
    const read = async () => {
      const snapshot = await playlists.read(uri);
      if (!snapshot.customMix) throw Error("Enable Mix on a playlist you own with editable transitions.");
      return snapshot.items;
    };
    const items = await read();
    const stats = {custom:0,missing:0,unavailable:0,styles:[]};
    const limited=e=>Number(e?.status ?? e?.code)===429;
    // Match Spotify's native preset enum only when the client supplies these styles.
    const styles={1:"Fade",2:"EQ swap",3:"Bass swap",4:"Bass swap + filter in",
      5:"Bass swap + filter out",6:"Bass swap + echo",8:"Filter out",9:"Filter in",10:"Filter in/out",11:"Cut"};
    const ids=Object.keys(styles).map(Number);
    try {
      stats.max=await api.getMaxTransitionLength?.();
      const result=await api.getStylesForPresetIds?.(ids);
      if (result?.presetStyles?.length===ids.length)
        stats.styles=ids.filter((id,i)=>result.presetStyles[i]?.volumeStyle).map(id=>({id,name:styles[id]}));
    } catch(e) { if(limited(e)) throw e; }
    const cache = new Map();
    let lyricCooldown = false;
    async function vocals(t) {
      if (cache.has(t.uri)) return cache.get(t.uri);
      if (lyricCooldown || !Spicetify.CosmosAsync?.get) return null;
      const image = t.album?.images?.[0]?.url || t.images?.[0]?.url || "";
      const path = image ? "/image/"+encodeURIComponent(image) : "";
      let timing = null;
      try {
        const data = await Spicetify.CosmosAsync.get("https://spclient.wg.spotify.com/color-lyrics/v2/track/"+
          t.uri.split(":")[2]+path+"?format=json&vocalRemoval=false");
        if ([401,403,429].includes(Number(data?.code ?? data?.status))) lyricCooldown = true;
        timing = T.intervals(data?.lyrics,t.duration?.milliseconds);
      } catch (e) {
        if ([401,403,429].includes(Number(e?.status ?? e?.code))) lyricCooldown = true;
      }
      cache.set(t.uri,timing);
      return timing;
    }
    const rows=[];
    const scan = DJMixUI.scanStatus();
    try {
      api.invalidateTransitionCache(uri);
      for (let i=0; i<items.length-1; i++) {
        if (scan.cancelled()) return;
        scan.update(i+1,items.length-1,rows.length);
        const a=items[i], b=items[i+1];
        if (!supported(a) || !supported(b) || !a.duration?.milliseconds || !b.duration?.milliseconds) {
          stats.unavailable++;
          continue;
        }
        if (i) await new Promise(resolve=>setTimeout(resolve,220));
        if (scan.cancelled()) return;
        const ctx=T.context(a,b);
        let current;
        try {
          if (await api.getCustomTransitionForTrackPair(uri,a.uri,b.uri,ctx)) { stats.custom++; continue; }
          current=await api.getComposedTransitionForTrackPair(uri,a.uri,b.uri,ctx);
        } catch(e) {
          if (limited(e)) throw e;
          stats.unavailable++;
          continue;
        }
        const o=current?.overlap;
        // Native Auto can include pre-roll. Only its unedited preview keeps that padding.
        const base=T.recipe(current,a,b,o?.startBMs<0 ? {...o,startBMs:0} : o);
        if (!base) { stats.unavailable++; continue; }
        const A=await vocals(a), B=await vocals(b);
        if (!A || !B) stats.missing++;
        const choices=[];
        if (T.clashMs(current.overlap,A,B)>=350 && api.getAutoTransitionCandidatesForTrackPair) {
          let pair;
          try { pair=await api.getAutoTransitionCandidatesForTrackPair(a.uri,b.uri,ctx); }
          catch(e) { if(limited(e)) throw e; }
          if (pair?.autoTransition) choices.push(pair.autoTransition);
          if (pair?.beatmatchedCandidate && pair.beatmatchOverrideAllowed!==false) choices.push(pair.beatmatchedCandidate);
        }
        const candidate=T.plan(a,b,current,choices,A,B);
        const proposed=stats.max>0 && candidate?.transition.overlap.durationMs>stats.max ? null : candidate;
        if (scan.cancelled()) return;
        rows.push({a,b,index:i,current,base,transition:base,choices,linesA:A,linesB:B,...proposed,
          suggested:proposed?.transition,selected:!!proposed});
      }
    } finally { scan.close(); }
    if (!rows.length) throw Error("No editable Auto transitions found. Existing custom transitions were preserved.");
    let savedTotal = 0;
    const onSave = async (batch, onProgress) => {
      const count = await T.save(api, uri, batch, read, onProgress);
      savedTotal += count;
      return count;
    };
    const selected = await DJMixUI.tune(rows, stats, api, uri, onSave);
    if (selected?.length) {
      await onSave(selected, (n, total) => DJMixUI.progress(uri, "Saving transitions", n + " / " + total));
    }
    if (savedTotal > 0) {
      say(`Verified ${savedTotal} custom transition${savedTotal === 1 ? "" : "s"}. Playlist order unchanged.`);
    }
    return savedTotal;
  }

  Spicetify.SVGIcons["dj-mix"] =
    '<circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" fill="currentColor"/><path d="M8 1.5v3M14.5 8h-3M8 14.5v-3M1.5 8h3" stroke="currentColor" stroke-width="1.3"/>';
  const { Item, SubMenu } = Spicetify.ContextMenu;
  new SubMenu("DJ Mix", [
    new Item("Mix existing playlist", ([uri]) => start(uri, true), ([uri]) => URI.isPlaylistV1OrV2(uri)),
    new Item("Create mixed copy", ([uri]) => start(uri), ([uri]) => URI.isPlaylistV1OrV2(uri)),
    new Item("Undo last reorder", ([uri]) => playlists.run(uri, () => playlists.restore(uri)),
      ([uri]) => URI.isPlaylistV1OrV2(uri) && playlists.canUndo(uri)),
    new Item("Crawl playlist from this", (uris) => openCrawler(uris)),
    new Item("Add to Seed Crawler tray", (uris) => addToTray(uris)),
    new Item("Open Seed Crawler tray", () => openCrawler([]), () => loadTray().length > 0),
    new Item("Tune transitions", ([uri]) => playlists.run(uri, () => tuneTransitions(uri)),
      ([uri]) => URI.isPlaylistV1OrV2(uri)),
    ...["Resume if unchanged", "Restore interrupted order"].map((label, i) =>
      new Item(label, ([uri]) => playlists.run(uri, () => playlists.recover(uri, i === 1)),
        ([uri]) => URI.isPlaylistV1OrV2(uri) && playlists.canResume(uri))),
    new Item("Filter playlist", ([uri]) => playlists.run(uri, () => filterPlaylist(uri)),
      uris => uris.length === 1 && URI.isPlaylistV1OrV2(uris[0])),
  ], (uris) => uris.length >= 1 && uris.every((u) => !!seedTypeFromUri(u)), false, "dj-mix").register();
  window.DJMix = { run: start, crawl: openCrawler, loadTracks, core: Core, crawler: DJMixCrawler, presets: Core.ARC_PRESETS };
  log("loaded");
})();

// "Year" column in playlist track lists: the release year of each track, right before the duration.
(async function DJMixYearColumn() {
  while (!window.Spicetify?.Platform?.PlaylistAPI || !Spicetify.Platform.History) await new Promise((r) => setTimeout(r, 300));
  const { Platform } = Spicetify;
  const YEAR_WIDTH = 64;
  const NATIVE = ["main-trackList-rowSectionIndex", "main-trackList-rowSectionStart", "main-trackList-rowSectionVariable", "main-trackList-rowSectionEnd"];

  // Years for the playlist on screen: track uri -> year
  let years = { uri: null, map: new Map(), loading: null, missesAt: 0 };
  const playlistUri = () => {
    const m = /^\/playlist\/([A-Za-z0-9]+)/.exec(Platform.History.location?.pathname || "");
    return m ? `spotify:playlist:${m[1]}` : null;
  };
  async function loadYears(uri) {
    const contents = await Platform.PlaylistAPI.getContents(uri, { offset: 0, limit: 10000 });
    const map = new Map();
    for (const it of contents.items || []) {
      if (!it) continue;
      const iso = it.release?.isoString || it.album?.releaseDate?.isoString;
      if (it.uri && iso) map.set(it.uri, iso.slice(0, 4));
    }
    return map;
  }
  function ensureYears(uri) {
    if (years.uri === uri && !years.loading) return;
    if (years.uri === uri && years.loading) return;
    years = { uri, map: new Map(), loading: null, missesAt: 0 };
    years.loading = loadYears(uri).then((map) => { if (years.uri === uri) { years.map = map; years.loading = null; refresh(true); } })
      .catch((e) => { console.warn("[DJ Mix] years", e); years.loading = null; });
  }

  // Track uri behind a row: walk up the React fiber to the component that renders the track
  function rowTrackUri(row) {
    const key = Object.keys(row).find((k) => k.startsWith("__reactFiber"));
    let f = key && row[key];
    for (let d = 0; f && d < 20; d++, f = f.return) {
      const p = f.memoizedProps;
      if (!p || typeof p !== "object") continue;
      for (const v of [p.uri, p.item?.uri, p.track?.uri, p.value?.item?.uri]) {
        if (typeof v === "string" && v.startsWith("spotify:track:")) return v;
      }
    }
    return null;
  }

  const nativeCells = (row) => [...row.children].filter((c) => !c.classList.contains("dj-mix-year") && NATIVE.some((n) => c.classList.contains(n)) && getComputedStyle(c).display !== "none");

  // Keep Spotify's proportions, add a fixed-width year track before [last]
  function templateFor(header) {
    const cells = nativeCells(header);
    if (cells.length < 3) return null;
    const w = cells.map((c) => c.getBoundingClientRect().width);
    const last = Math.max(w[w.length - 1], 1);
    const parts = [`[index] ${Math.round(w[0])}px`, `[first] ${(w[1] / last).toFixed(3)}fr`];
    for (let i = 2; i < cells.length - 1; i++) parts.push(`[var${i - 1}] ${(w[i] / last).toFixed(3)}fr`);
    parts.push(`[var${cells.length - 2}] ${YEAR_WIDTH}px`, "[last] minmax(120px,1fr)");
    return { key: cells.length, css: parts.join(" ") };
  }

  function addCell(row, isHeader) {
    const end = row.querySelector(":scope > .main-trackList-rowSectionEnd");
    if (!end) return null;
    let cell = row.querySelector(":scope > .dj-mix-year");
    // Spotify may insert its own cells after ours when it re-renders a row: keep ours right before the duration
    if (cell && cell.nextElementSibling !== end) row.insertBefore(cell, end);
    if (!cell) {
      cell = document.createElement("div");
      cell.className = "main-trackList-rowSectionVariable dj-mix-year";
      cell.setAttribute("role", isHeader ? "columnheader" : "gridcell");
      cell.style.cssText = "display:flex;align-items:center;";
      const span = document.createElement("span");
      span.className = isHeader ? "dj-mix-year-head" : "dj-mix-year-text";
      cell.appendChild(span);
      if (isHeader) {
        cell.style.cursor = "pointer";
        cell.title = "Sort this playlist by release year";
        cell.addEventListener("click", () => sortByYear(playlistUri()));
      }
      row.insertBefore(cell, end);
    }
    return cell;
  }

  // One stylesheet rule per track list. Spotify re-renders rows and resets inline styles; a rule survives that.
  const rules = new Map(); // grid id -> css
  let gridSeq = 0;
  function writeRules() {
    sheet.textContent = BASE_CSS + [...rules].map(([id, css]) =>
      `[data-dj-mix-grid="${id}"] :is(.main-trackList-trackListHeaderRow,.main-trackList-trackListRow){grid-template-columns:${css}!important}`).join("\n");
  }

  function apply(grid, force) {
    const header = grid.querySelector(".main-trackList-trackListHeaderRow");
    if (!header) return;
    const id = grid.dataset.djMixGrid || (grid.dataset.djMixGrid = String(++gridSeq));
    const count = nativeCells(header).length;
    if (force || grid.dataset.djMixYearKey !== String(count) || !rules.has(id)) {
      const t = templateFor(header);
      if (!t) return;
      grid.dataset.djMixYearKey = String(t.key);
      if (rules.get(id) !== t.css) { rules.set(id, t.css); writeRules(); }
    }
    const head = addCell(header, true);
    if (head && head.firstChild.textContent !== "Year") head.firstChild.textContent = "Year";
    let misses = 0;
    for (const row of grid.querySelectorAll(".main-trackList-trackListRow")) {
      const cell = addCell(row, false);
      if (!cell) continue;
      const uri = row.dataset.djMixUri || (row.dataset.djMixUri = rowTrackUri(row) || "");
      const y = uri ? years.map.get(uri) : null;
      if (!y && uri && !years.loading) misses++;
      if (cell.firstChild.textContent !== (y || "")) cell.firstChild.textContent = y || "";
    }
    // Rows recycle while scrolling: a new uri on a reused row needs a fresh lookup
    for (const row of grid.querySelectorAll(".main-trackList-trackListRow[data-dj-mix-uri]")) {
      const now = rowTrackUri(row);
      if (now && now !== row.dataset.djMixUri) {
        row.dataset.djMixUri = now;
        const txt = row.querySelector(".dj-mix-year-text");
        if (txt) txt.textContent = years.map.get(now) || "";
      }
    }
    // Prune stale rules for detached grids on long sessions
    if (rules.size > 8) {
      let pruned = false;
      for (const gridId of rules.keys()) {
        if (!document.querySelector(`[data-dj-mix-grid="${gridId}"]`)) {
          rules.delete(gridId);
          pruned = true;
        }
      }
      if (pruned) writeRules();
    }
    // A track added to the playlist after loading: reload, at most every 10 s
    const curUri = playlistUri();
    if (misses && curUri && Date.now() - years.missesAt > 10000) {
      years.missesAt = Date.now();
      years.uri = null;
      ensureYears(curUri);
    }
  }

  // Click on "Year": reorder the playlist itself by release year (Spotify has no year sort for playlists).
  const direction = new Map();
  function sortByYear(uri) {
    if (!uri) return;
    return DJMixPlaylist.run(uri, async () => {
      const snapshot = await DJMixPlaylist.read(uri);
      const asc = direction.get(uri) !== "asc";
      const year = (it) => (it.release?.isoString || it.album?.releaseDate?.isoString || "").slice(0, 4);
      const target = snapshot.items.slice().sort((a, b) => {
        const x = year(a), y = year(b);
        if (!x || !y) return Number(!x) - Number(!y);
        return asc ? x.localeCompare(y) : y.localeCompare(x);
      });
      if (!await DJMixUI.confirm(snapshot.name, "Sort by year", target.length)) return;
      if (!await DJMixPlaylist.applyConfirmed(uri, snapshot, target)) return;
      direction.set(uri, asc ? "asc" : "desc");
      // Show the playlist in its own order ("Custom order"), not in a view sort like "Recently added"
      const L = Platform.LocalStorageAPI;
      const st = { ...(L?.getItem("sortedState") || {}) };
      if (st[uri]) { delete st[uri]; L.setItem("sortedState", st); }
      Spicetify.showNotification(`DJ Mix: sorted by year, ${asc ? "oldest" : "newest"} first`);
    });
  }

  function clear() {
    document.querySelectorAll(".dj-mix-year").forEach((c) => c.remove());
    if (rules.size) { rules.clear(); writeRules(); }
  }

  let timer = null, busy = false;
  function refresh(force) {
    if (busy) return;
    busy = true;
    try { refreshNow(force); } finally { busy = false; }
  }
  function refreshNow(force) {
    const uri = playlistUri();
    if (!uri) return clear();
    ensureYears(uri);
    document.querySelectorAll(".main-trackList-trackListHeaderRow").forEach((h) => {
      const grid = h.closest('[role="grid"]') || h.parentElement?.parentElement;
      if (grid) apply(grid, force);
    });
  }
  const BASE_CSS = `.dj-mix-year-text{color:var(--text-subdued,#a7a7a7);font-size:.875rem;font-variant-numeric:tabular-nums}
.dj-mix-year-head{color:var(--text-subdued,#a7a7a7);font-size:.875rem}
.dj-mix-year[role="columnheader"]:hover .dj-mix-year-head{color:var(--text-base,#fff)}
.main-trackList-trackListRow:hover .dj-mix-year-text,.main-trackList-selected .dj-mix-year-text{color:var(--text-base,#fff)}
`;
  const sheet = document.createElement("style");
  sheet.textContent = BASE_CSS;
  document.head.appendChild(sheet);
  // Only react to changes inside track lists; ignore our own year cells
  new MutationObserver((muts) => {
    for (const m of muts) {
      const t = m.target;
      if (t.nodeType !== 1 || t.closest?.(".dj-mix-year")) continue;
      if (t.closest?.('[role="grid"]') || [...m.addedNodes].some((n) => n.nodeType === 1 && (n.matches?.('[role="grid"], .main-trackList-trackListRow, .main-trackList-trackListHeaderRow') || n.querySelector?.(".main-trackList-trackListHeaderRow")))) {
        refresh(false);
        return;
      }
    }
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(() => refresh(true), 200); });
  Platform.History.listen(() => setTimeout(() => refresh(true), 300));
  refresh(true);
})();
