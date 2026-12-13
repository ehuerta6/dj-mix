// Shared by DJ Mix, Undo and the Year column. Keep only the latest undo in memory.
const DJMixPlaylist = (() => {
  const audioOptions = { trackExtensions: [28, 218, 219, 222] }; // CUEPOINTS, VOCAL_ACTIVITY, MIXABILITY, AUDIO_ATTRIBUTES_V2
  const fallbackAudioOptions = { trackExtensions: [222] }; // AUDIO_ATTRIBUTES_V2
  const busy = new Set();
  const id = (uri) => uri.split(":").pop(); // legacy user playlist and playlist URIs
  let undo;

  async function run(uri, operation) {
    const key = id(uri);
    if (busy.has(key)) return Spicetify.showNotification("DJ Mix: playlist already in use", true);
    busy.add(key);
    try { return await operation(); }
    catch (e) {
      console.error("[DJ Mix]", e);
      Spicetify.showNotification(`DJ Mix: ${e.message}`, true);
    } finally { busy.delete(key); DJMixUI.clear(uri); }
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
    return { name: metadata.name, items: items.map((item) => ({ ...item })) };
  }

  const entries = (items) => items.map(({ uid, uri }) => ({ uid, uri }));
  const same = (a, b) => a.length === b.length && a.every((e, i) => e.uid === b[i].uid && e.uri === b[i].uri);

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

  async function verifyMove(uri, previous, next) {
    // Only the exact pre-write state can be a delayed update. Never retry
    // a write or proceed through an unknown intermediate order.
    for (const delay of [0, 150, 350, 750, 1250]) {
      if (delay) await new Promise((resolve) => setTimeout(resolve, delay));
      const { items } = await read(uri);
      if (same(items, next)) return;
      if (!same(items, previous)) throw Error("Unexpected playlist changes. Check Custom order.");
    }
    throw Error("Spotify still shows the previous order. Wait for sync and check Custom order.");
  }

  async function applyConfirmed(uri, snapshot, target, restoring = false) {
    const original = entries(snapshot.items), desired = entries(target);
    const byUid = new Map(original.map((e) => [e.uid, e.uri]));
    if (desired.length !== original.length || desired.some((e) => byUid.get(e.uid) !== e.uri || !byUid.delete(e.uid)))
      throw Error("invalid playlist order");
    if (!same(original, (await read(uri)).items)) throw Error("Playlist changed before mixing. No moves sent.");
    if (same(original, desired)) {
      Spicetify.showNotification("DJ Mix: already in order");
      return true;
    }

    let expected = original;
    let verified = 0;
    try {
      for (const { batch, position, next } of moves(original, desired)) {
        DJMixUI.progress(uri, "Updating playlist", `Verifying move ${verified + 1}`);
        await Spicetify.Platform.PlaylistAPI.move(uri, batch, position);
        await verifyMove(uri, expected, next);
        expected = next;
        verified++;
      }
      if (!same(expected, desired)) throw Error("unexpected final order");
    } catch (e) {
      throw Error(verified ? `Partial reorder after ${verified} verified moves. ${e.message}` :
        `First move unconfirmed. ${e.message}`);
    }
    if (restoring) {
      if (undo && id(undo.uri) === id(uri)) undo = undefined;
    } else undo = { uri, original, desired };
    return true;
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

  return { audioOptions, run, read, applyConfirmed, canUndo, restore };
})();
