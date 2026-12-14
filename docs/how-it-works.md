# How DJ Mix orders a playlist

## Data pipeline

- **Mix extensions (`trackExtensions: [28, 218, 219, 222]`)**: DJ Mix requests `CUEPOINTS` (`28`, providing `best_fade_in` / `best_fade_out`), `VOCAL_ACTIVITY` (`218`), `MIXABILITY` (`219`), and `AUDIO_ATTRIBUTES_V2` (`222`) from `PlaylistAPI` (falling back to `[222]` if a client rejects the extra extensions).
- **Full Spotify audio features + local cache**: DJ Mix fetches Spotify's internal `audio-attributes/v1/audio-features/{id}` endpoint with concurrency capped at `4` per request group, `Retry-After` exponential backoff on HTTP `429`, and persistent **IndexedDB caching** (`dj-mix-audio-cache`, with an in-memory fallback). It extracts `energy`, `danceability`, `valence`, `acousticness`, `instrumentalness`, `speechiness`, `loudness`, `liveness`, `time_signature`, `durationMs`, release `year`, `album`, and all `artistIds`.
- **No silent degradation**: For five or more unique tracks, if audio features fail to load for more than 30% of them, DJ Mix shows a warning toast. Tracks with missing energy stay `null` (they are never forced to `0.5`), and keys are tagged with `keySource` (`"v2"` vs `"v1"`) so cross-engine comparisons are damped.

## Ordering and transition advice

[The core](../src/core.js) estimates the cost of placing one track after another. The direction matters because the first track contributes its ending and the second its opening. Spotify does not expose its full playback logic here. All weights, thresholds and proposed durations are local heuristics.

For the balanced profile, tempo has weight 2.35, Camelot harmony 1.90, rhythm 0.55, vocal risk 0.42, timbre 0.38, density 0.35 and phrasing 0.30. Other profiles use the weights in `PROFILE_WEIGHTS`. Additional terms penalize abrupt energy changes, large tempo jumps and repeated artists, tracks or albums. The order can change when new features become available.

- The tempo comparison checks the recorded BPM and half or double tempo. Compatible exact 2:1 matches have a small cost of 0.25. Missing tempo costs 6.3 and a known meter mismatch adds 2.5. The preview flags half-time changes for listening.
- The basic Camelot metric counts the same key, relative major/minor or either adjacent number with the same letter. The optimizer also considers directional modulations. Review these by ear before a sustained overlap.
- For a known cue window, estimated bars equal seconds times local BPM divided by 60 and beats per bar. Four beats are assumed when the meter is missing. Either side can shorten the suggestion. Below two bars the suggestion is a cut. These markers cannot identify a downbeat or prove a vocal-free phrase. The score keeps some overlap risk even if the suggested cut would avoid it.
- Energy combines available energy, danceability, normalized loudness and folded tempo with weights 0.45, 0.25, 0.15 and 0.15. Tempo alone gives no energy estimate. Equal measurements share a rank. Warm-up, peak, journey, cool-down and chill presets shape the target rank over the set.
- The optimizer uses multiple starts, late acceptance hill climbing and local moves. Long playlists use sections of up to 450 tracks, boundary refinement and overlapping windows. Unmixable and high-speech tracks go at the end in their original relative order.

A backward pass tries swaps within 16 positions to remove likely vocal clashes without introducing new ones. Opening and closing energy sections keep their members. The final partial window is included in long-set scoring.

### Native transition editor

[The timing planner](../src/transitions.js) compares synchronized lyric intervals on the same playback clock, adjusting for track B speed. It pads lines by 250 ms and requires at least 350 ms less shared vocal time to suggest an edit. Beatmatched searches move by whole bars. Free fades test shorter overlaps and line boundaries. Early exits and late entries cost extra. This estimates vocal activity without measuring the audio or simulating effects.

Saving is sequential. Each edit checks the pair by occurrence, existing custom settings and neighboring overlaps, then verifies the saved timing, preset ID and pair order. A failed check stops further writes. Previously saved edits remain.

## Discovery

The crawler explores tracks, artists, releases, labels, collaborators and credits. It ranks candidates by graph proximity, audio and diversity. The release queue favors first releases from new neighbors before older pending albums. Base scan budgets are 10, 8 and then 5, counting empty responses. When neighbors take slots, up to three more releases can come from seed artists. Two optional extra rounds can each scan up to eight additional releases and check up to 18 related artists for large requests.

The crawler measures a shortlist before following credits and discounts incomplete audio profiles. If the first selection falls short after diversity limits, it checks another window favoring underrepresented artists. Only after exhausting the search budget does it gradually allow more repeats from eligible artists and albums. [Offline results](audit-2026-12-13/crawler-update.md) show the tradeoff between precision and artist variety.

Tight requires at least three shared audio fields with a single seed and a nearest-reference score of at least 0.80. Balanced and Deep Cuts reject known mismatches against both the cluster and individual references. With inadequate audio they can rely on graph evidence. The displayed audio coverage counts selected tracks with three or more audio fields, excluding year.

## Output & safe in-place editing

Both modes pass the same supported tracks to the optimizer. Duplicate URIs share an audio lookup but keep separate indexes. The copy path creates `DJ Mix — <name>` and adds the ordered track URIs in batches of 100 and verifies the full URI sequence.

For an existing playlist, DJ Mix reads metadata and custom order together with `PlaylistAPI.getPlaylist`. It requires `canEditItems`, a loaded playlist, matching lengths, and unique entry UIDs (up to 10,000 entries, rejecting truncation). Supported tracks go back into track slots around episodes and other unsupported entries.

Both modes preview the first three tracks. Changing the energy arc recalculates the order using the same loaded features. Applying is disabled during recalculation. Comparison metrics use only supported tracks and exclude pairs missing the required data. Manual advice skips preserved gaps such as episodes. Tempo jumps counts transitions over 6% after half/double-time matching. Average energy change is the mean absolute difference in composite energy, expressed as a percentage of the full scale. Artist repeats counts tracks sharing an artist with either of the two preceding tracks. A dash means there were no measurable pairs.

After confirmation, the in-place path validates the UID/URI permutation and re-reads the playlist before any move. It then plans radix-sorted run moves in batches of up to 500 entries using only `PlaylistAPI.move` and verifies every batch against Spotify's live state. Undo and the Year column share the same per-playlist lock and verification checks; only the last successful reorder is retained in memory for undo.

## Verification

Run `bun test` for all suites, including crawler and optimizer regressions. See [verification notes](audit-2026-12-13/review.md).
- **`tests/core.test.js`**: Camelot mapping, directional/advanced modulations, half/double-time & convex percentage BPM, tempo-over-key hierarchy, null-metadata wormhole immunity, timbre/meter/loudness/vocal clash separation, anti-ping-pong artist/feature spacing, multi-genre pocket chaptering, adaptive energy arcs, missing-energy handling, unmixable quarantine, determinism, and 200-track performance.
- **`tests/playlist.test.js`**: Mocked Spicetify client testing confirmation UI (`src/ui.js`), feature extraction & memory caching, `>30%` fetch-failure warnings, concurrent-edit rejection, batch verification, undo safety, and Year sorting.
