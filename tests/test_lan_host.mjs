// Protocol and relay tests for the LAN host. Node standard library only.
// Run: node --test tests/test_lan_host.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, writeFile, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { startServer, decodeFrames, encodeFrame, parseArgs } from '../tools/lan-host.mjs';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function maskedFrame(text) {
  const body = Buffer.from(text, 'utf8');
  const mask = randomBytes(4);
  const len = body.length;
  let head;
  if (len < 126) { head = Buffer.alloc(2); head[1] = 0x80 | len; }
  else { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(len, 2); }
  head[0] = 0x81;
  const out = Buffer.alloc(len);
  for (let i = 0; i < len; i++) out[i] = body[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, out]);
}

class Client {
  constructor(socket) { this.socket = socket; this.buf = Buffer.alloc(0); this.texts = []; this.closed = false; }
  static connect(port, slot, target = `/ws?slot=${slot}`, origin) {
    return new Promise((resolve, reject) => {
      const key = randomBytes(16).toString('base64');
      const socket = net.connect(port, '127.0.0.1', () => {
        socket.write(
          `GET ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n` +
          `Connection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n` +
          `${origin ? `Origin: ${origin}\r\n` : ''}\r\n`
        );
      });
      let raw = Buffer.alloc(0);
      let done = false;
      const onData = (chunk) => {
        raw = Buffer.concat([raw, chunk]);
        const idx = raw.indexOf('\r\n\r\n');
        if (idx === -1) return;
        const head = raw.subarray(0, idx).toString();
        const rest = raw.subarray(idx + 4);
        if (!done) {
          done = true;
          socket.off('data', onData);
          if (!/^HTTP\/1\.1 101/.test(head)) { reject(new Error('handshake failed: ' + head.split('\r\n')[0])); socket.destroy(); return; }
          const expected = createHash('sha1').update(key + GUID).digest('base64');
          if (!head.includes(expected)) { reject(new Error('bad accept key')); socket.destroy(); return; }
          const c = new Client(socket);
          if (rest.length) c._push(rest);
          resolve(c);
        }
      };
      socket.on('data', onData);
      socket.on('error', reject);
      socket.on('close', () => { if (!done) reject(new Error('handshake closed')); });
    });
  }
  _push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const [frames, rest] = decodeFrames(this.buf);
    this.buf = rest;
    for (const f of frames) {
      if (f.opcode === 0x1) this.texts.push(f.payload.toString('utf8'));
      if (f.opcode === 0x8) this.closed = true;
    }
  }
  start() { this.socket.on('data', (c) => this._push(c)); return this; }
  send(text) { this.socket.write(maskedFrame(text)); }
  async next(timeout = 1500) {
    const started = Date.now();
    while (!this.texts.length) {
      if (Date.now() - started > timeout) throw new Error('timeout waiting for frame');
      await new Promise((r) => setTimeout(r, 15));
    }
    return JSON.parse(this.texts.shift());
  }
  async drain(ms = 250) {
    const out = [];
    const until = Date.now() + ms;
    while (Date.now() < until) {
      while (this.texts.length) out.push(JSON.parse(this.texts.shift()));
      await new Promise((r) => setTimeout(r, 15));
    }
    return out;
  }
  end() { this.socket.destroy(); }
}

async function withServer(max, fn) {
  const proc = await startServer({ port: 0, host: '127.0.0.1', max });
  try { await fn(proc); } finally { await proc.close(); }
}

