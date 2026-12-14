# Changelog

## Unreleased

- Add a filter preview for estimated vibes, artist genres, tempo, energy and release year. Copy matches or remove verified exclusions by entry ID.
- Search beyond crowded artist and album results before easing repeat limits. Check additional album pages and show when extra rounds or repeats were needed.

- Check vocal clashes through the final pair and add optional native Mix timing, preset, preview and verified save controls.

- Scale proposed overlaps to both cue windows. Flag uncertain handoffs in the review panel, skip episode gaps and retain vocal risk for unapplied cuts.
- Rotate release searches across artists, keep Tight close to individual references and avoid backfilling extreme mismatches based on pool size.
- Report selected audio coverage and [evaluate discovery by new artists](docs/audit-2026-12-13/review.md).

- Verify timed-out moves by reading back the expected entries without replaying the move.
- Restore low pitch costs for exact compatible double-time matches. Keep unknown mixability unset.
- Spread discovery across long seed playlists, request v2 playlist attributes with fallback, exclude unresolved seed URIs and protect every source playlist when creating results.
- Add [held-out playlist benchmarks](docs/audit-2026-12-13/follow-up.md) and compare incremental optimizer costs with full recomputation.

- Pause on unknown playlist edits. Retry reads of previously verified orders and allow guarded resume or restoration during the same session.
- Check every copied URI and duplicate before reporting success or running Auto Mix. Report post-creation errors separately.
- Use global energy targets for explicit arcs, rank equal energies together, and withhold beatmatching advice without measured tempo.
- Tight now enforces comparable audio and diversity limits. Seed exclusion covers whole playlists. Repeated sightings of one recording no longer strengthen artist relationships.
- Handle grouped credits, availability flags and rate limits. Show audio and credit coverage and ask before creating short results.

- **Fluid Transition Engine v3 (`src/core.js`, `src/playlist.js`, `src/extension.js`)**:
  - Added Spotify `CUEPOINTS` (`28`) alongside `VOCAL_ACTIVITY` (`218`), `MIXABILITY` (`219`), and `AUDIO_ATTRIBUTES_V2` (`222`), plus `durationMs` and `Extended Mix` / `Club Mix` vs `Radio Edit` structural runway priors (`runwayPrior`) to model actual `Outro → Intro` overlap room.
  - Added key-agnostic boundary `vocalClashCost` (two singers clash even in the same key), `densityMudCost` (penalizes brickwalled wall-of-sound overlaps while relieving dense→stripped handoffs), and `grooveFamily`/`gridStability`/`rhythmCost` (prevents quantized beats from flamming against live drummers or incompatible half-time folds).
  - Introduced dual-mode `transitionCost` (`min(blend, handoff)`), capped per-position `arcMat` at `0.95` so the macro arc never forces a muddy transition, upgraded `clusterPockets` to non-folded tempo + groove stability, and added `fluidityScore` (0–100) to diagnostics, preview comparison, and completion toasts.
  - Calibrated `bpmCost` directly to Spotify Mix's pitch-lock engine (`≤4%` transparent zone, `4–6%` audible, `6–10%` strained, `>10%` fallback cliff), flagged pre-mixed `(Mixed)` compilation tracks with low runway, fixed `artistPairs` counting in `check()`, and added a per-transition Spotify Mix advisor (`suggestSpotifyTransition` / `analyzeTransitions` + `DJMix.lastPlan`) showing recommended native presets (`Blend`, `Rise`, `Wave`, `Melt`, `Fade`, `Slam`, `Smooth Crossfade`) and bar counts (`2/4/8/16b`) in the preview modal.
