# Sentra

Sentra is a native Roblox account and session manager built with **Tauri 2, Rust, React, TypeScript, Redux Toolkit, React Query, Zustand, and Tailwind CSS**. Production builds do not require Electron or Node.js.

This is a migration under validation, not a signed, release-certified replacement. See [the audit and verification record](docs/SENTRA_AUDIT.md) for supported workflows, actual test evidence, and unfinished work.

## Workflows

- Account management, native Roblox sign-in windows, manual signup, account health checks, encrypted backups, and explicit legacy-data recovery.
- Existing profile, friends, groups, games, avatar, catalog, inventory, and transaction interfaces, backed by bounded native HTTP and SQLite access.
- Smart launch parsing for game links, private/share links, server IDs with a place, profiles, and usernames; bounded sequential batches with progress and cancellation.
- Session Watcher with process identity checks, incremental Roblox log correlation, disconnect classification, opt-in bounded restart, server history, and redacted diagnostics.
- Installation discovery, managed Player downloads, cancellation/removal, Fast Flags, portable performance profiles, and owned-client window tiling.
- Native local Discord Rich Presence, tray controls, window-state restoration, configurable appearance, and privacy mode.
- Compact browser navigation injected into the existing Roblox webview, with one reusable window per account rather than a second toolbar webview.
- Opt-in idle-only anti-AFK, per-client pause, tracked-client minimize/restore, and CPU/RAM readings in the original Watcher.
- Watcher account search/status filters, select-visible, explicit auto-rejoin, and a sequential launch queue with progress and cancellation after the current launch finishes.
- Account validation with cancellation and accurate network/rate-limit outcomes; bulk import reports failures and keeps only unsuccessful lines for retry.
- Server search/free-slot filters, most/least-populated ordering, manual refresh, and opt-in cached region lookup in the existing server table.
- Watcher launch presets save a target and up to 30 selected accounts in the vault. Batch options can skip the primary account and assign each account a separate open public server.
- Watcher tabs give access to searchable server history, exact server links, performance presets, and redacted diagnostics.
- Refresh a saved sign-in through the account menu or the Add Account dialog while keeping its notes, order, and local account ID. The browser toolbar can collapse and search the page on supported webviews.

The November 4 fixes preserve Sentra's original interface. Account saves accept native empty responses correctly; avatar textures use binary-safe transport and preserve multiple materials. Failed texture loads offer a retry instead of silently showing an untextured gray model. Advanced settings keep drafts and report save or window-arrangement errors.

The continuation fixes native browser-account imports and waits for account persistence before reporting success. Temporary connection failures no longer invalidate saved sign-ins. Launching no longer silently enables auto-rejoin; failed teleports, cancellation during restart, and OS-refused closes retain actionable state. See the latest verification entry in [the audit and verification record](docs/SENTRA_AUDIT.md).

Anti-AFK is off by default. It sends F13 at a configurable 1–19 minute interval only to tracked, in-game clients after at least five seconds without user input. It can briefly switch focus; macOS needs Accessibility permission, and hidden/minimized clients may be skipped. Live Roblox effectiveness and Windows runtime behavior are not yet verified. Unsupported CPU/RAM limits, headless mode, and timed relaunch remain visibly disabled; existing preferences are retained, not discarded.

Roblox controls authentication, purchases, server access, client compatibility, and which Fast Flags are accepted. Sentra does not bypass CAPTCHA or platform restrictions. The old generator/sniper screens now provide user-completed signup and bounded username availability checks; they do not create accounts automatically or reserve usernames.

## Development prerequisites

- Node.js 24 and npm.
- A Rust toolchain satisfying the crate's Rust 1.88 minimum. Current stable is used for validation.
- CMake 3.21+ and a C++20 compiler for the native Macro library. Macro engine setup, permissions, calibration, and verified capability limits are described in [docs/macro/NATIVE_MACRO.md](docs/macro/NATIVE_MACRO.md).
- macOS: Xcode Command Line Tools. The configured deployment minimum is macOS 11, but old macOS/WebKit versions require separate runtime testing.
- Windows 10/11: Visual Studio C++ Build Tools, the Windows SDK, and WebView2. Windows installers must be built on Windows with the MSVC toolchain.

```bash
npm ci --ignore-scripts
npm run dev
```

`npm run dev` starts Vite and the Tauri application. `npm run dev:web` is only a browser preview: it deliberately shows a desktop-connection message rather than simulating account access.

The Rust crate and JavaScript Tauri packages are constrained to the same 2.11 minor release. Upgrade them together; the desktop build rejects incompatible minor versions.

