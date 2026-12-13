# Sentra, Natro, and Revolution macro logic — 2026-12-10

Natro separates route playback from destination checks. The shipped Revolution
binary also has separate route, scheduling, and result-handling code, but that
does not establish gameplay parity. Sentra uses its own rule for each job:
submitted Collection attempts, guarded Planter results, or completed recorded
playback. None of those is proof of a reward or measured growth.

**Evidence scope.** Sentra findings are from workspace source and offline tests.
Natro findings use cached public source excerpts for [revision
`094f9c7b97e27`][natro] and its cached, untruncated tree (17 `gtf-*` outbound,
17 `wf-*` return, 17 `gtp-*` Planter and 31 `gtc-*` Collection files). The cached
main file listing gives blob `7014f5f348bd5b93ed8dc37a0ad814ffced5b5aa` and
868,894 bytes. The excerpts are partial, not a fresh hash of the whole file.
Revolution findings below are static ARM64 observations of installed
**0.9d-hotfix2 / build 90402**. The [shipped UI](AUTONOMOUS_ROUTE_SOURCES.md#comparison-evidence)
was previously viewed with a mocked bridge. [Public Revolution `3f890744b55a`](REVOLUTION_NAVIGATION.md)
is a different, older release and is not used to fill gaps in the current
binary. The installed Kettle Lua is separate from all of those sources and
from the shipped executable. No app or game was launched in this pass.

## Gather

- **Natro (source):** [`nm_gather`][natro-gather] starts a separate walking
  script for the first pattern cycle (or if its worker is absent) and signals
  it for subsequent cycles. It passes field-specific pattern size, repeats,
  camera, minutes and backpack settings, and ends the worker if the start
  handshake times out. Its camera helper registers exit cleanup for its own
  turns. This excerpt does not recover the full Gather decision loop.
- **Revolution (shipped bytes):** `StartAIGatherSession` calls
  `StartGatherOnlySession` (`0x1010d571c`), which calls `StartWithOptions`
  (`0x1010a8d68`). `LocateField` and `CheckField` call the frame reader at
  `0x100d3839c` and `0x100d39260`. A helper at `0x100f738f0` reads and updates
  `gather-last-scheduler-poll` using a Unix-second timestamp, suppressing
  another poll in the same second in that helper. This does not identify the
  normal Gather loop's exact cadence, thresholds, or detour priority.
- **Sentra (source):** [Gather plans](../../src-tauri/src/services/macro_bss.rs#L860)
  keep ordered field cards, calibrated patterns, cleanup at backpack checks,
  and per-card return settings. Tool clicks default on without changing WASD
  deadlines; Shift Lock defaults off and requires automatic travel and fresh
  enabled evidence. Gather dispatch uses the same usable, released-input frame
  that shows the icon, with at most one setup Shift tap if it is not visible.
  [Hotbar cooldowns](../../src-tauri/src/services/macros/hotbar.rs)
  credit reached Gather checkpoints and rearm only on native key-down
  submission, not when a tap is merely scheduled. This does not verify use.
- **Kettle (locally installed Lua declaration):** `Patterns/gather/kettle.lua`
  declares `shiftLock:true`, `field:"pinetree"`, `seconds:600` and
  `backpackPercent:95` in `@Settings`. SHA-256:
  `40bd7ec3f941aa55e63df0c58ac057e4fb7a7856c52fcc8e3cda0b3ac33fd4c2`.
  These hints do not establish how the shipped Revolution binary reads them,
  handles a missed icon, or plays the pattern.
- **Kettle (Sentra offline plan):** The [read-only probe](../../src-tauri/src/services/macros/autonomy/tests/kettle_plan.rs)
  retained the first pass's movement and 12 camera taps (21,882 ms); the full
  automatic plan was 600,000 ms and 7,258 actions. It passed camera and
  wall-aligned path checks with a synthetic backpack exit. Wall alignment is
  not physical X/Y closure, and no Kettle input was sent. **Use pattern**
  preserves the current Shift Lock opt-in; **With defaults** can opt in the
  selected card only with Automatic travel. Neither changes travel mode or
  rewrites routes or Lua.

## Travel, return, and conversion

- **Natro (source):** [`nm_gotoField` and `nm_walkFrom`][natro-travel] invoke
  different route families with Shift Lock disabled. [`nm_findHiveSlot`][natro-hive]
  separately checks the hive HUD, sweeps left for up to 15 seconds when needed,
  releases movement and rechecks before conversion, using 1.5-tile right
  corrections if it overshot. The [Whirligig shortcut][natro-whirligig] looks
  for the hotbar slot and separately tries to confirm the hive; a route or a
  shortcut submission does not by itself establish an arrival.
- **Revolution (shipped bytes):** A `Location` method calls a helper at
  `0x100fe10f0` that constructs `enter-field` and `exit-field` labels. The
  helper has separate `Stump` and `Coconut` cases with `stump-center` and
  `coconut-br` labels. Another callback reads `convert-start` from scratch
  state (`0x100d798d4` → `0x100d798e0`). These are static field and conversion
  states, not recovered movement bodies, return-pad selection or route weights.
- **Sentra (source / synthetic tests):** The [current Lua catalog](../../native/macro/routes/)
  is 17 authored outbound, 17 return and 31 Collection routes, not the earlier
  `routes/natro/` translator or Revolution's opaque path resource. The
  [navigator](../../src-tauri/src/services/macro_navigation.rs) tries the
  preferred pad first when configured, requires a fresh full `Claim Hive`
  recheck before E and two ownership reads afterward, and carries the owned
  slot through return and detours. The cannon cue only brakes; independent
  stationary full-label matches and a final recheck gate the authored E. For
  conversion, recheck `Make Honey`; an empty bag skips E but still requires
  two later matches. The Pine Tree route and fast-return branch are unchanged.
  The simulated trace checks this ordering, not the actual hive pad or arrival.

## Collection detours

- **Natro (source):** [`nm_Collect`][natro-collect] short-circuits on the
  Night, Mondo or Gather Boost interrupt checks, then calls a list of routines
  in a fixed order. The [Wealth Clock routine][natro-clock] is an example, not
  a universal rule: it checks a one-hour interval, makes at most two
  reset/travel/prompt attempts, and writes `LastClock` even if both attempts
  miss the prompt. Its “Collected” status is not receipt verification.
- **Revolution (shipped bytes):** `Routine` at `0x10105ce30` returns the
  `collect-dispenser` identifier, not the interaction. A separate body at
  `0x100e182d0` lowercases and checks a string, writes `collect-result` to
  scratch state, and has a branch with a session-disable message for maximum
  passes. That is evidence of result-dependent handling, not of where the
  text comes from, the full cooldown policy, or successful rewards.
- **Sentra (source / synthetic tests):** [Collections and Planters](../../src-tauri/src/services/macros/collection_tasks.rs)
  share at most one due detour at a safe Gather boundary, ordered by saved
  priority and due time. Built-in Collections require two fresh stationary
  prompt matches, a current visit and released inputs with two newer world
  frames before advancing an **attempt** timer. A five-minute retry follows
  the visit configuration, not just its ID. A recorded Collection counts
  completed, released account-owned hive round-trip playback, and every
  eligible Gather card needs its own compatible outbound/return pair.
  **Collect → Edit → Preview approach** simulates the built-in outbound
  route from the saved preferred hive. The Blender route supports a
  prompt-gated interaction attempt, not recipe selection, crafting, or item
  verification.

## Planters

- **Natro (source):** [`nm_gotoPlanter`][natro-planter] uses dedicated `gtp-*`
  routes, not Gather's `gtf-*`. The [earlier pinned source audit](AUTONOMOUS_ROUTE_SOURCES.md#comparison-evidence)
  also records a destination prompt search and a separate harvest-dialog
  check in `ba_harvestPlanter`; that full body was not recovered again in this
  pass. The presence of `PlanterTimers.ahk` in the tree does not establish its
  policy here. No confirmation behavior was copied.
- **Revolution (shipped bytes):** `RefreshPlanterSchedule` writes the
  `timerStopped` key with `SetPath` (`0x1010d45d0`), makes two unresolved
  indirect calls, then passes a `Planter.CalculateSchedule` method value to a
  helper that calls `runtime.newproc`. A concrete `CalculateSchedule` body
  exists at `0x100ffca20`; the dynamic receiver and solver choices remain
  unresolved. `EstimateHealthFromTimeline` calls `CalculateMaximumTimeOnField`;
  `GetCycleNectar` calls `CalculateNectar`; the loot horizon has its own
  prediction call. The harvest routine's `OnEnter` initializes the
  `planter-detected` key and sets `planter-health` to `-1` (`0x1010659e0`). Two
  callbacks read `planter-health` with `GetSafeFloat` (`0x100f94390` and
  `0x100f94954`). After a nonpositive reading, the first callback can use a
  positive fallback and logs `Estimated planter health from timeline: %.2f`
  (`0x100f94440`). That is a timeline estimate, not visual growth readback.
  The shipped UI exposed Fully Grown and minimum/maximum harvest controls,
  but the bounded ARM64 search did not find a producer of measured health.
  The units, visual source, threshold behavior, and Clock/Timer semantics
  remain unresolved.
- **Sentra (source / synthetic tests):** [Manual lanes](../../src-tauri/src/services/macro_bss.rs#L260)
  schedule visits at UTC block ends, or use a legacy interval. The oldest
  pending visit gates its lane; advancement skips missed repetitions. Built-in
  trips use 17 fixed field anchors and two fresh stationary Ready matches,
  then two newer Result matches after input release. No Ready backs off five
  minutes; no Result stops with the timer still due. The macOS regression
  now rejects the exact Red Cannon banner at both gates; the shape alone
  does not veto either gate.
  **Growth: unknown** remains correct. No auto-solver or confirmation clicks
  were added.

## Pause, Stop, and edits

- **Natro (source):** Gather worker handshakes and Collection event interrupts
  are visible in the excerpts above. They do not establish what a manual
  Pause replays after a held key or an interrupted interaction.
- **Revolution (shipped bytes):** The pause-control path invokes
  `SignalWatchersResumed` and `SignalWatchersPaused` on different branches
  (`0x1010b3500`, `0x1010b36a8`). Stop cleanup calls
  `CancelGatherAISession`, `StopMovement`, and `CancelActivePattern`
  (`0x1010b39b8`–`0x1010b39d0`). Neither proves exact replay, phase recovery or
  what happens to a pending result.
- **Sentra (source / synthetic tests):** [Autonomous pause and observation](../../src-tauri/src/services/macros/autonomy.rs)
  release inputs and require a fresh usable focused frame before Resume.
  An unfinished Shift Lock Gather needs the enabled icon in that frame; a
  released native completion can hand off without it. Neither path replays
  released taps.
  Loading frames do not authorize ordinary input, spend prompt checks or count
  as motion. Edited or interrupted visits cannot replay E or advance a stale
  timer. [Recorded Gather](../../src-tauri/src/services/macros.rs#L1185) keeps
  the calibrated endpoint independently of refreshed settings; only a next
  task needs a compatible anchor, so a valid one-way one-shot can finish.

## Which visit goes first, and what moves its timer?

- **Natro, pinned excerpts:** [`nm_Collect`][natro-collect] checks interrupts
  before its calls in source order. That is evidence of call order, not a global
  sort by deadline, one visit per boundary, or the tie-break for all jobs. The
  [Wealth Clock][natro-clock] checks its own interval and puts retries inside
  the routine (at most two prompt attempts). It still advances `LastClock` on
  that path after both misses. Do not generalize that timer credit to other
  Collections or infer Planter lane blocking from the route inventory.
- **Revolution, installed build 90402:** A local Gather scheduler poll is
  bounded by Unix seconds (`0x100f738f0`). Separately, the Collection body
  `0x100e182d0` has a `time.Now` call at `0x100e183e0`, a `collect-result`
  write through `Scratch.Set` at `0x100e18488`, other result branches, and
  maximum-pass handling. The evidence shows distinct polling and result
  handling, not which routine wins a tie, how failures rearm Clock/Timer, or
  whether a Planter can overtake another. Treat those as unresolved, not as
  parity or missing features.
- **Sentra, native source:** The [automatic boundary](../../src-tauri/src/services/macros/autonomy.rs#L2968)
  checks for one detour before departing the owned hive. The
  [recorded boundary](../../src-tauri/src/services/macros.rs#L1192) requires a
  completed Gather batch at its calibrated hive and resumes Gather after the
  detour rather than draining the backlog. Within a kind, both modes take the
  lowest `(deadline, ID)` among due candidates. A Planter lane first chooses
  its oldest **enabled** visit; if that head backs off, later blocks in that
  lane cannot bypass it, but other lanes and Collections can compete. The
  [kind tie-break](../../src-tauri/src/services/macros/collection_tasks.rs#L56)
  honors an explicit kind priority only when both kinds have a candidate;
  otherwise it uses the available kind. With **Earliest due first**, a tie
  across kinds goes to the Planter.
- **Sentra, timer credit and retry:** A built-in Collection with a verified
  submitted attempt gets `completion time + interval`, even though a reward
  was not verified. No verified attempt leaves the timer due and backs off
  five minutes. A successful change to target, deadline, interval or
  enablement retires the old retry; renaming or a failed save does not. For a
  built-in Planter, a Ready miss leaves the timer due and backs off five
  minutes. After sending the interaction, a Result miss stops without
  advancing the timer. A confirmed or fully played recorded Planter visit
  advances to the first UTC block end after completion (skipping missed days),
  or to `completion time + interval` for a legacy interval. A recorded
  Collection also uses `completion time + interval` after released completion.
  Edited or interrupted visits do not earn stale credit.

**Sentra feature: Detour preview** (Macro → Settings → Priority). **Compare
task orders** shows the first _schedule-only_ candidate for each of the three
policies at the same preview time and marks the profile's order. All three
use the same visits, the selected account’s profile draft and its timers if
present, and its saved Game travel mode. The preview calls out disabled
visits, missing setup, earlier visits blocking a lane, and timers not yet due.
The renderer's Planter timeline uses the same deadline/ID tie-break; recorded
Planters and Collections share the Gather-card compatibility check. Future
times assume no intervening completions. This is not the live queue: run-local
backoff, pending timer writes, hive position, input and vision checks are not
modeled. The preview does not save or launch; change **Task order** and save
the profile to apply a policy. Whether another macro offers a comparable
preview was not verified.

## Native evidence and limits

- REA 6.10.1 Mach-O parent: `ev_02b5a71bdeaeffbcdf6dca00240381815245c1aca5aa00d0c0580b198db388c3`.
  Go parent: `ev_188b7c619e8cc6882825dfdea80950700e6a12543f55a43366c50f5ea0d856a0`
  (25,541 bounded string candidates; compiler version not recovered).
- Universal SHA-256 `d10f602846d8b700fab35ea1eb316f0e0f5c23c8d3a488f124c312cb6207f25c`.
  ARM64 offset 75,825,152, length 68,245,072, SHA-256
  `bc2a55eb5855629897f2ddaf417705b94605cade2e3f5bda52d8a70a9b975303`.
- In the local QA directory `macro-seventh.599UBH/`, `revolution-macho.json`
  and `revolution-go.json` hold the REA records. `go-pc-inventory.go` mapped
  54,804 Go PC-table ranges; `literal-references.mjs` matched 136 adjacent
  ARM64 address pairs in `go-macro-literals.tsv`. Selected strings were checked
  against the exact bytes, their lengths and their consuming instructions in
  `arm64-*.txt`, `revolution-refresh-arm64.txt` and `go-*.tsv`. A string
  reference, branch or method body alone is not proof of reachability.
- In `route-priority.DXH90C/`, the follow-up scan of that same ARM64 slice
  looked for `ADRP`/`ADD` pairs at most 12 instructions apart for the exact
  `planter-health` literal, and a raw pointer/length pair in data. It found
  the two readers, the initializer, and one data header, but no measured
  writer. This is not a complete cross-reference search: it does not rule
  out indirect references or constructed keys. See `planter-health-literals.log`,
  `planter-health-references.log`, `planter-health-header.log`, and
  `arm64-planter-health-second-reader.txt`, alongside the earlier
  `arm64-planter-hooks.txt` and `arm64-planter-health.txt`.
- No live observation was added. Specifically unresolved: Revolution's route
  bodies/weights, scheduling policy, and input replay; Sentra's live arrival,
  prompt acceptance, rewards, Planter growth/harvest, same-hive return, and
  authenticated launch. No opaque routes or UI assets were imported.

[natro]: https://github.com/NatroTeam/NatroMacro/tree/094f9c7b97e27f05e23f04beebecb7396bff5fd9
[natro-gather]: https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L16847-L16903
[natro-travel]: https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L20509-L20530
[natro-hive]: https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L11615-L11670
[natro-whirligig]: https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L16826-L16845
[natro-collect]: https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L11673-L11717
[natro-clock]: https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L11718-L11745
[natro-planter]: https://github.com/NatroTeam/NatroMacro/blob/094f9c7b97e27f05e23f04beebecb7396bff5fd9/submacros/natro_macro.ahk#L20531-L20543