test('LAN lobby lists only a waiting host and atomically claims the advertised opening', async () => {
  await withServer(4, async ({ port }) => {
    const list = async () => {
      const res = await fetch(`http://127.0.0.1:${port}/lan-lobby`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const msg = await res.json();
      assert.equal(msg.type, 'lobby');
      return msg.hosts;
    };
    const open = async slot => (await Client.connect(port, slot)).start();
    const join = async id => (await Client.connect(port, 1, `/ws?slot=1&lobby=${id}`)).start();
    assert.deepEqual(await list(), []);
    const host = await open(0);
    assert.equal((await host.next()).slot, 0);
    assert.deepEqual(await list(), [], 'a socket alone is not a waiting host');
    const advertise = async previous => {
      host.send(JSON.stringify({ type: 'lobby-open' }));
      for (let i = 0; i < 30; i++) {
        const openings = await list();
        if (openings.length && openings[0].id !== previous) return openings;
        await new Promise(r => setTimeout(r, 15));
      }
      assert.fail('host did not advertise a new opening');
    };
    const [opening, ...other] = await advertise();
    assert.match(opening.id, /^[0-9a-f-]{36}$/);
    assert.deepEqual(other, []);
    assert.deepEqual(Object.keys(opening), ['id']);
    const claims = await Promise.allSettled([join(opening.id), join(opening.id)]);
    const accepted = claims.filter(c => c.status === 'fulfilled');
    assert.equal(accepted.length, 1);
    assert.match(claims.find(c => c.status === 'rejected').reason.message, /409/);
    const guest = accepted[0].value;
    assert.equal((await guest.next()).slot, 1);
    assert.equal(JSON.parse((await host.next()).msg).kind, 'join');
    assert.deepEqual(await list(), []);
    guest.end();
    assert.equal(JSON.parse((await host.next()).msg).kind, 'leave');
    assert.deepEqual(await list(), [], 'a finished host may not be waiting for another guest');
    const [second] = await advertise(opening.id);
    await assert.rejects(join(opening.id), /409|handshake closed/);
    host.send(JSON.stringify({ type: 'lobby-close' }));
    for (let i = 0; i < 30 && (await list()).length; i++) await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(await list(), [], 'finished duel explicitly withdraws its entry');
    await assert.rejects(join(second.id), /409/);
    const [third] = await advertise(second.id);
    host.end();
    for (let i = 0; i < 30 && (await list()).length; i++) await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(await list(), []);
    const replacement = await open(0);
    await replacement.next();
    await assert.rejects(join(third.id), /409|handshake closed/);
  });
});

for (const [label, origin, listed] of [
  ['cross-origin', 'https://elsewhere.invalid', false],
  ['same-origin', 'http://127.0.0.1', true],
  ['without Origin', undefined, true],
]) {
  test(`LAN lobby publication policy for legacy host ${label}`, async () => {
    await withServer(4, async ({ port }) => {
      const host = (await Client.connect(port, 0, '/ws?slot=0', origin)).start();
      const welcome = await host.next();
      assert.equal(welcome.type, 'welcome');
      assert.equal(welcome.slot, 0);
      host.send(JSON.stringify({ type: 'lobby-open' }));
      // Await a subsequent legacy frame so the lobby assertion cannot race the open.
      const barrier = JSON.stringify({ to: 0, type: 'test-barrier' });
      host.send(barrier);
      assert.deepEqual(await host.next(), { msg: barrier });
      const res = await fetch(`http://127.0.0.1:${port}/lan-lobby`);
      const { hosts } = await res.json();
      assert.equal(hosts.length, listed ? 1 : 0, `lobby listing for host ${label}`);
    });
  });
}

test('LAN lobby expires an unresponsive host even though its socket stays open', async () => {
  let now = 100;
  const relay = await startServer({ port: 0, host: '127.0.0.1', max: 4, lobbyNow: () => now });
  try {
    const host = (await Client.connect(relay.port, 0)).start();
    await host.next();
    const list = async () => (await (await fetch(`http://127.0.0.1:${relay.port}/lan-lobby`)).json()).hosts;
    host.send(JSON.stringify({ type: 'lobby-open' }));
    let entry;
    for (let i = 0; i < 30 && !entry; i++) {
      [entry] = await list();
      if (!entry) await new Promise(r => setTimeout(r, 15));
    }
    assert.ok(entry);
    now += 60000;
    assert.deepEqual(await list(), []);
    assert.equal(relay.peers.has(0), true, 'no TCP disconnect was required');
    await assert.rejects(Client.connect(relay.port, 1, `/ws?slot=1&lobby=${entry.id}`), /409/);
    host.send(JSON.stringify({ type: 'lobby-open' }));
    let renewed;
    for (let i = 0; i < 30 && !renewed; i++) {
      [renewed] = await list();
      if (!renewed) await new Promise(r => setTimeout(r, 15));
    }
    assert.ok(renewed);
    assert.notEqual(renewed.id, entry.id);
    await assert.rejects(Client.connect(relay.port, 1, `/ws?slot=1&lobby=${entry.id}`), /409/);
    const guest = (await Client.connect(relay.port, 1, `/ws?slot=1&lobby=${renewed.id}`)).start();
    assert.equal((await guest.next()).slot, 1);
  } finally { await relay.close(); }
});

test('Nearby rooms route one offer and answer between exactly two peers', async () => {
  await withServer(4, async ({ port }) => {
    const open = async () => (await Client.connect(port, null, '/nearby')).start();
    const host = await open(), guest = await open(), stranger = await open(), extra = await open();
    const offer = 'OB3I.b2ZmZXI', answer = 'OB3R.YW5zd2Vy';
    host.send(JSON.stringify({ type: 'host', offer }));
    stranger.send(JSON.stringify({ type: 'host', offer: offer + '2' }));
    const room = (await host.next()).room;
    assert.match(room, /^\d{4}$/);
    assert.notEqual(room, (await stranger.next()).room);
    guest.send(JSON.stringify({ type: 'join', room }));
    assert.deepEqual(await guest.next(), { offer });
    extra.send(JSON.stringify({ type: 'join', room }));
    assert.equal((await extra.next()).error, true);
    stranger.send(JSON.stringify({ type: 'answer', answer }));
    assert.deepEqual(await host.drain(), []);
    guest.send(JSON.stringify({ type: 'answer', answer }));
    assert.deepEqual(await host.next(), { answer });
    assert.deepEqual(await guest.next(), { accepted: true });
    assert.deepEqual(await stranger.drain(), []);
    extra.send(JSON.stringify({ type: 'join', room }));
    assert.equal((await extra.next()).error, true);
  });
});

test('Nearby rejects cross-origin clients and bounds guesses across reconnects', async () => {
  await withServer(4, async ({ port }) => {
    await assert.rejects(Client.connect(port, null, '/nearby', 'https://elsewhere.invalid'), /handshake closed/);
    const open = async () => (await Client.connect(port, null, '/nearby', 'http://127.0.0.1')).start();
    const host = await open(), guest = await open();
    host.send(JSON.stringify({ type: 'host', offer: 'OB3I.b2ZmZXI' }));
    const { room } = await host.next();
    const bad = room === '0000' ? '0001' : '0000';
    for (let i = 0; i < 8; i++) {
      guest.send(JSON.stringify({ type: 'join', room: bad }));
      assert.deepEqual(await guest.next(), { error: true });
    }
    guest.end();
    const retry = await open();
    const closed = once(retry.socket, 'close');
    retry.send(JSON.stringify({ type: 'join', room }));
    await closed;
  });
});

test('Nearby notifies a guest if its host abandons an unanswered room', async () => {
  await withServer(4, async ({ port }) => {
    const open = async () => (await Client.connect(port, null, '/nearby')).start();
    const host = await open(), guest = await open();
    const offer = 'OB3I.b2ZmZXI';
    host.send(JSON.stringify({ type: 'host', offer }));
    const { room } = await host.next();
    guest.send(JSON.stringify({ type: 'join', room }));
    assert.deepEqual(await guest.next(), { offer });
    host.end();
    assert.deepEqual(await guest.next(), { error: true });
    guest.send(JSON.stringify({ type: 'answer', answer: 'OB3R.YW5zd2Vy' }));
    assert.deepEqual(await guest.next(), { error: true });
  });
});

test('Nearby drops excessive empty fragments', async () => {
  await withServer(4, async ({ port }) => {
    const guest = (await Client.connect(port, null, '/nearby')).start();
    const closed = once(guest.socket, 'close');
    const first = maskedFrame('');
    first[0] = 1;
    const fragment = maskedFrame('');
    fragment[0] = 0;
    guest.socket.write(Buffer.concat([first, ...Array(32).fill(fragment)]));
    await closed;
  });
});

test('Nearby closes a peer rather than writing beyond the pending-byte ceiling', { timeout: 3000 }, async () => {
  await withServer(4, async ({ server, port }) => {
    for (const opcode of [0x1, 0x9]) {
      let socketWrites = 0;
      server.prependOnceListener('upgrade', (_req, socket) => {
        // Model a full TCP write queue without flooding a real socket.
        Object.defineProperty(socket, 'writableLength', { get: () => 32768 });
        const write = socket.write;
        socket.write = function (...args) { socketWrites++; return write.apply(this, args); };
      });
      const peer = (await Client.connect(port, null, '/nearby')).start();
      const closed = once(peer.socket, 'close');
      const frame = maskedFrame(JSON.stringify({ type: 'join', room: '0000' }));
      frame[0] = 0x80 | opcode;
      peer.socket.write(frame);
      await closed;
      assert.equal(socketWrites, 1, 'only the upgrade handshake can be written');
    }
  });
});

test('--game serves an external build at the bookmark and sees atomic build updates', async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'lan-game-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const game = path.join(dir, 'different build.html');
  const page = '<!doctype html><title>LAN fixture</title>';
  await writeFile(game, page);
  const args = parseArgs(['--host', '127.0.0.1', '--game', game]);
  const proc = await startServer({ ...args, port: 0 });
  try {
    const base = `http://127.0.0.1:${proc.port}`;
    const head = await fetch(base, { method: 'HEAD' });
    assert.equal(head.headers.get('x-ob-nearby'), 'rooms-1');
    assert.equal(await head.text(), '');
    for (const pathname of ['/?lan=host', '/Operation%20Blackout.html']) {
      const response = await fetch(base + pathname);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-type'), 'text/html; charset=utf-8');
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(await response.text(), page);
    }
    await rm(game);
    assert.equal((await fetch(base)).status, 404, 'do not fall back to the repo build');
    const next = path.join(dir, 'staged.html');
    await writeFile(next, page + ' new');
    await rename(next, game);
    assert.equal(await (await fetch(base)).text(), page + ' new');
  } finally {
    await proc.close();
  }
});

