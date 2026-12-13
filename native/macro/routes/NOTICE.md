# Sentra Bee Swarm Route Data

Licensed under the GNU General Public License, version 3 (GPL-3.0); see [LICENSE.md](LICENSE.md).

## Format & Provenance

All 65 travel and collection routes under `paths/` are authored in Sentra's native Lua route DSL (`sentra-bss-routes-v1`):

- `paths/fields/*.lua` — 17 hive-to-field routes
- `paths/returns/*.lua` — 17 field-to-hive return routes
- `paths/collections/*.lua` — 31 dispenser, buff, quest, memory-match, Beesmas, and miscellaneous routes

`generate_catalog.mjs` compiles all 65 `.lua` route files directly into `catalog.json` and verifies SHA-256 digests against `SOURCE_MANIFEST.json`, enforcing branch input balance (`down`/`up`/`walk`) across every hive slot, bee count, and movement method.

Coordinate geometry and step sequences incorporate open-source Bee Swarm Simulator route work from the [Natro Macro](https://github.com/NatroTeam/NatroMacro) project (`094f9c7b97e27f05e23f04beebecb7396bff5fd9`) and its contributors under GPL-3.0 (`1 tile = 4 studs` unbuffed walk calibration, hive-facing `yaw = 0`).
