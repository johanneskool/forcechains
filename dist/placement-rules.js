/* One placement predicate.
 *
 * This used to exist twice — once in the engine, once in the threaded client's mirror —
 * and the copies drifted: the client said "legal" for spots the worker refused, so a
 * release lit the ghost mint and placed nothing. Both sides now call canPlaceAt.
 *
 * Callers pass a provider rather than an array so neither side has to build one:
 *   provider.count      number of live discs
 *   provider.x(i), .y(i), .r(i)
 */
(function (root) {
  function canPlaceAt(bounds, provider, x, y, r) {
    if (!(r > 0)) return false;
    const slop = Math.max(2e-3, (bounds.radius || r) * .02);
    const left = bounds.left, right = bounds.right, top = bounds.top, floor = bounds.floor;
    if (Number.isFinite(left) && x - r < left - slop) return false;
    if (Number.isFinite(right) && x + r > right + slop) return false;
    if (Number.isFinite(top) && y - r < top - slop) return false;
    if (Number.isFinite(floor) && y + r > floor + slop) return false;
    const n = provider.count;
    for (let i = 0; i < n; i++) {
      const dx = provider.x(i) - x;
      const dy = provider.y(i) - y;
      const reach = r + provider.r(i) - slop;
      if (dx * dx + dy * dy < reach * reach) return false;
    }
    return true;
  }

  const api = { canPlaceAt };
  // Assign to the global as well as the CommonJS export: the engine and the client read it
  // off the global, while the node tests require() it.
  root.forcePlacementRules = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(globalThis);