test('decodeFrames handles split and masked frames', () => {
  const frame = maskedFrame('{"a":1}');
  const [none, rest] = decodeFrames(frame.subarray(0, 4));
  assert.equal(none.length, 0);
  assert.equal(rest.length, 4);
  const [full, tail] = decodeFrames(frame);
  assert.equal(full.length, 1);
  assert.equal(full[0].payload.toString(), '{"a":1}');
  assert.equal(tail.length, 0);
});

test('encodeFrame length encodings round-trip', () => {
  for (const size of [3, 200, 70000]) {
    const text = 'x'.repeat(size);
    const [frames] = decodeFrames(encodeFrame(text));
    assert.equal(frames[0].payload.length, size);
  }
});

test('host claims slot 0 and guest gets slot 1 with join notice', async () => {
  await withServer(4, async ({ port }) => {
    const host = await Client.connect(port, 0).then((c) => c.start());
    const welcome = await host.next();
    assert.equal(welcome.type, 'welcome');
    assert.equal(welcome.slot, 0);

    const guest = await Client.connect(port, 1).then((c) => c.start());
    const gw = await guest.next();
    assert.equal(gw.slot, 1, 'guest must not take the host slot');

    const join = await host.next();
    assert.equal(join.relay, true);
    assert.equal(join.from, 1);
    assert.deepEqual(JSON.parse(join.msg), { type: 'peer', kind: 'join', slot: 1 });
    host.end(); guest.end();
  });
});

