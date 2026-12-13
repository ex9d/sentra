# Autonomous BSS route sources

The original route translation (2026-12-01) used static source analysis. Later
checks below distinguish static executable evidence from offline image tests;
none of these checks launched or controlled Roblox.

## Gather field position

In **Macro → Gather**, each card can save a **Field position** and a distance
of 1–16 whole studs per axis (8 by default). **Center** is the authored
outbound endpoint, not the measured center of the field. Directions use the
arrival camera; changing the Gather pattern's rotation does not rotate the
offset.

Only Rectangle, Snake, and Stationary use the offset, and only with saved
Automatic travel. The Gather batch walks out before sprinkler/tool use and
retraces the offset after tool cleanup on either a timed or backpack exit.
These walks do not count toward the Gather or hotbar clock. Center adds no
walk, and recorded travel and Lua keep their original anchors. The authored
outbound and hive return routes are unchanged. See the
[offline audit](../SENTRA_AUDIT.md#follow-up--gather-field-position) for evidence
and limitations.

## Gather input and compact preview — 2026-12-08

- **Click equipped tool** defaults on per field. The Gather planner brackets
  existing waits with private native controls, after travel and sprinkler
  setup and before return. The engine sends 50 ms left-button pulses with at
  least 200 ms released between pulses, without rebasing the calibrated walk
  deadlines. It releases the button before a backpack image check and on Pause,
  Stop, Release All, or focus loss. Resume does not replay a held click;
  Release All clears the current batch's click schedule.
- **Shift Lock** defaults off per field and requires automatic travel. At the
  field, a fresh enabled-icon match permits Gather; otherwise Sentra taps Shift
  once and requires the icon within six fresh reads. If it cannot confirm the
  icon, it stops with instructions. A paused tap is not replayed. Return still
  uses the travel check, where only a positive enabled-icon match warrants a
  Shift tap; lack of a match is not proof the setting is off.
- The on-demand preview caps built-in and script canvases at **160 × 160 px**
  and the opened panel at **256 px** wide. Built-in Gather, To field, and Return
  views and the script refresh control remain available. No authored Lua routes,
  camera taps, or return shortcuts changed. The synthetic Pine Tree trace
  exercises Gather setup and return to the newly claimed Hive 2 using simulated
  movement and prompt results, not game input.

See the [Gather verification results](PARITY_TEST_RESULTS.md#gather-tool-clicks-shift-lock-and-compact-preview--2026-12-08)
for local macOS input and renderer evidence. Neither establishes live tool or
route behavior in Roblox.

## Planter paths and Gather layout — 2026-12-07

The missing paths were a Sentra integration bug: Planters listed only saved
recordings, and automatic travel rejected enabled planter jobs, even though
Sentra already packaged outbound paths for all 17 fields.

### Comparison evidence

| Source                                                | Observed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Not established                                                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Shipped Revolution frontend**, macOS `0.9d-hotfix2` | Extracted from the universal executable (`d10f602846d8b700fab35ea1eb316f0e0f5c23c8d3a488f124c312cb6207f25c`). All 123 files matched the embedded Go digests and were identical across ARM64 and x86_64. REA frontend record: `ev_183c50610495c14bbe5e684402d0dd7e21c8599b2600133dfe354f56906c3be5`. The shipped code rendered stacked Gather cards with a left toolbar and a zone-grouped field picker, and a three-lane Planters timeline with `Add Track` and settings on the right, using a synthetic native bridge. | Native execution, real schedules, and what happens in Roblox. No packaged assets were added to Sentra in this pass.    |
| **Shipped Revolution Go executable**                  | REA recovered string candidates such as `AutoPlanters`, `PlanterSolver`, `planter-search`, `plant-planter`, `harvest-planter`, `planter-health` and paths under `gather/`. Records: `ev_bcc69d93c316bd1b9d7a7541c4d354265e6207c7ba69891fe444843e9125288d`, expanded strings `ev_e3b1a1ffdc77a0b5255bb9f78023a5ae3f5472f5da2a7ad012444f6205f789f8`.                                                                                                                                                                      | Strings do not recover call order, detector logic, timing, or the solver.                                              |
| **Older public Revolution source**, January 2025      | [`3f890744b55a`](REVOLUTION_NAVIGATION.md) has only a package declaration in `macro/planter/planter.go`.                                                                                                                                                                                                                                                                                                                                                                                                                | This older snapshot cannot explain the installed planter runtime.                                                      |
| **Pinned Natro source**, `094f9c7b97e27`              | [`nm_gotoPlanter` and `ba_harvestPlanter`](https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L20531) show dedicated `gtp` travel, a search for the destination E prompt, and a separate Yes/No harvest-dialog check.                                                                                                                                                                                                                                      | This is Natro behavior, not evidence of Revolution's, and Sentra does not copy its `gtp` paths or confirmation clicks. |

### Sentra behavior

- **Manual rotation:** Each of the three lanes can hold up to twelve
  non-overlapping blocks, or one legacy interval routine. Set start and
  duration in 15-minute steps. A block schedules one visit at its end, daily in
  UTC; it does not plant at its start. Both the automatic detour scheduler and
  recorded-route scheduler use the saved times. Each lane serves its oldest
  pending visit first; a Ready backoff holds only that lane. Successful visits
  advance to the next block-end occurrence, not completion time plus an
  interval. Missed repetitions are not replayed. A change to the block or its
  next visit wins over a stale completion. This is Sentra's manual schedule,
  not a reconstruction of Revolution's native Clock/Timer or Auto-Planters.
- **Planters → Add track → Built-in field path** offers all 17 fields. Select a
  field and an interaction, then configure distinct **Ready** and **Result**
  crops via **Capture images** before enabling the track. The default is one
  Harvest (E) press. An optional short input recording must belong to the
  selected account and cannot include movement keys. Automatic travel reuses
  Sentra's existing hive-to-field route, from the owned slot, using its saved
  Walk/Cannon settings. The path ends at the authored field anchor, not at an
  arbitrary planter position. In recorded mode, use a complete account-owned
  hive-to-hive recording instead.
- Planters and collections share the saved routine priority and at most one
  detour per gathering pass. A completed or skipped built-in visit resets and
  reconfirms the owned hive before gathering. That intentional reset does not
  consume the recovery budget. A complete recorded route supplies its own
  return; the scheduler acknowledges released playback, not a visual result.
  Pause or Release during a scheduled recording abandons that visit without
  advancing its timer. Restart from the recorded starting position. An edit
  to the visit, its recording actions, or its referenced images withdraws
  the old queue before the change is saved. Generic settings writes cannot
  replace Macro records; use the guarded Macro edit commands.
- Built-in Ready requires two consecutive fresh matches, with the Result indicator
  absent; Harvest (E) also needs E-prompt evidence. Crops match only at their
  original window coordinates and need a high-contrast label, not the E glyph
  alone. With no Ready match, no planter input is sent and the timer stays due
  with a five-minute in-run retry delay. After input releases, two separate
  fresh Result matches are required. A missing Result stops the run without
  advancing the timer or clicking a confirmation. A paused interaction is not
  replayed. If Pause interrupted the input batch, a later match cannot count
  as its Result. Changes to the visit, images, or recording actions invalidate
  pending evidence even when the IDs stay the same.
- Timers represent scheduled visits, not measured growth. The timeline and
  editor show **Growth: unknown**; a Ready or Result match does not measure
  maturity. A configured Result image or completed hive-to-hive recording does
  not independently prove a harvest. Sentra does not search elsewhere in the
  field, measure nectar, select planters automatically, or solve a nectar
  rotation. Exact game prompt and route behavior remain unverified in Roblox.
- Gather uses compact ordered cards, a workspace rail, a grouped field picker,
  and per-field backpack and return shortcuts. The route and pattern preview
  opens on demand. The existing field settings, patterns, routes, and
  calibrated movement are still used.

The [December 9 offline follow-up](PARITY_TEST_RESULTS.md#planters-collect-and-scheduling-follow-up--2026-12-09)
rechecked lane order, skipped visits and midnight rollover, and exercised
both travel modes in synthetic tests. The short-block editor remains usable
from the keyboard, but sub-hour blocks have no drag-resize handle. No new
route provenance or live harvest evidence was established.

## Faster hive availability checks — 2026-12-07

Natro's pinned hive search waits 500 ms after walking to a pad. The public
January 2025 Revolution source (`macro/routines/hive/claim_hive.go`, `images.go`)
looks for prompts during movement in a crop offset from the honey HUD. The
installed Revolution executable contains `claim_hive`, `claim-hive`, and
`claim-hive-fast` string candidates (REA
`ev_bcc69d93c316bd1b9d7a7541c4d354265e6207c7ba69891fe444843e9125288d`). That
does not recover its control flow, timing or current behavior.

Sentra keeps its configured candidate order, routes, movement calibration,
and foreground checks. In Preferred first mode it inspects the configured pad
before the other five. Inspection starts on the first fresh frame after the
approach, with no separate 500 ms arrival wait. A small tolerance prevents an
early watchdog tick from skipping a stationary read. An unresolved pad gets
about 1, 1.5, or 3 seconds from the first readable frame at 4, 2, or 1 FPS,
respectively. A miss on an older frame cannot advance the search at the deadline.
Two fresh, unambiguous occupied-prompt reads can skip an untried pad sooner.

At stationary hive checks, macOS Vision reads full English labels in a bounded
crop of the centered upper HUD. If the first pass finds no hive label, a 2× pass
preserves the antialiased edges of small text. Claim and ownership labels also
require blue behind the text in the original pixels. The empty-backpack
ownership label can wrap at different word boundaries, but the complete phrase
must be on a single contiguous blue banner. The pixel matcher still
supplies trade, cannon and generic E evidence, but partial claim/ownership
glyphs cannot authorize input or confirm ownership on macOS: an offline
`Claim Reward` banner reproduced a false match from the partial `Cl` mask.
Conflicting labels still block the claim.

After recognizing `Claim Hive`, Sentra needs a separate fresh match before it
submits E. It keeps the 100 ms E hold and begins observing immediately after
release, without the old 500 ms claim settle wait. A paused claim cannot
replay E on resume. Two fresh, unambiguous ownership reads confirm the claim.
After E, readable blank frames may separate those reads; conflicting prompts,
loading, rejected frames and pause break the pair. Transient occupied prompts
do not cut the 10-second check short. A first ownership read on the deadline
gets one more fresh frame to confirm.

An inconclusive post-press check no longer sends Sentra to the next pad. It
re-approaches the same pad once using the original forward-to-wall/back-to-pad
depth, without lateral movement or E. Two fresh owned reads after that move
allow departure without a reset. Only if the recheck is inconclusive can it
reset once within the existing retry budget and accept only an owned-hive
anchor. One owned read at the candidate supplies a provisional slot; otherwise
the reset must discover the slot. Sentra publishes the slot only after fresh
ownership confirmation and uses it for outbound, return and detour routes. If
recovery cannot confirm ownership, Sentra stops instead of guessing or pressing
E again. The gray health mask is used during reset, not while approaching a pad.

Each finished pad check logs only category counts (e.g. no hive prompt,
generic E, partial glyph, or conflict), plus whether input was submitted and
ownership was confirmed. Counts after submission start with post-release
frames. It does not save screenshots or OCR strings. Offline
tests cover normal and downsampled synthetic banners and Revolution's historical
`pkg/image/fixture/collect.png`; the smallest illegible banners remain unknown.
The reported hive-2 and hive-4 claims were exercised as synthetic regressions;
without matching HUD captures, they do not establish live recognition accuracy.

## Collection endpoints and authored interaction — 2026-12-07

Automatic collection trips use the confirmed slot and the selected path from
the 31-route library. At the endpoint, two fresh prompt matches are required;
hive, trade and cannon evidence veto a generic E. Sentra checks that the exact
routine is still enabled and due before sending destination E. A retargeted or
rescheduled routine cannot send destination input from the old stop. A released
batch and two fresh post-input world frames acknowledge the **attempt**, not a
reward. A missing prompt or interrupted collection input keeps the timer due.
The detour uses an intentional reset to a freshly confirmed owned hive before
gathering. It sends no automatic confirmation clicks and does not solve
minigames.

The [December 9 audit](../SENTRA_AUDIT.md#third-pass-collection-endpoints-and-setup)
reproduced and fixed a macOS false match where a full cannon label accompanied
the generic E. A recognized `Fire the Red Cannon` label now vetoes the endpoint
match; the blue banner shape alone does not. The in-run five-minute retry delay
is scoped to the failed visit and does not carry over to a different target,
deadline, or interval.

The cannon checkpoint retains its fresh prompt recheck and the authored camera
taps before E (for example, on Feast and Samovar). Authored return shortcuts
that already use E remain in their original positions. A pause before the
cannon launch has released E, or during a return E, discards the batch. Resume
re-anchors rather than replaying that interaction. No path geometry or walking
speed changed. See the [offline checks](PARITY_TEST_RESULTS.md#owned-hive-handoff-and-collection-dispatch--2026-12-07)
for route coverage and the boundary of the evidence.

## False death during hive approach — 2026-12-06

The 40×6 gray empty-health mask was searched across the upper scene and any
one match could send a reset during a hive walk. Natro's pinned source uses
that mask after the reset keys, not as a mid-walk death trigger. Sentra now
probes only after the reset-key batch completes, with a narrower upper-right
search and tighter color tolerance. Two fresh matches at the same location,
then disappearance on a readable scene, may shorten the reset wait. Neither
the mask nor its disappearance authorizes input or proves a respawn; the host
still confirms a fresh spawn or hive anchor. If the mask is missed, the normal
grace path remains.

An unexpected interruption during a route now relies on path progress,
checkpoint and timeout recovery rather than that mask. Preferred-first pad
ordering, occupied/claim/ownership prompts and the foreground stop policy
were not changed. No route timings or distances were changed. Live gameplay
remains unverified.

REA static evidence for the installed Revolution build
(`ev_6bcc7683813a9cdba55174695bdb24cc3c850502ad501c63cf237ed8b9f88133`)
contains `respawned` and `hive-respawn` string candidates. It does not establish
their call sites or Revolution's runtime reset behavior.

## Sentra integration — 2026-12-02

Automatic travel now has a Rust host controller around the existing C++ input
engine. Account setup supplies the unbuffed speed, current/preferred hive slot
and bee count. The controller resets and checks fresh death/respawn frames,
normalizes the camera, approaches candidate pads, requires a claim prompt
before E, and requires two fresh honey/collect prompts before leaving the hive.
It then follows the selected field's outbound path, gathers, returns along its
return path, searches the hive line and waits for conversion completion. Field
cards retain their own gathering settings, including repeated field names.

Startup fix: host receive time is recorded immediately after capture and the
controller clock is read after image analysis/window inspection. A frame cannot
be stamped later than the tick because two separate clock reads crossed a
millisecond boundary. Focus/visibility are refreshed after matching, and actual
unsafe-frame errors expose their reason. Idle repeated frames request a fresh
capture within the bounded observation timeout; repeats during input release
and stop the run.

Reset shortcuts now leave time for menu transitions. If the brief death-health
indicator is missed, the host waits at least eight seconds from reset setup,
then performs the camera/anchor probe on a fresh live scene. Only a verified
post-reset spawn or owned-hive anchor permits the controller to continue in
that fallback. No death observation is fabricated, and missing anchor evidence
still blocks hive movement.

Camera handoff correction (2026-12-03): alignment now counts complete
overlapping 22 by 4 color windows with the pinned source's width-squared / 3200
threshold, rather than imposing disjoint-patch and span requirements. The host
finishes Reset while the twice-confirmed spawn band is still visible; its
pitch/zoom exit runs at the start of ClaimMove. A fresh spawn band can support
that reset handoff only after the host has confirmed it and while death-health
evidence is absent. A fresh owned-pad prompt may instead use the saved current
slot on first start; that slot remains user calibration until a claim is
actually verified. These palette checks do not measure world position.

Camera-only taps use 35 ms held / 45 ms released plus a 150 ms batch settle.
Menu, interaction and walking timings remain separate. The host watchdog runs
every 250 ms and skips record reads without active contexts or pending work.

Path handoff fixes: outbound and return deadlines are calculated separately
for each ordered field card using the compiled source plan at the account's
saved speed/key delay. The calculation considers every hive slot, adds 25%
timing allowance plus 45 seconds for camera/prompt handling, and keeps a
two-minute minimum and ten-minute maximum. Unsupported longer plans fail
preflight. Reset and post-route verification retain their separate short
deadlines rather than inheriting a long walk's allowance.

Automatic walk return also checks the gathering program's commanded movement.
It requires the final position, heading and movement-key state to match the
starting state, with a quarter-stud position tolerance, including both outcomes
of every image branch. Image checks with movement held cannot establish a
fixed position and are rejected. This detects unclosed imported patterns before
input starts; it does not observe world position, collisions or live drift.
Detected shift lock is checked/disabled again before outbound, return and
collection travel, matching the source's departure behavior.

Account Game settings now select Walk or Cannon travel. Existing settings
without the new fields remain Walk with fast Pine return off. The Cannon
choice activates the already translated source's cannon branches. Pine's fast
return is a separate opt-in, used only with Cannon and the source's 25-bee
threshold; other returns retain their source branches.

The red-cannon checkpoint preserves the ramp's initial forward walk and the
source helper's 100 ms jump, two-tile lateral approach and 1.5-tile diagonal
approach. The watchdog targets a 50 ms poll only during watched cannon batches;
the effective cadence depends on window capture latency. Stationary checks
keep the configured observation rate. The search uses calibrated 1.5-tile
strides with fresh checks after release, up to 12 rightward strides, a retrace,
and up to nine additional leftward strides.

On macOS, a plausible white keycap beside the blue HUD banner releases movement
before text recognition. The cue cannot authorize E. Two fresh stationary
matches of the full `Fire the Red Cannon` label on one contiguous blue banner,
then a third fresh match before dispatch, gate the single authored E. A still
visible but unreadable prompt keeps the macro parked for up to three consecutive
unreadable checks, then takes the bounded recovery path without pressing E. The
tiny-banner fallback uses bounded 5× bicubic scaling of the whole banner for
exact recognition; generic E and partial labels cannot authorize a launch. An
unreadable third read starts stationary confirmation over. A pause or rejected
frame discards pending confirmations. The authored camera taps, walking speed,
and inline return shortcuts are unchanged.

The [complete source audit](PATH_AUDIT.md) covers 10,200 paired configurations
and records remaining portal/Yellow Cannon and gameplay boundaries. Walk is
the source route-method choice, not a guarantee of no portal/cannon interaction.

Every observation is bound to the exact selected window, frame dimensions,
monotonic capture timestamp and current run/action sequence. Stale or missing
images never count as checkpoints. They can retry within the observation
deadline with input parked, but stop the run during native playback. Focus
loss and observation-budget exhaustion stop input. Stuck movement requests a
bounded reset; the reset budget includes the initial reset. Client-process
loss stops the run; automatic relaunch/rejoin is not implemented.

### Checkpoint, return, and conversion follow-up — 2026-12-08

An accepted frame is handled before the next capture request, even if the
previous capture took longer than the configured interval. A superseded
batch releases input and cannot resume while recovery waits for a fresh
frame. Rejected captures clear pending prompt evidence, including collection
and planter Ready/Result streaks. Loading frames do not spend prompt checks,
dispatch ordinary batches, or contribute movement. Reset-health and anchor
checks can still run, and a cannon cue can still brake. The pre-reset wait has
an observation deadline; the respawn clock starts when Reset is issued.
Automatic Resume takes a fresh usable view before restoring held input. If
the view is unreadable, the run stays paused. An interrupted interaction is
not replayed.

At the end of an authored return, the search for the owned hive can make one
15-second left sweep, then up to six calibrated 9.2-tile right strides. A miss
after the full left sweep no longer skips the retrace. A moving cue can brake
either leg, but only two fresh stationary full prompts can confirm the stop.
This reuses the already confirmed slot; the prompt does not encode a pad number.

Conversion needs a separate fresh stationary `Make Honey` match before E.
If the full empty-backpack label appears instead, Sentra keeps E released.
Whether or not E was needed, two subsequent fresh, unambiguous empty-backpack
reads are required before leaving conversion. Claim ordering, detour schedules,
and the authored paths are unchanged.

**505 Rust tests passed, 3 ignored.** The synthetic Pine Tree trace claims
Hive 2, brakes, gates one cannon press, gathers, and returns using the confirmed
slot. It supplies simulated route completions. All 65 authored Lua route hashes
match the baseline. The signed arm64 workspace executable SHA-256 is
`3f2652920719284c2bef6437eedf9224a39c303da5b35dc15921d950ae3818fc`.
The signature and asset checks are in
`$TMPDIR/opencode/sentra-checkpoints.BL1L8WPJ/workspace-final-verification.log`.
See the [offline checks and signed build](PARITY_TEST_RESULTS.md#pine-tree-red-cannon-stop-and-launch-gate--2026-12-08).

These are planning and lifecycle implementations, not observed gameplay
results. A field arrival is estimated from a completed authored path and scene
motion; there is no measured world position. Hive/spawn palette matching is a
screen-space heuristic. Shift-lock detection recognizes the enabled icon;
absence is unknown, so the source-compatible fallback assumes disabled after a
fresh non-match rather than claiming verified camera state.

Temporary movement buffs require six consistent fresh native-scale HUD
observations. Unknown evidence falls back to the explicit base speed. Confirmed
speed is applied when a source section or gathering program is compiled; it
cannot change timing inside an already submitted section. The measured base
includes permanent equipment bonuses. Coconut/bear additive bonuses cannot
reconstruct the source's earlier passive-multiplier ordering from that single
number, so exact buff-speed parity is not established. Unsupported effective
speed fails explicitly rather than being clamped. A visible pollen header
does not prove an unobscured buff strip: persistent partial occlusion can look
like absent buffs even after six matching observations.

The December 2 implementation supported opted-in Honey Dispenser, Treat
Dispenser and Wealth Clock attempts, at most one between gathering passes.
Two fresh generic E prompts authorize the 100 ms E press and 500 ms wait; two fresh
post-playback world frames advance an attempt interval of at least one hour.
Neither the generic prompt nor completed input proves destination identity or
reward receipt. A missing prompt keeps the timer due and applies a five-minute
in-run backoff. Each detour uses an intentional reset and fresh hive acquisition
before field departure; intentional resets do not consume the failure budget.
Routes that cannot fit the bounded travel deadline at configured speed fail
preflight. Pending timer updates are overlaid before selecting another job.

Enabled hive-to-hive recording jobs remain incompatible with automatic travel.
The [current collection implementation](#collection-endpoints-and-authored-interaction--2026-12-07)
extends the generic attempt flow to the 31 authored paths; minigame execution
is not implemented. Royal Jelly is excluded because the source disables that
routine in Walk mode. For built-in planter visits, see
[the later planter implementation](#planter-paths-and-gather-layout--2026-12-07).
Live traversal and recognition still need an authorized game run.

The two project tooling scripts were migrated to Node on December 2. Run
`node native/macro/routes/generate_catalog.mjs --check` to verify that the
65-source catalog is byte-identical. Model data tools are documented in
[model tooling](MODEL_TOOLS.md); training
and other framework operations require an explicit native or Node backend.

## Traceable complete route library

The primary source is [NatroTeam/NatroMacro](https://github.com/NatroTeam/NatroMacro),
pinned to commit [`094f9c7b97e27f05e23f04beebecb7396bff5fd9`](https://github.com/NatroTeam/NatroMacro/tree/094f9c7b97e27f05e23f04beebecb7396bff5fd9).
The repository identifies itself as the official download location and labels
its license GNU GPL v3. Sentra is already GPL-3.0-only. The vendored source
license, preservation notice and hashes are under
[`native/macro/routes/natro`](../../native/macro/routes/NOTICE.md).

The public Revolution reference investigated in
[`REVOLUTION_NAVIGATION.md`](REVOLUTION_NAVIGATION.md) remains useful for
concepts and source comparisons, but its readable January 2025 tree does not
contain a complete field-route catalog. The installed opaque `patterns.bin`
was not decoded. No current Revolution behavior is claimed from the Natro
translation.

### Route coverage

Every entry in the following table has an outbound source file
`paths/gtf-<key>.ahk` and return file `paths/wf-<key>.ahk` at the pinned revision.
The files are copied unchanged under `native/macro/routes/natro/source/`.

| Field        | Source key    |
| ------------ | ------------- |
| Bamboo       | `bamboo`      |
| Blue Flower  | `blueflower`  |
| Cactus       | `cactus`      |
| Clover       | `clover`      |
| Coconut      | `coconut`     |
| Dandelion    | `dandelion`   |
| Mountain Top | `mountaintop` |
| Mushroom     | `mushroom`    |
| Pepper       | `pepper`      |
| Pine Tree    | `pinetree`    |
| Pineapple    | `pineapple`   |
| Pumpkin      | `pumpkin`     |
| Rose         | `rose`        |
| Spider       | `spider`      |
| Strawberry   | `strawberry`  |
| Stump        | `stump`       |
| Sunflower    | `sunflower`   |

Examples: [Sunflower outbound](https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/paths/gtf-sunflower.ahk),
[Pine Tree outbound](https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/paths/gtf-pinetree.ahk),
[Pine Tree return](https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/paths/wf-pinetree.ahk).

There are also 31 `gtc-*` source files. The restricted translator supports 29:
`antpass`, `blender`, `candles`, `clock`, `coconutdis`, `extrememm`, `feast`,
`gingerbread`, `gluedis`, `gummybeacon`, `honeydis`, `honeylb`, `honeystorm`,
`lidart`, `megamm`, `normalmm`, `rbpdelevel`, `robopass`, `royaljellydis`,
`samovar`, `snowmachine`, `stickerprinter`, `stickerstack`, `stockings`,
`strawberrydis`, `treatdis`, `windshrine`, `wintermm`, and `wreath`.
These paths only reach a collection destination. The caller must separately
detect the appropriate prompt and perform the supported collection action.
Minigames and machine configuration do not become implemented merely because
their travel path compiles.

Two collection paths explicitly fail compilation: `nightmm` uses a custom
`Jump` function outside this translator's language; `blueberrydis` includes
a literal `{FwdKey down}` in its cannon branch. No route body or branch is
silently skipped, and this source defect is not silently repaired.

## Data language and compiler

[`generate_catalog.mjs`](../../native/macro/routes/generate_catalog.mjs)
parses a closed text subset into
[`catalog.json`](../../native/macro/routes/catalog.json), without executing
source. It accepts numeric `nm_Walk`, bare `Walk`, literal sleeps, selected
key sends, the ramp/cannon helpers, `MoveMethod` branches, `HiveBees` threshold
branches, `HiveSlot` switches, and constant loops with at most 20 iterations.
Arbitrary function calls, process launch, network, variables, dynamic loops
and user-defined functions are rejected. The compiler does not accept a
user-supplied AutoHotkey file.

[`macro_routes.rs`](../../src-tauri/src/services/macro_routes.rs) reads only
the bundled catalog. Its API is `compile_route(RouteKind, name, RouteContext)`.
`RouteContext` supplies hive slot 1–6, hive bee count 1–50, and Walk/Cannon.
The output contains bounded primitives: tile walks, key edges/taps, camera
taps, literal waits, ramp travel and a cannon checkpoint. The compiler limits
nesting and total steps, validates each value, and verifies that selected
source paths leave no key held. `route_source` exposes the pinned source file
and SHA-256 digest for provenance.

`step_actions` lowers primitives to existing input actions with waits split
to at most 250 ms. It refuses to lower ramp/cannon anchor operations, which
must be handled by the navigator. Accumulate and deduplicate physical key
edges until all keys are released before submitting a native program segment:
some source paths intentionally hold a direction across multiple bare `Walk`
calls. Starting a new balanced native program for every `Down` would erase
that behavior. Calling `nm_Walk` on an already held key releases it at the end
of that call, matching the original physical key state.

The fast Pine return source increases `A_KeyDelay` by 150 ms, then assigns
`A_KeyDelay` back to itself. This self-assignment retains the increased value;
the translation preserves that extra delay on subsequent key edges, including
those inside `nm_Walk`, instead of assuming it restored an earlier value.

### Distances and camera

[`lib/Walk.ahk`](https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/lib/Walk.ahk)
uses **four studs per tile**, including diagonal movement as total normalized
travel distance. Its buff-aware implementation integrates detected speed over
time; its legacy implementation is `4000 / MoveSpeedNum * tiles` milliseconds.
Sentra's primitive lowering uses the supplied speed and does not invent buff
observations. Refreshing speed or position requires the observation layer.

The source `nm_gotoRamp` helper walks 5 tiles forward, then
`9.2 * HiveSlot - 4` tiles right. All `gtf-*` paths invoke this helper
themselves, so an unconditional additional ramp approach would double it.
The Honey Dispenser path instead uses `9.2 * (7 - HiveSlot) + 10` tiles left.
These constants describe the original anchor and camera; they are not world
coordinates.

The source maps WASD and camera commas/periods to physical keyboard keys;
Sentra uses USB HID usages W=26, S=22, A=4, D=7, comma=54, period=55,
Space=44, E=8 and left Shift=225. The original reset/camera routine treats
four yaw taps as a half-turn. Route execution requires its hive-facing
baseline and shift lock off. Resetting an internal camera variable is not
evidence that the real camera reached that baseline.

### Claim, reset, and return anchors

The relevant pinned source is
[`submacros/natro_macro.ahk`](https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk):
`slotMove` at line 1558, `nm_Reset` at 11043, `nm_DetectSpawn` at 11261,
`nm_detectHiveSlots` at 11291, `nm_SetHiveCameraDirection` at 11331,
`nm_gotoRamp` at 11519, `nm_findHiveSlot` at 11615,
`nm_claimHiveSlot` at 17915, and embedded `nm_PathVars` at 20354.

From a detected default spawn and matching camera, the `slotMove` table is:

| Slot | Tile legs                                 |
| ---- | ----------------------------------------- |
| 1    | Right 4; Forward+Right 20                 |
| 2    | Forward+Right 13; Forward 6               |
| 3    | Forward 20; Back 4                        |
| 4    | Forward+Left 13; Forward 6                |
| 5    | Left 4; Forward+Left 20                   |
| 6    | Forward+Left 12; Left 13; Forward+Left 10 |

`spawn_to_hive_steps` is a direct translation of that table. It cannot safely
be run from an arbitrary unknown world position. Source claiming performs
up to five attempts, selects a preferred detected empty slot when available,
walks to its pad, requires a `claimhive` prompt, then presses E. Its older
fallback searches slots laterally at 9.2-tile spacing. Sentra should confirm
the resulting honey/collect prompt rather than equating dispatched E with a
successful claim.

Source reset releases shift lock, sends Escape/R/Enter and checks the empty
health state and subsequent return, then looks for a hive or default-spawn
anchor. `nm_DetectSpawn` searches a palette in the top quarter while trying
four yaw orientations; `nm_SetHiveCameraDirection` searches hive colors in
the bottom quarter, then turns four right taps and zooms out. Palette and
prompt thresholds are screen-space heuristics, not universal localization.

Most `wf-*` return paths terminate at a shared hive-pad line/ramp. Some
special-case slot 3. The original gather routine subsequently calls
`nm_findHiveSlot`, which walks left for up to 15 seconds until a
`makehoney`/`collectpollen` prompt appears, and rechecks with bounded rightward
1.5-tile corrections to avoid overrunning the prompt. A completed return
script alone does not establish that the character reached its own hive.

The outbound field position also precedes Natro's separate sprinkler-location
offset and optional camera rotation. The source reverses that extra camera
rotation before `wf-*`. A gather pattern with different coordinates or
unrestored camera must reacquire a suitable field anchor before walk return.

## Readable recognition references

No opaque bitmaps are necessary to inspect the primary source's detectors:

| Reference                     | Pinned path                                            | Representation                      |
| ----------------------------- | ------------------------------------------------------ | ----------------------------------- |
| Claim prompt                  | `nm_image_assets/reconnect/bitmaps.ahk`, `claimhive`   | Public base64 PNG, 51×20            |
| Honey/collect combined prompt | `nm_image_assets/general/bitmaps.ahk`, `colhey`        | Public base64 PNG, 154×22           |
| Red cannon prompt             | `nm_image_assets/general/bitmaps.ahk`, `redcannon`     | Public base64 PNG, 27×12            |
| Make honey prompt             | `nm_image_assets/convert/bitmaps.ahk`, `makehoney`     | Public base64 PNG, 25×14            |
| Collect pollen prompt         | `nm_image_assets/convert/bitmaps.ahk`, `collectpollen` | Public base64 PNG, 42×17            |
| Hive/spawn palettes           | `nm_image_assets/reset/bitmaps.ahk`                    | Explicit 22×4 solid-color templates |
| Empty health                  | `nm_image_assets/reset/bitmaps.ahk`, `emptyhealth`     | Public base64 PNG                   |

For inspection these public text-embedded PNGs were decoded normally to
`/tmp/sentra-navigation-reference/bitmaps`, with their source paths, dimensions,
and SHA-256 digests in `manifest.json`. No opaque/decrypted resource or runtime
capture was used. The production observer owns template choice, scaling,
freshness, region validation and recognition thresholds; these references do
not establish cross-platform detection reliability without validation.

## Verification boundary

The route tests cover all 17 outbound and all 17 return paths at all six hive
slots, both movement modes, and bee counts around every source threshold.
They also check all supported collection paths, original-source SHA-256
digests, source-sensitive distances, unknown grammar rejection, hold-state
balance, diagonal distance scaling, and wait chunk bounds. These are source
and planning checks. They do not prove current-game traversal, claim success,
detector accuracy, or recovery success; no live validation was authorized or
performed.

## Migration to Sentra Native `.lua` Routes — 2026-12-04

Superseding the legacy `.ahk` and `native/macro/routes/natro/` layout noted above:

- Removed `native/macro/routes/natro/` and all `.ahk` files (`gtf-*.ahk`, `wf-*.ahk`, `gtc-*.ahk`).
- All 65 routes (17 fields, 17 returns, 31 collections including `nightmm` and `blueberrydis`) now live under `native/macro/routes/paths/{fields,returns,collections}/*.lua` using Sentra's Lua route DSL (`route({ key, kind, target, steps })`).
- `native/macro/routes/generate_catalog.mjs` (`--check`) compiles all 65 `.lua` files into `native/macro/routes/catalog.json` (`field:*`, `return:*`, `collect:*`) and verifies SHA-256 digests in `SOURCE_MANIFEST.json`, while `native/macro/routes/NOTICE.md` and `LICENSE.md` retain GPL-3.0 upstream coordinate provenance.
- `SCStreamCapture` / ScreenCaptureKit on macOS captures in sRGB (`kCGColorSpaceSRGB`), and `macro_navigation_vision.rs` adds GPL-3.0 `rev-*` prompt/hive bitmaps and `0.875` Retina scaling. Live Roblox traversal remains unverified in test harness.
