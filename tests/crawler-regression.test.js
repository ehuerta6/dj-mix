import { test, expect } from "bun:test";
const Crawler = require("../src/crawler.js");
const Core = require("../src/core.js");
const Adapter = require("../src/crawler-adapter.js");

const makeTrack = (id, overrides = {}) => ({
  uri: `spotify:track:${id}`,
  title: `Track ${id}`,
  artists: [`Artist ${id}`],
  artistIds: [`spotify:artist:art_${id}`],
  album: `spotify:album:alb_${id}`,
  albumName: `Album ${id}`,
  albumType: "album",
  explicit: true,
  bpm: 124,
  cam: Core.parseCamelot("8A"),
  energy: 0.80,
  danceability: 0.82,
  valence: 0.40,
  acousticness: 0.04,
  instrumentalness: 0.72,
  speechiness: 0.05,
  loudness: -6.0,
  year: 2023,
  popularity: 35,
  durationMs: 210000,
  ...overrides,
});

test("normalizeTitle and trackDedupKey collapse remasters, radio edits, and featured credits", () => {
  const a = { uri: "spotify:track:1", title: "Windowlicker (2024 Remaster)", artists: ["Aphex Twin"] };
  const b = { uri: "spotify:track:2", title: "Windowlicker - Radio Edit", artists: ["Aphex Twin"] };
  const c = { uri: "spotify:track:3", title: "Windowlicker (feat. Someone)", artists: ["Aphex Twin"] };
  expect(Crawler.trackDedupKey(a)).toBe(Crawler.trackDedupKey(b));
  expect(Crawler.trackDedupKey(a)).toBe(Crawler.trackDedupKey(c));
});

