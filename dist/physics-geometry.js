(function (root) {
  const geometry = {
    width: 12, height: 10.35, chamber: { left: .67, right: 11.33, floor: 9.55 },
    timeStep: 1 / 120, pistonHalfWidth: .23, defaultPressure: 45, defaultFriction: 0, maxDiscs: 1040
  };
  if (typeof module === 'object') module.exports = geometry;
  else root.forceModel = geometry;
})(globalThis);
