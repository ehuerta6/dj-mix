import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";

const core = require("../src/core.js");
const crawler = require("../src/crawler.js");
const source = [
  readFileSync("src/transitions.js", "utf8"),
  readFileSync("src/filter.js", "utf8").split("\nif (typeof module")[0],
  readFileSync("src/ui.js", "utf8"),
  readFileSync("src/crawler-adapter.js", "utf8"),
  readFileSync("src/playlist.js", "utf8"),
  readFileSync("src/extension.js", "utf8"),
].join("\n");

const year = readFileSync("src/year-column.js", "utf8")
  .replace("  const YEAR_WIDTH", "  window.sort = sortByYear; const YEAR_WIDTH")
  .replace("  const sheet = document.createElement", "  return; const sheet = document.createElement");

const uri = "spotify:playlist:original";
const copy = "spotify:playlist:copy";
const entry = (i) => ({
  uid: String(i),
  uri: "spotify:track:" + (i % 3),
  type: "track",
  addedAt: i,
  addedBy: { uri: "spotify:user:" + i },
});

function createClient(n = 4, fetchImpl) {
  const c = {
    items: Array.from({ length: n }, (_, i) => entry(i)),
    meta: { uri, name: "<Shared>", isLoaded: true, canEditItems: true, isOwnedBySelf: false, isCollaborative: false },
    moves: [], adds: [], notices: [], created: [], reads: 0, prompts: 0, fetches: 0,
  };
  const contents = () => ({ items: structuredClone(c.items), totalLength: c.total ?? c.items.length, offset: 0 });
  const api = {
    getMetadata: () => c.meta,
    getContents: contents,
    getPlaylist(dest, _, options) {
      if (dest === copy) {
        const rows = c.copyRead?.(c.copyItems, options) ?? c.copyItems;
        return { metadata: { ...c.meta, uri: copy, canEditItems: true, totalLength: rows.length },
          contents: { items: rows, totalLength: rows.length, offset: 0 } };
      }
      c.reads++;
      c.onRead?.(c.reads);
      const result = contents();
      result.items = c.replica?.(result.items) ?? result.items;
      return { metadata: { ...c.meta, totalLength: c.items.length }, contents: result };
    },
    remove(dest, rows) {
      expect(dest).toBe(uri);
      c.removed = rows;
      c.items = c.items.filter(t => !rows.some(row => row.uid === t.uid));
    },
    move(dest, rows, pos) {
      c.moves.push({ dest, rows, pos });
      c.onMove?.(c.moves.length);
      if (c.ignore) return;
      const items = dest === copy ? c.copyItems : c.items;
      const selected = c.stable ? items.filter((item) => rows.some((row) => row.uid === item.uid)) : rows;
      const block = selected.map(({ uid }) => items.splice(items.findIndex((e) => e.uid === uid), 1)[0]);
      const idx = pos.before === "start" ? 0 : pos.after === "end" ? items.length : items.findIndex((e) => e.uid === pos.after.uid) + 1;
      items.splice(idx, 0, ...block);
      c.afterMove?.(c.moves.length);
    },
    add(dest, rows, pos) {
      c.adds.push({ dest, rows, pos });
      for (const uri of rows) c.copyItems.push({ ...entry(c.copyItems.length), uri });
    },
  };
  const Spicetify = {
    Platform: {
      PlaylistAPI: api,
      Session: { accessToken: "tok" },
      RootlistAPI: { createPlaylist(name) { c.copyItems = []; c.created.push(name); return c.destination ?? copy; } },
      History: { push(path) { c.opened = path; } },
    },
    URI: { isPlaylistV1OrV2: () => true, isTrack: () => false, isArtist: () => false, fromString: (s) => ({ toURLPath: () => s }) },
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
  const document = { head: { append() {} }, body: { append() {} }, createElement: makeEl };
  const window = { Spicetify };
  const fetcher = async (url, opts) => {
    c.fetches++;
    if (fetchImpl) return fetchImpl(url, opts, c);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const load = new Function("window", "Spicetify", "DJMixCore", "DJMixCrawler", "document", "fetch", "setTimeout", "console",
    source + "\n" + year + "\nwindow.ui = DJMixUI; return DJMixPlaylist;");
  c.core = { ...core, order: (tracks) => tracks.map((_, i) => i).reverse() };
  c.playlists = load(window, Spicetify, c.core, { ...crawler }, document, fetcher, (fn) => fn(), { log() {}, error() {} });
  c.crawl = (n = 5, mode) => {
    window.ui.crawlerModal = async () => ({seeds:[{type:"playlist",uri}], name:"New", autoMix:true, targetSize:5, mode});
    window.DJMix.crawler.crawl = async (_, adapter, opts) => ({
      tracks:Array.from({length:typeof n === "function" ? n(opts.mode) : n}, (_,i)=>({uri:"spotify:track:"+i})),
      stats:{discoveries:n, audioCoverage:1},
    });
    return window.DJMix.crawl();
  };
  c.sort = () => window.sort(uri);
  c.click = (i) => c.menu[i].click([uri]);
  return c;
}

test("non-owner mix & undo preserve duplicates, contributors, dates, and episode slots", async () => {
  const c = createClient();
  c.items.splice(1, 0, { uid: "ep", type: "episode", uri: "spotify:episode:x" });
  const before = structuredClone(c.items);
  const mix = await c.click(0);
  expect(mix.cues.map(cue=>cue.index)).toEqual([3,4]);
  expect(c.items).toEqual([before[4], before[1], before[3], before[2], before[0]]);
  expect(c.menu[2].visible([uri])).toBe(true);
  await c.click(2);
  expect(c.items).toEqual(before);
  expect(c.menu[2].visible([uri])).toBe(false);
});

test("exact minimal moves: 2000-entry rotation in 1 move (3 reads) and 302-entry client-stable reorder", async () => {
  const cBig = createClient(2000);
  cBig.meta.isOwnedBySelf = true;
  cBig.core.order = (tracks) => tracks.map((_, i) => (i + 1999) % 2000);
  await cBig.click(0);
  expect(cBig.moves.map((m) => m.rows.length)).toEqual([1]);
  expect(cBig.reads).toBe(3);

  const cStable = createClient(302);
  cStable.stable = true;
  const before = cStable.items.slice();
  const order = before.map((_, i) => (i * 73) % 302);
  cStable.core.order = () => order;
  await cStable.click(0);
  expect(cStable.items).toEqual(order.map((i) => before[i]));
  expect(cStable.moves.length).toBeLessThanOrEqual(9);
  await cStable.click(2);
  expect(cStable.items).toEqual(before);
});

test("collaborative playlist post-settle edits are preserved even with identical membership", async () => {
  const c = createClient(6);
  c.meta.isCollaborative = true;
  const desired = [5, 4, 3, 2, 1, 0];
  c.core.order = () => desired;
  const before = structuredClone(c.items);
  let drifted = false;
  let seenFinal = 0;
  c.onRead = () => {
    if (c.items.map((x) => x.uid).join(",") === desired.map((i) => before[i].uid).join(",")) {
      seenFinal++;
      if (!drifted && seenFinal === 2) {
        drifted = true;
        [c.items[0], c.items[1]] = [c.items[1], c.items[0]];
      }
    }
  };
  await c.click(0);
  expect(drifted).toBe(true);
  expect(c.items).toEqual([4, 5, 3, 2, 1, 0].map(i => before[i]));
  expect(c.playlists.canUndo(uri)).toBe(false);
  expect(c.moves.length).toBe(3);
  await expect(c.playlists.recover(uri)).rejects.toThrow("Order differs");
  expect(c.moves.length).toBe(3);
});

test("collaborative playlist persistent server drift throws explicit error instead of falsely reporting verified", async () => {
  const c = createClient(4);
  c.meta.isCollaborative = true;
  const desired = [3, 2, 1, 0];
  c.core.order = () => desired;
  const before = structuredClone(c.items);
  let seenFinal = 0;
  c.onRead = () => {
    if (c.items.map((x) => x.uid).join(",") === desired.map((i) => before[i].uid).join(",")) {
      seenFinal++;
      // Keep shifting on every post-settle check (even-numbered hits after verifyMove)
      if (seenFinal >= 2 && seenFinal % 2 === 0) {
        [c.items[0], c.items[1]] = [c.items[1], c.items[0]];
      }
    }
  };
  await c.click(0);
  expect(c.notices.at(-1)).toContain("Another order or different entries");
  expect(c.playlists.canUndo(uri)).toBe(false);
});

test("safety guards: permissions, concurrent edits, invalid permutations, shared Year lock, and modal cancel", async () => {
  // Permission denied -> 0 writes
  const cDenied = createClient();
  cDenied.meta.canEditItems = false;
  await cDenied.click(0);
  expect(cDenied.moves).toEqual([]);

  // Concurrent edit before apply -> 0 writes
  const cConc = createClient();
  cConc.onRead = (n) => { if (n === 2) cConc.items.push(entry(99)); };
  await cConc.click(0);
  expect(cConc.moves).toEqual([]);

  // Invalid UID permutation rejected
  const cInv = createClient();
  const snap = await cInv.playlists.read(uri);
  const bad = snap.items.slice();
  bad[0] = bad[3];
  await expect(cInv.playlists.applyConfirmed(uri, snap, bad)).rejects.toThrow("invalid playlist order");

  // Shared lock blocks Year sort, mix, and copy simultaneously
  const cLock = createClient();
  await cLock.playlists.run("spotify:user:x:playlist:original", async () => {
    await cLock.sort();
    await cLock.click(0);
    await cLock.click(1);
  });
  expect(cLock.notices.filter((m) => m.includes("in use")).length).toBe(3);

  // Closing modal during async preset recalc performs zero writes
  const cCancel = createClient();
  let resolveSlow;
  cCancel.core.order = (_, opts) => opts.preset === "peak" ? new Promise((r) => { resolveSlow = r; }) : [3, 2, 1, 0];
  cCancel.onDialog = async (dialog) => {
    const select = dialog.children.find((x) => x.tag === "label").children[0];
    const cancel = dialog.children.at(-1).children[0];
    select.value = "peak";
    const pending = select.onchange();
    cancel.onclick();
    resolveSlow([1, 3, 0, 2]);
    await pending;
  };
  await cCancel.click(0);
  expect(cCancel.moves).toEqual([]);
});

test("copy mode works without edit rights and verifies audio feature caching", async () => {
  const c = createClient(4, async () => ({
    ok: true, status: 200,
    json: async () => ({ energy: 0.8, danceability: 0.75, valence: 0.6, acousticness: 0.1, instrumentalness: 0.2, speechiness: 0.05, loudness: -6, tempo: 124, key: 9, mode: 0 }),
  }));
  c.meta.canEditItems = false;
  const before = structuredClone(c.items);
  await c.click(1);
  expect(c.created).toEqual(["DJ Mix — <Shared>"]);
  expect(c.adds[0].rows).toEqual(before.reverse().map((e) => e.uri));
  expect(c.fetches).toBe(3);
  expect(c.notices.at(-1)).toContain("Mixed copy created");

  // Second run hits memory cache (0 new network fetches)
  await c.click(1);
  expect(c.fetches).toBe(3);
});

test("95 entries, duplicate song from two users, replica two moves behind after six verified moves", async () => {
  const c = createClient(95);
  c.meta.isCollaborative = true;
  c.items[1].uri = c.items[2].uri = "spotify:track:Starships";
  const original = structuredClone(c.items);
  let earlier, lag = 2;
  c.replica = rows => {
    if (c.moves.length === 4) earlier = rows;
    if (c.moves.length === 7 && lag > 0) { lag--; return earlier; }
  };
  await c.click(0);
  expect(lag).toBe(0);
  expect(c.moves).toHaveLength(7);
  expect(c.items).toEqual(original.slice().reverse());
  expect(c.notices.at(-1)).toContain("order verified");
  await c.click(2);
  expect(c.items).toEqual(original);
});

for (const rollback of [false, true]) {
  test("interrupted move supports guarded " + (rollback ? "rollback" : "resume and undo"), async () => {
    const c = createClient(95);
    const original = structuredClone(c.items);
    c.onMove = n => { if (n === 7) c.ignore = true; };
    await c.click(0);
    expect(c.notices.at(-1)).toContain("Paused after 6");
    expect(c.playlists.canResume(uri)).toBe(true);
    c.ignore = false;
    await c.playlists.recover(uri, rollback);
    expect(c.playlists.canResume(uri)).toBe(false);
    if (!rollback) {
      expect(c.items).toEqual(original.slice().reverse());
      await c.click(2);
    }
    expect(c.items).toEqual(original);
  });
}

test("recheck after recovery dialog rejects an intervening edit", async () => {
  const c = createClient(8);
  c.ignore = true;
  await c.click(0);
  c.onDialog = dialog => { c.items.reverse(); dialog.close("apply"); };
  await expect(c.playlists.recover(uri)).rejects.toThrow("changed before mixing");
  expect(c.moves).toHaveLength(1);
});

test("incomplete, wrong multiplicity and reordered copies never report success", async () => {
  for (const mutate of [a => a.slice(1), a => [a[0], {...a[1], uri:a[0].uri}, ...a.slice(2)], a => a.slice().reverse()]) {
    const c = createClient(6);
    c.copyRead = mutate;
    await c.click(1);
    expect(c.notices.at(-1)).toContain("did not confirm");
    expect(c.moves).toHaveLength(0);
    expect(c.opened).toBeUndefined();
  }
});

test("copy still opens a new playlist with duplicate tracks and needs no edit rights", async () => {
  const c = createClient();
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
  const c = createClient(4, async () => ({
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
  const cFail = createClient(6, async () => ({ ok: false, status: 404 }));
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
  const c = createClient();
  setup(c);
  await c.click(0);
  expect(c.moves).toEqual([]);
  expect(c.created).toEqual([]);
});

for (const change of [
  (c) => c.items.push(entry(5)), (c) => c.items.pop(), (c) => c.items.reverse(),
  (c) => c.items[0].uri = "spotify:track:other", (c) => c.meta.canEditItems = false,
]) test(`reject concurrent edit: ${change}`, async () => {
  const c = createClient();
  c.onRead = (n) => { if (n === 2) change(c); };
  await c.click(0);
  expect(c.moves.length).toBe(0);
  expect(c.prompts).toBe(1);
});

test("undo refuses later changes", async () => {
  const c = createClient();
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
    const c = createClient(1200);
    c.ignore = silent;
    c.onRead = (n) => { if (!silent && n === 3) c.items.push(entry(1201)); };
    await c.click(0);
    expect(c.moves.length).toBe(1);
    expect(c.notices.at(-1)).toContain("Paused after 0");
    expect(c.playlists.canUndo(uri)).toBe(false);
  }
});

test("failure after one verified batch reports partial changes and releases lock", async () => {
  const c = createClient(1200);
  c.onMove = (n) => { if (n === 2) throw Error("offline"); };
  await c.click(0);
  expect(c.notices.at(-1)).toContain("Paused after 1 verified move");
  expect(c.moves.length).toBe(2);
  const before = c.items.slice();
  await c.click(0);
  expect(c.items).toEqual(before.reverse());
  expect(c.moves.slice(2).every((m) => m.rows.length <= 500)).toBe(true);
});

test("Year sorting keeps ties stable, undated entries last and shares undo", async () => {
  const c = createClient();
  [2020, 1995, 1995].forEach((y, i) => c.items[i].release = { isoString: String(y) });
  await c.sort();
  expect(c.items.map((e) => e.uid)).toEqual(["1", "2", "0", "3"]);
  await c.sort();
  expect(c.items.map((e) => e.uid)).toEqual(["0", "1", "2", "3"]);
  await c.click(2);
  expect(c.items.map((e) => e.uid)).toEqual(["1", "2", "0", "3"]);
});

test("reject invalid UID permutations before confirmation", async () => {
  const c = createClient();
  const snapshot = await c.playlists.read(uri);
  const target = snapshot.items.slice();
  target[0] = target[3]; // same track URI
  await expect(c.playlists.applyConfirmed(uri, snapshot, target)).rejects.toThrow("invalid playlist order");
  expect(c.prompts).toBe(0);
});

test("copy refuses a creation response pointing back at the source", async () => {
  const c = createClient();
  c.destination = uri;
  await c.click(1);
  expect(c.adds).toEqual([]);
  expect(c.notices.at(-1)).toContain("could not verify");
});

test("a delayed first read retries only the read", async () => {
  const c = createClient();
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
  const c = createClient();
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
  const c = createClient();
  c.cancel = true;
  await c.click(1);
  expect(c.prompts).toBe(1);
  expect(c.created).toEqual([]);
  expect(c.adds).toEqual([]);
});

test("an unchanged proposal still rechecks for edits before reporting success", async () => {
  const c = createClient();
  c.core.order = () => [0, 1, 2, 3];
  c.onRead = (n) => { if (n === 2) c.items.reverse(); };
  await c.click(0);
  expect(c.moves.length).toBe(0);
  expect(c.notices.at(-1)).toContain("Playlist changed");
});

test("closing modal while preset recalculation is pending cancels cleanly without writes", async () => {
  const c = createClient();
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

test("crawler verifies all rows before and after Auto Mix and guards the destination", async () => {
  const good = createClient();
  const result = await good.crawl();
  expect(result.tracks.map(t=>t.uri)).toEqual(good.copyItems.map(t=>t.uri));
  expect(good.opened).toBe(copy);
  expect(good.moves.every(m=>m.dest===copy)).toBe(true);
  for (const failure of ["short read", "invalid order", "silent", "busy"]) {
    const c = createClient();
    if (failure === "short read") c.copyRead = (rows, opts) => opts.trackExtensions ? rows.slice(0,3) : rows;
    if (failure === "invalid order") c.core.order = () => [0,1,2,2,4];
    if (failure === "silent") c.ignore = true;
    if (failure === "busy") await c.playlists.exclusive(copy, () => c.crawl());
    else await c.crawl();
    expect(c.notices.at(-1)).toContain("Auto Mix not verified");
    expect(c.opened).toBeUndefined();
    expect(c.moves.length).toBe(failure === "silent" ? 1 : 0);
  }
});

test("crawler never creates a short playlist after cancel", async () => {
  const c = createClient();
  c.cancel = true;
  await c.crawl(3);
  expect(c.created).toHaveLength(0);
});

test("crawler refuses a seed returned as the destination even in legacy URI format", async () => {
  const c = createClient();
  c.destination = "spotify:user:owner:playlist:original";
  await c.crawl();
  expect(c.notices.at(-1)).toContain("could not verify");
  expect(c.adds).toHaveLength(0);
  expect(c.moves).toHaveLength(0);
});

test("unknown mixability stays unknown while explicit false is retained", async () => {
  const c = createClient();
  c.items[0].mixability = { unknown:true };
  c.items[1].mixability = { isMixable:false };
  const {tracks} = await c.click(0);
  expect(tracks.map(t=>t.mixable)).toEqual([null,false,null,null]);
});

test("a lost acknowledgement after move seven is verified without sending it twice", async () => {
  const c = createClient(95);
  const before = structuredClone(c.items);
  c.afterMove = n => { if (n === 7) throw Object.assign(Error("timeout"), {code:"ETIMEDOUT"}); };
  await c.click(0);
  expect(c.items).toEqual(before.reverse());
  expect(c.notices.at(-1)).toContain("order verified");
  expect(c.moves).toHaveLength(7);
});

test("timeout before commit never advances or retries an unconfirmed move", async () => {
  const c = createClient(95);
  c.onMove = n => { if (n === 7) throw Object.assign(Error("timeout"), {name:"TimeoutError"}); };
  await c.click(0);
  expect(c.moves).toHaveLength(7);
  expect(c.notices.at(-1)).toContain("Paused after 6");
  expect(c.playlists.canResume(uri)).toBe(true);
});

test("empty, wrong-track and invalid audio responses cannot poison future mixes", async () => {
  let recovered = false;
  const client = createClient(6, async url => {
    const id = url.split("/").pop();
    const bad = [{}, {id:"another",energy:.9}, {uri:"spotify:track:wrong",tempo:150},
      {error:{status:403},energy:.8}, {energy:2,tempo:-2}, {duration_ms:150000}];
    return {ok:true,status:200,json:async()=>recovered
      ? {id,energy:0,danceability:1,valence:"invalid",tempo:124,mode:0,key:0}
      : bad[Number(id)]};
  });
  client.items = Array.from({length:6},(_,i)=>({...entry(i),uri:"spotify:track:"+i}));
  const first = await client.click(1);
  expect(client.fetches).toBe(6);
  expect(first.tracks.every(t=>t.energy===null && t.bpm===null)).toBe(true);
  expect(client.notices.some(n=>n.includes("6/6 tracks"))).toBe(true);
  recovered = true;
  const second = await client.click(1);
  expect(second.tracks.every(t=>t.energy===0 && t.danceability===1 && t.valence===null && t.bpm===124 && t.cam)).toBe(true);
  await client.click(1);
  expect(client.fetches).toBe(12);
});

test("permanent audio failures are counted once, even alongside transient retries", async () => {
  const hits = new Map();
  const client = createClient(6, async url => {
    const id = url.split("/").pop();
    hits.set(id,(hits.get(id)||0)+1);
    if (id==="0" && hits.get(id)<=4) return {ok:false,status:503};
    if (id==="0") return {ok:true,status:200,json:async()=>({tempo:126})};
    return {ok:false,status:id==="1" ? 403 : 404};
  });
  client.items = Array.from({length:6},(_,i)=>({...entry(i),uri:"spotify:track:"+i}));
  const result = await client.click(1);
  expect(result.tracks[0].bpm).toBe(126);
  expect([...hits.values()].sort()).toEqual([1,1,1,1,1,5]);
  expect(client.notices.some(n=>n.includes("5/6 tracks"))).toBe(true);
});

function filterPreview(c, existing, confirm = true) {
  c.items.forEach((row, i) => { row.bpm = [88, 110, null, 88][i]; });
  c.onDialog = dialog => {
    const flatten = el => [el, ...el.children.flatMap(flatten)];
    const nodes = flatten(dialog);
    const field = nodes.find(el => el.attrs["aria-label"] === "BPM max");
    field.value = "95";
    field.oninput();
    const target = nodes.find(el => el.tag === "select");
    target.value = existing ? "existing" : "copy";
    target.onchange();
    const review = nodes.find(el => el.textContent === "Review");
    expect(review.disabled).toBe(false);
    review.onclick();
    expect(review.textContent).toBe(existing ? "Remove 1" : "Create copy");
    if (confirm) review.onclick();
    else dialog.close();
  };
  return c.menu.find(el => el.label === "Filter playlist").click([uri]);
}

test("filter copy accepts a read-only source, retains duplicates and excludes unknown BPM", async () => {
  const c = createClient();
  c.meta.canEditItems = false;
  await filterPreview(c, false);
  expect(c.copyItems.map(row => row.uri)).toEqual([entry(0).uri, entry(0).uri]);
  expect(c.items.length).toBe(4);
  expect(c.opened).toBe(copy);
});

test("filter preview cancellation sends no writes", async () => {
  const c = createClient();
  await filterPreview(c, true, false);
  expect(c.reads).toBe(1);
  expect(c.created).toEqual([]);
  expect(c.notices.some(m => m.includes("DJ Mix: No"))).toBe(false);
});

test("filter in place preserves metadata and unknown entries, including episodes", async () => {
  const c = createClient();
  c.items.push({uid:"episode",type:"episode",uri:"spotify:episode:e"});
  await filterPreview(c, true);
  expect(c.removed).toEqual([{uid:"1",uri:entry(1).uri}]);
  expect(c.items.slice(0,3)).toEqual([0,2,3].map(i => ({...entry(i), bpm:i === 2 ? null : 88})));
  expect(c.items.at(-1).uid).toBe("episode");
  expect(c.adds).toEqual([]);
  expect(c.notices.at(-1)).toContain("Remaining order verified");
});

test("short Tight results can retry Balanced explicitly, with no writes before final approval", async () => {
  const c = createClient();
  const modes = [];
  c.onDialog = dialog => {
    const buttons = dialog.children.find(el => el.tag === "footer").children;
    expect(c.created.length).toBe(0);
    if (c.prompts === 1) buttons.find(b => b.textContent === "Try Balanced").onclick();
    else buttons[0].onclick();
  };
  await c.crawl(mode => { modes.push(mode); return mode === "tight" ? 3 : 5; }, "tight");
  expect(modes).toEqual(["tight", "balanced"]);
  expect(c.prompts).toBe(2);
  expect(c.created).toEqual([]);
});
