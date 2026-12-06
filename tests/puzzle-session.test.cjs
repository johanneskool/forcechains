const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('createRigidPuzzleSession exposes unified PuzzleSession contract and genuine rigid state', () => {
  const ROOT = path.resolve(__dirname, '..');
  const DIST = path.join(ROOT, 'dist');
  const stubEl = () => ({
    hidden: false,
    disabled: false,
    textContent: '',
    value: '',
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    replaceChildren() {},
    append() {}
  });

  const ctx = vm.createContext({
    console,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    JSON,
    URL,
    Float32Array,
    Float64Array,
    Int32Array,
    Uint8Array,
    performance,
    setTimeout,
    clearTimeout,
    innerWidth: 1280,
    innerHeight: 800,
    location: { href: 'http://127.0.0.1/?stack=1&level=vault' },
    history: { replaceState() {} },
    document: {
      createElement: () => stubEl(),
      querySelector: () => stubEl()
    },
    stackAction: stubEl(),
    levelsTree: stubEl(),
    levelsButton: stubEl(),
    levelsProgress: stubEl(),
    levelsMenu: stubEl(),
    stage: stubEl(),
    board: stubEl(),
    opticalLayer: stubEl(),
    stackHelp: stubEl(),
    puzzleCatalog: null,
    currentPuzzle: null,
    stackRound: null,
    puzzleRecords: {},
    puzzleMedals: {},
    globalRecords: {},
    showWrGhost: false,
    gpuScene: false,
    dailyStreak: { count: 0, lastDay: '' }
  });
  ctx.globalThis = ctx;

  for (const file of ['physics-geometry.js', 'puzzles.js', 'circle-solver.js', 'circle-experiment.js', 'puzzle-ui.js']) {
    vm.runInContext(fs.readFileSync(path.join(DIST, file), 'utf8'), ctx, { filename: file });
  }

  const vault = ctx.forcePuzzles.getLevel('vault');
  const exp = ctx.forceCircleExperiment.createCircleExperiment({
    trayTop: vault.layout.top,
    bulkRight: vault.layout.right,
    target: 32,
    stackGame: true,
    puzzleId: vault.id
  });

  const session = ctx.createRigidPuzzleSession(vault, { experiment: exp, model: ctx.forceModel, catalog: ctx.forcePuzzles });
  assert.equal(session.engine, 'rigid');
  assert.equal(session.level.id, 'vault');
  for (const fn of ['step', 'setSpeed', 'isSettled', 'undo', 'canUndo', 'pointerDown', 'pointerMove', 'pointerUp', 'pointerLeave', 'keyDown', 'renderGpu', 'renderOverlay', 'captureSilhouette', 'dispose']) {
    assert.equal(typeof session[fn], 'function', `missing ${fn}()`);
  }

  session.step(1 / 60, 1);
  assert.equal(session.isSettled(), true);
  assert.equal(session.canUndo(), false);
  const initialCount = exp.disks.length;
  const sil = session.captureSilhouette();
  assert.ok(Array.isArray(sil) && sil.length === initialCount);

  // Pick a lightly-loaded top disc via pointerDown + pointerUp
  const topDisc = exp.disks.reduce((a, b) => a.body.getPosition().y < b.body.getPosition().y ? a : b);
  const pos = topDisc.body.getPosition();
  assert.equal(session.pointerDown({ x: pos.x, y: pos.y }, { pointerType: 'mouse' }), true);
  assert.equal(session.pointerUp({ x: pos.x, y: pos.y }, { pointerType: 'mouse' }), true);
  assert.equal(session.removed, 1);
  assert.equal(session.moveCount, 1);
  assert.equal(session.canUndo(), true);
  assert.equal(session.undoCount, 1);

  // Keyboard selection + clear
  assert.equal(session.keyDown({ key: 'ArrowRight' }), true);
  assert.equal(session.keyDown({ key: 'Escape' }), true);

  // Undo restores disc and counters
  assert.equal(session.undo(), true);
  assert.equal(session.removed, 0);
  assert.equal(session.canUndo(), false);
  assert.equal(exp.disks.length, initialCount);

  session.setSpeed(1.5);
  session.dispose();
});
