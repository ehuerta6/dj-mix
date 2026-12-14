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
