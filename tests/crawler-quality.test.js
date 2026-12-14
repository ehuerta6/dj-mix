import { test, expect } from "bun:test";
const Crawler = require("../src/crawler.js");

const audio = { bpm: 127, energy: .88, danceability: .86, acousticness: .03,
  instrumentalness: .91, valence: .63, speechiness: .05 };
const opposite = { bpm: 89, energy: .07, danceability: .03, acousticness: .97,
  instrumentalness: .02, valence: .09, speechiness: .5 };
const artist = id => "spotify:artist:" + id;
const track = (id, name = "A", features = audio) => ({
  uri: "spotify:track:" + id, title: "Song " + id, artists: [name], artistIds: [artist(name)], ...features,
});
const rows = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const run = (adapter, opts = {}) => Crawler.crawl([{ type: "track", track: track("seed") }], adapter,
  { rounds: 1, targetSize: 10, mode: "tight", includeSeeds: false, ...opts });

test("a short first round finds direct neighbors before allowing repeated artists", async () => {
  const seen = [];
  const result = await run({
    getArtistGraph: async uri => {
      seen.push(uri);
      const name = uri.slice(-1);
      return {
        topTracks: rows(6, i => track(name + i, name)),
        relatedArtists: name === "A" ? [..."BCDE"].map(n => ({uri: artist(n)})) : [],
      };
    },
  });
  expect(result.stats.extraRounds).toBe(1);
  expect(result.stats.diversityRelaxed).toBe(false);
  expect(result.tracks.length).toBe(10);
  expect(new Set(seen).size).toBe(5);
  expect(Crawler.evaluatePlaylist(result.tracks).maxArtistShare).toBe(.2);
});

test("unvisited releases survive the first round and extra work stops at two rounds", async () => {
  const scans = [];
  const seeds = rows(12, i => track("seed" + i, String(i)));
  const out = await Crawler.crawl([{ type: "playlist", tracks: seeds }], {
    getArtistGraph: async uri => ({ albums: rows(7, i => ({ uri: uri + "-" + i })) }),
    getAlbumTracks: async uri => {
      scans.push(uri);
      return { tracks: scans.length === 11 ? [track("found", "10")] : [] };
    },
  }, { rounds: 1, mode: "tight", targetSize: 10, includeSeeds: false });
  expect(scans.length).toBe(23);
  expect(new Set(scans).size).toBe(23);
  expect(out.stats.extraRounds).toBe(2);
  expect(out.tracks.map(t => t.title)).toEqual(["Song found"]);
});

test("a complete diverse result costs no additional rounds even with a frontier", async () => {
  const seen = [];
  const seeds = rows(5, i => track("seed" + i, String(i)));
  const out = await Crawler.crawl([{ type: "playlist", tracks: seeds }], {
    getArtistGraph: async uri => {
      seen.push(uri);
      return { topTracks: rows(2, i => track(uri.slice(-1) + i, uri.slice(-1))),
        relatedArtists: [{uri: artist("next")}] };
    },
  }, { rounds: 1, mode: "tight", targetSize: 10, includeSeeds: false });
  expect(out.stats.extraRounds).toBe(0);
  expect(seen).toHaveLength(5);
  expect(out.tracks).toHaveLength(10);
});

test("progressive caps keep equally available artists represented even with lopsided rank", () => {
  const ranked = [..."ABC"].flatMap(name => rows(10, i => ({
    round: 1, track: { ...track(name + i, name), album: name }, rel: name === "A" ? 1 : .01,
  })));
  const chosen = Crawler.selectMMR(ranked, 12, {mode: "tight"});
  for (const n of [6, 9, 12]) for (const name of "ABC") {
    expect(chosen.slice(0, n).filter(c => c.track.artists[0] === name)).toHaveLength(n / 3);
  }
});

