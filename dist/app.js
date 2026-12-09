/* global forceModel, forceOptics, forceKeystone, forceAudio */
const { height, chamber, timeStep, defaultPressure, pistonHalfWidth, maxDiscs } = forceModel;
const query = new URLSearchParams(location.search);
const SANDBOX_ORIGIN = 'https://forcechains.jkool.dev';
const PUZZLES_ORIGIN = 'https://play.jkool.dev';
const isPuzzlesHost = /^(puzzles|play|game)\./i.test(location.hostname);
const isProdSandboxHost = /^forcechains\.jkool\.dev$/i.test(location.hostname);
const stackGame = isPuzzlesHost || query.get('stack') === '1' || query.has('level');
const buildStampEl = document.querySelector('#build-stamp');
const buildId = buildStampEl?.textContent?.match(/Build\s*·\s*([0-9a-f]{7}|local dev)/i)?.[1] || 'dev';
const assetBuildQuery = (document.querySelector('script[src*="app.js"]')?.getAttribute('src')?.match(/\?[^#]+/)?.[0]) || '';
const lazyScriptPromises = new Map();
const lazyStylePromises = new Map();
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
function loadStylesheet(file) {
  if (lazyStylePromises.has(file)) return lazyStylePromises.get(file);
  const p = new Promise((resolve, reject) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = file + assetBuildQuery;
    l.onload = () => resolve();
    l.onerror = () => { lazyStylePromises.delete(file); reject(new Error('Failed to load ' + file)); };
    document.head.appendChild(l);
  });
  lazyStylePromises.set(file, p);
  return p;
}
function formatNextDailyCountdown(now = new Date()) {
  const nextUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const remMin = Math.max(1, Math.floor((nextUtc - now.getTime()) / 60000));
  const h = Math.floor(remMin / 60);
  const m = remMin % 60;
  return h > 0 ? `Next in ${h}h ${String(m).padStart(2, '0')}m` : `Next in ${m}m`;
}
const telemetry = typeof forceTelemetry !== 'undefined'
  // Both hosts serve the same game and the collector already allows both origins, so a
  // record set on forcechains.jkool.dev has to be recorded too — it used to vanish there.
  ? forceTelemetry.createTelemetry({ active: isPuzzlesHost || isProdSandboxHost || (stackGame && query.get('telemetry') === '1'), build: buildId })
  : null;
const puzzleAttemptCount = new Map();
let stackRoundStartedAt = 0;
let undoCount = 0; // aggregated into collapse/medal/record meta; no per-undo rows
let restartArmedUntil = 0; // two-step confirm for the destructive Restart
let stackTtfmMs = 0; // time to first move, reported with the level's first collapse/medal row
const waterfall = !stackGame && query.get('waterfall') === '1';
// Sandbox scenes: a toroidal chamber (no side walls) and a point mass instead of uniform
// gravity. Sandbox only; the game never sees them.
const rigWrap = !stackGame && query.get('wrap') === '1';
const rigPlanet = !stackGame ? Math.max(0, Math.min(400, Number(query.get('planet')) || 0)) : 0;
let pusherAxis = !stackGame && query.get('pusher') === 'top' ? 'y' : 'x';
// Detect JIT-less hardened browsers (e.g. GrapheneOS Vanadium, Lockdown Mode) and compact phone viewports.
const jitless = typeof WebAssembly === 'undefined';
function isCompactScreen() { return Math.min(innerWidth, innerHeight) < 620; }
const compactScreen = isCompactScreen();
const defaultDiscs = jitless ? (compactScreen ? 200 : 360) : (compactScreen ? 400 : 800);
// Discs: a log-scale slider. Equal travel is equal ratio, so the useful
// 40–300 range gets as much room as 1000–3000. Declared up here because the
// `?discs=` query is clamped against them below, and the URL must not be able
// to ask for a count the slider cannot express.
const DISC_MIN = 40, DISC_MAX = 3000, DISC_POS_MAX = 1000;
const physicsTimeStep = jitless && !stackGame ? 1 / 60 : timeStep;
const requestedDiscs = Math.round(Number(query.get('discs')));
let targetDiscs = requestedDiscs
  ? Math.max(DISC_MIN, Math.min(DISC_MAX, requestedDiscs))
  : defaultDiscs;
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
const count = document.querySelector('#count');
const hint = document.querySelector('#hint');
const resetButton = document.querySelector('#reset');
const archButton = document.querySelector('#arch');
const topArchButton = document.querySelector('#top-arch');
const soundButton = document.querySelector('#sound');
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
const stackHelp = document.querySelector('#stack-help');
const menuButton = document.querySelector('#menu-button');
const undoButton = document.querySelector('#undo-button');
const fullscreenButton = document.querySelector('#fullscreen-button');
const polarizerDial = document.querySelector('#polarizer-dial');
const polarizerDeg = document.querySelector('#polarizer-deg');
const MAX_STACK_HAND = 3;
const stackHand = [];
const stackUndoHistory = [];
const stackPrevLiftedByLevel = new Map();
let stackLiftedThisRun = new Set();
let stackMoveSeq = [];
let stackPendingPlace = null;
let puzzleSession = null;
let stackPrevLiftedIds = new Set();
let stackStrainedIds = new Set();
let maxArchTension = 0, maxStrainedX = 6, lastTensionAt = -Infinity;
let transientHelpTimer = null;
function activeFriendGhost() {
  if (!stackGame || !friendGhost) return null;
  return (!friendGhost.level || friendGhost.level === currentPuzzle?.id) ? friendGhost : null;
}
function friendChallengeText() {
  const active = activeFriendGhost();
  if (!active || !currentPuzzle) return '';
  const untouched = puzzleSession
    ? (puzzleSession.moveCount === 0 && !puzzleSession.medal && !puzzleSession.collapsed)
    : (!stackRound || (stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.medal && !stackRound.collapsed));
  if (!untouched) return '';
  return `Challenging a friend's ${formatGlobalScore(currentPuzzle, active.score)} arch — beat their ghost silhouette!`;
}
function setStackHelp(text = '') {
  clearTimeout(transientHelpTimer);
  if (stackHelp) stackHelp.textContent = text;
}
function showTransientHelp(msg, ms = 2200) {
  if (!stackHelp) return;
  clearTimeout(transientHelpTimer);
  stackHelp.textContent = msg;
  if (msg && ms > 0) {
    transientHelpTimer = setTimeout(() => {
      if (stackHelp.textContent === msg) stackHelp.textContent = friendChallengeText();
    }, ms);
  }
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
let puzzleMedals = {};
let puzzleRecords = {};
let globalRecords = {};
let recordsUnavailable = false;
let recordsTriedAt = 0;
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
  const scoreStr = level.goal.type === 'height' ? `+${puzzleCatalog?.scoreText(score) ?? Number(score).toFixed(2)} stones`
    : level.goal.type === 'excavate' ? `${Math.round(score)} removed (0 drops)`
    : level.goal.type === 'unclog' ? `unclogged in ${Math.round(score)} ${Math.round(score) === 1 ? 'pull' : 'pulls'}`
    : level.goal.type === 'span' ? formatSpanHuman(level, score)
    : `${Math.round(moves)} moves`;
  const url = new URL(isPuzzlesHost ? PUZZLES_ORIGIN + '/' : location.href);
  if (level.id !== 'vault') {
    url.searchParams.delete('stack');
    url.searchParams.set('level', level.id);
  } else {
    url.searchParams.delete('level');
    if (isPuzzlesHost) url.searchParams.delete('stack');
    else url.searchParams.set('stack', '1');
  }
  const sil = captureArchSilhouette();
  const hash = encodeFriendGhost(level, score, sil);
  if (hash) url.hash = 'ghost=' + hash;
  return `Force Chains · ${level.title}\n${pipBar} ${puzzleCatalog.MEDAL_NAMES[tier]} (${scoreStr})\nBeat my arch: ${url.toString()}`;
}
if (stackGame) friendGhost = parseFriendGhostHash();
function captureArchSilhouette() {
  return puzzleSession?.captureSilhouette?.() ?? null;
}
function pickRackSlot(point) {
  for (const slot of stackRackSlots) {
    if (Math.hypot(point.x - slot.cx, point.y - slot.cy) <= slot.r * 1.15) return slot.index;
  }
  return -1;
}
function loadGlobalRecords() {
  if (!stackGame || (!isPuzzlesHost && query.get('records') !== '1')) return;
  recordsTriedAt = Date.now();
  fetch('/api/records', { cache: 'default' })
    .then(r => r.ok ? r.json() : null)
    .then(data => {
      // A leaderboard that is down must say so for the rest of the session, not
      // flash once and then vanish on the next placement.
      recordsUnavailable = !data?.levels || Boolean(data.degraded);
      if (data?.levels) {
        globalRecords = data.levels;
        renderLevelsTree();
      }
      updateWrLine();
      requestFrame();
    })
    .catch(() => { recordsUnavailable = true; updateWrLine(); });
}
function formatGlobalScore(lv, val) {
  if (lv.goal.type === 'height') return `+${puzzleCatalog.scoreText(val)}`;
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
  if (!g || !(g.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS)) return false;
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
  const savedMedals = JSON.parse(localStorage.getItem('force-chains-puzzle-medals') || '{}');
  if (savedMedals && typeof savedMedals === 'object') puzzleMedals = savedMedals;
  const savedCleared = JSON.parse(localStorage.getItem('force-chains-puzzles-cleared') || '[]');
  if (Array.isArray(savedCleared)) for (const id of savedCleared) if (!(puzzleMedals[id] >= 1)) puzzleMedals[id] = 1;
  const savedRecs = JSON.parse(localStorage.getItem('force-chains-puzzle-records') || '{}');
  if (savedRecs && typeof savedRecs === 'object') puzzleRecords = savedRecs;
  const legacyRec = Number(localStorage.getItem('force-chains-stack-record'));
  if (Number.isFinite(legacyRec) && legacyRec > 0 && !(puzzleRecords.vault > legacyRec)) puzzleRecords.vault = legacyRec;
} catch { /* Storage is optional. */ }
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

const introEl = document.querySelector('#intro');
const introCloseBtn = document.querySelector('#intro-close');
const INTRO_KEY = 'force-chains-intro-seen';
function syncIntro() {
  if (!introEl) return;
  let seen = null;
  try { seen = localStorage.getItem(INTRO_KEY); } catch { /* Storage optional. */ }
  // Shown once per build: a new deploy reintroduces the sentence, a dismissal sticks.
  introEl.hidden = !(query.get('intro') !== '0' && seen !== buildId);
}
// The introduction is in the way of the board on a phone; touching the board
// counts as reading it, and the dismissal sticks for this build.
board.addEventListener('pointerdown', () => {
  if (!introEl || introEl.hidden) return;
  introEl.hidden = true;
  try { localStorage.setItem(INTRO_KEY, buildId); } catch { /* Storage optional. */ }
}, { passive: true });
introCloseBtn?.addEventListener('click', () => {
  if (introEl) introEl.hidden = true;
  try { localStorage.setItem(INTRO_KEY, buildId); } catch { /* Storage optional. */ }
});
syncIntro();

const wrLine = document.querySelector('#wr-line');
function retryRecordsIfStale() {
  if (recordsUnavailable && Date.now() - recordsTriedAt > 60000) loadGlobalRecords();
}

function updateWrLine() {
  if (!wrLine) return;
  if (!stackGame || !currentPuzzle) { wrLine.hidden = true; return; }
  if (recordsUnavailable) {
    wrLine.textContent = 'Records unavailable';
    wrLine.hidden = false;
    return;
  }
  const gr = globalRecords[currentPuzzle.id];
  const sessionBest = typeof puzzleSession !== 'undefined' && puzzleSession ? (puzzleSession.bestScore ?? 0) : 0;
  const own = Math.max(sessionBest, Number(puzzleRecords[currentPuzzle.id]) || 0);
  if (!gr || gr.clears < forcePuzzles.WORLD_RECORD_MIN_CLEARS || gr.worldBest === undefined) {
    // No community record to state. The player's own best is not said here: the
    // board draws it as a dashed line at that height, and a sentence repeating a
    // number that is already on screen is the thing to remove, not to add.
    wrLine.hidden = true;
    return;
  }
  // A first attempt has no best to compare against; lead with the target instead
  // of printing "Best +0.0".
  wrLine.textContent = own > 0
    ? `Best ${formatGlobalScore(currentPuzzle, own)} \u00b7 record ${formatGlobalScore(currentPuzzle, gr.worldBest)}`
    : `World record ${formatGlobalScore(currentPuzzle, gr.worldBest)}`;
  wrLine.hidden = false;
}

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

// The menu, the progress line and the medal total all speak about the levels on
// offer; the parked mechanisms keep their records but do not inflate "how far".
function menuLevels() {
  if (!puzzleCatalog) return [];
  const ids = typeof TREE_ORDER !== 'undefined' ? TREE_ORDER : puzzleCatalog.levels.map(l => l.id);
  return ids.map(id => puzzleCatalog.getLevel(id)).filter(Boolean);
}

function clearedCount() {
  if (!puzzleCatalog) return Object.values(puzzleMedals).filter(m => m >= 1).length;
  return menuLevels().filter(l => levelMedal(l.id) >= 1).length;
}

function medalSummaryText() {
  if (!puzzleCatalog) return '';
  let g = 0, s = 0, b = 0;
  for (const lv of menuLevels()) {
    const m = levelMedal(lv.id);
    if (m === 3) g++; else if (m === 2) s++; else if (m === 1) b++;
  }
  const total = g + s + b;
  const parts = [`${total} of ${menuLevels().length} cleared`];
  if (g) parts.push(`${g} Gold`);
  if (s) parts.push(`${s} Silver`);
  if (b) parts.push(`${b} Bronze`);
  return parts.join(' · ');
}

// One game: build the pile higher than the last attempt without collapsing it.
// The pull-apart levels (excavate, unclog, rescue) and the span levels are still
// in puzzles.js and still load from a direct ?level= link, but they are pulled
// from the menu until the core loop is the only thing the page asks for.
const TREE_BRANCHES = [
  { title: 'Build', ids: ['overhang', 'bridges', 'boulders'] },
  { title: 'Higher', ids: ['ballast', 'tripod', 'cushion'] }
];
const TREE_ORDER = ['vault', ...TREE_BRANCHES.flatMap(b => b.ids), 'cathedral'];
function puzzleDisplayNum(level) {
  if (!level) return '';
  const idx = TREE_ORDER.indexOf(level.id);
  // A parked level is reachable by link but has no place in the game's ladder, so
  // it must not borrow a number the menu does not show.
  return idx >= 0 ? idx + 1 : '';
}

// The Levels popover is where the full tier ladder lives (puzzleGoalTag in
// puzzle-ui.js, next to goalSentence so the two cannot drift); the line above the
// board names one tier at a time.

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

function undoRecoversCollapse() {
  // The continuum engine checkpoints its FEM state, so Undo really does rewind a
  // fracture. The rigid stack does not: the discs that fell while collapsing are
  // culled again right after the snapshot restore (measured 8 dec on 7750a9b at
  // 390x844, hard drop on the tip: Undo shows 15 of 17 discs, 14 and 12 follow, the
  // round re-collapses at 561 ms with a different reason — "too many discs fell" —
  // and 2 discs are left by 4 s), so the dock there is a button that looks like a way
  // out and is not one. Only that path is disabled; Retry is the single brass control.
  return currentPuzzle?.engine === 'continuum';
}

function syncUndoButton() {
  if (undoButton) undoButton.disabled = !stackGame || !puzzleSession?.canUndo() || stackPlacing ||
    (Boolean(stackRound?.collapsed) && !undoRecoversCollapse());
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

function undoRigidMove() {
  if (!stackGame || !stackRound || !stackUndoHistory.length || stackPlacing) return false;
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
  if (experiment.threaded) stackRestoring = true;
  if (experiment.undoStack) experiment.undoStack();
  else experiment.restoreStack?.(snap.disks);
  quietTicks = 0;
  framesLeft = experiment.isMoving?.() ? 240 : 0;
  stressRevision++;
  opticsDirty = true;
  undoCount++;
  return true;
}

function undoStackMove() {
  if (!stackGame || !puzzleSession || stackPlacing || (stackRound?.collapsed && !undoRecoversCollapse()) || !puzzleSession.undo()) return;
  undoCount++;
  stage.classList.remove('is-collapsed');
  if (puzzleSession.medal >= 1 && currentPuzzle) showStackAction('medal');
  else showStackAction(null);
  setStackHelp(friendChallengeText());
  syncUndoButton();
  updateBoardCursor();
  audio?.detent?.(45);
  vibrate(6);
  requestFrame(true);
}

function canPlaceInPuzzle() {
  if (!stackGame || !currentPuzzle) return true;
  if (currentPuzzle.goal.type === 'excavate' || currentPuzzle.goal.type === 'unclog') return false;
  if (currentPuzzle.goal.type === 'rescue' && stackRound?.targetRescued) return false;
  return true;
}

// The board's accessible name described a pull game on every level, including the
// height levels where the verb is the opposite. It now follows the level.
function boardAriaForLevel(level) {
  if (!stackGame) return 'Disc tray. Tap discs to select them, or drag the press to load the pile.';
  const type = level?.goal?.type;
  if (type === 'excavate' || type === 'unclog' || type === 'rescue') {
    return 'Build the pile, then tap a disc to pull it out. Arrow keys choose a disc, Enter pulls it.';
  }
  return 'Build the pile higher without collapsing. Drag a disc from the rack onto the pile; arrow keys choose a disc and Enter takes it.';
}

function updateBoardCursor(overDisk = null, activeG = null) {
  if (!stackGame) return;
  if (puzzleSession?.engine === 'continuum') {
    board.style.cursor = puzzleSession.dragging ? 'grabbing' : 'default';
    return;
  }
  if (activeG?.lifted || activeG?.aiming) { board.style.cursor = 'grabbing'; return; }
  if (overDisk?.pinned) { board.style.cursor = 'not-allowed'; return; }
  if (currentPuzzle?.goal.type === 'excavate' || currentPuzzle?.goal.type === 'unclog') {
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
  const readoutRect = readout?.getBoundingClientRect();
  const readoutInset = readoutRect && readoutRect.height > 0 ? rect.bottom - readoutRect.top + 8 : 0;
  const floorInset = stackGame ? 0 : Math.max(10, readoutInset) * ratio;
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
    : Math.abs(position - lastPistonPosition) > 1e-4) ||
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
  puzzleSession?.dispose?.();
  puzzleSession = null;
  stage.classList.toggle('is-continuum', Boolean(stackGame && currentPuzzle?.engine === 'continuum'));
  stage.classList.remove('polarizer-turned');
  if (stackGame && currentPuzzle?.engine === 'continuum' && typeof forceContinuumPuzzles === 'undefined') {
    const targetId = currentPuzzle.id;
    setStackHelp('Loading continuum engine…');
    loadScript('continuum-fem.js')
      .then(() => loadScript('continuum-puzzles.js'))
      .then(() => {
        if (stackGame && currentPuzzle?.id === targetId && !puzzleSession) {
          resetStackRound();
          requestFrame(true);
        }
      })
      .catch(() => { setStackHelp('Could not load continuum engine.'); });
  } else if (stackGame && currentPuzzle?.engine === 'continuum' && typeof forceContinuumPuzzles !== 'undefined') {
    stackRound = { start: 0, best: 0, diameter: 1, initial: 1, removed: 0, placed: 0, targetRescued: false, collapsed: false, cleared: false, medal: 0 };
    const session = forceContinuumPuzzles.createContinuumPuzzleSession(currentPuzzle, {
      onStressCreak: (t, pan) => audio?.stressCreak?.(t, pan),
      onDetent: lvl => audio?.detent?.(lvl),
      onLift: (wx, heavy) => audio?.lift?.(panAt(wx), heavy),
      onClink: str => audio?.clink?.(str),
      onUndoChange: () => syncUndoButton(),
      onProgress: (rem, sc) => {
        if (stackRound && currentPuzzle?.goal.type === 'excavate') {
          stackRound.removed = Math.round(sc ?? rem);
        }
      },
      onFracture: info => {
        if (!stackRound) return;
        stackRound.collapsed = true;
        audio?.glassCrack?.(0);
        vibrate(28);
        setStackHelp('');
        stackCollapseNote = collapseNoteText(info.reason, currentPuzzle);
        showStackAction('collapse');
        telemetry?.track('collapse', {
          level: currentPuzzle.id,
          attempt: puzzleAttemptCount.get(currentPuzzle.id) || 1,
          reason: info.reason,
          score: info.span,
          moves: puzzleSession?.moveCount || 0,
          durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
          meta: { seq: info.seq, cwUsed: info.cwUsed, fractureCount: info.fractureCount, femMs: info.femMs, undos: undoCount, ttfmMs: stackTtfmMs }
        });
        requestFrame(true);
      },
      onStableSpan: (span, info) => {
        if (!currentPuzzle || !stackRound || stackRound.collapsed) return;
        stackRound.continuumScore = span;
        if (currentPuzzle.goal.type === 'excavate') {
          stackRound.removed = Math.round(span);
        }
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
          setStackHelp('');
          showStackAction('medal');
          telemetry?.track('medal', {
            level: id,
            attempt: puzzleAttemptCount.get(id) || 1,
            tier,
            score: span,
            moves: puzzleSession?.moveCount || 0,
            durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
            silhouette: info.silhouette,
            meta: { cwUsed: info.cwUsed, fractureCount: info.fractureCount, femMs: info.femMs, undos: undoCount, ttfmMs: stackTtfmMs }
          });
        } else if ((isRecord || isWr) && (currentPuzzle.goal.type !== 'excavate' || stackRound.medal >= 1)) {
          audio?.chime?.(isWr ? 4 : 3);
          telemetry?.track('record', {
            level: id,
            attempt: puzzleAttemptCount.get(id) || 1,
            score: span,
            moves: puzzleSession?.moveCount || 0,
            durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
            silhouette: info.silhouette,
            meta: { cwUsed: info.cwUsed, fractureCount: info.fractureCount, femMs: info.femMs, undos: undoCount, ttfmMs: stackTtfmMs }
          });
        }
        requestFrame(true);
      }
    });
    if (session) {
      const rawUndo = session.undo;
      const rawDrawOverlay = session.drawOverlay;
      session.undo = () => {
        if (!rawUndo()) return false;
        if (stackRound) {
          stackRound.collapsed = false;
          const curScore = session.score ?? 0;
          const earnedScore = session.moveCount > 0 ? (session.bestScore ?? curScore) : 0;
          stackRound.removed = currentPuzzle?.goal.type === 'excavate'
            ? Math.round(curScore)
            : (session.removed ?? 0);
          stackRound.continuumScore = earnedScore;
          stackRound.medal = currentPuzzle && session.moveCount > 0
            ? (puzzleCatalog?.medalFor(currentPuzzle, earnedScore) ?? 0)
            : 0;
          stackRound.cleared = stackRound.medal > 0;
        }
        return true;
      };
      session.renderGpu = () => {
        if (!scale) return false;
        const deg = Number(filterAngle?.value ?? 90);
        const polarBlend = !circularOptics
          ? Math.max(0.65, Math.min(1, Math.abs(deg - 90) / 35))
          : Math.min(1, Math.abs(deg - 90) / 35);
        const cScene = {
          left: -offsetX / scaleX,
          right: (board.width - offsetX) / scaleX,
          top: -offsetY / scale,
          floor: (board.height - offsetY) / scale,
          fractureLimit: session.fractureLimit,
          polarBlend,
          opticalGain: session.opticalGain ?? 1,
          lens
        };
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, board.width, board.height);
        const gpuOk = Boolean(renderGpuOptics?.renderContinuum?.(
          ctx, session.world, filters, scaleX, scale, offsetX, offsetY, 1, cScene
        ));
        if (!gpuOk) drawContinuumFallback(ctx, session.world, cScene);
        return gpuOk;
      };
      session.renderOverlay = () => {
        if (!scale) return;
        const ghost = activeGhostOverlay();
        if (ghost) {
          ctx.save();
          ctx.setTransform(scaleX, 0, 0, scale, offsetX, offsetY);
          drawGhostSilhouette(ctx, ghost.silhouette, ghost.isFriend, ratio / scale, ghost.scoreBadge);
          ctx.restore();
        }
        rawDrawOverlay(ctx, scaleX, scale, offsetX, offsetY, currentPuzzle?.goal);
      };
      Object.defineProperties(session, {
        medal: { get: () => stackRound?.medal || 0 },
        cleared: { get: () => Boolean(stackRound?.cleared) }
      });
      session.setSpeed(timeMultiplier);
      puzzleSession = session;
    }
    syncUndoButton();
  } else if (stackGame) {
    puzzleSession = createRigidPuzzleSession(currentPuzzle, {
      getExperiment: () => experiment,
      getRound: () => stackRound,
      getHand: () => stackHand,
      getUndoHistory: () => stackUndoHistory,
      model: forceModel,
      catalog: puzzleCatalog,
      isMoving: () => simulationMoving(),
      canPlace: () => canPlaceInPuzzle(),
      isPlacing: () => stackPlacing,
      pickRackSlot: pt => pickRackSlot(pt),
      pixelScale: () => ratio / scale,
      boardPoint: (ev, lift) => boardPoint(ev, lift),
      innerRight: () => chamberInnerRight(),
      trayTop: () => trayTop,
      getSelected: () => selected,
      setSelected: d => { selected = d; },
      clearSelection: () => { selectedDiscs.clear(); updateSelectionButton(); },
      setHover: (pt, d) => { stackHoverPoint = pt; stackHoverDisk = d; },
      updateCursor: (over, activeG) => updateBoardCursor(over, activeG),
      clearAction: () => { if (stackAction && !stackAction.hidden) showStackAction(null); },
      onRackDrag: (pt, item) => {
        audio?.lift(panAt(pt.x), Boolean(item?.heavy));
        telemetry?.track('signal', { level: currentPuzzle?.id || 'vault', action: 'rack_drag', meta: { rackDrags: 1 } });
      },
      onTransientHelp: msg => showTransientHelp(msg),
      onDetent: lvl => audio?.detent?.(lvl),
      vibrate: ms => vibrate(ms),
      onPinnedTap: disk => {
        const pos = disk.body.getPosition();
        stackPinnedFlash = { x: pos.x, y: pos.y, r: disk.radius, start: performance.now() };
        showTransientHelp('Fixed steel bolt — anchored to the frame.');
        audio?.boltTap?.(panAt(pos.x));
        vibrate(8);
        requestFrame();
      },
      removeDiscs: (disks, lift) => removeDiscs(disks, lift),
      placeDisc: (pt, alreadyLifted) => placeStackDisc(pt, alreadyLifted),
      stepPhysics: (dt, spd) => {
        if (!experiment.threaded && (framesLeft || experiment.push)) {
          stepRigidPhysics(dt, spd);
        }
        if (!experiment.threaded) updateStackRound();
        if (!framesLeft && !experiment.push) accumulator = 0;
        return simulationMoving();
      },
      isSettled: () => !simulationMoving() && !gesture && !floating.length && !stackPlacing && !stackScorePending && !stackRestoring,
      undo: () => undoRigidMove(),
      renderGpu: now => {
        if ((lens || gpuScene) && renderGpuOptics) drawForces(now);
        return Boolean(renderGpuOptics);
      },
      renderOverlay: (now, holdProgress) => paintBoard(now, holdProgress)
    });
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
  setStackHelp(friendChallengeText());
  // Always available: the sandbox needs it to refill a drained tray, and the
  // puzzle face needs it between attempts. It lives in Options, not the dock.
  resetButton.hidden = false;
  resetButton.textContent = 'Restart';
  resetButton.classList.remove('is-armed');
  restartArmedUntil = 0;
  resetButton.setAttribute('aria-label', stackGame ? 'Restart level (R)' : 'Restart the tray (R)');
  resetButton.title = 'Restart (R)';
  showStackAction(null);
  renderLevelsTree();
  updateBoardCursor();
  syncUndoButton();
}

function syncOpticalLayer() {
  gpuScene = Boolean(renderGpuOptics?.drawsScene);
  stage.classList.toggle('gpu-scene', gpuScene);
  opticalLayer.hidden = (!gpuScene && !lens) || !renderGpuOptics;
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
  // left/floor travel with the options so the threaded client can mirror the engine's
  // placement bounds instead of only checking overlaps.
  const options = { trayTop, left: chamber.left, floor: chamber.floor, bulkRight: trayRight, target, capacity: trayCapacity, topArch,
    speed: timeMultiplier, bidisperse, timeStep: physicsTimeStep,
    // Soft and heavy discs only behave soft when the solver's contact compliance is
    // on; a level asks for it through layout.compliant.
    realisticDisks: Boolean(stackGame && currentPuzzle?.layout?.compliant),
    topPusher: !waterfall && pusherAxis === 'y', waterfall, stackGame, puzzleId: stackGame ? currentPuzzle?.id : null,
    // The point mass is switched on after the tray settles, not at creation: a pile that
    // settles *under* the field is already in equilibrium with it and never moves.
    wrapX: rigWrap,
    gravityCenter: null,
    gravityStrength: 0,
    // Room to watch: the point-gravity scene uses smaller discs so the ball can be read
    // as individual bodies instead of a wall-to-wall packing.
    radiusScale: rigPlanet ? .62 : 1,
    // The field is switched on after the scene settles, so the discs start spread out and
    // you watch them fall in rather than inheriting a pile that already balanced it.
    scatter: Boolean(rigPlanet),
    cloudSpin: rigPlanet ? .12 : 0,
    uniformGravity: rigPlanet ? 0 : undefined
  };
  const rigCenter = { x: (chamber.left + trayRight) / 2, y: chamber.floor / 2 };
  if (rigPlanet) {
    // Mutual attraction instead of one privileged point: the discs pull on each other
    // through a coarse mass grid, so the cluster forms wherever the mass happens to be.
    setTimeout(() => experiment?.setSelfGravity?.(rigPlanet * 15), 1500);
  }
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
  renderLevelGoal();
  updateWrLine();
  const wantLinear = Boolean(stackGame && currentPuzzle?.layout?.linearPolarizer);
  circularOptics = !wantLinear;
  stage.classList.toggle('need-polarizer', wantLinear);
  filterAngle.value = wantLinear ? (currentPuzzle.layout.initialPolarizerDeg ?? 0) : (waterfall ? 84 : 90);
  filterAngle.dispatchEvent(new Event('input'));
  updateFilters();
  const initialPressure = stackGame ? 0 : waterfall || pusherAxis === 'y' ? 0 : defaultPressure;
  pressure.value = initialPressure;
  syncSlider(pressure);
  pressureValue.textContent = initialPressure + '%';
  syncDiscScale();
  notice.hidden = true;
  accumulator = 0;
  quietTicks = 0;
  lastFrame = 0;
  updateCount();
  requestFrame();
}

function trayIsMoving() {
  if (waterfall || Math.abs(experiment.piston.getLinearVelocity()[pusherAxis]) > .015) return true;
  return experiment.disks.some(disk => {
    if (!disk.body.isAwake()) return false;
    return disk.body.getLinearVelocity().lengthSquared() > .000225 ||
      Math.abs(disk.body.getAngularVelocity()) * disk.radius > .015 ||
      !experiment.hasContact(disk.index);
  });
}

function drawContinuumFallback(targetCtx, world, scene) {
  const w = targetCtx.canvas.width, h = targetCtx.canvas.height;
  targetCtx.save();
  targetCtx.setTransform(1, 0, 0, 1, 0, 0);
  const cx = w * 0.5, cy = h * 0.54, rad = Math.max(w, h) * 0.72;
  const bg = targetCtx.createRadialGradient(cx, cy, 4, cx, cy, rad);
  const bright = lens ? filters.baseline * 0.58 : 0.5;
  bg.addColorStop(0, `rgb(${Math.round(44 + 78 * bright)}, ${Math.round(62 + 74 * bright)}, ${Math.round(60 + 68 * bright)})`);
  bg.addColorStop(1, `rgb(${Math.round(20 + 54 * bright)}, ${Math.round(28 + 58 * bright)}, ${Math.round(28 + 54 * bright)})`);
  targetCtx.fillStyle = bg;
  targetCtx.fillRect(0, 0, w, h);

  targetCtx.setTransform(scaleX, 0, 0, scale, offsetX, offsetY);
  const wx = world.x, wy = world.y;
  const ns = world.nodePrincipal;
  const fracLimit = Math.max(1, scene?.fractureLimit ?? 11.5);
  const gain = Math.max(0.01, scene?.opticalGain ?? 1);
  for (const body of world.bodies) {
    if (body.removed) continue;
    targetCtx.beginPath();
    for (const loop of body.boundaries) {
      if (!loop.length) continue;
      targetCtx.moveTo(wx[loop[0]], wy[loop[0]]);
      for (let k = 1; k < loop.length; k++) targetCtx.lineTo(wx[loop[k]], wy[loop[k]]);
      targetCtx.closePath();
    }
    if (body.matId === 2) {
      targetCtx.fillStyle = 'rgba(136, 102, 40, 0.92)';
      targetCtx.fill();
    } else if (body.matId === 3) {
      targetCtx.fillStyle = 'rgba(46, 56, 54, 0.94)';
      targetCtx.fill();
    } else if (!(scene?.lens ?? true)) {
      targetCtx.fillStyle = 'rgba(48, 66, 64, 0.88)';
      targetCtx.fill();
    } else {
      let peakTens = 0, peakComp = 0;
      if (ns) {
        for (let i = body.vStart; i < body.vStart + body.vCount; i++) {
          const t = ns[i * 2] * gain;
          const c = ns[i * 2 + 1] * gain;
          if (t > peakTens) peakTens = t;
          if (c > peakComp) peakComp = c;
        }
      }
      const tNorm = Math.min(1, peakTens / fracLimit);
      const cNorm = Math.min(1, peakComp / (fracLimit * 1.45));
      const r = Math.round(30 + cNorm * 145 + tNorm * 55);
      const g = Math.round(48 + cNorm * 95 + tNorm * 135);
      const b = Math.round(50 + tNorm * 165);
      targetCtx.fillStyle = `rgba(${Math.min(255, r)}, ${Math.min(255, g)}, ${Math.min(255, b)}, 0.88)`;
      targetCtx.fill();
    }
  }
  targetCtx.restore();
}

function prepareShareCanvases() {
  if (!scale) return;
  const now = performance.now();
  opticsDirty = true;
  boardDirty = true;
  if (puzzleSession) {
    puzzleSession.renderGpu(now, true);
    puzzleSession.renderOverlay(now, 0);
    return;
  }
  if ((lens || gpuScene) && renderGpuOptics) drawForces(now);
  paintBoard(now, 0);
}

function stepRigidPhysics(elapsed, speed = timeMultiplier) {
  const before = experiment.disks.length;
  let stepsRun = 0;
  // Carry unpaid fixed steps into the next active frame.
  const stepDt = experiment.timeStep || physicsTimeStep;
  accumulator = Math.min(8 * stepDt, accumulator + elapsed * speed);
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
    refinementIndex = 0;
    if (!experiment.disks.includes(selected)) selected = null;
    pruneSelection();
    updateCount();
  }
}

function render(now) {
  scheduled = false;
  if (lastFrame) frameInterval += .15 * (Math.min(100, now - lastFrame) - frameInterval);
  const elapsed = lastFrame ? Math.min(.1, (now - lastFrame) / 1000) : 1 / 60;
  lastFrame = now;
  if (puzzleSession && scale) {
    const moving = puzzleSession.step(elapsed, timeMultiplier);
    const holding = selected && gesture?.mode === 'push' && !gesture.moved;
    const holdProgress = holding ? Math.min(1, Math.max(0, (now - gesture.started - 140) / (removeHoldMs - 140))) : 0;
    if (puzzleSession.engine === 'continuum') {
      const settled = puzzleSession.isSettled();
      if (boardDirty || moving || opticsDirty || !settled) {
        boardDirty = false;
        opticsDirty = false;
        puzzleSession.renderGpu(now);
        puzzleSession.renderOverlay(now, holdProgress);
      }
      if (!settled || opticsDirty) requestFrame(false);
      else lastFrame = 0;
      return;
    }
    puzzleSession.renderGpu(now);
    const shutterMoving = floorOpenedAt !== null && !reduceMotion.matches && now - floorOpenedAt < 290;
    const onboardingPulse = Boolean(currentPuzzle?.id === 'vault' && stackRound &&
      stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.medal && !stackRound.collapsed && !stackHand.length && !reduceMotion.matches);
    const collapsePulse = Boolean(stackCollapseMark && stackRound?.collapsed && !reduceMotion.matches);
    if (boardDirty || floating.length || holding || shutterMoving || stackPinnedFlash || stackMedalSweep || onboardingPulse || collapsePulse ||
        (lens && !renderGpuOptics && opticsDirty && now - lastOpticsAt >= opticsInterval - 1)) {
      boardDirty = false;
      puzzleSession.renderOverlay(now, holdProgress);
    }
    if (shutterMoving || floating.length || stackPinnedFlash || stackMedalSweep || onboardingPulse || collapsePulse || moving || (holding && selected) || (lens && opticsDirty)) requestFrame(false);
    else lastFrame = 0;
    return;
  }
  if (!experiment.threaded && (framesLeft || experiment.push)) {
    stepRigidPhysics(elapsed, timeMultiplier);
  }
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
    stackRound.removed === 0 && stackRound.placed === 0 && !stackRound.medal && !stackRound.collapsed && !stackHand.length && !reduceMotion.matches);
  const collapsePulse = Boolean(stackGame && stackCollapseMark && stackRound?.collapsed && !reduceMotion.matches);
  if (boardDirty || floating.length || holding || shutterMoving || stackPinnedFlash || stackMedalSweep || onboardingPulse || collapsePulse ||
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
    // No per-move telemetry row: first-move timing rides on the next collapse/medal event.
    if (!stackFirstMoveSent && stackRoundStartedAt) {
      stackTtfmMs = Math.round(performance.now() - stackRoundStartedAt);
    }
    stackFirstMoveSent = true;
    updateBoardCursor();
    setStackHelp('');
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
    if (puzzleSession?.pointerDown(point, event)) {
      if (stackAction && !stackAction.hidden) showStackAction(null);
      gesture = { mode: 'session', pointer: event.pointerId, x: event.clientX, y: event.clientY, pointerType: event.pointerType };
      board.setPointerCapture(event.pointerId);
      if (puzzleSession.engine === 'continuum') board.style.cursor = 'grabbing';
      requestFrame(true);
    }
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
    if (gesture.mode === 'session' && puzzleSession) {
      puzzleSession.pointerMove(boardPoint(event), event);
      requestFrame(true);
      return;
    }
    trackPointer(event);
    requestFrame(overlaysMoving() || gesture?.mode === 'pressure');
    return;
  }
  if (stackGame && !gesture && puzzleSession && !puzzleSession.collapsed && event.pointerType !== 'touch') {
    boardRect = board.getBoundingClientRect();
    if (puzzleSession.pointerMove(boardPoint(event), event)) requestFrame();
  }
});