- **Vibe DNA & Genre-Adaptive Auto-Presets (`src/core.js`, `src/ui.js`, `src/extension.js`)**:
  - Added a zero-dependency probabilistic 10-archetype vibe classifier (`classifyTrackVibe`) and playlist-level analytics (`analyzePlaylist` + `DJMix.lastDNA`) computing soft vibe distribution, normalized entropy, open-format divergence, BPM IQR, Russell mood quadrant, and friction flags.
  - Auto-selects both the energy arc (`chill`, `peak`, `warmup`, `cooldown`, `journey`) and genre-adaptive transition weights (`club_blend`, `groove_cut`, `chill_acoustic`, `open_format`, `pop_vocal`) when using Automatic mode, and displays a compact **Vibe DNA** summary card in the preview modal.
- Added an energy arc selector and before/after comparison to both mix previews. Restored progress feedback for analysis, sequencing and copy creation.
- Kept unmixable tracks strictly at the end, partitioned huge playlists (`>450` tracks) into bounded arc-aligned sections, and enforced BPM triangle inequality so missing tempos cannot undercut tempo/meter jumps.

- **Major DJ sequencing overhaul (`src/core.js`, `src/extension.js`)**:
  - Replaced flat BPM penalty with octave-folded relative pitch `%` (`0.5×`/`1×`/`2×` half-time/double-time matching), convex cliff above `6%`, `time_signature` protection, and tempo-over-key priority.
  - Added directional and advanced Camelot transitions (`+1`/`-1` energy-aware, asymmetric diagonals, `+2` energy boost, parallel `±3` mood shifts, `+7` semitone boost), melodic/speechiness scaling, and `v2`/`v1` cross-engine damping.
  - Eliminated null-BPM and null-key "wormhole" exploits and stopped poisoning missing energy values to `0.5`.
  - Added full vibe/timbre continuity (`acousticness`, `danceability`, `valence`, `instrumentalness`, `liveness`, `loudness` shocks, vocal clash, release era), composite dancefloor energy, and `VOCAL_ACTIVITY` / `MIXABILITY` (`[218, 219, 222]`) support with unmixable track quarantine.
  - Added adaptive energy arcs (length-scaled, real cooldown, variance-scaled, soft `±12%` deadband, and arc presets), 5-track windowed anti-ping-pong artist/feature/album variety, multi-genre pocket chaptering (`k-means++` + `HAM-2`), and multi-operator Simulated Annealing (Or-opt + 2-opt + Ben-Ameur calibration + deterministic candidate polish).
  - Added IndexedDB audio-features caching, concurrency cap (`5`), `Retry-After` backoff on HTTP 429, and visible warnings when `>30%` of audio features fail.
- Choose between mixing an editable playlist in place and creating a mixed copy. In-place mixing and Year sorting now share confirmation UI (`src/ui.js`), permission and order checks, and one session undo. Fixed `build.ts` to include `src/ui.js` in `dj-mix.js`.

## 1.2.0 — 2026-10-04

- Click the "Year" header to sort your playlist by release year: first click oldest first, second click newest first. Spotify has no year sort for playlists, so DJ Mix reorders the playlist itself, one block per year; added dates and the order inside each year are kept. The view switches to Custom order. Only playlists you can edit.

## 1.1.2 — 2026-10-04

- Year column stays in its place in Mix-mode playlists: when Spotify re-renders a row and inserts its cells after the year cell, the year cell moves back right before the duration.

## 1.1.1 — 2026-10-04

- Year column no longer jitters: the column layout is a stylesheet rule that survives Spotify re-rendering rows, and missing cells are restored before the next frame is painted.

## 1.1.0 — 2026-10-04

- "Year" column in every playlist: the release year of each track, right before the duration. Tracks from Spotify's "Recommended" block under a playlist have no year, because they are not in the playlist.

## 1.0.0 — 2026-10-04

- "DJ Mix" in the playlist context menu.
- Key and BPM from Spotify's own Mix data (the same Camelot keys Spotify shows), energy from Spotify audio features.
- Ordering: Camelot-wheel transitions, a two-wave energy arc, BPM steps of 2 or less, no two versions of one track side by side, no artist twice in a row.
- Result saved as a new playlist "DJ Mix — <name>"; the original is never changed.