test("Tight searches beyond rejected high-ranked candidates without retrying audio lookups", async () => {
  const lookups = [];
  const out = await run({
    getArtistGraph: async () => ({ albums: rows(4, i => ({uri: "spotify:album:" + i})) }),
    getAlbumTracks: async uri => ({ tracks: rows(40, i => track(uri.slice(-1) + "x" + i, "A", {})) }),
    enrichAudioFeatures: async ids => Object.fromEntries(ids.map(id => {
      lookups.push(id);
      return [id, id === "seed" || lookups.length > 121 ? audio : opposite];
    })),
  });
  expect(new Set(lookups).size).toBe(lookups.length);
  expect(out.tracks).toHaveLength(10);
  expect(out.tracks.every(t => t.energy === audio.energy)).toBe(true);
  expect(out.stats.diversityRelaxed).toBe(true);
});

test("audio measurements guide credit discovery before the final ranking", async () => {
  const credits = [];
  const result = await run({
    getArtistGraph: async () => ({ topTracks: rows(8, i => track(String(i), "A", {})) }),
    enrichAudioFeatures: async ids => Object.fromEntries(ids.map(id =>
      [id, id === "seed" || id === "7" ? audio : opposite])),
    getTrackCredits: async id => { credits.push(id); return []; },
  }, {rounds: 2});
  expect(credits).toContain("7");
  expect(result.tracks.map(t => t.title)).toEqual(["Song 7"]);
});

test("measured matches outrank equally connected partial and missing profiles", async () => {
  const result = await run({
    getArtistGraph: async () => ({ topTracks: [
      track("empty", "A", {}), track("partial", "A", {bpm: 127, energy: .88, danceability: .86}),
      track("complete"),
    ] }),
  }, {mode: "balanced"});
  expect(result.tracks[0].title).toBe("Song complete");
});

test("seed album backlog cannot crowd out a new neighbor's first release", async () => {
  const scans = [];
  const seeds = rows(10, i => track("seed" + i, String(i)));
  const out = await Crawler.crawl([{ type: "playlist", tracks: seeds }], {
    getArtistGraph: async uri => ({
      albums: rows(5, i => ({ uri: uri + "-" + i })),
      relatedArtists: uri === artist("0") ? [{ uri: artist("new") }] : [],
    }),
    getAlbumTracks: async uri => {
      scans.push(uri);
      return { tracks: uri === artist("new") + "-0" ? [track("found", "new")] : [] };
    },
  }, { rounds: 1, mode: "tight", targetSize: 10, includeSeeds: false });
  expect(scans[10]).toBe(artist("new") + "-0");
  expect(out.tracks.map(t => t.title)).toEqual(["Song found"]);
});

test("an artist dominating the shortlist cannot force relaxation while other matches remain", async () => {
  const adapter = {
    getArtistGraph: async uri => {
      const name = uri.slice(-1);
      if (name === "A") return {
        albums: rows(4, i => ({ uri: "spotify:album:" + i })),
        relatedArtists: [..."BCDE"].map(n => ({ uri: artist(n) })),
      };
      return { topTracks: rows(8, i => track(name + i, name)) };
    },
    getAlbumTracks: async uri => ({ tracks: rows(40, i => track(uri.slice(-1) + "x" + i)) }),
  };
  for (const strictDiversity of [true, false]) {
    const out = await run(adapter, { rounds: 2, strictDiversity });
    expect(out.tracks).toHaveLength(10);
    expect(out.stats.diversityRelaxed).toBe(false);
    expect(out.stats.extraRounds).toBe(0);
    for (const name of "ABCDE") expect(out.tracks.filter(t => t.artistIds[0] === artist(name))).toHaveLength(2);
  }
});

test("large requests widen extra rounds while keeping the Tight audio gate", async () => {
  const seen = new Set();
  const result = await run({
    getArtistGraph: async uri => {
      seen.add(uri);
      const name = uri.split(":").pop();
      return {
        relatedArtists: rows(12, i => ({uri: artist(name + "x" + i)})),
        topTracks: rows(8, i => track(name + "t" + i, name, i === 0 ? opposite : audio)),
      };
    },
  }, { targetSize: 150 });
  expect(seen.size).toBe(13);
  expect(result.tracks.length).toBe(91);
  expect(result.tracks.every(t => t.energy === audio.energy)).toBe(true);
  // The next frontier has only uncorroborated second-degree artists.
  expect(result.stats.extraRounds).toBe(1);
});