board.addEventListener('pointerleave', () => {
  if (stackGame && !gesture && puzzleSession) {
    puzzleSession.pointerLeave();
    requestFrame();
  }
});

function endPointer(event) {
  if (gesture?.pointer !== event.pointerId) return;
  if (gesture.mode === 'session' && puzzleSession) {
    if (event.type === 'pointerup') puzzleSession.pointerUp(boardPoint(event), event);
    else puzzleSession.pointerLeave();
    if (puzzleSession.engine === 'continuum') board.style.cursor = 'default';
    gesture = null;
    updateBoardCursor();
    requestFrame(true);
    return;
  }
  if (event.type === 'pointerup') {
    trackPointer(event);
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
  if (waterfall || gesture) return;
  if (stackGame) {
    if (!puzzleSession || puzzleSession.collapsed || stackPlacing) return;
    if (puzzleSession.keyDown(event)) {
      event.preventDefault();
      requestFrame(true);
    }
    return;
  }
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
    removeDiscs([selected]);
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
  filters = forceOptics.polarizers(fixedAngle, fixedAngle + degrees * Math.PI / 180, circularOptics);
  if (typeof PhotoelasticUI !== 'undefined') {
    PhotoelasticUI.setOptics({ angleRad: degrees * Math.PI / 180, polarized: lens, circular: circularOptics });
  }
  refinementIndex = 0;
  opticsDirty = true;
  requestFrame(!renderGpuOptics || puzzleSession?.engine === 'continuum');
}
filterAngle.addEventListener('input', ev => {
  if (ev?.isTrusted) stage.classList.add('polarizer-turned');
  updateFilters();
});

function setPushMode(enabled) {
  pushMode = enabled;
}
// A destructive action does not belong next to the reversible one. Restart now
// lives in Options and asks once when there is an attempt to lose; Retry on the
// collapse plaque and Replay on the win bar cover the states that actually call
// for a fresh attempt.
resetButton.addEventListener('click', () => {
  const moves = stackGame ? (puzzleSession?.moveCount || 0) : 0;
  const worthAsking = moves > 0 && !puzzleSession?.collapsed;
  const now = performance.now();
  if (worthAsking && now > restartArmedUntil) {
    restartArmedUntil = now + 3500;
    resetButton.classList.add('is-armed');
    resetButton.textContent = 'Lose this attempt?';
    setTimeout(() => {
      if (performance.now() >= restartArmedUntil) {
        resetButton.classList.remove('is-armed');
        resetButton.textContent = 'Restart';
      }
    }, 3600);
    return;
  }
  restartArmedUntil = 0;
  resetButton.classList.remove('is-armed');
  resetButton.textContent = 'Restart';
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

soundButton?.addEventListener('click', () => {
  const active = audio ? audio.setEnabled(!audio.enabled) : false;
  soundButton.setAttribute('aria-pressed', String(active));
});
function setGrainMix(mixed) {
  if (bidisperse === mixed) return;
  bidisperse = mixed;
  if (showingArchDemo && !stackGame) startArchDemo(pusherAxis);
  else reset(showingArchDemo);
}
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
const drainButton = document.querySelector('#drain');
drainButton?.addEventListener('click', () => {
  // avidiax's experiment: the floor goes away without a press to shape the pile
  // first. Whatever holds, held because of how the discs sit.
  // No reset: the hole opens under whatever is standing now, so the pile you have been
  // shaping is the one that gets tested.
  selectPusher('x');
  controlsMenu.hidePopover?.();
  // A narrow hole under an unpressed pile. A wide opening just empties the tray;
  // the question worth showing is whether a pile can bridge a small gap when
  // nothing has pressed it into an arch first.
  const holeMid = (chamber.left + trayRight) / 2;
  const holeSpan = 1.7;
  archGate = [holeMid - holeSpan, holeMid + holeSpan];
  floorOpenedAt = performance.now();
  cancelArchOpening();
  experiment.releaseFloor(archGate[0], archGate[1]);
  resetButton.hidden = false;
  notice.textContent = 'A hole opens under the pile: the discs bridge it or pour through. Options → Restart refills the tray.';
  notice.hidden = false;
});
pressure.addEventListener('input', () => setPressure(Number(pressure.value)));
const discScale = document.querySelector('#disc-scale');
const discScaleValue = document.querySelector('#disc-scale-value');
function discsToPos(n) {
  const clamped = Math.max(DISC_MIN, Math.min(DISC_MAX, n));
  return Math.round(DISC_POS_MAX * Math.log(clamped / DISC_MIN) / Math.log(DISC_MAX / DISC_MIN));
}
function posToDiscs(pos) {
  const t = Math.max(0, Math.min(DISC_POS_MAX, Number(pos) || 0)) / DISC_POS_MAX;
  const raw = DISC_MIN * Math.pow(DISC_MAX / DISC_MIN, t);
  return Math.max(DISC_MIN, Math.min(DISC_MAX, Math.round(raw / 10) * 10));
}
// Past ~1500 discs the tray costs real frame time; the number should carry that
// instead of leaving the player to find out by dragging.
const HEAVY_DISCS = 1500;
function discLabel(n) {
  return n > HEAVY_DISCS ? `${n.toLocaleString('en')} · heavy` : n.toLocaleString('en');
}
function syncDiscScale() {
  if (!discScale) return;
  discScale.value = String(discsToPos(targetDiscs));
  discScale.setAttribute('aria-valuetext', `${targetDiscs.toLocaleString('en')} discs${targetDiscs > HEAVY_DISCS ? ', a heavy load' : ''}`);
  if (discScaleValue) discScaleValue.value = discLabel(targetDiscs);
}
let discScaleTimer = null;
discScale?.addEventListener('input', () => {
  const next = posToDiscs(discScale.value);
  discScale.setAttribute('aria-valuetext', `${next.toLocaleString('en')} discs${next > HEAVY_DISCS ? ', a heavy load' : ''}`);
  if (discScaleValue) discScaleValue.value = discLabel(next);
  clearTimeout(discScaleTimer);
  // Rebuilding the tray is expensive; wait for the drag to settle.
  discScaleTimer = setTimeout(() => {
    if (next === targetDiscs) return;
    targetDiscs = next;
    meter = meterRequested || targetDiscs > 2000 ? meterEl : null;
    if (!meter) meterEl.hidden = true;
    const url = new URL(location.href);
    if (next === defaultDiscs) url.searchParams.delete('discs');
    else url.searchParams.set('discs', String(next));
    history.replaceState(null, '', url);
    reset(false);
  }, 220);
});
syncDiscScale();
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
    if (quickLabel) quickLabel.textContent = 'Sandbox';
    quickModeButton.setAttribute('aria-label', 'Open Force Chains sandbox');
    quickModeButton.title = 'Open Force Chains sandbox';
  } else {
    const lbl = waterfall
      ? 'Back to tray'
      : done > 0 ? `Puzzles · ${done}/${menuLevels().length}` : 'Puzzles';
    if (quickLabel) quickLabel.textContent = lbl;
    else quickModeButton.textContent = lbl;
  }
  if (!stackGame && quickModeButton) {
    quickModeButton.setAttribute('aria-label', 'Open the puzzle game');
    quickModeButton.title = 'Open the puzzle game';
  }
  let leaveArmedUntil = 0;
  quickModeButton.addEventListener('click', () => {
    const live = stackGame && (puzzleSession?.moveCount || 0) > 0 && !puzzleSession?.collapsed;
    const now = performance.now();
    if (live && now > leaveArmedUntil) {
      // Leaving mid-attempt costs the run; ask once, like Restart does.
      leaveArmedUntil = now + 3500;
      quickModeButton.classList.add('is-armed');
      // Only the label changes: textContent here would delete the button's icon.
      if (quickLabel) quickLabel.textContent = 'Leave attempt?';
      else quickModeButton.textContent = 'Leave attempt?';
      setTimeout(() => {
        if (performance.now() >= leaveArmedUntil) {
          quickModeButton.classList.remove('is-armed');
          if (quickLabel) quickLabel.textContent = 'Sandbox';
          else quickModeButton.textContent = 'Sandbox';
        }
      }, 3600);
      return;
    }
    leaveArmedUntil = 0;
    quickModeButton.classList.remove('is-armed');
    if (stackGame || waterfall) backToTray();
    else openStackGame();
  });
}
if (stackGame && menuButton) {
  // One label for one sheet on both faces; it holds load, scenes and about,
  // so neither "Optics" nor "Controls" described it honestly.
  const menuLabel = menuButton.querySelector('.btn-label');
  if (menuLabel) menuLabel.textContent = 'Options';
  menuButton.setAttribute('aria-label', 'Options');
  menuButton.title = 'Options';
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
  if (event.defaultPrevented) return;
  if (event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.target?.tagName === 'INPUT') return;
  if (event.key === 'f' || event.key === 'F') {
    if (stackGame && fullscreenButton && !fullscreenButton.hidden) {
      event.preventDefault();
      fullscreenButton.click();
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
    // The dock's disabled state already encodes "collapsed and the restore cannot
    // recover it" (syncUndoButton), so the shortcut follows the same rule as the
    // button it mirrors — no second condition that could drift out of parity.
    if (!undoButton?.disabled && puzzleSession?.canUndo() && !stackPlacing) {
      event.preventDefault();
      undoStackMove();
    }
  } else if (event.key === 'r' || event.key === 'R') {
    event.preventDefault();
    // One code path for one action: the shortcut goes through the same armed
    // confirmation as the button instead of wiping an attempt silently.
    if (resetButton) resetButton.click();
    else reset();
  } else if (puzzleSession?.collapsed && event.key === ' ') {
    event.preventDefault();
    reset();
  } else if (puzzleSession?.cleared && event.key === 'Enter' && !stackAction?.hidden) {
    const next = nextRecommendedPuzzle();
    if (next && next.id !== currentPuzzle?.id) {
      event.preventDefault();
      selectPuzzle(next.id);
    }
  }
});
const torusButton = document.querySelector('#torus-mode');
if (torusButton) {
  torusButton.setAttribute('aria-pressed', rigWrap ? 'true' : 'false');
  torusButton.addEventListener('click', () => {
    const url = new URL(location.href);
    if (rigWrap) url.searchParams.delete('wrap');
    else url.searchParams.set('wrap', '1');
    location.assign(url);
  });
}
const planetButton = document.querySelector('#planet-mode');
if (planetButton) {
  planetButton.setAttribute('aria-pressed', rigPlanet ? 'true' : 'false');
  planetButton.addEventListener('click', () => {
    const url = new URL(location.href);
    if (rigPlanet) url.searchParams.delete('planet');
    else url.searchParams.set('planet', '400');
    location.assign(url);
  });
}
const waterfallButton = document.querySelector('#waterfall-mode');
waterfallButton.textContent = waterfall ? 'Back to tray' : 'Waterfall';
waterfallButton.addEventListener('click', () => {
  const url = new URL(location.href);
  if (waterfall) url.searchParams.delete('waterfall');
  else url.searchParams.set('waterfall', '1');
  location.assign(url);
});
if (stackGame) {
  document.title = 'Force Chains — build higher without collapsing';
  stage.setAttribute('aria-label', 'Force Chains stack game');
  board.setAttribute('aria-label', boardAriaForLevel(currentPuzzle));
  board.setAttribute('aria-describedby', 'stack-help');
  stackHelp.hidden = false;
  const telemetryBanner = document.querySelector('#telemetry-banner');
  const telemetryOptout = document.querySelector('#telemetry-optout');
  const telemetryOk = document.querySelector('#telemetry-ok');
  const syncTelemetryUi = () => {
    if (!telemetry) return;
    if (telemetryBanner) telemetryBanner.hidden = !telemetry.shouldShowBanner() || clearedCount() === 0;
  };
  telemetryOptout?.addEventListener('click', () => {
    telemetry?.setOptOut(true);
    syncTelemetryUi();
  });
  telemetryOk?.addEventListener('click', () => {
    telemetry?.acknowledgeBanner();
    syncTelemetryUi();
  });
  syncTelemetryUi();
  if (polarizerDial) {
    const syncDial = () => {
      const deg = Number(filterAngle.value);
      polarizerDial.style.setProperty('--dial-angle', `${deg}deg`);
      if (polarizerDeg) polarizerDeg.textContent = `${deg}°`;
    };
    filterAngle.addEventListener('input', syncDial);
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
      if (Math.abs(delta) > 4) {
        dialDrag.moved = true;
        stage.classList.add('polarizer-turned');
      }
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
        stage.classList.add('polarizer-turned');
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
function initPhotoelasticUi() {
  if (!document.documentElement.classList.contains('pm-root')) return;
  loadStylesheet('ui-material.css').catch(() => {});
  Promise.all([
    loadScript('photoelastic-solid.js'),
    loadScript('ui-material.js')
  ])
    .then(() => loadScript('ui-sheet.js'))
    .then(() => {
      if (typeof PhotoelasticUI !== 'undefined') {
        PhotoelasticUI.setOptics({
          angleRad: Number(filterAngle?.value ?? 90) * Math.PI / 180,
          polarized: lens,
          circular: circularOptics
        });
      }
    })
    .catch(() => {});
}
initPhotoelasticUi();
new ResizeObserver(() => resize()).observe(board);

document.addEventListener('visibilitychange', () => {
  lastFrame = 0;
  audio?.setPaused(document.hidden);
  experiment.setPaused?.(document.hidden);
});

// U6: a tab open across a push keeps running the files it loaded, so a fixed bug
// still looks broken. Every deploy stamps dist/build.txt with the same short SHA
// the page shows; poll that (same origin, no credentials, bounded body) and offer
// a non-modal reload. The poll never touches game state — it only unhides a button.
function watchForNewBuild() {
  const pill = document.querySelector('#build-pill');
  const shipped = /^[0-9a-f]{7}$/i.test(buildId) ? buildId : '';
  if (!pill || !shipped) return; // local dev: nothing was ever stamped
  // `?buildpoll=<ms>` is a probe hook, clamped so a tab cannot be talked into a hot loop.
  const asked = Number.parseInt(query.get('buildpoll') || '', 10);
  const periodMs = Number.isFinite(asked) ? Math.min(600000, Math.max(1000, asked)) : 180000;
  let live = shipped;
  let timer = 0;
  const check = async () => {
    if (document.visibilityState === 'hidden' || !pill.hidden) return;
    try {
      const res = await fetch('/build.txt', { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (!res.ok) return;
      const next = (await res.text()).slice(0, 32).trim().toLowerCase();
      if (!/^[0-9a-f]{7}$/.test(next) || next === live) return;
      live = next;
      pill.hidden = false;
      clearInterval(timer);
    } catch { /* offline or blocked: try again on the next tick */ }
  };
  pill.addEventListener('click', () => location.reload());
  timer = setInterval(check, periodMs);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && pill.hidden) check();
  });
}
watchForNewBuild();