test('guest input reaches the host, host reply reaches the guest', async () => {
  await withServer(4, async ({ port }) => {
    const host = await Client.connect(port, 0).then((c) => c.start());
    await host.next();
    const guest = await Client.connect(port, 1).then((c) => c.start());
    await guest.next();
    await host.next();

    guest.send(JSON.stringify({ type: 'input', seq: 7, moveX: 1 }));
    const got = await host.next();
    assert.equal(got.relay, undefined);
    assert.equal(got.from, 1);
    assert.equal(JSON.parse(got.msg).seq, 7);

    host.send(JSON.stringify({ to: 1, type: 'state', tick: 42 }));
    const st = await guest.next();
    assert.equal(JSON.parse(st.msg).tick, 42);
    host.end(); guest.end();
  });
});

test('host broadcast reaches every guest', async () => {
  await withServer(4, async ({ port }) => {
    const host = await Client.connect(port, 0).then((c) => c.start());
    await host.next();
    const g1 = await Client.connect(port, 1).then((c) => c.start());
    const g2 = await Client.connect(port, 2).then((c) => c.start());
    await g1.drain(200); await g2.drain(200); await host.drain(200);
    host.send(JSON.stringify({ type: 'state', tick: 1 }));
    assert.equal(JSON.parse((await g1.next()).msg).tick, 1);
    assert.equal(JSON.parse((await g2.next()).msg).tick, 1);
    host.end(); g1.end(); g2.end();
  });
});

test('disconnect frees the slot and notifies the host', async () => {
  await withServer(2, async ({ port }) => {
    const host = await Client.connect(port, 0).then((c) => c.start());
    await host.next();
    const g1 = await Client.connect(port, 1).then((c) => c.start());
    await g1.next();
    await host.drain(200);
    g1.end();
    const leave = await host.next(2000);
    assert.equal(leave.relay, true);
    assert.equal(JSON.parse(leave.msg).kind, 'leave');

    const g2 = await Client.connect(port, 1).then((c) => c.start());
    assert.equal((await g2.next()).slot, 1);
    host.end(); g2.end();
  });
});

test('server refuses connections beyond the slot budget', async () => {
  await withServer(2, async ({ port }) => {
    const host = await Client.connect(port, 0).then((c) => c.start());
    await host.next();
    const g1 = await Client.connect(port, 1).then((c) => c.start());
    await g1.next();
    await assert.rejects(Client.connect(port, 2), /503/);
    host.end(); g1.end();
  });
});
