# How DJ Mix orders a playlist

## Data pipeline

- **Mix extensions (`trackExtensions: [28, 218, 219, 222]`)**: DJ Mix requests `CUEPOINTS` (`28`, providing `best_fade_in` / `best_fade_out`), `VOCAL_ACTIVITY` (`218`), `MIXABILITY` (`219`), and `AUDIO_ATTRIBUTES_V2` (`222`) from `PlaylistAPI` (falling back to `[222]` if a client rejects the extra extensions).
- **Full Spotify audio features + local cache**: DJ Mix fetches Spotify's internal `audio-attributes/v1/audio-features/{id}` endpoint with concurrency capped at `5`, `Retry-After` exponential backoff on HTTP `429`, and persistent **IndexedDB caching** (`dj-mix-audio-cache`, with an in-memory fallback). It extracts `energy`, `danceability`, `valence`, `acousticness`, `instrumentalness`, `speechiness`, `loudness`, `liveness`, `time_signature`, `durationMs`, release `year`, `album`, and all `artistIds`.
- **No silent degradation**: If audio features fail to load for more than 30% of tracks, DJ Mix shows a warning toast. Tracks with missing energy stay `null` (they are never forced to `0.5`), and keys are tagged with `keySource` (`"v2"` vs `"v1"`) so cross-engine comparisons are damped.

## Priority hierarchy & fluid transition scoring

DJ Mix models how Spotify Mix actually overlaps two tracks (`Outro → Intro`) instead of only comparing global track averages. It precomputes an asymmetric `Float32Array` transition matrix $W[u, v]$ with a **dual-mode cost** (`min(blend, handoff)`) so the optimizer prefers silky, uncluttered blends and cleanly separates tracks that would otherwise clash when overlapped:

| Component | Weight | How it works |
| :--- | :--- | :--- |
| **Tempo & Meter** (`bpmCost`) | `1.50` | Relative pitch difference across $\{0.5\times, 1\times, 2\times\}$ with groove-aware half-time gating (`+0.22` for compatible families like urban/DnB, `+0.85` to stop a 70 BPM acoustic ballad from folding into 140 BPM techno). `0` cost inside the deadband (`±2%`, tightened to `±0.7%` for live drummers), steep convex wall above `6%` (capped at `6.0`), `+0.12` drag penalty on awkward `-2%..-8%` slowdowns, and `+2.5` for `time_signature` mismatches (`3/4` vs `4/4`). Missing/invalid tempos cost `5.0 + meter`, preserving the triangle inequality so unknown tempos never undercut direct jumps. |
| **Boundary Vocal Clash** (`vocalClashCost`) | `1.00` (`0.25` handoff) | **Key-agnostic**: two overlapping vocalists clash in the 1–4 kHz range *even in the exact same key*. Estimates boundary vocal density from `VOCAL_ACTIVITY` (or `instrumentalness`/`speechiness`) scaled by the track's **structural runway prior** (`runwayPrior`: cuepoints `best_fade_in`/`best_fade_out`, duration, and `Extended Mix`/`Club Mix` vs `Radio Edit` title heuristics). Amplified up to `1.5×` when keys also clash. |
| **Wall-of-Sound Density Mud** (`densityMudCost`) | `1.00` (`0.20` handoff) | Penalizes overlapping two brickwalled, high-energy, non-instrumental tracks at their boundaries (`joint > 1.28`), while relieving asymmetric handoffs (dense outro → stripped/extended intro). |
| **Rhythmic Family & Drift** (`rhythmCost`) | `1.10` (`0.65` handoff) | Estimates beatgrid stability `gridStability` (`danceability`, `1 - acousticness`, `1 - liveness`, era) and coarse `grooveFamily` (`club_quantized`, `pop_club`, `urban_rhythmic`, `bass_fast`, `live_organic`, `beatless`) to prevent quantized 4-on-the-floor beats from flamming against live drummers or mismatched syncopation. |
| **Vibe, Timbre & Loudness** (`vibeCost`) | `1.15` | Weighted continuity over `acousticness` (`1.2`), `danceability` (`1.0`), `valence` (`0.85`), `instrumentalness` (`0.55`), `liveness` (`0.5`), loudness shocks over `2.8 dB` (`0.20/dB`), and release-year proximity (`0.25 × min(1, |Δyear|/25)`). |
| **Directional Camelot Key** (`keyCost`) | `1.00` (`0.75` handoff) | `0.00` same key; `0.10` relative major/minor (`A↔B`) or `±1` (energy-direction aware); `0.25` smooth asymmetric diagonal (`8A→9B`, `8B→7A`); `0.30` `+2` energy boost; `0.40` parallel major/minor (`8A→11B`); `0.42` secondary diagonal; `0.48` `-2` drop; `0.52` `+7/-5` Jaws semitone boost; `1.20` dissonant clash. Missing keys obey the triangle inequality (`0.70` / `1.00`). |
| **Composite Energy & Capped Arc** (`dancefloorEnergy`, `target`) | Adaptive (`cap 0.95`) | Combines `0.45·energy + 0.25·danceability + 0.15·loudness_norm + 0.15·bpm_norm`. Uses a **soft ±12% deadband** and caps per-position arc penalty at `0.95` so the macro curve never forces a muddy or clashing transition just to chase a target point. |
| **Windowed Variety** (`R`) | `1/d` over 5 tracks | Sliding window of up to `5` tracks checking **all** artist IDs (main + featured), base title, and album with `1/d` decay—eliminating `A → B → A → B` ping-ponging, back-to-back features, and album clumping. |
| **Unmixable Quarantine** | Boundary | Tracks flagged `mixable: false` (extension `219`) or spoken-word (`speechiness > 0.66`) stay in their original relative order at the end of the supported tracks and are excluded from every optimization stage. |

