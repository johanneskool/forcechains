/* global forceModel, forceOptics, forcePaths, forceKeystone, forceAudio */
const { height, chamber, timeStep, defaultPressure, defaultFriction, pistonHalfWidth, maxDiscs } = forceModel;
const query = new URLSearchParams(location.search);
const SANDBOX_ORIGIN = 'https://forcechains.jkool.dev';
const PUZZLES_ORIGIN = 'https://play.jkool.dev';
const isPuzzlesHost = /^(puzzles|play|game)\./i.test(location.hostname);
const isProdSandboxHost = /^forcechains\.jkool\.dev$/i.test(location.hostname);
const stackGame = isPuzzlesHost || query.get('stack') === '1';
const buildStampEl = document.querySelector('#build-stamp');
const buildId = buildStampEl?.textContent?.match(/Build\s*·\s*([0-9a-f]{7}|local dev)/i)?.[1] || 'dev';
const telemetry = typeof forceTelemetry !== 'undefined'
  ? forceTelemetry.createTelemetry({ active: isPuzzlesHost || (stackGame && query.get('telemetry') === '1'), build: buildId })
  : null;
const puzzleAttemptCount = new Map();
let stackRoundStartedAt = 0;
const waterfall = !stackGame && query.get('waterfall') === '1';
let pusherAxis = !stackGame && query.get('pusher') === 'top' ? 'y' : 'x';
const sidePusherButton = document.querySelector('#pusher-side');
const topPusherButton = document.querySelector('#pusher-top');
// Detect JIT-less hardened browsers (e.g. GrapheneOS Vanadium, Lockdown Mode) and compact phone viewports.
const jitless = typeof WebAssembly === 'undefined';
function isCompactScreen() { return Math.min(innerWidth, innerHeight) < 620; }
const compactScreen = isCompactScreen();
const defaultDiscs = jitless ? (compactScreen ? 200 : 360) : (compactScreen ? 400 : 800);
const physicsTimeStep = jitless && !stackGame ? 1 / 60 : timeStep;
let targetDiscs = Math.max(20, Math.min(10000, Math.round(Number(query.get('discs'))) || defaultDiscs));
let trayCapacity = Math.ceil(Math.max(maxDiscs, targetDiscs + 40) / 16) * 16;
const meterEl = document.querySelector('#worker-meter');
const meterRequested = query.get('meter') === '1';
let meter = meterRequested || targetDiscs > 2000 ? meterEl : null;
let meterStart, meterTick;
const board = document.querySelector('#board');
const ctx = board.getContext('2d');
const opticalLayer = document.querySelector('#optical-layer');
let renderGpuOptics = createGpuOptics(opticalLayer, trayCapacity);
const stage = document.querySelector('.experiment');
let gpuScene = Boolean(renderGpuOptics?.drawsScene);
stage.classList?.toggle('gpu-scene', gpuScene);
stage.classList.toggle('waterfall', waterfall);
stage.classList.toggle('stack-game', stackGame);
const sceneOptions = { right: 0, floor: chamber.floor, lens: true };
const texture = document.createElement('canvas');
const textureSize = 64;
const motionSizes = [14, 20, 28, 36];
let motionLevel = 1;
let refinementIndex = 0;
const removeHoldMs = 650;
const dragSlop = 8;
let opticsInterval = 1000 / 30;
let frameInterval = 1000 / 60;
const atlasColumns = 24;
let tileOwners = new Array(trayCapacity);
let tileSizes = new Uint8Array(trayCapacity);
const cpuStress = new WeakMap();
let stressRevision = 0;
let opticsDirty = true;
let boardDirty = true;
let previousOpticalMotion;
let lastOpticsAt = -Infinity;


const exposure = texture.getContext('2d');
const image = exposure.createImageData(textureSize, textureSize);
const motionImages = motionSizes.map(size => exposure.createImageData(size, size));
const lensButton = document.querySelector('#lens');
const pathsButton = document.querySelector('#paths');
const keystonesButton = document.querySelector('#keystones');
const pathCaption = document.querySelector('#path-caption');
let pathsEnabled = false;
let keystoneEnabled = false;
let pathSnapshot, keystoneSnapshot;
let lastPathsAt = -Infinity, lastKeystoneAt = -Infinity;
const count = document.querySelector('#count');
const floorButton = document.querySelector('#floor');
const dropButton = document.querySelector('#drop');
const pushButton = document.querySelector('#push');
const liftButton = document.querySelector('#lift');
const hint = document.querySelector('#hint');
const resetButton = document.querySelector('#reset');
const archButton = document.querySelector('#arch');
const topArchButton = document.querySelector('#top-arch');
const soundButton = document.querySelector('#sound');
const grainMixedButton = document.querySelector('#grain-mixed');
const grainUniformButton = document.querySelector('#grain-uniform');
const opticsPlaneButton = document.querySelector('#optics-plane');
const opticsCircularButton = document.querySelector('#optics-circular');
const controlsMenu = document.querySelector('#controls-menu');
const readout = document.querySelector('.readout');
const topTools = document.querySelector('.top-tools');
const sideArchLayout = { top: -11, right: chamber.right, target: Math.min(320, defaultDiscs) };
const puzzleCatalog = typeof forcePuzzles !== 'undefined' ? forcePuzzles : null;
let currentPuzzle = stackGame && puzzleCatalog ? puzzleCatalog.getLevel(query.get('level')) : null;
let archLayout = stackGame ? (currentPuzzle?.layout ?? forceModel.stackLayout) : sideArchLayout;
const levelsButton = document.querySelector('#levels-button');
const levelsMenu = document.querySelector('#levels-menu');
const levelsTree = document.querySelector('#levels-tree');
const levelsProgress = document.querySelector('#levels-progress');
const levelsClose = document.querySelector('#levels-close');
const stackAction = document.querySelector('#stack-action');
const stackStats = document.querySelector('#stack-stats');
const stackHelp = document.querySelector('#stack-help');
const stackHandWrap = document.querySelector('#stack-hand-wrap');
const stackBudget = document.querySelector('#stack-budget');
const stackGoalWrap = document.querySelector('#stack-goal-wrap');
const stackGoalLabel = document.querySelector('#stack-goal-label');
const stackGoalOutput = document.querySelector('#stack-goal');
const stackHeightWrap = document.querySelector('#stack-height-wrap');
const stackHeight = document.querySelector('#stack-height');
const stackRecordWrap = document.querySelector('#stack-record-wrap');
const stackRecordOutput = document.querySelector('#stack-record');
const menuButton = document.querySelector('#menu-button');
const undoButton = document.querySelector('#undo-button');
const fullscreenButton = document.querySelector('#fullscreen-button');
const stackFilterAngle = document.querySelector('#stack-filter-angle');
const stackAngleValue = document.querySelector('#stack-angle-value');
const MAX_STACK_HAND = 3;
const stackHand = [];
const stackUndoHistory = [];
const stackPrevLiftedByLevel = new Map();
let stackLiftedThisRun = new Set();
let stackMoveSeq = [];
let stackPendingPlace = null;
let continuumSession = null;
let stackPrevLiftedIds = new Set();
let stackStrainedIds = new Set();
let maxArchTension = 0, maxStrainedX = 6, lastTensionAt = -Infinity;
const WORDLESS_LEVELS = new Set(['vault', 'hollow', 'rescue']);
function idlePromptFor(level) {
  if (!level) return stackInstructions;
  return WORDLESS_LEVELS.has(level.id) ? '' : (level.prompt || stackInstructions);
}
function refreshStructuralTension(now) {
  if (!stackGame || !experiment || stackRound?.collapsed || typeof forceKeystone === 'undefined') {
    stackStrainedIds.clear();
    maxArchTension = 0;
    return;
  }
  if (now - lastTensionAt < 140 && lastTensionAt > 0) return;
  lastTensionAt = now;
  const ks = forceKeystone.computeKeystones(experiment);
  const crit = ks?.criticality;
  stackStrainedIds.clear();
  maxArchTension = 0;
  if (!crit) return;
  const disks = experiment.disks;
  for (let i = 0, n = Math.min(disks.length, crit.length); i < n; i++) {
    const d = disks[i];
    if (d.hidden || d.pinned || d.isTarget) continue;
    const c = crit[i];
    if (c > maxArchTension) {
      maxArchTension = c;
      maxStrainedX = (d.position || d.body.getPosition()).x;
    }
    if (c >= .74) stackStrainedIds.add(d.id);
  }
}
let stackRound, stackPlacing = false, stackScorePending = false, stackRestoring = false;
let stackHoverPoint = null, stackHoverDisk = null, stackLastRemoved = null, stackLastPlaced = null, stackCollapseMark = null;
let stackPinnedFlash = null, stackMedalSweep = null;
let stackCelebrateTimer = null;
let puzzleMedals = {};
let puzzleRecords = {};
let globalRecords = {};
let showWrGhost = false;
let friendGhost = null;
const stackRackSlots = [];
let stackFirstMoveSent = false;
let lastDialDetent = 90;
let dailyStreak = { count: 0, lastDay: '' };
try {
  const s = JSON.parse(localStorage.getItem('force-chains-daily-streak') || 'null');
  if (s && typeof s.count === 'number') dailyStreak = s;
} catch { /* optional */ }
function recordDailyWin(dateLabel) {
  if (!dateLabel || dailyStreak.lastDay === dateLabel) return;
  const prev = dailyStreak.lastDay ? Date.parse(dailyStreak.lastDay + 'T00:00:00Z') : 0;
  const cur = Date.parse(dateLabel + 'T00:00:00Z');
  const consecutive = prev && (cur - prev) === 86400000;
  dailyStreak = { count: consecutive ? dailyStreak.count + 1 : 1, lastDay: dateLabel };
  try { localStorage.setItem('force-chains-daily-streak', JSON.stringify(dailyStreak)); } catch { /* optional */ }
}
function parseFriendGhostHash() {
  try {
    if (!location.hash.startsWith('#ghost=')) return null;
    const raw = location.hash.slice(7);
    const json = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
    const parsed = JSON.parse(json);
    if (!parsed || !Array.isArray(parsed.s) || parsed.s.length < 3) return null;
    return { score: Number(parsed.v) || 0, level: String(parsed.l || ''), silhouette: parsed.s };
  } catch { return null; }
}
function encodeFriendGhost(level, score, sil) {
  if (!sil?.length) return '';
  const payload = JSON.stringify({ l: level.id, v: Number(score.toFixed(2)), s: sil });
  return btoa(payload).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function formatSpanHuman(level, val) {
  const ref = level?.id === 'wedge' ? 4.4 : 5.2;
  const pct = Math.max(0, Math.round((Number(val) / ref) * 100));
  return level?.id === 'wedge' ? `${pct}% overhang` : `${pct}% span`;
}
function buildShareArtifact(level, tier, score, moves) {
  const emojis = ['', '🥉', '🥈', '🥇'];
  const pipBar = [1, 2, 3].map(t => (tier >= t ? emojis[t] : '▫️')).join('');
  const scoreStr = level.goal.type === 'height' ? `+${Number(score).toFixed(1)} stones`
    : level.goal.type === 'excavate' ? `${Math.round(score)} removed (0 drops)`
    : level.goal.type === 'unclog' ? `unclogged in ${Math.round(score)} ${Math.round(score) === 1 ? 'pull' : 'pulls'}`
    : level.goal.type === 'span' ? formatSpanHuman(level, score)
    : `${Math.round(moves)} moves`;
  const url = new URL(isPuzzlesHost ? PUZZLES_ORIGIN + '/' : location.href);
  url.searchParams.delete('stack');
  if (level.id !== 'vault') url.searchParams.set('level', level.id);
  else url.searchParams.delete('level');
  const sil = captureArchSilhouette();
  const hash = encodeFriendGhost(level, score, sil);
  if (hash) url.hash = 'ghost=' + hash;
  return `Force Chains · ${level.title}\n${pipBar} ${puzzleCatalog.MEDAL_NAMES[tier]} (${scoreStr})\nBeat my arch: ${url.toString()}`;
}
if (stackGame) friendGhost = parseFriendGhostHash();
function captureArchSilhouette() {
  if (!experiment?.disks?.length) return null;
  const out = [];
  for (const d of experiment.disks) {
    if (d.hidden) continue;
    const p = d.body.getPosition();
    out.push([Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(d.radius * 100) / 100]);
  }
  return out.length >= 3 && out.length <= 48 ? out : null;
}
function pickRackSlot(point) {
  for (const slot of stackRackSlots) {
    if (Math.hypot(point.x - slot.cx, point.y - slot.cy) <= slot.r * 1.15) return slot.index;
  }
  return -1;
}
function loadGlobalRecords() {
  if (!stackGame || (!isPuzzlesHost && query.get('records') !== '1')) return;
  fetch('/api/records', { cache: 'default' })
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      if (!data?.levels) return;
      globalRecords = data.levels;
      renderLevelsTree();
      requestFrame();
    })
    .catch(() => { /* Optional community benchmarks. */ });
}
function formatGlobalScore(lv, val) {
  if (lv.goal.type === 'height') return `+${Number(val).toFixed(1)}`;
  if (lv.goal.type === 'excavate') return `${Math.round(val)}`;
  if (lv.goal.type === 'unclog') return `${Math.round(val)}p`;
  if (lv.goal.type === 'span') {
    const ref = lv.id === 'wedge' ? 4.4 : 5.2;
    return `${Math.round((Number(val) / ref) * 100)}%`;
  }
  return `${Math.round(val)}m`;
}
function checkWorldRecord(level, score) {
  if (!level || !Number.isFinite(score)) return false;
  const g = globalRecords[level.id];
  const lower = level.goal.type === 'rescue' || level.goal.type === 'unclog';
  const prev = g?.worldBest;
  const isNew = prev === undefined ? (g?.clears > 0) : (lower ? score < prev - 0.01 : score > prev + (level.goal.type === 'height' ? 0.04 : 0));
  if (isNew) {
    globalRecords[level.id] = {
      ...(g || { type: level.goal.type, clears: 1 }),
      worldBest: Number(score.toFixed(level.goal.type === 'height' ? 2 : 0))
    };
    stackMedalSweep = { tier: 4, start: performance.now() };
    renderLevelsTree();
    requestFrame();
  }
  return isNew;
}
try {
  const savedMedals = JSON.parse(localStorage.getItem('force-chains-puzzle-medals') || '{}');
  if (savedMedals && typeof savedMedals === 'object') puzzleMedals = savedMedals;
  const savedCleared = JSON.parse(localStorage.getItem('force-chains-puzzles-cleared') || '[]');
  if (Array.isArray(savedCleared)) for (const id of savedCleared) if (!(puzzleMedals[id] >= 1)) puzzleMedals[id] = 1;
  const savedRecs = JSON.parse(localStorage.getItem('force-chains-puzzle-records') || '{}');
  if (savedRecs && typeof savedRecs === 'object') puzzleRecords = savedRecs;
  const legacyRec = Number(localStorage.getItem('force-chains-stack-record'));
  if (Number.isFinite(legacyRec) && legacyRec > 0 && !(puzzleRecords.vault > legacyRec)) puzzleRecords.vault = legacyRec;
} catch { /* Storage is optional. */ }
const stackInstructions = 'Drag a disc onto the top, or tap to take and tap above to place.';
const audio = typeof forceAudio !== 'undefined' ? forceAudio.createForceAudio(true) : null;
let showingArchDemo = false, hasSnapshot = false, bidisperse = true, circularOptics = true, directVise = false;
let archJamTick = null, archOpenAfter = 0, archTimer;
let archGate = null, archGate2 = null, localTick = 0, lastPlateTap = -Infinity, floorOpenedAt = null;
let lastPistonPosition = Infinity, lastDrainOpening = -1;
try {
  hint.classList.toggle('dismissed', localStorage.getItem('force-chains-hint') === 'seen');
} catch { /* Storage is optional. */ }
let pushMode = true;
const filterAngle = document.querySelector('#filter-angle');
const angleValue = document.querySelector('#angle-value');
let filters;
const pressure = document.querySelector('#pressure');
const pressureValue = document.querySelector('#pressure-value');
const friction = document.querySelector('#friction');
const frictionValue = document.querySelector('#friction-value');
const tempo = document.querySelector('#tempo');
const tempoValue = document.querySelector('#tempo-value');
const notice = document.querySelector('#notice');
const deleteSelectedButton = document.querySelector('#delete-selected');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
let lens = true;
let experiment;
let selected;
const selectedDiscs = new Set();
let gesture;
let floating = [];
let scale, scaleX, offsetX, offsetY, trayTop, trayRight, housingRight, topToolsOffset = 58;
let preferredCssScale;
let trayPattern, pistonPaint, pistonGlowPaint, leftJawPaint, rightPostPaint;
let archPulled = 0;
let framesLeft;
let accumulator = 0;
let estimatedTickMs = 1;
let quietTicks = 0;
let boardRect;
let lastFrame = 0;
let scheduled = false;
let ratio = 1;
let timeMultiplier = 1;

function syncSlider(input) {
  input.style.setProperty('--attr-min', input.min || '0');
  input.style.setProperty('--attr-max', input.max || '100');
  input.style.setProperty('--control-value', input.value);
}

function panAt(x) {
  const span = Math.max(.1, trayRight - chamber.left);
  return Math.max(-1, Math.min(1, ((x - chamber.left) / span) * 2 - 1));
}

function sampleAudioTelemetry() {
  if (!audio?.enabled || !experiment) return;
  const events = experiment.takeAudioEvents?.() ?? null;
  const disks = experiment.disks;
  const total = disks.length;
  if (!total || !simulationMoving()) {
    audio.updateFlow(0, 0, null, 0);
    return;
  }
  let moving = 0, speedSum = 0;
  for (let i = 0; i < total; i++) {
    const disk = disks[i];
    if (disk.hidden) continue;
    const v = disk.body.getLinearVelocity();
    const speed = Math.sqrt(v.x * v.x + v.y * v.y);
    if (speed > .09) {
      moving++;
      speedSum += speed;
    }
  }
  audio.updateFlow(moving ? speedSum / moving : 0, moving, events, panAt);
  if (stackGame && !stackRound?.collapsed && maxArchTension >= .64) {
    const creeping = (events?.slipEnergy > .05) || (moving >= 1 && moving <= 7 && speedSum > .035);
    if (creeping) audio.stressCreak?.(Math.min(1, (maxArchTension - .55) / .45), panAt(maxStrainedX));
  }
}

function updateCount() {
  if (experiment?.threaded && !hasSnapshot) {
    count.textContent = '';
    count.dataset.count = '';
    return;
  }
  let size = 0;
  for (const disk of experiment.disks) if (!disk.hidden) size++;
  count.dataset.count = size;
  count.textContent = size.toLocaleString('en') + (size === 1 ? ' disc' : ' discs');
}

function chamberInnerRight() {
  if (stackGame && experiment) return experiment.piston.getPosition().x - pistonHalfWidth;
  if (waterfall) return trayRight - .46;
  return trayRight;
}

function levelMedal(id) {
  return Math.max(0, Math.min(3, Number(puzzleMedals[id]) || 0));
}

function clearedCount() {
  if (!puzzleCatalog) return Object.values(puzzleMedals).filter(m => m >= 1).length;
  return puzzleCatalog.levels.filter(l => levelMedal(l.id) >= 1).length;
}

function medalSummaryText() {
  if (!puzzleCatalog) return '';
  let g = 0, s = 0, b = 0;
  for (const lv of puzzleCatalog.levels) {
    const m = levelMedal(lv.id);
    if (m === 3) g++; else if (m === 2) s++; else if (m === 1) b++;
  }
  const total = g + s + b;
  const parts = [`${total} of ${puzzleCatalog.levels.length} cleared`];
  if (g) parts.push(`${g} Gold`);
  if (s) parts.push(`${s} Silver`);
  if (b) parts.push(`${b} Bronze`);
  return parts.join(' · ');
}

const TREE_BRANCHES = [
  { title: 'Carve & Unclog', ids: ['hollow', 'rescue', 'silo'] },
  { title: 'Spans & Scale', ids: ['overhang', 'bridges', 'boulders'] },
  { title: 'Forces & Optics', ids: ['ballast', 'tripod', 'squeeze', 'blindspot'] },
  { title: 'Masonry & Continuum', ids: ['lintel', 'roman', 'wedge', 'cushion'] }
];
const TREE_ORDER = ['vault', ...TREE_BRANCHES.flatMap(b => b.ids), 'cathedral'];
function puzzleDisplayNum(level) {
  if (!level) return '';
  const idx = TREE_ORDER.indexOf(level.id);
  return idx >= 0 ? idx + 1 : level.num;
}

function puzzleGoalTag(level) {
  if (!level) return '';
  const g = level.goal;
  if (level.id === 'roman') return 'Remove 4–6 supports';
  if (level.id === 'lintel') return 'Widen span without crack';
  if (level.id === 'wedge') return 'Extend the cantilever';
  if (level.id === 'blindspot') return 'Rotate dial · carve 4–8';
  if (level.id === 'cushion') return 'Cushion & stack high';
  if (g.type === 'height') return `Stack +${g.gold.toFixed(1)} stones`;
  if (g.type === 'excavate') return `Remove ${g.bronze}–${g.gold} stones`;
  if (g.type === 'unclog') return `Unclog in ${g.gold}–${g.bronze} pulls`;
  if (g.type === 'span') return 'Widen clear span';
  return 'Free the gold stone';
}

function currentPuzzleRecord() {
  return Number(puzzleRecords[currentPuzzle?.id || 'vault']) || 0;
}

function savePuzzleProgress() {
  try {
    localStorage.setItem('force-chains-puzzle-medals', JSON.stringify(puzzleMedals));
    localStorage.setItem('force-chains-puzzle-records', JSON.stringify(puzzleRecords));
  } catch { /* Storage is optional. */ }
}

function measureRescueTargetLoad() {
  if (!experiment || currentPuzzle?.goal.type !== 'rescue') return null;
  const target = experiment.disks.find(d => d.isTarget && !d.hidden);
  if (!target) return 0;
  const count = experiment.loadCounts[target.slot];
  const base = target.slot * experiment.maxLoads * 4;
  let sum = 0;
  for (let k = 0; k < count; k++) {
    sum += Math.hypot(experiment.diskLoads[base + k * 4 + 2], experiment.diskLoads[base + k * 4 + 3]);
  }
  return sum;
}

function updateStackRecordUi() {
  if (!stackRecordWrap || !stackRecordOutput) return;
  const rec = currentPuzzleRecord();
  const isHeight = !currentPuzzle || currentPuzzle.goal.type === 'height';
  const isExcavate = currentPuzzle?.goal.type === 'excavate';
  if (isExcavate) {
    stackRecordWrap.hidden = !(rec >= 1);
    stackRecordOutput.value = `${Math.round(rec)}`;
  } else {
    stackRecordWrap.hidden = !isHeight || !(rec > .05);
    stackRecordOutput.value = `+${rec.toFixed(1)}`;
  }
}

function syncHandUi() {
  if (!stackBudget) return;
  stackBudget.value = canPlaceInPuzzle() ? `${stackHand.length}/${MAX_STACK_HAND}` : String(stackHand.length);
}

function syncUndoButton() {
  const hasUndo = continuumSession ? continuumSession.undoCount > 0 : stackUndoHistory.length > 0;
  if (undoButton) undoButton.disabled = !stackGame || !hasUndo || stackPlacing;
}

function pushStackUndo() {
  if (!stackGame || !stackRound || !experiment?.disks?.length) return;
  const disks = [];
  for (const d of experiment.disks) {
    if (d.hidden) continue;
    const p = d.body.getPosition();
    disks.push({
      id: d.id, x: p.x, y: p.y, r: d.radius, angle: d.angle || 0,
      density: d.density || 1, pinned: Boolean(d.pinned), heavy: Boolean(d.heavy), isTarget: Boolean(d.isTarget)
    });
  }
  stackUndoHistory.push({
    disks,
    hand: stackHand.map(h => ({ ...h })),
    liftedThisRun: [...stackLiftedThisRun],
    removed: stackRound.removed,
    placed: stackRound.placed,
    discarded: stackRound.discarded || 0,
    best: stackRound.best,
    medal: stackRound.medal,
    cleared: stackRound.cleared,
    targetRescued: stackRound.targetRescued
  });
  if (stackUndoHistory.length > 30) stackUndoHistory.shift();
  syncUndoButton();
}

