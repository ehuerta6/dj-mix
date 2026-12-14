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
  async function read(uri, audio = false) {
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
    if (metadata.canEditItems !== true) throw Error("playlist edit permission required");
    const items = contents.items;
    if (!metadata.uri || id(metadata.uri) !== id(uri) || metadata.isLoaded !== true ||
        !Array.isArray(items) || items.length !== contents.totalLength ||
        items.length !== metadata.totalLength || contents.offset !== 0 ||
        api.getCapabilities?.().hasUidsGeneratedFromIndicies ||
        items.some((e) => !e?.uri || typeof e.uid !== "string" || !e.uid.trim()) ||
        new Set(items.map((e) => e.uid)).size !== items.length) {
      throw Error("cannot verify all playlist entries");
    }
    return {
      name: metadata.name,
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
      const front = low.length <= high.length;
      const rows = front ? low : high;
      // Prepend chunks last-to-first, or append them first-to-last.
      for (let i = 0; i < rows.length; i += 500) {
        const end = rows.length - i;
        const batch = front ? rows.slice(Math.max(0, end - 500), end) : rows.slice(i, i + 500);
        const moved = new Set(batch.map((e) => e.uid));
        const rest = current.filter((e) => !moved.has(e.uid));
        const next = front ? batch.concat(rest) : rest.concat(batch);
        if (same(current, next)) continue;
        yield { batch, position: front ? { before: "start" } : { after: "end" }, next };
        current = next;
      }
    }
  }

  // Retain references to verified orders only. A replica may lag several
  // moves behind. Poll reads, never resend a write on an ambiguous result.
  async function verifyMove(uri, history, next, shared) {
    for (const delay of [shared ? 200 : 0, 200, 400, 800, 1600, 2400]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const { items } = await read(uri);
      if (same(items, next)) return;
      if (!history.some(order => same(items, order))) {
        throw Error("Another order or different entries appeared. Check Custom order.");
      }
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
    const history = [original];
    let expected = original;
    let pending;
    const key = id(uri);
    interrupted.delete(key);
    let verified = 0;
    try {
      for (const { batch, position, next } of moves(original, desired)) {
        DJMixUI.progress(uri, "Updating playlist", `Verifying move ${verified + 1}`);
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
      if (!same(expected, desired)) throw Error("unexpected final order");

      if (isCollaborative || verified > 1) {
        DJMixUI.progress(uri, "Verifying settled order", "Checking sync…");
        await verifyMove(uri, history, desired, true);
      }
    } catch (e) {
      const known = [expected, pending].filter(Boolean);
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

  const canResume = uri => interrupted.has(id(uri));
  async function recover(uri, rollback = false) {
    const key = id(uri), saved = interrupted.get(key);
    const snapshot = await read(uri);
    if (!saved || !saved.known.some(order => same(order, snapshot.items)))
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

  return { audioOptions, exclusive, run, read, applyConfirmed, recover, canResume, canUndo, restore };
})();
