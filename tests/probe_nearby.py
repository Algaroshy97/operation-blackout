"""Generated PWA: pair with real WebRTC after the HTTPS-equivalent origin stops."""
import functools
import os
import json
import http.server
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

from probe_lan_duel import CHROME_ARGS, assert_rematch, free_port, stage_faceoff, start_relay

ROOT = Path(__file__).resolve().parents[1]


def run():
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=os.environ.get("OB_NEARBY_PWA_DIR", ROOT / "dist/pwa"))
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
            context.add_init_script("sessionStorage.rematchLoads = Number(sessionStorage.rematchLoads || 0) + 1")
        if os.environ.get('OB_NEARBY_MEASURE_ONLY') != '1':
            exercise_rooms(contexts)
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
            response = page.goto(url + ('#nearbyDiagnostics=1' if os.environ.get('OB_NEARBY_MEASURE_ONLY') == '1' else ''), timeout=90000)
            assert response.ok and response.from_service_worker
            print('Cached document loaded')
            page.wait_for_function("!document.querySelector('#btn-start').classList.contains('disabled')", timeout=120000)
            assert page.locator('#btn-nearby').count(), 'Nearby 1v1 is missing from the offline build'
            page.locator('#btn-nearby').click()
            assert not page.evaluate('window.__obLanGame.started')
            print('Nearby lobby opened')
        pair(host, guest, qr_reply=False)
        if os.environ.get('OB_NEARBY_MEASURE_ONLY') == '1':
            stage_faceoff(host, guest)
            measure_pair(host, guest)
        else:
            for page, actor in zip(pages, ('LAN.guestActor', 'LAN.hostAvatar')):
                assert_minimap(page, actor)
            exercise_duel(host, guest, 'host')
            for page in pages:
                if not page.locator('#nearby-screen').is_visible():
                    page.locator('#btn-nearby').click()
            pair(host, guest, qr_reply=True)
            exercise_duel(host, guest, 'guest', finish_on_timer=True)
        assert not errors, errors
        assert not outbound, outbound
        print('PASS: fresh offline pages, QR and pasted invites/replies, direct host candidates')


def exercise_rooms(contexts):
    port = free_port()
    relay = start_relay(port)
    errors = []
    host, guest = pages = [context.new_page() for context in contexts]
    try:
        for page in pages:
            page.on('pageerror', lambda err: errors.append(str(err)))
            page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
            page.goto(f'http://127.0.0.1:{port}/', timeout=90000)
            page.wait_for_function("!document.querySelector('#btn-start').classList.contains('disabled')", timeout=120000)
            page.click('#btn-nearby')
        guest.click('#nearby-join')
        guest.fill('#nearby-in', '0000')
        guest.get_by_text('Room unavailable.', exact=False).wait_for()
        for use_qr in (False, True):
            host.click('#nearby-host')
            host.wait_for_function(r"/^\d{4}$/.test(document.querySelector('#nearby-out').value)")
            if use_qr:
                scan_code(host, guest)
            else:
                guest.fill('#nearby-in', host.input_value('#nearby-out'))
            deploy_pair(host, guest)
            for page in pages:
                assert page.evaluate('nearbySession.signalWs === null && LAN.ws === null')
            for page in pages:
                page.evaluate('nearbyQuitMatch()')
                if not page.locator('#nearby-screen').is_visible():
                    page.click('#btn-nearby')
            guest.click('#nearby-join')

        host.click('#nearby-host')
        host.locator('#nearby-manual').wait_for()
        relay.terminate()
        relay.wait(timeout=10)
        host.get_by_text('Show your offline invite.', exact=False).wait_for()
        assert host.input_value('#nearby-out').startswith('OB3I.')
        host.click('#nearby-legacy')
        host.wait_for_function("document.querySelector('#nearby-out').value.startsWith('OB1I.')")
        exchange(host, guest)
        guest.get_by_text('Show this reply', exact=False).wait_for()
        assert guest.input_value('#nearby-out').startswith('OB1R.')
        assert not guest.locator('#nearby-receive').is_visible()
        exchange(guest, host)
        deploy_pair(host, guest)
        assert not errors, errors
        print('PASS: room entry, room QR, unavailable room recovery and direct offline duel after relay loss', flush=True)
    finally:
        for page in pages:
            page.close()
        if relay.poll() is None:
            relay.terminate()
            relay.wait(timeout=10)


