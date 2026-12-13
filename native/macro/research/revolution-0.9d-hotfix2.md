# Revolution comparison — 2026-11-28

This investigation covers the user's installed macOS Revolution Macro **0.9d-hotfix2**. Sentra's implementation is independent. No Revolution source, Lua patterns, models, credentials, or packaged assets were imported. The goal is behavioral comparison; complete parity has not been established.

## Artifact identity and evidence

- Main executable: `/Applications/Revolution Macro.app/Contents/MacOS/Revolution Macro`.
- Universal executable SHA-256: `d10f602846d8b700fab35ea1eb316f0e0f5c23c8d3a488f124c312cb6207f25c`.
- Selected ARM64 slice: offset 75,825,152; size 68,245,072; SHA-256 `bc2a55eb5855629897f2ddaf417705b94605cade2e3f5bda52d8a70a9b975303`.
- REA artifact identity: `ev_822ef725b9fb7f5563991752da6ef4e99e3ae3f8c65ca799f2fba5831cf3e2dc`; inventory: `ev_c8a8b24449baf1ab5a47e897f453b7baabc54e53743529ff9a9c3d245a748929`.
- REA Go inspection: `ev_41cb99752843341a6890702ed6db656de0a5972ed65a921216a4408217284742`. Literal recovery was bounded and truncated. Compiler version was not decoded; exact application algorithms were not recovered.
- Saved REA bundle: `/tmp/sentra-revolution-evidence-2026-11-28-final.json`. Temporary evidence paths are local working files, not durable repository resources. The retained native session was closed successfully after cleanup, and the investigation was reset with all nine Evidence records saved.

Hopper's first native procedure analysis exceeded the client deadline. No successful Hopper pseudocode result is claimed. REA's filtered objdump attempt also failed because its GNU option was unsupported by Apple's tool (`ev_c47515b6ec446b3fa905831cc9012ff23e8e72ddd3bde2ab8a4b54e319667d64`). Focused disassembly below instead uses Apple LLVM 17.0.0 directly, with `--macho --arch=arm64 --disassemble --dis-symname SYMBOL` against the identity above. These observations are static, not runtime traces.

## What was established

| Area | Observed evidence | Consequence for Sentra |
| --- | --- | --- |
| Keyboard targeting | `_send_key_event`, ARM64 `0x10141e380–0x10141e478`, creates a Quartz keyboard event; nonzero PID uses `CGEventPostToPid` at `0x10141e408`, zero uses global `CGEventPost` at `0x10141e418`. Special key handling also submits global events. | A targeting API exists, but acceptance by an unfocused Roblox client and physical input isolation remain unverified. |
| Mouse | `_mouse_down`, `0x10141e47c–0x10141e520`, reads the global pointer position, creates a mouse event and uses global `CGEventPost` at `0x10141e4f8`. | This routine does not establish per-client mouse isolation. No background guarantee should be derived from the keyboard routine alone. |
| Capture | `_StartDisplayCapture`, `0x1015542fc`, checks for the `SCStream` class and contains a legacy capture fallback path. Bundle inventory includes a separate Virtual Display helper. | Capture and virtual-display architecture warrant separate verification; helper presence does not prove minimized input or capture. |
| Movement | Selected plaintext custom gather patterns reference directional distances, `WalkAlign`, asynchronous walking, first-iteration setup and interrupt cleanup. | Add explicit movement calibration and preserve balanced input cleanup. Timing estimates do not establish observed position. |
| Policy | The installed `profiles/engine-caps.json` declares 55 attributes, five actions and prefer/avoid/noTravel/hubBand zones. Token reachability/score, commitment priority and interruption margins are separate inputs. | Typed observations must preserve missing/stale values. Sentra's configurable policy formulas are independent, not recovered Revolution formulas. |
| Conversion | Selected current settings expose minimum/maximum gathering time and backpack thresholds. | Enforce minimum time before an image-triggered return; retain the maximum gather bound. |
| Persistence | Selected planter state declares per-account cursors, versioned history and three cycles. Inspected history entries were empty. | Preserve pending completions across failed writes; refresh settings at safe task boundaries. Exact growth/nectar calculations remain unknown. |

