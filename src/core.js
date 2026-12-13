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
    const m = /^(\d{1,2})([AB])$/.exec(s || "");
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

  // Coarse rhythmic/groove family to stop dembow vs 4-on-the-floor vs live-rock flamming.
  function grooveFamily(t) {
    const bpm = validBpm(t.bpm) ? t.bpm : null;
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
        const bpmGap = (validBpm(a.bpm) && validBpm(b.bpm)) ? Math.abs(a.bpm - b.bpm) : 0;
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
      const mismatch = ramp(maxQ, 0.66, 0.78) * ramp(0.58 - minQ, 0, 0.12) * ramp(gap, 0.18, 0.28);
      driftPenalty = Math.max(1.15 * gap * mismatch, 0.45 * ramp(0.45 - minQ, 0, 0.45));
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
    // Triangle inequality: max known cost is <= 6.0 + 1.45 + 0.12 + 2.5 = 10.07 <= 2 * 5.1.
    if (!validBpm(a.bpm) || !validBpm(b.bpm)) return 5.1 + meter;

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
      // Half/double-time in Spotify Mix misaligns bar phrasing unless both tracks share compatible quantized grooves
      halfPenalty = compatHalf ? 0.25 : 1.45;
    }

    const signed = mult === 1 ? Math.log(b.bpm / a.bpm) : 0;
    const dragPenalty = signed < -0.02 ? 0.12 * ramp(-signed, 0.02, 0.04) : 0;
    const deadband = minQ < 0.48 ? 0.007 : 0.015;

    // Calibrated to Spotify Mix's pitch-lock engine: sweet spot <=3%, audible 3-6%,
    // strained 6-10%, and fallback-to-fade cliff above 10%.
    let curve;
    if (pct <= deadband) {
      curve = 0;
    } else if (pct <= 0.04) {
      const u = (pct - deadband) / (0.04 - deadband);
      curve = 0.14 * u + 0.34 * u * u;
    } else if (pct <= 0.06) {
      const u = (pct - 0.04) / 0.02;
      curve = 0.48 + 0.56 * (0.4 * u + 0.6 * u * u);
    } else if (pct <= 0.10) {
      const u = (pct - 0.06) / 0.04;
      curve = 1.04 + 2.66 * (0.35 * u + 0.65 * u * u);
    } else {
      curve = Math.min(6.0, 3.70 + 16.0 * (pct - 0.10));
    }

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

  // Phrasing boundary penalty: penalizes cold-outro -> cold-intro transitions where Spotify Mix Auto
  // is forced to overlap Track A's ending chorus/vocals directly onto Track B's immediate entry.
  function phrasingCost(a, b) {
    const hasDurA = num(a.durationMs) && a.durationMs > 0;
    const hasDurB = num(b.durationMs) && b.durationMs > 0;
    const hasStructA = hasDurA || classifyStructure(a) !== "standard";
    const hasStructB = (num(b.cueFadeIn) && b.cueFadeIn >= 0) || hasDurB || classifyStructure(b) !== "standard";
    if (!hasStructA || !hasStructB) return 0;
    const oA = outroRunway(a), iB = introRunway(b);
    const deficitA = ramp(0.48 - oA, 0, 0.43);
    const deficitB = ramp(0.48 - iB, 0, 0.43);
    return 0.85 * deficitA * deficitB;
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

  // Hierarchy grounded in DJ & Spotify Mix mechanics:
  // Tempo (BPM) & Harmonic Key & Vocal/Phrasing safety lead; Vibe continuity supports without breaking key/vocals.
  const PROFILE_WEIGHTS = {
    club_blend:     { bpm: 1.55, key: 1.55, vocal: 1.25, phrase: 1.05, mud: 1.00, rhythm: 1.00, vibe: 0.45 },
    groove_cut:     { bpm: 1.60, key: 1.15, vocal: 1.45, phrase: 1.15, mud: 1.05, rhythm: 0.95, vibe: 0.50 },
    chill_acoustic: { bpm: 1.05, key: 1.30, vocal: 1.15, phrase: 0.90, mud: 1.00, rhythm: 0.90, vibe: 0.85 },
    open_format:    { bpm: 1.65, key: 1.25, vocal: 1.30, phrase: 1.05, mud: 0.95, rhythm: 0.95, vibe: 0.55 },
    pop_vocal:      { bpm: 1.50, key: 1.45, vocal: 1.50, phrase: 1.15, mud: 1.05, rhythm: 0.95, vibe: 0.50 },
    balanced:       { bpm: 1.55, key: 1.35, vocal: 1.30, phrase: 1.00, mud: 1.00, rhythm: 0.95, vibe: 0.55 },
  };

  // Directed transition scorer calibrated for Spotify Mix's automatic overlap engine.
  // No artificial "handoff" ceiling: every vocal clash, key clash, and cold-boundary overlap pays full cost.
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

    return w.bpm * cBpm + w.key * cKey + w.vocal * cVocal + wPhrase * cPhrase + w.mud * cMud + w.rhythm * cRhythm + w.vibe * cVibe + cStep;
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
    valid.forEach(([, i], k) => {
      r[i] = valid.length > 1 ? k / (valid.length - 1) : 0.5;
    });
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

  const baseTitle = (t) => (t.title || "").toLowerCase().replace(/\s*[-(\[].*$/, "").trim();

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

  function clusterPockets(tracks, rnd) {
    const n = tracks.length;
    if (n < 16) return [tracks.map((_, i) => i)];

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
    { id: "latin",    label: "Latin / Afro",oct: false, mu: { bpm: 98,  energy: 0.77, danceability: 0.81, acousticness: 0.16, instrumentalness: 0.01, speechiness: 0.12, valence: 0.74, durMin: 3.3 }, sd: { bpm: 10, energy: 0.11, danceability: 0.09, acousticness: 0.15, instrumentalness: 0.06, speechiness: 0.08, valence: 0.15, durMin: 0.8 } },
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

  async function orderSection(tracks, opts = {}) {
    const n = tracks.length;
    if (n < 3) return tracks.map((_, i) => i);

    const {
      steps = Math.max(70000, Math.min(240000, n * 950)),
      yieldEvery = 15000,
      preset = "auto",
      seed = 1,
    } = opts;

    const rnd = mulberry32(seed);
    const dna = opts.dna || analyzePlaylist(tracks);
    const weights = PROFILE_WEIGHTS[dna.mixProfile] || PROFILE_WEIGHTS.balanced;
    const rawEnergy = tracks.map(dancefloorEnergy);
    const E = energyRank(tracks);
    const validRaw = rawEnergy.filter((v) => v != null);
    const energyStd = stdDev(validRaw);

    const autoResolved = dna.recommendedPreset === "journey" ? "auto" : dna.recommendedPreset;
    const effectivePreset = preset === "auto" ? autoResolved : preset;
    const arcScale = effectivePreset === "chill" ? 0.2 : validRaw.length < 3 ? 0 : clip(energyStd / 0.14, 0.15, 1.0);

    const T = new Float32Array(n);
    for (let i = 0; i < n; i++) T[i] = target(i / (n - 1), n, effectivePreset);

    const DEADBAND = 0.12;
    const ARC_CAP = 0.95;
    const arcW = (dna.mixProfile === "open_format" ? 0.95 : 1.5) * arcScale;
    const arcMat = new Float32Array(n * n);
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

    const titles = tracks.map(baseTitle);
    const artists = tracks.map(trackArtistKeys);
    const albums = tracks.map((t) => (t.album || "").toLowerCase());

    const W = new Float32Array(n * n);
    for (let u = 0; u < n; u++) {
      const tu = tracks[u];
      const base = u * n;
      for (let v = 0; v < n; v++) {
        if (u === v) continue;
        const tv = tracks[v];
        const eDelta = (rawEnergy[v] != null && rawEnergy[u] != null) ? (rawEnergy[v] - rawEnergy[u]) : 0;
        W[base + v] = transitionCost(tu, tv, eDelta, weights);
      }
    }

    const R = new Float32Array(n * n);
    for (let u = 0; u < n; u++) {
      const base = u * n;
      for (let v = u + 1; v < n; v++) {
        let rep = 0;
        if (titles[u] && titles[u] === titles[v]) rep += 2.2;
        else if (hasArtistOverlap(artists[u], artists[v])) rep += 1.3;
        if (albums[u] && albums[u] === albums[v]) rep += 0.45;
        R[base + v] = rep;
        R[v * n + u] = rep;
      }
    }

    const K = Math.min(5, Math.max(1, Math.floor(n / 4)));

    const localPockets = clusterPockets(tracks, rnd);
    let initOrder = [];
    for (let p = 0; p < localPockets.length; p++) {
      let startNode = null;
      if (initOrder.length > 0) {
        const prev = initOrder[initOrder.length - 1];
        let best = localPockets[p][0], bestC = Infinity;
        for (const cand of localPockets[p]) {
          if (W[prev * n + cand] < bestC) { bestC = W[prev * n + cand]; best = cand; }
        }
        startNode = best;
      }
      initOrder.push(...ham2(localPockets[p], W, n, startNode));
    }

    const o = Int32Array.from(initOrder);

    // Steep repetition decay: back-to-back (1.0) and A-B-A ping-pong (0.55) outweigh distant d=4..5 repeats
    const repDecay = [0, 1.0, 0.55, 0.22, 0.09, 0.04];

    function fullCost(arr) {
      let c = 0;
      for (let i = 0; i < n; i++) {
        const u = arr[i];
        c += arcMat[u * n + i];
        if (i > 0) c += W[arr[i - 1] * n + u];
        const lim = Math.min(K, i);
        for (let d = 1; d <= lim; d++) {
          const r = R[arr[i - d] * n + u];
          if (r) c += r * repDecay[d];
        }
      }
      return c;
    }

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
        c += arcMat[arr[i] * n + i];
        if (i < hi) c += W[arr[i] * n + arr[i + 1]];
      }
      if (hi < n - 1) c += W[arr[hi] * n + arr[hi + 1]];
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

    function evalReverse(arr, i, j) {
      const before = rangeCost(arr, i, j);
      applyReverse(arr, i, j);
      const after = rangeCost(arr, i, j);
      applyReverse(arr, i, j);
      return after - before;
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

    function evalOrOpt(arr, i, len, newPos) {
      const lo = Math.min(i, newPos);
      const hi = Math.max(i + len - 1, newPos + len - 1);
      const before = rangeCost(arr, lo, hi);
      applyOrOpt(arr, i, len, newPos);
      const after = rangeCost(arr, lo, hi);
      applyOrOpt(arr, newPos, len, i);
      return after - before;
    }

    const maxRevLen = Math.min(20, n - 1);
    const maxOrDist = Math.min(28, n - 1);
    const uphill = [];
    for (let m = 0; m < 600; m++) {
      const u = rnd();
      let d = 0;
      if (u < 0.45) {
        const len = 1 + Math.floor(rnd() * Math.min(4, n - 2));
        const i = Math.floor(rnd() * (n - len + 1));
        const lo = Math.max(0, i - maxOrDist);
        const hi = Math.min(n - len, i + maxOrDist);
        const p = lo + Math.floor(rnd() * (hi - lo + 1));
        if (p !== i) d = evalOrOpt(o, i, len, p);
      } else if (u < 0.80) {
        const len = 2 + Math.floor(rnd() * Math.max(1, maxRevLen - 1));
        const i = Math.floor(rnd() * (n - len + 1));
        d = evalReverse(o, i, i + len - 1);
      } else {
        const i = Math.floor(rnd() * n);
        const j = Math.floor(rnd() * n);
        if (i !== j) d = evalSwap(o, Math.min(i, j), Math.max(i, j));
      }
      if (d > 1e-6) uphill.push(d);
    }

    let T0 = 1.0, Tend = 0.005;
    if (uphill.length >= 10) {
      const meanUp = uphill.reduce((a, b) => a + b, 0) / uphill.length;
      T0 = Math.max(0.05, -meanUp / Math.log(0.8));
      for (let it = 0; it < 8; it++) {
        let acc = 0;
        for (let k = 0; k < uphill.length; k++) acc += Math.exp(-uphill[k] / T0);
        acc /= uphill.length;
        if (acc <= 0.001 || acc >= 0.999) break;
        T0 *= Math.log(acc) / Math.log(0.8);
      }
      const p05 = percentile(uphill, 0.05);
      Tend = Math.max(1e-4, Math.min(T0 * 0.05, -Math.max(p05, 0.01) / Math.log(0.005)));
    }

    let curCost = fullCost(o);
    let bestCost = curCost;
    const best = Int32Array.from(o);
    const ratio = Tend / T0;

    for (let s = 0; s < steps; s++) {
      if (yieldEvery && s > 0 && s % yieldEvery === 0) {
        await new Promise((r) => setTimeout(r, 0));
      }
      const temp = T0 * Math.pow(ratio, s / steps);
      const mv = rnd();
      let d = 0;

      if (mv < 0.45 && n >= 4) {
        const len = 1 + Math.floor(rnd() * Math.min(4, n - 2));
        const i = Math.floor(rnd() * (n - len + 1));
        const dist = s > steps * 0.6 ? Math.min(18, n - len) : n - len;
        const lo = Math.max(0, i - dist);
        const hi = Math.min(n - len, i + dist);
        const p = lo + Math.floor(rnd() * (hi - lo + 1));
        if (p === i) continue;
        d = evalOrOpt(o, i, len, p);
        if (d <= 0 || rnd() < Math.exp(-d / temp)) {
          applyOrOpt(o, i, len, p);
          curCost += d;
          if (curCost < bestCost) { bestCost = curCost; best.set(o); }
        }
      } else if (mv < 0.80) {
        const len = 2 + Math.floor(rnd() * Math.max(1, maxRevLen - 1));
        const i = Math.floor(rnd() * (n - len + 1));
        const j = i + len - 1;
        d = evalReverse(o, i, j);
        if (d <= 0 || rnd() < Math.exp(-d / temp)) {
          applyReverse(o, i, j);
          curCost += d;
          if (curCost < bestCost) { bestCost = curCost; best.set(o); }
        }
      } else if (mv < 0.95) {
        let i = Math.floor(rnd() * n);
        let j = Math.floor(rnd() * n);
        if (i === j) continue;
        if (i > j) { const t = i; i = j; j = t; }
        d = evalSwap(o, i, j);
        if (d <= 0 || rnd() < Math.exp(-d / temp)) {
          const t = o[i]; o[i] = o[j]; o[j] = t;
          curCost += d;
          if (curCost < bestCost) { bestCost = curCost; best.set(o); }
        }
      } else {
        const i = Math.floor(rnd() * (n - 1));
        d = evalSwap(o, i, i + 1);
        if (d <= 0 || rnd() < Math.exp(-d / temp)) {
          const t = o[i]; o[i] = o[i + 1]; o[i + 1] = t;
          curCost += d;
          if (curCost < bestCost) { bestCost = curCost; best.set(o); }
        }
      }
    }

    o.set(best);

    const candK = Math.min(20, n - 1);
    const posOf = new Int32Array(n);
    const rebuildPos = () => { for (let i = 0; i < n; i++) posOf[o[i]] = i; };
    const neighbors = Array.from({ length: n }, (_, u) => {
      const idx = [];
      for (let v = 0; v < n; v++) if (v !== u) idx.push(v);
      idx.sort((a, b) => W[u * n + a] - W[u * n + b]);
      return idx.slice(0, candK);
    });

    for (let pass = 0; pass < 3; pass++) {
      let improved = false;
      rebuildPos();
      for (let i = 0; i < n - 1; i++) {
        if (evalSwap(o, i, i + 1) < -1e-6) {
          const t = o[i]; o[i] = o[i + 1]; o[i + 1] = t;
          posOf[o[i]] = i; posOf[o[i + 1]] = i + 1;
          improved = true;
        }
      }
      for (let i = 0; i < n - 1; i++) {
        const u = o[i];
        const cands = neighbors[u];
        for (let c = 0; c < cands.length; c++) {
          const j = posOf[cands[c]];
          if (j === i + 1 || j === i) continue;
          if (j > i + 1 && j - (i + 1) <= 16) {
            if (evalReverse(o, i + 1, j) < -1e-6) {
              applyReverse(o, i + 1, j);
              rebuildPos();
              improved = true;
              break;
            }
          }
          const newPos = j > i ? i + 1 : i;
          if (newPos !== j && evalOrOpt(o, j, 1, newPos) < -1e-6) {
            applyOrOpt(o, j, 1, newPos);
            rebuildPos();
            improved = true;
            break;
          }
        }
      }
      if (!improved) break;
    }

    return Array.from(o);
  }

  // Public optimizer: enforces strict quarantine of unmixable tracks at the end
  // and partitions huge playlists (>450 tracks) into bounded arc-aligned sections.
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

    const MAX_SECTION = 450;
    if (m <= MAX_SECTION) {
      const sub = mixIndices.map((i) => tracks[i]);
      const local = await orderSection(sub, opts);
      return local.map((li) => mixIndices[li]).concat(unmixIndices);
    }

    // Bounded sections for very large playlists: allocate tracks by the global energy arc.
    const { preset = "auto", seed = 1 } = opts;
    const dna = opts.dna || analyzePlaylist(mixIndices.map((i) => tracks[i]));
    const autoResolved = dna.recommendedPreset === "journey" ? "auto" : dna.recommendedPreset;
    const effectivePreset = preset === "auto" ? autoResolved : preset;
    const numSec = Math.ceil(m / 240);
    const secTargets = Array.from({ length: numSec }, (_, s) => target((s + 0.5) / numSec, m, effectivePreset));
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

    const buckets = Array.from({ length: numSec }, () => []);
    const baseSize = Math.floor(measured.length / numSec);
    const rem = measured.length % numSec;
    let cursor = 0;
    for (let k = 0; k < numSec; k++) {
      const s = secOrderByEnergy[k];
      const take = baseSize + (k < rem ? 1 : 0);
      for (let j = 0; j < take; j++) buckets[s].push(measured[cursor++][1]);
    }
    for (let i = 0; i < unmeasured.length; i++) {
      buckets[i % numSec].push(unmeasured[i]);
    }

    const out = [];
    for (let s = 0; s < numSec; s++) {
      const ids = buckets[s];
      if (ids.length < 3) {
        out.push(...ids);
      } else {
        const sub = ids.map((i) => tracks[i]);
        const perSecSteps = opts.steps != null
          ? Math.max(50, Math.floor(opts.steps / numSec))
          : Math.max(40000, Math.min(120000, ids.length * 600));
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
        const local = await orderSection(sub, { ...opts, dna, steps: perSecSteps, preset: secPreset, seed: seed + s * 31 });
        out.push(...local.map((li) => ids[li]));
      }
    }
    return out.concat(unmixIndices);
  }

  // --- 10. Diagnostics & Fluidity Metrics ---

  // Recommends the best native Spotify Mix preset, bar length, and beatmatch flag for a transition.
  // Follows Spotify Mix's real rules: 16 bars only unlocks >110 BPM; pitch-lock degrades >4% and
  // falls back >10%; live drummers / beatless tracks work best with beatmatch off.
  function suggestSpotifyTransition(a, b) {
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
    if (fa === "live_organic" || fb === "live_organic" || rC >= 1.2) {
      return { preset: "Smooth Crossfade", bars: 2, beatmatch: false, manual: true, reason: "live drums / grid drift" };
    }
    const maxSp = Math.max(num(a.speechiness) ? a.speechiness : 0, num(b.speechiness) ? b.speechiness : 0);
    const rapCut = (fa === "urban_rhythmic" || fb === "urban_rhythmic") && maxSp >= 0.26;
    if (rapCut || vClash >= 2.4 || (offWheel(a.cam, b.cam) && vClash >= 0.8)) {
      return { preset: "Slam", bars: 2, beatmatch: pct == null || pct <= 0.08, manual: true, reason: "avoid vocal clash" };
    }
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

  function check(tracks, o, opts = {}) {
    let off = 0, keyPairs = 0, twins = 0, badBpmJumps = 0, artistPingPongs = 0, artistPairs = 0;
    let vocalClashes = 0, muddyTransitions = 0, driftClashes = 0;
    let bpmPctSum = 0, bpmPctCount = 0, maxBpmDiffPct = 0;
    let energyStepSum = 0, energyStepCount = 0;
    let vibeSum = 0, totalTransitionCost = 0, fluidityCostSum = 0;

    const dna = opts.dna || analyzePlaylist(tracks);
    const weights = PROFILE_WEIGHTS[dna.mixProfile] || PROFILE_WEIGHTS.balanced;
    const artistLists = tracks.map(trackArtistKeys);
    const energies = tracks.map(dancefloorEnergy);

    for (let i = 1; i < o.length; i++) {
      const a = tracks[o[i - 1]], b = tracks[o[i]];
      const ea = energies[o[i - 1]], eb = energies[o[i]];
      const eDelta = (ea != null && eb != null) ? (eb - ea) : 0;
      const kC = keyCost(a.cam, b.cam, { a, b, energyDelta: eDelta });
      if (a.cam && b.cam) {
        keyPairs++;
        if (offWheel(a.cam, b.cam)) off++;
      }
      if (baseTitle(a) && baseTitle(a) === baseTitle(b)) twins++;

      const { pct } = bpmDiffPct(a.bpm, b.bpm);
      if (pct != null) {
        bpmPctSum += pct;
        bpmPctCount++;
        if (pct > maxBpmDiffPct) maxBpmDiffPct = pct;
        if (pct > 0.06) badBpmJumps++;
      }

      if (ea != null && eb != null) {
        energyStepSum += eDelta;
        energyStepCount++;
      }

      const knownKeyC = a.cam && b.cam ? kC : 0;
      const vClash = vocalClashCost(a, b, knownKeyC);
      const mud = densityMudCost(a, b);
      const rC = rhythmCost(a, b);
      const cPhrase = phrasingCost(a, b);
      const cVibe = vibeCost(a, b);
      const cBpm = bpmCost(a, b);
      const cStep = Math.abs(eDelta) > 0.14 ? 1.8 * (Math.abs(eDelta) - 0.14) : 0;
      if (vClash >= 1.8) vocalClashes++;
      if (mud >= 0.75) muddyTransitions++;
      if (rC >= 1.2) driftClashes++;

      vibeSum += cVibe;
      totalTransitionCost += transitionCost(a, b, eDelta, weights);
      // Fluidity reflects real DJ mixability on a 0-100 scale without SA's inflated weights or null-wormhole barriers
      const fBpm = (validBpm(a.bpm) && validBpm(b.bpm)) ? Math.min(3.0, cBpm) : 0.4;
      const fKey = (a.cam && b.cam) ? kC : 0.25;
      const vocalFactor = knownKeyC >= 1.0 ? 0.45 : 0.10;
      const boundaryFactor = knownKeyC >= 1.0 ? 0.30 : 0.12;
      fluidityCostSum += fBpm + fKey + 0.65 * rC + 0.45 * cVibe + 0.75 * cStep +
        vocalFactor * vClash + boundaryFactor * (mud + cPhrase);

      const hasA = artistLists[o[i - 1]].length > 0;
      const hasB = artistLists[o[i]].length > 0;
      if (hasA && hasB) artistPairs++;
      if (hasArtistOverlap(artistLists[o[i - 1]], artistLists[o[i]])) artistPingPongs++;
      else if (i >= 2 && hasArtistOverlap(artistLists[o[i - 2]], artistLists[o[i]])) artistPingPongs++;
    }

    const edges = Math.max(1, o.length - 1);
    const avgFluidityCost = fluidityCostSum / edges;
    const fluidityScore = Math.round(clip(100 * Math.exp(-avgFluidityCost / 2.2), 0, 100));
    const complete = o.length === tracks.length && new Set(o).size === tracks.length;
    return {
      off,
      keyPairs,
      twins,
      complete,
      bpmPairs: bpmPctCount,
      badBpmJumps,
      artistPairs,
      artistPingPongs,
      vocalClashes,
      muddyTransitions,
      driftClashes,
      fluidityScore,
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
    grooveFamily,
    rhythmCost,
    bpmDiffPct,
    foldBpm,
    bpmCost,
    boundaryVocal,
    vocalClashCost,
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
    clusterPockets,
    order,
    suggestSpotifyTransition,
    analyzeTransitions,
    check,
  };
})();
if (typeof module !== "undefined") module.exports = DJMixCore;
