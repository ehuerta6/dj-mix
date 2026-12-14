import { test, expect } from "bun:test";

const Core = require("../src/core.js");
const { classify, evaluate, removeVerified } = require("../src/filter.js");
const track = (uid, fields = {}) => ({ uid, uri: "spotify:track:duplicate", type: "track", ...fields });
const episode = { uid: "ep", type: "episode", uri: "spotify:episode:episode" };

test("classify uses the core vibe ID, normalizes genres and leaves sparse data unknown", () => {
  const house = track("1", { ...Core.VIBE_ARCHETYPES[0].mu, genres: [" Deep House ", "deep house", "Dance"] });
  const [first, second] = classify([house, track("2", { bpm: 123, durationMs: 200000, energy: NaN })], Core);
  expect(first.vibe).toBe("house");
  expect(first.genres).toEqual(["deep house", "dance"]);
  expect(second.vibe).toBe(null);
  expect(house.vibe).toBe(undefined);
  expect(evaluate([first, second], { vibes: ["pop", "rock"] })).toEqual({
    keep: [second], unknown: [second], remove: [first],
  });
});

test("inclusive ranges combine with genre choices and protect missing data", () => {
  const base = { genres: ["rock"], bpm: 100, year: 2000, energy: 0 };
  const rows = [
    track("1", base),
    track("2", { ...base, bpm: 130, year: 2020, energy: 1, genres: ["pop", "folk"] }),
    track("3", { ...base, bpm: 99 }),
    track("4", { ...base, year: 2021 }),
    track("5", { ...base, genres: ["folk"] }),
    track("6", { ...base, genres: ["folk"], genresIncomplete: true }),
    track("7", { ...base, genresIncomplete: true }),
    track("8", { ...base, bpm: 80, energy: null }),
    track("9", { ...base, year: 0 }),
    episode,
  ];
  const result = evaluate(rows, { genres: ["Rock", "pop"], minBpm: 100, maxBpm: 130,
    minYear: 2000, maxYear: 2020, minEnergy: 0, maxEnergy: 1 });
  expect(result.remove).toEqual(rows.slice(2, 5));
  expect(result.keep).toEqual([...rows.slice(0, 2), ...rows.slice(5)]);
  expect(result.unknown).toEqual([rows[5], ...rows.slice(7)]);
  expect(evaluate(rows, { maxEnergy: 0 }).remove).toEqual([rows[1]]);
  expect(evaluate(rows).keep).toEqual(rows);
  expect(() => evaluate(rows, { minBpm: 120, maxBpm: 90 })).toThrow(/Invalid/);
  expect(() => evaluate(rows, { minEnergy: NaN })).toThrow(/Invalid/);
});

const uri = "spotify:playlist:demo";
const a = track("a"), b = track("b");
const snapshot = { items: [a, episode, b] };

test("only removes the selected duplicate UID, retries a stale read and preserves unsupported rows", async () => {
  const final = { items: [episode, b] };
  const reads = [snapshot, snapshot, final];
  const calls = [];
  const result = await removeVerified(uri, snapshot, [a], { read: async () => reads.shift() },
    { remove: async (...args) => calls.push(args) });
  expect(calls).toEqual([[uri, [{ uid: a.uid, uri: a.uri }]]]);
  expect(result).toEqual(final);
});

test("unsafe inputs and stale previews never send a removal", async () => {
  let calls = 0;
  const api = { remove: async () => calls++ };
  for (const [preview, targets] of [[snapshot, [episode]], [snapshot, [a, a]],
    [snapshot, [track("unknown")]], [snapshot, [{ ...a, uri: b.uri + "other" }]],
    [{ items: [a, a] }, [a]], [{ items: [a] }, [a]], [{ items: [a, track("")] }, [a]]]) {
    await expect(removeVerified(uri, preview, targets, { read: async () => preview }, api)).rejects.toThrow(/Cannot/);
  }
  await expect(removeVerified(uri, snapshot, [a], { read: async () => ({ items: [b, episode, a] }) }, api))
    .rejects.toThrow(/changed since preview/);
  expect(calls).toBe(0);
});

test("unexpected post-write changes and ambiguous network errors never trigger a second write", async () => {
  for (const fail of [false, true]) {
    let calls = 0;
    const playlists = { read: async () => calls ? { items: [episode, a] } : snapshot };
    const api = { remove: async () => { calls++; if (fail) throw Error("offline"); } };
    await expect(removeVerified(uri, snapshot, [a], playlists, api)).rejects.toThrow(/unconfirmed/);
    expect(calls).toBe(1);
  }
});
