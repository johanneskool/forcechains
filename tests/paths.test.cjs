const assert = require('node:assert/strict');
const { test } = require('node:test');
const { analyze } = require('../dist/paths.js');

test('aligned contacts, weak neighbors and continuous wall paths are distinct', () => {
  const edges = [];
  function edge(i, j, x, y, compression, active = true) {
    edges.push({ i, j, point: { x, y }, compression, active });
    return edges.at(-1);
  }
  const left = edge(-2, 0, -1, 0, 9);
  const right = edge(0, -1, 1, 0, 8);
  const side = edge(0, 1, 0, 1, 2);
  edge(-2, 1, 0, 2, 2);
  edge(1, -1, 0, 3, 1);
  edge(-2, -1, 0, 0, 100, false);
  const contacts = edges => ({
    size: edges.length, columns: {
      i: Int32Array.from(edges, e => e.i), j: Int32Array.from(edges, e => e.j),
      x: Float64Array.from(edges, e => e.point.x), y: Float64Array.from(edges, e => e.point.y),
      compression: Float64Array.from(edges, e => e.compression),
      flags: Uint8Array.from(edges, e => Number(e.active))
    }
  });
  const comparable = edges => Array.from(edges, ({a,b,...edge}) => edge);
  const exp = { disks: [{ id: 0, body: { getPosition: () => ({ x: 0, y: 0 }) } }],
    contacts: contacts(edges), floorClosed: false };
  const result = analyze(exp);
  assert.deepEqual(comparable(result.chains), [left, right]);
  assert.equal([...result.chains][0].b, exp.disks[0]);
  assert.deepEqual(comparable(result.sides), [side]);
  assert.deepEqual(comparable(result.route), [right, left]);
  exp.floorClosed = true;
  assert.deepEqual(analyze(exp).route, []);
  exp.floorClosed = false;
  exp.contacts = contacts([left, edge(0, -4, 1, 0, 8), edge(-4, -1, 0, 1, 8)]);
  assert.deepEqual(analyze(exp).route, []);
});
