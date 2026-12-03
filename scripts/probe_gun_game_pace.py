"""Seeded headless Gun Game with an idle player, at 60 simulation ticks/sec."""
import argparse
import hashlib
import json
from pathlib import Path
from statistics import median

from playwright.sync_api import sync_playwright

from probe_live import sanitize_headless_env

DIFFICULTIES = ('very-easy', 'recruit', 'regular', 'veteran')

SIMULATE = """() => {
    const mode = getActiveMode();
    if (!started || paused || mode.id !== 'gun-game' || mode.roster.length !== 8 || gameT !== 0)
        throw new Error('Expected a fresh eight-actor Gun Game: ' + [started, paused, mode.id, mode.roster.length, gameT]);
    const dt = 1 / 60, samples = [];
    // Preserve bullet travel and other one-shot callbacks in simulation time.
    let tick = 0, seq = 0;
    const pending = new Map();
    window.setTimeout = (fn, ms = 0, ...args) => {
        pending.set(++seq, {at: tick + Math.max(1, Math.ceil(ms * 60 / 1000)), fn, args});
        return seq;
    };
    window.clearTimeout = id => pending.delete(id);
    for (tick = 1; tick <= 10800; tick++) {
        if (!matchSettled()) {
            gameT = tick * dt;
            for (const [id, timer] of pending) {
                if (timer.at > tick) continue;
                pending.delete(id);
                timer.fn(...timer.args);
            }
            if (!matchSettled()) {
                updatePlayer(dt);
                updateWeapons(dt);
                updateEnemies(dt);
                mode.update(dt);
                updateVfx(dt);
                updateRagdolls(dt);
            }
        }
        if (tick % 3600 === 0) {
            // Include tier one (zero promotions), like the on-screen HUD.
            samples.push({tier: mode.leaderTier() + 1, settled: matchSettled(),
                kills: mode.roster.reduce((sum, actor) => sum + (actor.isPlayer ? 0 : actor.kills), 0)});
        }
    }
    return samples;
}"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--build', type=Path, default=Path('dist/Operation Blackout.html'))
    parser.add_argument('--difficulty', choices=DIFFICULTIES)
    parser.add_argument('--assert-medium', action='store_true')
    args = parser.parse_args()
    if args.assert_medium and args.difficulty not in (None, 'regular'):
        parser.error('--assert-medium requires a Medium sample')
    build_url = args.build.resolve().as_uri()
    artifact = hashlib.sha256(args.build.read_bytes()).hexdigest()
    print(json.dumps({'sha256': artifact}), flush=True)
    sanitize_headless_env()
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for key in (args.difficulty,) if args.difficulty else DIFFICULTIES:
            rows = []
            for map_id, seed in (('urban', 11), ('snowy', 22), ('urban', 33), ('snowy', 44), ('urban', 55)):
                page = browser.new_page(viewport={'width': 844, 'height': 390}, is_mobile=True, has_touch=True)
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
                response = page.goto(build_url, wait_until='domcontentloaded')
                assert response and hashlib.sha256(response.body()).hexdigest() == artifact, 'build changed during probe'
                page.wait_for_function('() => assetsReady', timeout=60000)
                page.evaluate("setSetting('quality', 'low'); setSetting('effects', 'reduced'); setSetting('postProcessing', 'off')")
                page.click('#btn-start')
                page.click('#map-btn-' + map_id)
                page.click('#mode-btn-gun-game')
                page.click('#gg-actors-8')
                page.click('#gun-cards .gun-card:not(.locked)')
                page.evaluate("""([key, seed]) => {
                    setSetting('difficulty', key);
                    // One pending frame may run while still in the menu, but will not reschedule.
                    window.requestAnimationFrame = () => 0;
                    Math.random = () => {
                        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                        return seed / 4294967296;
                    };
                }""", [key, seed])
                page.click('#gun-cards .gun-card:not(.locked)')
                assert page.evaluate('runDifficulty') == key, key
                samples = page.evaluate(SIMULATE)
                assert not errors, (key, map_id, seed, errors)
                assert all(isinstance(sample['kills'], int) for sample in samples), samples
                rows.append(samples)
                print(json.dumps({'difficulty': key, 'map': map_id, 'seed': seed, 'samples': samples}), flush=True)
                page.close()
            lead = median(row[0]['tier'] for row in rows)
            rates = [median(row[i]['kills'] - (row[i-1]['kills'] if i else 0) for row in rows) for i in range(3)]
            print(json.dumps({'difficulty': key, 'medianLeader60s': lead, 'medianBotKillsPerMinute': rates}), flush=True)
            if args.assert_medium and key == 'regular':
                assert lead <= 3, lead


if __name__ == '__main__':
    main()