`engine-caps.json` SHA-256: `ee6fecb46416a93bfe8be6d4a7da1ba6ef8aace9545e43f638f3fe5041cb8c66`. These configuration observations describe the installed user's current settings, not factory defaults or proof those features executed. Only selected nonsecret gameplay files were read. Account credentials, private server addresses and external destinations were excluded.

Direct disassembly output identities:

- `/tmp/revolution-key-event.asm`: `5eb8dd96ae08cb6049e8cb08e57bf96cdf2bb222ec540dceccc3b56103006e19`.
- `/tmp/revolution-mouse-down.asm`: `ba20f6aff2b770bfe77ec068d1a6ec6ee002e2e3e045799be9890b478a5bdbe6`.
- `/tmp/revolution-display-capture.asm`: `2452838cc436a31f169236020817bf5542379e63453668ea4e05229733f89bc4`.
- `/tmp/revolution-frame-into.asm`: `bda1d5aeaa62f8d774520ee523752e6bc7b421e0402cf2789adff6f8452a6978` (wrapper only; does not establish frame freshness).

## Reconstruction boundary

Sentra adds calibrated distance-to-duration movement, minimum gathering time, settings refresh at task boundaries, durable planter completion retry/acknowledgment, and a Rust observation-policy inspector. The inspector evaluates supplied observations and does not dispatch input. Token scores, reachability and positions must come from validated observations; the inspector does not manufacture them or constitute live autonomous token collection.

Still unresolved: exact Revolution token scoring/preemption math; custom profile comparator semantics; navigation/localization and collision alignment; vision model formats and trained weights; OCR; nectar/growth/degradation calculations; quest, boss and Memory Match recognition; virtual display lifecycle; actual Roblox background input acceptance. No proprietary model decryption, license bypass, protected-client modification or gameplay verification was performed. A 1:1 claim would be premature.

## Live interface comparison and movement repair

The installed UI was opened and inspected through computer use on 2026-11-28. No Revolution macro was started and no gameplay setting value was changed. Views inspected were Gather, its Size/Align/Misc field editor, Collect and Planters. These are observations of controls, not proof their automation executed. The executable SHA-256 still matches the identity above. A fresh REA plist inspection confirms short version `0.9d-hotfix2`, build `90402`: `ev_ee8f1862679c9d6afe0d6cb3aa141ca6a3538b1f54cd7a22babc7084468309ef`. The imported earlier evidence plus this plist record are saved in `/tmp/sentra-revolution-ui-evidence-2026-11-28.json`.

Observed UI organization: Gather, Collect, Planters, Status, Tools and Settings, with persistent Start/Pause/Stop and account/preset controls. Gather exposes duration, pattern, field, size, alignment, repetitions, direction and miscellaneous input options. Collect exposes dispensers, bug runs, quests, buffs, Memory Match and miscellaneous categories. Planters shows three schedule tracks and five nectar categories. The presence of these controls does not recover their implementation.

Sentra now uses that main workflow and persistent run controls in its existing theme. Connected features include width/length scaling, repetitions, quarter-turn direction, horizontal mirroring, sprinkler hotbar use and up to eight timed hotbar consumables. The original independent geometry remains Rectangle/Snake/Stationary; proprietary Revolution patterns were not copied. Sentra's Collect page implements configured hotbar input, not autonomous dispenser/quest recognition. Its planter timers still run user-calibrated routines rather than optimize observed nectar or detect growth.

Two source-level no-movement defects were repaired: the start chain did not activate Roblox before its foreground-only native check, and short gather budgets silently produced waits instead of any movement. Start/Record/Resume now explicitly focus the verified account/process/window after the countdown; readiness failure blocks input and is reported. A moving configuration must fit one full closed pattern batch. Cancellation is checked after focus returns, and Stop remains available while focus is pending.

The production Rust controlled-receiver exercise remains permission-blocked before any input. See `../compatibility/macos-arm64-explicit-focus.json`. The host also reports zero valid signing identities, so local app bundles remain ad-hoc signed; this does not supply a stable developer certificate identity for macOS grants across rebuilds. No certificate, keychain trust or privacy permission was changed. Live Roblox movement and full Revolution parity remain unverified.
