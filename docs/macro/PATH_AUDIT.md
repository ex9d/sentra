# Field path audit — 2026-12-02

This is a code/source audit of the pinned public Natro route library, not a
gameplay run or a comparison with current Revolution execution. No app, game,
capture, input or permission flow was used. No Python was used for this audit.

Source revision: `094f9c7b97e27f05e23f04beebecb7396bff5fd9`.
The unchanged source files, digests and complete closed-language route data
remain under `native/macro/routes/natro`. The Node generator's `--check` reports
byte-identical output for the checked-in catalog: 63 of 65 routes compile;
the two unsupported collection paths retain their explicit rejection reasons.

## Audited contracts

The pure route audit covers all 17 fields, six hive slots, all 50 supported
bee-count settings and both movement methods: **10,200 paired configurations,
20,400 route expansions**. This range checks branch selection, not whether a
particular character can access a locked field.

- Every outbound path invokes the hive-ramp helper exactly once.
- Every ramp/cannon checkpoint starts with no held keys and baseline yaw.
- Lowered primitive input is released at route completion.
- Each outbound/return pair restores explicit camera yaw modulo eight
  45-degree steps, and shift-lock toggles have even parity.
- Only Pine Tree's return depends on the selected movement method. At 25 or
  more bees, its Cannon branch contains two Shift toggles and a glider flight;
  its Walk branch avoids that fast-return sequence.

The last result supports a separate opt-in Pine fast-return setting. Enabling
outbound Cannon travel should not silently opt into the Pine glider return.
Other return paths have identical Walk/Cannon expansions, so no additional
return-method exceptions are required by the current pinned source.

## Paired explicit yaw

Values are clockwise 45-degree steps modulo eight. Walk and Cannon branches
have the same normalized endpoint yaw even when their movement sequences
differ. These values assume the real camera obeys the source's input; they
are not observed camera measurements.

| Field        | Outbound yaw | Return yaw | Pair |
| ------------ | -----------: | ---------: | ---: |
| Bamboo       |            6 |          2 |    0 |
| Blue Flower  |            6 |          2 |    0 |
| Cactus       |            0 |          0 |    0 |
| Clover       |            0 |          0 |    0 |
| Coconut      |            0 |          0 |    0 |
| Dandelion    |            6 |          2 |    0 |
| Mountain Top |            0 |          0 |    0 |
| Mushroom     |            4 |          4 |    0 |
| Pepper       |            2 |          6 |    0 |
| Pineapple    |            4 |          4 |    0 |
| Pine Tree    |            4 |          4 |    0 |
| Pumpkin      |            4 |          4 |    0 |
| Rose         |            2 |          6 |    0 |
| Spider       |            4 |          4 |    0 |
| Strawberry   |            2 |          6 |    0 |
| Stump        |            6 |          2 |    0 |
| Sunflower    |            2 |          6 |    0 |

## Host requirements and limits

The source's Walk option describes outbound routing. It does **not** disable
all cannon/portal interactions: Pineapple and Stump returns use the Yellow
Cannon at 12 or more bees; Bamboo and Blue Flower returns use a blue portal.
Those interactions are inline authored E/timing sequences, not calls to the
red-cannon checkpoint helper. Pine fast return also has its own inline cannon
and glider sequence. Successful playback is not proof of a successful launch
or teleport; the host must still reacquire the owned-hive prompt afterward.

The source red-cannon helper uses an authored entry followed by a Right search
and bounded overrun correction. Sentra keeps the entry and movement calibration
but uses short, stationary-checked search strides instead of a long hold. A
confirmed checkpoint authorizes the remaining authored route; the helper itself
does not press E because the following route contains its own launch input.

Source sections must remain temporally continuous between explicit
checkpoints. Splitting at every released movement key adds gaps to authored
jumps and bare `Walk` holds. Base move speed, frame recognition, field arrival,
collision response, portal/cannon success, and within-section temporary buff
changes remain gameplay-validation boundaries. No current Revolution route
format or 1:1 behavioral equality is established by this audit.

## Hold timing follow-up — 2026-12-03