### Adaptive energy arcs

Instead of forcing one fixed two-wave curve onto every playlist, `target(x, n, preset)` adapts to playlist length and energy spread (and supports explicit presets `auto`, `journey`, `warmup`, `peak`, `cooldown`, `chill` via `window.DJMix.run(uri, existing, { preset })`):

- **Short (`n ≤ 12`)**: Single clean build peaking around `72%`, resolving with a real cooldown.
- **Medium (`13 ≤ n ≤ 60`)**: Classic two-wave club journey (calm opener `~0.18` → Wave 1 `~0.56` → dip `~0.36` → Wave 2 `~0.92` → real cooldown `~0.30`).
- **Long (`n > 60`)**: Periodic ~32-track wave cycles so long playlists stay engaging instead of dragging through hours of low energy.
- **Homogeneous / Chill ($\sigma_E < 0.06$)**: Automatically switches to a gentle steady band so transitions take full priority.

## Optimization engine

The optimizer reuses one buffer for its three dense tables. Each section has at most 512 songs, so the tables take at most 3 MiB per mix. For larger sets, songs with known energy are assigned to sections according to their rank and the global target curve. Songs without energy are grouped by folded tempo. Each section scores its incoming transition from the previous section. This bounds memory at the cost of limiting swaps across section boundaries. The final comparison still covers the entire ordered track sequence.

1. **Multi-genre pocket chaptering (`clusterPockets`)**: When a playlist spans multiple tempo or timbral worlds (octave-folded BPM IQR `≥ 14%` or `acousticness` std-dev `≥ 0.28`), deterministic `k-means++` groups tracks into `2–5` coherent pockets ordered by median energy, selecting the smoothest bridge entry track between pockets.
2. **HAM-2 warm start (`ham2`)**: Each pocket is initialized with Bittner et al.'s bi-directional greedy Hamiltonian path (Spotify Research, ISMIR 2017) instead of a naive energy sort.
3. **Adaptive Ben-Ameur temperature calibration**: Samples 600 random moves to compute playlist-specific $T_0$ ($\chi_0 \approx 80\%$ acceptance) and $T_{\text{end}}$ ($\chi_{\text{end}} \approx 0.5\%$), eliminating premature freezing or wasted random walks.
4. **Multi-operator Simulated Annealing**: Uses deterministic `mulberry32` PRNG with scaled iterations (`40k–220k`, yielding every `15k` steps) across four TSP/sequencing operators:
   - **Or-opt** (`45%`): relocates intact blocks of `1–4` tracks (moving whole mini-sets).
   - **2-opt** (`35%`): reverses segments up to length 20 to uncross bad edges.
   - **Global swap** (`15%`) and **adjacent micro-swap** (`5%`).
5. **Deterministic local polish**: Finishes with up to 3 candidate-guided passes (top 20 nearest neighbors per track) of adjacent swaps, short 2-opt reversals, and Or-opt relocations until no easy improvement remains. Typically completes in `< 30 ms` for 50 tracks and `~125 ms` for 200 tracks.

## Output & safe in-place editing

Both modes pass the same supported tracks to the optimizer. Duplicate URIs share an audio lookup but keep separate indexes. The copy path creates `DJ Mix — <name>` and adds the ordered track URIs in batches of 500.

For an existing playlist, DJ Mix reads metadata and custom order together with `PlaylistAPI.getPlaylist`. It requires `canEditItems`, a loaded playlist, matching lengths, and unique entry UIDs (up to 10,000 entries, rejecting truncation). Supported tracks go back into track slots around episodes and other unsupported entries.

Both modes preview the first three tracks. Changing the energy arc recalculates the order using the same loaded features. Applying is disabled during recalculation. Comparison metrics use only supported tracks and exclude pairs missing the required data. Compatible keys is the share of measured transitions on the Camelot wheel. Tempo jumps counts transitions over 6% after half/double-time matching. Average energy change is the mean absolute difference in composite energy, expressed as a percentage of the full scale. Artist repeats counts tracks sharing an artist with either of the two preceding tracks. A dash means there were no measurable pairs.

After confirmation, the in-place path validates the UID/URI permutation and re-reads the playlist before any move. It then plans radix-sorted run moves in batches of up to 500 entries using only `PlaylistAPI.move` and verifies every batch against Spotify's live state. Undo and the Year column share the same per-playlist lock and verification checks; only the last successful reorder is retained in memory for undo.

## Verification

`bun test` runs:
- **`tests/core.test.js`**: Camelot mapping, directional/advanced modulations, half/double-time & convex percentage BPM, tempo-over-key hierarchy, null-metadata wormhole immunity, timbre/meter/loudness/vocal clash separation, anti-ping-pong artist/feature spacing, multi-genre pocket chaptering, adaptive energy arcs, missing-energy handling, unmixable quarantine, determinism, and 200-track performance.
- **`tests/playlist.test.js`**: Mocked Spicetify client testing confirmation UI (`src/ui.js`), feature extraction & memory caching, `>30%` fetch-failure warnings, concurrent-edit rejection, batch verification, undo safety, and Year sorting.
