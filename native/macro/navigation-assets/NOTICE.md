# Bee Swarm navigation detector assets

These image assets combine public GPL-3.0 templates from [Natro Macro](https://github.com/NatroTeam/NatroMacro/tree/094f9c7b97e27f05e23f04beebecb7396bff5fd9) (`094f9c7b97e27f05e23f04beebecb7396bff5fd9`) and [Revolution Macro](https://github.com/nosyliam/revolution/tree/3f890744b55a) (`3f890744b55a`, macOS/Retina prompt, hive state, interaction `[E]`, top honey anchor, and disconnect bitmaps prefixed with `rev-`).

Copyright: Natro Macro contributors and Revolution Macro contributors. Both upstream repositories distribute these files under GNU GPL version 3; its complete license is retained in `LICENSE.GPL-3.0.txt`. No independent image-license exception was identified in the source files.

| Local image               | Source file and bitmap key                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------- |
| `claimhive.png`           | `nm_image_assets/reconnect/bitmaps.ahk`, `claimhive`                                     |
| `makehoney.png`           | `nm_image_assets/convert/bitmaps.ahk`, `makehoney`                                       |
| `redcannon.png`           | `nm_image_assets/general/bitmaps.ahk`, `redcannon`                                       |
| `collectpollen.png`       | `nm_image_assets/convert/bitmaps.ahk`, `collectpollen`                                   |
| `shiftlock.png`           | `nm_image_assets/general/bitmaps.ahk`, `shiftlock`                                       |
| `emptyhealth.png`         | `nm_image_assets/reset/bitmaps.ahk`, `emptyhealth`                                       |
| `collection-e-button.png` | `nm_image_assets/e_button.png` (root file, not the unrelated solid stripe in `general/`) |

The `hive-*.rgba` and `spawn-*.rgba` files reproduce the source-generated solid 22 by 4 color blocks from `nm_image_assets/reset/bitmaps.ahk`. These are color-area heuristics, not unique camera landmarks. Source RGB constants and hashes are retained in `manifest.json`.

Alignment counts complete overlapping 22 by 4 color windows in the source's
top-quarter spawn or bottom-quarter hive region, using width squared / 3200
and per-channel tolerance 5 (spawn) or 4 (hive). A point-lattice prefilter only
rules out impossible counts; it does not require disjoint patches or an extra
color-area span. The host still requires two fresh matching frames before
accepting the camera anchor.

Each PNG is the exact Base64-decoded source image. Its companion `.rgba` is a lossless decoding to straight RGBA8, top row first, with alpha preserved; no resizing or image adjustment was applied. `manifest.json` records dimensions, source keys and hashes. The Rust helper scales only its in-memory matching coordinates and treats transparent pixels as a mask.

These are small, partial prompt glyph masks and an empty health-bar pattern, not full scene classifiers. The optional health scan runs only while waiting after reset keys, never during hive travel. Repeated same-location matches followed by disappearance can shorten that wait, but only a fresh spawn or hive anchor permits the reset handoff. Live gameplay recognition remains unverified.

`buff-*` assets retain the exact PNG samples and generated solid patterns from `lib/Walk.ahk`; `toppollen` is from `nm_image_assets/offset/bitmaps.ahk`. The independent Rust matcher does not copy the separately licensed Gdip image-search implementation. Buff samples are narrow, native-scale UI fragments and are unverified against live gameplay; an unreadable anchor or ambiguous stack is unknown. The configured unbuffed stat already includes permanent equipment/passive bonuses, so only observed temporary modifiers are applied.

The 11×9 opaque two-color `collection-e-button` sample is the generic interaction
glyph used by `nm_Clock`, `nm_HoneyDis` and `nm_TreatDis` in the pinned
`submacros/natro_macro.ahk`. It proves neither destination identity nor receipt
of a reward. Those routines submit E down for 100 ms, release E and wait 500 ms;
their one-hour timestamps are attempts, not independently confirmed rewards.
Sentra searches a narrower centered upper HUD band at five bounded scales;
this is an independent portability adaptation of the source's full upper-half
search with color tolerance 30. Live recognition remains unverified.
