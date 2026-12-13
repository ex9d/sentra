# Revolution compatibility work — November 29, 2026

This records implementation evidence and remaining boundaries. Full feature parity with Revolution 0.9d-hotfix2 has **not** been established.

## macOS window failure

On macOS 27.3 (26C5047e), a read-only probe of the running Roblox process found six layer-zero windows. Five were offscreen helpers, including four 1470 × 33 titlebar windows. The visible game window was 1470 × 878 at (0, 33). The old unpinned selection returned the first layer-zero window, including an offscreen helper; subsequent exact-window AX matching failed.

The adapter now chooses the frontmost eligible onscreen window when initially selecting a process. Explicit window IDs stay pinned. Already-focused windows need no AX window enumeration. Public app activation is permitted only for a sole visible pinned window, followed by verification of that exact CG ID. Multiple windows require a mutually unique same-process AX/CG match, with bounded titlebar/content-frame differences. Ambiguity fails.

Read-only verification returned the actual game window after this change. No Roblox input or permission changes were performed. The diagnostic process's AX permission is separate from Sentra's permission.

Posting capability and explicit permission requests now use `CGPreflightPostEventAccess` / `CGRequestPostEventAccess`, the public APIs for event synthesis. AX access remains relevant to AX window operations. Apple documents the macOS 27.3 split between System & App Protection Override and Accessibility: https://developer.apple.com/news/?id=oqng0zjk . The app uses that terminology instead of directing every user to the older Accessibility pane.

## Sources and identity

- Installed reference: `/Applications/Revolution Macro.app`, 0.9d-hotfix2 (90402), previously recorded universal executable SHA-256 `d10f602846d8b700fab35ea1eb316f0e0f5c23c8d3a488f124c312cb6207f25c`.
- Fifteen plaintext gather Lua files were inspected in the user's installed `RevolutionMacro/Patterns/gather` folder. They remain local user files and are not bundled in Sentra.
- `Patterns/patterns.bin` is an opaque 174,147-byte package. A header scan found no ordinary archive signature. Its contents, navigation coverage and protection format remain unknown; no decryption was attempted.
- The official Go module proxy retained the older source `github.com/nosyliam/revolution@v0.0.0-20250120031029-3f890744b55a`, commit `3f890744b55a46a50a62294bd9dd2454818ef9b3`. Archive SHA-256: `767f6bffd75f84ce774a4b6e484d9f5fd348b6d6f7255bcda25718f0ccdb5bdb`. Its README and `LICENSE.md` declare GNU GPL v3, copyright 2024 nosyliam. Sentra's independent Rust compatibility implementation retains attribution and uses the repository's GPL-3.0 license.
- That January 2025 source is not the installed November 2026 build. Agreement with it does not prove current-version equivalence.
- REA inventory parent evidence: `ev_71a7f53ef8a2658dde17535e980b19dddf95b8feeff5d26e589a1dec430792d5`; directory metadata/range identity `a176b35a7cc11cfed6d69f033bdc5caa3baa6c0416daffa3847e89791fb879bd`. This inventory read no script bodies and does not identify their complete bytes. Source review and compiler checks are separate evidence. Retained checkpoint: `/tmp/sentra-revolution-pattern-evidence-2026-11-29.json`.

## Script execution boundary

The Rust compiler provides a restricted Lua environment and produces native macro actions without sending input. It supports numeric loops, conditionals, assignment and the observed movement/settings APIs. Timed asynchronous walks overlap on a virtual timeline. Yaw uses calibrated 45-degree steps; current camera-tap compatibility emits comma/period inputs and reports its difference from the older executor, which ignored direct rotation KeyPress calls.

Compilation is text-only and has no filesystem, process, network, package or application-state APIs. Limits cover source size, memory, Lua instructions, action count and virtual duration. Native wait actions retain the existing one-hour per-action bound. A Gather cycle also bounds planning time/iterations and interrupt cleanup overrun.

The chosen source and settings are saved in the existing encrypted per-account profile. Import first inspects defaults, then compiles the exact settings that will be stored. Native trace previews show commanded movement, not observed world position. The compiler uses explicit speed/camera calibration; it does not measure live speed buffs or recover camera bearing from the game.

The read-only installed-file probe compiled fourteen of the fifteen scripts for first and repeat/interrupted passes. `e_lol.lua` declares `SetDriftComp(true)`, which still requires recognition/alignment feedback and is rejected for playback instead of being silently ignored. This is compiler compatibility evidence, not observed game equivalence. Continuous manual-field cycles carry iteration and final yaw; changing the script or calibrated start then requires a fresh start. Recorded outbound/return routes re-establish the configured cycle anchor.

The packed route file's SHA-256 is `9ba1b67fa8f31b61049626914db1bb9df1cc41142af6c1f92136b4568ed0bd4b`. Its observed entropy is 7.999 bits/byte, and gzip, zlib and xz decoding did not recognize it. That does not identify an encryption format.

Packed built-in routes, autonomous quests/Memory Match, nectar optimization, current AI models and coordinated hopping remain separate incomplete features. See the [six-tab matrix](revolution-tab-matrix.md).
