# Native Rust macro engine

`sentra-macro` builds the `SentraMacro` dynamic library used by the Tauri
service. Its public C ABI is defined by `../macro/include/sentra_macro.h` and
`../macro/include/sentra_inference.h`; `repr(C)` layouts have compile-time size
checks. Success is `0`, errors are `-1`, and failed handle creation returns `0`.

Rust owns playback scheduling, interruptible delays, pause/resume, finite or
infinite loops, speed, per-context logical and delivered inputs, the single
foreground input owner, recording limits and callback lifetime, template
sharing and memory limits, image branches, fresh-frame checks, and emergency
stop. Pausing releases delivered inputs while preserving the logical chord;
resuming restores modifiers first. Failed releases retain the context and its
input ownership for an explicit cleanup retry.

The separate `SentraPlatform` C++ library owns operating-system calls only:
permission inspection/request, window inspection, input delivery/release,
capture, physical recording hooks, physical Ctrl+Shift+F12 state, and a
monotonic clock. Its private ABI is `../macro/include/sentra_platform.h`.
The additive ABI 1 `sm_focus(context, error, capacity)` entry point restores and
activates only that live context's pinned PID/window and verifies foreground
readiness. It is reserved for an explicit user Start/focus action, requests no
permissions, and submits no input. Playback never calls it or cycles focus.
Recording stop disables and drains callbacks before Rust frees callback data.
Only the explicit `sm_request_permissions` entry point requests permissions.
The optional ONNX adapter stays in that library behind Rust ABI forwarders;
no model or third-party application code is included.

Build the adapter first and supply its output directory:

```sh
cmake -S ../macro -B ../macro/build/platform -DSENTRA_PLATFORM_ONLY=ON
cmake --build ../macro/build/platform --config Release
SENTRA_PLATFORM_LIB_DIR=../macro/build/platform cargo build --release
```

Run these commands from this directory. On a generator that uses configuration
subdirectories, use the directory containing `SentraPlatform.lib` instead.
Ship both dynamic libraries in the same directory. macOS uses `@loader_path`
to find the adapter. The app build automates the same steps in isolated output
directories. The original C++ execution engine remains a reference/test target
and is excluded from the production platform library.

```sh
cargo test --lib
```

Unit tests use a deterministic in-memory Rust adapter and do not link native
input code. They verify runtime decisions and C ABI contracts, not delivery to
the OS or acceptance by a game. Actual input is foreground-only and shared
with the user's physical keyboard and pointer; background or minimized input,
independent virtual cursors, and physical-input isolation are not provided.
