const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');

test('pruning removes old rows but never the best score of a level', async () => {
  const src = fs.readFileSync(path.join(__dirname, '../functions/api/telemetry.js'), 'utf8');
  const mod = await import('data:text/javascript,' + encodeURIComponent(src));
  const db = new DatabaseSync(':memory:');
  db.exec(mod.CREATE_TABLE_SQL);
  db.exec(mod.CREATE_SCORES_SQL);
  const add = db.prepare('INSERT INTO scores (created_at, level, sid, score, moves) VALUES (?, ?, ?, ?, 3)');
  const old = '2020-01-01T00:00:00.000Z';
  add.run(old, 'vault', 'best', 2.4);
  add.run(old, 'silo', 'fewest', 1);
  for (let i = 0; i < 200; i++) { add.run(old, 'vault', 's' + i, 1 + i / 1000); add.run(old, 'silo', 't' + i, 2 + i / 1000); }
  const d1 = { prepare: sql => ({ bind: (...a) => ({ run: async () => db.prepare(sql).run(...a) }) }) };
  const random = Math.random;
  Math.random = () => 0;
  try { await mod.pruneOldRows(d1); } finally { Math.random = random; }
  const n = db.prepare('SELECT COUNT(*) AS n FROM scores').get().n;
  assert.equal(n, 100, 'keeps 25 highest and 25 lowest per level');
  assert.equal(db.prepare("SELECT MAX(score) AS s FROM scores WHERE level='vault'").get().s, 2.4);
  assert.equal(db.prepare("SELECT MIN(score) AS s FROM scores WHERE level='silo'").get().s, 1);
});