function undoStackMove() {
  if (continuumSession) {
    if (!continuumSession.undo()) return;
    if (stackRound) stackRound.collapsed = false;
    stage.classList.remove('is-collapsed');
    resetButton.textContent = 'Restart';
    showStackAction(null);
    stackHelp.textContent = '';
    audio?.detent?.(45);
    vibrate(6);
    requestFrame(true);
    return;
  }
  if (!stackGame || !stackRound || !stackUndoHistory.length || stackPlacing) return;
  const snap = stackUndoHistory.pop();
  if (stackMoveSeq.length) stackMoveSeq.pop();
  stackPlacing = stackScorePending = false;
  stackHoverDisk = stackLastRemoved = stackLastPlaced = stackCollapseMark = stackPinnedFlash = null;
  stackHand.length = 0;
  for (const h of snap.hand) stackHand.push(h);
  stackLiftedThisRun = new Set(snap.liftedThisRun || []);
  stackRound.removed = snap.removed;
  stackRound.placed = snap.placed;
  stackRound.discarded = snap.discarded || 0;
  stackRound.best = snap.best;
  stackRound.medal = snap.medal;
  stackRound.cleared = snap.cleared;
  stackRound.targetRescued = snap.targetRescued;
  stackRound.collapsed = false;
  stage.classList.remove('is-collapsed');
  syncHandUi();
  if (!currentPuzzle || currentPuzzle.goal.type === 'height') {
    const delta = Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter);
    stackHeight.value = `+${delta.toFixed(1)} discs`;
  }
  resetButton.textContent = 'Restart';
  showStackAction(null);
  stackHelp.textContent = 'Move undone — try another angle.';
  if (experiment.threaded) stackRestoring = true;
  experiment.restoreStack?.(snap.disks);
  quietTicks = 0;
  framesLeft = 240;
  pathSnapshot = null;
  keystoneSnapshot = null;
  stressRevision++;
  opticsDirty = true;
  updateStackGoalUi();
  updateBoardCursor();
  syncUndoButton();
  telemetry?.track('move', {
    level: currentPuzzle?.id || 'vault',
    attempt: puzzleAttemptCount.get(currentPuzzle?.id || 'vault') || 1,
    action: 'undo',
    moves: stackRound.removed + stackRound.placed
  });
  audio?.detent?.(45);
  vibrate(6);
  requestFrame();
}

function canPlaceInPuzzle() {
  if (!stackGame || !currentPuzzle) return true;
  if (currentPuzzle.goal.type === 'excavate' || currentPuzzle.goal.type === 'unclog') return false;
  if (currentPuzzle.goal.type === 'rescue' && stackRound?.targetRescued) return false;
  return true;
}

function updateBoardCursor(overDisk = null) {
  if (!stackGame) return;
  if (gesture?.lifted || gesture?.aiming) { board.style.cursor = 'grabbing'; return; }
  if (overDisk?.pinned) { board.style.cursor = 'not-allowed'; return; }
  if (currentPuzzle?.goal.type === 'excavate' || currentPuzzle?.goal.type === 'unclog') {
    board.style.cursor = overDisk ? 'pointer' : 'default';
    return;
  }
  board.style.cursor = overDisk ? 'grab' : (stackHand.length && canPlaceInPuzzle() ? 'crosshair' : 'default');
}

function updateStackGoalUi() {
  if (!stackGoalWrap || !stackGoalOutput) return;
  if (!currentPuzzle) { stackGoalWrap.hidden = true; return; }
  stackGoalWrap.hidden = false;
  const g = currentPuzzle.goal;
  const tier = stackRound?.medal ?? 0;
  const next = puzzleCatalog?.nextMedalTarget(currentPuzzle, tier);
  if (stackHandWrap) stackHandWrap.hidden = g.type !== 'height';
  if (stackHeightWrap) {
    const labelNode = stackHeightWrap.firstChild;
    if (g.type === 'height') {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Best ';
    } else if (g.type === 'excavate') {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Removed ';
      stackHeight.value = String(stackRound?.removed ?? 0);
    } else {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Moves ';
      stackHeight.value = String(stackRound?.removed ?? 0);
    }
  }
  if (g.type === 'height') {
    if (next) {
      if (stackGoalLabel) stackGoalLabel.textContent = next.name;
      stackGoalOutput.value = `+${next.value.toFixed(1)}`;
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = 'Gold ✓';
    }
  } else if (g.type === 'excavate') {
    if (next) {
      if (stackGoalLabel) stackGoalLabel.textContent = next.name;
      stackGoalOutput.value = `${stackRound?.removed ?? 0}/${next.value}`;
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = 'Gold ✓';
    }
  } else {
    if (stackRound?.collapsed) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Target';
      stackGoalOutput.value = 'Lost';
    } else if (stackRound?.medal) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = `${puzzleCatalog.MEDAL_NAMES[stackRound.medal]} ✓`;
    } else if (stackRound?.targetRescued) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Target';
      stackGoalOutput.value = 'Settling…';
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Target';
      const target = experiment?.disks?.find(d => d.isTarget && !d.hidden);
      let crit = null;
      if (target && typeof forceKeystone !== 'undefined') {
        const ks = forceKeystone.computeKeystones(experiment);
        crit = ks.criticality[target.slot] ?? null;
      }
      if (crit !== null) {
        if (crit < .22) stackGoalOutput.value = 'Safe!';
        else if (crit < .48) stackGoalOutput.value = 'Calming';
        else stackGoalOutput.value = 'Heavy';
      } else {
        const curLoad = measureRescueTargetLoad();
        const baseLoad = stackRound?.initialTargetLoad || 1;
        if (curLoad === null) stackGoalOutput.value = 'Heavy';
        else if (curLoad / baseLoad <= .45) stackGoalOutput.value = 'Safe!';
        else if (curLoad / baseLoad <= .72) stackGoalOutput.value = 'Calming';
        else stackGoalOutput.value = 'Heavy';
      }
    }
  }
}

function nextRecommendedPuzzle() {
  if (!puzzleCatalog) return null;
  if (currentPuzzle?.next && levelMedal(currentPuzzle.next) === 0) return puzzleCatalog.getLevel(currentPuzzle.next);
  if (currentPuzzle?.next) return puzzleCatalog.getLevel(currentPuzzle.next);
  return puzzleCatalog.levels.find(l => levelMedal(l.id) === 0) || null;
}

function showStackAction(kind) {
  if (!stackAction) return;
  if (!kind) { stackAction.hidden = true; stackAction.replaceChildren(); return; }
  stackAction.hidden = false;
  const makeBtn = (label, cls, fn) => Object.assign(document.createElement('button'), {
    type: 'button', className: cls, textContent: label, onclick: fn
  });
  const makeMedalBadge = tier => {
    const key = puzzleCatalog?.MEDAL_KEYS[tier] || 'bronze';
    const name = puzzleCatalog?.MEDAL_NAMES[tier] || 'Bronze';
    const span = document.createElement('span');
    span.className = `action-medal medal-${key}`;
    span.innerHTML = `<i class="medal-dot medal-${key}" aria-hidden="true"></i>${name}`;
    return span;
  };
  const next = nextRecommendedPuzzle();
  const hasNext = next && next.id !== currentPuzzle?.id;
  const compact = innerWidth <= 500;
  const nextLabel = hasNext ? (compact ? 'Next →' : `Next: ${next.title} →`) : '';
  if (kind === 'collapse') {
    stage.classList.add('is-collapsed');
    // Spatial consistency: Undo & Restart stay permanently in the lower-right dock and light up in place!
    // Only show a compact plaque if the player already banked a medal and can advance.
    const banked = Math.max(stackRound?.medal || 0, currentPuzzle ? levelMedal(currentPuzzle.id) : 0);
    if (banked > 0 && hasNext) {
      stackAction.replaceChildren(makeMedalBadge(banked), makeBtn(nextLabel, 'action-win', () => selectPuzzle(next.id)));
    } else {
      stackAction.hidden = true;
      stackAction.replaceChildren();
    }
  } else if (kind === 'medal') {
    stage.classList.remove('is-collapsed');
    const tier = stackRound?.medal || 1;
    const nextTarget = puzzleCatalog?.nextMedalTarget(currentPuzzle, tier);
    const items = [makeMedalBadge(tier)];
    const gr = currentPuzzle ? globalRecords[currentPuzzle.id] : null;
    if (gr && gr.worldBest !== undefined) {
      const scoreVal = currentPuzzle.goal.type === 'height'
        ? Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter)
        : stackRound.removed;
      const lower = currentPuzzle.goal.type === 'rescue';
      const beatWr = lower ? scoreVal <= gr.worldBest : scoreVal >= gr.worldBest - (currentPuzzle.goal.type === 'height' ? 0.03 : 0);
      const beatP90 = gr.p90 !== undefined && (lower ? scoreVal <= gr.p90 : scoreVal >= gr.p90);
      const beatP50 = gr.p50 !== undefined && (lower ? scoreVal <= gr.p50 : scoreVal >= gr.p50);
      const tag = document.createElement('span');
      tag.className = 'action-community' + (beatWr ? ' is-wr' : '');
      const label = beatWr ? '★ WORLD RECORD'
        : (gr.clears >= 5 && beatP90) ? `Top 10% · WR ${formatGlobalScore(currentPuzzle, gr.worldBest)}`
        : (gr.clears >= 5 && beatP50) ? `Top 50% · WR ${formatGlobalScore(currentPuzzle, gr.worldBest)}`
        : `WR ${formatGlobalScore(currentPuzzle, gr.worldBest)}`;
      if (gr.histogram?.counts?.length) {
        const maxC = Math.max(1, ...gr.histogram.counts);
        const histWrap = document.createElement('span');
        histWrap.className = 'mini-hist';
        histWrap.setAttribute('aria-hidden', 'true');
        const span = Math.max(0.2, gr.histogram.max - gr.histogram.min);
        const myBucket = Math.max(0, Math.min(gr.histogram.counts.length - 1, Math.floor(((scoreVal - gr.histogram.min) / span) * gr.histogram.counts.length)));
        gr.histogram.counts.forEach((c, idx) => {
          const bar = document.createElement('i');
          if (idx === myBucket) bar.className = 'me';
          bar.style.height = `${Math.max(18, Math.round((c / maxC) * 100))}%`;
          histWrap.append(bar);
        });
        const lbl = document.createElement('span');
        lbl.textContent = label;
        tag.append(histWrap, lbl);
      } else {
        tag.textContent = label;
      }
      items.push(tag);
    }
    if (gr?.wrSilhouette?.length) {
      items.push(makeBtn(showWrGhost ? 'Hide WR Ghost' : 'WR Ghost', 'action-secondary', () => {
        showWrGhost = !showWrGhost;
        telemetry?.track('signal', { level: currentPuzzle?.id || 'vault', action: 'wr_ghost', meta: { wrGhost: showWrGhost } });
        showStackAction('medal');
        requestFrame();
      }));
    }
    const shareBtn = makeBtn('Share Arch', 'action-secondary', async () => {
      const scoreVal = currentPuzzle.goal.type === 'height'
        ? Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter)
        : currentPuzzle.goal.type === 'span'
        ? (puzzleRecords[currentPuzzle.id] || 0)
        : stackRound.removed;
      const shareText = buildShareArtifact(currentPuzzle, tier, scoreVal, stackRound.removed + stackRound.placed);
      const urlMatch = shareText.match(/https?:\/\/\S+/);
      const scoreLabel = currentPuzzle.goal.type === 'height' ? `+${Number(scoreVal).toFixed(1)} stones`
        : currentPuzzle.goal.type === 'span' ? formatSpanHuman(currentPuzzle, scoreVal)
        : currentPuzzle.goal.type === 'unclog' ? `${Math.round(scoreVal)} pulls`
        : currentPuzzle.goal.type === 'excavate' ? `${Math.round(scoreVal)} removed`
        : `${Math.round(stackRound.removed + stackRound.placed)} moves`;
      if (typeof forceShareCard !== 'undefined') {
        try {
          const res = await forceShareCard.shareOrDownloadArch({
            boardCanvas: board,
            opticalCanvas: opticalLayer,
            title: currentPuzzle.title,
            medalName: puzzleCatalog?.MEDAL_NAMES[tier] || 'Bronze',
            medalKey: puzzleCatalog?.MEDAL_KEYS[tier] || 'bronze',
            scoreLabel,
            rankLabel: gr?.clears >= 5 ? (gr.worldBest !== undefined && scoreVal >= gr.worldBest ? 'World Record' : '') : '',
            streakText: currentPuzzle.id?.startsWith('daily-') && dailyStreak.count > 0 ? `${dailyStreak.count}d streak` : '',
            shareText,
            shareUrl: urlMatch ? urlMatch[0] : location.href
          });
          shareBtn.textContent = res?.method === 'download' ? 'Saved PNG ✓' : 'Shared ✓';
          setTimeout(() => { shareBtn.textContent = 'Share Arch'; }, 2000);
          return;
        } catch { /* Fall through to text copy. */ }
      }
      navigator.clipboard?.writeText(shareText).then(() => {
        shareBtn.textContent = 'Copied ✓';
        setTimeout(() => { shareBtn.textContent = 'Share Arch'; }, 1800);
      }).catch(() => {
        stackHelp.textContent = 'Challenge link ready in address bar.';
      });
    });
    items.push(shareBtn);
    if (hasNext) items.push(makeBtn(nextLabel, 'action-win', () => selectPuzzle(next.id)));
    if (currentPuzzle?.goal.type === 'rescue' || currentPuzzle?.goal.type === 'unclog') {
      if (nextTarget) items.push(makeBtn(`Retry for ${nextTarget.name}`, 'action-secondary', () => reset()));
    } else {
      const keepLabel = nextTarget ? `Go for ${nextTarget.name}` : 'Keep going';
      items.push(makeBtn(keepLabel, 'action-secondary', () => showStackAction(null)));
    }
    stackAction.replaceChildren(...items);
  }
}

function renderLevelsTree() {
  if (!stackGame || !puzzleCatalog || !levelsTree) return;
  if (levelsButton && currentPuzzle) {
    levelsButton.hidden = false;
    const m = levelMedal(currentPuzzle.id);
    const pips = [1, 2, 3].map(t => `<i class="lvl-pip pip-${t}${m >= t ? ' earned' : ''}" aria-hidden="true"></i>`).join('');
    levelsButton.innerHTML = `<span class="lvl-title">${puzzleDisplayNum(currentPuzzle)}. ${currentPuzzle.title}</span><span class="lvl-pips" aria-label="${m} of 3 medals">${pips}</span><svg class="lvl-caret" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>`;
  }
  const allLevels = puzzleCatalog.levels || [];
  const totalMedals = allLevels.reduce((sum, lv) => sum + levelMedal(lv.id), 0);
  const maxMedals = Math.max(1, allLevels.length * 3);
  const medalFill = document.querySelector('#levels-medal-fill');
  if (medalFill) medalFill.style.width = `${Math.round((totalMedals / maxMedals) * 100)}%`;
  if (levelsProgress) {
    levelsProgress.textContent = `${medalSummaryText()} · ${totalMedals} of ${maxMedals} medals`;
  }
  const makeNode = id => {
    const lv = puzzleCatalog.getLevel(id);
    const m = levelMedal(id);
    const active = currentPuzzle?.id === id;
    const parentsOk = !lv.parents.length || lv.parents.some(p => levelMedal(p) >= 1);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-node' + (active ? ' active' : '') + (m ? ` cleared medal-${m}` : '') + (parentsOk && !m ? ' recommended' : '');
    btn.dataset.level = id;
    const key = puzzleCatalog.MEDAL_KEYS[m];
    const name = puzzleCatalog.MEDAL_NAMES[m];
    const badge = m
      ? `<span class="medal-pill medal-${key}"><i class="medal-dot medal-${key}" aria-hidden="true"></i>${name}</span>`
      : (active ? '<span class="active-dot" aria-hidden="true">●</span>' : '');
    const gr = globalRecords[id];
    const wrTag = gr?.worldBest !== undefined ? ` <span class="node-wr">· WR ${formatGlobalScore(lv, gr.worldBest)}</span>` : '';
    btn.innerHTML = `<span class="node-num">${puzzleDisplayNum(lv)}</span>` +
      `<span class="node-meta"><span class="node-name">${lv.title}</span><span class="node-goal">${puzzleGoalTag(lv)}${wrTag}</span></span>` +
      `<span class="node-badge">${badge}</span>`;
    btn.onclick = () => selectPuzzle(id);
    return btn;
  };
  const makeBranch = (title, ids) => {
    const col = document.createElement('div');
    col.className = 'tree-branch';
    const h = document.createElement('div');
    h.className = 'branch-title';
    h.textContent = title;
    col.append(h);
    ids.forEach((id, i) => {
      if (i > 0) {
        const stem = document.createElement('div');
        stem.className = 'tree-connector';
        stem.setAttribute('aria-hidden', 'true');
        col.append(stem);
      }
      col.append(makeNode(id));
    });
    return col;
  };
  const makeSvgConnector = (dir, litFlags) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 400 26');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('tree-svg');
    const xs = [50, 150, 250, 350];
    const paths = dir === 'split'
      ? xs.map(x => `M 200 0 C 200 14, ${x} 10, ${x} 26`)
      : xs.map(x => `M ${x} 0 C ${x} 14, 200 10, 200 26`);
    paths.forEach((d, i) => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      if (litFlags[i]) p.classList.add('lit');
      svg.append(p);
    });
    return svg;
  };
  const rootCleared = levelMedal('vault') >= 1;
  const rootRow = document.createElement('div');
  rootRow.className = 'tree-row-center';
  rootRow.append(makeNode('vault'));
  if (typeof forceDailyPuzzles !== 'undefined') {
    const daily = forceDailyPuzzles.getDailyPuzzle();
    const dm = levelMedal(daily.id);
    const active = currentPuzzle?.id === daily.id;
    const dBtn = document.createElement('button');
    dBtn.type = 'button';
    dBtn.className = 'level-node daily-node' + (active ? ' active' : '') + (dm ? ` cleared medal-${dm}` : '') + (!rootCleared ? ' daily-secondary' : '');
    const key = puzzleCatalog.MEDAL_KEYS[dm];
    const name = puzzleCatalog.MEDAL_NAMES[dm];
    const streakTxt = dailyStreak.count > 0 ? ` · ${dailyStreak.count}d streak` : '';
    const countdown = dm && typeof forceShareCard !== 'undefined' ? ` · ${forceShareCard.formatNextDailyCountdown()}` : '';
    const dGr = globalRecords[daily.id];
    const dWr = dGr?.worldBest !== undefined ? ` <span class="node-wr">· WR ${formatGlobalScore(daily, dGr.worldBest)}</span>` : '';
    const badge = dm ? `<span class="medal-pill medal-${key}"><i class="medal-dot medal-${key}" aria-hidden="true"></i>${name}</span>` : '<span class="daily-pill">24H</span>';
    dBtn.innerHTML = `<span class="node-num">★</span>` +
      `<span class="node-meta"><span class="node-name">${daily.title} (${daily.dateLabel}${streakTxt})</span><span class="node-goal">${puzzleGoalTag(daily)}${countdown}${dWr}</span></span>` +
      `<span class="node-badge">${badge}</span>`;
    dBtn.onclick = () => selectPuzzle(daily.id);
    rootRow.append(dBtn);
  }
  const c1 = makeSvgConnector('split', [
    rootCleared || levelMedal('hollow') >= 1,
    rootCleared || levelMedal('overhang') >= 1,
    rootCleared || levelMedal('ballast') >= 1,
    rootCleared || levelMedal('lintel') >= 1
  ]);
  const branches = document.createElement('div');
  branches.className = 'tree-branches';
  for (const b of TREE_BRANCHES) branches.append(makeBranch(b.title, b.ids));
  const c2 = makeSvgConnector('merge', [
    levelMedal('silo') >= 1 || levelMedal('rescue') >= 1,
    levelMedal('boulders') >= 1,
    levelMedal('blindspot') >= 1 || levelMedal('squeeze') >= 1,
    levelMedal('cushion') >= 1 || levelMedal('wedge') >= 1 || levelMedal('roman') >= 1
  ]);
  const capRow = document.createElement('div');
  capRow.className = 'tree-row-center';
  capRow.append(makeNode('cathedral'));
  levelsTree.replaceChildren(rootRow, c1, branches, c2, capRow);
}

function selectPuzzle(id) {
  if (!puzzleCatalog) return;
  if (currentPuzzle && stackRound) {
    telemetry?.track('level_switch', {
      level: currentPuzzle.id,
      attempt: puzzleAttemptCount.get(currentPuzzle.id) || 1,
      moves: stackRound.removed + stackRound.placed,
      durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0
    });
  }
  if (currentPuzzle && stackLiftedThisRun.size) {
    stackPrevLiftedByLevel.set(currentPuzzle.id, new Set(stackLiftedThisRun));
    stackLiftedThisRun = new Set();
  stackMoveSeq = [];
  if (stackGame && currentPuzzle) {
    const wantLinear = Boolean(currentPuzzle.layout?.linearPolarizer);
    if (circularOptics === wantLinear) {
      circularOptics = !wantLinear;
      if (wantLinear && typeof currentPuzzle.layout.initialPolarizerDeg === 'number' && filterAngle) {
        filterAngle.value = String(currentPuzzle.layout.initialPolarizerDeg);
      } else if (!wantLinear && filterAngle) {
        filterAngle.value = '90';
      }
      updateFilters?.();
    }
  }
  }
  currentPuzzle = puzzleCatalog.getLevel(id);
  const url = new URL(location.href);
  if (isPuzzlesHost) url.searchParams.delete('stack');
  else url.searchParams.set('stack', '1');
  if (currentPuzzle.id === 'vault') url.searchParams.delete('level');
  else url.searchParams.set('level', currentPuzzle.id);
  history.replaceState(null, '', url);
  levelsMenu?.hidePopover?.();
  reset();
}

function flashStackStats(tier = 0) {
  if (!stackStats) return;
  stackStats.classList.remove('celebrate', 'cleared', 'medal-1', 'medal-2', 'medal-3');
  const cls = tier >= 1 ? `medal-${tier}` : 'celebrate';
  stackStats.classList.add(cls);
  clearTimeout(stackCelebrateTimer);
  stackCelebrateTimer = setTimeout(() => stackStats.classList.remove('celebrate', 'cleared', 'medal-1', 'medal-2', 'medal-3'), 1200);
}

function finishStackPlacement(accepted) {
  stackPlacing = false;
  const pending = stackPendingPlace;
  stackPendingPlace = null;
  if (accepted) {
    if (pending) stackMoveSeq.push(pending);
    stackHand.shift();
    if (stackRound) stackRound.placed++;
    telemetry?.track('move', {
      level: currentPuzzle?.id || 'vault',
      attempt: puzzleAttemptCount.get(currentPuzzle?.id || 'vault') || 1,
      action: 'place',
      moves: (stackRound?.removed || 0) + (stackRound?.placed || 0)
    });
    stackScorePending = true;
    syncHandUi();
    stackHelp.textContent = 'Settling…';
    audio?.clink(.26);
  } else {
    stackHelp.textContent = 'Drag or tap open space above the pile.';
  }
  syncUndoButton();
  requestFrame();
}

function awardPuzzleMedal(tier) {
  if (!stackRound || !currentPuzzle || tier <= stackRound.medal) return;
  stackRound.medal = tier;
  stackRound.cleared = true;
  if (tier > levelMedal(currentPuzzle.id)) {
    puzzleMedals[currentPuzzle.id] = tier;
    savePuzzleProgress();
  }
  if (currentPuzzle.isDaily && currentPuzzle.dateLabel) recordDailyWin(currentPuzzle.dateLabel);
  stackMedalSweep = { tier, start: performance.now() };
  const scoreVal = currentPuzzle.goal.type === 'height'
    ? Number(Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter).toFixed(2))
    : stackRound.removed;
  const isWr = checkWorldRecord(currentPuzzle, scoreVal);
  telemetry?.track('medal', {
    level: currentPuzzle.id,
    attempt: puzzleAttemptCount.get(currentPuzzle.id) || 1,
    tier,
    score: scoreVal,
    moves: stackRound.removed + stackRound.placed,
    durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
    silhouette: captureArchSilhouette()
  });
  renderLevelsTree();
  updateStackGoalUi();
  audio?.chime?.(isWr ? 4 : tier);
  vibrate(tier >= 3 ? 18 : 12);
  flashStackStats(tier);
  const name = puzzleCatalog.MEDAL_NAMES[tier];
  const next = puzzleCatalog.nextMedalTarget(currentPuzzle, tier);
  stackHelp.textContent = next && currentPuzzle.goal.type !== 'rescue'
    ? `${name} medal banked! Keep going for ${next.name}, or advance.`
    : `${name} medal banked — ${currentPuzzle.title} mastered!`;
  showStackAction('medal');
  requestFrame();
}

