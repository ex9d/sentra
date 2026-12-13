# Native Macro engine

Sentra's current host is Tauri/Rust with React/TypeScript. The production Macro module is a C++20 engine, built as `libSentraMacro.dylib` on macOS or `SentraMacro.dll` on Windows and loaded by Rust through the versioned C ABI. The same native library contains the OS adapter and optional ONNX inference. The [Rust execution kernel](RUST_KERNEL.md) is retained for historical comparison and regression reference; the desktop build does not compile or package it. Sentra keeps account credentials in the existing account manager and resolves targets from tracked account/session/process identities. The retired Electron implementation is available in Git. Compatible legacy timestamped key and mouse events migrate when read or imported. Records that cannot migrate remain stored and appear as migration errors.

## Working paths

- Choose accounts in Accounts, then start from Macro. Macro reuses a verified same-account client or launches the requested game through the existing authenticated launcher. It waits for game readiness before the focus countdown. Watcher does not need to be enabled or configured. With multiple accounts selected, choose which one to run; input still belongs to one focused client at a time.
- Macro polls its own client identities and game logs independently. A crash or disconnect stops input and retains a visible failure. Preparation is cancellable per account, duplicate preparations are rejected, and a timed route is never resumed automatically after a crash.
- Universal recording and playback use native physical key-down/up, mouse movement, button edges, scroll, speed, finite or infinite loops, cancellation, and image conditions. The editor preserves each event's pre-delay. Recording observes the chosen focused process and excludes synthetic events.
- Focused input has a single global owner. Each client retains separate logical and delivered-input state, cursor coordinates, timers, cancellation, and diagnostics. The backend refuses a competing owner. Focus loss stops playback and releases delivered inputs. After the cancellable countdown, Start/Record/Resume explicitly restore and activate the verified client window, confirm readiness, then start playback. Normal playback never cycles focus. Stop remains available while focus is pending.
- The physical emergency chord is **Ctrl+Shift+F12**. Playback requires the permissions needed for that chord. The UI emergency action calls the native stop separately from the capture/inference controller lock and invalidates pending starts. Held-key cleanup failures remain visible and retain ownership.
- macOS uses Quartz and a listen-only event tap. Windows uses SendInput and application-owned low-level input observers. Input acceptance by an OS API is recorded separately from application/game verification.
- macOS 14+ capture uses ScreenCaptureKit screenshots. Windows currently uses a foreground GDI fallback. Each frame has a source window and monotonic acquisition timestamp. The engine rejects invalid or stale captures and minimized windows. Capture preview is opt-in and manually refreshed.
- Image triggers compare a user-captured BGRA template against its calibrated window region. Templates are shared, bounded, and deduplicated. This is actual pixel matching. Recalibrate after changing resolution, UI scale, or the game's appearance.
- BSS gathering supports all 17 fields, closed rectangle/snake patterns, stationary gathering, finite/infinite cycles, full-backpack image triggers, calibrated outbound/return routes, conversion, and up to three timed planter tracks. Travel can use built-in paths or account-owned recordings. A recorded route is one pass at speed 1. Timers persist per account and completion merges preserve concurrent profile edits.

In recorded travel mode, conversion needs a recording from a repeatable hive position to the gathering anchor and another back. Calibrate the camera and movement timings in the actual game and start from that hive position. Gathering without routes starts at the field with conversion disabled. Mouse input is placed inside the selected client. Routes and template anchors are checked against their account assignments.

The BSS scheduler dispatches calibrated routines. Optional distance calibration derives hold times from configured walking speed, leg distance and a post-release delay. These are commanded estimates, not position measurements. Minimum gathering time gates full-backpack image returns; the maximum gathering time remains a hard bound. Repeated cycles require paired outbound and return routes so a route is not replayed from the wrong anchor.

The Macro workspace now follows Gather, Collect, Planters, Status, Tools and Settings, with persistent Start/Pause/Stop controls. Gather exposes width/length multipliers, complete-pattern repetitions, quarter-turn direction and horizontal mirroring. A moving pattern must fit at least one whole configured batch; it no longer silently degrades into waits. Sprinkler hotbar selection sends one physical slot tap per gathering entry. Collect can send up to eight user-configured hotbar items on timers; timers are serviced at completed pattern anchors, so a due item can be delayed by one batch. These are actual recorded/input operations, not inventory, quest, or dispenser recognition.

