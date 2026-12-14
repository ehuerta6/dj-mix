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

if (typeof module !== "undefined") module.exports = DJMixCrawler;