The public pinned `lib/Walk.ahk` sets `l := n * freq * 4`, explicitly four studs
per tile. The same revision's `nm_createWalk` legacy branch uses
`HyperSleep(4000 / MoveSpeedNum * tiles)`. Its `nm_spawnMoveTo` helper applies
that identical Walk duration to cardinal and diagonal key sets. Sentra's
`macro_routes::step_actions` uses the corresponding
`round(tiles * 4 / effective_speed * 1000)` duration for every Walk primitive.
All 17 outbound and all 17 matching return routes pass through that shared
conversion, as do the six spawn-to-hive slot routes. No geometric scale or
diagonal multiplier was changed.

The native timed wait had a separate systematic overshoot: each 20ms iteration
inspected the target window **before** starting its elapsed timer, leaving WASD
held during uncounted inspection time. Zero-delay action checks, input dispatch
and owned key releases also repeated window inspections. Timed movement now
uses the cumulative accepted WASD hold clock as an absolute deadline across
uninterrupted delay chunks. Focus checks consume that budget. Actual accepted
holds are counted from key-down until key-up, including dispatch and inspection
overhead; physically released paused time is excluded. A new press still uses
fresh exact-window validation, and holds continue bounded focus checks.

Image decisions and nonmovement input events rebase the cursor so an explicit
later wait, camera tap, jump or interaction keeps its authored pulse. The
source Walk routine's initial `freq // 8` credit is 0.125 stud, not 125ms; it is
not applied here and cannot explain the reported large overshoot. Remaining
single-inspection, scheduler and event-delivery latency is unmeasured. This is
a static timing repair and compile check, not a gameplay timing verification.

## Camera Reset, Collection Budget, and Wall Alignment — 2026-12-04

- Removed `.` spawn/hive camera-spin probes and the post-alignment 180° hive camera flip in `autonomy.rs`; resets use zoom-only `reset_camera_actions()` preserving hive-facing `yaw = 0`, added `DiscoverSlot` (`1..6`) for pre-claimed hives, and reduced respawn fallback grace to `4500ms`.
- All 31/31 collection routes (`collect:*`, including `nightmm` and `blueberrydis`) compile from Sentra `.lua` files under `native/macro/routes/paths/collections/`, with `validate_collection_travel` and `NavController::set_travel_timeout_ms` supporting routes up to 600s (`lidart`).
- Wall-aligned Lua gather patterns (`WalkAlign`, `Pattern.Alignment`, `SetAlignment`, `-- align`) use `AnchorReturn::finish_yaw_only` so phantom cross-field X/Y return walks are not injected, and `allow_drift_fallback` allows compiling `e_lol.lua` and all 15 installed Lua patterns.
- Tightened navigation vision prompt verification in `macro_navigation_vision.rs` and `macro_collection_vision.rs`: removed standalone single-letter `rev-makehoney` matching, narrowed top-banner search bounds, tightened tolerances (`22` for contrast templates, `12` for `rev-press-e`), and required dark-pill contrast (`min_contrast = 72` for bright prompt text) so sky/HUD text cannot trigger false `make_honey`/`cannon`/`press_e` hits.
- Fixed `Resetting` in `macro_navigation.rs` and `autonomy.rs` so an unverified initial `recovery_hive_slot` never skips `ClaimHive` without `reset_anchor_confirmed` or an already-verified claim slot, required `scene.cannon.is_some()` consistently across cannon detection/launch, and fixed macOS `is_focused_target` (`window_match.hpp` / `platform.mm`) so untitled fullscreen titlebar helper overlays (`<200` wide or `<120` high) do not cause false `"Roblox lost focus"` stops.
- Updated respawn & hive-claim alignment: raised `Reset` respawn grace to `7000ms` and added a `3000ms` focus-checked spawn settle wait before camera/anchor confirmation and walking (`autonomy.rs`), converted `spawn_to_hive_steps(1..=6)` to wall-clamped `22.0` forward + `4.0` back + `9.2`-tile lateral pad traversal (`macro_routes.rs`), reset `stalled_movement_ms` and `occupied_streak` between candidate hive moves (`macro_navigation.rs`), and added full Retina scaling `[8, 7, 6, 10, 12, 16]` with tolerance `28` for `Claim Hive` / occupied hive prompts (`macro_navigation_vision.rs`). Live Roblox timing and gameplay remain unverified.
