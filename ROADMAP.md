# Operation Blackout — Roadmap

## Stage 5 — Gameplay audit fixes (current work)

**Start here for "what to work on next".** Source: the 2026-12-02 hands-on audit,
[`docs/audits/2026-12-02-gameplay.md`](docs/audits/2026-12-02-gameplay.md). Every
`file:line` below is at `master` @ `c2315da`. Line numbers drift, so re-find each one
with `python3 scripts/dev.py grep` before editing. Cards are in priority order. Each
card has a stable heading (`#### S5-NN`), so read one card by line range.

### Delivery rules (for Hermes and any other agent)

1. **One PR per card.** The branch is named `s5-NN-short-name`. Don't bundle cards,
   unless a card says it must ship with another one.
2. **Use the AGENTS.md fast path.** Read your card with `python3 scripts/dev.py card
   S5-NN`, not by ROADMAP line ranges. Run `dev.py grep` and `dev.py map`, then read
   ranges of about 40–120 lines. Never open `src/01_core.js` whole.
3. **While working, run** `python3 scripts/dev.py test` until it prints `GREEN`.
4. **Before committing, run** `python3 scripts/dev.py gate`. It must print
   `GATE GREEN`.
5. **Get an independent review.** A different agent or session reviews
   `git diff origin/master...HEAD -- src tests` against the card's acceptance
   criteria. Fix everything it finds before step 6.
6. **Run the full lane once on the exact head:** `scripts/gate.sh full <PR>`. Do this
   after the review is clean, not after every push.
7. **Merge and ship:** `scripts/gate.sh publish <PR>`. It runs the same gate as
   `gate.sh merge` (it refuses unless a green full run exists for that head), then
   builds, writes the acceptance receipt, publishes, and checks that the live bytes
   match. Report the `live and matching` hash, or the step that failed. Merge only
   through this command; a card is not done until it is live.
8. **Same PR:** add a `CHANGELOG.md` bullet at the top, and tick the card here
   (`- [ ]` → `- [x]`, with the PR number).
9. **Size budget.** The build must stay under 2.375 MiB
   (`tests/test_release_build.py:30`). At `c2315da` it was 2,473,054 bytes, about
   17 KB of headroom. Cards that add code (S5-14, S5-16 to S5-18) must report the
   new size in the PR body.
10. **Design choices go to the user.** A card marked **Decision** needs the user's
    answer first. Ask via `clarify` with the options listed and the recommended one
    first. Don't start coding that part until they answer.
11. **No physical-device claims.** Headless checks are not phone or laptop
    acceptance. Say which device checks are still open.
12. **Never edit `dist/`.** Never add binary assets. All audio stays synthesized.

### Card index

| ID | Card | Size | Depends on |
|---|---|---|---|
| S5-01 | Camera-relative bullet spread | S | — |
| S5-02 | Per-class weapon feel (and low-ammo cue) | M | — |
| S5-03 | TTK and early-wave balance pass | S | S5-01, S5-02 |
| S5-04 | Phone-landscape HUD stacking | S | — |
| S5-05 | Silent objective sound cues | XS | — |
| S5-06 | Remove the range cliff | XS | — |
| S5-07 | Casing glow blob near the eye | S | S5-02 |
| S5-08 | Fixed-step box-man ragdoll | S | — |
| S5-09 | Killfeed overlaps the minimap | XS | S5-04 |
| S5-10 | Intermission hostile count label | XS | — |
| S5-11 | Gun Game bot pace | S | S5-03 |
| S5-12 | Pointer-lock rejection handling | XS | — |
| S5-13 | Real rematch for LAN and Nearby | M | — |
| S5-14 | Gunshot and explosion audio upgrade | M | S5-02 |
| S5-15 | Always-on LAN relay on the homeserver | S | — |
| S5-16 | Fewer Nearby pairing steps | M | S5-15 |
| S5-17 | Find each other on the same Wi-Fi | S | S5-15 |
| S5-18 | Auto-reconnect with state resync | M | S5-13 |

"Probe" means a Playwright browser probe is needed as acceptance evidence, beyond
the Node tests. Every card that changes `src/` still needs the full lane once
before merge (rule 6).

#### S5-01 Camera-relative bullet spread
- [x] Status: implemented in PR #32
- **Goal:** the shot cone has the same size whichever way the player faces.
- **Evidence:**
  - `src/01_core.js:7124-7128` (`ballisticSpreadVector`) adds random jitter on
    *world* X/Y/Z and scales world Z by `SPREAD_LONGITUDINAL_SCALE = 0.3` (`:7120`).
  - Measured mean error at spread 0.02:

    | Facing | Horizontal | Vertical |
    |---|---|---|
    | North (−Z) | 10.0 mrad | 10.0 mrad |
    | East (+X) | 3.0 mrad | 10.0 mrad |
    | 60° up | 20.1 mrad | 5.4 mrad |

  - Every hitscan shot goes through this, via `traceRound` at
    `src/30_weapons.js:486-487`.
- **Files:** `src/01_core.js` (`ballisticSpreadVector`); `tests/core/weapons.test.js`.
- **Change:**
  - Build `right = normalize(dir × worldUp)` and `up = right × dir`.
  - Fall back to world X when `dir` is nearly vertical.
  - Set `dir' = normalize(dir + right*(rx-0.5)*2s + up*(ry-0.5)*2s)`.
  - Drop the longitudinal term. Keep the signature.
- **Test (behavioural, weapons.test.js):** for headings N, E, S, W, NE and pitch
  ±60°, run 2,000 seeded samples. Assert that the mean angular error off `dir`
  matches within 5% across all headings, and that horizontal and vertical are
  within 10% of each other.
- **Acceptance:** that test passes. The existing pellet and bloom tests still pass,
  or are updated with a stated reason.
- **Note:** spreads were tuned against the broken cone. Expect S5-03 to re-tune them.
- **Size:** S. **Depends on:** none. **Probe:** no.

#### S5-02 Per-class weapon feel (and low-ammo cue)
- [x] Status: implemented in PR #33
- **Goal:** the shotgun, LMG and pistol get their own flash, kick, light, casing,
  falloff, headshot multiplier, bloom and low-ammo cue. Today they inherit them
  from `type`. This card covers audit findings M1 and m2.
- **Evidence:**
  - The weapon table is at `src/10_config_world.js:20-28`:

    | Weapon | `type` | `cls` |
    |---|---|---|
    | M870 | `'AR'` | `'SG'` |
    | M249 | `'AR'` | `'LMG'` |
    | M1911 | `'SMG'` | `'PST'` |

  - Only the fire sound reads `cls` (`src/01_core.js:8026`).
  - These all key on `type`: flash `:6885-6890`, light/VFX `:7626-7637`, kick
    `:7778`, bloom `:2571-2584`, headshot `:7354`, falloff `:295-307`, casing
    caliber `:7839`, low-ammo `:7232,7248-7252`.
  - Measured flash scale: M870 1.02 vs SCAR 1.28–1.56.
  - `low_ammo` fires on every M870 shot (AR threshold 5 ≥ a 6-shell tube), and
    from round 2 on the M1911.
- **Files:**
  - `src/01_core.js`: add `weaponFeelKey(w)` returning `cls || type`, and add SG,
    LMG and PST rows to the tables above.
  - `src/30_weapons.js`: `fireShot` `:432-482`, `traceRound` `:484-548` and
    `finishShot` `:550-596` pass the feel key instead of `w.type`.
  - `src/50_vfx_audio.js` casing call sites.
  - Tests: `tests/core/weapons.test.js`, `tests/core/audio.test.js`.
- **Change:**
  - Make the low-ammo cue ratio-based, like the HUD (`isAmmoLow`, `:3010`):
    `ammo <= ceil(mag * AMMO_LOW_RATIO)`.
  - Suggested starting values:
    - SG: flash about 1.6, kick about 1.0, red shell casing, falloff knee 0.35,
      floor 0.25.
    - LMG: flash about 1.2.
    - PST: kick about 0.45, headshot ×2.0.
