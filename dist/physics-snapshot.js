/* Binary layout for the two transferable render snapshots (supports dynamic capacity). */
(function (root) {
  const maxLoads = 16, headerSize = 27, diskStride = 7, contactStride = 5;
  function createLayout(rawCapacity = 1040) {
    const capacity = Math.ceil(rawCapacity / 16) * 16;
    const maxContacts = capacity * 4;
    const contactStart = headerSize + capacity * diskStride;
    const floats = contactStart + maxContacts * contactStride;
    const loadStart = floats * Float64Array.BYTES_PER_ELEMENT;
    const countStart = loadStart + capacity * maxLoads * 4 * Float32Array.BYTES_PER_ELEMENT;
    return {
      capacity, maxLoads, maxContacts, headerSize, diskStride, contactStart, contactStride,
      size: countStart + capacity,
      view(buffer) {
        return {
          values: new Float64Array(buffer, 0, floats),
          loads: new Float32Array(buffer, loadStart, capacity * maxLoads * 4),
          counts: new Uint8Array(buffer, countStart, capacity)
        };
      }
    };
  }
  const base = createLayout(1040);
  base.forCapacity = createLayout;
  root.forcePhysicsSnapshot = base;
})(globalThis);
