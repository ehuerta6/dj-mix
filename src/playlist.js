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
