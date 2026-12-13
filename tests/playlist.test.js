import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";

const core = require("../src/core.js");
const source = [
  readFileSync("src/ui.js", "utf8"),
  readFileSync("src/playlist.js", "utf8"),
  readFileSync("src/extension.js", "utf8"),
].join("\n");

// Expose the actual Year click handler without booting the track list DOM.
const year = readFileSync("src/year-column.js", "utf8")
  .replace("  const YEAR_WIDTH", "  window.sort = sortByYear; const YEAR_WIDTH")
  .replace("  const sheet = document.createElement", "  return; const sheet = document.createElement");

const uri = "spotify:playlist:original";
const copy = "spotify:playlist:copy";
const entry = (i) => ({
  uid: String(i), uri: "spotify:track:" + (i % 3), type: "track",
  addedAt: i, addedBy: { uri: "spotify:user:" + i },
});

// Simulate UID moves in request order, independent of the extension's planner.
// No real Spotify client, network, timers or playlists are used.
function client(n = 4, fetchImpl) {
  const c = {
    items: Array.from({ length: n }, (_, i) => entry(i)),
    meta: { uri, name: "<Shared>", isLoaded: true, canEditItems: true, isOwnedBySelf: false },
    moves: [], adds: [], notices: [], created: [], reads: 0, prompts: 0, fetches: 0,
  };
  const contents = () => ({ items: structuredClone(c.items), totalLength: c.total ?? c.items.length, offset: 0 });
  const api = {
    getMetadata: () => c.meta,
    getContents: contents,
    getPlaylist() {
      c.reads++; c.onRead?.(c.reads);
      return { metadata: { ...c.meta, totalLength: c.items.length }, contents: contents() };
    },
    move(dest, rows, pos) {
      c.moves.push({ dest, rows, pos });
      c.onMove?.(c.moves.length);
      if (c.ignore) return;
      const selected = c.stable ? c.items.filter((item) => rows.some((row) => row.uid === item.uid)) : rows;
      const block = selected.map(({ uid }) => c.items.splice(c.items.findIndex((e) => e.uid === uid), 1)[0]);
      const index = pos.before === "start" ? 0 : pos.after === "end" ? c.items.length : c.items.findIndex((e) => e.uid === pos.after.uid) + 1;
      c.items.splice(index, 0, ...block);
    },
    add(dest, rows, pos) { c.adds.push({ dest, rows, pos }); },
  };
  const Spicetify = {
    Platform: {
      PlaylistAPI: api, Session: { accessToken: "tok" },
      RootlistAPI: { createPlaylist(name) { c.created.push(name); return c.destination ?? copy; } },
      History: { push(path) { c.opened = path; } },
    },
    URI: { isPlaylistV1OrV2: () => true, fromString: (s) => ({ toURLPath: () => s }) },
    showNotification: (msg) => c.notices.push(msg),
    SVGIcons: {},
    ContextMenu: {
      Item: class { constructor(label, click, visible) { Object.assign(this, { label, click, visible }); } },
      SubMenu: class { constructor(name, items) { c.menu = items; } register() {} },
    },
  };
  const makeEl = (tag) => ({
    tag, style: {}, children: [], attrs: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    append(...els) { this.children.push(...els); },
    replaceChildren(...els) { this.children = els; },
    remove() {},
    close(value) { this.returnValue = value; this.onclose?.(); },
    showModal() {
      c.prompts++;
      c.dialog = this;
      if (c.onDialog) return c.onDialog(this);
      const footer = this.children.find((el) => el.tag === "footer");
      footer.children[c.cancel ? 0 : 1].onclick();
    },
  });
  const document = {
    head: { append() {} },
    body: { append() {} },
    createElement: makeEl,
  };
  const window = { Spicetify };
  const fetcher = async (url, opts) => {
    c.fetches++;
    if (fetchImpl) return fetchImpl(url, opts, c);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const load = new Function("window", "Spicetify", "DJMixCore", "document", "fetch", "setTimeout", "console",
    source + "\n" + year + "\nreturn DJMixPlaylist;");
  c.core = { ...core, order: (tracks) => tracks.map((_, i) => i).reverse() };
  c.playlists = load(window, Spicetify, c.core, document, fetcher,
    (fn) => fn(), { log() {}, error() {} });
  c.sort = () => window.sort(uri);
  c.click = (i) => c.menu[i].click([uri]);
  return c;
}

test("non-owner mix and undo preserve duplicates, contributors, dates and episode slots without audio data", async () => {
  const c = client();
  c.items.splice(1, 0, { uid: "ep", type: "episode", uri: "spotify:episode:x" });
  const before = structuredClone(c.items);
  expect(c.menu.map((x) => x.label)).toEqual(["Mix existing playlist", "Create mixed copy", "Undo last reorder"]);
  const result = await c.click(0);
  expect(result.tracks.every((t) => !t.cam && t.energy === null && t.bpm === null)).toBe(true);
  expect(c.items).toEqual([before[4], before[1], before[3], before[2], before[0]]);
  expect(c.moves[0].dest).toBe(uri);
  expect(c.menu[2].visible([uri])).toBe(true);
  await c.click(2);
  expect(c.items).toEqual(before);
  expect(c.menu[2].visible([uri])).toBe(false);
  expect(c.prompts).toBe(2);
  expect(c.adds).toEqual([]);
  expect(c.created).toEqual([]);
});

test("copy still opens a new playlist with duplicate tracks and needs no edit rights", async () => {
  const c = client();
  c.meta.canEditItems = false;
  const before = structuredClone(c.items);
  c.items.push(null);
  await c.click(1);
  expect(c.created).toEqual(["DJ Mix — <Shared>"]);
  expect(c.adds).toEqual([{ dest: copy, rows: before.reverse().map((e) => e.uri), pos: { after: "end" } }]);
  expect(c.opened).toBe(copy);
  expect(c.moves).toEqual([]);
  expect(c.prompts).toBe(1);
});

test("describe extracts full audio features, caches them in memory, and warns on >30% fetch failures", async () => {
  // 1) Full feature extraction + cache hit on second run
  const c = client(4, async () => ({
    ok: true, status: 200,
    json: async () => ({
      energy: 0.8, danceability: 0.75, valence: 0.6, acousticness: 0.1,
      instrumentalness: 0.2, speechiness: 0.05, loudness: -6, liveness: 0.12,
      time_signature: 4, key: 9, mode: 0, tempo: 125,
    }),
  }));
  c.items[0].key = { camelotKey: "9A" };
  c.items[0].bpm = 126;
  c.items[0].album = { uri: "spotify:album:a1" };
  c.items[0].release = { isoString: "2024-05-01" };
  c.items[0].artists = [{ name: "Main", uri: "spotify:artist:1" }, { name: "Feat", uri: "spotify:artist:2" }];

  const r1 = await c.click(1);
  expect(r1.tracks[0].keySource).toBe("v2");
  expect(r1.tracks[0].danceability).toBe(0.75);
  expect(r1.tracks[0].loudness).toBe(-6);
  expect(r1.tracks[0].timeSignature).toBe(4);
  expect(r1.tracks[0].year).toBe(2024);
  expect(r1.tracks[0].artistIds).toEqual(["spotify:artist:1", "spotify:artist:2"]);
  expect(r1.tracks[1].keySource).toBe("v1");
  expect(c.fetches).toBe(3); // 3 unique track IDs

  // Second run reuses cached audio features (0 extra network calls)
  await c.click(1);
  expect(c.fetches).toBe(3);

  // 2) >30% fetch failures emit a visible warning toast instead of failing silently
  const cFail = client(6, async () => ({ ok: false, status: 404 }));
  cFail.items = Array.from({ length: 6 }, (_, i) => ({
    uid: String(i), uri: `spotify:track:unique${i}`, type: "track",
  }));
  await cFail.click(1);
  expect(cFail.notices.some((m) => m.includes("audio features unavailable"))).toBe(true);
});

for (const [label, setup] of Object.entries({
  denied: (c) => Object.assign(c.meta, { canEditItems: false, canRemove: true }),
  unknown: (c) => delete c.meta.canEditItems,
  truncated: (c) => c.total = 20,
  missing: (c) => delete c.items[0].uid,
  duplicate: (c) => c.items[1].uid = "0",
  placeholder: (c) => c.items.push(null),
  cancel: (c) => c.cancel = true,
  invalid: (c) => c.core.order = () => [0, 1, 2, 4],
  unchanged: (c) => c.core.order = () => [0, 1, 2, 3],
})) test(`no writes for ${label}`, async () => {
  const c = client();
  setup(c);
  await c.click(0);
  expect(c.moves).toEqual([]);
  expect(c.created).toEqual([]);
});

for (const change of [
  (c) => c.items.push(entry(5)), (c) => c.items.pop(), (c) => c.items.reverse(),
  (c) => c.items[0].uri = "spotify:track:other", (c) => c.meta.canEditItems = false,
]) test(`reject concurrent edit: ${change}`, async () => {
  const c = client();
  c.onRead = (n) => { if (n === 2) change(c); };
  await c.click(0);
  expect(c.moves.length).toBe(0);
  expect(c.prompts).toBe(1);
});

test("undo refuses later changes", async () => {
  const c = client();
  await c.click(0);
  const movesAfterMix = c.moves.length;
  expect(movesAfterMix).toBeGreaterThan(0);
  c.items.push(entry(42));
  await c.click(2);
  expect(c.moves.length).toBe(movesAfterMix);
  expect(c.notices.at(-1)).toContain("cannot undo");
});

test("verify every batch and stop on silent failure or concurrent addition", async () => {
  for (const silent of [true, false]) {
    const c = client(1200);
    c.ignore = silent;
    c.onRead = (n) => { if (!silent && n === 3) c.items.push(entry(1201)); };
    await c.click(0);
    expect(c.moves.length).toBe(1);
    expect(c.notices.at(-1)).toContain("First move unconfirmed");
    expect(c.playlists.canUndo(uri)).toBe(false);
  }
});

test("failure after one verified batch reports partial changes and releases lock", async () => {
  const c = client(1200);
  c.onMove = (n) => { if (n === 2) throw Error("offline"); };
  await c.click(0);
  expect(c.notices.at(-1)).toContain("Partial reorder after 1 verified move");
  expect(c.moves.length).toBe(2);
  const before = c.items.slice();
  await c.click(0);
  expect(c.items).toEqual(before.reverse());
  expect(c.moves.slice(2).every((m) => m.rows.length <= 500)).toBe(true);
});

test("shared Year lock blocks mixing and copying even with legacy URI", async () => {
  const c = client();
  await c.playlists.run("spotify:user:x:playlist:original", async () => {
    await c.sort();
    await c.click(0);
    await c.click(1);
  });
  expect(c.notices.filter((m) => m.includes("in use")).length).toBe(3);
  expect(c.reads).toBe(0);
  expect(c.created).toEqual([]);
});

test("one move for a rotation of 2000 entries", async () => {
  const c = client(2000);
  c.core.order = (tracks) => tracks.map((_, i) => (i + 1999) % 2000);
  await c.click(0);
  expect(c.moves.map((m) => m.rows.length)).toEqual([1]);
  expect(c.reads).toBe(3);
  await c.click(2);
  expect(c.moves.map((m) => m.rows.length)).toEqual([1, 1]);
  expect(c.items[0].uid).toBe("0");
});

test("Year sorting keeps ties stable, undated entries last and shares undo", async () => {
  const c = client();
  [2020, 1995, 1995].forEach((y, i) => c.items[i].release = { isoString: String(y) });
  await c.sort();
  expect(c.items.map((e) => e.uid)).toEqual(["1", "2", "0", "3"]);
  await c.sort();
  expect(c.items.map((e) => e.uid)).toEqual(["0", "1", "2", "3"]);
  await c.click(2);
  expect(c.items.map((e) => e.uid)).toEqual(["1", "2", "0", "3"]);
});

test("reject invalid UID permutations before confirmation", async () => {
  const c = client();
  const snapshot = await c.playlists.read(uri);
  const target = snapshot.items.slice();
  target[0] = target[3]; // same track URI
  await expect(c.playlists.applyConfirmed(uri, snapshot, target)).rejects.toThrow("invalid playlist order");
  expect(c.prompts).toBe(0);
});

test("copy refuses a creation response pointing back at the source", async () => {
  const c = client();
  c.destination = uri;
  await c.click(1);
  expect(c.adds).toEqual([]);
  expect(c.notices.at(-1)).toContain("could not verify");
});

test("302 songs: a client retaining selection order still reaches the exact mix", async () => {
  const c = client(302);
  c.stable = true;
  const before = c.items.slice();
  const order = before.map((_, i) => i * 73 % 302);
  c.core.order = () => order;
  await c.click(0);
  expect(c.playlists.canUndo(uri)).toBe(true);
  expect(c.items).toEqual(order.map((i) => before[i]));
  expect(c.moves.length).toBeLessThanOrEqual(9);
  await c.click(2);
  expect(c.items).toEqual(before);
});

test("a delayed first read retries only the read", async () => {
  const c = client();
  const before = c.items.slice();
  c.core.order = () => [3, 0, 1, 2];
  let moved;
  c.onRead = (n) => {
    if (n === 3) { moved = c.items; c.items = before; }
    if (n === 4) c.items = moved;
  };
  await c.click(0);
  expect(c.playlists.canUndo(uri)).toBe(true);
  expect(c.moves.length).toBe(1);
});

for (const mode of [0, 1]) test(`preset selector applies only the reviewed order in mode ${mode}`, async () => {
  const c = client();
  const before = c.items.slice();
  const order = [1, 3, 0, 2];
  const presets = [];
  c.core.order = (_, opts) => {
    presets.push(opts.preset);
    return opts.preset === "peak" ? order : [3, 2, 1, 0];
  };
  let disabled;
  c.onDialog = async (dialog) => {
    const select = dialog.children.find((x) => x.tag === "label").children[0];
    const apply = dialog.children.at(-1).children[1];
    select.value = "peak";
    const pending = select.onchange();
    disabled = apply.disabled;
    await pending;
    apply.onclick();
  };
  const result = await c.click(mode);
  expect(disabled).toBe(true);
  expect(presets).toEqual(["auto", "peak"]);
  expect(result.preset).toBe("peak");
  expect(c.fetches).toBe(3);
  if (mode) expect(c.adds[0].rows).toEqual(order.map((i) => before[i].uri));
  else expect(c.items).toEqual(order.map((i) => before[i]));
});

test("cancel a copy preview before creating anything", async () => {
  const c = client();
  c.cancel = true;
  await c.click(1);
  expect(c.prompts).toBe(1);
  expect(c.created).toEqual([]);
  expect(c.adds).toEqual([]);
});

test("an unchanged proposal still rechecks for edits before reporting success", async () => {
  const c = client();
  c.core.order = () => [0, 1, 2, 3];
  c.onRead = (n) => { if (n === 2) c.items.reverse(); };
  await c.click(0);
  expect(c.moves.length).toBe(0);
  expect(c.notices.at(-1)).toContain("Playlist changed");
});

test("closing modal while preset recalculation is pending cancels cleanly without writes", async () => {
  const c = client();
  let resolveSlow;
  c.core.order = (_, opts) => {
    if (opts.preset === "peak") return new Promise((r) => { resolveSlow = r; });
    return [3, 2, 1, 0];
  };
  c.onDialog = async (dialog) => {
    const select = dialog.children.find((x) => x.tag === "label").children[0];
    const cancel = dialog.children.at(-1).children[0];
    select.value = "peak";
    const pending = select.onchange();
    cancel.onclick();
    resolveSlow([1, 3, 0, 2]);
    await pending;
  };
  await c.click(0);
  expect(c.moves.length).toBe(0);
});

