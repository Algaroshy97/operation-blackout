'use strict';
// Core rules: LAN duel arena and host-authoritative netcode.
// Part of the src/01_core.js suite; tests/test_core.js runs every file in tests/core/.
// Run alone: node --test tests/core/lan.test.js
const { test, assert, CORE } = require('./_shared');

test('rematch control is valid only for the finished round and recipient', () => {
  const request = {type: 'rematch', round: 0};
  const ack = {type: 'rematch-ok', round: 0};
  assert.equal(CORE.lanValidRematch(request, 'host', true, 0), true);
  assert.equal(CORE.lanValidRematch(ack, 'guest', true, 0), true);
  for (const [msg, role, over, round] of [
    [request, 'host', false, 0], [ack, 'guest', false, 0],
    [ack, 'host', true, 0], [request, 'guest', true, 0],
    [request, 'host', true, 1], [{type: 'rematch', round: '0'}, 'host', true, 0],
    [{type: 'rematch'}, 'host', true, 0], [null, 'host', true, 0]
  ]) assert.equal(CORE.lanValidRematch(msg, role, over, round), false);
});

// ---------------------------------------------------------------- Milestone 3: Map Registry
test('milestone 3: MAP_IDS, DEFAULT_MAP_ID, and getMapDef registry', () => {
  assert.ok(Array.isArray(CORE.MAP_IDS), 'CORE.MAP_IDS must be an array');
  assert.ok(CORE.MAP_IDS.includes('urban'), 'MAP_IDS must include urban');
  assert.ok(CORE.MAP_IDS.includes('snowy'), 'MAP_IDS must include snowy');
  assert.strictEqual(CORE.DEFAULT_MAP_ID, 'urban');

  const urban = CORE.getMapDef('urban');
  assert.ok(urban, 'urban map definition must exist');
  assert.strictEqual(urban.id, 'urban');
  assert.ok(urban.name, 'urban map must have a name');
  assert.ok(Array.isArray(urban.spawnPoints) && urban.spawnPoints.length >= 12, 'urban map must define at least 12 spawn points');
  assert.ok(Array.isArray(urban.stationLayout) && urban.stationLayout.length >= 15, 'urban map must define station layout');
  assert.ok(Array.isArray(urban.dominationFlags) && urban.dominationFlags.length === 3, 'urban map must define 3 domination flags');
  assert.ok(Array.isArray(urban.colliders) && urban.colliders.length > 20, 'urban map must define colliders');

  const snowy = CORE.getMapDef('snowy');
  assert.ok(snowy, 'snowy map definition must exist');
  assert.strictEqual(snowy.id, 'snowy');
  assert.ok(snowy.name, 'snowy map must have a name');
  assert.ok(Array.isArray(snowy.spawnPoints) && snowy.spawnPoints.length >= 12, 'snowy map must define at least 12 spawn points');
  assert.ok(Array.isArray(snowy.stationLayout) && snowy.stationLayout.length >= 15, 'snowy map must define station layout');
  assert.ok(Array.isArray(snowy.dominationFlags) && snowy.dominationFlags.length === 3, 'snowy map must define 3 domination flags');
  assert.ok(Array.isArray(snowy.colliders) && snowy.colliders.length > 20, 'snowy map must define colliders');

  // Fallback / sanitization
  assert.strictEqual(CORE.sanitizeMapId('urban'), 'urban');
  assert.strictEqual(CORE.sanitizeMapId('snowy'), 'snowy');
  assert.strictEqual(CORE.sanitizeMapId('nonexistent'), 'urban');
  assert.strictEqual(CORE.sanitizeMapId(undefined), 'urban');
  assert.strictEqual(CORE.getMapDef('unknown').id, 'urban');
});


test('milestone 3: MAP_DEFS includes icy blue sky preset and low sun lighting for Snowy Compound', () => {
  const urbanSky = CORE.getMapDef('urban').sky;
  const snowySky = CORE.getMapDef('snowy').sky;

  assert.ok(urbanSky, 'urban map def must include sky configuration');
  assert.ok(snowySky, 'snowy map def must include sky configuration');

  // Low sun lighting: snowy sun elevation (Y) is significantly lower than urban
  assert.ok(Array.isArray(snowySky.sunPos) && snowySky.sunPos.length === 3, 'snowy sunPos must be a 3-element coordinate');
  assert.ok(Array.isArray(urbanSky.sunPos) && urbanSky.sunPos.length === 3, 'urban sunPos must be a 3-element coordinate');
  assert.ok(snowySky.sunPos[1] < urbanSky.sunPos[1], 'snowy sun elevation must be lower than urban sun elevation');
  assert.ok(snowySky.sunPos[1] <= 30, 'snowy low sun elevation must be at most 30m');

  // Sun direction
  assert.ok(Array.isArray(snowySky.sunDir) && snowySky.sunDir.length === 3, 'snowy sunDir must be defined');

  // Icy blue sky preset: frosty horizon distinct from urban warm sunset peach
  assert.notStrictEqual(snowySky.horizon, urbanSky.horizon, 'snowy horizon must differ from urban sunset horizon');
  assert.notStrictEqual(snowySky.fogColor, urbanSky.fogColor, 'snowy fogColor must differ from urban fogColor');
  assert.strictEqual(typeof snowySky.top, 'number', 'snowy top sky color must be a hex number');
  assert.strictEqual(typeof snowySky.mid, 'number', 'snowy mid sky color must be a hex number');
});
