# AGENTS.md — fast path for AI agents

**What to work on next:** `ROADMAP.md` → "Stage 5 — Gameplay audit fixes". Print one card with `python3 scripts/dev.py card S5-NN` (~2 KB) instead of reading ROADMAP ranges.

Read this file first. It is all you need to start most changes. **Don't open whole
large files.** Use the outline and grep commands below, then read only the line
ranges you need. Long-form background is in CONTRIBUTING.md and README.md. Read them
only for release or publishing work.

## Commands (Python 3 + Node, no installs)

| Goal | Command | Time | Output |
|---|---|---|---|
| Run the tests affected by your change | `python3 scripts/dev.py test` | 1–8 s | a few lines |
| Show the plan without running it | `python3 scripts/dev.py test --list` | <1 s | |
| Run the ship gate (build + `test_core.js` + release suite) | `python3 scripts/dev.py gate` | ~8 s | 4 lines |
| Run the full fast lane (every JS + fast Python suite, same as CI) | `python3 scripts/dev.py gate --full` (or `scripts/gate.sh fast`) | ~15 s | 4 lines |
| Outline a file: sections, functions and line numbers | `python3 scripts/dev.py map src/30_weapons.js` | <1 s | ≤6 KB (`--verbose`: uncapped) |
| Print one Stage 5 card from ROADMAP.md | `python3 scripts/dev.py card S5-02` | <1 s | ~1–3 KB |
| Search code (skips data blobs, cuts long lines, caps hits) | `python3 scripts/dev.py grep 'fireShot\('` | <1 s | ≤60 lines |

The literal ship-gate commands still work and are unchanged:
`node --test tests/test_core.js` and `python3 -m unittest tests.test_release_build`.
Don't paste their raw output into context. The spec reporter prints every passing
test name (~40–70 KB). `dev.py` prints only a summary line, plus the details of any
failing test.

## Do not read these (sizes in tokens, about 4 chars per token)

| File | Size | Use instead |
|---|---|---|
| `src/05_assets.js`, `src/06_menu_assets.js` | 40k + 30k, base64 data on single lines | `dev.py map` lists the constant names |
| `src/00_head.html` line 279 | 22k, one inline data line | `dev.py map src/00_head.html` (CSS/DOM outline) |
| `vendor/*.js` | 240k | never edit, it's third-party code. The QR libraries (`jsQR.js`, `qrcode-generator.js`) are pre-minified with terser; regenerate them only as `vendor/README.md` says |
| `src/01_core.js` (whole) | 114k | `dev.py map src/01_core.js` (section headings, ≤6 KB), then read a range |
| `scripts/probe_live.py` (whole) | 100k | `dev.py map scripts/probe_live.py` |
| `tests/test_modes_and_teams.js` (whole) | 83k | `dev.py map` / `dev.py grep` |
| `CHANGELOG.md`, `AUDIT_AND_ROADMAP.md`, `ROADMAP.md`, `COD_ROADMAP.md` | 31k / 20k / 9k / 5k | `head -30 CHANGELOG.md`, `dev.py map FILE.md` |
| `dist/`, `Operation Blackout v*.html` | build output / old snapshots | rebuild with `python3 scripts/build.py .` |

## How the game is built

`scripts/build.py` combines `src/00_head.html`, `vendor/*.min.js` and the sorted
`src/*.js` into one file, `dist/Operation Blackout.html` (plus `dist/pwa/`). The src
files are **classic scripts that share one global scope**, not ES modules. Top-level
names must be unique across all of `src/`. Check with `dev.py grep '^(const|let|function) NAME'`.
Never edit or commit `dist/`. CI rejects it.

## Module map: where a change goes, and which tests cover it

| File | What lives there | Tests that load it |
|---|---|---|
| `src/01_core.js` | **Every engine-free rule**: movement, collisions, nav/AI maths, ballistics, recoil, waves, economy, perks, settings sanitising, audio maths, LAN netcode rules. Put new gameplay logic here as a pure function and export it in the `return {` table (~line 8794). | `tests/core/*.test.js` (by subsystem, see below) and most other tests |
| `src/02_settings.js` | settings/career persistence (localStorage) | test_graphics_settings, test_modes_and_teams |
| `src/05_assets.js`, `src/06_menu_assets.js` | embedded GLB/texture/menu-art data | (build checks) |
| `src/08_textures.js` | procedural canvas textures | test_modes_and_teams |
| `src/10_config_world.js` | `CFG` tuning, renderer, map/world geometry | test_mobile_optimization, test_stamina_lifecycle, test_modes_and_teams |
| `src/20_player.js` | player controller, keys, movement application | test_blackout_gameplay, test_combat_balance_integration, test_stamina_lifecycle |
| `src/25_touch.js` | mobile touch controls, gyro, HUD editor | test_gyro_and_touch, test_touch_editor, test_mobile_optimization |
| `src/30_weapons.js` | weapon state, firing, ADS/scope, melee, viewmodel hookup | test_blackout_gameplay, test_combat_balance_integration |
| `src/32_viewmodels.js` | procedural gun/arm meshes and animation | test_blackout_gameplay |
| `src/35_modes.js` | game-mode registry (survival, TDM, FFA, domination, gun game) | test_modes_and_teams, test_nearby_reliability |
| `src/38_soldier.js` | soldier rig, procedural animation | test_modes_and_teams |
| `src/40_enemies.js` | enemy spawning, AI behaviour, enemy shooting | test_combat_balance_integration, test_graphics_settings, test_performance_optimization |
| `src/45_ragdoll.js`, `src/48_particles.js` | ragdoll deaths; GPU particles, dynamic lights | test_graphics_settings |
| `src/50_vfx_audio.js` | pooled VFX, sound and music playback | test_modes_and_teams |
| `src/55_grenades.js` | grenades and pickups | test_modes_and_teams |
| `src/57_stations.js` | wall buys, armory, perks, plates | test_nearby_reliability, test_modes_and_teams |
| `src/58_streaks.js` | scorestreaks, field upgrade, airstrike | test_minimap_airstrike, test_performance_optimization |
| `src/60_hud_waves.js` | HUD refs/updates, wave flow | test_performance_optimization, test_modes_and_teams |
| `src/65_postfx.js` | HDR/bloom/grading | test_modes_and_teams |
| `src/70_main.js` | game flow, menus, main loop | test_settings_tabs_and_fps, test_mobile_optimization |
| `src/72_lan.js`, `tools/lan-host.mjs` | LAN duel client; local relay | test_nearby_reliability, test_lan_host.mjs, test_lan_netcode |
| `src/73_nearby.js` | offline Nearby 1v1 (QR/paste pairing) | test_nearby_reliability |
| `src/00_head.html` | CSS and DOM (HUD elements, menus) | release suite, test_mobile_optimization |
| `scripts/build.py` | bundler, CSS/JS compaction, PWA | `tests/test_release_build.py` |
| `scripts/probe_*.py`, `tests/probe_*.py` | Playwright browser probes (slow, CI full lane) | `tests/test_probe_*.py` |