Gather's square path preview shows the configured rectangle or snake relative to its starting point. Corner controls choose the covered quadrant using the existing quarter-turn/mirror settings, and quick rotate/mirror controls update the same profile. The preview is a diagram of commanded geometry, not a live minimap or detected field position. Timing, alignment, consumables, planter routines and recorder controls remain available in their respective sections.

In **Planters → Add track**, choose **Built-in field path** in automatic travel mode or **Recorded hive-to-hive** in recorded mode. A built-in trip walks or takes the cannon to the existing field anchor, not to an arbitrary planter, then resets and reconfirms the owned hive before gathering. It requires a fresh Ready image before interacting and a separate fresh Result image before advancing the timer. No Ready image match means no input and a five-minute retry delay within the run. If input was sent but Result cannot be confirmed, the macro stops and leaves the timer due. Sentra does not click harvest confirmations on its own. In recorded mode, a complete account-owned hive-to-hive routine can include its own image checks; completion alone does not prove a harvest. See the [route audit](../../docs/macro/AUTONOMOUS_ROUTE_SOURCES.md) for evidence and limits.

The AI and Detection page includes collapsed advanced movement diagnostics. Its Rust policy inspector evaluates supplied observation batches with conversion, token eligibility, commitment/interruption and geometric zone rules. Missing, stale or out-of-order observations remain explicit. This is analysis only: the independently configured scoring policy is not yet connected to live token detection or navigation. See the [installed Revolution comparison](../../native/macro/research/revolution-0.9d-hotfix2.md) for the evidence and remaining gaps.

## Scope and open verification

This implementation does **not** yet fulfill the complete autonomous BSS specification. macOS text recognition is limited to English hive labels, not general game HUD reading. There is no trained BSS detector, automatic field/landmark localization, visually verified planter inventory/growth, nectar rotation solver, dynamic drift correction, or autonomous quest/boss/Memory Match logic. Custom recorded routines are not presented as autonomous recognizers. Live gameplay verification is still needed.

True simultaneous independent background keyboard/mouse delivery, physical input isolation, and minimized operation are disabled. Shared global OS input and virtual cursor state do not establish per-process input acceptance. ProtoInput/Nucleus techniques involving target-process injection are excluded by the request's supported-interface constraints. There is no PostMessage success claim, foreground cycling, VM, RDP, separate login session, or protected-client modification.

## Permissions and evidence

In Macro, choose **Request permissions** and allow the current Sentra app to control Roblox. macOS 27.3 and later expose this under **System & App Protection Override**; older versions use Accessibility. Explicit requests run on macOS's main queue, one missing permission at a time: event-posting control, Input Monitoring, then Screen & System Audio Recording for capture. Newer systems open Privacy & Security without guessing an undocumented URL for the renamed pane. Return to Sentra and request the next missing permission. Reopen Sentra if macOS requires it. Reading capabilities never requests permission.

Observed on the implementation host on 2026-11-27:

- Native macOS ARM64 dylib and diagnostic probe compiled.
- Native regression checks passed using a deterministic test platform adapter. These test timing, cancellation, ownership, cleanup, recording conversion, image conditions, and stale-frame rejection. They do not verify delivery to a game.
- An actual unfocused Cocoa receiver returned two different rendered frames through ScreenCaptureKit. Source window IDs matched, timestamps advanced, and sampled pixels changed. No physical input or foreground activation was submitted by that exercise.
- Focused keyboard/mouse exercise returned `permissionRequired` before creating a receiver or submitting input. Accessibility and Input Monitoring were denied to the execution process. Screen Recording was granted.
- Roblox input, BSS gameplay, Windows runtime behavior, minimized game processing, and input timing under load remain unverified. An existing Roblox process had no discoverable capture window during the read-only capture attempt.

The machine-readable reports are in [compatibility/](../../native/macro/compatibility/). Capabilities describe the backend and permissions. A controlled Cocoa capture result is specific to that receiver and platform.

Historical Rust-kernel verification: the explicit-focus ABI path passed Apple Silicon and Intel compilation, 21 deterministic Rust kernel checks, desktop compilation and a Windows Rust type check. The then-production controlled receiver exercise returned `permissionRequired` before submitting any input: Accessibility and Input Monitoring were unavailable to the diagnostic execution process. This does not establish the separate app's permission grants or prove gameplay delivery. See [explicit-focus evidence](../../native/macro/compatibility/macos-arm64-explicit-focus.json).

