# Operation Blackout

A wave-defense FPS built with Three.js, developed in modular source and released as one self-contained HTML file. Playing the downloaded release needs no server, installs or build step; source changes require a rebuild.

![waves](https://img.shields.io/badge/waves-15%20to%20victory-8a2f2f) ![single file](https://img.shields.io/badge/single--file-HTML-blue)

## Play

[Play in your browser](https://emerald-lemon-ma9z.here.now/) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md)

**Windows / desktop (tested best):** download `dist/Operation Blackout.html`, double-click, play. Right-click → *Save link as* works too if your browser opens it as text.

**Android:** copy the same file to the phone, open in Chrome. Touch controls appear automatically (virtual joystick, look-drag, on-screen buttons; pushing the stick fully forward sprints). Landscape is required; the touch HUD and the end screens are laid out for viewports down to 800x360 and inset past display cutouts and the gesture bar.

**Graphics on touch devices:** Settings → Enemy detail → **detailed** enables articulated procedural soldiers on phones too. **Auto** retains lightweight touch defaults; this is a visual policy, not a missing model download. Enemy and scenery detail apply after **reloading the page**, not restarting a wave. Enemy counts, AI/difficulty configuration and cover are unchanged. **Known limitation:** the existing simple and detailed enemy models use different hit geometry (for example, a low ankle shot can hit detailed legs but miss the simple model). Enemy detail is not yet strictly gameplay-neutral; normalizing hit registration requires a separate combat change.

Graphics settings are saved independently of controls:
- **Graphics quality** controls resolution (low/medium/high caps: 0.7/1.0/1.75 device pixel ratio; auto adapts). High also enables up to 8× texture anisotropy on touch, subject to GPU support.
- **Enemy / scenery detail:** auto, simple or detailed. Detailed soldiers and GLB scenery increase draw calls/memory; reload to apply safely.
- **Particles & effect lights:** off, reduced (900 particle slots, no flash lights), full (2600 slots, two flash lights), or auto. Decorative effects change immediately; gameplay smoke/fire hazards remain.
- **Ragdoll budget:** off, reduced (3 corpses), full (6 corpses), or auto. Lowering immediately removes the oldest corpses and frees their resources.
- **Shadow quality:** off, reduced (1024 map, 4 enemy casters), high (2048 map, 8 casters), or auto. Changes apply immediately and retire obsolete shadow targets. The bundled Three.js r184 uses supported PCF filtering; its retired soft-filter mode is not forced.
- **Bloom & colour grading:** auto, off or on. On permits post-processing on touch and low quality; off immediately frees its render targets.

Auto preserves conservative touch defaults and existing desktop visuals; explicit choices override touch defaults. Reset restores auto. If browser storage is unavailable, changes still work for the current page but cannot persist. Higher settings cost CPU/GPU time and memory; physical-phone/native-GPU performance has not been verified by the headless tests.

Controls (desktop): WASD move · mouse aim/fire · right-mouse ADS · Shift sprint / steady sniper scope · C slide while sprinting · Space jump / slide-jump · R reload · G grenade · 1/2/3/4 or wheel switch weapon · P/Esc pause.

Open **Settings** from the main or pause menu. **Graphics** includes the FPS display, frame cap and opt-in adaptive resolution. On touch devices, **Touch & Gyro** lets you move, resize, fade or reset individual HUD controls. Set **Gyroscope aiming** to Off, ADS Only (aiming down sights) or Always On, with separate hip-fire and ADS sensitivity. If the browser requires motion permission, grant it from that tab. Settings and game saves are stored in the browser.

**Android Chrome:** On the HTTPS-hosted edition, open Chrome’s menu and choose **Install app** (or **Add to Home screen**). Load the game online once so it can cache its files before going offline. Use the same browser profile and site address to keep existing hosted saves; the downloaded HTML is a separate edition and does not share that storage.

### Nearby 1v1 and PC-hosted LAN

**Nearby 1v1** is a browser-only Loading Yard duel. Win by reaching 10 kills or having the higher score after ten minutes. Ties at timeout are draws. The minimap shows the yard and your position.

1. Open the same HTTPS version on both phones while online. Open **Nearby 1v1** and wait for **Offline cache ready** on both.
2. Keep both phones on the same home Wi-Fi or a compatible hotspot. The internet can be unavailable during pairing and play. If you close the game, reopen the same cached address in the same browser profile.
3. Choose **Host** on one phone and **Join** on the other. The guest scans the host’s invite, then the host scans the guest’s reply. For either step, you can copy the code, paste it into the other browser and select **Use Code**. Share codes only with your opponent.
4. Both players tap **Deploy** and keep the game in the foreground. Pairing and play use a direct WebRTC connection with host ICE candidates only. If the connection fails, check browser camera or local-network permissions and whether the access point isolates its clients.

**First device acceptance** uses two Android phones in Chrome on the same home Wi-Fi. Preload both over HTTPS, disconnect the Wi-Fi’s internet uplink, reopen both cached pages and pair with both QR scans. Repeat using copy/paste. On each phone, check the other player’s movement, crouch, slide, sprint, jump and landing, aim, fire, reload and weapon swap. Trade kills, hit each other after respawn, compare the live scores and check the timer and final result. Observe camera readability, movement/jitter, local control response and shot-to-damage response on the phones.

**PC-hosted LAN** uses the existing Node relay. Run `node tools/lan-host.mjs` and use its local URLs.
For the always-on homeserver setup, see [LAN relay installation](tools/README-lan-host.md).

#### Nearby verification and diagnostics

```sh
python3 scripts/build.py .
node --test tests/*.js tests/*.mjs
python3 -m unittest tests.test_release_build tests.test_probe_matrix tests.test_probe_shards tests.test_accept_receipts
python3 -u tests/probe_nearby.py
python3 -u tests/probe_lan_duel.py
git show HEAD:src/72_lan.js > dist/baseline-lan.js
node tests/probe_nearby_cadence.cjs dist/baseline-lan.js
```

Append `#nearbyDiagnostics=1` to the cached game address before deploying. Each array in `window.__obLan.metrics` holds up to 240 in-memory samples. Frame and control samples measure frame intervals and browser input to render completion. Movement samples cover packet arrival gaps, RTT and jitter, estimated incoming state age, position error and correction distance. Combat samples cover local shot processing, estimated damage message age and the guest’s round trip to confirmed damage. Age estimates use the ping midpoint for clock alignment.

Set `OB_NEARBY_MEASURE_ONLY=1` for the same movement and firing sequence on two independent Chromium instances. Repeat with `OB_NEARBY_PWA_DIR` pointing to a separately built baseline PWA, keeping the viewport, renderer and settings matched. The binary QR round-trip and synthetic cadence tests run without browsers. Browser measurements are software timing, and camera readability and physical latency require the Android run.

Local candidate verification passed 745 JavaScript tests and 52 release, routing, receipt and deterministic PWA tests. The synthetic cadence probe emitted 201 candidate snapshots in ten seconds at each of 30, 60, 75 and 120 simulated FPS, compared with 150, 166, 187 and 190 from the baseline. Maximum gaps at 60 FPS were 50 ms for the candidate and 66.7 ms for the baseline. These are scheduler measurements.

The local sandbox denied loopback sockets. This blocked the two-browser Nearby and PC LAN probes, the browser PWA install/update cases, and five relay integration tests. Both relay codec tests passed. Browser timing comparisons, fresh offline reopen in a real browser and the Android acceptance run are pending.

Pick a difficulty and both weapons at deploy. The SV-98 marksman rifle always rides along in slot 3 (key 3, the wheel, or SWAP on touch), with a mil-dot scope, rangefinder, breath sway you steady with Shift, a working bolt and wall penetration. An M1911 pistol is always in slot 4 (key 4): pull the trigger on a gun that is completely out of ammo and it comes up in half the usual time. Beyond the four rifles, the roster has an **M870 pump shotgun** (eight pellets that hit hard close and fall off fast, shells loaded one at a time, and firing cancels the reload; rank 2, or a west-flank wall buy) and an **M249 SAW** (a 100-round box whose barrel heats with sustained fire, widening the spread and kick and making the shroud glow; slow to aim; rank 4, or an east-flank wall buy). Then survive 15 waves — or take **CONTINUE — ENDLESS** past the finish and see how far you get. Kills drop ammo and medkits. Multi-kill streaks award escalating bonuses (DOUBLE → RAMPAGE).

Your run is **checkpointed after every wave**, so closing the tab does not cost you the session — RESUME RUN appears on the main menu.

Hostiles escalate by *behaviour*, not just by count: they fire on the move from wave 5, flank from wave 8, fire in bursts from wave 10, and start throwing grenades to flush you out of cover from wave 12.

New archetypes arrive across the whole curve, each announced as it shows up: **scouts** (wave 3) are fast, fragile and always flanking; **grenadiers** (wave 6) hold their distance and lob frags to deny your cover; **breachers** (wave 7) charge with pump shotguns that shred you inside 12 m and do nothing beyond it, so keep them at range or drop them on the way in; **shielded advancers** (wave 9) carry a frontal plate that absorbs most of what you put into it — flank them, headshot them, or grenade them.

A live frag or semtex close enough to hurt you shows an arrow and icon on screen pointing at it, turning red and blinking as the fuse runs down. Rounds that miss you crack past and draw a grey arc toward the shooter; sustained near misses suppress you, darkening and blurring the edges of the screen (no blur with reduced camera motion). Enemy sounds are positional, duller with distance, and muffled when a wall is between you and them.

The soundtrack is synthesised in-browser and follows the fight: a D-minor cue at 104 bpm, sequenced on the audio clock. Between waves it is just a string pad and a distant taiko. Bass ostinato and drums come in as enemies close in and your health drops, then brass swells, and at full intensity a sixteenth-note string arpeggio and drum fills. Every one-shot is rendered to a buffer once at deploy rather than re-synthesised per trigger, so firing costs a single buffer playback.

## Repository layout

- `dist/Operation Blackout.html` — the shippable, self-contained game (all assets embedded as base64; works from `file://`)
- `dist/pwa/` — the hosted edition: publish this entire directory together to one HTTPS origin. Use localhost for development; opening `index.html` from disk does not install the service worker.
- `src/` — modular source: pure core logic, settings, procedural textures, config/world, player, touch input, weapons and viewmodels, procedural soldiers and ragdolls, enemies/AI, particles, VFX/audio and the adaptive score, grenades, stations and scorestreaks, HUD/waves, post-processing, main loop
- `src/01_core.js` — engine-free gameplay rules (distances, sub-stepping, ballistics, wave scaling, AI navigation). No THREE, no DOM, so it runs unchanged in the browser build *and* under `node --test`.
- `vendor/` — three.js **r186** + GLTFLoader, bundled to a single IIFE (MIT). See `vendor/README.md` to regenerate.
- `scripts/build.py` — assembles head + vendor + src into the single file, dropping full-line `//` comments from the shipped copy (the `src/` files keep them) to stay inside the 2 MiB budget
- `scripts/probe_live.py` — drives the built file in headless Chromium and probes live gameplay state
- `ROADMAP.md` — what is planned next, milestone by milestone

The `src/` tree is the readable code; the `dist/` file is what you run.

## Build

```bash
python3 scripts/build.py .   # builds both the standalone HTML and dist/pwa/
```

## Testing

Run all JavaScript regression files, the Python release-integrity suite, and the browser acceptance probe. The Node and Python suites do not require a GPU; the browser probe requires Chromium with WebGL support.

For a quiet one-line-per-suite run of the same suites, use `python3 scripts/dev.py gate --full`
(see AGENTS.md).

```bash
node --test tests/*.js                      # all JavaScript regression suites
python3 -m unittest tests.test_release_build # build integrity + core Node tests
python3 -m unittest tests.test_mobile_browser_features tests.test_first_shot_probe tests.test_pwa_build -v
```

The Python suite invokes only `tests/test_core.js`, not all JavaScript suites, so run
the explicit `tests/*.js` command as well. Other suites cover combat integration,
mobile input/artwork and CPU/HUD optimization regressions.

`tests/test_core.js` (which loads the per-subsystem files in `tests/core/`) executes the real rules from `src/01_core.js` — enemy pathfinding
reachability, collision sub-stepping, damage falloff, spawn validity, wave scaling. Each
regression test names the audit ID it guards, so reintroducing a fixed defect fails here.

`tests/test_release_build.py` checks the artifact: that the build runs, that the output is
genuinely self-contained (no external fetches), that the concatenated bundle parses, that
every `src/` module reaches it, and that it stays under the size budget.

### End-to-end browser probe

One-time setup, then a full run through the real UI in headless Chromium:

```bash
python3 -m pip install -r requirements.txt
python3 -m playwright install chromium
python3 scripts/probe_live.py
```

Require exit code 0, every probe check passing and an empty console-error list.
The probe opens the local release through `file://`; its name does not mean it verifies
the hosted deployment. See [CONTRIBUTING.md](CONTRIBUTING.md) for artifact equality and
offline release gates. These checks do not measure real-GPU frame rate or replace
physical Android playtesting.

Single-file packaging is not itself evidence of lag: scene complexity, draw calls,
CPU updates, allocations and the actual browser renderer need measurement. See
[PERFORMANCE_MOBILE_REPORT.md](PERFORMANCE_MOBILE_REPORT.md) for scoped measurements
and the remaining hardware evidence gaps; software-rendered results are not phone FPS guarantees.

### Optional frame-time benchmark capture

`CORE.createFrameTimeTelemetry()` is a pure, disabled-by-default helper for repeatable
manual benchmarks. It records only when created with `{ enabled: true }`, keeps a
bounded recent window (300 samples by default), and reports milliseconds as
`min`, `max`, `p50`, and `p95` through `summary()`. It is not connected to the live
frame loop, so normal gameplay has no capture allocation or sorting cost. A benchmark
harness can create an enabled instance, call `record(frameTimeMs)` once per rendered
frame, and export `samples()` plus `summary()` after a fixed scenario. This telemetry
still does not make hardware-performance claims; compare results only from repeatable
runs on explicitly identified devices and settings.

## Project status

See [CHANGELOG.md](CHANGELOG.md) for recent commit-backed changes,
[ROADMAP.md](ROADMAP.md) for the forward plan (new weapons, game modes, a second map,
Survival objectives, feel and AI, retention), and
[AUDIT_AND_ROADMAP.md](AUDIT_AND_ROADMAP.md) for the findings register and planning
history. Historical audit notes and commit labels are not a current hardware
playability guarantee.

## Credits

- Three.js r186 (MIT), bundled with esbuild so the game can stay one classic script
- CC0 models from Kenney (trees, crates, columns, barrels) embedded as base64
- Soldier geometry (including the mobile box-man), weapon viewmodels, surface textures,
  sky and particle sprites are generated procedurally at startup.
- Mobile control artwork is image-generated raster art, converted to transparent icons
  and embedded as a PNG atlas — not procedural startup geometry. See
  [the artwork notes](assets/ui/mobile/README.md). Menu artwork is also embedded media.
- All sounds synthesized in-browser with WebAudio — no copyrighted assets

## License

MIT