### Core rule tests: `tests/core/` (the old 11k-line `tests/test_core.js`)

`tests/test_core.js` only loads every `tests/core/*.test.js`. It is still the ship
gate. Shared helpers (`ARENA`, `box`, `M4`, ragdoll helpers and so on) are in
`tests/core/_shared.js`. Put a new test in the subsystem file for the `01_core.js`
section it exercises:

| File | `01_core.js` sections |
|---|---|
| `movement.test.js` | Distances, Reach, Movement integration, Mantle, Fall damage, Player mobility/stamina |
| `ai_nav.test.js` | AABB helpers, occlusion, ray grid, navigation/flow field, stuck detection, enemy combat/elites, smoke, suppression |
| `weapons.test.js` | Ballistics, Recoil, Hipfire, Penetration, Melee, Attachments, weapon classes, sway/aim, ordnance |
| `waves_modes.test.js` | Wave scaling, special/objective waves, extraction, districts, domination, gun game, map registry, difficulty |
| `progression.test.js` | Career stats, XP/rank/unlocks, challenges, pickups, armor, credits, checkpoint save |
| `perks_equipment.test.js` | Perks, wall buys/armory, stations, equipment, plates, last stand, streaks, field upgrade, power-ups |
| `settings_input.test.js` | Settings, touch/mobile look rules |
| `audio.test.js` | Music, sound variation, ducking, spatial audio, acoustics |
| `vfx_hud_perf.test.js` | Ragdoll, particles, HUD/minimap, hit feedback, visual polish, perf rules |
| `lan.test.js` | LAN duel arena/netcode |

## A small fix in about 10 tool calls

1. `python3 scripts/dev.py grep 'symbolOrText'` finds the file and line.
2. `python3 scripts/dev.py map <file>` gives the enclosing section. Then read only
   about 40–120 lines around the target with `sed -n 'A,Bp'`.
3. Edit. If you change a rule in `01_core.js`, add or adjust one test in the matching
   `tests/core/<subsystem>.test.js`. Read that file by line range only.
4. Run `python3 scripts/dev.py test` until it prints `GREEN`.
5. Run `python3 scripts/dev.py gate` before committing. It prints `GATE GREEN`.
6. Add a changelog bullet. Read only `head -30 CHANGELOG.md`. Entries go at the top.
7. Commit, push and open the PR. CI runs the fast lane once per PR head (~35 s).

Typical reading cost for steps 1–3: **about 6–12k tokens**. Opening `01_core.js`,
`test_core.js` and the docs whole used to cost 250k or more.

## Review and CI loop

- **Reviewing a PR:** read `git diff --stat origin/master...HEAD`, then the diff of
  `src/` and `tests/` only. Don't re-read whole files. Check four things: the gate is
  green, a test exists for the rule, no top-level name collisions, no `dist/` in the
  diff.
- **Fast lane:** runs automatically on every PR head, master and `release/**`. It is a
  single run per head. Feature-branch pushes no longer trigger a duplicate run.
- **Full browser matrix:** 7 parallel shards, about 14 min. It runs only when asked:
  `scripts/gate.sh full <PR>` labels the PR `full-ci` and waits for the result. Start
  it once, after the review is clean, rather than after every push.
- **Merging:** `scripts/gate.sh merge <PR>` refuses unless a full run exists for that
  exact head.
- **CI failure:** `gh run view <id> --log-failed` is compact. `dev.py` prints only the
  failing tests.

## Old versioned HTML copies

`Operation Blackout v*.html` in the repo root are gitignored local snapshots, so
git has none of them. Any version can be rebuilt from git history. They make
`ls`, `find` and `grep -r` slow and noisy. Move them out of the working tree. This
never deletes anything:

```bash
python3 scripts/dev.py snapshots                        # count and size
python3 scripts/dev.py snapshots --move-to ../operation-blackout-snapshots
```
