const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { existsSync } = require('node:fs');
const { launchChromium } = require('../scripts/chromium.mjs');

function fakeBrowser(mode) {
  const child = new EventEmitter();
  child.pid = 123;
  child.stderr = new EventEmitter();
  child.signals = [];
  child.kill = signal => {
    child.signals.push(signal);
    queueMicrotask(() => child.emit('close'));
  };
  child.start = (bin, args) => {
    child.profile = args.find(arg => arg.startsWith('--user-data-dir=')).split('=')[1];
    queueMicrotask(() => {
      if (mode === 'ready') {
        child.stderr.emit('data', 'DevTools listening on ws://127.0.');
        child.stderr.emit('data', '0.1:123/devtools/browser/demo\n');
      } else if (mode === 'failed') {
        child.emit('exit', 1);
        child.emit('close');
      }
    });
    return child;
  };
  return child;
}

test('overlapping probes close only their own browser and release their profile and handlers', async () => {
  const counts = () => ['exit', 'SIGINT', 'SIGTERM'].map(name => process.listenerCount(name));
  const before = counts();
  const a = fakeBrowser('ready'), b = fakeBrowser('ready');
  const first = await launchChromium({}, a.start);
  const second = await launchChromium({}, b.start);
  assert.equal(first.wsUrl, 'ws://127.0.0.1:123/devtools/browser/demo');
  assert.notEqual(a.profile, b.profile);
  await Promise.all([first.close(), first.close()]);
  assert.deepEqual(a.signals, ['SIGTERM']);
  assert.deepEqual(b.signals, []);
  assert.ok(!existsSync(a.profile) && existsSync(b.profile));
  await second.close();
  assert.deepEqual(counts(), before);
});

test('a startup timeout stops the owned child, an early exit needs no signal', async () => {
  for (const mode of ['timeout', 'failed']) {
    const child = fakeBrowser(mode);
    await assert.rejects(launchChromium({ timeout: 10 }, child.start),
      mode === 'timeout' ? /launch timeout/ : /Chromium exited/);
    assert.deepEqual(child.signals, mode === 'timeout' ? ['SIGTERM'] : []);
    assert.ok(!existsSync(child.profile));
  }
});
