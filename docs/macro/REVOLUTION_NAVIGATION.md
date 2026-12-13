# Revolution setup and hive/field navigation investigation

Inspected on 2026-11-30. This is static analysis and a porting plan, not a claim that Sentra has automatic field navigation. No reference executable, macro, game input, clipboard action or permission request was run. No opaque resource was decrypted or unpacked. Only this report was added by this investigation.

Update, 2026-12-02: the later independent [Natro-backed navigation integration](AUTONOMOUS_ROUTE_SOURCES.md) and its [code/build results](PARITY_TEST_RESULTS.md#autonomous-navigation-checkpoint--2026-12-02) supersede this report's statements about Sentra's implementation status. They do not resolve the current Revolution route format or establish gameplay parity. The investigation below remains the November 30 evidence record.

## Evidence boundaries

Three different references must stay separate:

| Reference                                                                            | What it establishes                                                                                               | What it does not establish                                                                    |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Public Go module `github.com/nosyliam/revolution@v0.0.0-20250120031029-3f890744b55a` | Readable January 2025 movement, hive/cannon routines, Lua loader and recovery source                              | The installed 0.9d implementation, a complete field-route catalog, or observed gameplay       |
| Installed macOS 0.9d-hotfix2 / build 90402                                           | Matching executable identity, bounded REA metadata/string observations and previously recorded resource inventory | Current route bodies, route choice, field coverage, visual thresholds or successful execution |
| Official documentation, retrieved 2026-11-30                                         | The vendor's currently documented setup, movement and routing controls                                            | Version-matched binary implementation or results observed on this machine                     |

The source module is commit `3f890744b55a46a50a62294bd9dd2454818ef9b3`; its `LICENSE.md` declares GNU GPL v3. The previously retained module-archive SHA-256 is `767f6bffd75f84ce774a4b6e484d9f5fd348b6d6f7255bcda25718f0ccdb5bdb`. Selected extracted-file hashes were freshly computed below. This report does not import any reference code, Lua body, model or bitmap into Sentra.

Primary source delivery is the [cached Go module archive](https://proxy.golang.org/github.com/nosyliam/revolution/@v/v0.0.0-20250120031029-3f890744b55a.zip); file references below are archive-relative. At this pass's bounded current-repository check, the old `nosyliam/revolution` GitHub page returned 404. The public [revolution-macro repository](https://github.com/nosyliam/revolution-macro) presents distribution folders (`appcast`, `datasets`, `dependencies`, `images`, `models`, `versions`) and a manifest, not complete current application source. `RevolutionMobile` showed documentation/issues with one commit. No broader source-availability conclusion follows from those selected repositories.

## Actual setup evidence

The current first-gather guide asks for one field, the owned sprinkler type and the character's **unbuffed** in-game movespeed. It describes a normal trip as hive → field → gathering → hive conversion. That is a documented workflow, not an observed run in this investigation. [First gathering session](https://revolutionmacro.com/docs/getting-started/first-gathering-session/)

Current documentation separates these account-specific settings from shared presets: movespeed, sprinkler type and private-server destination should survive a preset import. The old 2025 source instead nests player speed in preset `Settings`; this is a concrete version difference. [Preset migration guide](https://revolutionmacro.com/docs/getting-started/migrating-presets/)

The documented Game controls relevant to a later navigator are:

| Group    | Documented controls and defaults                                                                                                 |
| -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| Join     | Preferred hive 1, range 1–6; Detect claiming with Check as an alternative; optional private destination; public fallback enabled |
| Movement | Measured unbuffed speed; 50 ms key delay; automatic camera sensitivity                                                           |
| Routing  | High alignment off, forced on at ≤30 FPS; cannon avoidance off; alignment allowance 0 studs; reset penalty 1×; five task retries |

These are documentation facts, not settings supported by Sentra merely because they appear here. [Game settings](https://revolutionmacro.com/docs/settings/general-game-macro/)

The macOS install guide describes Accessibility and capture authorization plus capture/display options. Those are prerequisites rather than map coordinates or a route calibration procedure. No settings from that guide were changed here. [macOS installation](https://revolutionmacro.com/docs/getting-started/install-macos/)

In the bounded 2025 source inspection, `app.go` loads configuration/state/account metadata and starts the pattern loader; `NewConfig` creates a Default preset/window entry if missing. The frontend `Game.tsx` provides a movespeed input. Searches for onboarding/setup/wizard/first-run UI in `frontend/src`, together with those startup paths, did not identify a setup wizard. This does not prove that the installed 0.9d build lacks one.

There is a source default mismatch: `PlayerSettings.MoveSpeed` defaults to **24**, while `Game.tsx` requests a fallback of **16**. Neither is evidence for the user's speed. A Sentra first-use setup should ask for the actual stat instead of choosing one of these numbers as a recovered default. Old settings (`pkg/config/settings.go:45`), old input (`frontend/src/pages/settings/Game.tsx:10`)

## What the public source actually routes

The public tree contains nine Lua files under `patterns`, only one in `patterns/edges`. It is not a complete hive-to-all-fields graph. Its main routine is centered on VicHop; a normal main-loop claim/cannon block is commented out. The reachable `KillVic` routine explicitly invokes hive claiming, then cannon travel, then chooses one of five named Vic scripts: Pepper, Mountain, Spider, Cactus or Rose. A field-name enum alone is not a route implementation. Main routine (`macro/routines/main.go`), Vic dispatch (`macro/routines/vichop/kill_vic.go:19`)

The source-supported pipeline is:

1. **Client/capture preparation.** `OpenRoblox` opens or hops the client, fixes its window, starts capture, checks loading/disconnect/blocked-server images, and derives honey, base-UI and hotbar image origins. Retries and fallback decisions precede navigation. These are screen-space anchors, not world coordinates.
2. **Claim a hive.** `ClaimHive` walks toward hive UI prompts, begins around slot 3, searches laterally, distinguishes claim/trade prompts, presses E and saves `counters.claimedHive`. Failure redirects toward client reopening. Several searches are `Forever` loops; a robust port must add explicit deadlines rather than assume this source guarantees bounded recovery.
3. **Reach the cannon.** `GotoCannon` combines a 12-stud approach, repeated 37-stud lateral segments based on the saved hive counter, jumps/glider-like key timing and an E-prompt image check. Its prompt loop is bounded at 500 × 10 ms, followed by reset/restart on failure. Those distances require the original anchor and camera assumptions; they are not universal coordinates.
4. **Execute a destination script.** The Vic scripts mix `Walk` distances with fixed sleeps, held keys, jumps and camera operations. `vic_path.lua` adds named detector checkpoints, nudges and different alignment levels. This is authored travel with feedback at selected checkpoints, not proof of arbitrary map localization.

Sources: client preparation (`macro/routines/open_roblox.go`), claim (`macro/routines/hive/claim_hive.go`), cannon (`macro/routines/hive/goto_cannon.go`), checkpoint example (`patterns/misc/vic_path.lua`).

The sole `patterns/edges/hive-cannon.lua` contains only a name and a `hiveSlot` query; it has no movement body. Its `QueryStateNumber` call also differs from the executor's registered `QueryState` function, while the actual saved counter is `counters.claimedHive`. The substantive source example to study is the Go routine, not this incomplete edge stub.

## Distance, camera and recovery semantics

`walk.go` computes hold time as `remaining distance / current speed`. On a detected speed change it subtracts estimated distance already travelled and recomputes the remaining duration. A pause releases the movement key, waits for resume, re-presses it and excludes the paused interval from estimated progress. This remains dead reckoning: it does not measure the character's world displacement. Walking (`pkg/movement/walk.go:37`)

The old buff detector starts from configured base speed, adds bear/coconut bonuses and applies Haste, Haste+, Oil and Smoothie modifiers. Screen tiles/digits supply those inputs; six repeated confirmations are required for a changed buff set. Copying its speed equation without a validated detector would invent observations. Sentra's supplied-speed compiler is a different, currently explicit approximation. Buff speed (`pkg/movement/buff_detection.go:41`)

The Lua format is source text plus top-level metadata calls. `PatternMetadata` includes dimensions, rotation/mirroring, shift lock, return method, drift compensation, gather marker and version/update controls. The loader extracts metadata, compiles through GopherLua and watches local files; it may replace older auto-updatable patterns with embedded versions. This older loader manages `patterns/misc` and `patterns/edges`; current documentation separately describes a `Patterns/gather` directory. They are different formats/layout generations.

Runtime functions include distance walking, overlapping walks, sleeps, key input, camera operations, settings/state queries and named checkpoints. Old `WalkAlign` adds eight studs in High alignment. `Checkpoint` calls a walking function, checks a named detector, optionally nudges and raises a retryable error after bounded attempts. The executor can reset/retry such failures; default pattern retry count is three, distinct from today's documented task retry setting.

`InputManager` tracks yaw/pitch/zoom internally and issues incremental camera key taps. Its reset sets an assumed baseline; `ResetCharacter` sends a menu sequence, waits seven seconds and has a TODO for spawn detection. Alignment detection additionally needs external detector data, camera settings and a frame; source structs describe BSON bitmap/color/feature descriptors. This pass did not decode any dataset. A camera variable or elapsed reset delay is not visual confirmation of a spawn or hive anchor.

Current troubleshooting documentation also separates travel failures from gather geometry: it identifies movespeed, field size/position/tilt, fast Pine return, walk-return choice and alignment as different causes. This supports distinct travel and gather phases; it does not recover the current routing algorithm. [Recovery guide](https://revolutionmacro.com/docs/troubleshooting/macro-resets-or-stuck/)

## Installed 0.9d evidence and remaining unknowns

The installed universal executable freshly hashes to `d10f602846d8b700fab35ea1eb316f0e0f5c23c8d3a488f124c312cb6207f25c`. The prior ARM64 slice is offset 75,825,152, length 68,245,072, SHA-256 `bc2a55eb5855629897f2ddaf417705b94605cade2e3f5bda52d8a70a9b975303`.

REA parent `ev_297a8d2426f22cf79a28652c6f0ea8438f31a15101c3c78bfaafd16e766a3383` expands the static-header scan to 25,541 retained candidates within its limits. Strings longer than 4,096 bytes and compiler-inlined/stack-built strings remain excluded. No main module or reliable compiler version was decoded. A fuller scan does not establish runtime reachability or navigation coverage.

Selected static string observations, with offsets in the original universal file:

| String                 | File offset | Bytes |
| ---------------------- | ----------: | ----: |
| `MoveSpeed`            |   103956273 |     9 |
| `hive-respawn`         |   104004000 |    12 |
| `hive-side-check`      |   104047110 |    15 |
| `claim-hive-fast`      |   104048895 |    15 |
| `routing.failures`     |   104061375 |    16 |
| `detect_red_cannon`    |   104078359 |    17 |
| `ClaimDurationSeconds` |   104118623 |    20 |
| `goto-cannon-failures` |   104125363 |    20 |

These support names for future focused investigation only. They do not prove dispatch order, a fast-claim algorithm, routing graph weights, successful recognition or field-specific paths.

The installed opaque `Patterns/patterns.bin` was previously inventoried as 174,147 bytes, SHA-256 `9ba1b67fa8f31b61049626914db1bb9df1cc41142af6c1f92136b4568ed0bd4b`; its format and contents remain unresolved. Plaintext gather-pattern availability is not evidence that the built-in travel library has been recovered. See the [earlier script report](../../native/macro/research/revolution-script-compatibility.md).

Retained evidence:

- Previous Go parent: `ev_41cb99752843341a6890702ed6db656de0a5972ed65a921216a4408217284742`; this pass's target-free projection: `ev_2b8e2e5bfbc9893a0fe9c74f23e7c7cb6021698688c53731612f86aea8deb2d3`, view SHA-256 `e20ada798b089cbff659e17580d0cd1d5574f1b6c8a63e8fb0c3b8c06bf27676`.
- Prior pattern inventory: `ev_71a7f53ef8a2658dde17535e980b19dddf95b8feeff5d26e589a1dec430792d5`; prior version plist: `ev_ee8f1862679c9d6afe0d6cb3aa141ca6a3538b1f54cd7a22babc7084468309ef`.
- Open routing unknown: `unk_25362f50c0ee2cc6a616883e79107b178a3e0d6a8bec394d8e67af4f08f3a005`, revision 1. Exact current entry/exit routes and visual recovery remain unverified. Larger-literal probes that reached their scan guard remain limitations, not recovered source. No successful current Hopper pseudocode is claimed.
- Working checkpoint `/tmp/sentra-revolution-navigation-evidence-2026-11-30.json`: 19 records and one unknown, SHA-256 `85a65cda803f4a88649bbeee8a092ed77e8f625dae2e3848a41988db68d4f336` at inspection time. A later parent export may supersede this file hash.
- Selected-hit file `/tmp/sentra-revolution-navigation-string-hits.json`: 78 hits, SHA-256 `a9e7600b98549f14da3b187906c22571278ff31eaf61696d2ed766619bbb071e`.

## Minimal safe Sentra scope

These are independent design recommendations, not recovered reference behavior:

1. **First-use account setup:** require the user's unbuffed BSS movespeed and an already supported sprinkler hotbar slot; choose the field and whether the known start is the field or a calibrated hive route. Ask only for supported facts. A sprinkler type, automatic hive detector or camera detector must not appear as a working control until it changes real implemented behavior. Store account calibration separately from portable playstyle presets.
2. **Remove the manual per-leg timing control:** derive distance hold durations from movespeed and named pattern geometry. Keep a versioned migration for old geometry/timing values; do not silently reinterpret old recorded routes. A recorded event sequence contains fixed timings and is not automatically rescaled by a new base-speed setting.
3. **Keep the existing honest travel option:** Sentra's `append_route` appends validated recorded program actions before/after gathering. Those are account-calibrated routines, not built-in map navigation. A field label or a compiled gather pattern cannot supply the missing hive-to-field trip.
4. **Start a navigator with one verified route pair:** use explicit from/to anchors, hive-slot applicability, camera assumptions, route version, speed calibration, prerequisites and bounded visual checkpoints. Keep travel, entry alignment, gathering, return and conversion as separate phases. Populate only routes supported by traceable route data and controlled validation; do not synthesize all-field paths from the old cannon constants or names in the binary.
5. **Fail safely at an unknown anchor:** stop and release inputs on stale/missing frames, identity/focus loss, missed checkpoints, cancellation or exhausted retry budgets. Require reacquiring an anchor after reset or uncertain interruption. Successful OS dispatch alone must not advance a world-location state to “at field” or “at hive.”

The useful reusable concepts are speed-scaled steps, explicit anchors, camera state, checkpointed recovery and bounded retries. The missing work is a versioned, validated map/route dataset and the observation layer that establishes those anchors. This investigation does not close that gap.

## Selected-source SHA-256 manifest

Hashes refer to the extracted January 2025 source tree above, not the installed binary:

| File                                   | SHA-256                                                            |
| -------------------------------------- | ------------------------------------------------------------------ |
| `LICENSE.md`                           | `336f5e2d417bd118cd72a717858bc8dcbf731f3e472f121484a3836095b657b3` |
| `pkg/config/settings.go`               | `18f7501075f6e992b1da74205f6d9fb9138591514295f6d1a6f58f78ce3cc7f6` |
| `frontend/src/pages/settings/Game.tsx` | `94beb1440e65ce975be404b635ab7af49ecc1533709e0e513b6827b391bc80eb` |
| `macro/routines/main.go`               | `32b8e7e1a26bb6cdb5658c57aba6ee654dc0794ec7fd69c854a97b92c98b4080` |
| `macro/routines/open_roblox.go`        | `b9951b6e72e01b114075329fc89ec2a7ee75a9622e1c934e8497db4314dff69c` |
| `macro/routines/hive/claim_hive.go`    | `5ece8cf14186a8961437458770eba507bf0869df0cd6dd73897a9d183480d091` |
| `macro/routines/hive/goto_cannon.go`   | `a43a2afc8ae799694620b2b43ad74c09180737d053e5c5f4220360f38b22e5d6` |
| `pkg/movement/walk.go`                 | `abc5a55db08c7824f4f6e89789319cd80855023195333ee07bf1b8ad05ef9dc6` |
| `pkg/movement/buff_detection.go`       | `3e7383efee7eb462af0b1f81b292e2cbe9605d6e4da888383b0d1220bacf99ac` |
| `pkg/movement/input_manager.go`        | `85dfb3a59eeb758c86e81c5bab3fc92d937a03322a5c0afbe3f01028ab695387` |
| `pkg/movement/pattern_loader.go`       | `3b5d445c5ec5d6d56ea6b254163fd589fc6f25e63f8a34c662708a10430d34ea` |
| `pkg/movement/pattern_executor.go`     | `5040aaf29c170160645daeba49fcd64e96549fc4250dd5354ec8cf674c2946b1` |
| `pkg/movement/alignment/interface.go`  | `92607e37c04da97451d12f5772f945fa274d2fbba0fd6abf1bcf4cf9394b7d78` |
| `pkg/movement/alignment/manager.go`    | `05b2d2389e601ccce7fedf1bac8f3c93d4ff209e014bf01541e87dd1570127e0` |
| `patterns/edges/hive-cannon.lua`       | `cf6c1976d182adad976262dd71a1d968a8bd7997d174e40347ddcca3d7480978` |
| `patterns/misc/vic_path.lua`           | `b33297f468b8b6863470bdb0d5d1ad437f7b63e64a51fc810bb09fc84e03171d` |
