const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

function setup(requestPointerLock) {
  const read = name => fs.readFileSync(path.join(__dirname, '../src', name), 'utf8');
  const main = read('70_main.js');
  const input = read('20_player.js');
  const hint = { hidden: true };
  const canvas = { requestPointerLock };
  const listeners = {};
  const ctx = vm.createContext({
    canvas, $id: () => hint, IS_TOUCH: false, pointerLocked: false,
    started: true, paused: false, gameEnded: false, player: { dead: false },
    document: { pointerLockElement: null, addEventListener: (event, fn) => { listeners[event] = fn; } }
  });
  vm.runInContext(main.split('// ---- Flow ----')[1].split('function pauseGame(')[0], ctx);
  vm.runInContext(input.slice(input.indexOf("document.addEventListener('pointerlockchange'"), input.indexOf('const MAX_MOUSE_EVENT_DELTA')), ctx);
  return { ctx, canvas, hint, listeners };
}

test('a rejected pointer-lock promise is handled even when the caller does not await it', async () => {
  const { ctx, hint } = setup(() => Promise.reject(new Error('WrongDocumentError')));
  ctx.requestLockSafe();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(hint.hidden, false);
});

test('a synchronous refusal shows the hint; successful legacy retry clears it', () => {
  const { ctx, canvas, hint, listeners } = setup(() => { throw new Error('refused'); });
  assert.doesNotThrow(() => ctx.requestLockSafe());
  assert.equal(hint.hidden, false);
  canvas.requestPointerLock = () => {};
  ctx.requestLockSafe();
  ctx.document.pointerLockElement = canvas;
  listeners.pointerlockchange();
  assert.equal(hint.hidden, true);
});

test('legacy pointerlockerror shows the hint only during active desktop play', () => {
  const { ctx, hint, listeners } = setup(() => {});
  ctx.IS_TOUCH = true;
  listeners.pointerlockerror();
  assert.equal(hint.hidden, true);
  ctx.IS_TOUCH = false;
  ctx.paused = true;
  listeners.pointerlockerror();
  assert.equal(hint.hidden, true);
  ctx.paused = false;
  listeners.pointerlockerror();
  assert.equal(hint.hidden, false);
});
