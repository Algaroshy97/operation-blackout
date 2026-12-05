#!/usr/bin/env node
// Operation Blackout — LAN host.
//
// Serves the built single-file game over the local network and relays
// WebSocket frames between the host's browser tab (slot 0) and guests.
// Node standard library only: no npm install, no CDN, no internet.
//
// The host tab stays authoritative for the match; this process only moves
// bytes and tracks who is connected.

import { createServer } from 'node:http';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 1 << 20; // 1 MiB per frame
const LOBBY_LEASE_MS = 12000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
};

export function parseArgs(argv) {
  const out = { port: 8787, host: '0.0.0.0', max: 4, game: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--port') out.port = Number(argv[++i]);
    else if (a === '--host') out.host = argv[++i];
    else if (a === '--max') out.max = Number(argv[++i]);
    else if (a === '--game') out.game = argv[++i];
  }
  if (!Number.isInteger(out.port) || out.port < 1 || out.port > 65535) throw new Error('bad --port');
  if (!Number.isInteger(out.max) || out.max < 2 || out.max > 8) throw new Error('bad --max (2..8)');
  return out;
}

export function encodeFrame(payload, opcode = 0x1) {
  const body = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
  const len = body.length;
  let head;
  if (len < 126) {
    head = Buffer.alloc(2);
    head[1] = len;
  } else if (len < 65536) {
    head = Buffer.alloc(4);
    head[1] = 126;
    head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(10);
    head[1] = 127;
    head.writeUInt32BE(0, 2);
    head.writeUInt32BE(len, 6);
  }
  head[0] = 0x80 | opcode;
  return Buffer.concat([head, body]);
}

// Pulls complete frames out of a socket buffer. Returns [frames, rest].
export function decodeFrames(buf, limit = MAX_PAYLOAD) {
  const frames = [];
  let off = 0;
  while (buf.length - off >= 2) {
    const b0 = buf[off];
    const b1 = buf[off + 1];
    const fin = (b0 & 0x80) !== 0;
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let p = off + 2;
    if (len === 126) {
      if (buf.length - p < 2) break;
      len = buf.readUInt16BE(p);
      p += 2;
    } else if (len === 127) {
      if (buf.length - p < 8) break;
      const hi = buf.readUInt32BE(p);
      const lo = buf.readUInt32BE(p + 4);
      if (hi !== 0) throw new Error('frame too large');
      len = lo;
      p += 8;
    }
    if (len > limit) throw new Error('frame too large');
    let mask;
    if (masked) {
      if (buf.length - p < 4) break;
      mask = buf.subarray(p, p + 4);
      p += 4;
    }
    if (buf.length - p < len) break;
    const payload = Buffer.from(buf.subarray(p, p + len));
    if (masked) for (let i = 0; i < payload.length; i++) payload[i] ^= mask[i & 3];
    frames.push({ fin, opcode, payload });
    off = p + len;
  }
  return [frames, buf.subarray(off)];
}

function handshakeAccept(key) {
  return createHash('sha1').update(key + GUID).digest('base64');
}

export function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