A separate desktop check then opened the signed Sentra bundle in an empty isolated workspace and loaded Macro through its real native IPC. The app itself reported missing Accessibility and Input Monitoring; Screen Recording was not listed as missing. No input or permission request was submitted. See [application readiness](../../native/macro/compatibility/macos-arm64-application-readiness.json). Enable the current rebuilt copy in the corresponding privacy pages. If an older Sentra entry is already enabled but access is still missing, remove that old entry and add this copy, then reopen Sentra.

Historical verification on 2026-11-28: the then-production Rust runtime and its adjacent OS adapter loaded successfully from the rebuilt app bundle. All 20 public ABI symbols resolved and the read-only capabilities query succeeded. Apple Silicon and Intel macOS compilation passed; the Rust Windows target type-checked, while Windows OS-adapter compilation/runtime remain unverified. The new Rust kernel passed 18 deterministic regressions, BSS/policy/service checks passed 35 tests, and Macro UI checks passed 12 tests. Strict Rust lint, frontend type/lint checks and the 50-command IPC contract check passed. See [the packaged Rust runtime report](../../native/macro/compatibility/macos-arm64-rust-runtime.json). Accessibility and Input Monitoring remained unavailable to that execution process; those reports do not establish gameplay-input delivery for the current C++ library.

On 2026-11-29, the restored production C++ engine and diagnostic probe compiled for Apple Silicon and Intel. Both deterministic CTest suites passed for each architecture, including explicit focus, competing-owner reservation, emergency cancellation, activation/removal/shutdown serialization, exact target identity, recording startup/drain interleavings, image-plan lifetime and the shared image-memory budget. Both libraries exported all 21 current `sm_*` ABI entry points, including `sm_focus`. The Apple Silicon library's dependency inspection showed C++ and system frameworks with no separate `SentraPlatform` or Rust-kernel dependency. These checks submitted no OS input, capture, foreground activation or permission request.

## Build and checks

Each context retains its own queue, pause clock and image state. Pausing one
context excludes its paused time from movement waits and elapsed time; an image
check recaptures after a pause instead of reusing pre-handoff evidence. Removing
a stopped context frees its queue while retaining failed-cleanup contexts for
another release attempt. The production backend still has one foreground input
owner; these fixes do not establish simultaneous background Roblox input.

The optional ABI 1 `sm_movement_time(context, out_ms, error, capacity)` query
reports cumulative accepted W/A/S/D hold time across batches, including focus
inspection and input-dispatch time while a nonzero direction remains held.
It excludes stationary waits and pauses after inputs have been released. The navigation host uses its deltas
to count short walking legs that finish between captures; it still needs fresh
scene evidence to decide whether movement made progress. The counter measures
commanded input, not character position. Older libraries without this export
retain observation-based timing.

Timed walks use an absolute deadline on that delivered-input clock. Consecutive
delay chunks do not restart a full wait after every focus inspection. Every new
press still validates the exact focused window; holds check again at most 20ms
after the previous inspection returns. Cleanup releases do not enumerate window
geometry for keyboard events. Image decisions and nonmovement input events
rebase the timing cursor, retaining a later explicit wait or camera/jump pulse.
Inspection, OS scheduling and event delivery can still overrun a deadline once;
this clock does not measure Roblox character displacement.

The additive ABI 1 `sm_focus(context, error, capacity)` entry point is reserved
for an explicit user Start/focus action. It restores and activates the pinned
process/window, checks foreground readiness, and sends no input or permission
request. Playback continues to require focus and never cycles foreground apps.
macOS initially chooses an onscreen game window rather than an offscreen
process helper. An already-focused exact window needs no AX enumeration.
A sole visible pinned window uses public app activation and exact-ID final
verification; multiple windows require a mutual-unique same-process AX/CG
match. Unavailable or ambiguous matches fail before input.
Windows verifies the exact HWND/PID before restoring and requesting foreground
activation. OS denial is returned as an error.

The follow-up [explicit-focus report](../../native/macro/compatibility/macos-arm64-explicit-focus.json)
records a historical successful platform-only adapter build, then-production Rust library build,
21 deterministic Rust regressions, strict Rust lint, and the reference C++
regression suite. The controlled `--exercise-focused` was linked to that new
then-production Rust library and returned `permissionRequired`: Accessibility and
Input Monitoring were both unavailable to the execution process. No permission
request, receiver creation, or input occurred; native activation and gameplay
delivery remain unverified.

`cargo build` with the desktop feature runs CMake with `SENTRA_PLATFORM_ONLY=OFF` and copies the resulting C++ `libSentraMacro.dylib` or `SentraMacro.dll` to `src-tauri/native/<Rust target>/`. It removes the obsolete adjacent `SentraPlatform` artifact for that target and does not launch a nested Cargo build. Tauri packages that directory as native resources. Runtime loading uses the bundled resource path in production and the compiled library path in development. A Windows cross build requires an explicit CMake toolchain. CMake and platform C++ tools are required for CI and local builds.

