const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const recordsSrc = fs.readFileSync(path.join(ROOT, 'functions/api/records.js'), 'utf8');
const puzzlesMod = require(path.join(DIST, 'puzzles.js'));

// A level without bounds is not an error anywhere: resolveLevelBounds returns null, the
// row is skipped, and its records simply never appear. That silence is the bug this
// guards against.
function boundsTable() {
  const m = recordsSrc.match(/const LEVEL_BOUNDS = \{([\s\S]*?)\n\};/);
  assert.ok(m, 'LEVEL_BOUNDS not found in functions/api/records.js');
  const out = {};
  for (const [, id, body] of m[1].matchAll(/(\w+):\s*\{([^}]*)\}/g)) {
    const type = /type:\s*'(\w+)'/.exec(body)?.[1];
    out[id] = type;
  }
  return out;
}

test('every puzzle level has LEVEL_BOUNDS with a matching goal type', () => {
  const bounds = boundsTable();
  const missing = [];
  const mismatched = [];
  for (const level of puzzlesMod.levels) {
    const b = bounds[level.id];
    if (!b) { missing.push(level.id); continue; }
    if (level.goal?.type && level.goal.type !== b) mismatched.push(`${level.id}: bounds ${b} vs goal ${level.goal.type}`);
  }
  assert.deepEqual(missing, [], `levels with no bounds (records would be dropped silently): ${missing.join(', ')}`);
  assert.deepEqual(mismatched, [], `level type mismatches: ${mismatched.join('; ')}`);
});

test('the daily bounds table covers every type the daily cycle can produce', () => {
  const bounds = recordsSrc.match(/const DAILY_BOUNDS_BY_TYPE = \{([\s\S]*?)\n\};/);
  const cycle = recordsSrc.match(/const DAILY_CYCLE = \[([^\]]*)\]/);
  assert.ok(bounds, 'DAILY_BOUNDS_BY_TYPE not found');
  assert.ok(cycle, 'DAILY_CYCLE not found');
  const types = new Set([...bounds[1].matchAll(/(\w+):\s*\{/g)].map(x => x[1]));
  const cycleTypes = [...cycle[1].matchAll(/'([^']+)'/g)].map(x => x[1]);
  assert.ok(cycleTypes.length >= 3, 'the daily cycle should name its types');
  for (const t of cycleTypes) assert.ok(types.has(t), `daily bounds missing a '${t}' entry, so those days would drop every record`);
});
