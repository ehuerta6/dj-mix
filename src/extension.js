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
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
    return dbPromise;
  }

  async function cacheGet(ids) {
    const found = {};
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
        tx.onerror = () => resolve();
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
    if (Number.isFinite(sec) && sec >= 0) return Math.min(30000, sec * 1000);
    const ts = Date.parse(hdr);
    if (Number.isFinite(ts)) return Math.min(30000, Math.max(0, ts - Date.now()));
    return 0;
  }

  // Full audio features per track from Spotify's internal endpoint with caching, concurrency cap, and 429 backoff.
  async function audioFeatures(ids, progress) {
    const uniqueIds = [...new Set((ids || []).filter(Boolean))];
    let out = {};
    try { out = await cacheGet(uniqueIds); } catch { out = {}; }
    const toFetch = uniqueIds.filter((id) => !out[id]);
    let done = uniqueIds.length - toFetch.length;
    progress?.(done, uniqueIds.length);
    const fresh = {};
    let failed = 0;
    let rateLimitUntil = 0;

    const one = async (id) => {
      let forceRefresh = false;
      for (let attempt = 0; attempt < 3; attempt++) {
        const cool = rateLimitUntil - Date.now();
        if (cool > 0) await new Promise((r) => setTimeout(r, cool));
        try {
          const tok = await token(forceRefresh);
          forceRefresh = false;
          const res = await fetch(`https://spclient.wg.spotify.com/audio-attributes/v1/audio-features/${id}`, {
            headers: { Authorization: `Bearer ${tok}` },
          });
          if (res.status === 401) {
            forceRefresh = true;
            continue;
          }
          if (res.status === 429) {
            const retryMs = parseRetryAfterMs(res.headers?.get?.("Retry-After"));
            const waitMs = Math.min(30000, Math.max(retryMs, 500 * Math.pow(2, attempt)));
            rateLimitUntil = Math.max(rateLimitUntil, Date.now() + waitMs);
            if (attempt < 2) await new Promise((r) => setTimeout(r, waitMs));
            continue;
          }
          if (res.ok) {
            const data = await res.json();
            if (data && typeof data === "object" && !Array.isArray(data)) {
              out[id] = data;
              fresh[id] = data;
              return;
            }
          }
          if (res.status === 404) break; // track has no audio features; don't retry
        } catch {
          /* network hiccup: retry */
        }
        if (attempt < 2) await new Promise((r) => setTimeout(r, 400 * Math.pow(2, attempt)));
      }
      failed++;
    };

    // 5-worker concurrent queue avoids head-of-line blocking while respecting spclient 429 limits
    let nextIdx = 0;
    const workers = Array.from({ length: Math.min(5, toFetch.length) }, async () => {
      while (nextIdx < toFetch.length) {
        const id = toFetch[nextIdx++];
        await one(id);
        progress?.(++done, uniqueIds.length);
      }
    });
    await Promise.all(workers);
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
    const m = it.mixability;
    if (m == null) return true;
    if (typeof m === "boolean") return m;
    if (typeof m === "object") {
      if (typeof m.isMixable === "boolean") return m.isMixable;
      if (typeof m.mixable === "boolean") return m.mixable;
    }
    return true;
  }

  function parseVocalActivity(it) {
    if (!it || typeof it !== "object") return null;
    const v = it.vocalActivity ?? it.vocal_activity;
    if (v == null) return null;
    const finite = (x) => (typeof x === "number" && Number.isFinite(x) ? x : null);
    if (typeof v === "number") return finite(v);
    if (typeof v === "object") {
      return finite(v.ratio) ?? finite(v.score) ?? finite(v.activity);
    }
    return null;
  }

  function parseCuepoints(it, durationMs = null) {
    const c = it?.cuepoints || it?.cuePoints;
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
      say(`warning: audio features unavailable for ${failed}/${total} tracks (sequencing with BPM/key only)`);
    }
    return items.map((it) => {
      const a = f[it.uri.split(":")[2]] || {};
      const camV2 = Core.parseCamelot(it.key?.camelotKey);
      const camV1 = camV2 ? null : Core.camelot(a.key, a.mode);
      const durationMs = it.duration?.milliseconds ?? a.duration_ms ?? null;
      const { cueFadeIn, cueFadeOut } = parseCuepoints(it, durationMs);
      return {
        uri: it.uri,
        uid: it.uid,
        title: it.name || "",
        artists: (it.artists || []).map((x) => x.name),
        artistIds: (it.artists || []).map((x) => x.uri || x.id || x.name).filter(Boolean),
        album: it.album?.uri || it.album?.name || "",
        durationMs,
        year: parseYear(it),
        cam: camV2 || camV1,
        keySource: camV2 ? "v2" : camV1 ? "v1" : null,
        bpm: it.bpm || a.tempo || null,
        energy: a.energy ?? null,
        danceability: a.danceability ?? null,
        valence: a.valence ?? null,
        acousticness: a.acousticness ?? null,
        instrumentalness: a.instrumentalness ?? null,
        speechiness: a.speechiness ?? null,
        loudness: a.loudness ?? null,
        liveness: a.liveness ?? null,
        timeSignature: a.time_signature ?? null,
        mixable: parseMixable(it),
        vocalActivity: parseVocalActivity(it),
        cueFadeIn,
        cueFadeOut,
      };
    });
  }

  async function createPlaylist(source, name, uris) {
    const uri = await Platform.RootlistAPI.createPlaylist(name, { before: "start" });
    if (!uri || !URI.isPlaylistV1OrV2(uri) || uri.split(":").pop() === source.split(":").pop())
      throw Error("could not verify the new playlist");
    await new Promise((r) => setTimeout(r, 800));
    try {
      for (let i = 0; i < uris.length; i += 500) await Platform.PlaylistAPI.add(uri, uris.slice(i, i + 500), { after: "end" });
    } catch (e) {
      throw Error(`copy created but may be incomplete. ${e.message}`);
    }
    return uri;
  }

  async function mix(uri, existing, opts = {}) {
    DJMixUI.progress(uri, "Reading playlist", "Checking tracks…");
    const meta = existing ? await playlists.read(uri, true) : await Platform.PlaylistAPI.getMetadata(uri);
    if (!meta || (existing && !Array.isArray(meta.items))) throw Error("could not read playlist");
    const progress = (done, total) => DJMixUI.progress(uri, "Analyzing tracks", `${meta.name} · ${done} / ${total}`);
    const tracks = existing ? await describe(meta.items.filter(supported), progress) : await loadTracks(uri, progress);
    if (tracks.length < 3) return say("this playlist needs at least 3 tracks", true);

    const dna = Core.analyzePlaylist ? Core.analyzePlaylist(tracks) : null;
    const before = Core.check(tracks, tracks.map((_, i) => i), { dna });
    async function calculate(preset) {
      const order = await Core.order(tracks, { ...opts, preset, dna });
      if (!Array.isArray(order) || order.length !== tracks.length || new Set(order).size !== tracks.length ||
          order.some((i) => !Number.isInteger(i) || i < 0 || i >= tracks.length))
        throw Error("could not order every track");
      const cues = Core.analyzeTransitions ? Core.analyzeTransitions(tracks, order) : [];
      return { preset, order, report: Core.check(tracks, order, { dna }), opening: order.slice(0, 3).map((i) => tracks[i]), cues };
    }

    DJMixUI.progress(uri, "Finding the best order", `${meta.name} · ${tracks.length} tracks`);
    const first = await calculate(Core.ARC_PRESETS.includes(opts.preset) ? opts.preset : "auto");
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
    } else {
      DJMixUI.progress(uri, "Creating mixed copy", meta.name);
      newUri = await createPlaylist(uri, `DJ Mix — ${meta.name}`, order.map((i) => tracks[i].uri));
      Platform.History.push(URI.fromString(newUri).toURLPath(true));
    }
    window.DJMix.lastPlan = cues;
    window.DJMix.lastDNA = dna;
    log("done", { tracks: tracks.length, preset, profile: dna?.mixProfile, autoPreset: dna?.recommendedPreset, ...report, manualCues: (cues || []).filter((c) => c.manual).length });
    say(`${existing ? "Playlist order verified" : "Mixed copy created"} · ${tracks.length} tracks · fluidity ${report.fluidityScore}/100`);
    return { newUri, order, tracks, preset, cues, dna, ...report };
  }

  const start = (uri, existing = false, opts = {}) => playlists.run(uri, () => mix(uri, existing, opts));

  Spicetify.SVGIcons["dj-mix"] =
    '<circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2" fill="currentColor"/><path d="M8 1.5v3M14.5 8h-3M8 14.5v-3M1.5 8h3" stroke="currentColor" stroke-width="1.3"/>';
  const { Item, SubMenu } = Spicetify.ContextMenu;
  new SubMenu("DJ Mix", [
    new Item("Mix existing playlist", ([uri]) => start(uri, true)),
    new Item("Create mixed copy", ([uri]) => start(uri)),
    new Item("Undo last reorder", ([uri]) => playlists.run(uri, () => playlists.restore(uri)),
      ([uri]) => playlists.canUndo(uri)),
  ], (uris) => uris.length === 1 && URI.isPlaylistV1OrV2(uris[0]), false, "dj-mix").register();
  window.DJMix = { run: start, loadTracks, core: Core, presets: Core.ARC_PRESETS };
  log("loaded");
})();
