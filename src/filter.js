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
if (typeof module !== "undefined") module.exports = DJMixFilter;