function updateStackRound() {
  archGate = experiment.stackGate;
  archGate2 = experiment.stackGate2 ?? null;
  if (!archGate) return;
  floorOpenedAt = -Infinity;
  if (stackRound?.collapsed) return;
  let top = chamber.floor;
  let count = 0, diameterSum = 0;
  for (const disk of experiment.disks) {
    if (disk.hidden || disk.pinned) continue;
    top = Math.min(top, disk.body.getPosition().y - disk.radius);
    diameterSum += disk.radius * 2;
    count++;
  }
  if (!stackRound) {
    if (!count) return;
    const diam = currentPuzzle?.layout.scoreDiameter ?? (diameterSum / count);
    stackRound = {
      start: top, best: top, diameter: diam, initial: count,
      initialTargetLoad: measureRescueTargetLoad() || 100,
      removed: 0, placed: 0, targetRescued: false, collapsed: false, cleared: false, medal: 0
    };
    stackHelp.textContent = idlePromptFor(currentPuzzle);
    updateStackRecordUi();
    updateStackGoalUi();
    renderLevelsTree();
    requestFrame();
    return;
  }
  if (stackPlacing || stackRestoring) return;
  if (currentPuzzle?.goal.type === 'rescue' && !stackRound.medal) updateStackGoalUi();
  const isExcavate = currentPuzzle?.goal.type === 'excavate';
  const isUnclog = currentPuzzle?.goal.type === 'unclog';
  const removedByPlayer = (isExcavate || isUnclog) ? stackRound.removed : (stackHand.length + (stackRound.discarded || 0));
  const dropped = stackRound.initial - (count + removedByPlayer);
  if (isUnclog) {
    const minDrops = currentPuzzle.goal.minDrops || 8;
    if (dropped >= minDrops && !stackRound.cleared) {
      const tier = puzzleCatalog.medalFor(currentPuzzle, stackRound.removed);
      if (tier > 0) awardPuzzleMedal(tier);
      return;
    }
    if (stackRound.removed > 0 && dropped < minDrops && !stackRound.cleared) {
      stackHelp.textContent = `Flushed ${dropped} of ${minDrops} stones — pull another load-bearing keystone!`;
    }
    if (!simulationMoving() && stackRound.removed >= currentPuzzle.goal.bronze && dropped < minDrops && !stackRound.cleared) {
      stackRound.collapsed = true;
      audio?.collapse?.();
      stackHelp.textContent = `Still jammed after ${stackRound.removed} pulls — undo or restart to find the keystone!`;
      resetButton.textContent = 'Play again';
      showStackAction('collapse');
      requestFrame();
    }
    return;
  }
  const maxAllowedDrop = isExcavate ? 1 : Math.max(3, Math.ceil(stackRound.initial * .05));
  const settled = !simulationMoving();
  let bridgeLostReason = null;
  if (isExcavate && settled && stackRound.removed > 0) {
    if (currentPuzzle.layout.lockedVise) {
      let stressed = 0;
      for (const d of experiment.disks) {
        if (!d.hidden && experiment.loadCounts[d.slot] > 0) stressed++;
      }
      if (count < 2 || stressed < 2) bridgeLostReason = 'Force chain broken — keep a bridge spanning wall to wall!';
    } else if (archGate) {
      let overGap = 0;
      for (const d of experiment.disks) {
        if (d.hidden) continue;
        const px = d.body.getPosition().x;
        if (px > archGate[0] && px < archGate[1]) overGap++;
      }
      if (overGap < 1) bridgeLostReason = 'Bridge demolished — keep an arch spanning the gap!';
    }
  }
  if (dropped >= maxAllowedDrop || bridgeLostReason) {
    stackRound.collapsed = true;
    updateStackGoalUi();
    audio?.collapse?.();
    vibrate(24);
    const bankedName = stackRound.medal ? `${puzzleCatalog.MEDAL_NAMES[stackRound.medal]} banked — ` : '';
    const prefix = bankedName || (stackRound.best < stackRound.start && currentPuzzle?.goal.type === 'height'
      ? `Reached +${((stackRound.start - stackRound.best) / stackRound.diameter).toFixed(1)} — `
      : 'Arch collapsed — ');
    const recentPlace = stackLastPlaced && (!stackLastRemoved || stackLastPlaced.time >= stackLastRemoved.time)
      && performance.now() - stackLastPlaced.time < 4500;
    if (bridgeLostReason) {
      if (stackLastRemoved) stackCollapseMark = { ...stackLastRemoved, time: performance.now() };
      stackHelp.textContent = bankedName ? `${bankedName}${bridgeLostReason}` : bridgeLostReason;
    } else if (recentPlace) {
      stackCollapseMark = { x: stackLastPlaced.x, y: stackLastPlaced.y, radius: stackLastPlaced.radius, wasKeystone: false, time: performance.now() };
      stackHelp.textContent = prefix + (stackLastPlaced.heavy
        ? 'the heavy impact shifted the arch!'
        : 'the dropped disc shifted the arch under load.');
    } else if (stackLastRemoved) {
      stackCollapseMark = { ...stackLastRemoved, time: performance.now() };
      stackHelp.textContent = prefix + (stackLastRemoved.wasKeystone
        ? 'you pulled a load-bearing keystone!'
        : isExcavate ? 'a stone fell — zero drops allowed!' : 'the arch shifted under load.');
    } else {
      stackHelp.textContent = bankedName ? `${bankedName}Arch collapsed.` : 'Arch collapsed.';
    }
    resetButton.textContent = 'Play again';
    showStackAction('collapse');
    const collapseReason = bridgeLostReason ? 'bridge_lost'
      : recentPlace ? 'impact'
      : stackLastRemoved?.wasKeystone ? 'keystone'
      : dropped >= maxAllowedDrop ? 'drop' : 'other';
    const scoreVal = currentPuzzle?.goal.type === 'height'
      ? Number(Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter).toFixed(2))
      : stackRound.removed;
    telemetry?.track('collapse', {
      level: currentPuzzle?.id || 'vault',
      attempt: puzzleAttemptCount.get(currentPuzzle?.id || 'vault') || 1,
      reason: collapseReason,
      dropped,
      score: scoreVal,
      moves: stackRound.removed + stackRound.placed,
      durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
      ...(stackMoveSeq.length ? { meta: { seq: stackMoveSeq.slice(0, 40) } } : {})
    });
    requestFrame();
    return;
  }
  if (settled && currentPuzzle) {
    const g = currentPuzzle.goal;
    if (g.type === 'excavate' && stackRound.removed > 0) {
      const id = currentPuzzle.id;
      const isNewRec = stackRound.removed > currentPuzzleRecord();
      if (isNewRec) {
        puzzleRecords[id] = stackRound.removed;
        savePuzzleProgress();
        updateStackRecordUi();
      }
      const tier = puzzleCatalog.medalFor(currentPuzzle, stackRound.removed);
      if (tier > stackRound.medal) {
        awardPuzzleMedal(tier);
      } else if (isNewRec && stackRound.medal >= 3) {
        const isWr = checkWorldRecord(currentPuzzle, stackRound.removed);
        telemetry?.track('record', {
          level: id,
          attempt: puzzleAttemptCount.get(id) || 1,
          score: stackRound.removed,
          moves: stackRound.removed,
          durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
          silhouette: captureArchSilhouette()
        });
        stackHelp.textContent = isWr
          ? `★ New World Record! ${stackRound.removed} carved with zero drops!`
          : `New record! ${stackRound.removed} carved with zero drops.`;
        audio?.chime?.(isWr ? 4 : 3);
        flashStackStats(3);
        requestFrame();
      }
    } else if (g.type === 'rescue' && stackRound.targetRescued && !stackRound.medal) {
      const tier = puzzleCatalog.medalFor(currentPuzzle, stackRound.removed);
      awardPuzzleMedal(tier || 1);
    }
  }
  if (settled && (stackScorePending || (stackRound.placed > 0 && top < stackRound.best - .02))) {
    const wasPending = stackScorePending;
    stackScorePending = false;
    const delta = (stackRound.start - top) / stackRound.diameter;
    if (top < stackRound.best - .02 && (!currentPuzzle || currentPuzzle.goal.type === 'height')) {
      stackRound.best = top;
      stackHeight.value = `+${delta.toFixed(1)} discs`;
      const id = currentPuzzle?.id || 'vault';
      const isRecord = delta > currentPuzzleRecord() + .05;
      if (isRecord) {
        puzzleRecords[id] = Number(delta.toFixed(2));
        savePuzzleProgress();
        updateStackRecordUi();
      }
      const tier = currentPuzzle?.goal.type === 'height' ? puzzleCatalog.medalFor(currentPuzzle, delta) : 0;
      if (tier > stackRound.medal) {
        awardPuzzleMedal(tier);
      } else {
        const isWr = isRecord && stackRound.medal >= 3 && checkWorldRecord(currentPuzzle, delta);
        if (isRecord && stackRound.medal >= 1) {
          telemetry?.track('record', {
            level: id,
            attempt: puzzleAttemptCount.get(id) || 1,
            score: Number(delta.toFixed(2)),
            moves: stackRound.removed + stackRound.placed,
            durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
            silhouette: captureArchSilhouette()
          });
        }
        stackHelp.textContent = isWr
          ? `★ New World Record! +${delta.toFixed(1)} discs`
          : isRecord ? `New record! +${delta.toFixed(1)} discs` : `New best! +${delta.toFixed(1)} discs`;
        audio?.chime?.(isWr ? 4 : isRecord ? 3 : 1);
        flashStackStats(0);
        requestFrame();
      }
    } else if (wasPending) {
      if (stackRound.medal && currentPuzzle) {
        const name = puzzleCatalog.MEDAL_NAMES[stackRound.medal];
        const next = puzzleCatalog.nextMedalTarget(currentPuzzle, stackRound.medal);
        stackHelp.textContent = next && currentPuzzle.goal.type !== 'rescue'
          ? `${name} banked — aim for ${next.name} (+${next.value.toFixed(1)}).`
          : `${name} medal banked — ${currentPuzzle.title} mastered!`;
      } else {
        stackHelp.textContent = idlePromptFor(currentPuzzle);
      }
    }
  }
}

function placeStackDisc(point) {
  if (!canPlaceInPuzzle() || !stackHand.length || stackPlacing) return;
  if (!gesture?.lifted) pushStackUndo();
  const item = stackHand[0];
  stackPlacing = true;
  syncUndoButton();
  stackLastPlaced = { x: point.x, y: point.y, radius: item.radius, heavy: item.heavy, time: performance.now() };
  stackPendingPlace = ['p', Math.round(point.x * 100) / 100, Math.round(point.y * 100) / 100, Math.round(item.radius * 100) / 100, item.heavy ? 1 : 0];
  if (experiment.threaded) experiment.placeOnStack(point.x, point.y, item.radius, item.density);
  else {
    const disk = experiment.placeOnStack(point.x, point.y, item.radius, item.density);
    finishStackPlacement(Boolean(disk));
    if (disk) { quietTicks = 0; framesLeft = 420; }
  }
}

function updateSelectionButton() {
  deleteSelectedButton.hidden = selectedDiscs.size === 0;
  deleteSelectedButton.textContent = `Remove selected (${selectedDiscs.size})`;
}

function pruneSelection() {
  const size = selectedDiscs.size;
  for (const disk of selectedDiscs) {
    if (disk.hidden || experiment.disks[disk.slot] !== disk) selectedDiscs.delete(disk);
  }
  if (selectedDiscs.size !== size) {
    updateSelectionButton();
    boardDirty = true;
  }
}

function requestFrame(redrawBoard = true) {
  boardDirty ||= redrawBoard;
  if (!scheduled) {
    scheduled = true;
    requestAnimationFrame(render);
  }
}

function resize(fresh = false) {
  const rect = boardRect = board.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const compact = isCompactScreen();
  ratio = Math.min(devicePixelRatio || 1, compact || jitless ? 1.75 : 2.5);
  const newWidth = Math.round(rect.width * ratio);
  const newHeight = Math.round(rect.height * ratio);
  const floorInset = stackGame ? 0 : Math.max(10, rect.bottom - readout.getBoundingClientRect().top + 8) * ratio;
  topToolsOffset = Math.max(44, topTools.getBoundingClientRect().bottom - rect.top + 24);
  if (!fresh && scale && board.width === newWidth && board.height === newHeight) return;
  if (board.width !== newWidth) board.width = newWidth;
  if (board.height !== newHeight) board.height = newHeight;
  if (fresh) preferredCssScale = undefined;
  const previous = fresh ? null : experiment;

  const wideArchView = stackGame || (showingArchDemo && pusherAxis === 'y');
  let occupiedTop = wideArchView ? archLayout.top : chamber.floor - height;
  let occupiedRight = previous?.homeRight ?? chamber.right;
  for (const disk of previous?.disks || []) {
    const pos = disk.body.getPosition();
    occupiedTop = Math.min(occupiedTop, pos.y - disk.radius - .03);
    occupiedRight = Math.max(occupiedRight, pos.x + disk.radius + .03);
  }
  if (showingArchDemo) {
    occupiedTop = Math.min(archLayout.top, occupiedTop);
    occupiedRight = archLayout.right;
  }
  const leftMargin = Math.round((stackGame ? (compact ? 12 : 28) : 14) * ratio);
  const fallSpace = wideArchView ? Math.round(Math.min(newHeight * (stackGame ? .12 : .15), (stackGame ? 102 : 120) * ratio)) : 0;
  let stackHudSpace = 0;
  if (stackGame) {
    const topBarBottom = topTools.getBoundingClientRect().bottom - rect.top;
    stackHudSpace = Math.round(Math.max(rect.width < 640 ? 54 : 32, topBarBottom * (rect.width < 640 ? 1.0 : .55)) * ratio);
  } else if (wideArchView) {
    stackHudSpace = Math.round((compact ? 175 : 80) * ratio);
  }
  const rightBay = Math.round((stackGame ? (compact ? 12 : 28) : waterfall || pusherAxis === 'y' ? 14 : Math.min(48, Math.max(28, rect.width * .055))) * ratio);
  const usableWidth = Math.max(1, newWidth - leftMargin - rightBay);
  const fit = Math.min(usableWidth / (occupiedRight - chamber.left),
    Math.max(1, newHeight - floorInset - fallSpace - stackHudSpace) / (chamber.floor - occupiedTop));
  preferredCssScale ??= fit / ratio;
  scaleX = scale = wideArchView ? fit : Math.min(preferredCssScale * ratio, fit);
  const sideInset = wideArchView
    ? Math.max(leftMargin, (newWidth - (archLayout.right - chamber.left) * scaleX) / 2)
    : showingArchDemo
    ? Math.max(leftMargin, (newWidth - (archLayout.right - chamber.left) * scaleX - rightBay * .5) / 2)
    : leftMargin;
  offsetX = sideInset - chamber.left * scaleX;
  offsetY = board.height - floorInset - fallSpace - chamber.floor * scale;
  trayTop = showingArchDemo ? archLayout.top : -offsetY / scale;
  trayRight = showingArchDemo ? archLayout.right
    : (waterfall || pusherAxis === 'y') && previous ? previous.homeRight : chamber.left + usableWidth / scale;
  housingRight = trayRight + rightBay / scale;
  leftJawPaint = rightPostPaint = null;
  if (previous?.setTrayBounds(trayTop, trayRight)) {
    quietTicks = 0;
    framesLeft = Math.max(framesLeft, 420);
  }
  pathSnapshot = null;
  keystoneSnapshot = null;
  stressRevision++;
  opticsDirty = true;
  requestFrame();
}

function simulationMoving() {
  return experiment.threaded ? experiment.running : Boolean(framesLeft || experiment.push);
}

function overlaysMoving() {
  const position = experiment.piston.getPosition()[pusherAxis];
  return !gpuScene || stackGame || (waterfall ? experiment.drainOpening !== lastDrainOpening
    : Math.abs(position - lastPistonPosition) > 1e-4) || pathsEnabled || keystoneEnabled ||
    Boolean(floating.length || selectedDiscs.size || stackHoverPoint || stackHoverDisk ||
      (selected && (gesture?.mode !== 'push' || !gesture.moved)));
}

function syncViseLoad() {
  if (!directVise || !experiment) return false;
  const level = Math.max(0, Math.min(100, Math.round(experiment.plateLoad ?? 0)));
  const previous = Number(pressure.value);
  if (level === previous) return false;
  if (gesture?.mode === 'pressure' && ((level === 0 && previous !== 0) || (level === 100 && previous !== 100) ||
      (previous < 50 && level >= 50) || (previous > 50 && level <= 50))) {
    vibrate(6);
    audio?.detent(level);
  }
  pressure.value = level;
  syncSlider(pressure);
  pressureValue.textContent = level + '%';
  return true;
}

function workerUpdated(result) {
  if (result && 'placementAccepted' in result) {
    finishStackPlacement(result.placementAccepted);
    return;
  }
  if (result?.full) {
    notice.textContent = 'Tray full. Remove a disc first.';
    notice.hidden = false;
    return;
  }
  if (result?.restored) stackRestoring = false;
  hasSnapshot = true;
  const loadChanged = syncViseLoad();
  sampleAudioTelemetry();
  if (meter && experiment.threaded) {
    meter.hidden = false;
    const now = performance.now(), tick = experiment.tick;
    if (!experiment.running) {
      meter.textContent = 'Physics resting';
      meterStart = undefined;
    } else if (meterStart === undefined) {
      meterStart = now;
      meterTick = tick;
    } else if (now - meterStart >= 350) {
      const speed = (tick - meterTick) * (experiment.timeStep || physicsTimeStep) * 1000 / (now - meterStart);
      meter.textContent = speed.toFixed(2) + '× physics · ' + Math.round(experiment.debt * 1000) + ' ms clock debt';
      meterStart = now;
      meterTick = tick;
    }
  }
  if (selected && !experiment.disks.includes(selected)) selected = null;
  pruneSelection();
  stressRevision++;
  opticsDirty = true;
  if (Number(count.dataset.count) !== experiment.disks.length) {
    refinementIndex = 0;
    pathSnapshot = null;
  keystoneSnapshot = null;
    updateCount();
  }
  maybeOpenArchFloor();
  if (stackGame) updateStackRound();
  requestFrame(overlaysMoving() || loadChanged);
}

function resetStackRound() {
  stage.classList.remove('is-collapsed');
  if (stackRound && stackRoundStartedAt && performance.now() - stackRoundStartedAt < 3000) {
    telemetry?.track('signal', { level: currentPuzzle?.id || 'vault', action: 'rage_restart', meta: { rageRestart: true } });
  }
  if (currentPuzzle && stackLiftedThisRun.size) {
    stackPrevLiftedByLevel.set(currentPuzzle.id, new Set(stackLiftedThisRun));
  }
  stackLiftedThisRun = new Set();
  stackMoveSeq = [];
  if (stackGame && currentPuzzle) {
    const wantLinear = Boolean(currentPuzzle.layout?.linearPolarizer);
    if (circularOptics === wantLinear) {
      circularOptics = !wantLinear;
      if (wantLinear && typeof currentPuzzle.layout.initialPolarizerDeg === 'number' && filterAngle) {
        filterAngle.value = String(currentPuzzle.layout.initialPolarizerDeg);
      } else if (!wantLinear && filterAngle) {
        filterAngle.value = '90';
      }
      updateFilters?.();
    }
  }
  stackPrevLiftedIds = currentPuzzle ? (stackPrevLiftedByLevel.get(currentPuzzle.id) || new Set()) : new Set();
  stackRound = undefined;
  continuumSession = null;
  if (stackGame && currentPuzzle?.engine === 'continuum' && typeof forceContinuumPuzzles !== 'undefined') {
    stackRound = { start: 0, best: 0, diameter: 1, initial: 1, removed: 0, placed: 0, targetRescued: false, collapsed: false, cleared: false, medal: 0 };
    continuumSession = forceContinuumPuzzles.createContinuumPuzzleSession(currentPuzzle, {
      onStressCreak: (t, pan) => audio?.stressCreak?.(t, pan),
      onDetent: lvl => audio?.detent?.(lvl),
      onLift: (wx, heavy) => audio?.lift?.(panAt(wx), heavy),
      onClink: str => audio?.clink?.(str),
      onUndoChange: () => syncUndoButton(),
      onFracture: info => {
        if (!stackRound) return;
        stackRound.collapsed = true;
        audio?.glassCrack?.(0);
        vibrate(28);
        stackHelp.textContent = info.reason === 'hogging_tension'
          ? 'Top fiber snapped in hogging tension! Undo to balance the counterweights.'
          : 'V-notch snapped in tension! Undo and drop brass counterweights on the ends.';
        resetButton.textContent = 'Play again';
        showStackAction('collapse');
        telemetry?.track('collapse', {
          level: currentPuzzle.id,
          attempt: puzzleAttemptCount.get(currentPuzzle.id) || 1,
          reason: info.reason,
          score: info.span,
          moves: continuumSession?.moveCount || 0,
          durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
          meta: { seq: info.seq, cwUsed: info.cwUsed, fractureCount: info.fractureCount, femMs: info.femMs }
        });
        requestFrame(true);
      },
      onStableSpan: (span, info) => {
        if (!currentPuzzle || !stackRound || stackRound.collapsed) return;
        const id = currentPuzzle.id;
        const prevRec = puzzleRecords[id] || 0;
        const isRecord = span > prevRec + 0.02;
        if (isRecord) {
          puzzleRecords[id] = span;
          savePuzzleProgress();
        }
        const tier = puzzleCatalog.medalFor(currentPuzzle, span);
        const isWr = checkWorldRecord(currentPuzzle, span);
        if (tier > stackRound.medal) {
          stackRound.medal = tier;
          stackRound.cleared = true;
          if (tier > (puzzleMedals[id] || 0)) puzzleMedals[id] = tier;
          savePuzzleProgress();
          renderLevelsTree();
          audio?.chime?.(isWr ? 4 : tier);
          vibrate(tier >= 3 ? 18 : 12);
          stackMedalSweep = { tier, start: performance.now() };
          const name = puzzleCatalog.MEDAL_NAMES[tier];
          const next = puzzleCatalog.nextMedalTarget(currentPuzzle, tier);
          const spanLabel = formatSpanHuman(currentPuzzle, span);
          stackHelp.textContent = isWr
            ? `★ New World Record · ${spanLabel} (${name})`
            : next ? `${name} banked (${spanLabel}) — push for ${next.name} (${formatSpanHuman(currentPuzzle, next.value)})`
            : `${name} mastered (${spanLabel})`;
          showStackAction('medal');
          telemetry?.track('medal', {
            level: id,
            attempt: puzzleAttemptCount.get(id) || 1,
            tier,
            score: span,
            moves: continuumSession?.moveCount || 0,
            durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
            silhouette: info.silhouette,
            meta: { cwUsed: info.cwUsed, fractureCount: info.fractureCount, femMs: info.femMs }
          });
        } else if (isRecord || isWr) {
          audio?.chime?.(isWr ? 4 : 3);
          const spanLabel = formatSpanHuman(currentPuzzle, span);
          stackHelp.textContent = isWr ? `★ New World Record · ${spanLabel}` : `Personal best · ${spanLabel}`;
          telemetry?.track('record', {
            level: id,
            attempt: puzzleAttemptCount.get(id) || 1,
            score: span,
            moves: continuumSession?.moveCount || 0,
            durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
            silhouette: info.silhouette,
            meta: { cwUsed: info.cwUsed, fractureCount: info.fractureCount, femMs: info.femMs }
          });
        }
        requestFrame(true);
      }
    });
    syncUndoButton();
  }
  stackFirstMoveSent = false;
  stackRoundStartedAt = performance.now();
  const lvlId = currentPuzzle?.id || 'vault';
  const attempt = (puzzleAttemptCount.get(lvlId) || 0) + 1;
  puzzleAttemptCount.set(lvlId, attempt);
  telemetry?.track('level_start', { level: lvlId, attempt });
  stackPlacing = stackScorePending = stackRestoring = false;
  stackHoverPoint = stackHoverDisk = stackLastRemoved = stackLastPlaced = stackCollapseMark = stackPinnedFlash = stackMedalSweep = null;
  stackHand.length = 0;
  stackUndoHistory.length = 0;
  syncHandUi();
  stackHeight.value = '+0.0 stones';
  const activeFriend = friendGhost && (!friendGhost.level || friendGhost.level === lvlId) ? friendGhost : null;
  if (continuumSession) {
    stackHelp.textContent = lvlId === 'roman'
      ? 'Remove the brass centering blocks beneath the arch.'
      : lvlId === 'wedge'
      ? 'Slide the soft wedge beneath the slab to extend the overhang.'
      : 'Slide supports outward — place brass weights on the ends to relieve notch stress.';
  } else if (activeFriend) {
    stackHelp.textContent = `Challenging a friend's ${formatGlobalScore(currentPuzzle, activeFriend.score)} arch — beat their ghost silhouette!`;
  } else {
    stackHelp.textContent = 'Setting the arch…';
  }
  resetButton.textContent = 'Restart';
  showStackAction(null);
  updateStackRecordUi();
  updateStackGoalUi();
  renderLevelsTree();
  updateBoardCursor();
  syncUndoButton();
}

