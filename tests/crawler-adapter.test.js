import { test, expect } from "bun:test";
const Adapter = require("../src/crawler-adapter.js");
const Core = require("../src/core.js");
const Crawler = require("../src/crawler.js");

const artist = "spotify:artist:abc";
const album = "spotify:album:record";
const track = (id) => ({ uri: "spotify:track:" + id, name: id, artists: [{ uri: artist }] });

function setup(data, web = () => null) {
  const calls = [];
  const adapter = Adapter.create({
    Core, Crawler: { ...Crawler, createQueue: () => ({ run: fn => fn() }) },
    Spicetify: {
      GraphQL: {
        Definitions: { queryArtistOverview: {name:"overview"}, getAlbum: {name:"album"} },
        Request: async def => { calls.push(def.name); return { data }; },
      },
      CosmosAsync: { get: async url => { calls.push(url); return web(url); } },
    },
  });
  return { adapter, calls };
}

test("genre filter coalesces artist lookups and reads only the artist profile", async () => {
  const { adapter, calls } = setup({ artistUnion: { profile: {
    genres: { items: [{ name: " Tech House " }, "Tech House", "", null, "UK garage"] },
  } } });
  const read = () => adapter.getArtistGenres(artist);
  const results = await Promise.all([read(), read()]);
  expect(results).toEqual([["Tech House", "UK garage"], ["Tech House", "UK garage"]]);
  expect(await read()).toEqual(results[0]);
  expect(await adapter.getArtistGenres(album)).toBeNull();
  expect(calls).toEqual(["overview"]);
});

test("genres may be absent from both responses, and failed lookups can be retried", async () => {
  let tries = 0;
  const { adapter, calls } = setup({ artistUnion: { profile: { name: "Artist" } } },
    () => ++tries === 1 ? { error: { status: 503 } } : { genres: ["deep house"] });
  expect(await adapter.getArtistGenres(artist)).toBeNull();
  expect(await adapter.getArtistGenres(artist)).toEqual(["deep house"]);
  expect(calls.slice(1)).toEqual(Array(2).fill("https://api.spotify.com/v1/artists/abc"));
  const missing = setup({ artistUnion: { profile: {} } }, () => ({ genres: [] }));
  expect(await missing.adapter.getArtistGenres(artist)).toBeNull();
});

test("a populated overview without releases still gets studio albums and singles", async () => {
  const { adapter, calls } = setup({ artistUnion: {
    profile: { name: "Artist", genres: ["house"] },
    discography: { topTracks: { items: [{track:track("song")}, {track:track("blocked"),isPlayable:false}] } },
  } }, () => ({ items: [
    { uri: album, type: "album", album_type: "single" },
    { uri: "spotify:album:bad", type: "album", album_type: "compilation" },
    { uri: "spotify:album:unavailable", type: "album", restrictions:{reason:"market"} },
  ] }));
  const graph = await adapter.getArtistGraph(artist);
  expect(graph.topTracks.map(t=>t.title)).toEqual(["song"]);
  expect(graph.albums.map(a=>a.type)).toEqual(["single"]);
  expect(await adapter.getArtistGenres(artist)).toEqual(["house"]);
  expect(calls).toEqual(["overview", "https://api.spotify.com/v1/artists/abc/albums?include_groups=album,single&limit=10"]);
});

test("partial albums advance over blocked entries and deduplicate tracks within a bounded request budget", async () => {
  const { adapter, calls } = setup({ albumUnion: {
    type:"ALBUM", name:"Record", tracksV2:{totalCount:1000, items:[
      {track:track("one")}, {track:track("blocked"), isPlayable:false},
    ]},
  } }, url => ({ items:[track("one"),track(url.includes("offset=2") ? "two" : "three")] }));
  const result = await adapter.getAlbumTracks(album);
  expect(result.tracks.map(t=>t.title)).toEqual(["one","two","three"]);
  expect(result.tracks.every(t=>t.albumName==="Record")).toBe(true);
  expect(calls).toEqual(["album", ...[2,4].map(i=>"https://api.spotify.com/v1/albums/record/tracks?offset="+i+"&limit=50")]);
});

test("metadata-only album responses fall back to the Web API and preserve studio context", async () => {
  const { adapter } = setup({ albumUnion: { name:"Record" } }, () => ({
    type:"album", album_type:"single", label:"Independent", tracks: { items:[track("bonus")] },
  }));
  const result = await adapter.getAlbumTracks(album);
  expect(result.tracks[0]).toMatchObject({album, label:"Independent", albumType:"single"});
});