test("Catalog pollution filters reject garbage/variants while preserving legitimate titles", () => {
  const seedScene = new Set(["spotify:artist:a_metro"]);
  const opts = { seedIsHoliday: false, allowLong: false, seedSceneArtists: seedScene };

  // Must REJECT
  expect(Crawler.isCleanTrack(makeTrack("bad1", { title: "Too Many Nights (Sped Up)" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad2", { title: "Too Many Nights - Slowed + Reverb" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad3", { title: "All I Want for Christmas Is You", albumName: "Merry Christmas" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad4", { title: "Mistletoe", albumName: "Under The Mistletoe" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad5", { title: "Superhero (Karaoke Version)" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad6", { title: "Creepin' (Commentary)" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad7", { title: "Song", albumType: "compilation" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad8", { title: "Song", artistIds: [Crawler.VARIOUS_ARTISTS_ID] }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad9", { title: "Skit", durationMs: 42000 }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad10", { title: "Rain Sounds for Sleep", albumName: "White Noise" }), opts)).toBe(false);
  expect(Crawler.isCleanTrack(makeTrack("bad11", { title: "Main Theme", albumName: "Original Motion Picture Soundtrack", artistIds: ["spotify:artist:a_other"] }), opts)).toBe(false);

  // Must PRESERVE (false-positive guards)
  expect(Crawler.isCleanTrack(makeTrack("ok1", { title: "Live Your Life (feat. Rihanna)", albumName: "Paper Trail" }), opts)).toBe(true);
  expect(Crawler.isCleanTrack(makeTrack("ok2", { title: "Holiday", albumName: "American Idiot" }), opts)).toBe(true);
  expect(Crawler.isCleanTrack(makeTrack("ok3", { title: "Slow Dancing in the Dark", albumName: "BALLADS 1" }), opts)).toBe(true);
  expect(Crawler.isCleanTrack(makeTrack("ok4", { title: "Cleanin' Out My Closet", albumName: "The Eminem Show" }), opts)).toBe(true);
  // Artist-led soundtrack (Metro Boomin Spider-Verse) passes because Metro is in seedScene
  expect(Crawler.isCleanTrack(makeTrack("ok5", {
    title: "Annihilate",
    albumName: "METRO BOOMIN PRESENTS SPIDER-MAN: ACROSS THE SPIDER-VERSE (SOUNDTRACK)",
    artistIds: ["spotify:artist:a_metro"],
    albumArtistIds: ["spotify:artist:a_metro"],
  }), opts)).toBe(true);
});

test("dedupeCandidates collapses clean/explicit & single/album pairs, preferring explicit studio album", () => {
  const kept = Crawler.dedupeCandidates([
    { rel: 0.9, track: makeTrack("clean_single", { title: "Too Many Nights", artists: ["Metro Boomin"], explicit: false, albumType: "single", year: 2022 }) },
    { rel: 0.85, track: makeTrack("explicit_album", { title: "Too Many Nights", artists: ["Metro Boomin"], explicit: true, albumType: "album", year: 2022 }) },
  ]);
  expect(kept.length).toBe(1);
  expect(kept[0].track.uri).toBe("spotify:track:explicit_album");
});

test("Anti-drift bridge-trap firewall (Metro Boomin tight): blocks Bieber, Bad Bunny & Kings of Leon with zero user playlists", async () => {
  const seed = makeTrack("tmn", {
    title: "Too Many Nights (feat. Don Toliver & with Future)",
    artists: ["Metro Boomin", "Future", "Don Toliver"],
    artistIds: ["spotify:artist:a_metro", "spotify:artist:a_future", "spotify:artist:a_don"],
    bpm: 130, energy: 0.66, danceability: 0.72, valence: 0.22, acousticness: 0.08, instrumentalness: 0.0, speechiness: 0.14, popularity: 86, year: 2022,
  });

  // Dense dark-trap scene tracks (collaborators + related artists + album deep cuts)
  const sceneActs = [
    ["Travis Scott", "spotify:artist:a_travis"],
    ["21 Savage", "spotify:artist:a_21"],
    ["Young Thug", "spotify:artist:a_thug"],
    ["Playboi Carti", "spotify:artist:a_carti"],
    ["Gunna", "spotify:artist:a_gunna"],
    ["Future", "spotify:artist:a_future"],
    ["Don Toliver", "spotify:artist:a_don"],
    ["Metro Boomin", "spotify:artist:a_metro"],
  ];

  const sceneTracksByArtist = {};
  for (let aIdx = 0; aIdx < sceneActs.length; aIdx++) {
    const [aName, aId] = sceneActs[aIdx];
    const [coName, coId] = sceneActs[(aIdx + 1) % sceneActs.length];
    sceneTracksByArtist[aId] = Array.from({ length: 5 }, (_, k) =>
      makeTrack(`trap_${aIdx}_${k}`, {
        title: `${aName} Dark Cut ${k}`,
        artists: k < 2 ? [aName, coName] : [aName],
        artistIds: k < 2 ? [aId, coId] : [aId],
        bpm: 126 + ((aIdx + k) % 9),
        energy: 0.60 + (k % 3) * 0.04,
        danceability: 0.71,
        valence: 0.20 + (k % 3) * 0.04,
        acousticness: 0.07,
        instrumentalness: 0.0,
        speechiness: 0.14,
        popularity: 72 + k * 2,
        year: 2022 + (k % 3),
      })
    );
  }

  // Adversarial one-off crossover features ("rent-a-verse" traps)
  const bieberBridge = makeTrack("bridge_jb", {
    title: "Private Landing (feat. Justin Bieber)",
    artists: ["Don Toliver", "Justin Bieber"],
    artistIds: ["spotify:artist:a_don", "spotify:artist:a_jb"],
    bpm: 132, energy: 0.68, danceability: 0.74, valence: 0.35, acousticness: 0.10, instrumentalness: 0.0, speechiness: 0.12, popularity: 82, year: 2023,
  });
  const bieberTracks = [
    makeTrack("jb_xmas", { title: "Mistletoe", albumName: "Under The Mistletoe", artists: ["Justin Bieber"], artistIds: ["spotify:artist:a_jb"], bpm: 162, energy: 0.56, valence: 0.85, acousticness: 0.49, popularity: 91, year: 2011 }),
    makeTrack("jb_pop", { title: "Peaches", artists: ["Justin Bieber"], artistIds: ["spotify:artist:a_jb"], bpm: 90, energy: 0.70, valence: 0.46, acousticness: 0.32, popularity: 90, year: 2021 }),
  ];
  const badBunnyTracks = [
    makeTrack("bb_1", { title: "WHERE SHE GOES", artists: ["Bad Bunny"], artistIds: ["spotify:artist:a_bb"], bpm: 144, energy: 0.80, valence: 0.24, acousticness: 0.14, popularity: 92, year: 2023 }),
  ];
  const kolTracks = [
    makeTrack("kol_1", { title: "Sex on Fire", artists: ["Kings of Leon"], artistIds: ["spotify:artist:a_kol"], bpm: 153, energy: 0.90, valence: 0.37, acousticness: 0.01, popularity: 86, year: 2008 }),
  ];

  const adapter = {
    getArtistGraph: async (aUri) => {
      if (aUri === "spotify:artist:a_jb") {
        return { uri: aUri, name: "Justin Bieber", genres: ["pop", "canadian pop"], topTracks: bieberTracks, relatedArtists: [{ uri: "spotify:artist:a_kol", name: "Kings of Leon" }], albums: [] };
      }
      if (aUri === "spotify:artist:a_bb") {
        return { uri: aUri, name: "Bad Bunny", genres: ["reggaeton", "urbano latino"], topTracks: badBunnyTracks, relatedArtists: [], albums: [] };
      }
      if (aUri === "spotify:artist:a_kol") {
        return { uri: aUri, name: "Kings of Leon", genres: ["modern rock", "indie rock"], topTracks: kolTracks, relatedArtists: [], albums: [] };
      }
      const base = sceneTracksByArtist[aUri] || [];
      const topTracks = aUri === "spotify:artist:a_don" ? [...base.slice(0, 3), bieberBridge] : base.slice(0, 4);
      const related = sceneActs
        .filter(([, id]) => id !== aUri)
        .slice(0, 5)
        .map(([name, uri]) => ({ uri, name, weight: 0.85 }));
      // Even if a crossover artist slips into one artist's related list, it lacks genre match & reciprocity
      if (aUri === "spotify:artist:a_don") related.push({ uri: "spotify:artist:a_bb", name: "Bad Bunny", weight: 0.5 });
      return {
        uri: aUri,
        name: aUri,
        genres: ["atl hip hop", "trap", "melodic rap"],
        topTracks,
        relatedArtists: related,
        albums: [{ uri: `spotify:album:studio_${aUri.slice(-4)}`, name: "Studio LP", type: "album", year: 2023 }],
      };
    },
    getAlbumTracks: async (albUri) => {
      const suffix = albUri.split("_").pop();
      const match = sceneActs.find(([, id]) => id.endsWith(suffix));
      return { uri: albUri, type: "album", year: 2023, tracks: match ? sceneTracksByArtist[match[1]] : [] };
    },
  };

  const res = await Crawler.crawl(
    [{ type: "track", uri: seed.uri, track: seed }],
    adapter,
    { rounds: 2, targetSize: 22, mode: "tight", includeSeeds: true }
  );

  expect(res.stats.playlistsScanned).toBe(0);
  // First exhaust the eight artists at two each, then fill remaining slots.
  expect(res.tracks.length).toBe(22);
  expect(new Set(res.tracks.slice(1, 17).map(t => t.artistIds[0])).size).toBe(8);
  const leaked = res.tracks.filter((t) =>
    ["spotify:artist:a_jb", "spotify:artist:a_bb", "spotify:artist:a_kol"].includes(t.artistIds?.[0]) ||
    /mistletoe|peaches|where she goes|sex on fire/i.test(t.title)
  );
  expect(leaked.length).toBe(0);

  const evalRep = Crawler.evaluatePlaylist(res.tracks, [seed]);
  expect(evalRep.pollutionRate).toBe(0);
  expect(evalRep.duplicateCount).toBe(0);
  expect(evalRep.seedSimilarity).toBeGreaterThanOrEqual(0.85);
});

test("Producer & indie-label graph discovers genuine deep cuts in deep mode without touching user playlists", async () => {
  const seed = makeTrack("ug_seed", {
    title: "Basement Pulse",
    artists: ["Klangkuenstler"],
    artistIds: ["spotify:artist:a_klang"],
    label: "Outworld Records",
    bpm: 138, energy: 0.90, danceability: 0.74, valence: 0.16, acousticness: 0.01, instrumentalness: 0.80, popularity: 34, year: 2023,
  });

  const deepCuts = Array.from({ length: 24 }, (_, i) =>
    makeTrack(`ug_${i}`, {
      title: `Outworld Cut ${i}`,
      artists: [`WarehouseDJ ${i % 8}`],
      artistIds: [`spotify:artist:a_wh_${i % 8}`],
      label: "Outworld Records",
      bpm: 135 + (i % 6),
      energy: 0.86 + (i % 3) * 0.03,
      danceability: 0.74,
      valence: 0.15 + (i % 4) * 0.03,
      acousticness: 0.01,
      instrumentalness: 0.78,
      popularity: 18 + (i % 18),
      year: 2022 + (i % 3),
    })
  );

  const adapter = {
    getArtistGraph: async (aUri) => {
      if (aUri === "spotify:artist:a_klang") {
        return {
          uri: aUri,
          name: "Klangkuenstler",
          genres: ["hard techno", "industrial techno"],
          topTracks: deepCuts.slice(0, 4),
          relatedArtists: Array.from({ length: 6 }, (_, i) => ({ uri: `spotify:artist:a_wh_${i}`, name: `WarehouseDJ ${i}`, weight: 0.85 })),
          albums: [{ uri: "spotify:album:outworld_lp", name: "Outworld 01", type: "album", label: "Outworld Records", year: 2023 }],
        };
      }
      const m = aUri.match(/a_wh_(\d+)/);
      const idx = m ? Number(m[1]) : 0;
      const own = deepCuts.filter((t) => t.artistIds[0] === aUri);
      return {
        uri: aUri,
        name: `WarehouseDJ ${idx}`,
        genres: ["hard techno", "industrial techno"],
        topTracks: own,
        relatedArtists: [
          { uri: "spotify:artist:a_klang", name: "Klangkuenstler", weight: 0.85 },
          { uri: `spotify:artist:a_wh_${(idx + 1) % 8}`, name: `WarehouseDJ ${(idx + 1) % 8}`, weight: 0.85 },
        ],
        albums: [{ uri: `spotify:album:wh_lp_${idx}`, name: `Warehouse LP ${idx}`, type: "album", label: "Outworld Records", year: 2023 }],
      };
    },
    getAlbumTracks: async (albUri) => {
      if (albUri === "spotify:album:outworld_lp") return { uri: albUri, type: "album", label: "Outworld Records", year: 2023, tracks: deepCuts.slice(0, 8) };
      const m = albUri.match(/wh_lp_(\d+)/);
      const idx = m ? Number(m[1]) : 0;
      return { uri: albUri, type: "album", label: "Outworld Records", year: 2023, tracks: deepCuts.slice(idx * 3, idx * 3 + 4) };
    },
    getTrackCredits: async () => [{ role: "producer", name: "Outworld Collective" }],
  };

  const res = await Crawler.crawl(
    [{ type: "track", uri: seed.uri, track: seed }],
    adapter,
    { rounds: 2, targetSize: 20, mode: "deep", includeSeeds: true }
  );

  expect(res.stats.playlistsScanned).toBe(0);
  expect(res.stats.albumsScanned).toBeGreaterThanOrEqual(2);
  expect(res.tracks.length).toBeGreaterThanOrEqual(16);
  const evalRep = Crawler.evaluatePlaylist(res.tracks, [seed]);
  expect(evalRep.pollutionRate).toBe(0);
  expect(evalRep.epc).toBeGreaterThanOrEqual(0.60); // genuinely underground / low popularity
});

test("Multi-round anti-drift: 3 rounds discover R1/R2/R3 cuts via mutual artists without drifting into acoustic ballads", async () => {
  const seed = makeTrack("s0", { artists: ["SeedArt"], artistIds: ["spotify:artist:a_s0"], bpm: 126, energy: 0.78, valence: 0.30, popularity: 38 });
  const mkGroup = (prefix, count, baseBpm, overrides = {}) =>
    Array.from({ length: count }, (_, i) =>
      makeTrack(`${prefix}_${i}`, {
        artists: [`${prefix}Art ${i}`],
        artistIds: [`spotify:artist:a_${prefix}_${i}`],
        bpm: baseBpm + (i % 3),
        energy: 0.77,
        valence: 0.30,
        popularity: 36,
        ...overrides,
      })
    );

  const r1 = mkGroup("r1", 6, 125);
  const r2 = mkGroup("r2", 8, 126);
  const r3 = mkGroup("r3", 8, 124);
  const ballads = mkGroup("drift", 8, 72, { energy: 0.18, danceability: 0.28, valence: 0.88, acousticness: 0.92, instrumentalness: 0.0, popularity: 90 });

  const adapter = {
    getArtistGraph: async (aUri) => {
      if (aUri === "spotify:artist:a_s0") {
        return {
          uri: aUri,
          name: "SeedArt",
          genres: ["deep house", "minimal tech house"],
          topTracks: [seed, ...r1.slice(0, 3)],
          relatedArtists: r1.map((t) => ({ uri: t.artistIds[0], name: t.artists[0], weight: 0.85 })),
          albums: [],
        };
      }
      if (aUri.startsWith("spotify:artist:a_r1_")) {
        return {
          uri: aUri,
          name: aUri,
          genres: ["deep house", "minimal tech house"],
          topTracks: [r1.find((t) => t.artistIds[0] === aUri), r2[0], r2[1]].filter(Boolean),
          relatedArtists: [
            { uri: "spotify:artist:a_s0", name: "SeedArt", weight: 0.85 },
            ...r2.slice(0, 4).map((t) => ({ uri: t.artistIds[0], name: t.artists[0], weight: 0.85 })),
            // Adversarial off-vibe drift hub
            { uri: "spotify:artist:a_drift_0", name: "driftArt 0", weight: 0.4 },
          ],
          albums: [],
        };
      }
      if (aUri.startsWith("spotify:artist:a_r2_")) {
        return {
          uri: aUri,
          name: aUri,
          genres: ["deep house", "minimal tech house"],
          topTracks: [r2.find((t) => t.artistIds[0] === aUri), ...r3.slice(0, 4)].filter(Boolean),
          relatedArtists: [
            { uri: "spotify:artist:a_r1_0", name: "r1Art 0", weight: 0.85 },
            ...r3.slice(0, 3).map((t) => ({ uri: t.artistIds[0], name: t.artists[0], weight: 0.85 })),
          ],
          albums: [],
        };
      }
      if (aUri.startsWith("spotify:artist:a_drift_")) {
        return { uri: aUri, name: aUri, genres: ["acoustic pop", "singer-songwriter"], topTracks: ballads, relatedArtists: [], albums: [] };
      }
      return { uri: aUri, name: aUri, genres: ["deep house"], topTracks: r3, relatedArtists: [], albums: [] };
    },
  };

  const res = await Crawler.crawl(
    [{ type: "track", uri: seed.uri, track: seed }],
    adapter,
    { rounds: 3, targetSize: 18, mode: "balanced", includeSeeds: true }
  );

  const driftCount = res.tracks.filter((t) => t.uri.includes("drift_")).length;
  expect(driftCount).toBe(0);
  expect(res.tracks.length).toBeGreaterThanOrEqual(14);
});

test("Multimodal split-vibe seeds (Ambient + DnB) fit a 2-mode Vibe DNA gate", () => {
  const ambSeeds = [0, 1, 2].map((i) => makeTrack(`amb_${i}`, { bpm: 78 + i, energy: 0.18, danceability: 0.25, acousticness: 0.82, instrumentalness: 0.90, valence: 0.22 }));
  const dnbSeeds = [0, 1, 2].map((i) => makeTrack(`dnb_${i}`, { bpm: 172 + i, energy: 0.92, danceability: 0.62, acousticness: 0.01, instrumentalness: 0.45, valence: 0.40 }));
  const model = Crawler.fitVibeModel([...ambSeeds, ...dnbSeeds]);

  expect(model.multimodal).toBe(true);
  expect(model.clusters.length).toBe(2);

  const ambCand = makeTrack("c_amb", { bpm: 80, energy: 0.20, danceability: 0.28, acousticness: 0.80, instrumentalness: 0.88, valence: 0.24 });
  const dnbCand = makeTrack("c_dnb", { bpm: 174, energy: 0.90, danceability: 0.60, acousticness: 0.02, instrumentalness: 0.48, valence: 0.38 });
  const mushMid = makeTrack("c_mid", { bpm: 112, energy: 0.55, danceability: 0.88, acousticness: 0.35, instrumentalness: 0.0, speechiness: 0.45, valence: 0.95 });

  expect(Crawler.vibeGate(ambCand, model)).toBeGreaterThan(0.7);
  expect(Crawler.vibeGate(dnbCand, model)).toBeGreaterThan(0.7);
  expect(Crawler.vibeGate(mushMid, model)).toBeLessThan(Crawler.vibeGate(ambCand, model));
});

test("End-to-end heterogeneous crawl (track + artist + own seed playlist) pipes cleanly into DJMixCore v5", async () => {
  const keys = ["7A", "8A", "9A", "10A", "8B", "9B"];
  const sceneTracks = Array.from({ length: 40 }, (_, i) =>
    makeTrack(`e2e_${i}`, {
      title: i === 5 ? "Same Song (2024 Remaster)" : i === 6 ? "Same Song - Radio Edit" : `Groove ${i}`,
      artists: [i === 5 || i === 6 ? "DupArtist" : `GrooveAct ${i % 15}`],
      artistIds: [i === 5 || i === 6 ? "spotify:artist:a_dup" : `spotify:artist:a_g_${i % 15}`],
      bpm: 122 + (i % 7),
      cam: Core.parseCamelot(keys[i % keys.length]),
      energy: 0.62 + (i % 8) * 0.04,
      danceability: 0.80,
      valence: 0.45 + (i % 5) * 0.05,
      popularity: 30 + (i % 35),
    })
  );

  const adapter = {
    getArtistGraph: async (aUri) => ({
      uri: aUri,
      name: aUri,
      genres: ["deep house", "nu-disco"],
      topTracks: sceneTracks.slice(0, 8),
      relatedArtists: Array.from({ length: 8 }, (_, i) => ({ uri: `spotify:artist:a_g_${i}`, name: `GrooveAct ${i}`, weight: 0.85 })),
      albums: [{ uri: `spotify:album:lp_${aUri.slice(-2)}`, name: "House LP", type: "album", year: 2023 }],
    }),
    getAlbumTracks: async (albUri) => ({
      uri: albUri,
      type: "album",
      year: 2023,
      tracks: sceneTracks.slice(8, 36),
    }),
    getPlaylistTracks: async (pUri) => {
      if (pUri === "spotify:playlist:my_seed_pl") return { totalTracks: 8, tracks: sceneTracks.slice(0, 8) };
      return { totalTracks: 0, tracks: [] };
    },
  };

  const crawled = await Crawler.crawl(
    [
      { type: "track", uri: sceneTracks[0].uri, track: sceneTracks[0] },
      { type: "artist", uri: "spotify:artist:a_g_1", name: "GrooveAct 1" },
      { type: "playlist", uri: "spotify:playlist:my_seed_pl", name: "My Own Seed Crate" },
    ],
    adapter,
    { rounds: 2, targetSize: 28, mode: "balanced", includeSeeds: true }
  );

  expect(crawled.stats.playlistsScanned).toBe(0);
  const dupHits = crawled.tracks.filter((t) => t.title.startsWith("Same Song")).length;
  expect(dupHits).toBeLessThanOrEqual(1);
  expect(crawled.tracks.length).toBeGreaterThanOrEqual(24);

  const dna = Core.analyzePlaylist(crawled.tracks);
  const order = await Core.order(crawled.tracks, { yieldEvery: 0, preset: "auto", dna });
  const rep = Core.check(crawled.tracks, order, { dna });

  expect(rep.complete).toBe(true);
  expect(rep.fluidityScore).toBeGreaterThanOrEqual(80);
  expect(rep.badBpmJumps).toBeLessThanOrEqual(1);
});

test("DJMixCrawlerAdapter: crawls via Pathfinder GraphQL (queryArtistOverview + getAlbum + credits) with ZERO user playlist calls", async () => {
  const mkGqlTrack = (id, name, aId, aName, playcount = 2000000) => ({
    uri: `spotify:track:${id}`,
    name,
    playcount: String(playcount),
    duration: { totalMilliseconds: 205000 },
    contentRating: { label: "EXPLICIT" },
    artists: { items: [{ uri: `spotify:artist:${aId}`, profile: { name: aName } }] },
    albumOfTrack: { uri: `spotify:album:alb_${id}`, name: "Studio LP", type: "ALBUM", date: { year: 2024 } },
  });

  const a1 = "1111111111111111111111";
  const a2 = "2222222222222222222222";
  const a3 = "3333333333333333333333";
  // Real Spotify Pathfinder getTrack returns firstArtist/otherArtists instead of artists.items!
  const seedTrack = {
    uri: "spotify:track:0000000000000000000001",
    name: "Undercurrent",
    playcount: "2000000",
    duration: { totalMilliseconds: 205000 },
    contentRating: { label: "EXPLICIT" },
    firstArtist: { items: [{ uri: `spotify:artist:${a1}`, profile: { name: "Toro y Moi" } }] },
    otherArtists: { items: [{ uri: `spotify:artist:${a2}`, profile: { name: "Don Toliver" } }] },
    albumOfTrack: { uri: "spotify:album:alb_seed", name: "Studio LP", type: "ALBUM", date: { year: 2024 } },
  };

  const pool = Array.from({ length: 18 }, (_, i) =>
    mkGqlTrack(
      String(i + 10).padStart(22, "0"),
      `Synth Cut ${i}`,
      i % 2 === 0 ? a2 : a3,
      i % 2 === 0 ? "Don Toliver" : "Kaytranada"
    )
  );

  let playlistSearchCalled = false;
  const mockSpicetify = {
    GraphQL: {
      Definitions: {
        getTrack: { name: "getTrack" },
        queryArtistOverview: { name: "queryArtistOverview" },
        getAlbum: { name: "getAlbum" },
        queryTrackCreditsGroupedModal: { name: "queryTrackCreditsGroupedModal" },
      },
      Request: async (def, vars) => {
        if (def.name === "getTrack") return { data: { trackUnion: seedTrack } };
        if (def.name === "queryArtistOverview") {
          return {
            data: {
              artistUnion: {
                profile: { name: vars.uri.includes(a1) ? "Toro y Moi" : "Don Toliver" },
                discography: {
                  topTracks: { items: pool.slice(0, 6).map((t) => ({ track: t })) },
                  albums: {
                    items: [{
                      releases: {
                        items: [
                          { uri: `spotify:album:alb_clean_${vars.uri.slice(-4)}`, name: "Hole Erth", type: "ALBUM", label: "Dead Oceans", date: { year: 2024 } },
                          { uri: "spotify:album:alb_comp", name: "Now Hits", type: "COMPILATION", date: { year: 2024 } },
                        ],
                      },
                    }],
                  },
                  singles: { items: [] },
                },
                relatedContent: {
                  relatedArtists: {
                    items: [
                      { uri: `spotify:artist:${a2}`, profile: { name: "Don Toliver" } },
                      { uri: `spotify:artist:${a3}`, profile: { name: "Kaytranada" } },
                    ],
                  },
                  // Must be completely ignored!
                  discoveredOnV2: { items: [{ data: { uri: "spotify:playlist:evil_xmas", name: "Christmas Mix" } }] },
                  appearsOn: {
                    items: [{
                      releases: {
                        items: [{
                          uri: "spotify:album:va_comp",
                          name: "Various Hits",
                          artists: { items: [{ uri: Adapter.VARIOUS_ARTISTS_ID, profile: { name: "Various Artists" } }] },
                        }],
                      },
                    }],
                  },
                },
              },
            },
          };
        }
        if (def.name === "getAlbum") {
          return {
            data: {
              albumUnion: {
                name: "Hole Erth",
                type: "ALBUM",
                label: "Dead Oceans",
                date: { year: 2024 },
                artists: { items: [{ uri: `spotify:artist:${a1}`, profile: { name: "Toro y Moi" } }] },
                tracksV2: { items: pool.slice(6, 18).map((t) => ({ track: t })) },
              },
            },
          };
        }
        if (def.name === "queryTrackCreditsGroupedModal") {
          return {
            data: {
              trackUnion: {
                credits: {
                  roleCredits: [
                    { roleTitle: "Produced by", artists: [{ name: "Toro y Moi", uri: `spotify:artist:${a1}` }] },
                  ],
                },
              },
            },
          };
        }
        return null;
      },
    },
    CosmosAsync: {
      get: async (url) => {
        if (url.includes("type=playlist")) playlistSearchCalled = true;
        if (url.includes("/v1/artists/")) return { name: "Toro y Moi", genres: ["chillwave", "indie synth"] };
        return null;
      },
    },
    Platform: {
      PlaylistAPI: { getContents: async () => { playlistSearchCalled = true; return { items: [] }; } },
    },
  };

  const adapter = Adapter.create({ Spicetify: mockSpicetify, Core, Crawler });
  const res = await Crawler.crawl(
    [{ type: "track", uri: seedTrack.uri }],
    adapter,
    { rounds: 2, targetSize: 14, mode: "balanced", includeSeeds: false }
  );

  expect(playlistSearchCalled).toBe(false);
  expect(res.stats.playlistsScanned).toBe(0);
  expect(res.stats.albumsScanned).toBeGreaterThanOrEqual(1);
  expect(res.tracks.length).toBeGreaterThanOrEqual(12);
});