- **Tests:**
  - weapons.test.js: `weaponFeelKey` maps M870, M249 and M1911 to SG, LMG and PST.
  - The SG flash scale and kick are greater than BR's.
  - audio.test.js: a 6-round SG produces exactly one low-ammo cue over a full tube.
    The M1911 produces at most 2 over 8 rounds. The M4 produces the same count as
    before.
- **Acceptance:** every rule call site in `30_weapons.js` that took `w.type` for
  feel now takes the feel key. That is checked with `dev.py grep`. Recoil patterns
  and penetration stay type-based unless the PR says why.
- **Size:** M. **Depends on:** none. **Probe:** no, but attach one screenshot
  (shotgun firing) to the PR.

#### S5-03 TTK and early-wave balance pass
- [x] Status: implemented in PR #35
- **Decision:** fast-cycle MK18 (22 damage, 1,000 RPM) with a clear 40 m tradeoff.
- **Goal (user's direction):** arcade-fast pace, tuned fair.
  - Nerf the SCAR-H.
  - Give the MK18 a close-range niche.
  - Flatten the early-wave HP jump.
- **Evidence:**
  - Weapon rows are at `src/10_config_world.js:19-21`. Wave HP is
    `waveHpMultiplier` at `src/01_core.js:314-318` (0.06 per wave).
  - Time to kill a runner with body shots:

    | Wave | M4 | MK18 | SCAR-H |
    |---|---|---|---|
    | 1 | 240 ms | 333 ms | 194 ms |
    | 6 | 320 ms | 467 ms | 290 ms |
    | 15 | 560 ms | 667 ms | 387 ms |

  - Wave-2 HP of 106 pushes the M4 from 4 to 5 shots.
- **Files:** `src/10_config_world.js`; `src/01_core.js` (`waveHpMultiplier`, and the
  SMG falloff consts at `:286-287` if needed); `tests/core/weapons.test.js` and
  `tests/core/waves_modes.test.js`.
- **Change (starting point; tune with the TTK test):**
  - SCAR-H: RPM about 540, or damage 36.
  - MK18: damage about 22, falloff knee 0.45, plus `moveMul` 1.08 and faster ADS.
  - Wave HP: 0.035 per wave for waves 1–5, then the current slope, so the M4 keeps
    4 body shots through wave 3.
- **Tests:**
  - weapons.test.js: a TTK table helper, built from `CFG`-shaped rows and core
    rules, asserts the following.
    - At ≤10 m and waves 1–6, MK18 TTK ≤ M4 TTK.
    - At 40 m, M4 TTK < MK18 TTK.
    - SCAR TTK is never more than 15% faster than M4 TTK at any wave from 1 to 15.
  - waves_modes.test.js: runner HP ≤ 104 through wave 2, and the curve stays
    monotonic.
- **Acceptance:** tests pass, and the TTK table goes in the PR body. If the size of
  a change is a judgement call, `clarify` the user with the table.
- **Size:** S. **Depends on:** S5-01 (spreads) and S5-02 (class falloff).
  **Probe:** no.

#### S5-04 Phone-landscape HUD stacking
- [x] Status: implemented in PR #37
- **Goal:** on short landscape screens, nothing in the top HUD overlaps.
- **Evidence:**
  - At 915×412 with touch, the SCORE, CREDITS and UAV badge print over one
    another under the pause button.
  - The `GET READY` banner covers the hostile count and the compass.
  - CSS: `src/00_head.html:46` (`#credit-hud`), `:60` (`#streak-hud`), `:133`
    (`#score-hud`), `:136-143` (`#wave-hud`, `#compass`), `:188` (`#wave-banner`).
- **Files:** `src/00_head.html` (CSS only); a check in `scripts/probe_live.py` or a
  new small probe.
- **Change:**
  - Add a `@media (max-height: 480px) and (orientation: landscape)` block on
    `body.touch` that stacks the score, credit and streak HUD with fixed gaps.
  - Hide credits outside Survival.
  - Move `#wave-banner` below the compass, at about 34% of viewport height.
- **Test (probe):** at 915×412 with `isMobile` and `hasTouch`, deploy Survival and
  assert that no two visible HUD elements' bounding boxes intersect. The audit
  harness's overlap check is described in the audit doc. Repeat at 1280×720 and
  1920×1080.
- **Acceptance:** the probe passes in the mobile shard. Desktop layout is unchanged.
- **Size:** S. **Depends on:** none. **Probe:** yes.

#### S5-05 Silent objective sound cues
- [x] Status: done in d6792dd (pushed directly to master by the fallback model; reviewed and the full lane run afterwards, this PR adds the paperwork)
- **Goal:** intel pickup and charge planted make a sound.
- **Evidence:**
  - `src/60_hud_waves.js:1080` plays `'ammo_pickup'` and `:1130` plays
    `'grenade_bounce'`. Neither exists in `SOUND_RECIPES`.
  - `playSound` returns silently (`src/50_vfx_audio.js:926`).
- **Files:** `src/60_hud_waves.js`; `tests/core/audio.test.js`, or a Node test that
  reads the sources.
- **Change:** use existing recipes, for example `pickup` and
  `objective_complete`/`stationPurchaseSound()`, or add the two recipes.
- **Test:** scan `src/*.js` (excluding `05_` and `06_`) for literal
  `playSound('x')` and `playSound3D('x'`. Assert that every `x` is a key of
  `SOUND_RECIPES`. Parse the object the way the audit did. This guards against
  any future typo.
- **Acceptance:** the test passes, and fails if either call is reverted.
- **Size:** XS. **Depends on:** none. **Probe:** no.

#### S5-06 Remove the range cliff
- [x] Status: done in #39
- **Goal:** rounds past `w.range` still hit at reduced damage, instead of vanishing.
- **Evidence:**
  - `src/30_weapons.js:492` sets `raycaster.far = w.range`.
  - So the M870 does nothing at 33 m, the M1911 at 61 m and the MK18 at 81 m, with
    no impact and no tracer endpoint.
  - The falloff rule `src/01_core.js:277-284` already floors damage.
- **Files:** `src/30_weapons.js` (`traceRound`); `src/01_core.js` (a
  `weaponTraceDistance(range)` helper); `tests/core/weapons.test.js`.
- **Change:** trace to `max(range * 2, 150)`. Damage keeps using `range` for falloff.
  The SG floor comes from S5-02.
- **Test:** `weaponTraceDistance(32) >= 64`, and `>= 150` for every config weapon.
  `playerBulletDamage` at 1.5 × range equals the floor and is above 0.
- **Acceptance:** tests pass. Tracer and impact appear for long misses.
- **Size:** XS. **Depends on:** none (better after S5-02). **Probe:** no.

#### S5-07 Casing glow blob near the eye
- [x] Status: fixed in PR #41.
- **Goal:** casings leave from the viewmodel's ejection port, without a bloom blob.
- **Evidence:**
  - `src/50_vfx_audio.js:342-360` spawns casings in the world scene at camera +0.25
    right, −0.15 up, +0.3 forward.
  - Measured 0.43 m from the eye, at screen position (1111–1265, 425–570) px at
    1280×720. The gun is drawn by its own camera, so the casing does not line up
    with it.
- **Files:** `src/50_vfx_audio.js` (`spawnCasing`); `src/32_viewmodels.js:813`
  (`muzzleWorldPos`, add an `ejectWorldPos`); `tests/core/vfx_hud_perf.test.js`.
- **Change:** spawn at the ejection-port world position, at least 0.7 m from the
  eye, and keep casing materials non-emissive or out of the bloom threshold.
- **Test:** a core helper `casingSpawnOffset(...)` keeps the spawn ≥ 0.7 m from the
  camera and inside a cone to the right of view. Unit-test that rule.
- **Acceptance:** test passes. A PR screenshot of SCAR sustained fire shows no blob.
- **Size:** S. **Depends on:** S5-02 (casing type per class). **Probe:** screenshot only.

#### S5-08 Fixed-step box-man ragdoll
- [x] Status: done (PR #42)
- **Goal:** box-man corpses fall the same way at 30, 60 and 144 FPS. Box-men are the
  phone default, because `enemyDetailed` is false on touch.
- **Evidence:**
  - `src/45_ragdoll.js:177` calls `CORE.ragdollStep` once per rendered frame, with
    `dt` capped at 1/45 s.
  - Damping 0.985, friction 0.72 and 4 iterations run per frame
    (`src/01_core.js:4362-4377,4486-4520`).
  - Chest hits the floor at 0.80 s at 30 FPS, 0.68 s at 60 FPS and 1.03 s at
    144 FPS.
  - The soldier rig already uses a fixed step (`src/38_soldier.js` `sdUpdateRagdoll`).
- **Files:** `src/45_ragdoll.js` (an accumulator like `sdUpdateRagdoll`), or a core
  `ragdollAdvance(rag, dt, h)`; `tests/core/vfx_hud_perf.test.js`.
- **Test:** simulate the same impulse at frame dt of 1/30, 1/60 and 1/144 for 2 s
  through the new advance function. The chest floor-contact time agrees within
  0.05 s, and the settle position within 0.1 m.
- **Acceptance:** test passes. The existing ragdoll tests still pass.
- **Size:** S. **Depends on:** none. **Probe:** no.

#### S5-09 Killfeed overlaps the minimap
- [x] Status: implemented in PR #43
- **Goal:** killfeed lines never draw over the minimap.
- **Evidence:** at 1280×720, multi-kill lines print across the minimap circle. CSS is
  at `src/00_head.html:147` (`#minimap`), `:184` (`.killfeed-item`) and `:405`
  (left-layout killfeed).
- **Files:** `src/00_head.html`.
- **Change:** anchor `#killfeed` below the minimap (top ≥ minimap top + height +
  8 px), or move it to the right column on desktop.
- **Test (probe):** reuse the S5-04 overlap probe and add the killfeed after forcing
  4 entries with `pushKillfeed`, at 1280×720 and 915×412.
- **Size:** XS. **Depends on:** S5-04 (shares the probe). **Probe:** yes.

#### S5-10 Intermission hostile count label
- [x] Status: implemented in PR #44
- **Goal:** the intermission does not read "WAVE 1 · 8 HOSTILES".
- **Evidence:** `src/60_hud_waves.js:1315-1316` deliberately shows the next wave's
  count while the header still shows the cleared wave. Players read it as wrong.
- **Files:** `src/60_hud_waves.js`; `src/01_core.js` (`hostilesRemainingLabel`, or a
  new `intermissionHostilesLabel(n)` → `"NEXT WAVE · 8"`); `tests/core/vfx_hud_perf.test.js`.
- **Test:** the label helper returns the "NEXT WAVE" form between waves and the
  current form during a wave.
- **Size:** XS. **Depends on:** none. **Probe:** no.

#### S5-11 Gun Game bot pace
- [x] Status: implemented in PR #45
- **Goal:** Gun Game bots don't out-climb a competent player in the first minute.
- **Evidence:**
  - This is a feel finding from two 14-second runs: on Snowy the leader reached
    tier 4/20 while the player died twice, and on Urban the player was at 30 HP
    after 14 s.
  - Code: `gunGameBotDamageMul` at `src/01_core.js:8194`. Bot weapon is
    `gunGameBotWeapon` (`src/40_enemies.js:704`).
- **Files:** `src/01_core.js` (Gun Game rules `:8142-8230`);
  `tests/core/waves_modes.test.js`.
- **Change:** first *measure*. Run a headless 3-minute Gun Game per difficulty and
  log bot kills per minute. Then cap the bot climb rate per difficulty, using a
  reaction delay and a damage multiplier tied to `difficulty(key)`.
- **Test:** a rule test that bot effective damage and reaction scale with the
  difficulty table, plus the measured kills-per-minute table in the PR body.
- **Acceptance:** at Medium, the median leader tier after 60 s is ≤ 3 (probe
  measurement).
- **Size:** S. **Depends on:** S5-03. **Probe:** yes (measurement).

#### S5-12 Pointer-lock rejection handling
- [x] Status: implemented in PR #46
- **Goal:** no uncaught promise errors, and a clear hint when the mouse lock is refused.
- **Evidence:** `canvas.requestPointerLock()` is not caught at
  `src/70_main.js:43,1016,1102,1222`. The audit saw an uncaught `WrongDocumentError`.
- **Files:** `src/70_main.js`; maybe `src/00_head.html` for the hint.
- **Change:** add a `requestLockSafe()` helper that wraps the call. It handles both
  a Promise return and a sync throw, and shows "CLICK TO AIM" when the lock fails.
- **Test:** a Node test with a stub canvas whose `requestPointerLock` rejects: no
  unhandled rejection, and the hint flag is set. If the helper can't be loaded in
  Node, add a release-suite string check.
- **Size:** XS. **Depends on:** none. **Probe:** no.

#### S5-13 Real rematch for LAN and Nearby
- [x] Status: fixed in #47
- **Goal:** after a duel, REMATCH starts a new duel with the same opponent, with no
  page reload and no re-pairing.
- **Evidence:**
  - LAN: `btn-lan-rematch` is `location.reload()` (`src/72_lan.js:1008`). Duels
    started from the menu buttons have no `?lan=` in the URL (`:955-958`), so the
    reload drops to the menu and the opponent sees "challenger left".
  - Nearby: the button is hidden during Nearby matches (`src/73_nearby.js:417`).
- **Files:** `src/72_lan.js`, `src/73_nearby.js`, `src/01_core.js` (message
  validation); `tests/core/lan.test.js`, `tests/test_nearby_reliability.js`,
  `tests/probe_lan_duel.py`, `tests/probe_nearby.py`.
- **Change:**
  - Add `{type:'rematch'}` / `{type:'rematch-ok'}` messages.
  - The host resets scores and calls `lanPrepareDuel` + `lanStartMatch` on both
    sides over the open WebSocket or data channel.
  - The button shows "WAITING FOR OPPONENT" until both have pressed it.
- **Tests:**
  - lan.test.js: a rematch message is only accepted after a result, and resets the
    score and target.
  - Probes: finish a duel, then press rematch on both sides. The second duel
    starts, and the URL and connection are unchanged.
- **Acceptance:** both probes pass. No reload happens (assert a page-load counter
  stays the same).
- **Size:** M. **Depends on:** none. **Probe:** yes (LAN and Nearby shards).

#### S5-14 Gunshot and explosion audio upgrade
- [ ] Status: open
- **Goal:** shots and explosions have a tail and a distance character, not dry blips.
- **Evidence:**
  - All sounds are synthesized. Gunshot bodies are 0.07–0.2 s; explosions are
    0.65 s and 0.80 s (`src/50_vfx_audio.js` `SOUND_RECIPES` `:653`).
  - The player's own shots are non-spatial.
  - `playSound3D` disconnects after a fixed 800 ms (`:972`), which would cut any
    longer tail.
  - The music already builds a convolver (`:1053`).
- **Files:**
  - `src/50_vfx_audio.js`: a shared SFX reverb send built from a generated impulse
    response. Add a "distant" layer (a high-passed crack plus a low thump) for
    sources beyond about 30 m, and for the player's shots a short slap tail scaled
    by `SOUND_RECIPES` class.
  - `src/01_core.js`: pure rules for the wet/dry mix by distance, the distant-layer
    threshold, and `soundTeardownMs(recipe, rate) = recipeDuration / rate + 100`.
  - Tests: `tests/core/audio.test.js`.
- **Tests:**
  - Teardown ≥ recipe duration / playback rate, for every recipe at rate 0.9.
  - The distant layer turns on past the threshold, and the wet mix rises with
    distance.
  - Explosion recipe duration ≥ 1.5 s.
- **Acceptance:** tests pass, and the build size is reported (rule 9). The user
  approves by ear on a real device. Ask with `clarify`, offering keep / tweak /
  revert, and recommend "keep" only if they confirm.
- **Size:** M. **Depends on:** S5-02 (class keys). **Probe:** no. The full lane
  still runs the audio probes.

#### S5-15 Always-on LAN relay on the homeserver
- [ ] Status: open
- **Goal:** home players open one bookmarked address and press HOST or JOIN. Nobody
  runs `node tools/lan-host.mjs` by hand.
- **Evidence:**
  - `tools/lan-host.mjs:36-48` already serves the game and the relay (default port
    8787, `--game` to serve a build).
  - Joining defaults to the serving host (`src/72_lan.js:74-83`, `lanAddressField`),
    so a page loaded from the relay needs no address typing.
  - Today someone must start the relay on a PC each session.
- **Files:**
  - `tools/lan-host.service`, a systemd unit: user `ob`, restart always, args
    `--host 0.0.0.0 --port 8787 --game /opt/operation-blackout/dist/Operation Blackout.html`.
  - `tools/README-lan-host.md`: install steps for the homeserver (Linux, LAN
    `192.168.1.14`), including firewall allow on 8787 from the LAN only.
  - A deploy hook (or the homeserver's existing publish script) that copies the new `dist/`
    build after a merge.
  - `tests/test_lan_host.mjs`: a `--game` path test, if it is not covered already.
- **Change:** no game-code change is required.
- **Acceptance:**
  - On the homeserver, `systemctl is-active` reports active after a reboot.
  - From a phone on the Wi-Fi, `http://192.168.1.14:8787/` loads, and HOST/JOIN
    connects with no typing.
  - Hermes performs the install only with the user's OK, because it changes a
    server.
- **Note on phones:** plain `http://` on the LAN works for WebSocket play. PWA
  install and some sensors need HTTPS, so leave HTTPS out of scope unless the user
  asks.
- **Size:** S. **Depends on:** none. **Probe:** no (run `tests/test_lan_host.mjs`).

#### S5-16 Fewer Nearby pairing steps
- [ ] Status: open
- **Goal:** pairing two phones takes one action per player where possible.
- **Constraint:**
  - WebRTC always needs an offer and an answer to cross between the browsers.
  - With no server at all, that means two exchanges: today's invite QR plus the
    reply QR or paste (`src/73_nearby.js:30` `nearbyEncode`, `:218`
    `nearbyDisplayCode`, `:255` `nearbyScan`, `:353` `nearbyConnectCode`).
  - A single scan is only possible when something relays the answer back.
- **Decision (ask the user via `clarify`):**
  - **A (recommended):** when the homeserver relay from S5-15 is reachable, use it
    as the signalling channel. The host shows a 4-digit room code, the guest types
    it (or scans one QR), and the offer and answer go through the relay. That is
    one step per player. The current two-QR offline flow stays as the fallback when
    the relay is unreachable.
  - **B:** shorten the offline flow only, with smaller codes, auto-advance after a
    scan, and a single "show my reply" screen. This keeps 2 exchanges with fewer
    taps.
  - **C:** both A and B.
- **Files:** `src/73_nearby.js`; `src/72_lan.js` (relay message type for SDP);
  `tools/lan-host.mjs` (room routing); `tests/test_nearby_reliability.js`;
  `tests/test_lan_host.mjs`; `tests/probe_nearby.py`.
- **Tests:**
  - test_lan_host.mjs: two clients in room `1234` exchange an SDP blob. A third
    client in another room never receives it.
  - probe_nearby.py: pairing via room code reaches a duel, and the offline
    fallback still passes.
- **Acceptance:** the probe passes both paths. Steps are counted in the PR body
  (taps or scans per player).
- **Size:** M. **Depends on:** S5-15 (for A). **Probe:** yes.

#### S5-17 Find each other on the same Wi-Fi
- [ ] Status: open
- **Goal:** a joining player sees open games, instead of needing an address.
- **Constraint:** a web page cannot scan the LAN. There is no UDP broadcast and no
  mDNS API, and WebRTC hides local IPs behind `.local` names. Discovery needs a
  known address.
- **Decision (ask the user via `clarify`):**
  - **A (recommended):** the S5-15 relay keeps a lobby list of hosts waiting for a
    challenger. JOIN shows the list with one tap per entry. The address is the
    bookmarked homeserver, which can be installed as a home-screen shortcut.
  - **B:** the host screen shows a QR of its join URL. The guest scans it with the
    camera app, so it works without the homeserver.
  - **C:** both A and B.
- **Files:** `tools/lan-host.mjs` (a `lobby` message listing hosts); `src/72_lan.js`
  (join list UI); `src/00_head.html`; `tests/test_lan_host.mjs`; `tests/probe_lan_duel.py`.
- **Tests:**
  - test_lan_host.mjs: the lobby lists an open host, and drops it when it fills or
    disconnects.
  - probe_lan_duel.py: the guest joins by tapping the lobby entry.
- **Size:** S. **Depends on:** S5-15. **Probe:** yes.

#### S5-18 Auto-reconnect with state resync
- [ ] Status: open
- **Goal:** a short Wi-Fi drop does not end the duel.
- **Evidence:**
  - LAN `ws.onclose` (`src/72_lan.js:100-104`) only sets "CONNECTION LOST". There is
    no retry.
  - Nearby has a stall detector (`src/73_nearby.js:138`), but it does not rebuild
    the channel.
  - The audit confirmed a closed guest can rejoin by reloading, but the duel state
    is lost.
- **Files:** `src/72_lan.js`, `src/73_nearby.js`, `src/01_core.js` (pure reconnect
  policy and resync validation), `tools/lan-host.mjs` (hold the slot for 10 s);
  `tests/core/lan.test.js`, `tests/test_lan_host.mjs`, `tests/probe_lan_duel.py`.
- **Change:**
  - On close, retry 3 times, 1 s apart, before showing the overlay. During the
    retry the game is paused with a "RECONNECTING…" banner.
  - The host keeps the guest slot and score for 10 s.
  - On rejoin, the host sends a full snapshot: positions, HP, scores, timer and
    life ids. The guest applies it with `lanValidSnapshot`.
  - Nearby: on a stall, try an ICE restart once. If that fails, fall back to the
    relay signalling from S5-16.
- **Tests:**
  - lan.test.js: the reconnect policy gives attempts at 1, 2 and 3 s, then gives
    up. A resync snapshot restores the score and timer.
  - test_lan_host.mjs: a slot is held for 10 s and then released.
  - Probe: restart the relay mid-duel within 2 s; the duel continues with the same
    scores.
- **Decision (ask the user via `clarify`):** what happens after all retries fail?
  - **A (recommended):** show the result as "NO CONTEST" and keep the scores in
    stats.
  - **B:** discard the match.
- **Size:** M. **Depends on:** S5-13. **Probe:** yes.

---

## Approved gameplay and LAN follow-up

1. **Gameplay preview first.** Preserve body collision on large enemies while removing the excess stand-off gap and making contact knife hits reliable. Retain Off / ADS Only / Always On gyro modes and add per-axis sensitivity and inversion. Default the mobile sniper's combined ADS + Fire button to fire once on release, including quick taps; offer the existing hold-to-fire behavior in settings. Use a longer steerable slide with a more pronounced animation that ends crouched; add Hold / Toggle crouch on mobile and desktop (Hold default). Select the in-game airstrike zone on the minimap and show a clearer warning and impact. Keep the existing offline and hosted builds working.
2. **LAN 1v1 after gameplay ships.** Add a separate same-network browser mode with one PC hosting a match on an original compact warehouse/loading-yard map. Verify two independent clients can join, complete a match, and return to the lobby. No public server or online matchmaking in this scope. Document any mobile secure-context limits separately from core LAN compatibility.
3. **LAN 2v2 after 1v1.** Extend the verified LAN mode to four clients, two per team. Verify rules, scoring, disconnect behavior, and rematches before release.

## User-approved phased delivery plan (supersedes remaining milestone scope below)

The historical milestone ledger below is retained as evidence, not as approval of
unmerged work. The following four stages replace the former all-in-one remaining
batch. No periodic development cron is authorized. Each stage requires production
regressions, full build/release/browser gates, independent exact-head review and
exact-head CI before its own GitHub PR merge, canonical acceptance and publication.
Push each stage to GitHub and verify published bytes; do not defer all publication
to the end. Do not claim physical Android/LOQ acceptance from headless checks.

### Stage 1 — Fair combat, mobile lifecycle and reliable AI
- Four meaningful difficulty levels: Very Easy, Easy, Medium, Hard, selectable in
  every mode including Gun Game; migrate old saves safely and persist selection.
- Keep tactical intelligence on easier levels, but reduce reaction speed, aim
  accuracy, damage and combat pressure so mistakes are survivable. Existing Easy
  is reported too lethal on a phone. Preserve a distinct harder challenge.
- Reproduce and fix mobile Gun Game weapon becoming unusable after death; cover
  real touch fire, repeated death/respawn, reload, promotion, knife and cancellation.
- Reduce early Survival wave congestion and concurrency on easier settings;
  validate actual early-wave play rather than only tuning helper constants.
- Repair retained PR14 cover-AI review findings, including stalled navigation,
  occluded peeks, melee cover misuse and stale state on respawn, with real lifecycle
  regression coverage. CI-green rejected code is not accepted baseline.
- Status: shipped in merge be626b45a7157859d69f97a3f6601449dd42b910.

### Stage 2 — Understandable Gunsmith and progression
- All base weapons available from the start; rank must not gate base weapons.
  Gun Game always issues its required ladder weapon independently of unlocks.
- Cover every suitable weapon with explicitly compatible attachments, clear
  benefits AND trade-offs, readable before/after comparisons and per-weapon saved
  builds; actual deployed effects must match the explanation. No fake knife mods.
- Career challenges unlock procedural weapon camos and operator kit colours.
- Allow one balanced starting perk choice; rank opens cosmetics and optional
  extras, never compulsory access to a basic weapon. Preserve existing save data.
- Existing shotgun builds keep historically valid but now-incompatible saved
  attachments as clearly labelled remove-only legacy choices. Sand unlocks on
  reaching wave 15, whether the run ends in defeat or victory.
- Status: merged as PR 15 (4a5b4a8355a392cb9ae4919dc8fd9f73170c6e88),
  independently reviewed, exact-head CI passed, canonical acceptance passed and
  published. Acceptance recorded 680 Node tests, 22 release tests and 351 browser
  checks with zero console errors. Physical Android/LOQ testing remains outstanding.

### Stage 3 — Audible music, atmosphere and visibility
- Phone report: music is missing from initial gameplay while other sounds work.
  Diagnose audio initialization, routing, saved settings and mobile gesture unlock,
  plus pause/death/respawn/resume. Do not assume the music code was removed or
  override intentional mute/zero-volume settings.
- Retain the existing musical style (the sequenced D-minor score); make it clearly
  audible from the very first gameplay moments and increase intensity during combat
  without masking footsteps or warnings. Separate music volume. User decision: keep
  the same score, not a new style — the fix is audibility from match start.
- Manual OR random weather/time selection before deployment, fixed for the match:
  clear/day, dusk, night, Urban rain and Snowy blizzard. Keep maps compatible.
- Night muzzle/flashlight lighting, readable gameplay, mobile/Low-quality frame
  budget, reduced-motion support and restrained effects are acceptance criteria.
- Status: shipped as PR 16, merge 70cca4000ca9bf453f79afe9c7cc8be4009dba02;
  canonical acceptance passed and published (356 browser checks, zero main-report
  console errors). Physical Android/LOQ listening, visibility and performance remain
  unverified.
- Subsequent user decision: quiet, steady original D-minor score under player and
  enemy footsteps; footsteps must not duck it. Important warnings alone duck the
  score smoothly. This supersedes the earlier footstep-duck priority requirement.
  After reviewed publication, stop and await the user's Android Chrome listening
  result on the public link before starting Stage 4.

### Stage 4 — Per-mode statistics and completion audit
- Per-mode K/D, accuracy, favourite weapon and wins with clear presentation,
  durable storage/migration and correct attribution across real match lifecycles.
- Audit all approved stages and earlier delivered milestones against actual source,
  regressions and release evidence; do not infer completion from stale board cards.
- Daily challenge is explicitly DEFERRED by the user; do not implement a seeded
  challenge, daily modifiers or counted daily attempt as part of this plan.
- Decisions: separate main-menu statistics page AND per-match summary; favourite
  weapon means most credited kills. An early exit retains combat counters but adds
  no win/loss. Accuracy is hostile hits per fired round (one hit maximum per shotgun
  trigger), not an average of match percentages. Zero deaths display kills as K/D;
  zero shots display 0%; favourite ties sort alphabetically.
- Repair candidate: incremental durable combat observations, one win award per run,
  checkpoint/reload summary restoration and damage-source weapon attribution;
  production lifecycle regressions cover all five modes. Earlier-stage audit found
  friendly-hit accuracy inflation, repaired here; other physical-device gaps remain
  evidence gaps rather than invented functional defects. User's post-PR17 sound
  approval satisfies the waiting prerequisite only to the extent of that statement.
- Status: repaired isolated candidate; local software gates passed: 699 Node tests,
  23 release-build tests, statistics UI/durability acceptance and all 356 full live
  checks. Artifact: 2,079,147 bytes (2 MiB cap). Independent review and physical-device
  evidence remain separate requirements. Not shipped, merged, or published.

Historical scope below is subordinate to these decisions, especially base-weapon
rank gates, daily challenges and the old milestone numbering/delivery granularity.

What comes next. The game already has a lot of systems: perks, wall buys, plates,
scorestreaks, five archetypes, checkpoints, endless, graphics settings for every device
class. The original variety gap (one mode, one map, four rifles) is now addressed by
new weapons, five modes and two maps. This roadmap records delivered scope and the
remaining milestones, in build order.

Each milestone is one PR. It must keep `node --test tests/*.js`,
`python3 -m unittest tests.test_release_build` and `scripts/probe_live.py` green, and
stay under the 2 MiB build budget. The build drops full-line comments from the shipped
file, so the release is about 1.97 MB (about 129 KB of headroom) and the src/ modules stay
fully commented. Everything stays procedural:
no new binary assets.

| # | Milestone | Size | Depends on |
|---|-----------|------|------------|
| 1 | ✅ New weapons: shotgun, LMG, sidearm, enemy breacher | M | — |
| 2 | ✅ Game modes: TDM, FFA, Domination, Gun Game | L | 1 (Gun Game ladder) |
| 3 | ✅ Second map: Snowy Compound (software acceptance; physical checks pending) | L | 2 (per-map spawns) |
| 4 | ✅ Survival climax + wave objectives (software acceptance; physical checks pending) | M | 3 (per-map points) |
| 5 | Feel & AI: audio, warnings, cover, weather (partial: audio, warnings, suppression, cover AI foundation) | M | — |
| 6 | Retention: unlocks + daily challenge | S | 1–4 |

---

## 1. New weapons

**Goal:** stop every fight from being the same rifle fight. Add close-range power,
sustained fire, and a backup gun.

- **M870 shotgun (pump).** 8 pellets per shell, so `01_core.js` needs a pellet-spread
  helper, with per-pellet falloff and penetration off. Shells load one at a time,
  and firing cancels the reload. Pump animation in the viewmodel.
- **M249 LMG.** 100-round box. Spread and recoil climb with sustained fire, and the
  barrel heats (glow on the viewmodel shroud, sizzle sound). Slow ADS and sprint-out.
  Long reload with a cover-open animation.
- **M1911 sidearm** in a 4th slot, always carried. Holding R on an empty primary, or
  pressing 4, quick-swaps to it in about 0.25 s. It needs a magazine-capacity entry in
  `captureRunState` / `resumeRun`.
- Each gun gets a viewmodel builder in `32_viewmodels.js` (`vmBuildSG`, `vmBuildLMG`,
  `vmBuildPistol`), attachment-aware like the others. Their own one-shot sounds are
  pre-rendered at deploy.
- Wiring: `CONFIG` weapon table (`10_config_world.js`), recoil patterns
  (`01_core.js`), `WEAPON_UNLOCK_RANK`, deploy picker, armory, and new wall-buy
  stations for the shotgun and LMG.
- Enemy side: grenadiers or a new "breacher" archetype carry the shotgun from wave 7.

**Done when:** all three are usable on desktop and touch, survive checkpoint/resume,
and have core tests for pellet spread and falloff, LMG heat and quick-swap.

**Status (v164):** shipped, with three differences from the plan above:
- The quick swap triggers when you pull the trigger on a completely dry gun (mag and
  reserve empty), not on a held R. A gun with reserve left still auto-reloads.
- The LMG reload drops and swaps the ammo box rather than animating the feed cover.
- The pistol needs no checkpoint entry: like the marksman rifle, it is re-synced on resume.

The shotgun **breacher** enemy (wave 7) shipped too: it charges, never flanks, and its pellets only land inside 12 m.

---

## 2. Game modes

**Goal:** turn a wave-defense game into a multi-mode shooter. It stays offline, so the
"other players" are bots.

**Framework first** (new `src/35_modes.js`):

- A `MODES` registry. Each mode defines `setup`, `onKill`, `onDeath`, `update`,
  `scoreboard` and `isOver`. Survival becomes one mode, so its wave logic moves behind
  that interface rather than being rewritten.
- **Teams.** Every actor gets a `team`. AI targeting stops assuming "the target is the
  player": `hasLOS`, `enemyShoot`, threat choice and grenade targets pick the nearest
  hostile actor. This is the riskiest refactor in the plan. It lands behind Survival
  first, with no gameplay change, before any new mode uses it.
- **Friendly bots** reuse `buildSoldier`, with a team-coloured kit tint and an IFF
  marker. Friendly fire is off.
- **Respawn:** spawn-point scoring in core (away from hostile sight lines), a 3 s
  respawn timer and 2 s spawn protection.
- **HUD:** score bar, Tab scoreboard (K/D per actor), kill feed, match timer, and
  end-of-match screen.

**Modes:**

| Mode | Rules |
|------|-------|
| **Survival** | The current game, unchanged. |
| **Team Deathmatch** | 6v6 (you + 5 bots vs 6). First to 75 kills or 10 min. |
| **Free-for-All** | 8 actors, everyone hostile. First to 30. |
| **Domination** | 3 flags (A/B/C); holding them ticks score; first to 200. Bots split between attack and defend. |
| **Gun Game** | 20-weapon ladder (every gun + attachment variants, knife last). A knife kill knocks the victim back one tier. |

- Deploy screen gains a mode picker. Mode, team size and score limit are saved in
  settings.
- Scorestreaks work in every mode. The sentry and airstrike are team-aware.
- No checkpoint/resume for matches, only for Survival.

**Done when:** each mode plays a full match vs bots on the current arena. Core tests
cover spawn scoring, flag capture maths and gun-game progression. The probe runs one
short TDM match end to end.

**Status (partial increment):**
- Foundation landed: `MODES` registry in `src/35_modes.js` (`setup`, `onKill`, `onDeath`, `update`, `scoreboard`, `isOver`), with Survival registered behind this interface and its wave logic preserved unchanged.
- Team-aware AI landed behind Survival: actors carry `team` (`player.team = 'friendly'`, `en.team = 'enemy'`), `CORE.isHostile` and `CORE.pickNearestHostile` govern target priority, and enemy LOS, movement, ranged fire, shotgun blast, grenades, and melee target the nearest hostile actor rather than assuming the player.
- Bot combat & navigation prerequisites completed:
  - Target-aware chase navigation routes toward selected bot hostile targets, retaining the shared player flow field only for player-targeted actors.
  - Attacker identity propagation through `damageEnemy` and `killEnemy` across melee, rifleman fire, and breacher shotgun blasts. Mode `onKill` hook receives verified killer actor identity.
  - Player rewards (kills, headshots, score, credits, streaks) and hitmarkers isolated exclusively to qualifying player kills against hostile targets; bot-to-bot kills and friendly-fire deaths do not modify player stats.
  - Delayed projectile and pellet impact callbacks (`enemyShoot`, `breacherShoot`) gate on paused/unstarted gameplay state consistently across player and non-player targets.
  - Execution-level regression test coverage in `tests/test_modes_and_teams.js` verifying bot-to-bot active combat, navigation vectors, pause impact gating, and kill attribution.
- Friendly bots & respawn framework landed:
  - Friendly soldier kits (`SOLDIER_FRIENDLY_KITS`) with distinct blue/navy camouflage uniforms and overhead IFF marker mesh (`iffMarker`, cyan/blue `0x38b6ff`) tracking head kinematics.
  - Friendly bot support in `buildSoldier(kind, team)` and `makeEnemyMesh(kind, team)`, with friendly blips on minimap (`CORE.minimapActorColor`).
  - Friendly fire damage immunity across bullets, melee, and grenades (`CORE.isFriendlyFire`).
  - Spawn-point scoring in core (`CORE.scoreSpawnPoint`, `CORE.pickBestSpawnPoint`) evaluating distance and hostile facing sight lines with obstacle occlusion.
  - Revived bot roster re-entry into lexical `enemies` with identity, mesh, and position restored; verified to target, engage, take damage, and avoid duplicate entries over repeated deaths.
  - Respawn timers (3 s) and match spawn protection (2 s) with damage immunity and attack-triggered break-off across all combat paths.
  - Survival baseline preserved: wave enemy spawns and player deploy have zero spawn protection; checkpoints are strictly forbidden for matches and exclusive to Survival between-wave states without detached stubs.
- Team Deathmatch (TDM) production release:
  - Deploy mode picker (`SURVIVAL` vs `TEAM DEATHMATCH`) with saved settings (`gameMode`, `tdmScoreLimit` defaulting to 75, `tdmTeamSize` defaulting to 6).
  - Production 6v6 roster setup (player + 5 friendly bots vs 6 enemy bots), 75 kills / 600 s default match rules, scorebar HUD and match countdown clock.
  - Tab scoreboard displaying full K/D per actor across both teams, real killfeed announcements on eliminations, player death queuing respawn instead of Survival gameover, and result screen (`#match-end-screen`) with victory/defeat/draw and restart/main-menu lifecycle.
  - Authoritative player death and kill attribution: hostile damage through down and finishing/bleedout attributes the killer, increments enemy score, records player deaths and killer kills, queues respawns, deduplicates repeated hits, and stops respawns on match-ending score limits. Attacker-absent and self deaths award no spurious credit.
  - Stable match roster (`MODES.tdm.roster`) preserves all participants through death and respawn on the scoreboard without losing or duplicating rows when dead bots are dropped from `enemies`.
  - Pause safety: match timer, respawn queue, and spawn protection do not elapse while paused.
  - Corpse vs. live-rig resource ownership repair:
    - Retiring corpses snapshot their own retired parts (`retiredParts`), ensuring all privately owned simple box geometries (12/12) and cloned-tint materials are disposed exactly once when corpses retire or reset.
    - Skeletons and bone textures of detailed soldier corpses are freed on retirement while leaving shared template geometries and materials alive.
    - Newly rebuilt live actor rigs, hitboxes, geometries, and skeletons remain untouched and active in the scene across corpse retirement and match resets.
    - Full lifecycle isolation across death -> respawn before corpse retirement, corpse retirement before respawn, and repeated cycles with zero monotonic GPU geometry leak.
    - Enduring Node regression in `tests/test_modes_and_teams.js` and real WebGL browser lifecycle probe in `tests/test_corpse_lifecycle_probe.py`.
- **Delivered: Free-for-All, Domination and Gun Game (`src/35_modes.js`, `src/70_main.js`, `src/01_core.js`).**
  - **Free-for-All.** 8 actors (player + 7 bots), each its own faction (`ffa_you`, `ffa_1…ffa_7`), so the shared IFF, bot targeting and hostiles-only aim assist work unchanged; first to 30 kills, 600 s clock, deploy option for the kill limit and actor budget.
  - **Domination.** 6v6, three fixed flags A/B/C, 5 s capture, 4 m capture radius, contested flags pause capture, ownership (not occupation) scores 1 point per flag per second up to 200, and bots walk attack/defend flag orders as real navigation destinations instead of idling.
  - **Gun Game.** 8 free-for-all actors on an explicit 20-tier ladder in ascending unlock rank, the Knife on the final tier: credited weapon kills advance the killer one tier, a knife kill demotes its victim one tier (never below the first), grenade/self/friendly kills grant nothing, tier weapons are issued to the player and drive bot damage, and the final knife kill wins without overflowing the ladder.
  - **Shared generalization.** `CORE.isModeOver`/`CORE.isMatchModeId`, one `matchSettled()` freeze, one `matchHudView()`/`updateMatchHud()` HUD model, one scoreboard renderer, one end-of-match screen driven by each mode's `outcome()`, and one roster purge on exit — no mode-specific copies of the settlement, HUD, scoreboard or cleanup paths. Survival and its checkpoint/touch behaviour are untouched.
  - Node regressions (12) in `tests/test_modes_and_teams.js` drive the production deploy, damage, kill, respawn, ladder, capture, scoring and settlement paths for all three modes; browser acceptance (6 checks) in `scripts/probe_live.py` deploys each mode through the real menu.
- Browser acceptance: verified in `scripts/probe_live.py` covering real UI deployment of TDM, FFA, Domination and Gun Game, roster validation for each mode, HUD and Tab scoreboard presentation, live combat lifecycle with real actors, corpse removal and roster re-entry on respawn, friendly victory, restart lifecycle, hostile-to-player death attribution and respawn, enemy victory with defeat screen, flag capture/contestation and scoring, ladder advance/demotion and the gun-game knife win, and settings restoration.
- Milestone 2 scope is delivered by this change: TDM, FFA, Domination and Gun Game are all implemented, with regression coverage and browser acceptance, and ship through the reviewed PR workflow.

---

## 3. Second map: Snowy Compound

**Goal:** a map that plays differently from the current dense urban block. It should
have long sightlines for the sniper, plus tight interiors for the new shotgun.

- ✅ **Map registry** (foundation done in v175): `buildArena()` becomes `MAPS[id].build()`.
  Colliders, the nav grid, `STATION_LAYOUT`, enemy spawns, mode spawn points, gated
  districts, and flag positions all come from map definitions (`CORE.MAP_DEFS` / `CORE.getMapDef`).
- ✅ **Layout foundation** (done in v175): A walled research compound in a snowfield:
  - a two-storey command building (the anchor point)
  - a vehicle hangar with catwalk
  - fuel depot, trenches, sandbag lines, and open perimeter with watchtower
  - station layout (16 stations) and domination flags A/B/C
  - core tests verify nav grid reaches all 12 outer spawn points to anchor player position
- **Look:**
  - ✅ snow ground texture with footprints-style variation (`TEX.snow`, done in v177)
  - ✅ icy blue sky preset and low sun lighting (`CORE.MAP_DEFS.snowy.sky`, `applyMapSkyPreset`, done in v177)
  - ✅ frosted metal and wood variants in `08_textures.js` (`TEX.frostedMetal`, `TEX.frostedWood`, done in v177)
  - ✅ snowfall particles on a `PFX` layer (done in v178)
  - ✅ breath-mist on the viewmodel (done in v178)
- **Feel:**
  - ✅ snow and ice footstep sounds (done in v178)
  - ✅ slightly longer slides on ice patches (done in v178)
  - ✅ powder puffs on impact instead of concrete chips (done in v178)
- ✅ **Map picker on deploy screen** (done in v177): `#map-row` on deploy modal `#gun-select` with `#map-btn-urban` and `#map-btn-snowy`. Each map keeps its own independent career best score and wave (`mapStats.urban`, `mapStats.snowy`).

**Status:** SOFTWARE ACCEPTANCE COMPLETE (v178.2). The v175–v178 map registry,
layout, lifecycle, appearance and feel implementation is retained. The acceptance
closure adds a permanent browser matrix for Urban and Snowy Compound × Survival,
TDM, FFA, Domination and Gun Game; it runs as part of the default full probe.

**Acceptance evidence and boundaries:**
- `scripts/probe_map_modes.py`: all 10 map/mode pairs, 120 assertions. Each case uses
  fresh storage and the real menu/loadout deployment, verifies map/mode, navigation
  and collision-valid spawn pads, and checks reset back to the menu.
- Survival on both maps: production wave spawning, checkpoint save/resume after a
  map switch (map, wave, score and district restoration), player death and fresh restart.
- All four match modes on both maps: production rosters, checkpoint rejection,
  bot/player death and respawn, credited kill or flag/ladder progression, settlement,
  restart with cleared scores/flags/tiers, and final roster/respawn-queue cleanup.
  These accelerated deterministic rule checks supplement the existing combat probe;
  they are not ten unattended, real-time full-length matches.
- Match deployment now opens Survival-only district gates, making all domination
  objectives reachable. Reset restores closed Survival districts. The northwest Snowy
  outer spawn pad is moved clear of the depot wall; navigation and collision checks
  cover both maps with the actual runtime colliders, not just the bare core layout.
- `tests/test_probe_matrix.py` guards exact 10-pair enumeration, default-probe wiring
  and CI execution. Existing core/integration tests retain the appearance, audio
  synthesis/routing, ice slide and impact coverage listed above.
- The single-file build is 2,053,710 bytes, 43,442 bytes below the 2 MiB ceiling.
  Release still requires the full regression, independent review and exact-head CI gates.

**Physical evidence gaps (not software blockers):** Actual Android and Lenovo LOQ
playability, hardware-GPU performance, audible snow/ice balance, controls and overall
balance/feel have **not** been tested on those devices. Headless Chromium and
synthetic audio/rule assertions do not establish physical-device acceptance.
**Next milestone:** Milestone 4 remains unstarted by this acceptance-only change.

**Done when:** every mode is playable on both maps. The nav grid reaches all spawns,
which the existing core test is extended to check for both maps. The probe deploys on
the new map, and the build is still under budget.

---

## 4. Survival climax + wave objectives

**Goal:** give a Survival run a shape and an ending, instead of fifteen identical
kill-everything waves.

- ✅ **Objective waves framework** (done in v179; about 1 in 3 from wave 4, never back to back), drawn from:
  - ✅ **Defend:** keep a generator alive. It has HP (500) and team-aware enemies target and damage it.
  - ✅ **Retrieve:** grab an intel case from across the map and bring it back to base dropoff.
  - ✅ **Demolition:** plant charges on 2 enemy mortar sites with 3.0 s interaction timer.
  - ✅ **Hold:** stay inside a zone for 60 s.
- ✅ A completed objective pays bonus credits (900) and a free scorestreak into `streakBank`. Failure costs no
  run, only the bonus.
- ✅ Objective markers rendered in the 3D scene, HUD status bar, and on the minimap. Objective state and completed counts saved in the checkpoint.
- ✅ **Wave 15 — Extraction (done in v180).** A helicopter is called in. You survive a 90 s surge with
  every archetype, then reach the LZ while it lands. The finale includes:
  - smoke markers
  - rotor wash on the particles
  - heavier music
  - a proper victory cinematic
- ✅ Endless mode continues after extraction as before.

**Status:** SOFTWARE ACCEPTANCE & SCOPE COMPLETE (v180; pending independent review & PR gates). Objective waves framework (Hold, Defend, Retrieve, Demolition) and Wave 15 Extraction finale (90 s surge across all 5 archetypes, helicopter LZ landing, smoke markers, particle rotor wash, heavier music intensity, victory cinematic, and browser probe forcing) are implemented and verified locally with unit and integration regressions.

**Next dependency:** Milestone 5 — Feel & AI (cover points generated from colliders at nav-build time, weather and time of day per match).

**Evidence gaps:** Physical-device balance and audio playtesting (Android touch controls, mobile speaker balance, and hardware-GPU frame rates on Lenovo LOQ) remain unverified.

**Done when:** core tests cover the objective schedule and its rules. The probe can
force an objective wave and the extraction.

---

## 5. Feel & AI

**Goal:** make fights readable and enemies smarter.

- ✅ **Positional audio** (done): panning, distance falloff, air absorption, enemy
  footsteps and near-miss whizzes were already in. Sounds behind walls are now muffled too.
- ✅ **Grenade warning** (done): an icon and arrow for live grenades within the blast radius.
- ✅ **Adaptive soundtrack** (done, not in the original plan): the drone and per-frame
  pulse were replaced by a sequenced D-minor score whose layers follow combat intensity.
- ✅ **Suppression** (done): near misses draw a grey arc toward the shooter, and edge
  darkening and blur build with sustained fire.
- ✅ **Cover AI (foundation landed in v181):** cover points are generated from colliders at nav-build time. Enemies
  move between them, peek, fire bursts and suppress. Bots in TDM use the same system.
- **Weather and time of day** per match: clear, dusk, night (muzzle flashes and
  flashlights do the lighting), rain (urban) and blizzard (snow map). This is mostly
  sky uniforms, fog and the particle layers that already exist.

**Status (partial increment in v181):**
- Cover AI foundation landed:
  - Nav-build cover point generation in `src/01_core.js` (`CORE.generateCoverPoints`), automatically populated onto `navGrid.coverPoints` for both Urban and Snowy Compound arenas.
  - Analytic occlusion evaluation (`CORE.evalCoverOcclusion`), scoring (`CORE.scoreCoverPoint`), candidate selection (`CORE.pickBestCoverPoint`), and tangent peeking positions (`CORE.coverPeekPosition`).
  - Tactical AI cover states (`take_cover`, `in_cover`, `peek`) implemented in `src/01_core.js` (`CORE.enemyAiNextState`, `CORE.enemyMoveSpeed`) and `src/40_enemies.js`: Riflemen and match bots steer to cover, duck/crouch behind low cover, peek along obstacle edges, and fire bursts.
  - Relentless charging archetypes (Runners, Breachers, Tanks) retain direct seek without seeking cover.
  - Checkpoint save/resume and Survival wave pacing completely preserved.
- **Next dependency / remaining work for Milestone 5:** Dynamic weather and time of day per match (clear, dusk, night with muzzle/flashlight lighting, rain, blizzard), plus frame-time checks on Low quality and reduced-motion blur gating.
- **Evidence gaps:** Physical mobile device (Android touch controls) and Lenovo LOQ hardware-GPU frame rates and audio playability remain unverified on hardware.

**Done when:** the probe still meets its frame-time checks on Low quality, and
reduced-motion turns off the new blur.

---

## 6. Retention

**Goal:** a reason to come back tomorrow.

- **Unlocks** fed by the career challenges that already exist:
  - weapon camos (procedural canvas textures)
  - starting perk choice
  - operator kit tints
  - the new weapons gated by rank
- **Daily challenge:** a date-seeded Survival run on a fixed map with 2 modifiers
  (e.g. "headshots only heal", "double grenadiers"). One attempt counts, and the best
  score is kept per day.
- **Per-mode stats page:** K/D, accuracy, favourite gun, wins per mode.

**Done when:** unlock state persists in the browser like the existing career data.
Core tests check that the daily seed is deterministic.

---

## 7. LAN multiplayer (1v1 → 2v2)

**Goal:** two people on the same Wi-Fi, one PC as host, a compact original
warehouse/loading-yard map, no internet, no accounts, no matchmaking.

**Decisions (user-approved, 2026-11-27):** gameplay polish ships first on its own
branch; LAN is its own branch and release. One player's PC hosts. Same network only.
1v1 first, 2v2 after. Map is an original compact warehouse and loading yard; nothing
copied from an existing title.

**Architecture — listen server in the host's browser tab.** The game already simulates
one player plus bot actors, so the host tab stays authoritative for both humans instead
of porting the simulation to Node. A small LAN host script (`tools/lan-host.mjs`,
Node stdlib only, no `npm install`, no CDN) serves the built single-file artifact over
HTTP and relays WebSocket frames between host tab and guests. Guests send inputs; the
host returns snapshots; guests render interpolated remote players.

**Protocol v1 (JSON frames, versioned):**

- `hello {v, name, slot}` → `welcome {v, slot, mapSeed, tickRate, snapshotRate}`
- `input {seq, t, moveX, moveZ, yaw, pitch, buttons}` from guest at 30 Hz
- `state {tick, ack, actors[], shots[], events[]}` from host at 20 Hz; actors carry
  position, yaw, pitch, stance, health, alive, weapon, and a flags bitmask
- `event {kind: hit|death|redeploy|score}` for effects the client cannot infer
- `lobby {ready, countdown}`, `bye {reason}`

**Rules:** host tab owns damage, hit registration, spawns and score. Guests never
authoritative over health or hits. Disconnect drops the slot and frees the spawn;
reconnect starts a fresh life rather than resuming state. Map seed is fixed per match
so both sides build identical geometry.

**Stages:** (a) 1v1 duel on the new map, host tab + one guest; (b) 2v2 teams with the
existing faction and target logic; (c) polish: latency indicator, rematch, spectate on
death.

**Done when:** two real devices on one home network complete a full 1v1 match through
the host script with the host browser authoritative, no console errors, and the same
for 2v2. Headless loopback tests cover protocol validation, disconnect, and score
settlement; headless results are labelled as automation evidence, not physical play.

**Out of scope:** public internet play, dedicated servers, matchmaking, anti-cheat,
voice chat.

**Status (stage a shipped, 1v1):**
- `src/72_lan.js` + LAN rules in `src/01_core.js`: the host tab owns the guest's body,
  damage, score and respawns; the guest predicts itself and sends input at 30 Hz.
  Guest shots arrive as claims and are re-tested by the host (ray vs capsule, then a
  wall check against the arena AABBs) before anyone loses health.
- **Loading Yard** map (`MAP_DEFS.yard`, 40 x 28 m): raised dock, two long containers,
  a short container, forklift and pallet stacks, six spawns. Duel matches select it in
  memory only, so a LAN match never rewrites the saved solo arena.
- Menu: `LAN — HOST` / `LAN — JOIN`, address entry, live status line, result card.
  `tools/lan-host.mjs` prints the address guests should open; `?lan=host` and
  `?lan=join` start straight into a lobby.
- Evidence: `tests/test_lan_netcode.js` (7 protocol rules) and
  `tests/probe_lan_duel.py` (14 checks: join, movement sync both ways, damage both
  ways, kill, score credit, respawn, zero console errors) over two real browsers and
  the real relay. **Automation evidence only** — two physical devices on one home
  network have not played it yet, so the "Done when" line above is still open.
- **Build budget moved to 2.375 MiB**: the 2 MiB ceiling had 9 bytes of headroom, so
  no feature could land under it. It stays a hard gate in `test_release_build.py`.
- Still open: stage (b) 2v2, stage (c) latency/rematch/spectate, and the physical
  two-device acceptance run.

---

## Risks

- **Team-aware AI refactor (M2).** It touches the hottest code in `40_enemies.js`.
  The mitigation is to land it with Survival as the only consumer and the full probe
  green before any new mode is built on it.
- **Draw calls with 12 soldiers plus a teammate kit.** Rigid skinning keeps a soldier
  to about 7 calls. Respect the Enemy detail setting (auto keeps touch devices on the
  simple model), and cap bots per team on Low quality.
- **Build size.** Two maps' code plus three weapons is estimated at about 120 KB of
  code, against about 129 KB of headroom left after comment stripping. Track it in
  each PR, and split textures by map or compact helpers if needed.
