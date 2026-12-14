<div align="center">

![DJ Mix: a Camelot key wheel feeding a two-wave energy curve](assets/hero.webp)

# DJ Mix

**Turn any Spotify playlist into a DJ set with DJ Mix.**

A [Spicetify](https://spicetify.app) extension that reorders a playlist the way a DJ would: smooth relative tempo (including half-time/double-time), timbre and vibe continuity, directional harmonic mixing on the Camelot wheel, and an adaptive energy arc. It uses Spotify's own Mix-mode keys, BPM, and full audio features, and lets you reorder an editable playlist in place or save the mix as a new playlist. It also adds a **Year** column with each track's release year to every playlist.

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT"></a>
  <a href="https://spicetify.app"><img src="https://img.shields.io/badge/Spicetify-extension-1DB954?style=flat-square&logo=spotify&logoColor=white" alt="Spicetify extension"></a>
  <a href="tests/"><img src="https://img.shields.io/badge/tests-Bun-22c55e?style=flat-square&logo=bun&logoColor=white" alt="tests"></a>
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?style=flat-square&logo=javascript&logoColor=black" alt="JavaScript">
</p>

</div>

## Why

DJ Mix prioritizes tempo and harmony, then weighs groove, vocals, energy and artist variety according to the playlist profile. It recommends an order and flags transitions to check by ear. Spotify controls playback.

| Rule | What DJ Mix does |
| :--- | :--- |
| **Tempo & meter first** | Uses relative pitch `%` with groove-aware `0.5×`/`2×` half-time/double-time matching, tighter deadbands for live drummers, a steep cliff above `6%`, and a penalty for `time_signature` changes (`3/4` vs `4/4`) |
| **Fluid Outro → Intro blends** | Uses Spotify `CUEPOINTS`, duration, and `Extended Mix` vs `Radio Edit` structure to avoid overlapping two singers (key-agnostic vocal clash), brickwalled wall-of-sound mud, and quantized-vs-live-drummer drift |
| **Vibe & timbre continuity** | Blends `acousticness`, `danceability`, `valence`, `instrumentalness`, `liveness`, `loudness` (avoids `>2.8 dB` shocks), and release era; quarantines unmixable spoken tracks at the end |
| **Directional Camelot mixing** | Same key, `±1` (energy-direction aware), relative `A↔B`, asymmetric diagonals, `+2` energy boost, parallel `±3` mood shifts, and `+7` semitone boosts—without sacrificing beatmatch for noisy keys |
| **Adaptive energy arc** | Composite dancefloor energy (`energy`, `danceability`, `loudness`, tempo) with a soft `±12%` corridor and capped arc penalty so transitions stay fluid across short, medium, long, or chill playlists |
| **Multi-genre pockets** | Automatically clusters eclectic playlists (e.g., hip-hop + house + DnB + live rock) into coherent tempo/groove chapters connected by bridge tracks |
| **Variety** | 5-track sliding window across **all** artists (main + features), albums, and track titles—eliminating `A → B → A → B` ping-ponging |

## How it works

```mermaid
flowchart LR
    A[Playlist menu: DJ Mix] --> B[Spotify Mix data: Key, BPM, Mixability, Vocals]
    A --> E[Cached Spotify audio features: Energy, Danceability, Valence, Acousticness, Loudness, Meter]
    B --> C[Tempo and groove grouping + local search]
    E --> C
    C --> D[Create mixed copy]
    C --> F[Confirm and reorder existing entries]
```

![DJ Mix in the playlist context menu](assets/screenshot-menu.webp)

![The new DJ Mix playlist and the done notification](assets/screenshot-result.webp)

## Year column

Every playlist gets a **Year** column before the duration: the release year Spotify has for each track. Click the **Year** header to sort your playlist by year (oldest first, click again for newest first). Spotify has no year sort for playlists, so this reorders the playlist itself; added dates stay as they were.

![The Year column in a playlist](assets/screenshot-year.webp)

## Install

### Test a local build on macOS or Linux

Disable any Marketplace copy first so two versions cannot run together. From this checkout, with Spicetify configured and Bun (or Node 22+) installed, run:

```bash
bun build.ts
cp dj-mix.js "$(dirname "$(spicetify -c)")/Extensions/dj-mix.js"
spicetify config extensions dj-mix.js
spicetify apply
```

The checked-in bundle can also be installed starting at the copy step.

### Install the published version

**Marketplace:** open Spicetify Marketplace in Spotify, search for **DJ Mix**, click Install.

**Manual, macOS and Linux:**

```bash
curl -fsSL https://raw.githubusercontent.com/smixs/dj-mix/main/dj-mix.js -o "$(dirname "$(spicetify -c)")/Extensions/dj-mix.js"
spicetify config extensions dj-mix.js
spicetify apply
```

**Manual, Windows (PowerShell):**

```powershell
iwr https://raw.githubusercontent.com/smixs/dj-mix/main/dj-mix.js -OutFile "$(Split-Path (spicetify -c))\Extensions\dj-mix.js"
spicetify config extensions dj-mix.js
spicetify apply
```

**Uninstall:** remove it in Marketplace, or run `spicetify config extensions dj-mix.js-` and `spicetify apply`, then delete `dj-mix.js` from the Extensions folder.

## Use

Right-click a playlist or open its **⋯** menu, then open **DJ Mix**.

- **Mix existing playlist** previews the opening tracks and asks for confirmation before changing the custom order for everyone. You need permission to edit items, including on collaborative playlists. Choose **Custom order** in Spotify to see the result.
- **Create mixed copy** opens a new **DJ Mix — `name`** playlist containing the supported Spotify tracks. It leaves the source alone.
- **Undo last reorder** restores the order before the last successful mix or Year sort. This option appears only on that playlist until you reload Spotify or reorder another playlist. Undo checks the current order and asks for confirmation.

Both modes show a **Before / After** comparison for key compatibility, tempo jumps over 6%, average energy changes and artist repeats. Use **Energy arc** to try Automatic, Journey, Warm-up, Peak time, Cool-down or Chill. Changing the preset reuses the loaded audio data. Confirm the preview to save or press Escape to cancel. A dash means there is insufficient data for that comparison.

Power users can also choose an explicit energy arc preset (`"auto"`, `"journey"`, `"warmup"`, `"peak"`, `"cooldown"`, `"chill"`) from DevTools via `DJMix.run(playlistUri, false, { preset: "peak" })`.

Both mix modes need at least three Spotify tracks. Missing audio features are allowed (with a warning if `>30%` fail to load). In-place mixing keeps other identifiable entries in their original slots in the finished order. If Spotify returns incomplete contents or entries without unique IDs, DJ Mix refuses to reorder.

### Tune transitions

After ordering, enable Spotify Mix on a playlist you own and choose **DJ Mix → Tune transitions**. This separate command needs a desktop client that exposes the native Mix editor. It scans Auto pairs through the last song and skips existing custom edits. Suggested changes are preselected. Compare **Hear Auto** and **Hear edit**, adjust both start times, overlap and available presets, then save only the edits you want. Free durations outside the beat grid turn beatmatching off. Spotify limits the maximum overlap.

The scan requests synchronized lyric timing from Spotify. Lines can miss backing vocals or include instrumental gaps. Missing timing leaves manual controls available without an automatic suggestion. Saving affects everyone and can stop partway through. Use **Auto** in Spotify Mix to reset individual transitions. **Undo last reorder** only restores track order.

**For shared playlists**, ask collaborators to pause edits while mixing. DJ Mix checks the order before writing and after each batch. Spotify can still accept a concurrent change between checks. If progress pauses, wait for Spotify to sync and inspect **Custom order**. Open DJ Mix and choose **Resume if unchanged** or **Restore interrupted order**. These actions require confirmation and an exact match to the last confirmed or pending order. If someone edited the list, review it before starting over. Recovery is in memory for up to five interrupted playlists and ends on reload. It cannot recover a session from an older installation.

## Filter a playlist

Right-click a playlist and open **DJ Mix → Filter playlist**. Choose estimated vibes, use **Load artist genres** to fetch genre tags, or set inclusive ranges for BPM, energy (%) and release year. A song can match any selected vibe and any selected artist genre. All active categories must match. The preview separates matches, exclusions and unclassified entries. Artist tags describe artists and may be missing or inaccurate for individual tracks.

- **New playlist** copies confirmed matches in their original order, including duplicates. Spotify records new dates and attribution on the copy. The source stays untouched.
- **Current playlist** requires edit access. Review the removal list, then confirm. DJ Mix removes only excluded rows by entry ID. Retained rows keep their order, dates and contributors. Episodes, local files and rows missing required data stay in place. Removal affects everyone and **Undo last reorder cannot restore deleted entries**. Spotify may change transitions between new neighbors.

## Seed Crawler

Right-click a track, artist or playlist and choose **Crawl playlist from this**. Combine sources with **Add to Seed Crawler tray**. With **Include seed tracks** off, the entire supplied playlist is excluded, even though up to 50 representative songs per playlist guide discovery. An incomplete source read stops the crawl.

**Tight** needs at least three audio attributes shared with an individual reference and prioritizes variety across artists and albums. **Balanced** allows broader discovery. **Deep Cuts** gives more weight to less popular tracks. When short, the crawler checks more candidates from underrepresented artists, searches up to two extra rounds and then gradually allows more tracks per artist and album. Similarity thresholds remain in effect. If the result still falls short, you can cancel before creating anything. For a partial Tight result, **Try Balanced** reruns the search with broader criteria and asks again before saving. See the [offline results and limitations](docs/audit-2026-12-13/crawler-update.md). Copies are checked for exact track order and counts before Auto Mix starts. Spotify may leave a partial copy if a write fails. The extension does not delete it.

The preview separates energy arc fit from estimated transition quality. It counts pairs with both tempo and key, pairs with both boundary cues, and tracks with vocal and mixability data. Expand **Review by ear** for proposed handoffs and reasons. Suggested transitions do not change playback settings. Spotify and Spicetify internal interfaces may vary across client versions.

## Develop

- `bun test` runs the DJ algorithm, adversarial edge-case, and mocked playlist test suites including Seed Crawler and adapter regressions. See the [offline evaluation notes](docs/audit-2026-12-13/review.md).
- `bun build.ts` (or `node build.ts`) bundles `src/` into `dj-mix.js`.
- Marketplace loads extensions through jsDelivr, which caches `@main` for up to 12 hours: after a push run `bun run purge`.
- Full mathematical details of the scoring and optimizer: [docs/how-it-works.md](docs/how-it-works.md).

## Credits

Built on [Spicetify](https://github.com/spicetify/cli). Inspired by [Sort-Play](https://github.com/hoeci/sort-play). MIT. Copyright 2026 Sergey Shima.
