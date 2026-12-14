// Spicetify transport adapter for DJMixCrawler v2 (Zero User Playlists).
// Uses ONLY musical/editorial Spotify signals:
// - Spicetify.GraphQL Pathfinder (queryArtistOverview, queryArtistDiscographyAlbums/Singles, getAlbum, queryTrackCreditsGroupedModal)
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
      const val = await fn();
      if (diag.failures === failures && val && (!Array.isArray(val) || val.length)) mem.set(key, val);
      return val;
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
              const r = await request(() => fetch(url, { headers: { Authorization: `Bearer ${tok}` } }));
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
      const albTypeRaw = albObj.type || albObj.album_type || albumCtx?.type || "";
      const albumType = albTypeRaw ? String(albTypeRaw).toLowerCase() : null;
      const albumName = albObj.name || albumCtx?.name || "";
      const albumUri = albObj.uri || albumCtx?.uri || "";
      const label = albObj.label || albumCtx?.label || null;
      const albumArtistIds = (albObj.artists?.items || albObj.artists || albumCtx?.artistIds || [])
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
          const rType = String(r.type || fallbackType || "").toLowerCase();
          if (rType === "compilation") continue;
          const rArtists = (r.artists?.items || r.artists || []).map(normArtistUri).filter(Boolean);
          if (rArtists.includes(VARIOUS_ARTISTS_ID)) continue;
          const rNames = (r.artists?.items || r.artists || []).map((a) => a.profile?.name || a.name || "");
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

      getArtistGraph: (artistUri) => cached(`art:${artistUri}`, async () => {
        const id = Crawler.artistIdFromUri(artistUri);
        let data = await gqlCall(["queryArtistOverview"], { uri: artistUri, locale: "", includePrerelease: false, preReleaseV2: false, includeMusicVideoPreviews: false });
        if (!data?.artistUnion) {
          data = await gqlCall(["queryArtistOverview"], { uri: artistUri, locale: "" });
        }
        const u = data?.artistUnion;
        let name = u?.profile?.name || "";
        let genres = (u?.profile?.genres?.items || []).map(g => g.name || g).filter(g => typeof g === "string");
        let followers = u?.stats?.followers ?? null;
        let topTracks = (u?.discography?.topTracks?.items || [])
          .map((it) => normTrack(it.track || it))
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
          const webArt = await cosmosGet(`https://api.spotify.com/v1/artists/${id}`);
          if (webArt) {
            if (!name && webArt.name) name = webArt.name;
            if (Array.isArray(webArt.genres) && webArt.genres.length) genres = webArt.genres;
            if (followers == null && typeof webArt.followers?.total === "number") followers = webArt.followers.total;
          }
          if (!topTracks.length) {
            const webTop = await cosmosGet(`https://api.spotify.com/v1/artists/${id}/top-tracks?market=from_token`)
              || await cosmosGet(`https://api.spotify.com/v1/artists/${id}/top-tracks`);
            topTracks = (webTop?.tracks || []).map((t) => normTrack(t)).filter(Boolean);
          }
          if (!albums.length) {
            const webAlb = await cosmosGet(`https://api.spotify.com/v1/artists/${id}/albums?include_groups=album,single&limit=10`);
            for (const a of extractReleases(webAlb?.items || [], null)) albums.push(a);
          }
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
        const data = await gqlCall(["getAlbum", "queryAlbumTracks"], { uri: albumUri, locale: "", offset: 0, limit: 50 }, { persistCache: true });
        const u = data?.albumUnion;
        if (u) {
          const albType = String(u.type || "album").toLowerCase();
          if (albType === "compilation") return { uri: albumUri, type: "compilation", tracks: [] };
          const albArtists = (u.artists?.items || []).map(normArtistUri).filter(Boolean);
          if (albArtists.includes(VARIOUS_ARTISTS_ID)) return { uri: albumUri, type: "compilation", tracks: [] };
          const ctx = {
            uri: albumUri,
            name: u.name || "",
            type: albType,
            label: u.label || null,
            year: parseYearFromRelease(u),
            artistIds: albArtists,
          };
          const items = u.tracksV2?.items || u.tracks?.items || [];
          const tracks = items.map((it) => normTrack(it.track || it, ctx)).filter(Boolean);
          return { ...ctx, tracks };
        }
        const id = String(albumUri || "").split(":")[2];
        if (id) {
          const web = await cosmosGet(`https://api.spotify.com/v1/albums/${id}`);
          if (web) {
            const albType = String(web.album_type || "album").toLowerCase();
            if (albType === "compilation") return { uri: albumUri, type: "compilation", tracks: [] };
            const albArtists = (web.artists || []).map(normArtistUri).filter(Boolean);
            if (albArtists.includes(VARIOUS_ARTISTS_ID)) return { uri: albumUri, type: "compilation", tracks: [] };
            const ctx = {
              uri: albumUri,
              name: web.name || "",
              type: albType,
              label: web.label || null,
              year: parseYearFromRelease(web),
              artistIds: albArtists,
            };
            const tracks = (web.tracks?.items || []).map((t) => normTrack(t, ctx)).filter(Boolean);
            return { ...ctx, tracks };
          }
        }
        return { uri: albumUri, type: "album", tracks: [] };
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

if (typeof module !== "undefined") module.exports = DJMixCrawlerAdapter;