def pair(host, guest, qr_reply):
    host.click('#nearby-host')
    guest.click('#nearby-join')
    if qr_reply:
        exchange(host, guest)
        scan_code(guest, host)
    else:
        scan_code(host, guest)
        exchange(guest, host)
    deploy_pair(host, guest)


def deploy_pair(host, guest):
    for page in (host, guest):
        page.click('#nearby-deploy', timeout=40000)
    for page in (host, guest):
        page.wait_for_function('LAN.connected && started', timeout=40000)
        assert page.evaluate('getActiveMap().id') == 'yard'
        selected = page.evaluate("""async () => {
            const pc = nearbySession.pc;
            const stats = await pc.getStats();
            const transport = [...stats.values()].find(s => s.selectedCandidatePairId);
            const pair = stats.get(transport?.selectedCandidatePairId);
            return [pc.getConfiguration().iceServers.length, ...[pair?.localCandidateId, pair?.remoteCandidateId]
              .map(id => stats.get(id)?.candidateType)];
        }""")
        assert selected == [0, 'host', 'host'], selected
    host.wait_for_function('!!LAN.guestActor', timeout=20000)
    guest.wait_for_function('!!LAN.hostAvatar && LAN.tick > 1', timeout=20000)
    print('Paired and deployed into Loading Yard')


def measure_pair(host, guest):
    for page in (host, guest):
        page.evaluate("""() => {
            const ext = renderer.getContext().getExtension('WEBGL_debug_renderer_info');
            const samples = window.pairSamples = {
                frames: [], arrivals: [], rtt: [], jitter: [], stateAge: [], buffered: [],
                controls: [], remoteStepM: [], predictionErrorM: [], correctionCount: [],
                damageAge: [], shotAge: [],
                dpr: renderer.getPixelRatio(), viewport: [innerWidth, innerHeight],
                quality: getSetting('quality'), fpsCap: getSetting('fpsCap'),
                driver: ext && renderer.getContext().getParameter(ext.UNMASKED_RENDERER_WEBGL)
            };
            let stop = 0, offset = null, previousRtt = null, controlAt = null;
            let localHp = player.health;
            window.addEventListener('keydown', () => {
                if (performance.now() < stop && controlAt === null) controlAt = performance.now();
            }, {capture:true});
            const control = LAN.channel;
            const state = LAN.stateChannel || control;
            const orig = lanSend;
            lanSend = obj => {
                if (performance.now() < stop && ['state', 'input', 'shot'].includes(obj.type)) {
                    samples.buffered.push(state.bufferedAmount);
                    obj.probeSentAt = performance.now();
                }
                return orig(obj);
            };
            const receive = event => {
                const msg = JSON.parse(event.data), now = performance.now();
                if (msg.type === 'probe-ping') {
                    control.send(JSON.stringify({type:'probe-pong', ping:msg.ping, remote:now}));
                } else if (now < stop && msg.type === 'probe-pong') {
                    const rtt = now - msg.ping;
                    samples.rtt.push(rtt);
                    if (previousRtt !== null) samples.jitter.push(Math.abs(rtt - previousRtt));
                    previousRtt = rtt;
                    offset = msg.remote - (now + msg.ping) / 2;
                } else if (now < stop && Number.isFinite(msg.probeSentAt)) {
                    samples.arrivals.push(now);
                    if (offset === null) return;
                    const age = Math.max(0, now + offset - msg.probeSentAt);
                    if (msg.type === 'shot') {
                        samples.shotAge.push(age);
                    } else {
                        samples.stateAge.push(age);
                        const self = msg.actors?.find(a => a.slot === LAN.slot);
                        if (self && self.hp < localHp) samples.damageAge.push(age);
                        if (self) {
                            samples.predictionErrorM.push(Math.hypot(self.x - player.pos.x, self.z - player.pos.z));
                            localHp = self.hp;
                        }
                    }
                }
            };
            for (const ch of new Set([control, state])) ch.addEventListener('message', receive);
            window.startPairMeasurement = () => {
                stop = performance.now() + 8000;
                let prev = frame.lastRenderNow;
                const opponent = LAN.role === 'host' ? LAN.guestActor : LAN.hostAvatar;
                const previous = opponent.pos.clone();
                function sample() {
                    const t = frame.lastRenderNow;
                    if (t !== prev) {
                        samples.frames.push(t - prev);
                        prev = t;
                        samples.remoteStepM.push(previous.distanceTo(opponent.pos));
                        previous.copy(opponent.pos);
                        samples.correctionCount.push(LAN.corrections);
                        if (controlAt !== null) {
                            samples.controls.push(performance.now() - controlAt);
                            controlAt = null;
                        }
                    }
                    if (performance.now() < stop) requestAnimationFrame(sample);
                }
                function ping() {
                    if (performance.now() >= stop) return;
                    control.send(JSON.stringify({type:'probe-ping', ping:performance.now()}));
                    setTimeout(ping, 500);
                }
                requestAnimationFrame(sample);
                ping();
            };
        }""")
    for page in (host, guest):
        page.evaluate('window.startPairMeasurement()')
    for page in (host, guest):
        page.keyboard.down('a')
        page.wait_for_timeout(300)
        page.keyboard.up('a')
        page.keyboard.down('d')
        page.wait_for_timeout(300)
        page.keyboard.up('d')
    stage_faceoff(host, guest)
    fire_at_opponent(host, 'LAN.guestActor')
    fire_at_opponent(guest, 'LAN.hostAvatar')
    host.wait_for_timeout(8000)
    for role, page in zip(('host', 'guest'), (host, guest)):
        print('Matched faceoff samples', role, json.dumps(page.evaluate('window.pairSamples')))
        print('Native diagnostics', role, json.dumps(page.evaluate('LAN.metrics ?? null')))


