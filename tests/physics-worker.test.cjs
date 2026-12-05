const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Worker } = require('node:worker_threads');

test('the 1,000-disc worker advances while the renderer holds both buffers', { timeout: 5000, concurrency: true }, async t => {
  const dist = path.resolve(__dirname, '../dist');
  const scope = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(dist, 'physics-snapshot.js'), 'utf8'), scope);
  const layout = scope.forcePhysicsSnapshot;
  const worker = new Worker(`
    const {parentPort,workerData}=require('node:worker_threads');
    const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
    globalThis.self=globalThis;
    globalThis.module=undefined;
    globalThis.postMessage=(data, transfer)=>parentPort.postMessage(data,transfer);
    globalThis.importScripts=(...files)=>{
      for(const file of files) vm.runInThisContext(fs.readFileSync(path.join(workerData,file),'utf8'),{filename:file});
    };
    importScripts('physics-worker.js');
    parentPort.on('message', data => self.onmessage({data}));
  `, { eval: true, workerData: dist });
  t.after(() => worker.terminate());
  const buffers = [new ArrayBuffer(layout.size), new ArrayBuffer(layout.size)];
  const output = [];
  let waiter;
  worker.on('message', data => {
    if (!data.buffer) return;
    if (waiter) { const take = waiter; waiter = null; take(data); }
    else output.push(data);
  });
  const next = () => output.length ? Promise.resolve(output.shift()) : new Promise(resolve => { waiter = resolve; });
  const send = (type, options = {}) => worker.postMessage({ generation: 1, type, ...options });
  worker.postMessage({
    type: 'initialize', generation: 1, options: { trayTop: -14, bulkRight: 11.33, target: 1000 }, speed: 1, buffers
  }, buffers);

  const first = await next();
  const firstValues = layout.view(first.buffer).values;
  assert.equal(firstValues[0], 1000);
  const row = layout.headerSize + 999 * layout.diskStride;
  send('grab', { id: firstValues[row], point: { x: firstValues[row+1], y: firstValues[row+2] } });
  const second = await next();
  const secondTick = layout.view(second.buffer).values[5];
  await new Promise(resolve => setTimeout(resolve, 120));
  worker.postMessage({ type: 'recycle', generation: 1, buffer: first.buffer }, [first.buffer]);
  const after = await next();
  assert.ok(layout.view(after.buffer).values[5] > secondTick + 5);
  send('release');
  const current = layout.view(after.buffer).values;
  const ids = [current[layout.headerSize], current[layout.headerSize + layout.diskStride]];
  send('removeMany', { ids: [...ids, ids[0], -1] });
  send('recycle', { buffer: second.buffer });
  const pruned = layout.view((await next()).buffer).values;
  assert.equal(pruned[0], 998);
  for (let slot = 0; slot < pruned[0]; slot++) {
    assert.ok(!ids.includes(pruned[layout.headerSize + slot * layout.diskStride]));
  }
});

test('queued release applies the final pointer target before releasing under clock debt', () => {
  const dist = path.resolve(__dirname, '../dist');
  const log = [];
  let now = 60;
  const simulation = {
    disks: [], push: null, piston: { getLinearVelocity: () => ({ x: 1 }) },
    dragTo(point) { log.push(['target', point.x]); },
    step() { log.push(['step']); },
    releaseGrip() { log.push(['release']); }
  };
  const scope = vm.createContext({
    simulationStub: simulation, performance: { now: () => ++now, timeOrigin: 1000 },
    self: {}, importScripts() {}, setTimeout() {}, clearTimeout() {},
    MessageChannel: class { port1 = {}; port2 = { postMessage() {} }; },
    forceModel: { timeStep: 1 / 120 }, forcePhysicsSnapshot: {}
  });
  vm.runInContext(fs.readFileSync(path.join(dist, 'physics-worker.js'), 'utf8'), scope);
  vm.runInContext(`
    simulation = simulationStub;
    running = true;
    last = 20;
    self.onmessage({ data: { generation: 0, type: 'drag',
      targets: [{ x: 0, y: 0, time: 1020 }, { x: 2, y: 0, time: 1040 }] } });
    self.onmessage({ data: { generation: 0, type: 'release', time: 1040 } });
  `, scope);
  assert.deepEqual(log, []);
  vm.runInContext('pump()', scope);
  const release = log.findIndex(event => event[0] === 'release');
  assert.ok(release > 2);
  assert.deepEqual(log.slice(release - 2, release + 1), [['target', 2], ['step'], ['release']]);
  assert.ok(log.slice(release + 1).every(event => event[0] === 'step'));
});

test('landscape worker reaches rest with force paths off and supplies contacts on demand', { timeout: 8000, concurrency: true }, async t => {
  const dist = path.resolve(__dirname, '../dist');
  const scope = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(dist, 'physics-snapshot.js'), 'utf8'), scope);
  const layout = scope.forcePhysicsSnapshot;
  const worker = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const fs = require('node:fs'), vm = require('node:vm'), path = require('node:path');
    globalThis.self = globalThis;
    globalThis.module = undefined;
    globalThis.postMessage = (data, transfer) => parentPort.postMessage(data, transfer);
    globalThis.importScripts = (...files) => {
      for (const file of files) vm.runInThisContext(fs.readFileSync(path.join(workerData, file), 'utf8'), { filename: file });
    };
    importScripts('physics-worker.js');
    parentPort.on('message', data => self.onmessage({ data }));
  `, { eval: true, workerData: dist });
  t.after(() => worker.terminate());
  const buffers = [new ArrayBuffer(layout.size), new ArrayBuffer(layout.size)];
  let restingSnapshot;
  const done = new Promise((resolve, reject) => {
    worker.on('error', reject);
    worker.on('message', ({ buffer }) => {
      if (!buffer) return;
      const { values } = layout.view(buffer);
      if (!values[4] && !restingSnapshot) {
        restingSnapshot = Array.from(values.subarray(0, 8));
        worker.postMessage({ generation: 1, type: 'paths', enabled: true });
      } else if (restingSnapshot && values[1] > 0) {
        resolve([restingSnapshot, Array.from(values.subarray(0, 8))]);
      }
      worker.postMessage({ generation: 1, type: 'recycle', buffer }, [buffer]);
    });
  });
  worker.postMessage({ generation: 1, type: 'initialize', speed: 1, buffers,
    options: { trayTop: -.8, bulkRight: 18.2, target: 1000 } }, buffers);
  const [resting, withPaths] = await done;
  assert.equal(resting[0], 1000);
  assert.equal(resting[1], 0);
  assert.equal(withPaths[4], 0);
  assert.ok(withPaths[1] > 1000);
});