function reset(demo = false) {
  showingArchDemo = demo || stackGame;
  const topArch = demo && pusherAxis === 'y';
  archLayout = stackGame ? (currentPuzzle?.layout ?? forceModel.stackLayout) : topArch ? forceModel.topArchLayout : sideArchLayout;
  if (stackGame) resetStackRound();
  hasSnapshot = false;
  directVise = false;
  if (gesture && board.hasPointerCapture(gesture.pointer)) board.releasePointerCapture(gesture.pointer);
  cancelArchOpening();
  archGate = null;
  archGate2 = null;
  archPulled = 0;
  localTick = 0;
  floorOpenedAt = null;
  lastPlateTap = -Infinity;
  pathSnapshot = null;
  keystoneSnapshot = null;
  hint.hidden = showingArchDemo;
  resize(true);
  experiment?.dispose?.();
  meterStart = undefined;
  const target = showingArchDemo ? (archLayout.target || 32) : targetDiscs;
  const neededCapacity = Math.ceil(Math.max(maxDiscs, target + 40) / 16) * 16;
  if (neededCapacity > trayCapacity) {
    renderGpuOptics?.dispose?.();
    trayCapacity = neededCapacity;
    tileOwners = new Array(trayCapacity);
    tileSizes = new Uint8Array(trayCapacity);
    renderGpuOptics = createGpuOptics(opticalLayer, trayCapacity);
    gpuScene = Boolean(renderGpuOptics?.drawsScene);
    stage.classList?.toggle('gpu-scene', gpuScene);
  }
  const options = { trayTop, bulkRight: trayRight, target, capacity: trayCapacity, topArch,
    speed: timeMultiplier, pathsEnabled: pathsEnabled || keystoneEnabled || stackGame, bidisperse, timeStep: physicsTimeStep,
    topPusher: !waterfall && pusherAxis === 'y', waterfall, stackGame, puzzleId: stackGame ? currentPuzzle?.id : null };
  const makeFallback = () => {
    experiment = forceCircleExperiment.createCircleExperiment(options);
    experiment.setPaths(pathsEnabled || keystoneEnabled || stackGame);
    framesLeft = 420;
  };
  if (typeof Worker !== 'undefined') {
    try {
      experiment = createThreadedCircleExperiment(options, workerUpdated, () => {
        if (stackGame) resetStackRound();
        makeFallback();
        workerUpdated();
      });
    } catch {
      makeFallback();
    }
  } else {
    makeFallback();
  }
  stressRevision++;
  tileOwners.fill(null);
  lastOpticsAt = -Infinity;
  refinementIndex = 0;
  gesture = selected = null;
  selectedDiscs.clear();
  updateSelectionButton();
  floating = [];
  framesLeft = experiment.threaded ? 0 : 420;
  resetButton.hidden = !(demo || stackGame);
  floorButton.disabled = false;
  floorButton.textContent = 'Open floor';
  const wantLinear = Boolean(stackGame && currentPuzzle?.layout?.linearPolarizer);
  circularOptics = !wantLinear;
  filterAngle.value = wantLinear ? (currentPuzzle.layout.initialPolarizerDeg ?? 0) : (waterfall ? 84 : 90);
  filterAngle.dispatchEvent(new Event('input'));
  updateFilters();
  const initialPressure = stackGame ? 0 : waterfall || pusherAxis === 'y' ? 0 : defaultPressure;
  pressure.value = initialPressure;
  friction.value = defaultFriction;
  syncSlider(pressure);
  syncSlider(friction);
  syncSlider(tempo);
  frictionValue.textContent = defaultFriction + '%';
  pressureValue.textContent = initialPressure + '%';
  notice.hidden = true;
  accumulator = 0;
  quietTicks = 0;
  lastFrame = 0;
  updateCount();
  requestFrame();
}

function roundedRect(x, y, w, h, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function plateHandle(position) {
  const css = ratio / scale;
  const size = 40 * css;
  if (pusherAxis === 'y') {
    return { x: (chamber.left + trayRight) / 2, y: position + size * .26, size };
  }
  const minimumY = trayTop + topToolsOffset * css;
  return {
    x: Math.max(chamber.left + size * .65, Math.min(position - size * .18, trayRight - size * .42)),
    y: Math.min(chamber.floor - size * .75, Math.max(minimumY, trayTop + (chamber.floor - trayTop) * .55)),
    size
  };
}

function drawActuator(plateX, handle, stanchionX) {
  const level = Number(pressure.value) / 100;
  const start = plateX + pistonHalfWidth, end = stanchionX;
  const span = end - start;
  if (span <= .05) return;
  const y = handle.y, radius = Math.min(handle.size * .18, .28);
  // Central dark leadscrew rod + live amber load-cell bar (visible even when pile is jammed).
  roundedRect(start - .03, y - radius * .36, span + .06, radius * .72, radius * .22, '#2d332c', '#575d52');
  if (directVise && span > .15) {
    ctx.beginPath();
    const pitch = Math.max(.09, radius * .48);
    for (let tx = start + pitch; tx < end - pitch * .5; tx += pitch) {
      ctx.moveTo(tx, y - radius * .30);
      ctx.lineTo(tx - pitch * .32, y + radius * .30);
    }
    ctx.strokeStyle = '#757d6e99';
    ctx.lineWidth = Math.max(.016, radius * .09);
    ctx.stroke();
  }
  if (level > .01) {
    const loadW = Math.max(.04, span * level);
    roundedRect(end - loadW, y - radius * .22, loadW, radius * .44, radius * .15,
      `hsl(${44 - level * 14} ${72 + 20 * level}% ${52 + 12 * level}% / ${.38 + .5 * level})`);
  }
  // End mounting collars at piston back and outer stanchion.
  const collarW = Math.min(.10, span * .12);
  roundedRect(start, y - radius * .92, collarW, radius * 1.84, radius * .2, '#626758', '#989b87');
  roundedRect(end - collarW, y - radius * .92, collarW, radius * 1.84, radius * .2, '#626758', '#989b87');

  // Continuous helical tension spring spanning the full bay from piston to stanchion.
  const springStart = start + collarW * .85, springEnd = end - collarW * .85;
  const springSpan = springEnd - springStart;
  if (springSpan <= .04) return;
  const turns = Math.min(11, Math.max(3, Math.floor(springSpan / (radius * .95))));
  const step = springSpan / turns;
  const wireWidth = Math.max(.028, radius * .22);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // Back coil pass for subtle 3D depth.
  ctx.beginPath();
  for (let turn = 0; turn < turns; turn++) {
    ctx.moveTo(springStart + (turn + .25) * step, y - radius);
    ctx.lineTo(springStart + (turn + .75) * step, y + radius);
  }
  ctx.strokeStyle = `hsl(${46 - level * 14} ${18 + 38 * level}% ${28 + 10 * level}%)`;
  ctx.lineWidth = wireWidth * 1.05;
  ctx.stroke();
  // Front coil pass warming into amber as side pressure rises.
  ctx.beginPath();
  ctx.moveTo(springStart, y);
  for (let turn = 0; turn < turns; turn++) {
    ctx.lineTo(springStart + (turn + .25) * step, y - radius);
    ctx.moveTo(springStart + (turn + .75) * step, y + radius);
    ctx.lineTo(springStart + (turn + 1) * step, turn + 1 === turns ? y : y - radius);
  }
  ctx.strokeStyle = `hsl(${54 - level * 20} ${24 + 68 * level}% ${50 + 18 * level}%)`;
  ctx.lineWidth = wireWidth;
  ctx.stroke();
}

function drawTopActuator(plateY, handle) {
  const level = Math.max(Number(pressure.value) / 100, directVise ? Math.min(1, (experiment.plateLoad ?? 0) / 100) : 0);
  const start = trayTop, end = plateY - pistonHalfWidth;
  const span = end - start;
  if (span <= .08) return;
  const x = handle.x, radius = Math.min(handle.size * .18, .26);
  roundedRect(x - radius * .36, start, radius * .72, span + .03, radius * .22, '#2d332c', '#575d52');
  if (directVise && span > .15) {
    ctx.beginPath();
    const pitch = Math.max(.10, radius * .50);
    for (let ty = start + pitch; ty < end - pitch * .5; ty += pitch) {
      ctx.moveTo(x - radius * .30, ty);
      ctx.lineTo(x + radius * .30, ty - pitch * .32);
    }
    ctx.strokeStyle = '#757d6e99';
    ctx.lineWidth = Math.max(.016, radius * .09);
    ctx.stroke();
  }
  if (level > .01) {
    const loadH = Math.max(.04, span * level);
    roundedRect(x - radius * .22, start, radius * .44, loadH, radius * .15,
      `hsl(${44 - level * 14} ${72 + 20 * level}% ${52 + 12 * level}% / ${.38 + .5 * level})`);
  }
  const collarH = Math.min(.10, span * .12);
  roundedRect(x - radius * .92, start, radius * 1.84, collarH, radius * .2, '#626758', '#989b87');
  roundedRect(x - radius * .92, end - collarH, radius * 1.84, collarH, radius * .2, '#626758', '#989b87');
  const springStart = start + collarH * .85, springEnd = end - collarH * .85;
  const springSpan = springEnd - springStart;
  if (springSpan <= .05) return;
  const turns = Math.min(9, Math.max(3, Math.floor(springSpan / (radius * 1.05))));
  const step = springSpan / turns;
  const wireWidth = Math.max(.026, radius * .20);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let turn = 0; turn < turns; turn++) {
    ctx.moveTo(x - radius, springStart + (turn + .25) * step);
    ctx.lineTo(x + radius, springStart + (turn + .75) * step);
  }
  ctx.strokeStyle = `hsl(${46 - level * 14} ${18 + 38 * level}% ${28 + 10 * level}%)`;
  ctx.lineWidth = wireWidth * 1.05;
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x, springStart);
  for (let turn = 0; turn < turns; turn++) {
    ctx.lineTo(x - radius, springStart + (turn + .25) * step);
    ctx.moveTo(x + radius, springStart + (turn + .75) * step);
    ctx.lineTo(turn + 1 === turns ? x : x - radius, springStart + (turn + 1) * step);
  }
  ctx.strokeStyle = `hsl(${54 - level * 20} ${24 + 68 * level}% ${50 + 18 * level}%)`;
  ctx.lineWidth = wireWidth;
  ctx.stroke();
}

function drawShutter(now, jawWidth) {
  const progress = floorOpenedAt === null ? 0 : reduceMotion.matches ? 1 :
    Math.max(0, Math.min(1, (now - floorOpenedAt) / 270));
  const open = progress < 1 ? 1 - (1 - progress) ** 3 : 1;
  const innerRight = chamberInnerRight();
  const width = innerRight - chamber.left;
  const lip = Math.max(.12, 5 * ratio / scale);
  // Subtle recessed floor rail tracks under the left/right stanchions.
  roundedRect(chamber.left - jawWidth, chamber.floor - .01, jawWidth + .06, lip + .04, .03, '#2d322b', '#696f62');
  const rightRailW = stackGame ? jawWidth + .06 : housingRight - innerRight + .06;
  roundedRect(innerRight - .06, chamber.floor - .01, rightRailW, lip + .04, .03, '#2d322b', '#696f62');
  if (archGate && archGate2) {
    // Twin-span viaduct: left abutment, central masonry pier, right abutment.
    const [g1L, g1R] = archGate;
    const [g2L, g2R] = archGate2;
    if (g1L > chamber.left + .05) {
      roundedRect(chamber.left, chamber.floor, g1L - chamber.left, lip + .03, .03, '#4c5347', '#9c9e89');
    }
    if (g2L > g1R + .05) {
      roundedRect(g1R, chamber.floor, g2L - g1R, lip + .04, .03, '#575e50', '#b2b49d');
    }
    if (innerRight > g2R + .05) {
      roundedRect(g2R, chamber.floor, innerRight - g2R, lip + .03, .03, '#4c5347', '#9c9e89');
    }
  } else if (archGate) {
    // Draw solid machined masonry abutments on left/right + sliding central arch trapdoor.
    const [gL, gR] = archGate;
    const gateW = Math.max(0, Math.min(innerRight, gR) - Math.max(chamber.left, gL));
    if (open < 1 && gateW > .05) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(gL, chamber.floor - .02, gateW, lip * 2);
      ctx.clip();
      const seg = gateW / 8;
      for (let i = 0; i < 8; i++) {
        const shift = (i < 4 ? -1 : 1) * open * gateW * .56;
        roundedRect(gL + i * seg + shift, chamber.floor, seg - .016, lip,
          .025, i % 2 ? '#444a40' : '#53594c', '#8b8e7b');
      }
      ctx.restore();
    }
    // Solid left & right corner abutments anchoring the catenary arch (omitted on 100%-open-floor puzzles).
    if (gL > chamber.left + .05) {
      roundedRect(chamber.left, chamber.floor, gL - chamber.left, lip + .03, .03, '#4c5347', '#9c9e89');
    }
    if (innerRight > gR + .05) {
      roundedRect(gR, chamber.floor, innerRight - gR, lip + .03, .03, '#4c5347', '#9c9e89');
    }
  } else {
    ctx.save();
    ctx.beginPath();
    ctx.rect(chamber.left, chamber.floor - .02, width, lip * 2);
    ctx.clip();
    const segment = width / 14;
    for (let i = 0; i < 14; i++) {
      const shift = (i < 7 ? -1 : 1) * open * width * .54;
      roundedRect(chamber.left + i * segment + shift, chamber.floor, segment - .018, lip,
        .028, i % 2 ? '#444a40' : '#53594c', '#8b8e7b');
    }
    ctx.restore();
  }
}

function drawRubberSide(face, outward) {
  const width = .12;
  roundedRect(face + Math.min(0, width * outward), trayTop, width, chamber.floor - trayTop,
    .035, '#252925', '#535d54');
}