export async function startServer({ port, host, max, game, lobbyNow = () => performance.now() }) {
  const peers = new Map(); // slot -> { socket, buf, fragments, alive }
  const nearby = new Set(), rooms = new Map(), guesses = new Map();
  const dist = path.join(ROOT, 'dist');
  const gameName = '/Operation Blackout.html';
  const gamePath = game ? path.resolve(game) : path.join(dist, gameName);
  const opening = () => {
    const host = peers.get(0);
    return peers.size === 1 && host?.socket.writable && !host.socket.destroyed &&
      host.opening?.until > lobbyNow() ? host.opening.id : null;
  };

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://lan');
      if (url.pathname === '/lan-lobby' && req.method === 'GET') {
        const id = opening();
        res.writeHead(200, { 'content-type': MIME['.json'], 'cache-control': 'no-store' });
        res.end(JSON.stringify({ type: 'lobby', hosts: id ? [{ id }] : [] }));
        return;
      }
      let rel = decodeURIComponent(url.pathname);
      if (rel === '/' || rel === '') rel = gameName;
      const isGame = rel === gameName;
      if (game && !isGame) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
        return;
      }
      const file = isGame ? gamePath : path.resolve(dist, '.' + rel);
      if (!isGame && !file.startsWith(dist + path.sep)) {
        res.writeHead(403).end('forbidden');
        return;
      }
      const st = await stat(file).catch(() => null);
      if (!st || !st.isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
        return;
      }
      const body = req.method === 'HEAD' ? null : await readFile(file);
      res.writeHead(200, {
        'content-type': isGame ? MIME['.html'] : (MIME[path.extname(file)] || 'application/octet-stream'),
        'content-length': body ? body.length : st.size,
        'x-ob-nearby': 'rooms-1',
        'x-ob-lobby': '1',
        'cache-control': 'no-store',
      });
      res.end(body);
    } catch (err) {
      res.writeHead(500, { 'content-type': 'text/plain' }).end('error: ' + err.message);
    }
  });

  const send = (slot, text) => {
    const p = peers.get(slot);
    if (p && !p.socket.destroyed) p.socket.write(encodeFrame(text));
  };

  const dropPeer = (slot, reason) => {
    const p = peers.get(slot);
    if (!p) return;
    peers.delete(slot);
    if (slot !== 0) send(0, JSON.stringify({ relay: true, from: slot, msg: JSON.stringify({ type: 'peer', kind: 'leave', slot, reason }) }));
  };

  server.on('upgrade', (req, socket, head) => {
    const key = req.headers['sec-websocket-key'];
    if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket') {
      socket.destroy();
      return;
    }
    let url;
    try { url = new URL(req.url, 'http://lan'); }
    catch { socket.destroy(); return; }
    const signal = url.pathname === '/nearby';
    const origin = req.headers.origin;
    const originAllowed = !origin || origin === 'http://' + req.headers.host || origin === 'https://' + req.headers.host;
    const openId = opening();
    if (url.searchParams.has('lobby') && (url.pathname !== '/ws' || url.searchParams.get('slot') !== '1' ||
        !openId || url.searchParams.get('lobby') !== openId || !originAllowed)) {
      socket.end('HTTP/1.1 409 Conflict\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
      return;
    }
    if (signal && (nearby.size >= max * 2 || !originAllowed)) {
      socket.destroy();
      return;
    }
    const free = () => {
      for (let s = 1; s < max; s++) if (!peers.has(s)) return s;
      return -1;
    };
    const wanted = Number(url.searchParams.get('slot'));
    const assign = signal ? null : wanted === 0 && !peers.has(0) ? 0 : free();
    if (assign === -1) {
      socket.write('HTTP/1.1 503 Service Unavailable\r\nSec-WebSocket-Version: 13\r\nContent-Length: 0\r\n\r\n');
      socket.destroy();
      return;
    }

    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
      'Sec-WebSocket-Accept: ' + handshakeAccept(key) + '\r\n\r\n'
    );
    socket.setNoDelay(true);

    const peer = { socket, originAllowed, ip: socket.remoteAddress, buf: Buffer.alloc(0), fragments: [], fragmentSize: 0 };
    const drop = reason => {
      if (!signal) {
        if (peers.get(assign) === peer) dropPeer(assign, reason);
      } else if (nearby.delete(peer)) {
        clearTimeout(peer.timer);
        const room = peer.room;
        if (room?.host === peer && rooms.get(room.code) === room) {
          rooms.delete(room.code);
          if (room.guest) signalSend(room.guest, { error: true });
        } else if (room?.guest === peer) room.guest = null;
      }
    };
    if (signal) {
      nearby.add(peer);
      peer.timer = setTimeout(() => socket.destroy(), 100000);
    } else {
      peers.set(assign, peer);
      if (assign !== 0 && peers.has(0)) peers.get(0).opening = null;
      send(assign, JSON.stringify({ type: 'welcome', slot: assign, max, peers: [...peers.keys()].sort(), lobby: 1 }));
      if (assign !== 0) send(0, JSON.stringify({ relay: true, from: assign, msg: JSON.stringify({ type: 'peer', kind: 'join', slot: assign }) }));
    }
    const route = body => {
      if (signal) signalRoute(peer, body);
      else if (peers.get(assign) === peer) relay(assign, body.toString('utf8'));
    };
    const read = (chunk) => {
      peer.buf = peer.buf.length ? Buffer.concat([peer.buf, chunk]) : chunk;
      let frames;
      try {
        [frames, peer.buf] = decodeFrames(peer.buf, signal ? 12400 : MAX_PAYLOAD);
      } catch (err) {
        drop('protocol: ' + err.message);
        socket.destroy();
        return;
      }
      for (const f of frames) {
        if (f.opcode === 0x8) {
          if (signal) signalWrite(peer, Buffer.alloc(0), 0x8);
          else try { socket.write(encodeFrame(Buffer.alloc(0), 0x8)); } catch { /* closing */ }
          drop('close');
          socket.end();
          return;
        }
        if (f.opcode === 0x9) {
          if (signal) {
            if (!f.fin || f.payload.length > 125) { socket.destroy(); return; }
            if (!signalWrite(peer, f.payload, 0xa)) return;
          } else socket.write(encodeFrame(f.payload, 0xa));
          continue;
        }
        if (f.opcode === 0xa) continue;
        if (f.opcode === 0x0) {
          peer.fragmentSize += f.payload.length;
          if (signal && (!peer.fragments.length || peer.fragments.length >= 32)) { socket.destroy(); return; }
          if (peer.fragmentSize > (signal ? 12400 : MAX_PAYLOAD)) { socket.destroy(); return; }
          peer.fragments.push(f.payload);
          if (!f.fin) continue;
          const whole = Buffer.concat(peer.fragments);
          peer.fragments = [];
          peer.fragmentSize = 0;
          route(whole);
          continue;
        }
        if (f.opcode === 0x1 || f.opcode === 0x2) {
          if (signal && peer.fragments.length) { socket.destroy(); return; }
          if (!f.fin) { peer.fragments = [f.payload]; peer.fragmentSize = f.payload.length; continue; }
          route(f.payload);
        }
      }
    };
    socket.on('data', read);
    socket.on('error', () => { drop('error'); socket.destroy(); });
    // Upgraded HTTP sockets default to allowHalfOpen, so a peer FIN shows up as
    // 'end' only; 'close' would never fire and the slot would leak forever.
    socket.on('end', () => { drop('close'); socket.end(); });
    socket.on('close', () => drop('close'));
    if (head.length) read(head);
  });

  function signalSend(peer, msg) {
    return signalWrite(peer, JSON.stringify(msg), 0x1);
  }

  function signalWrite(peer, payload, opcode) {
    if (peer.socket.destroyed || !peer.socket.writable) return false;
    const frame = encodeFrame(payload, opcode);
    if (peer.socket.writableLength + frame.length > 32768) { peer.socket.destroy(); return false; }
    peer.socket.write(frame);
    return true;
  }

  function signalGuess(ip) {
    const now = Date.now();
    for (const [key, row] of guesses) if (row.until <= now) guesses.delete(key);
    let row = guesses.get(ip);
    if (!row && guesses.size < 256) guesses.set(ip, row = { until: now + 30000, count: 0 });
    return !!row && ++row.count <= 8;
  }

  function signalRoute(peer, body) {
    if (body.length > 12400) { peer.socket.destroy(); return; }
    let msg;
    try { msg = JSON.parse(body.toString('utf8')); } catch { return; }
    const valid = (code, kind) => typeof code === 'string' && code.length <= 12288 &&
      code.startsWith('OB') && code[3] === kind && code[4] === '.';
    if (!peer.room && msg?.type === 'host' && valid(msg.offer, 'I')) {
      let code;
      do { code = String(randomInt(10000)).padStart(4, '0'); } while (rooms.has(code));
      const room = { code, host: peer, offer: msg.offer, guest: null };
      peer.room = room;
      rooms.set(code, room);
      signalSend(peer, { room: code });
    } else if (!peer.room && msg?.type === 'join') {
      if (!signalGuess(peer.ip)) { peer.socket.destroy(); return; }
      const room = rooms.get(msg.room);
      if (!room || room.guest) { signalSend(peer, { error: true }); return; }
      peer.room = room;
      room.guest = peer;
      signalSend(peer, { offer: room.offer });
    } else if (peer.room?.guest === peer && msg?.type === 'answer') {
      const room = peer.room;
      if (rooms.get(room.code) !== room || !valid(msg.answer, 'R') ||
          !signalSend(room.host, { answer: msg.answer })) { signalSend(peer, { error: true }); return; }
      rooms.delete(room.code);
      signalSend(peer, { accepted: true });
    }
  }

  function relay(slot, text) {
    if (text.length > MAX_PAYLOAD) return;
    let to = null;
    try {
      const parsed = JSON.parse(text);
      if (slot === 0 && (parsed?.type === 'lobby-open' || parsed?.type === 'lobby-close')) {
        const host = peers.get(0);
        if (!host.originAllowed) return;
        if (parsed.type === 'lobby-close') host.opening = null;
        else if (peers.size === 1) {
          const now = lobbyNow();
          const id = host.opening?.until > now ? host.opening.id : randomUUID();
          host.opening = { id, until: now + LOBBY_LEASE_MS };
        }
        return;
      }
      if (typeof parsed?.to === 'number') to = parsed.to;
    } catch { /* not JSON: pass through untagged */ }
    if (slot !== 0) {
      send(0, JSON.stringify({ from: slot, msg: text }));
      return;
    }
    const targets = to === null ? [...peers.keys()].filter((s) => s !== 0) : [to];
    for (const target of targets) send(target, JSON.stringify({ msg: text }));
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });

  return {
    server,
    port: server.address().port,
    peers,
    close: () => new Promise((r) => {
      for (const p of peers.values()) p.socket.destroy();
      for (const p of nearby) p.socket.destroy();
      server.close(() => r());
    }),
    gamePath,
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const args = parseArgs(process.argv.slice(2));
  const srv = await startServer(args);
  const addrs = lanAddresses();
  console.log('Operation Blackout LAN host');
  console.log('  game file : ' + srv.gamePath);
  console.log('  host tab  : http://localhost:' + srv.port + '/?lan=host');
  for (const a of addrs) console.log('  guest url : http://' + a + ':' + srv.port + '/?lan=join');
  console.log('  slots     : 1 host + ' + (args.max - 1) + ' guests');
  console.log('Ctrl+C to stop.');
}
