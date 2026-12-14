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
if (typeof module !== "undefined") module.exports = DJMixCore;
