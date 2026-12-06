/* global forceModel, forceOptics, forcePaths, forceKeystone, forceAudio */
const { height, chamber, timeStep, defaultPressure, defaultFriction, pistonHalfWidth, maxDiscs } = forceModel;
const query = new URLSearchParams(location.search);
const SANDBOX_ORIGIN = 'https://forcechains.jkool.dev';
const PUZZLES_ORIGIN = 'https://play.jkool.dev';
const isPuzzlesHost = /^(puzzles|play|game)\./i.test(location.hostname);
const isProdSandboxHost = /^forcechains\.jkool\.dev$/i.test(location.hostname);
const stackGame = isPuzzlesHost || query.get('stack') === '1';
const solidDisks = stackGame && query.get('solid') === '1';
const realisticDisks = stackGame && (solidDisks || query.get('realistic') === '1');
const freePuzzleDrag = stackGame && query.get('free') === '1';
const progressSuffix = (realisticDisks ? '-realistic' : '') + (freePuzzleDrag ? '-free' : '');
const buildStampEl = document.querySelector('#build-stamp');
const buildId = buildStampEl?.textContent?.match(/Build\s*·\s*([0-9a-f]{7}|local dev)/i)?.[1] || 'dev';
const assetBuildQuery = (document.querySelector('script[src*="app.js"]')?.getAttribute('src')?.match(/\?[^#]+/)?.[0]) || '';
const lazyScriptPromises = new Map();
function loadScript(file) {
  if (lazyScriptPromises.has(file)) return lazyScriptPromises.get(file);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = file + assetBuildQuery;
    s.onload = () => resolve();
    s.onerror = () => { lazyScriptPromises.delete(file); reject(new Error('Failed to load ' + file)); };
    document.head.appendChild(s);
  });
  lazyScriptPromises.set(file, p);
  return p;
}
function formatNextDailyCountdown(now = new Date()) {
  const nextUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const remMin = Math.max(1, Math.floor((nextUtc - now.getTime()) / 60000));
  const h = Math.floor(remMin / 60);
  const m = remMin % 60;
  return h > 0 ? `Next in ${h}h ${String(m).padStart(2, '0')}m` : `Next in ${m}m`;
}
const telemetry = !progressSuffix && typeof forceTelemetry !== 'undefined'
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
opticalLayer.hidden = !renderGpuOptics;
opticalLayer.addEventListener('webglcontextlost', () => {
  disableGpuOptics();
  requestFrame();
});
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
let stackRound, stackPlacing = false, stackScorePending = false, stackRestoring = false, stackUndoPushedForPlace = false;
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
  const s = JSON.parse(localStorage.getItem('force-chains-daily-streak' + progressSuffix) || 'null');
  if (s && typeof s.count === 'number') dailyStreak = s;
} catch { /* optional */ }
function recordDailyWin(dateLabel) {
  if (!dateLabel || dailyStreak.lastDay === dateLabel) return;
  const prev = dailyStreak.lastDay ? Date.parse(dailyStreak.lastDay + 'T00:00:00Z') : 0;
  const cur = Date.parse(dateLabel + 'T00:00:00Z');
  const consecutive = prev && (cur - prev) === 86400000;
  dailyStreak = { count: consecutive ? dailyStreak.count + 1 : 1, lastDay: dateLabel };
  try { localStorage.setItem('force-chains-daily-streak' + progressSuffix, JSON.stringify(dailyStreak)); } catch { /* optional */ }
}
function parseFriendGhostHash() {
  try {
    if (!location.hash.startsWith('#ghost=')) return null;
    const raw = location.hash.slice(7);
    if (!raw || raw.length > 4096) return null;
    const json = atob(raw.replace(/-/g, '+').replace(/_/g, '/'));
    if (json.length > 3072) return null;
    const parsed = JSON.parse(json);
    if (!parsed || !Array.isArray(parsed.s) || parsed.s.length < 3 || parsed.s.length > 48) return null;
    const silhouette = [];
    for (const item of parsed.s) {
      if (!Array.isArray(item) || item.length < 3) return null;
      const x = Number(item[0]), y = Number(item[1]), r = Number(item[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(r) || r <= 0 || r > 2.5) return null;
      silhouette.push([x, y, r]);
    }
    const score = Number(parsed.v);
    return {
      score: Number.isFinite(score) ? score : 0,
      level: typeof parsed.l === 'string' ? parsed.l.slice(0, 24) : '',
      silhouette
    };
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
  if (solidDisks) url.searchParams.set('solid', '1');
  else if (realisticDisks) url.searchParams.set('realistic', '1');
  if (freePuzzleDrag) url.searchParams.set('free', '1');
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
  if (progressSuffix || !stackGame || (!isPuzzlesHost && query.get('records') !== '1')) return;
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
  if (lv.goal.type === 'unclog') {
    const n = Math.round(val);
    return `${n} ${n === 1 ? 'pull' : 'pulls'}`;
  }
  if (lv.goal.type === 'span') {
    const ref = lv.id === 'wedge' ? 4.4 : 5.2;
    return `${Math.round((Number(val) / ref) * 100)}%`;
  }
  const n = Math.round(val);
  return `${n} ${n === 1 ? 'move' : 'moves'}`;
}
function checkWorldRecord(level, score) {
  if (!level || !Number.isFinite(score)) return false;
  const g = globalRecords[level.id];
  if (!g || !(g.clears >= 5)) return false;
  const lower = level.goal.type === 'rescue' || level.goal.type === 'unclog';
  const isFloat = level.goal.type === 'height' || level.goal.type === 'span';
  const prev = g.worldBest;
  const isNew = prev !== undefined && (lower ? score < prev - 0.01 : score > prev + (isFloat ? 0.04 : 0));
  if (isNew) {
    globalRecords[level.id] = {
      ...g,
      worldBest: Number(score.toFixed(isFloat ? 2 : 0))
    };
    stackMedalSweep = { tier: 4, start: performance.now() };
    renderLevelsTree();
    requestFrame();
  }
  return isNew;
}
try {
  const savedMedals = JSON.parse(localStorage.getItem('force-chains-puzzle-medals' + progressSuffix) || '{}');
  if (savedMedals && typeof savedMedals === 'object') puzzleMedals = savedMedals;
  const savedCleared = progressSuffix ? [] : JSON.parse(localStorage.getItem('force-chains-puzzles-cleared') || '[]');
  if (Array.isArray(savedCleared)) for (const id of savedCleared) if (!(puzzleMedals[id] >= 1)) puzzleMedals[id] = 1;
  const savedRecs = JSON.parse(localStorage.getItem('force-chains-puzzle-records' + progressSuffix) || '{}');
  if (savedRecs && typeof savedRecs === 'object') puzzleRecords = savedRecs;
  const legacyRec = progressSuffix ? 0 : Number(localStorage.getItem('force-chains-stack-record'));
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
  if (level.id === 'roman') return 'Remove 4 supports · load crown';
  if (level.id === 'lintel') return 'Widen span without cracking';
  if (level.id === 'wedge') return 'Extend the overhang';
  if (level.id === 'cushion') return 'Cushion & stack high';
  if (g.type === 'height') return `Stack +${g.gold.toFixed(1)} high`;
  if (g.type === 'excavate') return `Remove ${g.bronze}–${g.gold} discs`;
  if (g.type === 'unclog') return `Flush in ${g.gold}–${g.bronze} pulls`;
  if (g.type === 'span') return 'Widen clear span';
  return 'Free the gold disc';
}

function currentPuzzleRecord() {
  return Number(puzzleRecords[currentPuzzle?.id || 'vault']) || 0;
}

function savePuzzleProgress() {
  try {
    localStorage.setItem('force-chains-puzzle-medals' + progressSuffix, JSON.stringify(puzzleMedals));
    localStorage.setItem('force-chains-puzzle-records' + progressSuffix, JSON.stringify(puzzleRecords));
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
  experiment.pushStackUndo?.();
  const disks = [];
  for (const d of experiment.disks) {
    if (d.hidden) continue;
    const p = d.body.getPosition();
    disks.push({
      id: d.id, x: p.x, y: p.y, r: d.radius, angle: d.angle || 0,
      density: d.density || 1, pinned: Boolean(d.pinned), heavy: Boolean(d.heavy), soft: Boolean(d.soft), isTarget: Boolean(d.isTarget)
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
  stackPlacing = stackScorePending = stackUndoPushedForPlace = false;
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
  showStackAction(null);
  stackHelp.textContent = '';
  if (experiment.threaded) stackRestoring = true;
  if (experiment.undoStack) experiment.undoStack();
  else experiment.restoreStack?.(snap.disks);
  quietTicks = 0;
  framesLeft = experiment.isMoving?.() ? 240 : 0;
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
  if (gesture?.lifted || gesture?.aiming || gesture?.mode === 'stack-grip') { board.style.cursor = 'grabbing'; return; }
  if (overDisk?.pinned) { board.style.cursor = 'not-allowed'; return; }
  if (!freePuzzleDrag && (currentPuzzle?.goal.type === 'excavate' || currentPuzzle?.goal.type === 'unclog')) {
    board.style.cursor = overDisk ? 'pointer' : 'default';
    return;
  }
  board.style.cursor = overDisk ? 'grab' : (stackHand.length && canPlaceInPuzzle() ? 'crosshair' : 'default');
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
  let verticalLift = 0;
  if (stackGame && newHeight > newWidth * 1.15) {
    const chamberPx = (chamber.floor - occupiedTop) * scale;
    const availH = Math.max(0, newHeight - floorInset - fallSpace - stackHudSpace);
    verticalLift = Math.round(Math.max(0, availH - chamberPx) * .42);
  }
  offsetY = board.height - floorInset - fallSpace - verticalLift - chamber.floor * scale;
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
  if (stackGame && currentPuzzle?.engine === 'continuum' && typeof forceContinuumPuzzles === 'undefined') {
    const targetId = currentPuzzle.id;
    stackHelp.textContent = 'Loading continuum engine…';
    loadScript('continuum-fem.js')
      .then(() => loadScript('continuum-puzzles.js'))
      .then(() => {
        if (stackGame && currentPuzzle?.id === targetId && !continuumSession) {
          resetStackRound();
          requestFrame(true);
        }
      })
      .catch(() => { stackHelp.textContent = 'Could not load continuum engine.'; });
  } else if (stackGame && currentPuzzle?.engine === 'continuum' && typeof forceContinuumPuzzles !== 'undefined') {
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
        stackHelp.textContent = '';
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
        stackRound.continuumScore = span;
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
  stackPlacing = stackScorePending = stackRestoring = stackUndoPushedForPlace = false;
  stackHoverPoint = stackHoverDisk = stackLastRemoved = stackLastPlaced = stackCollapseMark = stackPinnedFlash = stackMedalSweep = null;
  stackHand.length = 0;
  stackUndoHistory.length = 0;
  syncHandUi();
  stackHeight.value = '+0.0 discs';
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
    stackHelp.textContent = '';
  }
  const resetLabel = resetButton.querySelector('.btn-label');
  if (resetLabel) resetLabel.textContent = stackGame ? 'Restart' : 'Reset';
  resetButton.setAttribute('aria-label', stackGame ? 'Restart level (R)' : 'Reset');
  resetButton.title = stackGame ? 'Restart (R)' : 'Reset';
  showStackAction(null);
  updateStackRecordUi();
  updateStackGoalUi();
  renderLevelsTree();
  updateBoardCursor();
  syncUndoButton();
}

function usesSolidDisks() {
  return solidDisks && currentPuzzle?.engine !== 'continuum'
    && typeof forcePhotoelasticSolid !== 'undefined' && typeof forceContinuum !== 'undefined';
}

function syncOpticalLayer() {
  gpuScene = Boolean(renderGpuOptics?.drawsScene) && (!usesSolidDisks() || renderGpuOptics.supportsSolidSurface);
  stage.classList.toggle('gpu-scene', gpuScene);
  opticalLayer.hidden = (!gpuScene && (usesSolidDisks() || !lens)) || !renderGpuOptics;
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
  }
  syncOpticalLayer();
  const options = { trayTop, bulkRight: trayRight, target, capacity: trayCapacity, topArch,
    speed: timeMultiplier, pathsEnabled: pathsEnabled || keystoneEnabled || stackGame, bidisperse, timeStep: physicsTimeStep,
    topPusher: !waterfall && pusherAxis === 'y', waterfall, stackGame,
    realisticDisks: realisticDisks && currentPuzzle?.engine !== 'continuum', guidedPlacement: !freePuzzleDrag, puzzleId: stackGame ? currentPuzzle?.id : null };
  const makeNoopExperiment = () => ({
    disks: [], contacts: new Map(), diskLoads: new Float32Array(0), loadCounts: new Uint8Array(0),
    maxLoads: 16, threaded: true, plateLoad: 0, floorClosed: false,
    piston: { getPosition: () => ({ x: 0, y: 0 }), getLinearVelocity: () => ({ x: 0, y: 0 }) },
    isMoving: () => false, setPressure() {}, setFriction() {}, setPaths() {}, setSpeed() {},
    setCeiling() {}, step() {}, releaseGrip() {}, grab() {}, dragTo() {}, dispose() {}
  });
  const makeFallback = () => {
    const startSync = () => {
      experiment = forceCircleExperiment.createCircleExperiment(options);
      experiment.setPaths(pathsEnabled || keystoneEnabled || stackGame);
      framesLeft = 420;
      workerUpdated();
    };
    if (typeof forceCircleExperiment !== 'undefined') {
      startSync();
    } else {
      experiment = makeNoopExperiment();
      loadScript('circle-solver.js')
        .then(() => loadScript('circle-experiment.js'))
        .then(startSync)
        .catch(() => {});
    }
  };
  if (stackGame && currentPuzzle?.engine === 'continuum') {
    experiment = makeNoopExperiment();
  } else if (typeof Worker !== 'undefined') {
    try {
      experiment = createThreadedCircleExperiment(options, workerUpdated, () => {
        if (stackGame) resetStackRound();
        makeFallback();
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
  opticsPlaneButton?.setAttribute('aria-pressed', String(!circularOptics));
  opticsCircularButton?.setAttribute('aria-pressed', String(circularOptics));
  stage.classList.toggle('need-polarizer', wantLinear);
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
  if ((!usesSolidDisks() || gpuScene) && (lens || gpuScene) && renderGpuOptics) drawForces(now);
  const shutterMoving = floorOpenedAt !== null && !reduceMotion.matches && now - floorOpenedAt < 290;
  const onboardingPulse = Boolean(stackGame && currentPuzzle?.id === 'vault' && stackRound &&
    stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.medal && !stackRound.collapsed && !stackHand.length && !reduceMotion.matches);
  const collapsePulse = Boolean(stackGame && stackCollapseMark && stackRound?.collapsed && !reduceMotion.matches);
  if (boardDirty || (usesSolidDisks() && opticsDirty) || floating.length || holding || shutterMoving || stackPinnedFlash || stackMedalSweep || onboardingPulse || collapsePulse ||
      (lens && !renderGpuOptics && opticsDirty && now - lastOpticsAt >= opticsInterval - 1)) {
    boardDirty = false;
    paintBoard(now, holdProgress);
  }
  if (shutterMoving || floating.length || stackPinnedFlash || stackMedalSweep || onboardingPulse || collapsePulse || (!experiment.threaded && simulationMoving()) || (holding && selected) || (lens && opticsDirty)) requestFrame(false);
  else lastFrame = 0;
}

function animateLift(disk, lift = 0) {
  if (reduceMotion.matches) return;
  const { x, y } = disk.body.getPosition();
  floating.push({ disk, x, y, lift, start: performance.now() });
}

function removeDiscs(disks, lift = 0) {
  disks = disks.filter(d => d && !d.pinned && !d.hidden);
  if (!disks.length) return;
  if (stackGame && stackAction && !stackAction.hidden) showStackAction(null);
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
        stackHand.push({ radius: disk.radius, density: disk.density || 1, heavy: Boolean(disk.heavy), soft: Boolean(disk.soft) });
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
        if (stackAction && !stackAction.hidden) showStackAction(null);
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
    if (!freePuzzleDrag && startDisk && !startDisk.pinned && (!currentPuzzle || currentPuzzle.goal.type === 'height') && stackHand.length >= MAX_STACK_HAND) {
      stackHelp.textContent = `Tray full (${MAX_STACK_HAND}/${MAX_STACK_HAND}) — place a disc before taking another.`;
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
    if ((startDisk && !startDisk.pinned) || aiming) {
      if (stackAction && !stackAction.hidden) showStackAction(null);
    }
    stackHoverPoint = point;
    stackHoverDisk = startDisk;
    gesture = { mode: 'stack', pointer: event.pointerId, x: event.clientX, y: event.clientY,
      slop: startDisk ? (freePuzzleDrag ? 5 : 12) : dragSlop, moved: false, startPoint: point, startDisk, lifted: false, aiming, pointerType: event.pointerType };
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
  } else if (gesture.mode === 'stack-grip' || (gesture.mode === 'push' && gesture.moved)) {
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
      if (freePuzzleDrag && gesture.moved && gesture.startDisk && !gesture.startDisk.hidden && !gesture.startDisk.pinned) {
        if (stackAction && !stackAction.hidden) showStackAction(null);
        pushStackUndo();
        gesture.mode = 'stack-grip';
        stackHoverPoint = stackHoverDisk = null;
        const disk = gesture.startDisk;
        experiment.grab(disk, gesture.startPoint);
        stackMoveSeq.push(['g', disk.id]);
        stackRound.placed++;
        trackPointer(event);
        updateBoardCursor();
        requestFrame();
        return;
      }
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
            forceModel.stackPlacementY(experiment.disks, clampedX, point.y, r, right, trayTop, undefined, undefined, !freePuzzleDrag) !== null) {
          placeStackDisc({ x: clampedX, y: point.y });
        }
      } else if (gesture.aiming && canPlaceInPuzzle() && stackHand.length) {
        const r = stackHand[0].radius;
        const clampedX = Math.max(chamber.left + r + .01, Math.min(right - r - .01, point.x));
        if (inStackDropZone(point, r, right)) placeStackDisc({ x: clampedX, y: point.y });
      } else if (!gesture.moved) {
        const slop = (gesture.pointerType === 'touch' ? 8 : 0) * ratio / scale;
        const disk = pick(point, slop);
        if (disk && !disk.pinned) {
          if (freePuzzleDrag && currentPuzzle?.goal.type === 'height' && stackHand.length >= MAX_STACK_HAND) {
            stackHelp.textContent = 'Hand full — place a disc before taking another.';
          } else removeDiscs([disk]);
        } else if (!disk && canPlaceInPuzzle() && stackHand.length) {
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
  if ((gesture.mode === 'push' || gesture.mode === 'stack-grip') && experiment.push) {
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
  if (typeof PhotoelasticUI !== 'undefined') {
    PhotoelasticUI.setOptics({ angleRad: degrees * Math.PI / 180, polarized: lens, circular: circularOptics });
  }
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
  syncOpticalLayer();
  opticsDirty = true;
  lensButton.setAttribute('aria-pressed', lens);
  filterAngle.disabled = !lens;
  if (typeof PhotoelasticUI !== 'undefined') {
    PhotoelasticUI.setOptics({ angleRad: Number(filterAngle.value) * Math.PI / 180, polarized: lens, circular: circularOptics });
  }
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
  if (stackGame) {
    stage.classList.toggle('need-polarizer', !enabled || Boolean(currentPuzzle?.layout?.linearPolarizer));
  }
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
  const quickLabel = quickModeButton.querySelector('.btn-label');
  if (stackGame) {
    if (quickLabel) quickLabel.textContent = isPuzzlesHost ? 'Sandbox' : 'Exit';
    quickModeButton.setAttribute('aria-label', isPuzzlesHost ? 'Open Force Chains sandbox' : 'Back to sandbox tray');
    quickModeButton.title = isPuzzlesHost ? 'Open Force Chains sandbox' : 'Back to sandbox tray';
  } else {
    const lbl = waterfall
      ? 'Back to tray'
      : done > 0 ? `Puzzles · ${done}/${puzzleCatalog?.levels.length || 16}` : 'Puzzles';
    if (quickLabel) quickLabel.textContent = lbl;
    else quickModeButton.textContent = lbl;
  }
  quickModeButton.addEventListener('click', () => {
    if (stackGame || waterfall) backToTray();
    else openStackGame();
  });
}
if (stackGame && menuButton) {
  const menuLabel = menuButton.querySelector('.btn-label');
  if (menuLabel) menuLabel.textContent = 'Optics';
  menuButton.setAttribute('aria-label', 'Optics and simulator controls');
  menuButton.title = 'Optics & controls';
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
document.querySelector('#levels-view-toggle')?.addEventListener('click', () => {
  levelsTreeMode = !levelsTreeMode;
  renderLevelsTree();
});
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
    const canUndo = continuumSession ? continuumSession.undoCount > 0 : stackUndoHistory.length > 0;
    if (canUndo && !stackPlacing) {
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
  const diskToggle = document.querySelector('#realistic-disks');
  diskToggle.setAttribute('aria-pressed', String(realisticDisks));
  diskToggle.addEventListener('click', () => {
    const url = new URL(location.href);
    if (realisticDisks) {
      url.searchParams.delete('solid');
      url.searchParams.delete('realistic');
    } else url.searchParams.set('realistic', '1');
    location.assign(url);
  });
  const placementToggle = document.querySelector('#guided-placement');
  placementToggle.setAttribute('aria-pressed', String(!freePuzzleDrag));
  placementToggle.addEventListener('click', () => {
    const url = new URL(location.href);
    if (freePuzzleDrag) url.searchParams.delete('free');
    else url.searchParams.set('free', '1');
    location.assign(url);
  });
  const telemetryToggle = document.querySelector('#telemetry-toggle');
  if (progressSuffix) telemetryToggle.disabled = true;
  const telemetryBanner = document.querySelector('#telemetry-banner');
  const telemetryOptout = document.querySelector('#telemetry-optout');
  const telemetryOk = document.querySelector('#telemetry-ok');
  const syncTelemetryUi = () => {
    if (!telemetry) return;
    if (telemetryToggle) telemetryToggle.setAttribute('aria-pressed', String(!telemetry.isOptedOut()));
    if (telemetryBanner) telemetryBanner.hidden = !telemetry.shouldShowBanner() || clearedCount() === 0;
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
if (solidDisks || document.documentElement.classList.contains('pm-root')) {
  const scripts = solidDisks ? ['continuum-fem.js', 'photoelastic-solid.js'] : ['photoelastic-solid.js'];
  Promise.all(scripts.map(loadScript))
    .then(() => {
      if (solidDisks) {
        syncOpticalLayer();
        opticsDirty = true;
        requestFrame();
      }
    })
    .catch(() => { /* Keep the compliant-disc preview available. */ });
}
new ResizeObserver(() => resize()).observe(board);

document.addEventListener('visibilitychange', () => {
  lastFrame = 0;
  audio?.setPaused(document.hidden);
  experiment.setPaused?.(document.hidden);
});