function drawChamber(now) {
  if (!gpuScene && !trayPattern) {
    const tile = document.createElement('canvas');
    tile.width = tile.height = 64;
    const g = tile.getContext('2d');
    g.strokeStyle = 'rgba(116, 152, 144, 0.20)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(0, .5); g.lineTo(64, .5);
    g.moveTo(.5, 0); g.lineTo(.5, 64);
    g.stroke();
    g.strokeStyle = 'rgba(116, 152, 144, 0.08)';
    for (let k = 16; k < 64; k += 16) {
      g.beginPath();
      g.moveTo(0, k + .5); g.lineTo(64, k + .5);
      g.moveTo(k + .5, 0); g.lineTo(k + .5, 64);
      g.stroke();
    }
    trayPattern = ctx.createPattern(tile, 'repeat');
    trayPattern.setTransform(new DOMMatrix().scale(1 / 64));
  }
  const innerRight = chamberInnerRight();
  if (!gpuScene) {
    const bx0 = stackGame ? -offsetX / scaleX : chamber.left;
    const bx1 = stackGame ? (board.width - offsetX) / scaleX : innerRight;
    const by0 = stackGame ? -offsetY / scale : trayTop;
    const by1 = stackGame ? (board.height - offsetY) / scale : chamber.floor;
    const cx = (bx0 + bx1) / 2, cy = by0 + (by1 - by0) * .56;
    const rad = Math.max(bx1 - bx0, by1 - by0) * .72;
    const bg = ctx.createRadialGradient(cx, cy, .2, cx, cy, rad);
    const bright = lens ? filters.baseline * .58 : .5;
    bg.addColorStop(0, `rgb(${Math.round(44 + 78 * bright)}, ${Math.round(62 + 74 * bright)}, ${Math.round(60 + 68 * bright)})`);
    bg.addColorStop(1, `rgb(${Math.round(20 + 54 * bright)}, ${Math.round(28 + 58 * bright)}, ${Math.round(28 + 54 * bright)})`);
    ctx.fillStyle = bg;
    ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
    ctx.fillStyle = trayPattern;
    ctx.fillRect(bx0, by0, bx1 - bx0, by1 - by0);
  }
  const jawWidth = Math.max(.14, 10 * ratio / scale);
  if (waterfall) {
    const right = trayRight - .46;
    drawRubberSide(chamber.left, -1);
    drawRubberSide(right, 1);
    lastDrainOpening = experiment.drainOpening;
    const inset = (right - chamber.left) * (1 - (lastDrainOpening || .74)) / 2;
    const lip = Math.max(.11, 4 * ratio / scale);
    if (inset > 0) {
      const paint = ctx.createLinearGradient(0, chamber.floor, 0, chamber.floor + lip);
      paint.addColorStop(0, '#acaa91');
      paint.addColorStop(.35, '#5e6657');
      paint.addColorStop(1, '#252e27');
      ctx.lineWidth = .026;
      roundedRect(chamber.left, chamber.floor, inset, lip, .04, paint, '#838671');
      roundedRect(right - inset, chamber.floor, inset, lip, .04, paint, '#838671');
    }
    return;
  }
  const stanchionX = housingRight - jawWidth;
  ctx.lineWidth = .026;
  const position = experiment.piston.getPosition()[pusherAxis];
  lastPistonPosition = position;
  if (pusherAxis === 'y') {
    const handle = plateHandle(position);
    drawShutter(now, jawWidth);
    const trayHeight = chamber.floor - trayTop;
    roundedRect(chamber.left - jawWidth, trayTop, jawWidth, trayHeight, .04, '#5e6455', '#838671');
    roundedRect(trayRight, trayTop, jawWidth, trayHeight, .04, '#5e6455', '#838671');
    const width = trayRight - chamber.left;
    ctx.fillStyle = '#0e120fc0';
    ctx.fillRect(chamber.left, trayTop, width, Math.max(0, position - pistonHalfWidth - trayTop));
    drawTopActuator(position, handle);
    const paint = ctx.createLinearGradient(0, position - pistonHalfWidth, 0, position + pistonHalfWidth);
    paint.addColorStop(0, '#373f34');
    paint.addColorStop(.79, '#676b55');
    paint.addColorStop(1, '#9d997a');
    roundedRect(chamber.left, position - pistonHalfWidth, width, 2 * pistonHalfWidth, .09, paint, '#838671');
    drawRubberSide(chamber.left, -1);
    drawRubberSide(trayRight, 1);
    roundedRect(chamber.left, position + pistonHalfWidth - .12, width, .12, .035, '#252925', '#535d54');
    drawPlateHandle(handle);
    return;
  }
  if (stackGame) {
    const rightWall = position - pistonHalfWidth;
    const worldLeft = -offsetX / scaleX;
    const worldRight = (board.width - offsetX) / scaleX;
    const worldTop = -offsetY / scale;
    const worldBottom = (board.height - offsetY) / scale;
    const css = ratio / scale;
    const jawW = Math.max(.34, 14 * css);
    const deckH = Math.max(.42, 18 * css);
    const lip = Math.max(.12, 5 * css);

    ctx.save();
    // 1. Recessed drop-chute cutout shadow ONLY beneath the open floor gap(s) in the full-screen optical bench.
    const drawCutout = (x0, x1) => {
      if (x1 - x0 <= .05) return;
      const chute = ctx.createLinearGradient(0, chamber.floor, 0, worldBottom);
      chute.addColorStop(0, 'rgba(6, 10, 9, 0.42)');
      chute.addColorStop(.55, 'rgba(5, 8, 7, 0.58)');
      chute.addColorStop(1, 'rgba(3, 5, 4, 0.78)');
      ctx.fillStyle = chute;
      ctx.fillRect(x0, chamber.floor, x1 - x0, Math.max(0, worldBottom - chamber.floor));
      ctx.strokeStyle = 'rgba(148, 168, 156, 0.25)';
      ctx.lineWidth = Math.max(.018, 1.1 * css);
      ctx.beginPath();
      ctx.moveTo(x0, chamber.floor); ctx.lineTo(x0, worldBottom);
      ctx.moveTo(x1, chamber.floor); ctx.lineTo(x1, worldBottom);
      ctx.stroke();
    };
    if (archGate && archGate2) {
      drawCutout(archGate[0], archGate[1]);
      drawCutout(archGate2[0], archGate2[1]);
    } else if (archGate) {
      drawCutout(archGate[0], archGate[1]);
    } else {
      drawCutout(chamber.left, rightWall);
    }

    // 2. Machined horizontal bench floor-deck beams & central masonry pier anchoring the abutments.
    const drawDeckBeam = (x0, x1) => {
      const w = x1 - x0;
      if (w <= .04) return;
      const g = ctx.createLinearGradient(0, chamber.floor, 0, chamber.floor + deckH);
      g.addColorStop(0, '#5a6152');
      g.addColorStop(.28, '#363c33');
      g.addColorStop(1, '#1d221e');
      roundedRect(x0, chamber.floor, w, deckH, .04, g, '#888c79');
      // Subtle recessed rail channel + hex bolts along the deck beam.
      ctx.fillStyle = '#151916';
      ctx.fillRect(x0 + .08, chamber.floor + deckH * .52, Math.max(0, w - .16), deckH * .22);
      const boltStep = 1.6;
      ctx.fillStyle = '#9aa08c';
      for (let bx = x0 + .55; bx < x1 - .35; bx += boltStep) {
        ctx.beginPath();
        ctx.arc(bx, chamber.floor + deckH * .63, Math.max(.04, 2 * css), 0, Math.PI * 2);
        ctx.fill();
      }
    };
    if (archGate && archGate2) {
      drawDeckBeam(worldLeft, archGate[0]);
      drawDeckBeam(archGate[1], archGate2[0]);
      drawDeckBeam(archGate2[1], worldRight);
    } else if (archGate) {
      drawDeckBeam(worldLeft, archGate[0]);
      drawDeckBeam(archGate[1], worldRight);
    } else {
      drawDeckBeam(worldLeft, chamber.left);
      drawDeckBeam(rightWall, worldRight);
    }

    // 3. In-game machined retaining fixtures (threaded brass leadscrews + collars) holding the fixed puzzle width!
    const drawLeadscrew = (x0, x1, cy, heavy = false) => {
      const len = x1 - x0;
      if (len <= .08) return;
      const r = heavy ? .19 : .125;
      const shaft = ctx.createLinearGradient(0, cy - r, 0, cy + r);
      shaft.addColorStop(0, '#5d4a26');
      shaft.addColorStop(.28, '#d4af64');
      shaft.addColorStop(.55, '#9d7d3d');
      shaft.addColorStop(1, '#3e3117');
      ctx.fillStyle = shaft;
      ctx.fillRect(x0, cy - r, len, r * 2);
      // Crisp diagonal leadscrew thread pitch lines.
      ctx.strokeStyle = 'rgba(32, 24, 10, 0.55)';
      ctx.lineWidth = Math.max(.018, 1 * css);
      const pitch = heavy ? .22 : .18;
      ctx.beginPath();
      for (let tx = x0 + .06; tx < x1 - .06; tx += pitch) {
        ctx.moveTo(tx, cy - r);
        ctx.lineTo(tx + pitch * .45, cy + r);
      }
      ctx.stroke();
      // Subtle top specular highlight along the brass shaft.
      ctx.strokeStyle = 'rgba(255, 236, 178, 0.34)';
      ctx.lineWidth = Math.max(.014, .8 * css);
      ctx.beginPath();
      ctx.moveTo(x0, cy - r * .55);
      ctx.lineTo(x1, cy - r * .55);
      ctx.stroke();
    };
    const drawCollar = (x, cy, side, heavy = false) => {
      const cw = heavy ? .42 : .30;
      const ch = heavy ? .68 : .50;
      const cx = side === 'left' ? x - cw : x;
      const g = ctx.createLinearGradient(0, cy - ch * .5, 0, cy + ch * .5);
      g.addColorStop(0, '#62695b');
      g.addColorStop(.5, '#3b4137');
      g.addColorStop(1, '#232822');
      roundedRect(cx, cy - ch * .5, cw, ch, .04, g, '#8e937f');
      // Mounting hex bolts on collar
      ctx.fillStyle = '#c8c4a4';
      const br = Math.max(.032, 1.6 * css);
      for (const dy of [-ch * .3, ch * .3]) {
        ctx.beginPath();
        ctx.arc(cx + cw * .5, cy + dy, br, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const jawTop = Math.max(worldTop, trayTop);
    const jawH = chamber.floor - jawTop + deckH;
    const screwYs = [
      jawTop + (chamber.floor - jawTop) * .30,
      jawTop + (chamber.floor - jawTop) * .76
    ];
    // Left retaining jaw leadscrews (extending from left viewport edge to left jaw)
    const leftBack = chamber.left - jawW;
    if (leftBack - worldLeft > .12) {
      for (const sy of screwYs) {
        drawLeadscrew(worldLeft, leftBack, sy, false);
        drawCollar(leftBack, sy, 'left', false);
      }
    }
    // Right retaining jaw leadscrews (or heavy hydraulic vise ram on #9 The Squeeze)
    const rightBack = rightWall + jawW;
    if (worldRight - rightBack > .12) {
      if (currentPuzzle?.layout.lockedVise) {
        const midY = (jawTop + chamber.floor) * .56;
        drawLeadscrew(rightBack, worldRight, midY, true);
        drawCollar(rightBack, midY, 'right', true);
      } else {
        for (const sy of screwYs) {
          drawLeadscrew(rightBack, worldRight, sy, false);
          drawCollar(rightBack, sy, 'right', false);
        }
      }
    }

    // 4. Heavy machined anodized steel retaining jaws + rubber friction liners + abutment caps.
    drawShutter(now, jawW);
    const jawGradL = ctx.createLinearGradient(chamber.left - jawW, 0, chamber.left, 0);
    jawGradL.addColorStop(0, '#3a4136');
    jawGradL.addColorStop(.55, '#596152');
    jawGradL.addColorStop(1, '#787e6c');
    roundedRect(chamber.left - jawW, jawTop, jawW, jawH, .045, jawGradL, '#969b86');

    const jawGradR = ctx.createLinearGradient(rightWall, 0, rightWall + jawW, 0);
    jawGradR.addColorStop(0, '#787e6c');
    jawGradR.addColorStop(.45, '#596152');
    jawGradR.addColorStop(1, '#3a4136');
    roundedRect(rightWall, jawTop, jawW, jawH, .045, jawGradR, '#969b86');

    drawRubberSide(chamber.left, -1);
    drawRubberSide(rightWall, 1);

    // Subtle etched vernier calibration ticks on the outer faces of both jaws.
    ctx.strokeStyle = 'rgba(214, 224, 206, 0.30)';
    ctx.lineWidth = Math.max(.015, 1 * css);
    ctx.beginPath();
    const vStart = Math.ceil(jawTop * 2) / 2;
    for (let vy = vStart; vy <= chamber.floor - .1; vy += .5) {
      const major = Math.abs(vy - Math.round(vy)) < .01;
      const len = major ? jawW * .44 : jawW * .24;
      ctx.moveTo(chamber.left - jawW + .02, vy);
      ctx.lineTo(chamber.left - jawW + .02 + len, vy);
      ctx.moveTo(rightWall + jawW - .02, vy);
      ctx.lineTo(rightWall + jawW - .02 - len, vy);
    }
    ctx.stroke();

    // Machined end-cap corner brackets at the top & bottom of the retaining jaws.
    const arm = Math.min(.48, (rightWall - chamber.left) * .07);
    const thick = Math.max(.05, 2 * css);
    const bxL = chamber.left - jawW - .02;
    const bxR = rightWall + jawW + .02;
    const byT = jawTop - .02;
    const byB = chamber.floor + lip + .04;
    ctx.strokeStyle = '#aeb49e';
    ctx.lineWidth = thick;
    ctx.lineCap = 'square';
    ctx.beginPath();
    ctx.moveTo(bxL, byT + arm); ctx.lineTo(bxL, byT); ctx.lineTo(bxL + arm, byT);
    ctx.moveTo(bxR - arm, byT); ctx.lineTo(bxR, byT); ctx.lineTo(bxR, byT + arm);
    ctx.moveTo(bxL, byB - arm); ctx.lineTo(bxL, byB); ctx.lineTo(bxL + arm, byB);
    ctx.moveTo(bxR - arm, byB); ctx.lineTo(bxR, byB); ctx.lineTo(bxR, byB - arm);
    ctx.stroke();

    // 5. Physical 3-slot stone staging rack: vertical beside right jaw on desktop, horizontal top-cradle on mobile!
    stackRackSlots.length = 0;
    const availRight = worldRight - (rightWall + jawW);
    if (canPlaceInPuzzle()) {
      const mobileRack = availRight <= 1.85;
      const holdingAny = stackHand.length > 0;
      const socketR = mobileRack ? .44 : .58;
      const slotPitch = mobileRack ? 1.12 : 1.48;
      const rackW = mobileRack ? slotPitch * MAX_STACK_HAND + .42 : 1.46;
      const rackH = mobileRack ? 1.16 : slotPitch * MAX_STACK_HAND + .56;
      const rackX = mobileRack
        ? (chamber.left + rightWall) * .5 - rackW * .5
        : rightWall + jawW + .42;
      const rackY = mobileRack
        ? jawTop + .18
        : jawTop + (chamber.floor - jawTop) * .52 - rackH * .5;
      const rg = ctx.createLinearGradient(rackX, rackY, rackX + rackW, rackY);
      rg.addColorStop(0, '#1e2520e8');
      rg.addColorStop(.5, '#151b17e8');
      rg.addColorStop(1, '#1c221ee8');
      roundedRect(rackX, rackY, rackW, rackH, .14, rg, holdingAny ? '#c89e52cc' : '#6e735c99');
      if (!mobileRack) {
        ctx.fillStyle = '#50574a';
        ctx.fillRect(rightWall + jawW, rackY + .36, rackX - (rightWall + jawW) + .04, .18);
        ctx.fillRect(rightWall + jawW, rackY + rackH - .50, rackX - (rightWall + jawW) + .04, .18);
        ctx.save();
        ctx.font = `600 ${Math.max(.18, 9.5 * css)}px "IBM Plex Mono", ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = holdingAny ? 'rgba(246, 214, 140, 0.86)' : 'rgba(154, 174, 162, 0.62)';
        ctx.fillText('TRAY', rackX + rackW * .5, rackY + .20);
        ctx.restore();
      }
      for (let s = 0; s < MAX_STACK_HAND; s++) {
        const cx = mobileRack ? rackX + .21 + slotPitch * (s + .5) : rackX + rackW * .5;
        const cy = mobileRack ? rackY + rackH * .5 : rackY + .34 + slotPitch * (s + .5);
        const item = stackHand[s];
        if (item) stackRackSlots.push({ index: s, cx, cy, r: socketR });
        const sg = ctx.createRadialGradient(cx, cy, .05, cx, cy, socketR);
        sg.addColorStop(0, item ? (s === 0 ? 'rgba(130, 198, 174, 0.24)' : 'rgba(92, 130, 118, 0.14)') : 'rgba(8, 12, 10, 0.72)');
        sg.addColorStop(1, 'rgba(10, 14, 12, 0.88)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(cx, cy, socketR, 0, Math.PI * 2);
        ctx.fill();
        ctx.save();
        if (!item && holdingAny) ctx.setLineDash([.08, .08]);
        ctx.strokeStyle = item && s === 0 ? 'rgba(232, 192, 110, 0.88)' : holdingAny ? 'rgba(218, 184, 108, 0.44)' : 'rgba(124, 138, 126, 0.34)';
        ctx.lineWidth = Math.max(.024, 1.3 * css);
        ctx.stroke();
        ctx.restore();
        if (item) {
          const sr = Math.min(socketR * .86, item.radius * (mobileRack ? .56 : .68));
          const dg = ctx.createRadialGradient(cx - sr * .32, cy - sr * .32, sr * .08, cx, cy, sr);
          if (item.heavy) {
            dg.addColorStop(0, '#fff0b8');
            dg.addColorStop(.45, '#d4a348');
            dg.addColorStop(1, '#5c4114');
          } else {
            dg.addColorStop(0, '#c8e4de');
            dg.addColorStop(.52, '#5c7c77');
            dg.addColorStop(1, '#263634');
          }
          ctx.fillStyle = dg;
          ctx.beginPath();
          ctx.arc(cx, cy, sr, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = item.heavy ? '#f7d382' : 'rgba(206, 232, 224, 0.65)';
          ctx.lineWidth = Math.max(.024, 1.2 * css);
          ctx.stroke();
        }
      }
    }

    // 6. Diegetic recessed calibration pips on the right jaw for Excavate & Rescue.
    if (stackRound && currentPuzzle && (currentPuzzle.goal.type === 'excavate' || currentPuzzle.goal.type === 'rescue')) {
      const g = currentPuzzle.goal;
      const isExc = g.type === 'excavate';
      const totalPips = isExc ? g.gold : g.silver;
      const pipR = Math.min(.14, jawW * .34);
      const pitch = Math.min(.52, (chamber.floor - jawTop - 1.4) / Math.max(4, totalPips + 1));
      const baseY = chamber.floor - .85;
      const px = rightWall + jawW * .5;
      ctx.save();
      ctx.font = `600 ${Math.max(.16, 8.5 * css)}px "IBM Plex Mono", ui-monospace, monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillStyle = 'rgba(176, 196, 184, 0.68)';
      ctx.fillText(isExc ? 'GOAL' : 'MOVES', px, baseY - (totalPips - 1) * pitch - pipR - .16);
      ctx.restore();
      for (let i = 0; i < totalPips; i++) {
        const py = baseY - i * pitch;
        let lit = false;
        let tierColor = '#d98a54';
        if (isExc) {
          const n = i + 1;
          lit = stackRound.removed >= n;
          tierColor = n > g.silver ? '#ffd264' : n > g.bronze ? '#d4dfe6' : '#d98a54';
        } else {
          // Rescue move budget pips: 2 gold + remaining silver, dimming as moves are spent
          const rem = totalPips - stackRound.removed;
          lit = i < rem;
          tierColor = i < g.gold ? '#ffd264' : '#d4dfe6';
        }
        ctx.beginPath();
        ctx.arc(px, py, pipR, 0, Math.PI * 2);
        if (lit) {
          ctx.fillStyle = tierColor;
          ctx.shadowColor = tierColor;
          ctx.shadowBlur = 8 * ratio;
          ctx.fill();
          ctx.shadowBlur = 0;
        } else {
          ctx.fillStyle = '#141916';
          ctx.fill();
          ctx.strokeStyle = 'rgba(146, 158, 146, 0.45)';
          ctx.lineWidth = Math.max(.018, 1 * css);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
    return;
  }
  const x = position;
  const handle = plateHandle(x);
  // Subtle recessed dark press bay behind the piston.
  ctx.fillStyle = '#0e120f99';
  ctx.fillRect(x + pistonHalfWidth, trayTop, stanchionX - (x + pistonHalfWidth), chamber.floor - trayTop);
  drawActuator(x, handle, stanchionX);
  drawShutter(now, jawWidth);

  // Exterior anodized left vise jaw (flush to chamber.left, never overlapping discs).
  if (!leftJawPaint) {
    leftJawPaint = ctx.createLinearGradient(chamber.left - jawWidth, 0, chamber.left, 0);
    leftJawPaint.addColorStop(0, '#32372f');
    leftJawPaint.addColorStop(.72, '#5a6050');
    leftJawPaint.addColorStop(1, '#9d9d86');
  }
  roundedRect(chamber.left - jawWidth, trayTop, jawWidth, chamber.floor - trayTop, .04, leftJawPaint, '#7d816f');

  // Matching exterior right press stanchion anchoring the actuator spring.
  if (!rightPostPaint) {
    rightPostPaint = ctx.createLinearGradient(stanchionX, 0, housingRight, 0);
    rightPostPaint.addColorStop(0, '#7c806d');
    rightPostPaint.addColorStop(.35, '#4b5144');
    rightPostPaint.addColorStop(1, '#2a2f28');
  }
  roundedRect(stanchionX, trayTop, jawWidth, chamber.floor - trayTop, .04, rightPostPaint, '#757968');

  ctx.lineWidth = .028;
  ctx.save();
  ctx.translate(x, 0);
  if (!pistonPaint) {
    pistonPaint = ctx.createLinearGradient(-pistonHalfWidth, 0, pistonHalfWidth, 0);
    pistonPaint.addColorStop(0, '#9d997a');
    pistonPaint.addColorStop(.21, '#676b55');
    pistonPaint.addColorStop(1, '#373f34');
  }
  roundedRect(-pistonHalfWidth, trayTop, 2 * pistonHalfWidth, chamber.floor - trayTop, .09, pistonPaint, '#838671');
  if (gesture?.mode === 'pressure') {
    if (!pistonGlowPaint) {
      pistonGlowPaint = ctx.createLinearGradient(-pistonHalfWidth, 0, -pistonHalfWidth + .14, 0);
      pistonGlowPaint.addColorStop(0, 'rgba(255, 224, 150, 0.58)');
      pistonGlowPaint.addColorStop(1, 'rgba(255, 224, 150, 0)');
    }
    roundedRect(-pistonHalfWidth, trayTop, .14, chamber.floor - trayTop, .05, pistonGlowPaint);
  }
  ctx.restore();
  drawRubberSide(chamber.left, -1);
  drawRubberSide(x - pistonHalfWidth, 1);
  drawPlateHandle(handle);
}

function drawPlateHandle(handle) {
  const { x: gripX, y: gripY, size } = handle;
  const active = gesture?.mode === 'pressure';
  roundedRect(gripX - size / 2, gripY - size * .36, size, size * .72, size * .18,
    active ? '#6d5227' : '#3a3728', active ? '#ffdb91' : '#a69a6e');
  if (active) {
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 ' + size * .31 + 'px system-ui';
    const badgeX = pusherAxis === 'y'
      ? Math.min(trayRight - size * .6, gripX + size * 1.15)
      : Math.max(chamber.left + size * .58, gripX - size * 1.18);
    roundedRect(badgeX - size * .49, gripY - size * .31, size * .98, size * .62,
      size * .24, '#1b1812eb', '#d4a359');
    ctx.fillStyle = '#ffdf9b';
    ctx.fillText(pressure.value + '%', badgeX, gripY);
  }
  const barColor = active ? '#ffe9ba' : '#efd29a';
  for (const mark of [-.14, 0, .14]) {
    if (pusherAxis === 'y') {
      roundedRect(gripX - size * .22, gripY + mark * size - size * .024,
        size * .44, size * .048, size * .024, barColor);
    } else {
      roundedRect(gripX + mark * size - size * .024, gripY - size * .17,
        size * .048, size * .34, size * .024, barColor);
    }
  }
}

// A plane face with a narrow polished bevel under a long, off-axis light.
const glassSize = 128;
const glassOffsets = [-.10, -.05, 0, .05, .10];
function createGlassFace(g, lightOffset, band) {
  const size = glassSize;
  const image = g.createImageData(size, size);
  const faceBrightness = 22 + 166 * Math.exp(-((.48 + lightOffset) ** 2) / .021 - .55 ** 2 / .44)
    + 64 * Math.exp(-(.35 ** 2) / .20 - .67 ** 2 / .08) + 46 * .04;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const x = (2 * col + 1) / size - 1;
      const y = (2 * row + 1) / size - 1;
      const radiusSquared = x*x + y*y;
      if (radiusSquared >= 1) continue;
      const i = 4 * (row * size + col);
      if (radiusSquared <= .855625) {
        image.data[i] = image.data[i+1] = image.data[i+2] = faceBrightness;
        image.data[i+3] = 14;
        continue;
      }
      const radius = Math.sqrt(radiusSquared);
      const bevel = Math.max(0, (radius - .925) / .075);
      const tilt = bevel * 1.42;
      const normalZ = Math.cos(tilt);
      const radialReflection = 2 * normalZ * Math.sin(tilt) / Math.max(.001, radius);
      const rx = x * radialReflection;
      const ry = y * radialReflection;
      const strip = Math.exp(-((rx + .32 * ry + .48 + lightOffset) ** 2) / .021
        - ((ry + .55) ** 2) / .44);
      const bounce = Math.exp(-((rx - .35) ** 2) / .20 - ((ry - .67) ** 2) / .08);
      const fresnel = .04 + .96 * (1 - normalZ) ** 5;
      const edge = bevel * (1 - bevel);
      const brightness = 22 + 166 * strip + 64 * bounce + 46 * fresnel;
      image.data[i] = brightness;
      image.data[i+1] = brightness + 37 * edge;
      image.data[i+2] = brightness + 25 * edge;
      const coverage = Math.min(1, (1-radius) * size / 2);
      image.data[i+3] = 255 * coverage * (.055 + .88 * Math.sqrt(bevel));
    }
  }
  g.putImageData(image, band * size, 0);
}

let glassSprites;
function getGlassSprites() {
  if (!glassSprites) {
    glassSprites = document.createElement('canvas');
    glassSprites.width = glassSize * glassOffsets.length;
    glassSprites.height = glassSize;
    const context = glassSprites.getContext('2d');
    glassOffsets.forEach((offset, band) => createGlassFace(context, offset, band));
  }
  return glassSprites;
}
function drawDisk(disk, x, y, raised = 0, opacity = 1) {
  const r = disk.radius * (1 + raised * .18);
  const decorated = raised || opacity !== 1;
  if (decorated) {
    ctx.save();
    ctx.globalAlpha = opacity;
  }
  const lightBand = Math.max(0, Math.min(glassOffsets.length - 1, Math.floor((x - chamber.left) / (trayRight - chamber.left) * glassOffsets.length)));
  if (stackGame && !raised && stackPrevLiftedIds.has(disk.id)) {
    const tint = ctx.createRadialGradient(x - r * .18, y - r * .18, r * .1, x, y, r * .98);
    tint.addColorStop(0, 'rgba(218, 138, 86, 0.16)');
    tint.addColorStop(.78, 'rgba(206, 122, 74, 0.22)');
    tint.addColorStop(1, 'rgba(232, 148, 92, 0.34)');
    ctx.fillStyle = tint;
    ctx.beginPath();
    ctx.arc(x, y, r * .97, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.drawImage(getGlassSprites(), lightBand * glassSize, 0, glassSize, glassSize, x - r, y - r, 2 * r, 2 * r);
  if (!raised && disk.angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(disk.angle);
    ctx.beginPath();
    ctx.arc(0, 0, r * .93, -.28, .28);
    ctx.lineWidth = r * .045;
    ctx.strokeStyle = '#ffffff19';
    ctx.stroke();
    ctx.restore();
  }
  if (raised) {
    ctx.beginPath();
    ctx.arc(x, y, r * .98, 0, 2 * Math.PI);
    ctx.strokeStyle = '#ffda89';
    ctx.lineWidth = .035;
    ctx.stroke();
  }
  if (decorated) ctx.restore();
}

function updateOpticalTiles(now) {
  const moving = simulationMoving();
  const started = performance.now();
  const tileImage = moving ? motionImages[motionLevel] : image;
  const size = tileImage.width;
  if (texture.width !== textureSize * atlasColumns) {
    texture.width = textureSize * atlasColumns;
    texture.height = textureSize * Math.ceil(trayCapacity / atlasColumns);
  }
  for (let index = refinementIndex; index < experiment.disks.length; index++) {
    const disk = experiment.disks[index];
    const count = experiment.loadCounts[index];
    if (disk.hidden || (!count && filters.baseline < .002)) {
      tileOwners[index] = null;
      continue;
    }
    let cached = cpuStress.get(disk);
    if (count && (cached?.revision !== stressRevision || cached.size !== size)) {
      const reuse = cached?.size === size ? cached.stress : undefined;
      cached = { revision: stressRevision, size, stress: forceOptics.computePackedStress(size, experiment.diskLoads, disk.slot * experiment.maxLoads * 4, count, reuse) };
      cpuStress.set(disk, cached);
    }
    forceOptics.renderPolarized(tileImage.data, size, count ? cached.stress : null, filters);
    exposure.putImageData(tileImage, index % atlasColumns * textureSize, Math.floor(index / atlasColumns) * textureSize);
    tileOwners[index] = disk;
    tileSizes[index] = size;
    if (index + 1 < experiment.disks.length && performance.now() - started >= 3) {
      refinementIndex = index + 1;
      if (moving) lastOpticsAt = now - opticsInterval / 2;
      return;
    }
  }
  refinementIndex = 0;
  if (moving) {
    const cost = performance.now() - started;
    if ((cost > 5 || frameInterval > 24) && motionLevel > 0) motionLevel--;
    else if (cost < 2 && frameInterval < 19 && motionLevel < motionImages.length - 1) motionLevel++;
    opticsInterval = frameInterval > 24 ? 1000 / 18 : 1000 / 30;
  }
  opticsDirty = false;
  lastOpticsAt = now;
}

function drawForces(now) {
  if (renderGpuOptics) {
    if (!opticsDirty) return;
    const resolution = renderGpuOptics.hasStressAtlas ? 1 : Math.min(1, 1.5 / ratio);
    if (stackGame) {
      sceneOptions.left = -offsetX / scaleX;
      sceneOptions.right = (board.width - offsetX) / scaleX;
      sceneOptions.top = -offsetY / scale;
      sceneOptions.floor = (board.height - offsetY) / scale;
    } else {
      sceneOptions.left = chamber.left;
      sceneOptions.right = chamberInnerRight();
      sceneOptions.top = trayTop;
      sceneOptions.floor = chamber.floor;
    }
    sceneOptions.lens = lens;
    sceneOptions.moving = simulationMoving();
    refreshStructuralTension(now);
    sceneOptions.prevLifted = stackGame && stackPrevLiftedIds.size ? stackPrevLiftedIds : null;
    sceneOptions.strainedIds = stackGame && stackStrainedIds.size ? stackStrainedIds : null;
    sceneOptions.time = now * .001;
    let onboardingId = -1;
    if (stackGame && currentPuzzle?.id === 'vault' && stackRound &&
        stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.collapsed && !stackHand.length) {
      let bestScore = Infinity;
      for (const d of experiment.disks) {
        if (d.hidden || d.pinned) continue;
        const p = d.body.getPosition();
        const sc = (experiment.loadCounts[d.slot] || 0) * 10 + p.y;
        if (sc < bestScore) { bestScore = sc; onboardingId = d.id; }
      }
    }
    sceneOptions.onboardingId = onboardingId;
    if (renderGpuOptics(ctx, experiment, filters, scaleX, scale, offsetX, offsetY, resolution, gpuScene ? sceneOptions : null)) {
      opticsDirty = Boolean(renderGpuOptics.pending) || Boolean(sceneOptions.strainedIds?.size);
      return;
    }
    disableGpuOptics();
    // The fallback composites onto the board during its next redraw.
    requestFrame();
    return;
  }
  if (opticsDirty && now - lastOpticsAt >= opticsInterval - 1) updateOpticalTiles(now);

  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  for (const disk of experiment.disks) {
    const slot = disk.slot;
    if (disk.hidden || tileOwners[slot] !== disk) continue;
    const size = tileSizes[slot];
    const { x, y } = disk.body.getPosition();
    const r = disk.radius;
    ctx.drawImage(texture, slot % atlasColumns * textureSize, Math.floor(slot / atlasColumns) * textureSize, size, size,
      x - r, y - r, 2 * r, 2 * r);
  }
  ctx.restore();
}

function disableGpuOptics() {
  opticalLayer.hidden = true;
  renderGpuOptics = null;
  gpuScene = false;
  stage.classList?.remove('gpu-scene');
  refinementIndex = 0;
  opticsDirty = true;
}
opticalLayer.hidden = !renderGpuOptics;
opticalLayer.addEventListener('webglcontextlost', () => {
  disableGpuOptics();
  requestFrame();
});

function drawPaths(now) {
  const moving = simulationMoving();
  if (!pathSnapshot || (pathSnapshot.moving && !moving) || (moving && now - lastPathsAt >= 100)) {
    pathSnapshot = forcePaths.analyze(experiment);
    pathSnapshot.moving = moving;
    lastPathsAt = now;
    let caption = 'Gold shows strong contacts. Dashes show weaker contacts.';
    if (!experiment.floorClosed) caption = pathSnapshot.route.length
      ? 'Blue shows one continuous load path across the tray.'
      : 'No continuous load path across the tray.';
    if (pathCaption.textContent !== caption) pathCaption.textContent = caption;
  }
  ctx.save();
  ctx.lineCap = 'round';
  function stroke(edges, color, width, dash = []) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    for (const edge of edges) {
      const start = edge.a?.radius ? edge.a.body.getPosition() : edge.point;
      const end = edge.b?.radius ? edge.b.body.getPosition() : edge.point;
      ctx.moveTo(start.x, start.y);
      ctx.lineTo(end.x, end.y);
    }
    ctx.stroke();
  }
  stroke(pathSnapshot.sides, '#dddac8aa', .033, [.045, .12]);
  stroke(pathSnapshot.chains, '#352817', .12);
  stroke(pathSnapshot.chains, '#ffcb68', .061);
  stroke(pathSnapshot.route, '#15303c', .16);
  stroke(pathSnapshot.route, '#8ce9ff', .09);
  ctx.restore();
}

function drawKeystones(now) {
  if (typeof forceKeystone === 'undefined') return;
  const moving = simulationMoving();
  if (!keystoneSnapshot || (keystoneSnapshot.moving && !moving) || (moving && now - lastKeystoneAt >= 110)) {
    keystoneSnapshot = forceKeystone.computeKeystones(experiment);
    keystoneSnapshot.moving = moving;
    lastKeystoneAt = now;
    if (!pathsEnabled) {
      const caption = keystoneSnapshot.criticalCount
        ? 'Red rings mark likely supports. Cyan dots mark discs ranked less critical.'
        : 'No key supports detected.';
      if (pathCaption.textContent !== caption) pathCaption.textContent = caption;
    }
  }
  const { criticality, axisX, axisY, peakSlot } = keystoneSnapshot;
  const disks = experiment.disks;
  ctx.save();
  ctx.lineCap = 'round';
  for (let s = 0, n = Math.min(disks.length, criticality.length); s < n; s++) {
    const disk = disks[s];
    if (disk.hidden) continue;
    const k = criticality[s];
    const pos = disk.position || disk.body.getPosition();
    const r = disk.radius;
    if (k >= .52) {
      // Crimson-amber criticality halo + principal uniaxial thrust axis bar.
      const t = Math.min(1, (k - .52) / .42);
      const rCol = 255, gCol = Math.round(165 - 115 * t), bCol = Math.round(64 - 24 * t);
      ctx.strokeStyle = `rgba(${rCol},${gCol},${bCol},${(.55 + .40 * t).toFixed(2)})`;
      ctx.lineWidth = Math.max(.028, r * (.13 + .07 * t));
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r * .86, 0, Math.PI * 2);
      ctx.stroke();
      // Principal thrust eigenvector e1 bar piercing the keystone.
      const ax = axisX[s] * r * .62, ay = axisY[s] * r * .62;
      ctx.strokeStyle = s === peakSlot ? '#fff4d4' : `rgba(255,${Math.round(215 - 95 * t)},130,0.9)`;
      ctx.lineWidth = Math.max(.024, r * .11);
      ctx.beginPath();
      ctx.moveTo(pos.x - ax, pos.y - ay);
      ctx.lineTo(pos.x + ax, pos.y + ay);
      ctx.stroke();
      if (s === peakSlot) {
        const d = r * .26;
        ctx.fillStyle = '#ff4d4d';
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y - d);
        ctx.lineTo(pos.x + d, pos.y);
        ctx.lineTo(pos.x, pos.y + d);
        ctx.lineTo(pos.x - d, pos.y);
        ctx.closePath();
        ctx.fill();
      }
    } else if (k >= .32) {
      ctx.strokeStyle = 'rgba(255, 198, 102, 0.38)';
      ctx.lineWidth = Math.max(.02, r * .085);
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, r * .82, 0, Math.PI * 2);
      ctx.stroke();
    } else if (k <= .22) {
      // Cool cyan safe-to-pull marker for redundant or unloaded discs.
      ctx.fillStyle = 'rgba(110, 224, 232, 0.42)';
      ctx.beginPath();
      ctx.arc(pos.x, pos.y, Math.max(.03, r * .22), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

pathsButton.addEventListener('click', () => {
  pathsEnabled = !pathsEnabled;
  pathsButton.setAttribute('aria-pressed', String(pathsEnabled));
  pathCaption.hidden = !(pathsEnabled || keystoneEnabled);
  experiment.setPaths?.(pathsEnabled || keystoneEnabled || stackGame);
  pathSnapshot = null;
  keystoneSnapshot = null;
  boardDirty = true;
  requestFrame();
});

keystonesButton?.addEventListener('click', () => {
  keystoneEnabled = !keystoneEnabled;
  keystonesButton.setAttribute('aria-pressed', String(keystoneEnabled));
  pathCaption.hidden = !(pathsEnabled || keystoneEnabled);
  experiment.setPaths?.(pathsEnabled || keystoneEnabled || stackGame);
  keystoneSnapshot = null;
  boardDirty = true;
  requestFrame();
});

function trayIsMoving() {
  if (waterfall || Math.abs(experiment.piston.getLinearVelocity()[pusherAxis]) > .015) return true;
  return experiment.disks.some(disk => {
    if (!disk.body.isAwake()) return false;
    return disk.body.getLinearVelocity().lengthSquared() > .000225 ||
      Math.abs(disk.body.getAngularVelocity()) * disk.radius > .015 ||
      !experiment.hasContact(disk.index);
  });
}

function render(now) {
  scheduled = false;
  if (continuumSession && scale) {
    continuumSession.step();
    const deg = Number(filterAngle?.value ?? 90);
    const polarBlend = Math.min(1, Math.abs(deg - 90) / 35);
    const cScene = {
      left: -offsetX / scaleX,
      right: (board.width - offsetX) / scaleX,
      top: -offsetY / scale,
      floor: (board.height - offsetY) / scale,
      fractureLimit: continuumSession.fractureLimit,
      polarBlend
    };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, board.width, board.height);
    if (renderGpuOptics?.renderContinuum) {
      const cGain = (currentPuzzle?.id === 'roman' || currentPuzzle?.id === 'wedge') ? 1.65 : 1;
      renderGpuOptics.renderContinuum(ctx, continuumSession.world, filters, scaleX, scale, offsetX, offsetY, cGain, cScene);
    }
    continuumSession.drawOverlay(ctx, scaleX, scale, offsetX, offsetY, currentPuzzle?.goal);
    requestFrame(true);
    return;
  }
  if (lastFrame) frameInterval += .15 * (Math.min(100, now - lastFrame) - frameInterval);
  const elapsed = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : 1 / 60;
  lastFrame = now;
  if (!experiment.threaded && (framesLeft || experiment.push)) {
    const before = experiment.disks.length;
    let stepsRun = 0;
    // Carry unpaid fixed steps into the next active frame.
    const stepDt = experiment.timeStep || physicsTimeStep;
    accumulator = Math.min(8 * stepDt, accumulator + elapsed * timeMultiplier);
    const budget = Math.min(12, Math.max(5, frameInterval * .65));
    const steps = Math.min(Math.floor(accumulator / stepDt),
      Math.max(1, Math.floor(budget / estimatedTickMs)), experiment.push ? 8 : framesLeft);
    const started = performance.now();
    const deadline = started + budget;
    let sample;
    while (stepsRun < steps) {
      sample = stepsRun + 1 === steps || performance.now() + Math.max(1, estimatedTickMs) >= deadline;
      experiment.step(0, sample);
      stepsRun++;
      localTick++;
      accumulator -= stepDt;
      if (framesLeft > 0) framesLeft--;
      if (sample || performance.now() >= deadline) break;
    }
    if (stepsRun) {
      const actual = (performance.now() - started) / stepsRun;
      estimatedTickMs = Math.max(.05, .75 * estimatedTickMs + .25 * actual);

      stressRevision++;
      opticsDirty = true;
      boardDirty ||= overlaysMoving() || syncViseLoad();
      sampleAudioTelemetry();
      maybeOpenArchFloor();
    }
    if (stepsRun && !experiment.push && !gesture) {
      const moving = trayIsMoving();
      quietTicks = moving ? 0 : quietTicks + stepsRun;
      if (quietTicks >= 30) framesLeft = 0;
      else if (!framesLeft && moving) framesLeft = 120;
    }
    if (experiment.disks.length !== before) {
      pathSnapshot = null;
  keystoneSnapshot = null;
      refinementIndex = 0;
      if (!experiment.disks.includes(selected)) selected = null;
      pruneSelection();
      updateCount();
    }
  }
  if (stackGame && !experiment.threaded) updateStackRound();
  if (!framesLeft && !experiment.push) accumulator = 0;
  if (!scale) return;
  const moving = simulationMoving();
  if (moving !== previousOpticalMotion) {
    previousOpticalMotion = moving;
    refinementIndex = 0;
    opticsDirty = true;
  }
  const holding = selected && gesture?.mode === 'push' && !gesture.moved;
  const holdProgress = holding ? Math.min(1, Math.max(0, (now - gesture.started - 140) / (removeHoldMs - 140))) : 0;
  if (holding && !experiment.disks.includes(selected)) {
    selected = null;
  } else if (holdProgress >= 1) {
    gesture.mode = 'removed';
    removeDiscs([selected]);
  }
  if ((lens || gpuScene) && renderGpuOptics) drawForces(now);
  const shutterMoving = floorOpenedAt !== null && !reduceMotion.matches && now - floorOpenedAt < 290;
  const onboardingPulse = Boolean(stackGame && currentPuzzle?.id === 'vault' && stackRound &&
    stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.collapsed && !stackHand.length && !reduceMotion.matches);
  if (boardDirty || floating.length || holding || shutterMoving || stackPinnedFlash || stackMedalSweep || onboardingPulse ||
      (lens && !renderGpuOptics && opticsDirty && now - lastOpticsAt >= opticsInterval - 1)) {
    boardDirty = false;
    paintBoard(now, holdProgress);
  }
  if (shutterMoving || floating.length || stackPinnedFlash || stackMedalSweep || onboardingPulse || (!experiment.threaded && simulationMoving()) || (holding && selected) || (lens && opticsDirty)) requestFrame(false);
  else lastFrame = 0;
}

function paintBoard(now, holdProgress) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, board.width, board.height);
  ctx.setTransform(scaleX, 0, 0, scale, offsetX, offsetY);
  drawChamber(now);
  if (!gpuScene) for (const disk of experiment.disks) {
    if (disk.hidden) continue;
    const { x, y } = disk.body.getPosition();
    drawDisk(disk, x, y);
  }
  if (lens && !renderGpuOptics) drawForces(now);
  // Reactive optical-bench lighting: subtle caustic bloom behind high-stress stones & soft lamp focus under hand.
  if (stackGame && experiment?.disks?.length) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const disk of experiment.disks) {
      if (disk.hidden || disk.pinned) continue;
      const loads = experiment.loadCounts[disk.slot] || 0;
      if (loads < 3 && !disk.isTarget) continue;
      const { x, y } = disk.body.getPosition();
      const r = disk.radius;
      const haloR = r * (disk.isTarget ? 2.1 : 1.75);
      const glow = ctx.createRadialGradient(x, y, r * .25, x, y, haloR);
      if (disk.isTarget) {
        glow.addColorStop(0, 'rgba(255, 206, 98, 0.16)');
        glow.addColorStop(1, 'rgba(255, 206, 98, 0)');
      } else {
        const intensity = Math.min(.11, (loads - 2) * .025);
        glow.addColorStop(0, `rgba(196, 224, 214, ${intensity.toFixed(3)})`);
        glow.addColorStop(1, 'rgba(196, 224, 214, 0)');
      }
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(x, y, haloR, 0, Math.PI * 2);
      ctx.fill();
    }
    if (stackHoverPoint && canPlaceInPuzzle() && stackHand.length) {
      const lamp = ctx.createRadialGradient(stackHoverPoint.x, stackHoverPoint.y, .15, stackHoverPoint.x, stackHoverPoint.y, 2.4);
      lamp.addColorStop(0, 'rgba(168, 218, 202, 0.08)');
      lamp.addColorStop(1, 'rgba(168, 218, 202, 0)');
      ctx.fillStyle = lamp;
      ctx.beginPath();
      ctx.arc(stackHoverPoint.x, stackHoverPoint.y, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  if (stackGame && !gpuScene) {
    // 2D-fallback material affordances (when WebGL2 shader materials are active, these are shaded inside the glass/metal!).
    const css = ratio / scale;
    ctx.save();
    for (const disk of experiment.disks) {
      if (disk.hidden) continue;
      if (!disk.pinned && !disk.heavy && !disk.isTarget) continue;
      const { x, y } = disk.body.getPosition();
      const r = disk.radius;
      if (disk.pinned) {
        // Machined fixed steel bolt anchor (unmistakably immovable).
        const g = ctx.createRadialGradient(x - r * .28, y - r * .28, r * .08, x, y, r);
        g.addColorStop(0, '#6a726c');
        g.addColorStop(.6, '#363c38');
        g.addColorStop(1, '#1d211f');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#9aa39c';
        ctx.lineWidth = Math.max(.032, 1.8 * css);
        ctx.stroke();
        // Hex socket + cross bolt mark.
        ctx.strokeStyle = '#c5cdc6aa';
        ctx.lineWidth = Math.max(.026, 1.4 * css);
        ctx.beginPath();
        for (let k = 0; k < 6; k++) {
          const a = k * Math.PI / 3;
          const px = x + Math.cos(a) * r * .46, py = y + Math.sin(a) * r * .46;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      } else if (disk.heavy) {
        // Brushed-brass ballast rim & lathe ring (keeps photoelastic interior readable!).
        ctx.strokeStyle = 'rgba(242, 192, 92, 0.92)';
        ctx.lineWidth = Math.max(.058, 3.2 * css);
        ctx.beginPath();
        ctx.arc(x, y, r * .93, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 224, 150, 0.45)';
        ctx.lineWidth = Math.max(.022, 1.2 * css);
        ctx.beginPath();
        ctx.arc(x, y, r * .68, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = 'rgba(242, 192, 92, 0.78)';
        ctx.beginPath();
        ctx.arc(x, y, Math.max(.06, r * .13), 0, Math.PI * 2);
        ctx.fill();
      }
      if (disk.isTarget) {
        // Golden target rescue reticle directly on the disc.
        ctx.strokeStyle = '#ffe07d';
        ctx.lineWidth = Math.max(.052, 2.6 * css);
        ctx.setLineDash([6 * css, 4 * css]);
        ctx.beginPath();
        ctx.arc(x, y, r + .08, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
        for (let k = 0; k < 4; k++) {
          const a = k * Math.PI / 2;
          ctx.beginPath();
          ctx.moveTo(x + Math.cos(a) * (r + .02), y + Math.sin(a) * (r + .02));
          ctx.lineTo(x + Math.cos(a) * (r + .20), y + Math.sin(a) * (r + .20));
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
  if (pathsEnabled) drawPaths(now);
  if (keystoneEnabled) drawKeystones(now);
  if (stackGame && stackRound) {
    // Optional frosted-glass World Record OR Friend Challenge silhouette overlay!
    const activeFriend = friendGhost && (!friendGhost.level || friendGhost.level === currentPuzzle?.id) ? friendGhost : null;
    const wrSil = activeFriend?.silhouette || (showWrGhost && currentPuzzle ? globalRecords[currentPuzzle.id]?.wrSilhouette : null);
    if (wrSil?.length) {
      ctx.save();
      ctx.strokeStyle = activeFriend ? 'rgba(255, 214, 122, 0.42)' : 'rgba(184, 228, 245, 0.34)';
      ctx.fillStyle = activeFriend ? 'rgba(255, 214, 122, 0.06)' : 'rgba(184, 228, 245, 0.06)';
      ctx.lineWidth = Math.max(.022, 1.1 * ratio / scale);
      for (const [gx, gy, gr] of wrSil) {
        ctx.beginPath();
        ctx.arc(gx, gy, gr, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
    // Live hover contact caustics: illuminate exact contact points pressing on the hovered stone!
    if (stackHoverDisk && !stackHoverDisk.hidden && !stackHoverDisk.pinned && !gesture) {
      const hp = stackHoverDisk.body.getPosition();
      const hr = stackHoverDisk.radius;
      const cnt = experiment.loadCounts[stackHoverDisk.slot] || 0;
      if (cnt > 0) {
        const base = stackHoverDisk.slot * experiment.maxLoads * 4;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        for (let k = 0; k < cnt; k++) {
          const nx = experiment.diskLoads[base + k * 4];
          const ny = experiment.diskLoads[base + k * 4 + 1];
          const fx = experiment.diskLoads[base + k * 4 + 2];
          const fy = experiment.diskLoads[base + k * 4 + 3];
          const mag = Math.hypot(fx, fy);
          if (mag < 2) continue;
          const cx = hp.x + nx * hr, cy = hp.y + ny * hr;
          const glowR = Math.min(.38, .14 + mag * .003);
          const alpha = Math.min(.72, .22 + mag * .005);
          const cg = ctx.createRadialGradient(cx, cy, .01, cx, cy, glowR);
          cg.addColorStop(0, `rgba(255, 224, 152, ${alpha.toFixed(3)})`);
          cg.addColorStop(1, 'rgba(255, 224, 152, 0)');
          ctx.fillStyle = cg;
          ctx.beginPath();
          ctx.arc(cx, cy, glowR, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }
    const right = chamberInnerRight();
    const css = ratio / scale;
    ctx.save();
    ctx.lineWidth = Math.max(.018, 1.1 * css);
    ctx.font = `600 ${Math.max(.22, 10 * css)}px system-ui`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    // Subtle 0-baseline mark at starting crown height so the ruler origin is immediately transparent.
    if (!currentPuzzle || currentPuzzle.goal.type === 'height') {
      const baseY = stackRound.start;
      ctx.strokeStyle = 'rgba(138, 174, 166, 0.28)';
      ctx.setLineDash([3 * css, 5 * css]);
      ctx.beginPath();
      ctx.moveTo(chamber.left, baseY);
      ctx.lineTo(right, baseY);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(138, 174, 166, 0.48)';
      ctx.beginPath();
      ctx.moveTo(chamber.left, baseY);
      ctx.lineTo(chamber.left + 9 * css, baseY);
      ctx.stroke();
      // Diegetic Platinum World Record hairline + etched Zachtronics community density ticks on the glass!
      const gr = currentPuzzle ? globalRecords[currentPuzzle.id] : null;
      if (gr?.worldBest > 0) {
        const wrY = stackRound.start - gr.worldBest * stackRound.diameter;
        if (wrY > trayTop + .35 && wrY < chamber.floor - .3) {
          ctx.strokeStyle = 'rgba(184, 228, 245, 0.42)';
          ctx.lineWidth = Math.max(.018, 1.1 * css);
          ctx.setLineDash([2.5 * css, 4.5 * css]);
          ctx.beginPath();
          ctx.moveTo(chamber.left, wrY);
          ctx.lineTo(right, wrY);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = 'rgba(196, 234, 248, 0.78)';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText(`WR +${gr.worldBest.toFixed(1)}`, chamber.left + .16, wrY - .05);
          ctx.textBaseline = 'middle';
        }
        if (gr.histogram?.counts?.length) {
          const { min: hMin, max: hMax, counts } = gr.histogram;
          const maxC = Math.max(1, ...counts);
          const span = Math.max(.2, hMax - hMin);
          ctx.fillStyle = 'rgba(184, 228, 245, 0.24)';
          for (let b = 0; b < counts.length; b++) {
            if (!counts[b]) continue;
            const v0 = hMin + (b / counts.length) * span;
            const v1 = hMin + ((b + 1) / counts.length) * span;
            const y0 = stackRound.start - v1 * stackRound.diameter;
            const y1 = stackRound.start - v0 * stackRound.diameter;
            if (y1 < trayTop || y0 > chamber.floor) continue;
            const barW = (.12 + (counts[b] / maxC) * .52);
            ctx.fillRect(right - barW - .03, Math.max(trayTop, y0) + .02, barW, Math.max(.04, Math.min(chamber.floor, y1) - Math.max(trayTop, y0) - .04));
          }
        }
      }
      if (stackRound.best < stackRound.start - .05) {
        const bestY = stackRound.best;
        ctx.strokeStyle = 'rgba(242, 206, 128, 0.36)';
        ctx.lineWidth = Math.max(.018, 1 * css);
        ctx.beginPath();
        ctx.moveTo(chamber.left, bestY);
        ctx.lineTo(right, bestY);
        ctx.stroke();
        ctx.fillStyle = '#f2ce80';
        ctx.beginPath();
        ctx.moveTo(chamber.left, bestY);
        ctx.lineTo(chamber.left - .26, bestY - .14);
        ctx.lineTo(chamber.left - .26, bestY + .14);
        ctx.closePath();
        ctx.fill();
      }
      ctx.fillStyle = 'rgba(148, 182, 174, 0.54)';
      ctx.fillText('0', chamber.left + 13 * css, baseY);
    }
    if (currentPuzzle?.goal.type === 'height') {
      const maxSteps = Math.floor((stackRound.start - (trayTop + .45)) / (stackRound.diameter * .5));
      for (let s = 1; s <= maxSteps; s++) {
        const discsUp = s * .5;
        const yTick = stackRound.start - discsUp * stackRound.diameter;
        const major = (s & 1) === 0;
        const reached = stackRound.best <= yTick + .02;
        const tickW = (major ? 9 : 4.5) * css;
        ctx.strokeStyle = reached ? 'rgba(255, 219, 145, 0.56)' : 'rgba(138, 174, 166, 0.34)';
        ctx.beginPath();
        ctx.moveTo(chamber.left, yTick);
        ctx.lineTo(chamber.left + tickW, yTick);
        ctx.stroke();
        if (major) {
          ctx.fillStyle = reached ? 'rgba(255, 219, 145, 0.76)' : 'rgba(148, 182, 174, 0.48)';
          ctx.fillText(`+${Math.round(discsUp)}`, chamber.left + tickW + 4 * css, yTick);
        }
      }
    }
    // Etched in-world next-medal target line for Height puzzles (1 clean line at a time!).
    if (currentPuzzle?.goal.type === 'height') {
      const nextM = puzzleCatalog?.nextMedalTarget(currentPuzzle, stackRound.medal);
      const targetVal = nextM ? nextM.value : currentPuzzle.goal.gold;
      const goalY = stackRound.start - targetVal * stackRound.diameter;
      if (goalY > trayTop + .1) {
        const lineCol = !nextM ? 'rgba(255, 210, 100, 0.85)'
          : nextM.tier === 1 ? 'rgba(232, 160, 104, 0.72)'
          : nextM.tier === 2 ? 'rgba(212, 223, 230, 0.72)'
          : 'rgba(255, 210, 100, 0.78)';
        const textCol = !nextM ? '#ffe79e'
          : nextM.tier === 1 ? '#f6ba8a'
          : nextM.tier === 2 ? '#e4eef5'
          : '#ffe394';
        ctx.strokeStyle = lineCol;
        ctx.lineWidth = Math.max(.024, 1.4 * css);
        ctx.setLineDash([7 * css, 4 * css]);
        ctx.beginPath();
        ctx.moveTo(chamber.left, goalY);
        ctx.lineTo(right, goalY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = `700 ${Math.max(.24, 11 * css)}px system-ui`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = textCol;
        ctx.fillText(
          nextM ? `${nextM.name.toUpperCase()} +${targetVal.toFixed(1)}` : `★ GOLD +${targetVal.toFixed(1)}`,
          right - .14, goalY - .06
        );
      }
    }
    ctx.restore();
  }
  if (stackRound && stackRound.best < stackRound.start) {
    const right = chamberInnerRight();
    ctx.save();
    ctx.strokeStyle = '#ffdb91a8';
    ctx.lineWidth = ratio / scale;
    ctx.setLineDash([5 * ratio / scale, 4 * ratio / scale]);
    ctx.beginPath();
    ctx.moveTo(chamber.left, stackRound.best);
    ctx.lineTo(right, stackRound.best);
    ctx.stroke();
    ctx.setLineDash([]);
    const bestDelta = (stackRound.start - stackRound.best) / stackRound.diameter;
    const fontPx = Math.max(.24, 11 * ratio / scale);
    ctx.font = `600 ${fontPx}px system-ui`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = '#ffdb91cc';
    ctx.fillText(`+${bestDelta.toFixed(1)}`, right - .14, stackRound.best - .06);
    ctx.restore();
  }
  if (stackGame && stackRound && !stackRound.collapsed && !stackPlacing) {
    const right = chamberInnerRight();
    if (stackHoverDisk && !stackHoverDisk.hidden && !stackHoverDisk.pinned) {
      const { x, y } = stackHoverDisk.body.getPosition();
      ctx.save();
      ctx.strokeStyle = stackHoverDisk.isTarget ? '#fff1a8' : '#ffdb91cc';
      ctx.lineWidth = Math.max(.048, 2.2 * ratio / scale);
      ctx.beginPath();
      ctx.arc(x, y, stackHoverDisk.radius + .07, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else if (canPlaceInPuzzle() && stackHand.length && stackHoverPoint) {
      const item = stackHand[0];
      const r = item.radius;
      const clampedX = Math.max(chamber.left + r + .01, Math.min(right - r - .01, stackHoverPoint.x));
      const inZone = stackHoverPoint.x >= chamber.left - r && stackHoverPoint.x <= right + r &&
        stackHoverPoint.y >= trayTop - r * .45 && stackHoverPoint.y <= chamber.floor;
      const previewY = inZone ? forceModel.stackPlacementY(
        experiment.disks, clampedX, stackHoverPoint.y, r, right, trayTop
      ) : null;
      ctx.save();
      if (previewY !== null) {
        // Find where the stone will land below (clampedX, previewY) for the drop guide & saddle stability cue.
        let landingY = chamber.floor - r * 1.035;
        for (const d of experiment.disks) {
          if (d.hidden) continue;
          const dp = d.body.getPosition();
          if (dp.y <= previewY - r * .5) continue;
          const reach = r + d.radius + r * .035;
          const dx = clampedX - dp.x;
          if (Math.abs(dx) < reach) {
            const sy = dp.y - Math.sqrt(reach * reach - dx * dx);
            if (sy >= previewY - .05) landingY = Math.min(landingY, sy);
          }
        }
        if (landingY > previewY + r * .35) {
          ctx.strokeStyle = item.heavy ? 'rgba(242, 192, 92, 0.42)' : 'rgba(255, 219, 145, 0.28)';
          ctx.lineWidth = Math.max(.022, 1.2 * ratio / scale);
          ctx.setLineDash([4 * ratio / scale, 4 * ratio / scale]);
          ctx.beginPath();
          ctx.moveTo(clampedX, previewY + r);
          ctx.lineTo(clampedX, landingY);
          ctx.stroke();
        }
        const newTop = landingY - r;
        const isHeightGoal = !currentPuzzle || currentPuzzle.goal.type === 'height';
        const beatsBest = isHeightGoal && newTop < stackRound.best - .02;
        if (beatsBest) {
          ctx.strokeStyle = 'rgba(136, 238, 178, 0.65)';
          ctx.lineWidth = Math.max(.024, 1.4 * ratio / scale);
          ctx.setLineDash([5 * ratio / scale, 4 * ratio / scale]);
          ctx.beginPath();
          ctx.moveTo(chamber.left, newTop);
          ctx.lineTo(right, newTop);
          ctx.stroke();
          ctx.setLineDash([]);
          const delta = (stackRound.start - newTop) / stackRound.diameter;
          const fontPx = Math.max(.26, 12 * ratio / scale);
          ctx.font = `600 ${fontPx}px system-ui`;
          ctx.textBaseline = 'bottom';
          ctx.fillStyle = '#9cf5be';
          // Avoid colliding with the right-wall BRONZE/SILVER/GOLD label when near the target line.
          const nextM = puzzleCatalog?.nextMedalTarget(currentPuzzle, stackRound.medal);
          const targetVal = nextM ? nextM.value : (currentPuzzle?.goal.gold ?? 99);
          const goalY = stackRound.start - targetVal * stackRound.diameter;
          if (Math.abs(newTop - goalY) < .58) {
            ctx.textAlign = 'left';
            ctx.fillText(`+${delta.toFixed(1)}`, chamber.left + .92, newTop - .08);
          } else {
            ctx.textAlign = 'right';
            ctx.fillText(`+${delta.toFixed(1)}`, right - .14, newTop - .08);
          }
        }
        // Saddle stability cue: count supporting contacts at (clampedX, landingY)
        let supports = 0;
        const onFloor = landingY + r >= chamber.floor - .12;
        if (onFloor) {
          const inGate1 = archGate && clampedX > archGate[0] && clampedX < archGate[1];
          const inGate2 = archGate2 && clampedX > archGate2[0] && clampedX < archGate2[1];
          const noFloor = !archGate && currentPuzzle?.layout && (currentPuzzle.id === 'tripod' || currentPuzzle.id === 'squeeze');
          if (!inGate1 && !inGate2 && !noFloor) supports += 2;
        }
        for (const d of experiment.disks) {
          if (d.hidden) continue;
          const dp = d.body.getPosition();
          if (dp.y <= landingY) continue;
          if (Math.hypot(dp.x - clampedX, dp.y - landingY) <= r + d.radius + .16) supports++;
        }
        // Soft cast shadow on the landing saddle beneath the held stone + subtle caustic stability glow.
        const shadowDist = Math.max(0, landingY - previewY);
        const shadowR = r * (0.95 + Math.min(0.45, shadowDist * 0.08));
        const shadowAlpha = Math.max(0.14, 0.36 - shadowDist * 0.03);
        const sg = ctx.createRadialGradient(clampedX, landingY + r * .18, r * .1, clampedX, landingY + r * .18, shadowR);
        sg.addColorStop(0, `rgba(4, 7, 6, ${shadowAlpha.toFixed(3)})`);
        sg.addColorStop(1, 'rgba(4, 7, 6, 0)');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.ellipse(clampedX, landingY + r * .18, shadowR, shadowR * .48, 0, 0, Math.PI * 2);
        ctx.fill();

        const causticRgb = item.heavy ? '245, 199, 107'
          : supports >= 2 ? '140, 238, 180'
          : supports === 1 ? '255, 190, 92'
          : '232, 140, 106';
        // Subtle focused caustic halo at the landing saddle (zero flat dashed circle!)
        const cg = ctx.createRadialGradient(clampedX, landingY, r * .25, clampedX, landingY, r * 1.35);
        cg.addColorStop(0, `rgba(${causticRgb}, 0.22)`);
        cg.addColorStop(1, `rgba(${causticRgb}, 0)`);
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(clampedX, landingY, r * 1.35, 0, Math.PI * 2);
        ctx.fill();

        // Translucent shaded glass/brass stone preview at the release position.
        const pg = ctx.createRadialGradient(clampedX - r * .3, previewY - r * .3, r * .08, clampedX, previewY, r);
        if (item.heavy) {
          pg.addColorStop(0, 'rgba(255, 234, 168, 0.62)');
          pg.addColorStop(.62, 'rgba(214, 162, 68, 0.42)');
          pg.addColorStop(1, 'rgba(138, 96, 26, 0.55)');
        } else {
          pg.addColorStop(0, `rgba(${causticRgb}, 0.34)`);
          pg.addColorStop(.68, 'rgba(146, 188, 180, 0.18)');
          pg.addColorStop(1, `rgba(${causticRgb}, 0.48)`);
        }
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(clampedX, previewY, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(${causticRgb}, 0.72)`;
        ctx.lineWidth = Math.max(.028, 1.4 * ratio / scale);
        ctx.stroke();
      } else if (stackHoverPoint.x >= chamber.left && stackHoverPoint.x <= right &&
          stackHoverPoint.y >= trayTop && stackHoverPoint.y <= chamber.floor) {
        ctx.setLineDash([4 * ratio / scale, 4 * ratio / scale]);
        ctx.strokeStyle = 'rgba(255, 118, 102, 0.45)';
        ctx.lineWidth = Math.max(.032, 1.6 * ratio / scale);
        ctx.beginPath();
        ctx.arc(stackHoverPoint.x, stackHoverPoint.y, r * .92, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }
  if (stackGame && !gpuScene && currentPuzzle?.id === 'vault' && stackRound &&
      stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.collapsed && !stackHand.length && !reduceMotion.matches) {
    // Diegetic Level 1 onboarding cue: gentle breathing highlight on the safest unloaded top stone.
    let bestDisk = null, bestScore = Infinity;
    for (const d of experiment.disks) {
      if (d.hidden || d.pinned) continue;
      const p = d.body.getPosition();
      const load = experiment.loadCounts[d.slot] || 0;
      const sc = load * 10 + p.y;
      if (sc < bestScore) { bestScore = sc; bestDisk = d; }
    }
    if (bestDisk) {
      const p = bestDisk.body.getPosition();
      const pulse = .5 + .5 * Math.sin(now / 420);
      ctx.save();
      ctx.strokeStyle = `rgba(176, 232, 206, ${(0.18 + 0.24 * pulse).toFixed(3)})`;
      ctx.lineWidth = Math.max(.036, 1.8 * ratio / scale);
      ctx.beginPath();
      ctx.arc(p.x, p.y, bestDisk.radius + .05 + pulse * .09, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
  if (stackGame && stackPinnedFlash) {
    const p = (now - stackPinnedFlash.start) / 420;
    if (p >= 1) {
      stackPinnedFlash = null;
    } else {
      const alpha = (1 - p) * .9;
      ctx.save();
      ctx.strokeStyle = `rgba(255, 138, 112, ${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(.05, 2.4 * ratio / scale);
      ctx.beginPath();
      ctx.arc(stackPinnedFlash.x, stackPinnedFlash.y, stackPinnedFlash.r + .06 + p * .24, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }
  if (stackGame && stackMedalSweep) {
    const p = (now - stackMedalSweep.start) / 700;
    if (p >= 1 || reduceMotion.matches) {
      stackMedalSweep = null;
    } else {
      const right = chamberInnerRight();
      const span = chamber.floor - trayTop;
      const bandY = chamber.floor - p * span;
      const bandH = Math.max(1.2, span * .22);
      const alpha = Math.sin(p * Math.PI) * .34;
      const rgb = stackMedalSweep.tier >= 4 ? '184, 228, 245' : stackMedalSweep.tier >= 3 ? '255, 210, 100' : stackMedalSweep.tier === 2 ? '212, 223, 230' : '217, 138, 84';
      ctx.save();
      ctx.beginPath();
      ctx.rect(chamber.left, trayTop, right - chamber.left, span);
      ctx.clip();
      const grad = ctx.createLinearGradient(0, bandY - bandH * .5, 0, bandY + bandH * .5);
      grad.addColorStop(0, `rgba(${rgb}, 0)`);
      grad.addColorStop(.5, `rgba(${rgb}, ${alpha.toFixed(3)})`);
      grad.addColorStop(1, `rgba(${rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(chamber.left, bandY - bandH * .5, right - chamber.left, bandH);
      ctx.restore();
    }
  }
  if (stackGame && stackCollapseMark) {
    const { x, y, radius: r, wasKeystone, time } = stackCollapseMark;
    const elapsed = Math.max(0, (now - (time || 0)) / 700);
    ctx.save();
    // Brief optical-bench lamp dip + expanding radial shockwave ripple (replaces flat red X sticker!).
    if (elapsed < 1 && !reduceMotion.matches) {
      const dip = Math.sin(elapsed * Math.PI) * .22;
      ctx.fillStyle = `rgba(4, 7, 6, ${dip.toFixed(3)})`;
      ctx.fillRect(-offsetX / scaleX, -offsetY / scale, board.width / scaleX, board.height / scale);
      const waveR = r * (1.2 + elapsed * 4.5);
      const waveA = (1 - elapsed) * .45;
      ctx.strokeStyle = wasKeystone ? `rgba(255, 118, 92, ${waveA.toFixed(3)})` : `rgba(255, 186, 108, ${waveA.toFixed(3)})`;
      ctx.lineWidth = Math.max(.035, (2.2 - elapsed * 1.4) * ratio / scale);
      ctx.beginPath();
      ctx.arc(x, y, waveR, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Soft lingering thermal glow at the break point.
    const ember = ctx.createRadialGradient(x, y, r * .1, x, y, r * 1.35);
    ember.addColorStop(0, wasKeystone ? 'rgba(255, 96, 76, 0.30)' : 'rgba(255, 178, 96, 0.24)');
    ember.addColorStop(1, 'rgba(255, 96, 76, 0)');
    ctx.fillStyle = ember;
    ctx.beginPath();
    ctx.arc(x, y, r * 1.35, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.strokeStyle = '#ffdb91';
  ctx.lineWidth = Math.max(.046, 2 * ratio / scale);
  for (const disk of selectedDiscs) {
    const { x, y } = disk.body.getPosition();
    ctx.beginPath();
    ctx.arc(x, y, disk.radius + .08, 0, Math.PI * 2);
    ctx.stroke();
  }
  if (selected) {
    const { x, y } = selected.body.getPosition();
    const lift = gesture?.mode === 'lift' ? Math.min(1, Math.max(0, gesture.rise / gesture.threshold)) : 0;
    if (gesture?.mode !== 'push' && !selectedDiscs.has(selected)) {
      ctx.beginPath();
      ctx.arc(x, y, selected.radius + .08, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffdb91';
      ctx.lineWidth = .046;
      ctx.stroke();
    }
    if (holdProgress > 0) {
      ctx.beginPath();
      ctx.arc(x, y, selected.radius + .08, -Math.PI / 2, (holdProgress * 2 - .5) * Math.PI);
      ctx.strokeStyle = '#ff9168';
      ctx.lineWidth = .105;
      ctx.stroke();
    }
    if (lift > 0 && !reduceMotion.matches) {
      drawDisk(selected, x, y - lift * .64, lift, .65 + lift * .25);
    }
  }
  floating = floating.filter(entry => {
    const progress = (now - entry.start) / 240;
    if (progress >= 1) return false;
    const ease = 1 - (1 - Math.max(0, progress)) ** 3;
    drawDisk(entry.disk, entry.x, entry.y - entry.lift - ease * .85, ease, 1 - ease);
    return true;
  });
}

function animateLift(disk, lift = 0) {
  if (reduceMotion.matches) return;
  const { x, y } = disk.body.getPosition();
  floating.push({ disk, x, y, lift, start: performance.now() });
}

function removeDiscs(disks, lift = 0) {
  disks = disks.filter(d => d && !d.pinned && !d.hidden);
  if (!disks.length) return;
  if (stackGame) pushStackUndo();
  if (stackGame && disks.length === 1) {
    const target = disks[0];
    const pos = target.body.getPosition();
    let score = 0;
    if (typeof forceKeystone !== 'undefined') {
      const ks = forceKeystone.computeKeystones(experiment);
      score = ks.criticality[target.slot] ?? 0;
    }
    stackLastRemoved = { x: pos.x, y: pos.y, radius: target.radius, score, wasKeystone: score >= .48, time: performance.now() };
  }
  quietTicks = 0;
  pathSnapshot = null;
  keystoneSnapshot = null;
  refinementIndex = 0;
  let centerX = 0;
  for (const disk of disks) {
    animateLift(disk, lift);
    disk.hidden = true;
    selectedDiscs.delete(disk);
    centerX += disk.body.getPosition().x;
  }
  updateSelectionButton();
  resetButton.hidden = false;
  if (stackGame) {
    stackHoverDisk = null;
    const keepInHand = !currentPuzzle || currentPuzzle.goal.type === 'height' || currentPuzzle.goal.type === 'rescue';
    for (const disk of disks) {
      stackLiftedThisRun.add(disk.id);
      stackMoveSeq.push(['r', disk.id]);
      if (keepInHand) {
        if (currentPuzzle?.goal.type === 'rescue' && stackHand.length >= MAX_STACK_HAND) {
          stackHand.shift();
          if (stackRound) stackRound.discarded = (stackRound.discarded || 0) + 1;
        }
        stackHand.push({ radius: disk.radius, density: disk.density || 1, heavy: Boolean(disk.heavy) });
      }
      if (stackRound) {
        stackRound.removed++;
        if (disk.isTarget) stackRound.targetRescued = true;
      }
    }
    const ttfmMeta = !stackFirstMoveSent && stackRoundStartedAt
      ? { ttfmMs: Math.round(performance.now() - stackRoundStartedAt) }
      : undefined;
    stackFirstMoveSent = true;
    telemetry?.track('move', {
      level: currentPuzzle?.id || 'vault',
      attempt: puzzleAttemptCount.get(currentPuzzle?.id || 'vault') || 1,
      action: 'lift',
      moves: (stackRound?.removed || 0) + (stackRound?.placed || 0),
      ...(ttfmMeta ? { meta: ttfmMeta } : {})
    });
    syncHandUi();
    updateStackGoalUi();
    updateBoardCursor();
    if (currentPuzzle?.goal.type === 'excavate') {
      const nextM = puzzleCatalog?.nextMedalTarget(currentPuzzle, stackRound?.medal || 0);
      stackHelp.textContent = nextM
        ? `Removed ${stackRound?.removed ?? 0} of ${nextM.value} for ${nextM.name}.`
        : `Removed ${stackRound?.removed ?? 0} discs — Gold mastered!`;
    } else if (currentPuzzle?.goal.type === 'rescue' && stackRound?.targetRescued) {
      stackHelp.textContent = 'Target extracted — waiting for arch to settle…';
    } else if (!stackRound?.medal) {
      stackHelp.textContent = idlePromptFor(currentPuzzle);
    }
  } else if (!experiment.floorClosed) {
    archPulled += disks.length;
    notice.textContent = `${archPulled} ${archPulled === 1 ? 'disc' : 'discs'} removed`;
    notice.hidden = false;
  }
  vibrate(10);
  audio?.lift(panAt(centerX / disks.length), disks.some(d => d.heavy));
  experiment.removeMany(disks);
  stressRevision++;
  opticsDirty = true;
  if (selected?.hidden) selected = null;
  framesLeft = 420;
  updateCount();
  requestFrame();
}

deleteSelectedButton.addEventListener('click', () => {
  if (gesture) return;
  pruneSelection();
  if (!selectedDiscs.size) return;
  removeDiscs([...selectedDiscs]);
  board.focus({ preventScroll: true });
});

function dismissHint() {
  if (hint.classList.contains('dismissed')) return;
  hint.classList.add('dismissed');
  try { localStorage.setItem('force-chains-hint', 'seen'); } catch { /* Storage is optional. */ }
}

function vibrate(milliseconds) {
  if (!reduceMotion.matches && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(milliseconds);
}

function setPressure(value, feel = false) {
  directVise = false;
  quietTicks = 0;
  estimatedTickMs = Math.max(estimatedTickMs, 2);
  const level = Math.max(0, Math.min(100, Math.round(value)));
  const previous = Number(pressureValue.textContent.slice(0, -1));
  if (feel && ((level === 0 && previous !== 0) || (level === 100 && previous !== 100) ||
      (previous < 50 && level >= 50) || (previous > 50 && level <= 50))) {
    vibrate(6);
    audio?.detent(level);
  }
  pressure.value = level;
  syncSlider(pressure);
  if (level === previous) return;
  cancelArchOpening();
  pressureValue.textContent = level + '%';
  experiment.setPressure(level);
  framesLeft = Math.max(framesLeft, 720);
  requestFrame();
}

function drop(x, y) {
  quietTicks = 0;
  const disk = experiment.drop(x, y);
  notice.hidden = Boolean(disk);
  if (!disk) {
    notice.textContent = 'Tray full. Remove a disc first.';
    return;
  }
  audio?.clink(.38, .45, panAt(x ?? (chamber.left + trayRight) / 2));
  framesLeft = 600;
  stressRevision++;
  opticsDirty = true;
  updateCount();
  requestFrame();
}

function boardPoint(event, touchLiftPx = 0) {
  const rect = boardRect;
  const liftY = (touchLiftPx && event.pointerType === 'touch') ? touchLiftPx : 0;
  return {
    x: ((event.clientX - rect.left) * ratio - offsetX) / scaleX,
    y: ((event.clientY - rect.top - liftY) * ratio - offsetY) / scale
  };
}

function pick({ x, y }, slop) {
  let best = null;
  let nearest = Infinity;
  for (const disk of experiment.disks) {
    if (disk.hidden) continue;
    const pos = disk.body.getPosition();
    const dx = pos.x - x, dy = pos.y - y;
    const distance = dx*dx + dy*dy;
    if (distance <= (disk.radius + slop) ** 2 && distance < nearest) {
      nearest = distance;
      best = disk;
    }
  }
  return best;
}

board.addEventListener('pointerdown', event => {
  if (waterfall || gesture || event.button !== 0) return;
  boardRect = board.getBoundingClientRect();
  quietTicks = 0;
  const point = boardPoint(event);
  if (stackGame) {
    if (continuumSession) {
      if (continuumSession.onPointerDown(point, event.pointerType)) {
        gesture = { mode: 'continuum', pointer: event.pointerId, x: event.clientX, y: event.clientY, pointerType: event.pointerType };
        board.setPointerCapture(event.pointerId);
        board.style.cursor = 'grabbing';
        requestFrame(true);
      }
      return;
    }
    if (!stackRound || stackRound.collapsed || stackPlacing) return;
    const rackIdx = canPlaceInPuzzle() && stackHand.length ? pickRackSlot(point) : -1;
    if (rackIdx >= 0 && rackIdx < stackHand.length) {
      // Grab or tap directly in the physical 3-slot staging rack to promote & aim.
      if (rackIdx > 0) {
        const [chosen] = stackHand.splice(rackIdx, 1);
        stackHand.unshift(chosen);
        syncHandUi();
      }
      stackHoverPoint = point;
      stackHoverDisk = null;
      gesture = { mode: 'stack', pointer: event.pointerId, x: event.clientX, y: event.clientY,
        slop: dragSlop, moved: false, startDisk: null, lifted: true, aiming: true, fromRack: true, pointerType: event.pointerType };
      audio?.lift(panAt(point.x), Boolean(stackHand[0]?.heavy));
      telemetry?.track('signal', { level: currentPuzzle?.id || 'vault', action: 'rack_drag', meta: { rackDrags: 1 } });
      board.setPointerCapture(event.pointerId);
      requestFrame();
      return;
    }
    const slop = (event.pointerType === 'touch' ? 8 : 0) * ratio / scale;
    const startDisk = pick(point, slop);
    if (startDisk && currentPuzzle?.goal.type === 'excavate' && simulationMoving()) {
      stackHelp.textContent = 'Let the arch settle before the next pull…';
      audio?.detent(60);
      return;
    }
    if (startDisk && !startDisk.pinned && (!currentPuzzle || currentPuzzle.goal.type === 'height') && stackHand.length >= MAX_STACK_HAND) {
      stackHelp.textContent = `Hand full (${MAX_STACK_HAND}/${MAX_STACK_HAND}) — place a stone before taking another.`;
      audio?.detent(70);
      vibrate(6);
      return;
    }
    if (startDisk?.pinned) {
      const pos = startDisk.body.getPosition();
      stackPinnedFlash = { x: pos.x, y: pos.y, r: startDisk.radius, start: performance.now() };
      stackHelp.textContent = 'Fixed steel bolt — anchored to the frame.';
      audio?.boltTap?.(panAt(pos.x));
      vibrate(8);
      requestFrame();
      return;
    }
    const aiming = !startDisk && canPlaceInPuzzle() && stackHand.length > 0;
    stackHoverPoint = point;
    stackHoverDisk = startDisk;
    gesture = { mode: 'stack', pointer: event.pointerId, x: event.clientX, y: event.clientY,
      slop: startDisk ? 12 : dragSlop, moved: false, startDisk, lifted: false, aiming, pointerType: event.pointerType };
    updateBoardCursor(startDisk);
    board.setPointerCapture(event.pointerId);
    requestFrame();
    return;
  }
  const platePosition = experiment.piston.getPosition()[pusherAxis];
  const handle = plateHandle(platePosition);
  const onHandle = Math.abs(point.y - handle.y) <= handle.size * .6 &&
    Math.abs(point.x - handle.x) <= handle.size * .6;
  const topPusher = pusherAxis === 'y';
  const rightEdge = topPusher ? trayRight : platePosition - pistonHalfWidth;
  const topEdge = topPusher ? platePosition + pistonHalfWidth : trayTop;
  const onPlate = onHandle || (Math.abs(point[pusherAxis] - platePosition) < pistonHalfWidth &&
    (topPusher ? point.x >= chamber.left && point.x <= trayRight : point.y >= trayTop && point.y <= chamber.floor));
  const disk = onHandle ? null : pick(point, onPlate ? 0 : (event.pointerType === 'touch' ? 10 : 4) * ratio / scale);
  const inOpening = !disk && point.x > chamber.left && point.x < rightEdge &&
    point.y >= topEdge && point.y < chamber.floor;
  if (!onPlate && !disk && !inOpening) return;
  selected = disk;
  let mode = 'drop';
  if (onPlate && !disk) mode = 'pressure';
  else if (disk) mode = pushMode ? 'push' : 'lift';
  gesture = { pointer: event.pointerId, x: event.clientX, y: event.clientY, started: performance.now(),
    mode, onHandle, startPoint: point, grabOffset: platePosition - point[pusherAxis], initialPressure: Number(pressure.value),
    threshold: Math.max(18, .63 * scale / ratio), rise: 0, moved: false,
    slop: mode === 'push' ? (event.pointerType === 'touch' ? 7 : 3) : dragSlop };

  board.setPointerCapture(event.pointerId);
  requestFrame(mode !== 'push');
});

function trackPointer(event) {
  gesture.rise = gesture.y - event.clientY;
  const sideways = event.clientX - gesture.x;
  gesture.moved ||= Math.hypot(gesture.rise, sideways) > gesture.slop;
  if (gesture.mode === 'pressure' && gesture.moved) {
    dismissHint();
    directVise = true;
    quietTicks = 0;
    cancelArchOpening();
    const faceOffset = pusherAxis === 'y' ? pistonHalfWidth : -pistonHalfWidth;
    experiment.setPlateTarget?.(boardPoint(event)[pusherAxis] + gesture.grabOffset + faceOffset);
    framesLeft = Math.max(framesLeft, 420);
  } else if (gesture.mode === 'push' && gesture.moved) {
    dismissHint();
    if (!experiment.push && selected) {
      experiment.grab(selected, gesture.startPoint);
    }
    if (experiment.threaded) {
      const samples = event.getCoalescedEvents?.();
      experiment.dragSamples((event.type === 'pointerup' ? [event] : samples?.length ? samples : [event]).map(sample => ({
        ...boardPoint(sample), time: performance.timeOrigin + sample.timeStamp
      })));
    } else {
      experiment.dragTo(boardPoint(event));
      framesLeft = Math.max(framesLeft, 420);
    }
  }
}

board.addEventListener('contextmenu', event => {
  if (gesture?.mode === 'push' || gesture?.mode === 'removed') event.preventDefault();
});

board.addEventListener('pointermove', event => {
  if (gesture?.pointer === event.pointerId) {
    if (gesture.mode === 'continuum' && continuumSession) {
      continuumSession.onPointerMove(boardPoint(event));
      requestFrame(true);
      return;
    }
    trackPointer(event);
    if (gesture.mode === 'stack') {
      stackHoverPoint = boardPoint(event, gesture.aiming ? 48 : 0);
      // Fluid 1-gesture drag-and-drop (on build/rescue levels only; excavate deletes cleanly on tap release so dragging away cancels).
      if (canPlaceInPuzzle() && gesture.startDisk && !gesture.lifted && gesture.moved && !gesture.startDisk.hidden && !gesture.startDisk.pinned) {
        removeDiscs([gesture.startDisk]);
        // Put the just-lifted disc at the front of hand so releasing drops THIS exact disc!
        if (stackHand.length > 1) stackHand.unshift(stackHand.pop());
        gesture.lifted = true;
        gesture.aiming = true;
        stackHoverDisk = null;
      }
      if (gesture.aiming) stackHoverDisk = null;
      updateBoardCursor(stackHoverDisk);
      requestFrame();
      return;
    }
    requestFrame(overlaysMoving() || gesture?.mode === 'pressure');
    return;
  }
  if (stackGame && !gesture && stackRound && !stackRound.collapsed && !stackPlacing && event.pointerType !== 'touch') {
    boardRect = board.getBoundingClientRect();
    const pt = boardPoint(event);
    stackHoverPoint = pt;
    const over = pick(pt, 0);
    stackHoverDisk = over && !over.pinned ? over : null;
    updateBoardCursor(over);
    requestFrame();
  }
});

board.addEventListener('pointerleave', () => {
  if (stackGame && !gesture && (stackHoverPoint || stackHoverDisk)) {
    stackHoverPoint = stackHoverDisk = null;
    updateBoardCursor(null);
    requestFrame();
  }
});

function inStackDropZone(point, r, right) {
  return point.x >= chamber.left - r && point.x <= right + r &&
    point.y >= trayTop - r * .45 && point.y <= chamber.floor;
}

function endPointer(event) {
  if (gesture?.pointer !== event.pointerId) return;
  if (gesture.mode === 'continuum' && continuumSession) {
    continuumSession.onPointerUp();
    board.style.cursor = 'default';
    gesture = null;
    requestFrame(true);
    return;
  }
  if (event.type === 'pointerup') {
    trackPointer(event);
    if (gesture.mode === 'stack' && !stackRound.collapsed) {
      const point = boardPoint(event, (gesture.lifted || gesture.aiming) ? 48 : 0);
      const right = chamberInnerRight();
      if (gesture.lifted && canPlaceInPuzzle() && stackHand.length) {
        const r = stackHand[0].radius;
        const clampedX = Math.max(chamber.left + r + .01, Math.min(right - r - .01, point.x));
        if (inStackDropZone(point, r, right) &&
            forceModel.stackPlacementY(experiment.disks, clampedX, point.y, r, right, trayTop) !== null) {
          placeStackDisc({ x: clampedX, y: point.y });
        }
      } else if (gesture.aiming && canPlaceInPuzzle() && stackHand.length) {
        const r = stackHand[0].radius;
        const clampedX = Math.max(chamber.left + r + .01, Math.min(right - r - .01, point.x));
        if (inStackDropZone(point, r, right)) placeStackDisc({ x: clampedX, y: point.y });
      } else if (!gesture.moved) {
        const slop = (gesture.pointerType === 'touch' ? 8 : 0) * ratio / scale;
        const disk = pick(point, slop);
        if (disk && !disk.pinned) removeDiscs([disk]);
        else if (!disk && canPlaceInPuzzle() && stackHand.length) {
          const r = stackHand[0].radius;
          const clampedX = Math.max(chamber.left + r + .01, Math.min(right - r - .01, point.x));
          if (inStackDropZone(point, r, right)) placeStackDisc({ x: clampedX, y: point.y });
        }
      }
      if (gesture.pointerType === 'touch') stackHoverPoint = stackHoverDisk = null;
    }
    if (gesture.mode === 'pressure' && gesture.onHandle && !gesture.moved) {
      if (event.timeStamp - lastPlateTap <= 330) {
        setPressure(Number(pressure.value) >= 80 ? 0 : 100, true);
        dismissHint();
        lastPlateTap = -Infinity;
      } else lastPlateTap = event.timeStamp;
    }
    if (selected && !selected.hidden && !gesture.moved && ['push', 'lift'].includes(gesture.mode)) {
      if (selectedDiscs.has(selected)) selectedDiscs.delete(selected);
      else selectedDiscs.add(selected);
      updateSelectionButton();
      dismissHint();
    } else if (selected && gesture.mode === 'lift' && gesture.rise >= gesture.threshold) {
      removeDiscs([selected], .64);
      notice.hidden = true;
    } else if (gesture.mode === 'drop' && !gesture.moved) {
      if (selectedDiscs.size) {
        selectedDiscs.clear();
        updateSelectionButton();
      } else {
        const pt = boardPoint(event);
        drop(pt.x, pt.y);
      }
    }
  }
  if (gesture.mode === 'pressure' && directVise) {
    experiment.lockVise?.();
  }
  if (gesture.mode === 'push' && experiment.push) {
    experiment.releaseGrip(performance.timeOrigin + event.timeStamp);
    framesLeft = Math.max(framesLeft, 420);
  }
  gesture = selected = null;
  updateBoardCursor();
  requestFrame();
}

for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  board.addEventListener(event, endPointer);
}
for (const event of ['pointerup', 'pointercancel']) {
  window.addEventListener(event, endPointer);
}

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
board.addEventListener('keydown', event => {
  if (waterfall || gesture || (stackGame && (!stackRound || stackRound.collapsed || stackPlacing))) return;
  const direction = directions[event.key];
  if (!direction && !['Enter', ' ', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === 'Escape') {
    selected = null;
    selectedDiscs.clear();
    updateSelectionButton();
  } else if (!selected) {
    selected = experiment.disks.find(disk => disk.id === 33) || experiment.disks[0];
  } else if (!direction && !event.repeat) {
    if (stackGame && event.shiftKey) {
      placeStackDisc({ x: selected.body.getPosition().x, y: trayTop });
    } else removeDiscs([selected]);
  } else if (direction) {
    const origin = selected.body.getPosition();
    const [dx, dy] = direction;
    let nearest = Infinity;
    let choice = selected;
    for (const disk of experiment.disks) {
      if (disk.hidden) continue;
      const pos = disk.body.getPosition();
      const along = (pos.x - origin.x) * dx + (pos.y - origin.y) * dy;
      const across = Math.abs((pos.x - origin.x) * dy - (pos.y - origin.y) * dx);
      if (along < Math.max(.04, selected.radius * .3)) continue;
      const distance = along + across * 2;
      if (distance < nearest) {
        nearest = distance;
        choice = disk;
      }
    }
    selected = choice;
  }
  requestFrame();
});
board.addEventListener('blur', () => {
  if (!gesture) selected = null;
  requestFrame();
});

function updateFilters() {
  const degrees = Number(filterAngle.value);
  const fixedAngle = 22 * Math.PI / 180;
  angleValue.value = degrees + '°';
  filterAngle.setAttribute('aria-valuetext', degrees + ' degrees');
  syncSlider(filterAngle);
  if (stackFilterAngle) {
    stackFilterAngle.value = String(degrees);
    stackFilterAngle.setAttribute('aria-valuetext', degrees + ' degrees');
    syncSlider(stackFilterAngle);
  }
  if (stackAngleValue) stackAngleValue.value = degrees + '°';
  filters = forceOptics.polarizers(fixedAngle, fixedAngle + degrees * Math.PI / 180, circularOptics);
  refinementIndex = 0;
  opticsDirty = true;
  requestFrame(!renderGpuOptics);
}
stackFilterAngle?.addEventListener('input', () => {
  filterAngle.value = stackFilterAngle.value;
  updateFilters();
});

filterAngle.addEventListener('input', updateFilters);

lensButton.addEventListener('click', () => {
  lens = !lens;
  opticalLayer.hidden = (!lens && !gpuScene) || !renderGpuOptics;
  opticsDirty = true;
  lensButton.setAttribute('aria-pressed', lens);
  filterAngle.disabled = !lens;
  requestFrame();
});
function setPushMode(enabled) {
  pushMode = enabled;
  pushButton.setAttribute('aria-pressed', enabled);
  liftButton.setAttribute('aria-pressed', !enabled);

}

pushButton.addEventListener('click', () => setPushMode(true));
liftButton.addEventListener('click', () => setPushMode(false));
resetButton.addEventListener('click', () => {
  if (showingArchDemo && !stackGame) startArchDemo(pusherAxis);
  else reset();
});
function releaseFloor(useArchGate = false) {
  if (!experiment.floorClosed) return;
  cancelArchOpening();
  floorOpenedAt = performance.now();
  resetButton.hidden = false;
  vibrate(10);
  audio?.shutter();
  quietTicks = 0;
  estimatedTickMs = Math.max(estimatedTickMs, 2);
  pathSnapshot = null;
  keystoneSnapshot = null;
  if (useArchGate && pusherAxis === 'y') {
    archGate = forceModel.centeredOpening(trayRight, forceModel.topArchLayout.opening);
    experiment.releaseFloor(...archGate);
  } else if (useArchGate && experiment.disks.length) {
    archGate = forceModel.archOpening(experiment.piston.getPosition().x - pistonHalfWidth, experiment.disks);
    experiment.releaseFloor(archGate[0], archGate[1]);
  } else {
    archGate = null;
    experiment.releaseFloor();
  }
  stressRevision++;
  opticsDirty = true;
  floorButton.disabled = true;
  floorButton.textContent = archGate ? 'Arch gate open' : 'Floor open';
  archPulled = 0;
  if (archGate) {
    notice.textContent = 'The gate is open. Try removing a disc.';
  } else {
    notice.replaceChildren(
      'The wide tray drains when opened. Try ',
      Object.assign(document.createElement('button'), {
        type: 'button', className: 'notice-link', textContent: 'Top-push arch',
        onclick: () => startArchDemo('y')
      }),
      ' or ',
      Object.assign(document.createElement('button'), {
        type: 'button', className: 'notice-link', textContent: 'Puzzles',
        onclick: () => openStackGame()
      }),
      ' for a self-supporting arch.'
    );
  }
  notice.hidden = false;
  framesLeft = Math.max(framesLeft, 850);
  requestFrame();
}

function cancelArchOpening() {
  clearTimeout(archTimer);
  archJamTick = null;
}

function maybeOpenArchFloor() {
  if (archJamTick === null || (experiment.threaded && !hasSnapshot)) return;
  const tick = experiment.threaded ? experiment.tick : localTick;
  const settled = experiment.threaded ? !experiment.running : !trayIsMoving();
  if (tick >= archJamTick || (settled && performance.now() >= archOpenAfter)) releaseFloor(true);
}

floorButton.addEventListener('click', () => releaseFloor(showingArchDemo));
soundButton?.addEventListener('click', () => {
  const active = audio ? audio.setEnabled(!audio.enabled) : false;
  soundButton.setAttribute('aria-pressed', String(active));
});
function setGrainMix(mixed) {
  if (bidisperse === mixed) return;
  bidisperse = mixed;
  grainMixedButton?.setAttribute('aria-pressed', String(mixed));
  grainUniformButton?.setAttribute('aria-pressed', String(!mixed));
  if (showingArchDemo && !stackGame) startArchDemo(pusherAxis);
  else reset(showingArchDemo);
}
grainMixedButton?.addEventListener('click', () => setGrainMix(true));
grainUniformButton?.addEventListener('click', () => setGrainMix(false));
function setCircularOptics(enabled) {
  if (circularOptics === enabled) return;
  circularOptics = enabled;
  opticsPlaneButton?.setAttribute('aria-pressed', String(!enabled));
  opticsCircularButton?.setAttribute('aria-pressed', String(enabled));
  updateFilters();
}
opticsPlaneButton?.addEventListener('click', () => setCircularOptics(false));
opticsCircularButton?.addEventListener('click', () => setCircularOptics(true));
// Defer AudioContext creation until a user gesture (avoids autoplay console warnings on cold load).
if (navigator.userActivation?.hasBeenActive) audio?.unlock(false);
const unlockEvents = ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'];
const unlockAudio = () => {
  if (!audio) return;
  audio.unlock(true);
  if (audio.unlocked) {
    for (const type of unlockEvents) window.removeEventListener(type, unlockAudio, true);
  }
};
for (const type of unlockEvents) window.addEventListener(type, unlockAudio, { capture: true, passive: true });
function selectPusher(axis) {
  pusherAxis = axis;
  sidePusherButton.setAttribute('aria-pressed', String(axis === 'x'));
  topPusherButton.setAttribute('aria-pressed', String(axis === 'y'));
  const url = new URL(location.href);
  if (axis === 'y') url.searchParams.set('pusher', 'top');
  else url.searchParams.delete('pusher');
  if (url.href !== location.href) history.replaceState(null, '', url);
}

for (const [button, axis] of [[sidePusherButton, 'x'], [topPusherButton, 'y']]) {
  button.addEventListener('click', () => {
    if (axis === pusherAxis && !showingArchDemo) return;
    selectPusher(axis);
    reset();
    controlsMenu.hidePopover?.();
  });
}

function startArchDemo(axis) {
  selectPusher(axis);
  reset(true);
  controlsMenu.hidePopover?.();
  if (axis === 'x') setPressure(100);
  else directVise = true;
  notice.textContent = axis === 'y' ? 'The top press is moving down.' : 'The side press is moving in.';
  notice.hidden = false;
  const seconds = forceModel.archPressSeconds;
  const clampTicks = Math.round(seconds / (experiment.timeStep || physicsTimeStep));
  archJamTick = (experiment.threaded ? experiment.tick : localTick) + clampTicks;
  archOpenAfter = performance.now() + seconds * 1000;
  archTimer = setTimeout(maybeOpenArchFloor, seconds * 1000 + 1);
}
archButton.addEventListener('click', () => startArchDemo('x'));
topArchButton.addEventListener('click', () => startArchDemo('y'));
dropButton.addEventListener('click', () => drop());
pressure.addEventListener('input', () => setPressure(Number(pressure.value)));
friction.addEventListener('input', () => {
  quietTicks = 0;
  estimatedTickMs = Math.max(estimatedTickMs, 2);
  experiment.setFriction(Number(friction.value));
  frictionValue.textContent = friction.value + '%';
  syncSlider(friction);
  framesLeft = 420;
  requestFrame();
});
tempo.addEventListener('input', () => {
  timeMultiplier = Number(tempo.value);
  tempoValue.textContent = timeMultiplier.toLocaleString('en') + '×';
  syncSlider(tempo);
  experiment.setRate?.(timeMultiplier);
});
const scaleButtons = Array.from(document.querySelectorAll('.scale-presets button'));
function syncScaleButtons() {
  for (const btn of scaleButtons) {
    btn.setAttribute('aria-pressed', String(Number(btn.dataset.discs) === targetDiscs));
  }
}
for (const btn of scaleButtons) {
  btn.addEventListener('click', () => {
    const next = Number(btn.dataset.discs);
    if (!next || next === targetDiscs) return;
    targetDiscs = next;
    meter = meterRequested || targetDiscs > 2000 ? meterEl : null;
    if (!meter) meterEl.hidden = true;
    syncScaleButtons();
    const url = new URL(location.href);
    if (next === defaultDiscs) url.searchParams.delete('discs');
    else url.searchParams.set('discs', String(next));
    history.replaceState(null, '', url);
    reset(false);
  });
}
syncScaleButtons();
const scaleLink = document.querySelector('#disc-mode');
if (targetDiscs === 1000) {
  scaleLink.href = './';
  scaleLink.textContent = 'Standard tray';
}
selectPusher(pusherAxis);
function openStackGame() {
  if (isProdSandboxHost) {
    location.assign(PUZZLES_ORIGIN + '/');
    return;
  }
  const url = new URL(location.href);
  url.searchParams.delete('waterfall');
  url.searchParams.set('stack', '1');
  location.assign(url);
}
function backToTray() {
  if (isPuzzlesHost) {
    location.assign(SANDBOX_ORIGIN + '/');
    return;
  }
  const url = new URL(location.href);
  url.searchParams.delete('waterfall');
  url.searchParams.delete('stack');
  url.searchParams.delete('level');
  location.assign(url);
}
const quickModeButton = document.querySelector('#quick-mode');
if (quickModeButton) {
  const done = clearedCount();
  if (stackGame) {
    quickModeButton.textContent = isPuzzlesHost ? 'Sandbox' : 'Exit';
    quickModeButton.setAttribute('aria-label', isPuzzlesHost ? 'Open Force Chains sandbox' : 'Back to sandbox tray');
    quickModeButton.title = isPuzzlesHost ? 'Open Force Chains sandbox' : 'Back to sandbox tray';
  } else {
    quickModeButton.textContent = waterfall
      ? 'Back to tray'
      : done > 0 ? `Puzzles · ${done}/${puzzleCatalog?.levels.length || 10}` : 'Puzzles';
  }
  quickModeButton.addEventListener('click', () => {
    if (stackGame || waterfall) backToTray();
    else openStackGame();
  });
}
if (stackGame && menuButton) {
  menuButton.textContent = 'Optics';
  menuButton.setAttribute('aria-label', 'Optics and simulator controls');
}
if (stackGame && fullscreenButton && document.fullscreenEnabled) {
  fullscreenButton.hidden = false;
  const syncFullscreenBtn = () => {
    const active = Boolean(document.fullscreenElement);
    fullscreenButton.setAttribute('aria-pressed', String(active));
    fullscreenButton.title = active ? 'Exit fullscreen' : 'Fullscreen';
  };
  fullscreenButton.addEventListener('click', () => {
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});
  });
  document.addEventListener('fullscreenchange', syncFullscreenBtn);
  syncFullscreenBtn();
}
undoButton?.addEventListener('click', () => undoStackMove());
levelsClose?.addEventListener('click', () => levelsMenu?.hidePopover?.());
window.addEventListener('keydown', event => {
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target?.tagName === 'INPUT') return;
  if (event.key === 'k' || event.key === 'K') {
    if (!waterfall && keystonesButton) {
      event.preventDefault();
      keystonesButton.click();
    }
    return;
  }
  if (event.key === 'f' || event.key === 'F') {
    if (stackGame && fullscreenButton && !fullscreenButton.hidden) {
      event.preventDefault();
      fullscreenButton.click();
    } else if (!stackGame && !waterfall && pathsButton) {
      event.preventDefault();
      pathsButton.click();
    }
    return;
  }
  if (!stackGame) return;
  if (event.key === 'g' || event.key === 'G') {
    if (currentPuzzle && globalRecords[currentPuzzle.id]?.wrSilhouette?.length) {
      event.preventDefault();
      showWrGhost = !showWrGhost;
      requestFrame();
    }
  } else if (event.key === 'z' || event.key === 'Z') {
    if (stackUndoHistory.length && !stackPlacing) {
      event.preventDefault();
      undoStackMove();
    }
  } else if (event.key === 'r' || event.key === 'R') {
    event.preventDefault();
    reset();
  } else if (stackRound?.collapsed && event.key === ' ') {
    event.preventDefault();
    reset();
  } else if (stackRound?.cleared && event.key === 'Enter' && !stackAction?.hidden) {
    const next = nextRecommendedPuzzle();
    if (next && next.id !== currentPuzzle?.id) {
      event.preventDefault();
      selectPuzzle(next.id);
    }
  }
});
const waterfallButton = document.querySelector('#waterfall-mode');
waterfallButton.textContent = waterfall ? 'Back to tray' : 'Waterfall';
waterfallButton.addEventListener('click', () => {
  const url = new URL(location.href);
  if (waterfall) url.searchParams.delete('waterfall');
  else url.searchParams.set('waterfall', '1');
  location.assign(url);
});
const stackModeButton = document.querySelector('#stack-mode');
if (stackModeButton) {
  stackModeButton.textContent = stackGame ? 'Back to tray' : 'Puzzles';
  stackModeButton.addEventListener('click', () => {
    if (stackGame) backToTray();
    else openStackGame();
  });
}
if (stackGame) {
  document.title = isPuzzlesHost ? 'Force Chains Puzzles — Photoelastic Arch Game' : 'Force Chains · Stack game';
  stage.setAttribute('aria-label', 'Force Chains stack game');
  board.setAttribute('aria-label', 'Stack game. Use arrows to choose a disc, Enter to take it, or Shift and Enter to place one above it.');
  board.setAttribute('aria-describedby', 'stack-help');
  document.querySelector('#stack-stats').hidden = false;
  stackHelp.hidden = false;
  const telemetryToggle = document.querySelector('#telemetry-toggle');
  const telemetryBanner = document.querySelector('#telemetry-banner');
  const telemetryOptout = document.querySelector('#telemetry-optout');
  const telemetryOk = document.querySelector('#telemetry-ok');
  const syncTelemetryUi = () => {
    if (!telemetry) return;
    if (telemetryToggle) telemetryToggle.setAttribute('aria-pressed', String(!telemetry.isOptedOut()));
    if (telemetryBanner) telemetryBanner.hidden = !telemetry.shouldShowBanner();
  };
  telemetryToggle?.addEventListener('click', () => {
    if (!telemetry) return;
    telemetry.setOptOut(!telemetry.isOptedOut());
    syncTelemetryUi();
  });
  telemetryOptout?.addEventListener('click', () => {
    telemetry?.setOptOut(true);
    syncTelemetryUi();
  });
  telemetryOk?.addEventListener('click', () => {
    telemetry?.acknowledgeBanner();
    syncTelemetryUi();
  });
  syncTelemetryUi();
  const polarizerDial = document.querySelector('#polarizer-dial');
  const polarizerDeg = document.querySelector('#polarizer-deg');
  if (polarizerDial) {
    const syncDial = () => {
      const deg = Number(filterAngle.value);
      polarizerDial.style.setProperty('--dial-angle', `${deg}deg`);
      if (polarizerDeg) polarizerDeg.textContent = `${deg}°`;
    };
    filterAngle.addEventListener('input', syncDial);
    stackFilterAngle?.addEventListener('input', syncDial);
    syncDial();
    let dialDrag = null;
    polarizerDial.addEventListener('pointerdown', ev => {
      ev.preventDefault();
      dialDrag = { startX: ev.clientX, startY: ev.clientY, startVal: Number(filterAngle.value), moved: false };
      polarizerDial.setPointerCapture(ev.pointerId);
    });
    polarizerDial.addEventListener('pointermove', ev => {
      if (!dialDrag) return;
      const delta = (ev.clientX - dialDrag.startX) - (ev.clientY - dialDrag.startY);
      if (Math.abs(delta) > 4) dialDrag.moved = true;
      const next = Math.max(0, Math.min(90, Math.round(dialDrag.startVal + delta * .65)));
      if (next !== Number(filterAngle.value)) {
        filterAngle.value = String(next);
        filterAngle.dispatchEvent(new Event('input', { bubbles: true }));
        if (Math.abs(next - lastDialDetent) >= 10) {
          lastDialDetent = next;
          audio?.detent?.(30 + next * .5);
        }
      }
    });
    const endDial = () => {
      if (dialDrag && !dialDrag.moved) {
        // Quick tap toggles crossed (90°) ↔ parallel (0°) polariscope!
        const next = Number(filterAngle.value) > 45 ? 0 : 90;
        filterAngle.value = String(next);
        filterAngle.dispatchEvent(new Event('input', { bubbles: true }));
        audio?.detent?.(50);
      }
      if (dialDrag) telemetry?.track('signal', { level: currentPuzzle?.id || 'vault', action: 'dial_turn', meta: { dialTurns: 1 } });
      dialDrag = null;
    };
    polarizerDial.addEventListener('pointerup', endDial);
    polarizerDial.addEventListener('pointercancel', endDial);
  }
  telemetry?.track('session_start', {
    viewport: isCompactScreen() ? 'mobile' : 'desktop',
    gpu: gpuScene
  });
  loadGlobalRecords();
}
if (waterfall) {
  document.title = 'Force Chains · Waterfall';
  stage.setAttribute('aria-label', 'Force Chains waterfall');
  board.setAttribute('aria-label', 'Recirculating waterfall of polycarbonate discs');
  board.removeAttribute('aria-describedby');
}
setPushMode(true);
reset();
new ResizeObserver(() => resize()).observe(board);

document.addEventListener('visibilitychange', () => {
  lastFrame = 0;
  audio?.setPaused(document.hidden);
  experiment.setPaused?.(document.hidden);
});
