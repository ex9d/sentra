# Revolution comparative test results

Recorded 2026-11-29; updated 2026-12-09. Reference: **Revolution Macro 0.9d-hotfix2 (90402)** on macOS. **Complete functional or behavioral parity has not been demonstrated. No feature is VERIFIED PARITY.** The [feature ledger](REVOLUTION_PARITY.md) is the control-level scope; this file records what evidence can and cannot establish.

The [later offline Sentra audit](../SENTRA_AUDIT.md) covers the Planter timeline
usability fix below, additional native and Catalog fixes, and a separate Macro
pass on hotbar continuity and recorded Gather anchors.

## Planters, Collect and scheduling follow-up — 2026-12-09

**64 targeted Rust tests passed** using the existing library test binary: 61
scheduler, route, vision and hotbar checks, plus three capture-preference and
cadence checks. The signed Gather build was not rebuilt. The matching
production renderer was driven at 940 × 640 and 1400 × 900 with synthetic data,
a fixed clock, mocked IPC and external requests blocked. No macro or capture
was started. The screenshots were inspected; there were no console errors or
warnings, failed requests, or external traffic.

| Area | Finding and verification |
| --- | --- |
| Planter scheduling | The [UTC scheduler](../../src-tauri/src/services/macro_bss.rs#L270) supports three lanes, each with up to 12 non-overlapping blocks in 15-minute increments, or one legacy interval routine. A block schedules one visit at its end; it does not plant at its start or measure growth. The oldest enabled pending visit gates its lane. At a fixed Dec 9 10:00 UTC, **Skip overdue visit** advanced a 24:00 block to Dec 10 00:00 UTC and a Dec 8 00:15 visit to Dec 10 00:15 UTC without replaying missed days. The Dec 9 04:00 visit in the same lane as the Dec 8 visit stayed due and became the next visit. This survived reload through mocked storage. |
| Harvest check | [Built-in visits](../../src-tauri/src/services/macros/planter_tasks.rs#L154) use one of 17 fixed field anchors from the confirmed hive. They require two fresh stationary Ready matches with Result absent, then two newer Result matches after release. Default Harvest (E) also requires E-prompt evidence. No Ready keeps the timer due with five-minute in-run backoff for that lane. No Result after input stops the run, keeping the timer due without a confirmation click. The tests rejected stale/in-batch frames, changed schedules or image contents, and interrupted inputs. A configured Result is not independent proof of a harvest; recorded trips acknowledge released playback only. |
| **Timeline usability** | The [rotation lane](../../src/renderer/src/features/macro/PlanterRotationLane.tsx#L218) showed the 15-minute block as a 4 px bar at 940 × 640 and a 7.7 px bar at 1400 × 900; its editor button measured 8 CSS px wide at both sizes. The label was clipped, and blocks under an hour have no resize handle despite the right-edge instruction. Keyboard focus plus Enter opened the editor with a duration dropdown; closing restored focus. Underlying timing was unaffected. |
| Collect and routine priority | Synthetic checks covered all 31 bundled collection paths, endpoint prompt gating and stale completion rejection. Built-ins count released interaction attempts with fresh post-input world frames, not rewards; recorded routes count completed playback. A due Planter or Collect job can take one slot at a safe Gather boundary. [Priority](../../src/renderer/src/features/macro/RoutinePriority.tsx) offers earliest due, planters first or collections first; it does not preempt an active pattern. The browser saved and reloaded priority without shifting the collection's deadline or its 60-minute test interval. |
| Capture and freshness | [Detection rate](../../src-tauri/src/services/macro_preferences.rs) offers 1, 2 or 4 FPS (default 4) on the next start. The browser saved 1 FPS and reloaded it via mocked IPC. This sets normal navigation observation cadence, not the client's rendering FPS. Watched cannon movement can poll sooner. Synthetic checks verified bounded cadence and that rejected views break pending confirmation pairs; live capture throughput was not measured. |
| Hotbar | This run checked balanced 80 ms taps at pattern boundaries without burst catch-up. It found that restarting the full interval each pass starved a five-minute rule across repeated three-minute passes. The [subsequent Macro audit](../SENTRA_AUDIT.md#second-pass-macro-scheduling-and-dispatch) fixed that starvation. Shared item cooldowns and in-game item use were not verified. |

**Reference limit.** The [shipped Revolution frontend](AUTONOMOUS_ROUTE_SOURCES.md#comparison-evidence)
shows manual Add Track, Clock/Timer, pathfinding and reset controls, and
Auto-Planters harvest policies, nectar goals, restrictions and advanced loot
settings. The mocked UI called `ControlService.RefreshPlanterSchedule`; it
did not produce a native schedule. Sentra does not implement that solver,
growth tracking, or loot policies. Live placement, travel, harvest and loot
were not verified. Roblox was not launched and Revolution was not modified.

Fixture, `facts.json`, `browser.log`, `rust-scheduler.log`, `rust-capture.log`,
and screenshots are in `$TMPDIR/opencode/sentra-planters-followup.qE2Qksu4/`.
This follow-up changed documentation only.

## Gather tool clicks, Shift Lock and compact preview — 2026-12-08

| Check | Result |
| --- | --- |
| Built macOS input engine | The isolated Cocoa receiver observed one actual Shift down/up pair per run, zero left-click pairs with clicks disabled, and three pairs with clicks enabled. The enabled runs measured at least 51 ms down and 202 ms up between pulses. Walks lasted 721–727 ms against the authored 720 ms hold; the test return sent no clicks. Pause released an active click early, and Resume waited for a future pulse rather than replaying it. All runs ended with input released, including when loading the arm64 library built for bundling. |
| Native and Rust regressions | Both CMake architectures built. The arm64 suites passed **19 runtime and seven window-matching scenarios**. `cargo test --lib` passed **509 tests, 3 ignored**. These cover the click boundaries, interruption cleanup, flags per field and travel ordering. The synthetic Pine Tree trace used simulated route completions and returned to newly claimed Hive 2. |
| Renderer and IPC | **314 targeted tests across 30 files** passed. Typecheck, production renderer build, targeted lint, and all four IPC contract checks (50 registrations) passed. At **940 × 640** and **1400 × 900**, the browser with mocked IPC showed independent field toggles with correct defaults and reload persistence. Gather, To field, Return and script canvases measured **160 × 160 px**, with their open panel capped at **256 px** wide. Controls remained available; no horizontal overflow, console issues, failed requests or external traffic were observed. Screenshots were inspected. |

The logs, probe source, browser fixture, and screenshots are in
`$TMPDIR/opencode/sentra-gather-qa.TfHEnOV8/`. Roblox was not launched. These
checks do not verify live wand activation, Shift Lock icon recognition in the
game, cannon launch, Pine Tree arrival, or same-hive return.

### Signed Gather workspace bundle

The final arm64 release build reused the browser-tested `dist-web` with the
original Cargo manifest unchanged:

```sh
CARGO_NET_OFFLINE=true CARGO_BUILD_JOBS=1 npm run build:native -- --bundles app \
  --config '{"build":{"beforeBuildCommand":null}}'
```

Bundle: `/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`.
Signed `Contents/MacOS/sentra` SHA-256:
`eaebbb2e9f10f541ee6a50fee4a43385f54c6e4db88403308e233f11bc2edaec`.

- Both native engine libraries were ad-hoc signed before the app. Each
  passed strict verification, matched its architecture (arm64 or x86_64),
  and exported 22 `sm_*` symbols. The app passed
  `codesign --verify --deep --strict`.
- All **101** `dist-web` files matched the Gather browser QA snapshot by
  SHA-256. The executable contained both renderer entry points and the
  expected Gather, cannon, hive return, planter, and launch status markers.
  These checks establish what was packaged, not live Roblox behavior.
- All **65** authored route hashes and both installed executable hashes
  (Sentra and Revolution) matched their original baselines.

Final logs: `workspace-release-build.log` and `workspace-verification.log`
in the Gather QA directory above.

## Pine Tree Red Cannon stop and launch gate — 2026-12-08

The reported run reached Bee Swarm and confirmed Hive 3, but passed the Red
Cannon instead of launching. On macOS, a plausible white keycap next to a
blue banner now releases movement before text recognition. Sentra targets a
50 ms poll only during the watched ramp and cannon search; capture latency
can make it slower. The initial forward leg, 100 ms jump, and two-tile
lateral entry are protected. Search strides still use calibrated walking
speed and get a fresh check after release.

A moving frame can brake, but cannot count toward confirmation. The single
authored 100 ms E requires the full `Fire the Red Cannon` label on one
contiguous blue banner in two fresh stationary reads and a third fresh
pre-dispatch read. A still-visible unreadable prompt keeps the macro parked
for up to three consecutive unreadable reads, then recovers without E. Pause
and rejected frames invalidate pending reads.

The follow-up also fixes these cases across the rest of the run:

- The controller handles an accepted checkpoint before requesting another
  frame, so slow captures cannot starve the checkpoint. A route superseded by
  recovery releases input even if recovery is still waiting for a fresh frame.
- A full 15-second left sweep that misses the owned hive now leads to up to
  six calibrated 9.2-tile right strides. A moving cue can brake either leg,
  but two fresh stationary owned-prompt reads are required at the search stop.
- Conversion rechecks the full `Make Honey` label before E. A fresh
  empty-backpack label skips E; two subsequent fresh, unambiguous
  empty-backpack reads are required to finish conversion.
- A rejected frame breaks pending confirmation pairs, including planter
  Ready/Result and collection checks. It cannot authorize queued input or
  advance a timer. Paused autonomous interactions are not replayed on resume.
- A loading view cannot dispatch ordinary input, spend prompt checks, or
  count as motion. Reset-health and anchor checks, and the cannon brake cue,
  can still be read. If the view stays unreadable, recovery stops without
  another Reset; the respawn clock starts only when Reset is issued. Stale
  captures can retry within a deadline with input parked, not during native
  playback. Resume requires a fresh usable view while input is still released.
- A stopped planter interaction cannot accept later Result frames. An active
  scheduled recording is cancelled on Pause or Release rather than resumed
  from a partial route. Edits to referenced actions, images, or the active
  visit invalidate unacknowledged work before it can continue or advance a
  timer; unchanged, released recordings still acknowledge playback only.
  Generic settings writes cannot replace Macro records outside these guards.

### Offline checks

- **505 Rust tests passed, 3 ignored.** The synthetic Pine Tree trace
  checks Hive 1 first, claims Hive 2, brakes on a rendered HUD cue, requires
  three fresh stationary reads, verifies one authored 100 ms cannon E, and
  advances through Gather and return to Hive 2 without another claim or
  post-claim reset. The trace supplies simulated route completions and does
  not send game input. Other tests cover the protected entry, bounded stride
  and retrace search, faster polling only on watched batches, slow captures,
  conversion, pause, unreadable-view recovery, edited recordings, interrupted
  planter results, and rejection of generic Macro edits. Both C++ regression
  suites passed (16 runtime and seven window-matching scenarios), with no OS input.
- In offline replay, all three sampled prompt frames from the public
  [Natro #1084 recording](https://github.com/NatroTeam/NatroMacro/issues/1084)
  triggered the brake detector; neither of the two no-prompt frames did.
  The trade control also triggered the brake, but neither it nor the
  compressed prompt samples passed the exact-label gate. Clean synthetic 7,
  8, and 14 px labels passed; the tested blue-cannon, locked, plural, and
  trade labels did not. No public captures are shipped in the app.
- All **65 authored Lua route hashes** are unchanged, including Pine Tree's
  camera taps and inline return shortcuts. The unchanged renderer previously
  passed **287 targeted tests**; IPC contract checks passed all four tests
  and verified 50 native command registrations. The prior opt-in macOS handoff
  passed separately with the exact mock URI delivered to the signed dummy app,
  not Roblox.

### Signed workspace build

For this earlier cannon checkpoint, `CARGO_NET_OFFLINE=true npm run build:native -- --bundles app`
rebuilt the arm64 workspace bundle at
`/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`.
Both engine libraries were signed before the app, passed strict verification,
and export 22 `sm_*` entries each. The ad-hoc app signature passed
`codesign --verify --deep --strict`. Signed `Contents/MacOS/sentra` SHA-256:
`3f2652920719284c2bef6437eedf9224a39c303da5b35dc15921d950ae3818fc`.
All 101 rebuilt `dist-web` files match the previously browser-tested snapshot
by SHA-256. The installed Sentra and Revolution executable hashes are unchanged.

The executable for that checkpoint contains `Possible cannon prompt seen; movement released before reading the label`,
`Red Cannon prompt verified; starting the authored launch`, and distinct no-E
messages for an unreadable visible cue and an exhausted search. The signed
binary also contains the new rightward-retrace and Make Honey status messages.
Final logs are in `$TMPDIR/opencode/sentra-checkpoints.BL1L8WPJ/`:
`workspace-final-build.log`, `workspace-final-verification.log`,
`rust-final-tests.log`, `native-final-tests.log`, `ipc-contracts.log`, and
`final-authored-routes.log`. The earlier offline frame replay is recorded in
`$TMPDIR/opencode/sentra-cannon-brake-qa.x3ElfcCh/`.

Roblox was not launched during verification, and no HUD capture from the
reported run was available. These checks do not establish live braking,
firing, Pine Tree arrival, Gather, return, or authenticated launch. For a live
retest, quit Sentra with ⌘Q and open the workspace bundle above, not
`/Applications/Sentra.app`. If the cannon miss recurs, collect only the
`Cannon check` lines and a crop of the upper prompt area. If Macro does not
open Roblox, collect only the exact **Step 3 — Launch** status. Omit account
details in either case.

## Native Roblox handoff and private Account Browser — 2026-12-08

The timeout-only build still did not open Roblox in the reported run. Macro
and Account Browser Play now share a native launcher. Ticket and browser
identity requests have reserved HTTP capacity. The fixed ticket exchange
honors cooldowns and retries Roblox's CSRF negotiation without waiting for a
response body. A redirect, explicit verification challenge, or missing ticket
cannot open the client. On macOS, the launcher hands the URL to the selected
app bundle and confirms a new process. Macro still uses seven stages and
reuses the validated Bee Swarm destination.

The Account Browser verifies the exact isolated cookie against the saved
user ID in native code, without opening identity JSON in the WebView. Play
keeps only the validated destination from the web link, asks for confirmation
and requests a fresh ticket. An unsupported or conflicting server selection
does not become a public join. Sentra's sign-in notices omit nicknames and IDs
and show only masked username edges when needed; normal Roblox pages and the
account list were not changed for this purpose.

| Check | Result |
| --- | --- |
| Native tests | **478 passed, 3 ignored**. Includes loopback ticket tests with stalled response bodies and busy background requests, explicit challenge and redirect handling, browser destination parsing, and synthetic Hive 2 claim, Gather and return without a second E or post-claim reset. A disconnect stopped input. |
| macOS isolation and handoff | The isolated WKWebView smoke test showed visible windows with separate secure cookies, intercepted Play without navigation, and cancelled pending Play on close. The opt-in fixture test passed the exact mock URI through production `start_client` to a signed dummy app, not Roblox. |
| Renderer and contracts | **287 targeted tests across 29 files** passed; typecheck, formatting, four IPC tests, 50 native command registrations, and 65 authored routes passed. The full renderer run had **484 passes and 3 failures** in Catalog and Generator outside these checks. |
| Production renderer with mocked IPC | At **940 × 640**, inspected screenshots showed redacted browser notices, the masked refresh prompt, the seven Macro stages, the readable timeout, and toolbar Play on a synthetic public experience. The custom address was removed while authentication was pending. Start recovered after timeout and could be retried and cancelled without starting Gather or sending input. Play was hidden on a specific-server link; a click on the public page emitted exactly one intercepted signal. No console warnings or errors, failed requests, or external page traffic were observed. |
| macOS workspace bundle | Rebuilt for arm64 and passed `codesign --verify --deep --strict` after ad-hoc signing. Both bundled engine libraries export 22 `sm_*` entries each. The executable contains the updated launch, Play and same-pad recovery markers and not the old WebView identity probe. The browser QA snapshot matched all **101** final `dist-web` files by SHA-256. |

The workspace bundle verified for this handoff build was
`/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`.
Signed `Contents/MacOS/sentra` SHA-256:
`908b55bdfeaf9a1a0f6095c6adfc4271100a3c852516a1e27b57436befa1e31f`.
Build, test, signature and asset logs, `browser-facts.json`, and the four
inspected screenshots are in
`$TMPDIR/opencode/sentra-browser-launch-qa.u8AoqdKm/`.

Roblox was not launched; no authenticated ticket exchange, game join, or live
hive traversal was verified. The exact failure in the reported run is still
unknown. Quit Sentra with ⌘Q before opening the workspace bundle so the
single-instance app does not reactivate the installed copy. If Macro still
cannot open Roblox, request the exact Step 3 status text only, not account
identifiers or credentials. Installed Sentra and shipped Revolution were not
modified.

## Macro launch timeout — 2026-12-07

The reported stall was at step 3, `Launch`, before hive navigation. The prior
Roblox client exited normally, and the system log showed no new launch before
Sentra quit. An unauthenticated probe to the Roblox client-assertion endpoint
timed out on this Mac; the reported attempt did not record the exact request
that stalled.

The optional assertion now falls back to the existing empty request after four
seconds. The required ticket exchange, including the CSRF retry, has 15 seconds
of its own and must yield a nonempty ticket before Roblox can open. Service
failures are reported separately from sign-in refusals. The seven steps are
unchanged; step 3 now identifies the installation check, destination resolution
when needed, ticket request, OS opening and process confirmation. Bee Swarm
launch reuses the destination validated during preparation.

- **316 Rust launcher/Macro tests passed**, one optional probe ignored;
  **34 MacroTab tests passed**. Targeted Rust formatting, Prettier and ESLint
  passed.
- At **940 × 640**, browser QA used mocked native IPC and production assets
  that match all **101** files in the rebuilt `dist-web` by SHA-256. The
  inspected screenshots show the active ticket request and readable timeout
  error. The spinner cleared, Start was re-enabled, and no focus or macro
  start was requested. No console warnings/errors, failed requests, or external
  requests were observed.
- The rebuilt arm64 workspace bundle at
  `/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`
  passed strict deep verification of its ad-hoc signature. It contains the
  launch-stage and same-pad recovery markers, and both engine libraries export
  22 `sm_*` entry points each. Signed `Contents/MacOS/sentra` SHA-256:
  `dccd9021676f43d105a016e0dd2aec4f98ee3929c35546a0b94fb6ab6343efb1`.

Build, signature, asset and browser logs and both screenshots are in
`$TMPDIR/opencode/sentra-launch-step-qa.TOSSRNUD/`. Installed Sentra and shipped
Revolution were unchanged. No live Roblox launch was performed; availability
of the sign-in service and live gameplay remain unverified.

## Same-pad claim recheck — 2026-12-07

The next Hive 2 report showed a submitted claim, 39 misses and four
`Claim Hive` reads across the pad check, but no recognized ownership. Roblox
logged a disconnect during the recovery reset; that does not establish what
caused the disconnect or what the ownership banner looked like in that session.

The old image reader missed three rendered versions of the full empty-backpack
ownership banner when it wrapped at different words. The new reader accepts
them, but not incomplete text, `Claim Reward`, or words split across separate
blue panels. **53 offline image cases** matched their expected results; the
two previously illegible small banners remained unknown.

The synthetic Hive 2 replay follows one forward/back re-approach using the
original pad depth, with no sideways walk or second E. Two fresh owned reads
after the walk permit departure, Gather and return using Hive 2, with no reset
after E on this trace. Without proof on the re-approach, only the existing
owned-hive reset fallback is permitted; it cannot use the preferred slot as
proof. A disconnected client still stops. Rust formatting, strict Clippy, the
**65-route** catalog and the IPC contract checks passed. UI and authored routes
are unchanged.

The first bundle attempt ran out of disk space in Rust code generation and
left the previous bundle in place. The concurrent renderer run was not a pass:
two suites hit disk-write errors and nine tests timed out. After removing only
stale Rust debug caches, `CARGO_NET_OFFLINE=true npm run build:native -- --bundles app`
completed successfully. The web build matched the previously audited production
renderer byte-for-byte across all 101 files. Typecheck and Macro ESLint passed.

The arm64 workspace bundle is at
`/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`.
Signed `Contents/MacOS/sentra` SHA-256:
`b5aef4556ce2712ac20e8fd4deed1fa4364efdf37f5a76d0a048447a2129356c`.
The ad-hoc signature passed `codesign --verify --deep --strict`. Both engine
libraries export 22 `sm_*` entry points per architecture. The bundle contains
the same-pad recheck and owned-only fallback messages, not the obsolete
unconfirmed-claim fallthrough. Installed Sentra and Revolution executable
hashes were unchanged.

After packaging, **300 Rust Macro tests passed, one optional probe ignored**,
and **215 Macro renderer tests passed across 20 files** with one renderer worker.
At **940 × 640** and **1400 × 900**, production browser QA with a mocked native
bridge exercised both Pine Tree route previews, all 31 collection options, and
saving an enabled 120-minute Night Memory Match routine. The inspected
screenshots show the route preview and editor fitting the viewport. No browser
console warnings/errors, failed requests or external requests were observed.

`native-build-retry.log`, `native-app-verification.log`,
`macro-native-tests-retry.log`, `renderer-macro-retry.log`, `browser-macro.log`,
`facts.json`, the inspected screenshots, and the `wrapped-before.log` /
`wrapped-after.log` image results are in
`$TMPDIR/opencode/sentra-same-hive-qa.UsneT5FA/`. Roblox was not launched;
live recognition, traversal and collection rewards were not verified.

### Natro claim-to-gather source audit

In Natro v1.1.2, [`nm_claimHiveSlot`](https://github.com/NatroTeam/NatroMacro/blob/v1.1.2/submacros/natro_macro.ahk#L17965-L18006)
uses red-tinted pixels to rank empty pads in Detect mode, favoring the configured
slot when it appears empty. It still requires a claim-image match at the pad,
then holds E for 100 ms and saves the slot immediately on release. Its
[legacy sweep](https://github.com/NatroTeam/NatroMacro/blob/v1.1.2/submacros/natro_macro.ahk#L18034-L18110)
also records success without a post-E ownership read. The field path uses that
slot for the [walk to the ramp](https://github.com/NatroTeam/NatroMacro/blob/v1.1.2/submacros/natro_macro.ahk#L11519-L11532).
The separate [`nm_ConfirmAtHive`](https://github.com/NatroTeam/NatroMacro/blob/v1.1.2/submacros/natro_macro.ahk#L11252-L11260)
checks `makehoney` or `collectpollen`; the
[walk return](https://github.com/NatroTeam/NatroMacro/blob/v1.1.2/submacros/natro_macro.ahk#L11615-L11669)
checks again after stopping its hive search in case it overran the pad.

Sentra verifies ownership before leaving for the field, then uses the resulting
slot for outbound and return travel rather than the configured preference. The
owned label identifies the player's hive, not its number. The number is
inferred from the calibrated pad approach or reset-time discovery, so the audit
does not establish live pad alignment. No runtime or route change was made in
this audit. The [January 2025 Revolution source](REVOLUTION_NAVIGATION.md#what-the-public-source-actually-routes)
is historical evidence, not the shipped 0.9d-hotfix2 runtime.

## Owned-hive handoff and collection dispatch — 2026-12-07

The user reported successful claims at hives 2 and 4, but Sentra counted only
one owned read in each run and moved to the next pad. The later foreground loss
and disconnect were separate stops. The regression reproduces both reports'
sparse evidence with synthetic frames, not recordings of those sessions. It
verifies that Sentra waits to publish the slot until a fresh owned-hive reset
check confirms it, then requests the Pine Tree outbound route and reaches
Gather without checking another pad. Without an owned read, the reset must
discover the slot, not assume the configured preference. The tests also cover
two owned reads separated by readable blank frames and a recovery that stops
without another E when it cannot confirm ownership.

| Check | Result |
| --- | --- |
| Rust Macro services | **295 passed, 1 optional probe ignored**. Covers the hive handoff, re-anchoring before gather, stale collection edits, pause without replay, and Ready/Result checks. |
| Authored routes | **65/65 verified**. Host tests check cannon interactions across all 17 outbound and 31 collection routes and preserve authored E shortcuts across the 17 returns (all six slots, both movement modes and applicable bee-count branches). Walking speed and authored routes are unchanged. |
| Renderer and IPC | **215 Macro tests across 20 files**, **4 IPC contract tests**, and **50 native command registrations** passed. Typecheck, Macro ESLint and strict Clippy passed. |
| Production renderer, mocked native bridge | Passed at **940 × 640** and **1400 × 900**. Pine Tree outbound/return previews rendered with mocked points and catalog paths. Collect exposed all 31 options, kept filtered adds and duplicate retargets visible, and saved an enabled 120-minute Night Memory Match routine. No browser console warnings/errors, failed requests or external requests. |
| Rebuilt macOS workspace bundle | arm64; passed `codesign --verify --deep --strict` after ad-hoc signing. Both bundled engine libraries passed strict verification and export 22 `sm_*` entry points each. The executable contains both owned-hive recovery messages and no longer contains the reported fallthrough message. |

`CARGO_NET_OFFLINE=true npm run build:native -- --bundles app` replaced the
earlier workspace bundle at
`/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`.
Signed `Contents/MacOS/sentra` SHA-256:
`ee2e36a020ca059e016828eff95f0f2d51434ba2d0fe479f1b069616ceee4247`.
`hive-4-app-build.log` and `hive-4-app-verification.log` are in the QA directory
below.

`hive-collection-qa.mjs`, `facts.json`, the production build log and four
inspected screenshots are in `$TMPDIR/opencode/sentra-hive-collection-qa.tdAC4cCr/`.
The UI comparison uses the [digest-verified shipped Revolution frontend](AUTONOMOUS_ROUTE_SOURCES.md#comparison-evidence),
not the older public snapshot. The browser exercised simulated data and did
not call capture or Start. Roblox was not launched, Revolution was not
modified, and the installed Sentra app was not replaced.

Neither the route checks nor a generic destination prompt proves arrival or
reward receipt. The live claim handoff, actual travel and collection/planter
outcomes are still unverified. If a hive miss recurs, compare the upper Roblox
HUD screenshot with the matching `Hive check` log before adjusting recognition.

## Manual planter rotations and compact Gather — 2026-12-07

The shipped Revolution frontend (123 asset digests verified on both
architectures) accepted mocked edits that moved a block from 1h to 2h, resized
it from 4h to 5h, and added and removed a second block in the same lane. The
probe observed the `Add Field` and `Refresh Schedule` binding calls without
simulating native results. See the [route and evidence audit](AUTONOMOUS_ROUTE_SOURCES.md)
for provenance and limits.

Sentra stores daily UTC visit blocks and schedules them in both travel modes,
alongside legacy interval jobs. The earliest pending block gates its lane;
missing Ready backs off only that lane. Successful built-in visits require a
fresh Result; recorded visits acknowledge released playback, not harvest.
Both advance to the next occurrence rather than replaying missed days.
An old completion cannot overwrite an edited block or occurrence.

| Check | Result |
| --- | --- |
| Rust Macro services | **286 passed, 1 optional probe ignored**. Covers lane order and retry isolation, missed-day arithmetic, concurrent saves and completions, recorded playback and presets. |
| Renderer Macro suite | **213 passed across 20 files**. Covers rotation editing, legacy schedules, profile transfer, Gather tabs and per-field settings. |
| Static checks | Typecheck, Macro ESLint and strict Clippy (`--all-targets -- -D warnings`) passed. |
| Route and IPC contract checks | **65/65 routes**, **50 native command registrations** and **4 contract tests** passed. |
| Production renderer, mocked native bridge | Passed at **940 × 640** and **1400 × 900**. Both Gather cards and all three rotation lanes fit without horizontal scrolling. Zero console warnings/errors, failed requests or external requests. |

Screenshots show the expanded Pine Tree card reduced from 432 px to 251 px
with the preview closed; Bamboo is visible below it at 940 × 640. The browser
opened the outbound path preview and exercised Size, Align and Misc. In
Planters it checked keyboard focus and return from a marker's editor, the
17-field picker, Ready/Result selection, a one-hour drag and resize, and adding
and removing a second block in the same lane. With the clock fixed to December
7 at 10:00 UTC, the saved Cactus block at `02:00–07:00` was due December 8 at
`07:00 UTC`; legacy **Due now** preserved the interval and saved the current
time. Only the mocked `saveProfile` action wrote anything. The script,
`facts.json` and screenshots are in `$TMPDIR/opencode/sentra-rotation-qa.ticCAc/`.

The initial workspace `.app` described below predated the rotation work.
No Roblox session or native input was started. Built-in paths end at authored
field anchors, not arbitrary planter positions. Live hive/planter detection
and Revolution's native Clock/Timer and Auto-Planters solver remain unverified.

## Built-in planter paths, Gather layout and faster hive checks — 2026-12-07

REA identified the shipped Revolution frontend; all 123 extracted files matched
the embedded digests on both architectures. Mocked renders support the Gather
card/rail and Planters timeline comparisons, not claims about the native solver
or live gameplay. The [route and evidence audit](AUTONOMOUS_ROUTE_SOURCES.md)
separates the shipped frontend, executable strings, older Go source and pinned
Natro source.

Sentra now offers all 17 built-in field paths in Planters, alongside existing
hive-to-hive recordings in recorded travel mode. Built-in trips require fresh,
distinct Ready and Result crops to interact and advance the timer. They reset
and reconfirm the owned hive before gathering. The preferred hive check starts on
the first fresh stationary observation; full English banner labels and new
ownership frames gate the claim. Walking speeds and routes did not change.

| Check | Result |
| --- | --- |
| Rust Macro services | **280 passed, 1 optional probe ignored**: hive search/confirmation, all 17 field detours, fresh image checks, pause, reference changes and durable schedule updates. |
| Renderer Macro suite | **212 passed across 20 files**: path choices and preflight, account-owned recordings, Gather shortcuts and per-field settings. |
| Typecheck and strict Clippy | Passed. ESLint had zero errors and 38 warnings outside the Macro files. |
| Route and IPC contract checks | **65/65 routes**, **50 native command registrations** and **4 contract tests** passed. |
| Production renderer, mocked native bridge | Passed at **1400 × 900** and **940 × 640** with zero console errors/warnings, failed requests or external requests. Screenshots show three planter lanes at the minimum size and the next Gather card below the first editor at normal size. |
| macOS workspace bundle | Sentra **2.0.0**, arm64; ad-hoc signed and passed `codesign --verify --deep --strict`. Both bundled engine slices passed strict verification and expose 22 `sm_*` entry points each. |

Browser QA drove the grouped field picker, outbound/return previews, per-field
backpack settings, timeline navigation, both planter path choices, distinct
saved image selectors, the Capture shortcut and a mocked profile save. It did
not invoke window capture, client preparation or Start. The script, browser log
and screenshots are in the local temporary directory
`$TMPDIR/opencode/sentra-macro-qa.Enod3lo5/`.

This earlier build at `src-tauri/target/release/bundle/macos/Sentra.app` was
superseded by the owned-hive rebuild above. Its signed executable SHA-256 was
`945b84747f11f6ab53c8f03920e47afc51965c76ff29b279da63d0479f365fc1`.
`native-build.log` and `bundle-verification.log` are in the same temporary
directory. The workspace bundle was not launched or installed, and the
`/Applications/Sentra.app` executable hash was unchanged.

Roblox input, hive claiming and planter interactions were not exercised. Routes
end at existing field anchors, not at arbitrary planters. A timer is not a
growth measurement or proof of harvest. The earlier no-input six-pad runs
remain inconclusive without the matching HUD capture and `Hive check` log.

## Preferred-hive inspection and fallback — 2026-12-04

The reported approach/reset loop had several concrete causes: positive
occupied-hive evidence was omitted from host liveness and could become a loading
frame; intentional wall contact participated in the generic 8-second scene-stall
reset; the shared stage deadline covered the entire six-pad search; and a
2.5-second window also covered post-E confirmation at low detection rates.

Hive movement now has a source-plan/calibration-derived bound for each move.
Intentional wall contact does not trigger the generic field-route stall check.
After the existing post-respawn settle, each pad arrival gets another 500 ms for
the HUD to settle. Preferred-first checks that slot, then remaining slots in
ascending order from 1 through 6. Positive occupied evidence requires two fresh
readings before advancing; missing/ambiguous prompts receive a 6-second readable
inspection window, with explicit reasons in the log. Unknown captures stop with
a readable error instead of endlessly recalibrating. Claim input is rechecked
against a fresh specific claim prompt immediately before E; changing prompts
reinspect without sending E. E is held for 100 ms followed by 500 ms settling,
and ownership gets a separate 10-second confirmation window.

Occupied prompts now corroborate liveness. A generic interaction glyph or hive
wood palette supports liveness only during a confirmed hive search, never as
proof of an available pad, ownership or world position. Claim and trade evidence
are searched independently so ambiguity reaches the input guards. Missing
1.25/1.5/2x claim and related prompt scales were added without lowering the
contrast/confidence requirements. No move-speed setting or route geometry was
changed. All 65 current Sentra Lua routes pass the catalog/manifest check.

Reference comparison used the pinned Natro
[`nm_claimHiveSlot`](https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L17915)
routine and the public [Revolution Go module](https://proxy.golang.org/github.com/nosyliam/revolution/@v/v0.0.0-20250120031029-3f890744b55a.zip)
`macro/routines/hive/claim_hive.go`. Both look for a claim-specific image;
the older Revolution source also checks the trade prompt. Sentra keeps bounded
retries rather than copying the older Revolution search loops. Source reading
does not establish live parity.

The account-browser fix removes generic API-code-to-expired-session inference.
Fresh browser identity succeeds directly. A real credentialed browser HTTP 401
gets a bounded native crosscheck and at most one unchanged-cookie reinstall,
first-party warmup and fresh browser verification when the saved session is
valid. Wrong accounts, changed credentials, verification challenges, rate limits
and network failures remain distinct. No credential is deleted or replaced by
an uncertain status result; genuinely rejected sessions still require sign-in.

Strict desktop Clippy across all Rust targets, TypeScript error checks, targeted
Rust formatting and source whitespace checks pass. Added recognition/controller
fixtures were compiled, not executed. No test suites, app/browser/game launches,
live account reads, Roblox input/capture or Discord sends were performed. The
broader Prettier check reported existing style warnings in unedited Macro UI
files; those files were not reformatted in this pass. Logs:
`/tmp/sentra-dec04-hive-claim-clippy.log`,
`/tmp/sentra-dec04-hive-claim-types.log`,
`/tmp/sentra-dec04-hive-claim-format.log`, and
`/tmp/sentra-dec04-browser-auth-check.log`.

Release packaging passed (optimized native stage 1m 54s):
`/tmp/sentra-dec04-hive-claim-build.log`. Intel C++ was also rebuilt from the
current production source with tests disabled and staged into the bundle
(`/tmp/sentra-dec04-hive-intel.log`). Final local ad-hoc deep/strict signature
verification passes; both packaged engines retain 22 exports. Signed executable
SHA-256:
`3230bbf7e0c5f609ae38153ef6875550c831a53a1dab86c2f4ea80014875e67c`.
Apple Silicon engine:
`713091fa01df185a591107f1603cc1eefdd67ff4f66c0ff149590c0bddf6660c`;
Intel engine:
`050464f77c99686fc43c26e4a363df47943eba8c7da515034db777e8aff3b7f7`.

## Macro targeting, recovery and setup isolation — 2026-12-03

Unexpected native Stopped/Error now terminates automatic navigation, including
collection detours, instead of treating a safety/emergency stop as a recoverable
route error and dispatching Reset. Completed batches that retain keys/buttons
fail immediately and request cleanup. Deliberate prompt interceptions clear
their batch-running flag first and retain their existing supported behavior.

Conversion requires consecutive fresh, unambiguous completion observations.
Loading, make-honey, contradictory prompts and rejected frames clear the streak.
The legacy prompt contract remains supported. Successful native pause/restore
also preserves the authored movement deadline between consecutive waits;
rapid Resume/Pause, partial cleanup failures, Stop and Release All keep their
separate cursor-invalidation rules. Both production Mac architectures compile
with test targets disabled and are staged from the updated source.

The selected client is pinned through preparation, countdown, focus and start:
account/user, process ID/start/executable, tracker and destination must match.
Missing or replaced pins cannot silently open/reuse a replacement. Resume uses
its own context; status and foreground exclusion use context/session identity,
so another paused/error client on the same account cannot receive the action
or obscure the selected client's state. A compact client selector appears for
multiple or unavailable clients.

Account calibration lookup and snapshot validation are now scoped by account.
A damaged unrelated setup no longer removes healthy calibration or prevents its
use/save. Original damaged records remain intact and visible in diagnostics;
ambiguous target identities remain blocked. Explicit setup saves can repair
damaged metadata when geometry is already materialized, while legacy timed
geometry still requires its original calibration rather than guessing it.
The aggregate write budget remains enforced. Regression fixtures were added
and compiled, not executed.

Renderer types, focused ESLint with zero warnings, targeted formatting, strict
desktop Clippy across all Rust targets, and ARM64/Intel C++ production builds
pass. No tests, app/browser/game launches, capture/input, permission requests,
account-data reads or Discord sends were run. Logs:
`/tmp/sentra-dec03-macro-recovery-clippy.log`,
`/tmp/sentra-dec03-macro-recovery-types.log`,
`/tmp/sentra-dec03-macro-recovery-eslint.log`,
`/tmp/sentra-pause-cursor-arm64.log` and
`/tmp/sentra-pause-cursor-intel.log`.

Release packaging passed (optimized native stage 2m 58s):
`/tmp/sentra-dec03-macro-recovery-build.log`. The app passes local ad-hoc
deep/strict signature verification, with 22 exports in each packaged Mac engine.
Signed executable SHA-256:
`e1bb4e29ccc2f3a28760f07580cd7f326a7aa3a53c86336def90309513d10127`.
Apple Silicon engine:
`5afe5a369f68e7d0de129e8c9e94c2e545f983fe53964075e30b4d5d6d1cc78a`;
Intel engine:
`3cb8f13db8faaf201dbe5e79ac4b82d07d978be92fe1fa51ffd8e641d71e899b`.

## Settings, Discord reports and startup fixes — 2026-12-03

Settings now follows the observed Macro / Game / Priority / Presets hierarchy
in the [reference inventory](../../native/macro/research/revolution-tab-matrix.md).
Macro has Hotkeys, Capture, Misc, Diagnostics and Reports; Game has Movement,
Routing and Join. Existing account setup remains mounted across groups, and
profile routes/backpack controls, routine ordering, presets and transfer remain
available. Sentra keeps its existing typography, colors and compact controls.
This reorganizes implemented features; it does not claim complete reference
settings or working virtual displays, low-DPI patches, configurable global
hotkeys, arbitrary task interruption or measured camera sensitivity.

New encrypted global preferences configure start delay (0–10 seconds), client
load timeout (30–120 seconds) and detection rate (1/2/4 FPS). The real countdown,
whole-preparation deadline/progress messages and next navigation controller use
these values. Claim order can be preferred-first or first-available, independently
of retained/user-calibrated owned-hive position. Displayed log filtering persists
locally. Rich Presence uses Sentra's existing implementation and remains separate
from webhook delivery.

Reports supports opt-in Discord webhooks, minimum event level, optional account
labels, saved URL replacement/removal, explicit draft Test and live delivery
status. URLs remain encrypted and omitted from Macro snapshots, program/profile
exports and generic configuration reads. Generic configuration writes preserve
private reporting/preferences records; vault lock suspends queued delivery.
The independent queue is bounded to 32 entries, redacts credentials/URLs and
account labels when disabled, suppresses mentions and duplicate/batch spam,
and does not block the input queue. Requests use fixed Discord HTTPS endpoints,
no redirects, bounded timeouts, response-header pacing and bounded 429 retry
using headers or a bounded JSON body. Delivery behavior follows Discord's
[webhook](https://docs.discord.com/developers/resources/webhook) and
[rate-limit](https://docs.discord.com/developers/topics/rate-limits) APIs;
no actual Discord send was performed during this work.

Accounts Open browser now retries dropped/late WKWebView JavaScript probe
callbacks within the existing authentication deadline. The installed Wry 0.55.1
queues initial evaluation while navigation is pending without retaining its
callback; treating that missing result as failed sign-in closed the hidden
window before it could open. Cookie isolation and expected-account verification
remain required. Actual account/browser opening has not been exercised here.

Overshoot source audit: Natro uses four studs per tile and normalized diagonal
movement. Sentra's factor already matched; all 17 outbound and 17 matching
returns retain byte-identical generated catalog steps and pinned source hashes.
The defect was native timing: repeated window inspection while WASD stayed down
was not charged to the requested wait, accumulating extra distance across each
20 ms polling slice and 250 ms route chunk. Continuous movement now shares an
absolute hold deadline measured from accepted WASD input, including inspection,
dispatch and lock delays. Pauses release/freeze the movement clock, owned key-up
cleanup avoids late window enumeration, and image/interaction decisions rebase
the cursor so their following explicit waits remain full-length. New presses
still require fresh exact-window checks. This is corrected commanded timing,
not measured position, successful hive claiming or live path verification.

Error checks passed: renderer types and focused ESLint with zero warnings;
strict desktop Clippy across all Rust targets; targeted Rust/renderer formatting;
Apple Silicon and Intel production C++ compilation with test targets disabled;
and source/catalog integrity checks. Logs:
`/tmp/sentra-dec03-settings-types.log`,
`/tmp/sentra-dec03-settings-eslint.log`,
`/tmp/sentra-dec03-settings-final-clippy.log`,
`/tmp/sentra-overshoot-arm64-build.log`, and
`/tmp/sentra-overshoot-x86_64-build.log`.
No test suites, app/browser/game launches, Roblox input/capture, permission
requests, account-data reads or Discord sends were performed in this pass.

Combined release build and packaging passed (native optimized stage 1m 47s):
`/tmp/sentra-dec03-settings-browser-walk-build.log`. The rebuilt app passes local
ad-hoc deep/strict signature verification. Both packaged Mac engine architectures
retain all 22 exports. Signed executable SHA-256:
`e8462803a381e23762028df49b457dbae03d4993d1426f45ffd66d9d7cdd5507`.
Apple Silicon engine:
`8ea2cc13eac5df797e9950c2595fbc6087d7e26116bcc9746f524727794a7c34`;
Intel engine:
`97173367f16edb6087cdad8bac61fe74e78bc8830b663333b7dda923fab7b6dc`.

## Camera-to-hive handoff and error checks — 2026-12-03

Source review of the reported camera-only startup found two blocking conditions:
alignment required disjoint color patches and extra spans absent from the pinned
Natro routine; and spawn camera exit ran before Reset could accept a fresh live
anchor. Recognition now counts complete overlapping 22 by 4 color windows with
the source threshold/tolerances. Reset finishes while its twice-confirmed spawn
band remains visible; ClaimMove restores the walking camera before its route.
Fresh spawn evidence supports liveness only in this confirmed reset handoff,
with no empty-health match. It is not a measured pose or unconditional bypass.

A confirmed owned-pad prompt can use the configured current slot on first start,
preferring any claim retained in the exact client/server. This is user calibration,
not a visually verified slot number. Camera-only delays are shorter, the host
polls at 250 ms, and the footer exposes the actual current task. Pause clears
pending confirmation streaks. Native image waits retain their active deadline
even through repeated recapture after pauses; ABI 1 structures are unchanged.

Strict desktop Rust Clippy across all targets, renderer type/lint checks, source
formatting and Intel C++ production compilation pass. Added recognition fixtures
were compiled, **not executed**. No test suites, app/game launches, capture,
input, permission requests or user-data changes were performed. These checks do
not establish successful live hive claiming or field travel.

Check logs: `/tmp/sentra-dec03-camera-clippy.log`,
`/tmp/sentra-dec03-camera-typecheck.log`,
`/tmp/sentra-dec03-camera-eslint.log`, and
`/tmp/sentra-dec03-camera-intel.log`.

Release packaging passed (native optimized build: 10m 31s). The local ad-hoc
bundle passes deep/strict signature verification. Both packaged Mac engine
architectures retain all 22 exports. No app launch was used. Build log:
`/tmp/sentra-dec03-camera-build.log`. Signed executable SHA-256:
`41b68c00659e5ebc2ce3f4abf1f32aed8f2d7aa3e09bbe5c324a6c1ef769277f`.
Packaged Apple Silicon engine:
`4445be11b62a25d72649301fa40ad4ae2aa6bd96b9f9034ab1cd76473926968d`;
Intel engine:
`062ec55c49be458d3578411cdb4881780694188584ba91e748b3fd6ed676404a`.

## Compact UI, boosted travel and context isolation — 2026-12-03

This follow-up keeps the documented Gather/Collect/Planters/Status/Tools/Settings
workflow. Field controls use Size/Align/Misc; explanations and compatibility
details are collapsed into Help. Errors and unsupported states remain visible.

Valid temporary movement buffs can exceed the old 200-stud/s base-speed limit.
Internal travel and gathering now accept bounded derived speeds separately from
untrusted account/import/preview settings. The internal marker is not serialized.
Return-anchor tolerance includes millisecond timing resolution at those speeds,
and gather deadlines include image acquisition/matching allowance.

C++ pause clocks account for rapid pause/resume, image checks reacquire after
handoffs, and capture commits reject removed contexts. Failed macOS event
allocation no longer commits synthetic modifier/button state. Runtime snapshots
isolate failed clients and flag stale telemetry; stopped contexts can be removed
to free their queues. Scheduled work remains running between finite batches.

Strict Clippy across all Rust targets, renderer type/lint/format checks, and
Apple Silicon/Intel production C++ compilation pass. Test suites and live
app/game/input/capture remain unexecuted in this pass. Production input continues
to require one focused client; these checks do not prove gameplay or parity.

Rebuilt app packaging and local deep/strict signature verification pass. Both
packaged C++ architectures retain all 22 exports. Signed executable SHA-256:
`b16275945e5eb499323adcee8fd45c65cc6dac5737d4e029d1c3397e259ae44c`.
Apple Silicon engine: `6df46f23530814e5284acd3422a391018af361bd9b383c7910791115509a54e7`;
Intel engine: `e1680843f99ec913bdb2a24044df74bcb545068d77d29349d815d1250aeefce3`.
Logs: `/tmp/sentra-dec03-compact-multi-build.log`,
`/tmp/sentra-dec03-compact-multi-native.log`, and
`/tmp/sentra-dec03-compact-multi-intel.log`. No app launch was used for this check.

## Earlier bug fixes and error checks — 2026-12-03

No test suites, app launches, Roblox input, capture, or permission requests were
executed in this pass. Historical passing test counts below are not new results.

Automatic script gathering now adds calibrated return movement and camera
restoration before backpack exits; deadlines include the return. Confirmed hive
claims survive Stop/Start within the same client/server context. An optional
ABI 1 native movement-time query counts short legs between captures, excluding
stationary and paused waits. It measures commanded input, not game position.
Both macOS architectures compile with this export; ABI structures are unchanged.

Profile saves and delayed starts merge unchanged timers against live completions
while retaining explicit reschedules. Completion timestamps apply the currently
saved interval; outbox acknowledgements use the deadline actually persisted.
Automatic collection settings refresh at a safe hive boundary. Control and
scheduler failures preserve their causes and input-cleanup errors in runtime
status and logs. None of these source checks establishes successful live hive
claiming, field traversal, drift recovery, or reference parity.

The renderer removes tab-wide scaling/blur and honors Motion=None. Error checks
cover the renderer types/lint and strict native Clippy across all targets without
executing tests. C++ production libraries compile for Apple Silicon and Intel
with test targets disabled. The new library has 22 `sm_*` exports.

Release packaging completed with no app launch. The rebuilt `Sentra.app` passes
local ad-hoc deep/strict signature verification. Signed executable SHA-256:
`76dd3c6f5544cdc0d3ecf875ce47ca0f488ba28a260c5379b90897e961391237`.
Packaged Apple Silicon engine SHA-256:
`09eb35b9a6a90eba64530d196b09dc3be763436328970d67732b04e29ae8a662`;
Intel engine SHA-256:
`ce78287ef0a781868a5d32c21c626c263f9fe1b264235f42ed75806682b92be9`.
Build log: `/tmp/sentra-dec03-bugfix-build.log`; strict native error-check log:
`/tmp/sentra-dec03-native-errors.log`.

## Complete source audit and optional Cannon travel — 2026-12-02

The [source audit](PATH_AUDIT.md) covers all 17 fields, six hive slots, all
50 supported bee counts and both methods: **10,200 paired configurations /
20,400 route expansions**. Source/translation, held-input, explicit yaw and
shift-toggle invariants pass. This does not establish current Revolution route
equivalence or successful gameplay.

Added account-owned Walk/Cannon travel and a separate fast Pine return option.
Missing settings retain Walk/false. Fast Pine is interactive only for
Automatic+Cannon with 25+ bees; dormant values are preserved. Red-cannon
approach now preserves source jump timing and continuous search, stops at a
fresh prompt, confirms it, and requires a fresh prompt before authored E input.
A resume observation that stops a search no longer resumes its stale native
batch. Editable preset loads preserve incompatible routines for repair while
save/start/transfer validation stays strict. The Node generator also rejects
inherited property names and distinguishes intended route rejection from
implementation errors; its catalog remains byte-identical.

Final checks: **201 renderer tests / 20 files passed; 232 native Macro tests
passed, one optional probe ignored**. Whole-frontend typecheck, Macro ESLint,
format checks and strict Rust Clippy passed. Logs:
`/tmp/sentra-cannon-audit-ui-final.log`, `/tmp/sentra-cannon-audit-native.log`,
`/tmp/sentra-cannon-audit-clippy.log`, and matching types/lint/format logs.
The initial parallel UI run had two wall-clock timeouts and one ensuing state
failure under heavy host load; an unchanged isolated MacroTab rerun passed
31/31, followed by the unchanged full suite passing 201/201. No assertion or
test timeout was weakened. No live app/game, input/capture or permissions ran.

Reference freshness: REA read-only plist evidence
`ev_7a63d92d14c2e0c76de8bc27481cd7feb50dc95e5f82e06218fdca74fbffd43b`
still reports Revolution 0.9d-hotfix2 / 90402. An independent streamed digest
of its executable remains
`d10f602846d8b700fab35ea1eb316f0e0f5c23c8d3a488f124c312cb6207f25c`.
The one-record resource checkpoint was saved and the session closed/reset:
`/tmp/sentra-reference-route-audit-2026-12-02.json`, SHA-256
`b94c235e887763f54ee1bc29750b4d30cf2fffd86547850dcf3a128e5de93143`.
This checkpoint identifies metadata, not recovered route behavior.

Current official [Game settings](https://revolutionmacro.com/docs/settings/general-game-macro/)
and [return troubleshooting](https://revolutionmacro.com/docs/troubleshooting/macro-resets-or-stuck/)
were read as feature references: cannon avoidance and fast Pine return are
distinct controls. Sentra's authored source-backed routing remains an
independent implementation; graph routing, measured pose, live drift
compensation and complete reference parity are not claimed.

Release build passed (optimized native stage **4m 22s**); the ad-hoc app
signature passes deep/strict verification and all 21 native exports remain.
Executable SHA-256:
`5e3d25bb86b09c7513e2c882c9f4f4e08d57107ee84a8fcc818478615ff1fc3a`.
The engine and route-catalog digests are unchanged. Persistent
[bundle metadata](checkpoints/2026-12-02-cannon-audit-build.json) records checks
and scope; build log: `/tmp/sentra-cannon-audit-release.log`. Quit any existing
Sentra process before opening the rebuilt bundle. No post-build app/game launch
was performed.

## Path deadlines and return-anchor integrity — 2026-12-02

Long authored walks now use separate per-card outbound/return deadlines based
on the compiled route, all six possible hive slots and saved calibration.
Defaults stay at least two minutes, with a bounded ten-minute maximum; plans
beyond that are rejected before input. Reset and verification deadlines remain
separate. Duplicate field names retain their own indexed deadlines.

Automatic return preflight checks commanded gathering position, heading and
movement state at the end and across every image-exit branch. An unclosed
pattern is rejected rather than starting the return route from a different
commanded anchor. The estimate includes key delays and normalized diagonal
movement, with a quarter-stud tolerance; it is not observed game position.
Shift-lock checks now precede every field/return/collection departure.

**226 native Macro tests passed, one optional probe ignored**, and strict
Clippy passed. Added cases cover long walks crossing the old two-minute limit,
eventual bounded recovery, indexed deadlines, closed built-in geometry, image
exits and variable image waits while moving. Logs:
`/tmp/sentra-path-fix-native.log`, `/tmp/sentra-path-fix-clippy.log`.
No live app/game, input, capture or permissions were exercised.

Release build passed (optimized native stage **1m 48s**); the ad-hoc app
signature passes deep/strict verification and all 21 native exports remain.
Executable SHA-256:
`a38a36f4892d43b5dca4d93f37ecea92e59f7edd821c6f2187bcdb3a11a683db`.
The route catalog and C++ engine digests are unchanged. Persistent
[bundle metadata](checkpoints/2026-12-02-path-fix-build.json) records identity
and scope; build log: `/tmp/sentra-path-fix-release.log`. Quit any existing
Sentra process before opening the rebuilt bundle. No post-build app launch
was performed.

## Unsafe-frame startup and hive acquisition fix — 2026-12-02

Fixed the host clock-order race: the earlier frame initializer evaluated tick
time before reading receive time, so crossing a millisecond boundary triggered
`future_receive_time` and stopped the run before reset. Capture receive time is
now saved first, with controller time read last. Current native window status
supplies focus/visibility after matching. Genuine unsafe-frame errors now expose
the reason instead of only `UnsafeFrame`; idle duplicate captures can retry
without authorizing queued input, while duplicates during input stop/release.

Reset menu pacing was increased. A missed death-health glyph can proceed to
camera probing after an eight-second grace on a live frame; two fresh verified
anchor observations are still required before hive acquisition. A known hive
prompt can corroborate liveness when the central world texture is flat; an
observed empty-health/dead state overrides it. No death event is synthesized.

**220 native Macro tests passed, one optional probe ignored**, and strict
Clippy passed. New cases cover the millisecond boundary, missed death with and
without a verified anchor, owned-hive recovery, reset key pacing and prompt/dead
evidence. Logs: `/tmp/sentra-startup-fix-native.log` and
`/tmp/sentra-startup-fix-clippy.log`. No app/game, input, capture or permissions
were exercised; live movement/claim verification remains pending.

Release build passed (optimized native stage **1m 53s**), with deep/strict
ad-hoc signature verification and all 21 native exports retained. Executable
SHA-256:
`3307460a6f65a61e309cf41d503ce13fc39317b61079c4069333b69550974a0c`.
[Persistent build metadata](checkpoints/2026-12-02-startup-fix-build.json)
records package identity and checks; build log:
`/tmp/sentra-startup-fix-release.log`. Reopening an already running process does
not load the new Rust code; quit Sentra completely before opening the rebuilt
bundle. No app/game was launched during verification.

## Collection attempts and Node tools — 2026-12-02 continuation

Added opt-in Honey Dispenser, Treat Dispenser and Wealth Clock attempts in the
existing Collect tab. Fresh generic interaction prompts gate E; post-input
frames gate the next-attempt timer. Missing prompts keep the job due with an
in-run backoff. Each detour resets and reacquires the hive without consuming
failure retries, and at most one detour precedes a gathering pass. This does
not verify reward receipt. At this checkpoint, recorded jobs and planter jobs
were unsupported in automatic travel mode. Long routes fail preflight when they
cannot fit the travel deadline at the supplied speed.

Code checks: **197 Macro renderer tests passed**; **214 native Macro tests
passed, one optional probe ignored**, followed by **13 autonomy tests passed**
after adding deadline preflight. Whole-frontend typecheck, Macro ESLint and
strict Rust Clippy passed. Logs use `/tmp/sentra-collections-*`. These checks
did not launch an app/game or exercise capture, input or permissions.

Replaced both project-owned Python scripts and removed their old bytecode.
The Node route generator's `--check` proves a byte-identical catalog. Node
model checks covered dataset/annotation bounds, duplicate-image leakage,
manifest integrity, overwrite prevention and explicit backend requirements.
Model training, checkpoint conversion, evaluation, benchmarking and
quantization now require an explicitly supplied native or Node backend;
those framework operations were not reimplemented or exercised. ONNX
manifest creation explicitly records schema/accuracy as unchecked.

The release build passed (optimized native stage **4m 18s**) and the locally
signed app passes deep/strict verification. All 21 native exports and the
updated source notices are packaged; the catalog digest remains unchanged.
Executable SHA-256:
`32ce7f1285365992288df7fe57a39125c89d7514022075a2b6d080be5322079b`.
Persistent [bundle metadata](checkpoints/2026-12-02-collections-node-build.json)
records checks and limits. Build log:
`/tmp/sentra-collections-node-release.log`. No post-build app/game launch was
performed.

## Autonomous navigation checkpoint — 2026-12-02

The host now integrates fresh-window recognition and a bounded navigation
controller with the existing C++ execution engine. It covers reset/respawn,
camera alignment, hive claim, all 17 field outbound/return paths, gathering,
own-hive reacquisition, conversion, pause/stop and stuck recovery. Per-card
conversion deadlines and repeated field cards are kept distinct. The path data
is translated from pinned public Natro source; current Revolution's opaque
route library remains unresolved. [Implementation and limits](AUTONOMOUS_ROUTE_SOURCES.md).

Review corrected a return search that stopped short of slots 4–6, incomplete
hive camera-angle coverage, initial-death normalization, lost ownership after
failed pause cleanup, 4K no-match budget exhaustion, and automatic-mode Start
preparation without capture permission or with incompatible recorded jobs.
Camera preflight checks every reachable image branch before permitting
discrete yaw changes, and rejects camera inputs it cannot restore.

| Check                                      | Result                                       | Evidence                                                                                                                                                  |
| ------------------------------------------ | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Macro renderer                             | **191 passed / 20 files**                    | `/tmp/sentra-autonomy-final-frontend.log`; includes capture and recorded-job preparation guards.                                                          |
| Rust Macro services                        | **197 passed, 1 optional ignored, 0 failed** | `/tmp/sentra-autonomy-final-native.log`; includes all field routes, lifecycle, recognition, buffs, camera branches, alignment and moving-gather recovery. |
| Whole renderer types / Macro lint / format | Passed                                       | `/tmp/sentra-autonomy-final-types.log`, `/tmp/sentra-autonomy-final-eslint.log`, `/tmp/sentra-autonomy-final-format.log`.                                 |
| Strict Rust Clippy, including tests        | Passed                                       | `/tmp/sentra-autonomy-final-clippy.log`; no default desktop features.                                                                                     |
| Desktop compilation / Rust format          | Passed                                       | `/tmp/sentra-autonomy-final-desktop.log`, `/tmp/sentra-autonomy-final-rustfmt.log`; desktop includes Tauri commands and C++ build integration.            |

Only code checks/builds are authorized in this continuation. No app, reference
macro or game launch, live input/capture, permission changes, account data or
OS clipboard operations were performed. Field arrival is estimated, palette
alignment is heuristic, buff timing refreshes between compiled sections, and
client crash does not automatically rejoin. Collection destination paths do
not implement collection machines/minigames or autonomous planter scheduling.

Release build passed (optimized native stage **3m 22s**). The locally signed
bundle passes deep/strict signature verification and retains all 21 expected
native exports, the route/vision license notices and no obsolete platform
adapter. No post-build app launch was performed. App:
`/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`.
Executable SHA-256:
`10cc89e39cd0fc982cce886f24257e7eadc3be79f0cca96eccca11c48608ad5a`.
C++ engine SHA-256:
`062cfc413aea82abe2b3570b4640b543ede5ba646c347cda6dfba3c5d2df2d47`.
Persistent [bundle metadata](checkpoints/2026-12-02-autonomous-build.json)
records package, catalog and notice digests. Build/inspection logs are
`/tmp/sentra-autonomy-release.log` and
`/tmp/sentra-autonomy-verification.json`.

The REA server held no prior records when checked on December 2. Its empty
export `/tmp/sentra-revolution-autonomy-evidence-2026-12-02.json` is not new
reference evidence. Historical checkpoint identities below remain historical;
this continuation relies on vendored readable source and prior documented
findings rather than inventing retained observations. The empty session was
closed and reset.

## Previous checkpoint — compact controls and account setup, 2026-11-30

This checkpoint keeps Sentra's theme and existing operations while placing the selected field editor inside its ordered card, moving field actions into overflow, reducing default help text, compacting presets/collections and collapsing planter settings behind their control. Optional help closes when focus leaves or Escape is pressed; the footer responds to the actual pane width.

First-use account setup asks for the character's unbuffed BSS move speed, optional sprinkler hotbar key and key delay. Setup is stored independently of profiles/presets, gates BSS start and overrides imported account-dependent values. Field distances remain local to each field. Legacy moving-pattern timing is materialized once in saved profiles/presets; subsequent speed changes retain geometry. Invalid derived distances fail explicitly rather than clamp. Lua/stationary patterns ignore their unused legacy timing. Recorded travel sequences retain their original timings.

| Check                                    | Result                                             | Retained evidence / limit                                                                                                                                                                                                                                  |
| ---------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Macro renderer suite                     | **181 passed across 20 files**                     | `/tmp/sentra-macro-setup-final-frontend.log`; includes setup acknowledgment, stale-account/pending transfer guards, retained legacy draft geometry, repeated clean-draft speed changes, delete exclusion, inline cards and help dismissal.                 |
| Rust Macro services                      | **136 passed, 1 optional ignored, 0 failed**       | `/tmp/sentra-macro-setup-final-native.log`; covers account isolation, atomic migration, unknown JSON preservation, preset budget, unclamped bounds, stale root mirrors and recording activity.                                                             |
| Renderer types / lint / format           | Passed                                             | `/tmp/sentra-macro-setup-final-types.log`, `/tmp/sentra-macro-setup-final-eslint.log`, `/tmp/sentra-macro-setup-final-format.log`.                                                                                                                         |
| Rust desktop compilation / strict Clippy | Passed                                             | `/tmp/sentra-macro-setup-final-desktop.log`, `/tmp/sentra-macro-setup-final-clippy.log`; desktop check includes Tauri commands.                                                                                                                            |
| Isolated layout preview                  | No captured browser exceptions or control overflow | Sample data only; `/tmp/sentra-macro-ui-setup-complete.json`, `/tmp/sentra-macro-ui-final-narrow.json`. Narrow case: 940 px viewport, 540 px Macro pane, footer scroll/client widths both 540 px. Native setup/clipboard/input were mocked, not exercised. |
| Release bundle                           | Passed; local app signature verified               | `/tmp/sentra-macro-setup-release.log`, `/tmp/sentra-macro-setup-signature.log`, `/tmp/sentra-macro-setup-verification.json`; optimized native build 2m 35s.                                                                                                |
| Navigation investigation                 | Static analysis completed within documented bounds | [Navigation report](REVOLUTION_NAVIGATION.md); 19 retained REA records and one unresolved routing question saved to `/tmp/sentra-revolution-navigation-evidence-2026-11-30.json`. Exact current field routes and perception remain unresolved.             |

Final app: `/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`. Signed executable SHA-256: `7d4db7a9e2a446b2c9c45afc478a27312b78536bd69ab84282fc8d9c31461d56`. Packaged C++ engine SHA-256: `062cfc413aea82abe2b3570b4640b543ede5ba646c347cda6dfba3c5d2df2d47`; all 21 expected exports remain present, and no obsolete SentraPlatform library is packaged. The local ad-hoc app signature passes deep/strict verification.

No Sentra/Roblox/reference macro was launched for this checkpoint; no permissions, real account data, OS clipboard or gameplay input were exercised. The layout preview was a headless browser using sample data and mocked native calls. These checks do not establish that the game accepted input or that automatic all-field travel exists.

## Reference and conditions

| Item                             | Evidence / condition                                                                                                                                                                                                                                                                                        |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reference binary                 | `/Applications/Revolution Macro.app/Contents/MacOS/Revolution Macro`; universal SHA-256 `d10f602846d8b700fab35ea1eb316f0e0f5c23c8d3a488f124c312cb6207f25c`                                                                                                                                                  |
| Version identity                 | REA plist record `ev_ee8f1862679c9d6afe0d6cb3aa141ca6a3538b1f54cd7a22babc7084468309ef`; version `0.9d-hotfix2`, build `90402`                                                                                                                                                                               |
| Analysis identity                | REA artifact `ev_822ef725b9fb7f5563991752da6ef4e99e3ae3f8c65ca799f2fba5831cf3e2dc`; [retained identity/analysis narrative](../../native/macro/research/revolution-0.9d-hotfix2.md)                                                                                                                          |
| Live reference UI scope          | All six tabs; [subview/control inventory](../../native/macro/research/revolution-tab-matrix.md#expanded-live-tab-observations). No reference macro was started, no gameplay setting was changed, and runtime automation was not tested.                                                                     |
| Host                             | Historical current-app verification records macOS 27.3; [script audit](../../native/macro/research/revolution-script-compatibility.md) records build 26C5047e. The source audit did not repeat a host/OS probe.                                                                                             |
| Sentra architecture              | User-specified Tauri/Rust/React host and C++ native DLL/dylib. Historical November 28 reports refer to an earlier Rust execution-library build; those results do not verify a later C++ production migration.                                                                                               |
| Existing game-window observation | Read-only November 29 probe selected the visible 1470 × 878 game window at (0, 33), excluding five offscreen helper windows. This verifies the observed selection case; no input, route or gameplay was exercised.                                                                                          |
| Current-app input boundary       | `/tmp/sentra-macos27-patterns-verification.json` records missing **App control** and **Input Monitoring**. `inputSubmitted=false`, `permissionsChanged=false`, `liveGameInputVerified=false`, `realAccountsAccessed=false`. Permission results are specific to the executable/process identity at the time. |
| Factory defaults / ranges        | Not recovered. Selected existing user configuration is not a clean factory profile. Unknown values in the ledger remain unknown.                                                                                                                                                                            |

No credentials, account YAML, server-link contents or webhook values are included. The initial documentation baseline inspected repository sources and existing evidence/logs without running a build, reference macro or game-input exercise. Subsequent independently implemented ordered-field frontend checks are recorded separately below; historical results remain labeled historical.

## Code and deterministic evidence

These are **historical recorded checks**, directly read from the named logs, not fresh results for concurrent source changes. Counts overlap: the 25 BSS checks are included in the macro-suite coverage and must not be added to its 90.

| Check / scenario                        | Expected result                                                                                                          | Recorded actual result                                                                                 | Evidence and scope                                                                                                                                                                                                                           | Parity conclusion                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Renderer Macro regression suite         | Existing renderer checks pass                                                                                            | **117 passed across 13 files**, zero failed in final log                                               | `/tmp/sentra-macos27-patterns-frontend-final.log`; runtime 12.74 s is test-run duration, not macro performance                                                                                                                               | TESTED independent UI behavior only; no reference/game comparison                                        |
| Macro Rust host/compiler/service checks | Deterministic macro tests pass                                                                                           | **90 passed, 1 ignored, 0 failed**, 160 filtered                                                       | `/tmp/sentra-macos27-patterns-native-final.log`; ignored local-script probe is excluded from the pass count                                                                                                                                  | TESTED compiler/host logic only; no OS or game input proof                                               |
| BSS compiler/scheduler subset           | Balanced actions, calibration, schedule acknowledgment and invalid routes/settings checked                               | **25 passed, 0 failed**, 226 filtered                                                                  | `/tmp/sentra-macos27-patterns-bss-final.log`; subset rerun, not 25 additional independent features                                                                                                                                           | TESTED supplied-program semantics; no task-outcome recognition                                           |
| Renderer type checking                  | Type checking exits successfully                                                                                         | No diagnostic in successful retained type-check log                                                    | `/tmp/sentra-macos27-patterns-types.log`                                                                                                                                                                                                     | Compile/type proof only                                                                                  |
| Rust strict lint                        | Strict lint exits successfully                                                                                           | Successful completion, no warning/error in final log                                                   | `/tmp/sentra-macos27-patterns-clippy-final.log`                                                                                                                                                                                              | Static/code-quality proof only                                                                           |
| Earlier renderer attempt                | Same checks eventually pass                                                                                              | Earlier log contains one MacroTab failure and one transfer integration timeout; later final log passes | `/tmp/sentra-macos27-patterns-frontend.log` versus final log                                                                                                                                                                                 | Earlier failures are retained; final pass is the recorded later result, not evidence of game correctness |
| Local plaintext Lua compiler probe      | First and repeat/interrupted passes compile or explicitly reject unsupported feedback, balanced inputs, bounded duration | **14 of 15 supported**; `e_lol.lua` requires drift/alignment feedback and is rejected                  | [script compatibility record](../../native/macro/research/revolution-script-compatibility.md), `/tmp/sentra-macos27-patterns-verification.json`, source test `selected_installed_patterns_compile_or_report_documented_unsupported_feedback` | Compiler compatibility subset only; the normal 90-check run intentionally ignores this local-file test   |
| Lua isolation and limits                | No filesystem/network/process/package/application-state APIs; bounded source/memory/instructions/actions/time            | Passing deterministic cases listed in native final log                                                 | [compiler](../../src-tauri/src/services/macro_patterns.rs), [tests](../../src-tauri/src/services/macro_bss.rs)                                                                                                                               | Does not verify current Revolution motion or camera semantics                                            |
| Motion calibration                      | Half the supplied speed doubles commanded hold time; directions/releases balance                                         | Passing `macro_motion` cases in native final log                                                       | [motion source](../../src-tauri/src/services/macro_motion.rs)                                                                                                                                                                                | Commanded duration is not measured world displacement                                                    |
| Image-triggered return                  | Minimum gather time gates image branch; target branches reach cleanup                                                    | Passing `backpack_checks_honor_minimum_gathering_and_land_on_cleanup`                                  | Native/BSS final logs; [compiler](../../src-tauri/src/services/macro_bss.rs)                                                                                                                                                                 | No live backpack percentage OCR or observed conversion outcome                                           |
| Scheduled recorded job ordering         | Earliest due at safe boundary, stable planter-first tie, no starvation                                                   | Passing `earliest_due_collection_and_planter_run_at_safe_boundaries_without_starving_gathering`        | [host runtime](../../src-tauri/src/services/macros.rs), native final log                                                                                                                                                                     | Independent ordering; current-reference priority/preemption unknown                                      |
| Completion acknowledgment               | Stop/pause/error/held inputs never advance job cooldown; one completion consumed once                                    | Passing schedule regression cases in native final log                                                  | `complete_task`, `merge_schedule_completion`; source/retained log                                                                                                                                                                            | Playback completion only; does not prove reward collection or planter harvest                            |
| Failed save and concurrent edits        | Pending completion retained, bounded retry, unrelated/rescheduled profile edits preserved                                | Passing outbox/merge/idempotency cases                                                                 | Host/compiler sources, native final log                                                                                                                                                                                                      | Pending memory queue is not a crash-persistent pre-save journal                                          |
| Policy inspector                        | Missing/stale/unreachable observations cannot authorize decisions; supplied conversion/zone/commitment cases checked     | Eight named `macro_policy` checks passed in native final log                                           | [policy](../../src-tauri/src/services/macro_policy.rs), command reports `dispatchesInput: false`                                                                                                                                             | Analysis only; no detector or movement loop                                                              |
| Model manifest/import                   | Invalid digest/classes/dimensions rejected; verified import published                                                    | Two model-import/manifest checks passed in native final log                                            | [models service](../../src-tauri/src/services/macros/models.rs)                                                                                                                                                                              | No trained model accuracy, real inference result or detection parity established                         |
| UI isolated startup                     | Six Macro tabs load through real application IPC without using real account data                                         | Historical verification reports all six loaded and signature verified                                  | `/tmp/sentra-macos27-patterns-startup.json`, `/tmp/sentra-macos27-patterns-verification.json`; executable SHA-256 `1e2d5a98f4907ce38ca47d064028c52182492004497ab8c7f6522b78d4b20faf`                                                         | Startup proof for that artifact only; no later artifact or gameplay proof                                |

## Ordered-field frontend checks — current work

These checks were run during this work after adding the field-card editor. They exercise Sentra source behavior only. No reference card was edited and no game input or native build was performed by this investigator. Backend scheduling checks are recorded in their separate current-work section below; profile-file transfer and final packaged desktop results remain separately tracked.

| Check                           | Conditions / expected result                                                                                                                                                  | Actual result                               | Evidence / boundary                                                                                                                                                       |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full renderer Macro suite       | Existing UI regressions plus six ordered-field cases                                                                                                                          | **123 passed across 14 files**, zero failed | `/tmp/sentra-parity-ordered-fields-frontend.log`, `npx vitest run src/renderer/src/features/macro --maxWorkers=1`; 13.92 s is test-run duration, not gameplay performance |
| Focused field/pattern suite     | Six field cases plus three existing asynchronous pattern cases                                                                                                                | **9 passed across 2 files**, zero failed    | `GatherFields.test.tsx` and `PatternLibrary.test.tsx`                                                                                                                     |
| Field snapshot and addition     | Exclude loops/planters/collections/nested rotation; deep copy consumables; preserve existing card; new distinct field clears both routes; duplicate retains same-field routes | Passed                                      | New field tests; this verifies profile construction, not route correctness                                                                                                |
| Selected field and global edits | Only selected snapshot changes; global round count/schedules preserved; legacy no-rotation edit returns legacy profile                                                        | Passed                                      | New field helper tests                                                                                                                                                    |
| Reorder/delete/limits           | Stable IDs retain selection during movement; last field cannot be removed; at most 16; unavailable UI cannot mutate                                                           | Passed                                      | New controlled editor tests; order controls are earlier/later buttons, reference drag behavior is not reproduced                                                          |
| Per-card routes/backpack        | Editing second card does not change first; switching shows the correct stored trigger                                                                                         | Passed                                      | Controlled BssSettings UI test; no template capture or route execution                                                                                                    |
| Async pattern import            | Result started for first card cannot mutate another after card switch                                                                                                         | Passed                                      | Controlled deferred preview result, keyed PatternLibrary instance                                                                                                         |
| Renderer types                  | Current frontend compiles without type diagnostics                                                                                                                            | Passed                                      | `npm run typecheck`                                                                                                                                                       |
| Focused lint                    | Field editor/helper/tests, BssSettings and types pass lint                                                                                                                    | Passed                                      | `npx eslint` on the five touched frontend files                                                                                                                           |

The first focused attempt found a case-insensitive module-name collision between `GatherFields.tsx` and `gatherFields.ts`, plus an unavailable test matcher. The helper was renamed to `gatherFieldSettings.ts` and assertions use the project's existing matcher set; the recorded passes follow those fixes. No unresolved failure from that attempt remains.

Fresh coordinator verification after profile-transfer integration: **125 renderer tests passed in 14 files** (`/tmp/sentra-cpp-field-rotation-frontend-final.log`). This includes the ordered-card export round-trip/privacy checks and rejection of exports larger than the 4 MiB importer limit. Whole-frontend TypeScript and focused Macro ESLint checks passed (`/tmp/sentra-cpp-field-rotation-typecheck.log`, `/tmp/sentra-cpp-field-rotation-eslint.log`). Strict Rust host Clippy with lib/tests passed (`/tmp/sentra-cpp-field-rotation-clippy-final.log`). An initial compiler attempt stopped without an actionable diagnostic while disk space was low; after removing only old generated incremental caches, the retry exposed a test initializer style warning. That initializer was corrected before the final strict pass.

## C++ native and ordered-field backend checks — current work

The native owner ran the C++ checks; this investigator read their final logs, exported-symbol files and dependencies. The coordinator confirmed the final Rust host/compiler result. These are separate from the historical Rust execution-library evidence and from a packaged desktop verification, which is still pending at this checkpoint. No Windows native run, ONNX-enabled inference, physical receiver input or game behavior was exercised.

| Check                              | Expected / scope                                                                                                                  | Recorded actual result                                                                              | Evidence / limit                                                                                                                                                                                          |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| macOS ARM64 C++ regression targets | Runtime adapter cases and window matching pass                                                                                    | **2/2 CTest suites passed**; runtime output reports **16 scenarios**, window output **7 scenarios** | `/tmp/sentra-cpp-arm64/Testing/Temporary/LastTest.log`; runtime explicitly states OS input/Roblox not exercised                                                                                           |
| macOS Intel C++ regression targets | Same scenario sets compile/run for x86_64                                                                                         | **2/2 CTest suites passed**; 16 runtime + 7 window scenarios                                        | `/tmp/sentra-cpp-x86_64/Testing/Temporary/LastTest.log`; these repeat the scenario sets on another architecture and are not additional unique features                                                    |
| Runtime additions                  | Expand retained C++ deterministic coverage                                                                                        | Owner reports ten additional runtime cases, reaching sixteen total                                  | [runtime tests](../../native/macro/tests/runtime_test.cpp); includes ownership, focus/identity, recording interleavings, image timing/memory and shutdown cleanup. No OS acceptance claim                 |
| Public ABI                         | All required `sm_*` symbols present for both dylibs                                                                               | **21/21 exports each**                                                                              | `/tmp/sentra-cpp-arm64/abi-symbols.txt`, `/tmp/sentra-cpp-x86_64/abi-symbols.txt`; symbols present is not an exercised application call                                                                   |
| Native dependencies                | C++ production library does not depend on old SentraPlatform adapter                                                              | Both dependency lists show system frameworks, libc++ and system libraries; no SentraPlatform        | Both `/tmp/sentra-cpp-*/dependencies.txt`, independently read with `otool -L`; not proof of final app resource packaging                                                                                  |
| Production build selection         | Desktop build selects C++ kernel and removes obsolete adapter artifact                                                            | Source now sets `SENTRA_PLATFORM_ONLY=OFF` and copies `SentraMacro` DLL/dylib, removing old adapter | [build script](../../src-tauri/build.rs); final packaged desktop verification pending                                                                                                                     |
| Rust host/compiler/service suite   | Current field-card validation and scheduler regressions plus existing checks pass                                                 | **95 passed, 1 ignored, zero failed**, 150 filtered                                                 | `/tmp/sentra-cpp-field-rotation-native.log`, coordinator-confirmed final result; no live input                                                                                                            |
| Per-card validation/preflight      | Validate every card, unique bounded IDs, 16 maximum, paired routes for multiple cards, exact account routes including later cards | Passed named deterministic cases                                                                    | `ordered_fields_validate_every_card_and_require_individual_routes`, `field_rotation_preflights_later_routes_and_uses_first_card_for_direct_cycles`                                                        |
| Round and task state               | A loop means a full field round; advance only after released native completion; scheduled jobs do not consume field position      | Passed named deterministic cases                                                                    | `ordered_fields_complete_a_round_and_only_advance_after_released_completion`, `ordered_fields_keep_the_next_card_across_a_scheduled_job`; playback completion still does not establish world/task outcome |
| Live anchor edit guard             | Changing manual-field versus hive-based starting anchor requires stop/start; invalid saved changes cannot replace active config   | Passed named deterministic guard                                                                    | `live_profile_edits_cannot_change_the_calibrated_starting_anchor`; does not measure actual anchor/calibration                                                                                             |
| Profile export size                | Oversized serialized card/script profile is rejected above 4 MiB                                                                  | Passed current renderer transfer suite (included in 125 tests)                                      | [profile serializer](../../src/renderer/src/features/macro/api.ts); import file/text size also bounded                                                                                                    |

Inspected native library SHA-256: ARM64 `6991f6d7bfbfac168926f58e968c658147df707ed2620b6caace0508f8a006c5`; x86_64 `3b437a734d922f3be5c4d8398dfc5b3b0f050495241bde1b7f161fdeaa2fb676`. These identify the standalone artifacts observed at this checkpoint, not a complete app bundle.

Reproduce both native architectures separately by adding `-DCMAKE_OSX_ARCHITECTURES=arm64` or `-DCMAKE_OSX_ARCHITECTURES=x86_64` to the CMake recipe below and using distinct build directories. Inspect the actual produced libraries with `nm -gU <library>` and `otool -L <library>`. Such inspection checks ABI/dependency metadata; game acceptance and packaged-app loading need separate observations.

## Observational evidence

| Scenario                                                           | Expected observation                                                                     | Actual observation                                                                                                                                                                             | Evidence                                                                                                                 | Remaining discrepancy                                                                                                                    |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| Field-card documentation/UI                                        | Ordered cards, per-card settings and card operations identified                          | Official guide documents order/add/drag/settings; installed six-dot menu shows Copy/Paste/Delete/Default, Add shows 17 icons in five bee-zone groups; inline current values recorded in ledger | [official guide](https://revolutionmacro.com/docs/gathering/choose-fields-and-patterns/), root UI-2026-11-29 observation | No edit, add, drag, copy/paste/delete/default activation or game run; displayed state is not factory defaults; 95% semantics unconfirmed |
| Installed reference UI                                             | Identify controls and exposed workflows                                                  | Gather/Collect/Planters/Status/Tools/Settings and documented children visible                                                                                                                  | [six-tab inventory](../../native/macro/research/revolution-tab-matrix.md)                                                | Controls were not executed; factory defaults, ranges, validation and failure recovery remain unknown                                     |
| Reference keyboard targeting                                       | Determine API path without claiming game acceptance                                      | Static ARM64 disassembly shows `CGEventPostToPid` for nonzero PID and global posting for zero PID/special handling                                                                             | [REA comparison](../../native/macro/research/revolution-0.9d-hotfix2.md); `_send_key_event`, addresses recorded there    | Static API choice does not establish unfocused Roblox acceptance or isolation                                                            |
| Reference mouse path                                               | Determine API path                                                                       | Static routine reads global pointer and uses global `CGEventPost`                                                                                                                              | Same comparison, `_mouse_down`                                                                                           | No per-client independent mouse behavior proven                                                                                          |
| Controlled Cocoa capture                                           | Two newly acquired frames from same controlled window change when it renders differently | Source window matched; timestamps advanced; changed pixels observed                                                                                                                            | [capture JSON](../../native/macro/compatibility/macos-arm64-capture.json)                                                | This is a Cocoa receiver; `robloxCompatibility=notTested`. No current real-game freshness claim                                          |
| Controlled focused input (historical Rust production artifact)     | Receiver observes physical key/button actions and releases                               | **permissionRequired**, no receiver input submitted                                                                                                                                            | [explicit-focus JSON](../../native/macro/compatibility/macos-arm64-explicit-focus.json)                                  | Missing permissions blocked before exercise; no input latency, focus cleanup or game acceptance measured                                 |
| Foreground Roblox navigation/gathering                             | Real character completes same reference task from matched anchor/camera/speed/settings   | **NOT TESTED**                                                                                                                                                                                 | No paired gameplay record                                                                                                | No navigation reliability, gather rate, boundary correction or full-cycle result                                                         |
| Planter placement/growth/harvest                                   | Recognized identity/state and reference-equivalent decisions                             | **NOT TESTED / implementation absent**                                                                                                                                                         | Ledger PLN rows                                                                                                          | A scheduled recorded routine and due timestamp are not growth/nectar/harvest observations                                                |
| Quests, Memory Match, Auto-Jelly, boosters, RBC, Tad Sync, hopping | Real game state recognized, resources bounded, task outcomes compared                    | **NOT TESTED / autonomous implementations absent**                                                                                                                                             | Ledger feature rows                                                                                                      | Recorded-route categories cannot establish those autonomous features                                                                     |
| Multiple clients, background/minimized input, physical isolation   | Independent action/cursor state accepted without interference                            | **UNSUPPORTED / not verified**                                                                                                                                                                 | [capability scenarios](../../native/macro/compatibility/macos-arm64-capabilities.json)                                   | Focused backend uses one global owner; supported independent background delivery is not demonstrated                                     |

## Reproduction commands for code checks

Run from the repository root. These are reproducible **recipes**, not claims that they were run during this documentation pass. Source changes after historical logs may change the test count. Native desktop tests require the platform toolchain and can build native artifacts.

```sh
npm run typecheck
npx vitest run src/renderer/src/features/macro --maxWorkers=1
cargo test --manifest-path src-tauri/Cargo.toml --lib services::macro
cargo test --manifest-path src-tauri/Cargo.toml --lib services::macro_bss
cargo clippy --manifest-path src-tauri/Cargo.toml --lib --tests -- -D warnings
```

The first Rust filter covers names beginning with `services::macro`, including BSS, patterns, clients, motion, policy, model service and host runtime. Do not sum an independently rerun subset into that filter's count. The isolated local-script test is intentionally opt-in and reads the selected local files without copying, executing them in the game, starting Revolution or sending input:

```sh
SENTRA_PATTERN_FIXTURE_DIR='/Users/admin/Library/Application Support/RevolutionMacro/Patterns/gather' cargo test --manifest-path src-tauri/Cargo.toml --lib selected_installed_patterns_compile_or_report_documented_unsupported_feedback -- --ignored --nocapture
```

That probe currently expects exactly fifteen `.lua` files and fourteen supported scripts. A changed local catalog requires recording its new identities and reviewing the expectation; changing the expected count to force a pass would not establish compatibility. The opaque `patterns.bin` is not decoded or imported.

For the C++ kernel/window-matching regression targets:

```sh
cmake -S native/macro -B /tmp/sentra-parity-native-check -DSENTRA_MACRO_TESTS=ON -DCMAKE_BUILD_TYPE=Release
cmake --build /tmp/sentra-parity-native-check --config Release
ctest --test-dir /tmp/sentra-parity-native-check -C Release --output-on-failure
```

Those regression targets use controlled/fake platform inputs where specified. A green CTest result does not measure Roblox input delivery, game timing or reference navigation. Desktop packaging must additionally confirm the actual loaded DLL/dylib identity and ABI after any backend migration; historical Rust-library artifacts cannot validate a newly selected C++ production binary.

## Required paired behavioral comparisons

Each item below remains unexecuted unless a later result explicitly records reference and Sentra observations. Each run needs reference/app executable hashes, account alias without credentials, OS/hardware, actual field, start anchor, movement speed, camera/window/UI scale, exact nonsecret configuration, timestamped raw observations, expected result, actual result, and discrepancy. Keep input permissions and model/dataset identities attached to that run.

| Comparison                | Same conditions / method                                                                                                                   | Required output                                                                                    | Current result                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| Configuration semantics   | Clean reference profile; exercise each control at valid/boundary/invalid values and compare persistence/conditional visibility             | Documented factory default, units/range, validation and dependency transitions for every row       | NOT TESTED; defaults/ranges UNKNOWN                                  |
| Focused keyboard/mouse    | First controlled receiver, then authorized focused game at matched exact window; observe actual down/up/click response and cleanup         | Received-event/game-outcome trace; separate submitted, OS accepted and application observed states | BLOCKED in retained focused receiver evidence; game NOT TESTED       |
| Frame freshness           | Change controlled visible content and real game state between captures; record window/frame IDs, acquisition timestamps and changed pixels | Fresh/stale classifications with false-positive cases                                              | Controlled Cocoa pass only; Roblox NOT TESTED                        |
| Detector accuracy         | Same held-out annotated real frames, class taxonomy, UI scales and thresholds                                                              | Per-class precision/recall/AP, false positives/negatives and dataset/model hashes                  | NO VALIDATED DATASET OR BSS MODEL; no accuracy numbers               |
| Detector latency          | Same frame stream and model/provider; warm-up, repeated measured calls, CPU/GPU/thread/resource settings                                   | Measured percentiles, dropped/stale frames, per-client association                                 | NOT MEASURED                                                         |
| Gathering and navigation  | Same field/pattern/duration/speed/camera/start, interruptions and obstacles; observe trajectories/outcomes                                 | Task success/reliability, actual returns, correction and recovery traces                           | NOT TESTED; dynamic navigation/detection absent                      |
| Planter decisions         | Same real inventory, placed/grown planters, nectar state and scheduled interruptions                                                       | Placement/harvest decisions and recognized completion comparison                                   | NOT TESTED; measured state/optimizer absent                          |
| Task scheduling/recovery  | Same due tasks, priority, disconnect, failed capture, death/stuck and interrupted task                                                     | Transition trace including retry/preempt/resume/stop and bounded cleanup                           | Deterministic independent scheduler only; reference behavior UNKNOWN |
| Utility resource limits   | Same observed menus, item inventory and stop criteria for jelly/boost/RBC/Tad/hopping                                                      | Exact resource consumption, recognized outcome and safe stopping/recovery                          | NOT TESTED; autonomous utilities absent                              |
| Resource usage            | Same task, elapsed duration, OS/hardware, client count, model/provider and FPS; capture actual counters                                    | CPU, GPU and memory series with tool/sample interval                                               | NOT MEASURED; no fabricated benchmark                                |
| Experimental multi-client | Supported mechanisms only; observe distinct simultaneous inputs/cursors and fresh window streams plus physical-device interference         | Per-client received effects and isolation/failure evidence                                         | UNSUPPORTED / NOT VERIFIED; standard focused mode takes priority     |

## Evidence retention

Local REA checkpoints existed and their JSON metadata was read during this documentation pass; bodies were not copied into these documents. They are ephemeral, not repository attachments. Format `2` record counts and SHA-256 are:

| Local checkpoint                                                 | Records | SHA-256                                                            |
| ---------------------------------------------------------------- | ------: | ------------------------------------------------------------------ |
| `/tmp/sentra-revolution-evidence-2026-11-28-final.json`          |       9 | `74be0b8342a4caee7576f7b156c5b4440cd28fe82275b8d29289ec88e6a072ef` |
| `/tmp/sentra-revolution-ui-evidence-2026-11-28.json`             |      10 | `bde66e0bf448b2b5dfd5e2e90af3af10c392716c6cd3129a876479ca9045355c` |
| `/tmp/sentra-revolution-pattern-evidence-2026-11-29.json`        |      12 | `571c0c295311e61d224501e67c656595069bd1afe6130444a465c752fe009b71` |
| `/tmp/sentra-revolution-ordered-fields-evidence-2026-11-29.json` |      13 | `a3fc2a7cadd595e2ae998b727e50cacfe726ecb3469c16ae0aed3eb9a809616e` |

The ordered-fields checkpoint additionally retains one explicit REA unknown, `unk_25362f50c0ee2cc6a616883e79107b178a3e0d6a8bec394d8e67af4f08f3a005`: current built-in navigation paths are unproven; no bypass or opaque-route extraction established them. The coordinator saved the checkpoint and reset the investigation. Checkpoint hashes are the bytes observed during this pass; re-saving can change them.

The retained installed-pattern inventory evidence is `ev_71a7f53ef8a2658dde17535e980b19dddf95b8feeff5d26e589a1dec430792d5`; inventory directory metadata/range identity `a176b35a7cc11cfed6d69f033bdc5caa3baa6c0416daffa3847e89791fb879bd` is not a complete script-content digest. The opaque packed routes SHA-256 `9ba1b67fa8f31b61049626914db1bb9df1cc41142af6c1f92136b4568ed0bd4b` identifies inspected bytes only; high entropy and failed ordinary decompression do not identify its format or establish navigation coverage.

No detection score, task success rate, game latency, CPU/GPU/memory benchmark, current model capability, minimized compatibility or complete parity result is inferred from build success or source inspection.

## Packaged desktop check — 2026-11-29

The coordinator built the release app with the C++20 production engine, applied a local ad-hoc development signature, and verified it with `codesign --verify --deep --strict`. The packaged resources contain the C++ `libSentraMacro.dylib` with 21 `sm_*` exports and no obsolete `libSentraPlatform.dylib`; process-file inspection confirmed this packaged library was loaded.

An isolated, empty-account startup opened all six Macro tabs. Actual UI actions added Dandelion after Sunflower, changed only Dandelion to two minutes, reordered it first, and confirmed Sunflower retained five minutes. Settings exposed per-card route and backpack selectors; Collect exposed per-card hotbar selection. No profile was saved, no account was added, no game input was sent, and no permission was requested or granted. The isolated process was then stopped. The rebuilt app still reports missing **App control** and **Input Monitoring**. Real game movement and comparative navigation remain unverified.

Release evidence: `/tmp/sentra-cpp-field-rotation-release.log`, `/tmp/sentra-cpp-field-rotation-verification.json`, `/tmp/sentra-cpp-field-rotation-startup.log`. Executable SHA-256 `8c04676d3b269c814d8f442df973bd4953932e7bdf7143f18d525ec92e1846d4`; packaged signed C++ dylib SHA-256 `062cfc413aea82abe2b3570b4640b543ede5ba646c347cda6dfba3c5d2df2d47`. Standalone pre-signing hashes earlier in this report identify different artifacts, not discrepancies. The usable app is `/Users/admin/Downloads/sentra-main/src-tauri/target/release/bundle/macos/Sentra.app`.

## Field controls — code-only continuation

The user chose **Continue code work only** after the packaged desktop permission check. No additional app launch, clipboard read/write, OS permission request, game capture or game input is authorized/performed by these checks.

Implemented HTML drag ordering, native Rust system-clipboard Copy/Paste using a versioned Sentra field envelope, and per-account field defaults with explicit save/apply controls and new-field initialization. Reference clipboard interoperability and automatic fallback while gathering remain outside this implementation. The clipboard dependency is pinned `arboard = 3.6.1` with default/image features disabled; its [public API](https://docs.rs/arboard/3.6.1/arboard/struct.Clipboard.html) supplies text access. Source API integration is distinct from an exercised OS clipboard.

Fresh deterministic results: **130 renderer tests / 14 files**, **102 Rust host/compiler/codec tests passed, 1 ignored**, whole frontend typecheck and focused ESLint passed; strict headless Rust Clippy passed. Logs: `/tmp/sentra-field-controls-frontend.log`, `/tmp/sentra-field-controls-native.log`, `/tmp/sentra-field-controls-types.log`, `/tmp/sentra-field-controls-lint.log`, `/tmp/sentra-field-controls-clippy.log`. Native codec tests cover valid roundtrips, nested-profile rejection, unrelated/oversized content, version rejection and invalid settings without accessing the OS clipboard. Default validation covers all cards, 17 unique fields, structural settings, no inherited live schedules and deferred dormant route checks. A final desktop build is tracked separately in `/tmp/sentra-field-controls-release.log`; the earlier packaged/UI observations do not validate these later controls.

The code-only desktop release build completed successfully (1m50s native release stage), and its ad-hoc signature passed strict verification. The new package retains 21 native exports and contains no obsolete platform adapter. No post-update app launch or OS clipboard exercise was performed. Evidence: `/tmp/sentra-field-controls-release.log`, `/tmp/sentra-field-controls-verification.json`. New executable SHA-256 `07f2666a56de5221035ae150588f8bfa9cdb91c7ba50d1ba0c5e02ff2b769931`; signed native dylib SHA-256 `062cfc413aea82abe2b3570b4640b543ede5ba646c347cda6dfba3c5d2df2d47`. Earlier UI observations apply to the earlier ordered-field build, while the later drag/clipboard/default controls have code-check evidence only.

## Named presets and routine priority — code-only continuation

User asked to continue with other features, preserving the prior code-only preference. Added account-local preset create/update/rename/delete/draft-load and due-routine category priority. No app launch, game capture/input, reference mutation, permission request or live clipboard operation was performed for this continuation.

Fresh checks: **148 renderer tests in 17 files passed**, **116 Rust Macro/service/compiler tests passed, 1 optional probe ignored**; whole frontend typecheck, Macro ESLint, and strict headless Rust Clippy passed. Logs: `/tmp/sentra-presets-priority-frontend.log`, `/tmp/sentra-presets-priority-native.log`, `/tmp/sentra-presets-priority-types.log`, `/tmp/sentra-presets-priority-eslint.log`, `/tmp/sentra-presets-priority-clippy.log`. The new preset component has 13 mocked IPC/race cases; native preset service has nine pure tests. These are included in the totals, not additional counts.

Coverage includes ownership/names/capacity/reference validation, zero-image sentinels and stale outer mirrors, missing images, budget-failure atomicity, cooldown preservation, pending-completion overlays, stale scoped mutations/list refreshes, draft-only loads, parent playback/file-import busy gates, due/disabled/future task priority, planter route account/speed/loop/release checks, actual-card hive readiness and preset-record IDs not shadowing recorded programs. Command integration atomically rechecks account presence with its compare-and-save; lock-order source audit retains the existing engine→store order. No real user data or storage fixtures were read.

Full desktop build is tracked in `/tmp/sentra-presets-priority-release.log`. Pure/UI tests do not establish OS input or full Revolution parity; reference active preset identity, footer switching, preset-format interoperation, general task-phase interruption, autonomous navigation and trained recognition remain pending.

The presets/priority desktop release completed successfully (5m08s native compilation stage); the locally signed bundle passed strict signature verification. Its native resource retains 21 exports and contains no obsolete platform adapter. No app launch or gameplay test followed this code-only build. Metadata: `/tmp/sentra-presets-priority-verification.json`; executable SHA-256 `ff64ff49125b21adf6688540c9823f9309cc8949b2fb8341b6d9b4b5f6bad11a`, signed C++ dylib SHA-256 `062cfc413aea82abe2b3570b4640b543ede5ba646c347cda6dfba3c5d2df2d47`. Reference evidence retained/reset to `/tmp/sentra-revolution-presets-priority-evidence-2026-11-29.json` (13 records, one navigation unknown); that checkpoint does not establish new preset runtime parity.

## Full-profile clipboard and named preset transfers — code-only continuation

Implemented full current-profile Copy / Import from clipboard, library duplication, named file import, and selected saved-preset file export. No actual app, OS clipboard, file-picker/download UI, permissions, game capture or game input was exercised. Existing native clipboard access is reused; native codecs and mocked UI/IPC behavior are tested independently. Named library imports do not change the active saved profile or editor. Whole-profile clipboard import follows existing profile import semantics and persists the selected account before applying the returned settings.

Fresh renderer result: **160 passed in 17 files** (`/tmp/sentra-preset-transfer-frontend.log`). Added eight preset-library cases (21 total) and four ProfileTransfer cases; these are included in the 160 total. Macro ESLint and whole-frontend typecheck passed (`/tmp/sentra-preset-transfer-eslint.log`, `/tmp/sentra-preset-transfer-types.log`). Initial host checks passed 122 tests, then 123 after field-codec fixes; final checks after the nested-shape guard are tracked in `/tmp/sentra-preset-transfer-native-verified.log` and `/tmp/sentra-preset-transfer-clippy.log`.

Independent review identified two adjacent field-codec defects: an empty field object could acquire fabricated defaults/identity, and script-validation errors could reveal identifiers from clipboard text. Required-shape guards and fixed decode-error messages close both; matching guards also reject incomplete nested cards, jobs, hotbar rules and calibration in full profiles. Pure tests cover these cases without reading or changing the OS clipboard. A parser delimiter typo was caught by formatting and corrected before compilation.

New native preset tests verify saved-versus-current source isolation, original preservation, stable/new IDs, exact saved deadlines, ownership, duplicate names, capacity/storage guards, and rescue export with missing local references. UI tests verify bounded JSON/version validation, captured account/name, cancellation on account/disabled/unmount changes, selected-source export, pending exclusivity and unchanged editor/active profile. Native active-profile imports now use the account-aware atomic commit helper; no real account store was used in these checks.

Final host result after nested-shape validation: **123 passed, 1 ignored, zero failed** (`/tmp/sentra-preset-transfer-native-verified.log`). Strict Rust Clippy with lib/tests passed (`/tmp/sentra-preset-transfer-clippy.log`); the logged lock waits are Cargo coordination, not application behavior. Final frontend result remains **160 passed / 17 files**, with typecheck and Macro ESLint passing. No frontend source changed after that pass. The expanded native cases also reject empty nested cards/defaults/jobs/hotbar rules so serde cannot manufacture unrequested settings from incomplete clipboard payloads.

During release compilation, a separate read-only hotbar continuity audit identified the cycle-reset/dispatch-evidence gap and retained a future design in the parity matrix. No hotbar source was changed and no timer continuity or game-use result is claimed for this release.

The full desktop release completed successfully (31m47s native release stage under the current host workload). Its local ad-hoc signature passed strict verification. The packaged C++ library retains 21 exports and no obsolete platform-adapter library. No post-build app launch, OS clipboard exercise or game input was performed. Artifact verification: `/tmp/sentra-preset-transfer-release.log`, `/tmp/sentra-preset-transfer-verification.json`; executable SHA-256 `371e475df3ce7b13f09b059530d6d96cea570f97d762bdfd6152e7e54d7d82fc`; signed C++ dylib SHA-256 `062cfc413aea82abe2b3570b4640b543ede5ba646c347cda6dfba3c5d2df2d47`. Only this run's own Cargo/compiler processes had normal background scheduling requested during the long build; user applications and system security settings were unchanged. Reference checkpoint retained/reset at `/tmp/sentra-revolution-preset-transfer-evidence-2026-11-29.json` (13 records, one existing navigation unknown). The later hotbar findings are primary-document/source analysis, not new shipped-runtime evidence.

## Camera Reset, Native `.lua` Routes, and Sentra Exclusive Features — 2026-12-04

- **Root fixes (camera spin, reset loop, Retina vision, pathing)**:
  - Set `SCStreamConfiguration.colorSpaceName = kCGColorSpaceSRGB` and `CGColorSpaceCreateWithName(kCGColorSpaceSRGB)` in `native/macro/macos/platform.mm` to eliminate Display P3 color skew on macOS ScreenCaptureKit frames.
  - Bundled 9 GPL-3.0 `rev-*` prompt/hive bitmaps in `native/macro/navigation-assets/`, widened HUD shift tolerances (`0.875` Retina scaling, `allowed_misses = 10%`, `min_contrast = 24`), and added `occupied_hive` + `press_e` detection with `rev-press-e.rgba` fallback.
  - Removed `.` camera-spin probes and the post-alignment 180° hive flip in `src-tauri/src/services/macros/autonomy.rs`, replacing them with zoom-only `reset_camera_actions()` preserving hive-facing `yaw = 0`, added `DiscoverSlot` (`1..6`) for pre-claimed hives, lowered respawn fallback grace to `4500ms`, extended collection travel budget to `600s` via `set_travel_timeout_ms`, added wall-aligned `finish_yaw_only` in `macro_path_integrity.rs`, enabled optional `allow_drift_fallback` (`e_lol.lua`), and bundled fallback patterns.
- **Native Sentra `.lua` route catalog**:
  - Removed `native/macro/routes/natro/` and all 65 `.ahk` route files (`gtf-*.ahk`, `wf-*.ahk`, `gtc-*.ahk`).
  - Migrated all 65 routes (17 `fields/*.lua`, 17 `returns/*.lua`, 31 `collections/*.lua`) into Sentra's native `.lua` route DSL compiled into `catalog.json` (`field:*`, `return:*`, `collect:*`) via `native/macro/routes/generate_catalog.mjs`, retaining GPL-3.0 provenance in `native/macro/routes/NOTICE.md`.
- **UI parity & Sentra-exclusive features**:
  - Expanded Collect UI to all 31 grouped built-in destinations (`COLLECTION_CATEGORIES`), added curated Quick-Packs (`+ Dispensers`, `+ Memory Match`, `+ Passes & Buffs`, `+ Beesmas`), status filters (`All` / `Enabled` / `Due now`), and `.lua` file badges.
  - Added `preview_route` (`routePreview` command) in `macro_routes.rs` powering interactive 2D `.lua` travel path traces (`To field` / `Return`), Walk-vs-Cannon ETA comparisons, Planter `Ready now` + live ETAs, Pattern `@Settings` `"With defaults"`, and Status `Session telemetry`.
- **Checks**: Re-verified CMake native build, `generate_catalog.mjs --check`, `check:contracts`, `npm run typecheck`, Macro ESLint, Vitest (`20/20` files, `205/205` tests), Rust `cargo test --lib` (`405 passed; 0 failed`), ignored installed-pattern compilation test (`15/15` installed patterns), strict `cargo clippy --lib --tests -- -D warnings`, and production macOS bundle build. Live Roblox gameplay execution remains unverified in test harness.
