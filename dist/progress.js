/* Progress: what this browser has earned, and what the world has.
 *
 * Split out of app.js because it is the part that outlives a round — medals, personal
 * records, the daily streak, the world-record check — and it was interleaved with the
 * frame loop, so touching it meant reading a 2,300-line file. Classic script, loaded
 * before app.js: the other files already call these by name (puzzle-ui.js awards medals).
 */
let puzzleMedals = {};
let puzzleRecords = {};

function recordDailyWin(dateLabel) {
  if (!dateLabel || dailyStreak.lastDay === dateLabel) return;
  const prev = dailyStreak.lastDay ? Date.parse(dailyStreak.lastDay + 'T00:00:00Z') : 0;
  const cur = Date.parse(dateLabel + 'T00:00:00Z');
  const consecutive = prev && (cur - prev) === 86400000;
  dailyStreak = { count: consecutive ? dailyStreak.count + 1 : 1, lastDay: dateLabel };
  try { localStorage.setItem('force-chains-daily-streak', JSON.stringify(dailyStreak)); } catch { /* optional */ }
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

function levelMedal(id) {
  return Math.max(0, Math.min(3, Number(puzzleMedals[id]) || 0));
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

// Named export for tests and probes; the bindings above stay global so app.js, app
// callers and the e2e harness all see the same values.
if (typeof module === 'object' && module.exports) {
  module.exports = { levelMedal, currentPuzzleRecord, savePuzzleProgress, checkWorldRecord, recordDailyWin };
}
