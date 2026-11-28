"""Generated PWA: pair with real WebRTC after the HTTPS-equivalent origin stops."""
import functools
import http.server
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

from probe_lan_duel import CHROME_ARGS, aim_at_other, stage_faceoff

ROOT = Path(__file__).resolve().parents[1]


def run():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=ROOT / 'dist/pwa')
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            exercise(f'http://127.0.0.1:{server.server_port}/', server)
        finally:
            server.shutdown()
            thread.join()


def exercise(url, http):
    errors, outbound = [], []
    with sync_playwright() as p:
        browsers = [p.chromium.launch(args=CHROME_ARGS) for _ in range(2)]
        contexts = [b.new_context(viewport={'width': 480, 'height': 320}) for b in browsers]
        for context in contexts:
            context.set_default_timeout(15000)
        for context in contexts:
            page = context.new_page()
            page.goto(url, timeout=90000)
            page.wait_for_function('navigator.serviceWorker.controller !== null', timeout=90000)
            page.close()
        http.shutdown()
        print('Origin stopped; opening cached builds')
        pages = [c.new_page() for c in contexts]
        host, guest = pages
        for page in pages:
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
            page.on('websocket', lambda ws: outbound.append(ws.url))
            page.on('request', lambda req: outbound.append(req.url) if not req.url.startswith(url) and not req.url.startswith(('data:', 'blob:')) else None)
            response = page.goto(url, timeout=90000)
            assert response.ok and response.from_service_worker
            print('Cached document loaded')
            page.wait_for_function("!document.querySelector('#btn-start').classList.contains('disabled')", timeout=120000)
            assert page.locator('#btn-nearby').count(), 'Nearby 1v1 is missing from the offline build'
            page.locator('#btn-nearby').click()
            assert not page.evaluate('window.__obLanGame.started')
            print('Nearby lobby opened')
        host.click('#nearby-host')
        guest.click('#nearby-join')
        scan_invite(host, guest)
        exchange(guest, host)
        print('Passed invite and reply')
        for page in pages:
            page.click('#nearby-deploy', timeout=40000)
        for page in pages:
            page.wait_for_function('window.__obLan.connected && window.__obLanGame.started', timeout=40000)
        host.wait_for_function('!!window.__obLan.guestActor', timeout=20000)
        guest.wait_for_function('!!window.__obLan.hostAvatar && window.__obLan.tick > 1', timeout=20000)
        assert host.evaluate('getActiveMap().id') == guest.evaluate('getActiveMap().id') == 'yard'
        print('Paired and deployed into Loading Yard')
        exercise_duel(host, guest)
        assert not errors, errors
        assert not outbound, outbound
        print('PASS: fresh offline pages, QR invite, pasted reply, movement, damage, respawn, score, victory and return to menu; no external requests')


def scan_invite(sender, receiver):
    qr = sender.locator('#nearby-qr')
    qr.wait_for(state='visible', timeout=15000)
    png = qr.evaluate('(canvas) => canvas.toDataURL()')
    receiver.evaluate('''(png) => {
        navigator.mediaDevices.getUserMedia = async () => {
            const image = new Image(); image.src = png; await image.decode();
            const frame = document.createElement('canvas');
            frame.width = frame.height = 640;
            const ctx = frame.getContext('2d'); ctx.imageSmoothingEnabled = false;
            ctx.drawImage(image, 0, 0, 640, 640);
            const stream = frame.captureStream(10);
            window.probeCameraTrack = stream.getVideoTracks()[0];
            window.probeCameraFrame = frame;
            return stream;
        };
    }''', png)
    receiver.click('#nearby-scan')
    receiver.wait_for_function("window.probeCameraTrack?.readyState === 'ended'", timeout=20000)


def exchange(sender, receiver):
    sender.wait_for_function("document.querySelector('#nearby-out').value.length > 100", timeout=20000)
    receiver.fill('#nearby-in', sender.input_value('#nearby-out'))
    receiver.click('#nearby-apply')


def fire_until(shooter, target, avatar, predicate):
    aim_at_other(shooter, avatar)
    shooter.evaluate('window.__obLanApi.pressFire(true)')
    try:
        target.wait_for_function(predicate, timeout=20000)
    finally:
        shooter.evaluate('window.__obLanApi.pressFire(false)')


def exercise_duel(host, guest):
    stage_faceoff(host, guest)
    initial = host.evaluate('window.__obLan.guestActor.pos.z')
    guest.evaluate('window.__obLanGame.player.yaw = 0')
    guest.keyboard.down('w')
    try:
        host.wait_for_function('z => Math.abs(window.__obLan.guestActor.pos.z - z) > .5', arg=initial, timeout=15000)
    finally:
        guest.keyboard.up('w')
    print('Guest movement reached the host')
    stage_faceoff(host, guest)
    fire_until(guest, host, 'window.__obLan.hostAvatar', 'window.__obLanGame.player.health < 100')
    print('Guest hit the host')
    credit_host_hit(host)
    host.wait_for_function('window.__obLanGame.player.kills === 1 && window.__obLan.guestActor.dead', timeout=10000)
    guest.wait_for_function('window.__obLanGame.player.dead', timeout=15000)
    print('Host scored a kill and guest received the death')
    host.wait_for_function('!window.__obLan.guestActor.dead && window.__obLan.guestActor.health === 100', timeout=45000)
    guest.wait_for_function('!window.__obLanGame.player.dead && window.__obLanGame.player.health === 100', timeout=45000)
    print('Guest respawned')
    # Exercise the real terminal transition without spending nine extra rounds.
    host.evaluate('window.__obLanGame.player.kills = 9')
    credit_host_hit(host)
    guest.wait_for_function('window.__obLan.over && window.__obLan.winner === "host"', timeout=20000)
    assert host.locator('#lan-result-title').inner_text() == 'VICTORY'
    assert guest.locator('#lan-result-title').inner_text() == 'DEFEAT'
    guest.locator('#btn-lan-quit-result').click()
    guest.wait_for_function('!window.__obLanGame.started && !window.__obLan.channel', timeout=10000)
    host.wait_for_function('!window.__obLanGame.started && !window.__obLan.channel', timeout=25000)


def credit_host_hit(host):
    # Enter after the host raycast to keep the scoring/respawn fixture independent of spread and frame pacing.
    host.evaluate('''() => {
        const target = window.__obLan.guestActor;
        target.spawnProtectionT = 0;
        damageEnemy(target, 200, target.pos.clone().add(new THREE.Vector3(0, 1, 0)), false, false, 'bullet', player);
    }''')


if __name__ == '__main__':
    run()