## Commands

| Command                                 | Purpose                                                                           |
| --------------------------------------- | --------------------------------------------------------------------------------- |
| `npm run typecheck`                     | Check renderer and shared TypeScript, including tests                             |
| `npm run check:contracts`               | Test/check native command names, registration, and top-level argument nullability |
| `npm test`                              | Run frontend transport, parser, state, accessibility, and workflow tests          |
| `npm run test:native`                   | Run native tests; the live download test is ignored by default                    |
| `npm run lint`                          | Check active application code                                                     |
| `npm run build:web`                     | Typecheck and build frontend assets into `dist-web/`                              |
| `npm run build:native -- --bundles app` | Build a macOS application for the host architecture                               |
| `npm run build:mac`                     | Build a universal macOS application/package                                       |
| `npm run build:win`                     | Build the Windows x64 NSIS installer on Windows                                   |
| `npm run format`                        | Format active frontend/configuration/documentation files                          |

For universal macOS builds, first install both Rust targets:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

Native output is under `src-tauri/target/release/bundle/`, or `src-tauri/target/<target>/release/bundle/` when a target is specified. Build output and dependencies are gitignored.

## Safe isolated verification

Use a new, empty temporary directory. Test mode disables real account login/browser windows, Roblox launches and client-window control, uses a temporary local encryption key instead of the OS vault, and does not restore normal browser/window state. Managed installer downloads remain available; shared macOS Fast Flags cannot be changed in test mode.

```bash
SENTRA_DATA_DIR="$(mktemp -d /tmp/sentra-test.XXXXXX)" SENTRA_TEST_MODE=1 npm run dev
```

Both variables are required for isolation. `SENTRA_DATA_DIR` alone is a real data-location override, not a safety mode. Test mode is honored by release bundles as well as development builds. Do not import real credentials into a test directory: public/network functionality and explicit file dialogs still exist.

## Data compatibility

- macOS retains `~/Documents/Sentra/config.json` and `~/Library/Logs/Roblox`.
- Historical Application Support configurations are detected but never copied back automatically when the main configuration is missing. Choose a backup explicitly to restore its data and PIN, or choose Start fresh to create an empty, unprotected configuration.
- Windows uses `%APPDATA%\sentra\config.json` and `%LOCALAPPDATA%\Roblox\logs` (including the `Logs` spelling).
- Account payloads use authenticated encryption. An optional PIN/master password uses Argon2id; otherwise the key is protected through macOS Keychain or Windows DPAPI. Startup preferences and vault lockout metadata remain readable in the envelope.
- Migration keeps original bytes in a backup, retains unknown fields, uses atomic writes, detects external modifications, and merges concurrent account edits or reports conflicts.
- Keep an encrypted account export before moving machines or changing OS users. OS-bound keys and old OS-encrypted data cannot simply be copied to a different account.

Do not manually replace a damaged configuration with an empty file. Use the recovery screen to reload or explicitly choose the correct backup. If you intentionally rename the Sentra folder, the running app closes its cached vault; a fresh start leaves renamed folders and historical backups untouched. Start fresh cannot overwrite an existing configuration. Original migration backups can contain credentials in their historical format; protect them accordingly.

## Structure

- `src-tauri/src/commands/`: validated native entry points.
- `src-tauri/src/services/`: storage, encryption, HTTP, processes, logs, launching, installation, SQLite, and Discord IPC.
- `src/renderer/src/api/native.ts`: central typed Tauri transport.
- `src/renderer/src/api/roblox/`: pure response transformations and renderer-side parsers.
- `src/renderer/src/stores/nativeStore.ts`: Redux runtime state.
- `src/renderer/src/features/`: Sentra's existing interface and integrated native workflows.
- `assets/branding/`: versioned application icons; `assets/lists/`: catalog data.
- `RoALT-1.0.0/` contains the user-provided reference for the latest feature pass. See the [RoALT 1.0.0 release notes](https://github.com/inspectsoftware/RoALT/releases/tag/v1.0.0).

## Release gates

The CI workflow defines macOS ARM64/Intel and Windows x64 tests/builds; an unexecuted workflow is not Windows verification. Developer ID signing, notarization, Windows signing, and a Sentra-owned signed-updater feed are not configured. Never reuse RoALT's signing keys, release publisher, Discord identity, or donation links.

The original `RoALT-main` snapshot had no standalone license file or Cargo license declaration. The migration document records where its adapted parser and fixtures came from. The newer `RoALT-1.0.0` reference carries the MIT license. Sentra uses [GPL-3.0](LICENSE).
