(function (root) {
  // Select the route whose weakest normal contact carries the largest compression.
  function wallRoute(neighbors, { i, j, compression }) {
    const left = -2, piston = -1;
    const pending = new Map(), previous = new Map(), visited = new Set();
    const heap = [];
    let sequence = 0;
    const higher = (a, b) => a.capacity > b.capacity ||
      (a.capacity === b.capacity && a.sequence < b.sequence);
    function enqueue(node, capacity) {
      const entry = { node, capacity, sequence: pending.get(node)?.sequence ?? sequence++ };
      pending.set(node, entry);
      let index = heap.length;
      while (index > 0) {
        const parent = (index - 1) >> 1;
        if (!higher(entry, heap[parent])) break;
        heap[index] = heap[parent];
        index = parent;
      }
      heap[index] = entry;
    }
    function dequeue() {
      const first = heap[0], last = heap.pop();
      if (!heap.length) return first;
      let index = 0;
      while (2 * index + 1 < heap.length) {
        let child = 2 * index + 1;
        if (child + 1 < heap.length && higher(heap[child + 1], heap[child])) child++;
        if (!higher(heap[child], last)) break;
        heap[index] = heap[child];
        index = child;
      }
      heap[index] = last;
      return first;
    }
    enqueue(left, Infinity);
    while (heap.length) {
      const entry = dequeue();
      const { node, capacity } = entry;
      if (pending.get(node) !== entry) continue;
      if (node === piston) {
        const route = [];
        for (let cursor = node; cursor !== left;) {
          const edge = previous.get(cursor);
          route.push(edge);
          cursor = i[edge] === cursor ? j[edge] : i[edge];
        }
        return route;
      }
      pending.delete(node);
      visited.add(node);
      for (const edge of neighbors.get(node) || []) {
        const next = i[edge] === node ? j[edge] : i[edge];
        if (visited.has(next) || (next < 0 && next !== piston)) continue;
        const value = Math.min(capacity, compression[edge]);
        if (value <= (pending.get(next)?.capacity ?? 0)) continue;
        enqueue(next, value);
        previous.set(next, edge);
      }
    }
    return [];
  }

  function analyze(experiment, thresholdFactor = 1) {
    const { columns, size } = experiment.contacts;
    const { i, j, x, y, compression, flags } = columns;
    const neighbors = new Map(), disksById = new Map();
    let total = 0, count = 0;
    for (let edge = 0; edge < size; edge++) {
      if (!(flags[edge] & 1) || compression[edge] <= .001) continue;
      total += compression[edge];
      count++;
      addNeighbor(i[edge], edge);
      addNeighbor(j[edge], edge);
    }
    function addNeighbor(id, edge) {
      let incident = neighbors.get(id);
      if (!incident) neighbors.set(id, incident = []);
      incident.push(edge);
    }
    const cutoff = thresholdFactor * total / (count || 1);
    const chains = new Set(), sides = new Set();
    for (const disk of experiment.disks) {
      disksById.set(disk.id, disk);
      const incident = neighbors.get(disk.id);
      if (!incident) continue;
      const center = disk.body.getPosition();
      let aligned = false;
      for (let a = 0; a < incident.length; a++) {
        const first = incident[a];
        if (compression[first] < cutoff) continue;
        const ax = x[first] - center.x, ay = y[first] - center.y;
        const firstLength = ax*ax + ay*ay;
        for (let b = a + 1; b < incident.length; b++) {
          const second = incident[b];
          if (compression[second] < cutoff) continue;
          const bx = x[second] - center.x, by = y[second] - center.y;
          const dot = ax * bx + ay * by;
          if (dot >= 0 || dot * dot < .5 * firstLength * (bx*bx + by*by)) continue;
          chains.add(first);
          chains.add(second);
          aligned = true;
        }
      }
      if (aligned) for (const edge of incident) if (compression[edge] < cutoff) sides.add(edge);
    }
    // Snapshot only the links the canvas will draw. Solver slots can be reused between paints.
    const snapshot = edge => ({
      i: i[edge], j: j[edge], a: disksById.get(i[edge]), b: disksById.get(j[edge]),
      point: { x: x[edge], y: y[edge] }, compression: compression[edge], active: true
    });
    return {
      chains: new Set(Array.from(chains, snapshot)),
      sides: new Set(Array.from(sides, snapshot)),
      route: experiment.floorClosed ? [] : wallRoute(neighbors, columns).map(snapshot)
    };
  }

  if (typeof module === 'object') module.exports = { analyze };
  else root.forcePaths = { analyze };
})(globalThis);