def assert_minimap(page, actor):
    same = page.evaluate("""actor => {
        const target = eval(actor);
        const originalPos = target.pos.clone();
        target.pos.copy(player.pos).add(new THREE.Vector3(2,0,0));
        drawMinimap();
        const first = mmCtx.getImageData(0, 0, 150, 150).data;
        target.dead = true;
        try {
            drawMinimap();
            const second = mmCtx.getImageData(0, 0, 150, 150).data;
            return first.every((value, index) => value === second[index]);
        } finally { target.dead = false; target.pos.copy(originalPos); }
    }""", actor)
    assert same, f'{actor} leaks onto the Nearby minimap'


def scan_code(sender, receiver):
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
            const track = stream.getVideoTracks()[0];
            window.probeCameraTrack = track;
            const paint = () => {
                if (track.readyState !== 'live') return;
                ctx.drawImage(image, 0, 0, 640, 640);
                requestAnimationFrame(paint);
            };
            requestAnimationFrame(paint);
            return stream;
        };
    }''', png)
    receiver.click('#nearby-scan')
    receiver.wait_for_function("window.probeCameraTrack?.readyState === 'ended'", timeout=20000)


def exchange(sender, receiver):
    sender.wait_for_function("document.querySelector('#nearby-out').value.length > 100", timeout=20000)
    receiver.locator('#nearby-in').evaluate('''(field, code) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData('text/plain', code);
        field.dispatchEvent(new ClipboardEvent('paste', {clipboardData, bubbles: true, cancelable: true}));
    }''', sender.input_value('#nearby-out'))


def fire_until(shooter, target, avatar, predicate):
    # Reaim each round so normal recoil, bloom and a slow software renderer don't
    # drive the probe off target. fireShot still runs the production traces.
    for _ in range(20):
        if target.evaluate(predicate):
            return
        fire_at_opponent(shooter, avatar)
        shooter.wait_for_timeout(180)
    target.wait_for_function(predicate, timeout=5000)


def fire_at_opponent(shooter, avatar):
    shooter.evaluate("""avatar => {
            const opponent = eval(avatar);
            if (!opponent || opponent.dead || player.dead) return;
            const dx = opponent.pos.x - player.pos.x, dz = opponent.pos.z - player.pos.z;
            player.yaw = Math.atan2(-dx, -dz);
            player.pitch = Math.atan2(opponent.pos.y + 1.25 - player.pos.y, Math.hypot(dx, dz));
            camera.position.copy(player.pos);
            camera.rotation.set(player.pitch, player.yaw, 0, 'YXZ');
            camera.updateMatrixWorld(true);
            fireShot(false);
        }""", avatar)


def wait_for_rig(page, actor):
    page.wait_for_function("""name => {
        const a = eval(name);
        if (!a || a.dead || !enemies.includes(a) || a.parts.group.parent !== scene ||
            !a.parts.group.visible || a.hitBody.userData.enemyRef !== a) return false;
        const yaw = a.yaw + (a.parts.soldier ? Math.PI : 0);
        return Math.abs(a.parts.group.rotation.y - yaw) < 0.001 &&
            !ragdolls.some(r => r.en === a || r.sd?.en === a);
    }""", arg=actor, timeout=30000)


def exercise_duel(host, guest, winner, finish_on_timer=False):
    stage_faceoff(host, guest)
    before = host.evaluate('LAN.guestActor.pos.z')
    guest.evaluate('player.yaw = 0')
    guest.keyboard.down('w')
    try:
        host.wait_for_function('z => Math.abs(LAN.guestActor.pos.z - z) > .5', arg=before, timeout=15000)
    finally:
        guest.keyboard.up('w')
    print('Guest movement reached the host')
    stage_faceoff(host, guest)
    fire_until(guest, host, 'LAN.hostAvatar', 'player.dead && LAN.guestActor.kills === 1')
    guest.wait_for_function('LAN.hostAvatar.dead && player.kills === 1', timeout=15000)
    host.wait_for_function('!player.dead && player.health === 100', timeout=45000)
    wait_for_rig(guest, 'LAN.hostAvatar')
    print('Guest scored through the host damage path and the host rig returned')

    stage_faceoff(host, guest)
    fire_until(host, host, 'LAN.guestActor', 'LAN.guestActor.dead && player.kills === 1')
    guest.wait_for_function('player.dead && LAN.hostAvatar.kills === 1', timeout=15000)
    host.wait_for_function('!LAN.guestActor.dead && LAN.guestActor.health === 100', timeout=45000)
    guest.wait_for_function('!player.dead && player.health === 100', timeout=45000)
    wait_for_rig(host, 'LAN.guestActor')
    print('Host scored through the real rig and the guest rig returned')
    for page in (host, guest):
        assert page.locator('#match-score-friendly').inner_text() == 'YOU 1'
        assert page.locator('#match-score-enemy').inner_text() == 'OPPONENT 1'

    stage_faceoff(host, guest)
    # Shorten the cap without fabricating kills. The winning shot must land on
    # the body whose respawn and hit ownership were verified above.
    if not finish_on_timer:
        host.evaluate('''() => {
          LAN.deadline = performance.now() + 300000;
          LAN.target = getActiveMode().targetScore = 2;
        }''')
        guest.wait_for_function('getActiveMode().timeLeft <= 300', timeout=15000)
    if winner == 'host':
        fire_until(host, host, 'LAN.guestActor', 'player.kills === 2')
    else:
        fire_until(guest, host, 'LAN.hostAvatar', 'LAN.guestActor.kills === 2')
    if finish_on_timer:
        host.evaluate('LAN.deadline = performance.now()')
    guest.wait_for_function('winner => LAN.over && LAN.winner === winner', arg=winner, timeout=20000)
    for page, role in ((host, 'host'), (guest, 'guest')):
        won = winner == role
        assert page.locator('#lan-result-title').inner_text() == ('VICTORY' if won else 'DEFEAT')
        assert page.locator('#lan-result-score').inner_text() == ('YOU 2 · 1 OPPONENT' if won else 'YOU 1 · 2 OPPONENT')
    if finish_on_timer:
        for page in (host, guest):
            assert page.evaluate('getActiveMode().timeLeft') == 0
        guest.locator('#btn-lan-quit-result').click()
    else:
        assert_rematch(host, guest, nearby=True)
        # Settle round two as well: the new final snapshot must not be suppressed.
        host.evaluate('LAN.deadline = performance.now()')
        guest.wait_for_function("LAN.over && LAN.winner === 'draw'", timeout=20000)
        guest.locator('#btn-lan-quit-result').click()
    guest.wait_for_function('!started && !LAN.channel', timeout=10000)
    host.wait_for_function('!started && !LAN.channel', timeout=25000)


if __name__ == '__main__':
    run()