The retained Rust reference kernel has its own deterministic adapter checks. Its optional platform-only adapter can still be built separately with `SENTRA_PLATFORM_ONLY=ON`; neither is used by the desktop production build:

```sh
cargo test --manifest-path native/macro-rs/Cargo.toml --lib
```

The following commands build the production C++ engine, deterministic regression suites and diagnostic probe:

```sh
cmake -S native/macro -B src-tauri/target/macro-tests -DSENTRA_MACRO_TESTS=ON -DCMAKE_BUILD_TYPE=Release
cmake --build src-tauri/target/macro-tests --config Release
ctest --test-dir src-tauri/target/macro-tests -C Release --output-on-failure
src-tauri/target/macro-tests/sentra_macro_probe --capabilities
```

The probe's opt-in `--exercise-focused` creates a controlled receiver and checks observed keys and clicks. Run it only when ready for the receiver to become focused and after granting its required permissions. `--exercise-capture` creates an unfocused controlled receiver, changes its rendered pixels, and verifies two new native captures. Neither exercise targets Roblox. The default capabilities command sends no input and performs no capture.

## Models

The real ONNX adapter is optional. Build with a separately installed ONNX Runtime SDK by setting `SENTRA_MACRO_ONNX=1`, `ONNXRUNTIME_INCLUDE_DIR`, and `ONNXRUNTIME_LIBRARY`. The default build has template detection and reports ONNX unavailable. Native ONNX-enabled source was type-compiled against the official 1.22 headers. Runtime inference against trained weights has not been exercised here.

Model imports use an explicit file picker, a manifest, streaming SHA-256 verification, and a managed digest-named copy. Native loading verifies the digest again. Shared sessions serve separate client/frame-tagged requests with bounded CPU threads, reused inference buffers, model/memory limits, and backpressure. The implemented provider is CPU. CUDA, DirectML, CoreML, batching, and automatic model updates are not enabled. Overlay boxes use the exact frame passed to inference.

See [MODEL_TOOLS.md](MODEL_TOOLS.md) for supplied-data annotation, validation, training, evaluation, ONNX export, quantization, and benchmarking tools. No model, dataset, or accuracy result is bundled or invented.

## References and licenses

- [Sentra native Lua routes](../../native/macro/routes/NOTICE.md) (compiled from `routes/paths/*.lua` via `routes/generate_catalog.mjs`, GPL-3.0 derived geometry from [Natro Macro](https://github.com/NatroTeam/NatroMacro)) and detector assets under [navigation-assets](../../native/macro/navigation-assets/NOTICE.md), with source digests and notices.
- [Revolution](https://revolutionmacro.com/docs/) and its [public repository](https://github.com/nosyliam/revolution-macro) informed the feature research. The bounded pattern compiler documents the older public-source semantics it implements. Current proprietary paths and model assets were not recovered or bundled; behavioral parity remains unverified.
- [ProtoInput](https://github.com/Ilyaki/ProtoInput), MIT, and [Nucleus Co-op](https://github.com/SplitScreen-Me/splitscreenme-nucleus), GPL-3.0, explain game-specific isolation. Their injected backends were not integrated.
- [SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput), [Raw Input](https://learn.microsoft.com/en-us/windows/win32/api/winuser/ns-winuser-rawinputdevice), and [Windows capture](https://learn.microsoft.com/en-us/windows/apps/develop/media-authoring-processing/screen-capture) establish documented platform constraints.
- [Quartz targeting](<https://developer.apple.com/documentation/coregraphics/cgevent/posttopid(_:).md>) and [ScreenCaptureKit frame status](https://developer.apple.com/documentation/screencapturekit/scframestatus.md) distinguish API delivery and capture freshness from gameplay behavior.
- [OpenCV template matching](https://docs.opencv.org/4.x/d4/dc6/tutorial_py_template_matching.html), Apache-2.0, was studied. The current small fixed-region comparator is implemented directly and does not require OpenCV.
- [ONNX Runtime threading](https://onnxruntime.ai/docs/performance/tune-performance/threading.html) and [execution providers](https://onnxruntime.ai/docs/execution-providers/) informed the optional shared CPU adapter. ONNX Runtime is MIT-licensed. Obtain and distribute its SDK and notices under its license when enabling it.
