(function (root) {
  function archOpening(right, discs) {
    const left = geometry.chamber.left;
    let maxRadius = .25;
    for (const disk of discs) maxRadius = Math.max(maxRadius, disk.radius);
    const halfGap = Math.min(Math.max(1, right - left) * .34, 5.5 * maxRadius);
    const mid = (left + right) * .5;
    return [mid - halfGap, mid + halfGap];
  }

  function centeredOpening(right, fraction) {
    const left = geometry.chamber.left;
    const inset = (right - left) * (1 - fraction) / 2;
    return [left + inset, right - inset];
  }

  function stackPlacementY(disks, x, y, r, right, top, getX, getY, guided = true) {
    const left = geometry.chamber.left;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !(r > 0)) return null;
    if (x - r < left || x + r > right) return null;
    const minY = top + r;
    const maxY = geometry.chamber.floor - r * 1.035;
    if (minY > maxY) return null;
    const clampedY = Math.max(minY, Math.min(maxY, y));
    let overlaps = false;
    let surface = maxY;
    for (let k = 0; k < disks.length; k++) {
      const disk = disks[k];
      if (disk.hidden) continue;
      const reach = r + disk.radius + r * .035;
      const gx = getX ? getX(disk) : (disk.position || disk.body.getPosition()).x;
      const gy = getY ? getY(disk) : (disk.position || disk.body.getPosition()).y;
      const dx = x - gx;
      const dy = clampedY - gy;
      if (dx * dx + dy * dy < reach * reach) overlaps = true;
      if (guided && Math.abs(dx) < reach) {
        surface = Math.min(surface, gy - Math.sqrt(reach * reach - dx * dx));
      }
    }
    if (!guided) return overlaps ? null : clampedY;
    if (!overlaps && clampedY > surface) return clampedY;
    if (surface < minY || clampedY >= surface + r) return null;
    return surface;
  }

  const stackLayout = { top: -2, right: 11.33, target: 22, opening: .56 };
  const topArchLayout = { ...stackLayout, right: stackLayout.right - .46, target: 257, smallRadius: .15 };
  const archPressSeconds = 3.2;
  const geometry = {
    width: 12, height: 10.35, chamber: { left: .67, right: 11.33, floor: 9.55 },
    timeStep: 1 / 120, pistonHalfWidth: .23, defaultPressure: 45, defaultFriction: 0, maxDiscs: 1040,
    archOpening, centeredOpening, stackPlacementY,
    stackLayout, topArchLayout, archPressSeconds
  };
  if (typeof module === 'object') module.exports = geometry;
  else root.forceModel = geometry;
})(globalThis);
