const base = document.querySelector('#base');
const layer = document.querySelector('#layer');
const ctx = base.getContext('2d');
const renderer = createGpuOptics(layer);
const { chamber } = forceModel;
const trayTop = -14;
const trayWidth = chamber.right - chamber.left;
const trayHeight = chamber.floor - trayTop;
const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
const percentile = samples => samples.sort((a, b) => a - b)[Math.floor(samples.length * .95)] || 0;
const result = document.querySelector('#result');

async function replay(mode) {
  if (!renderer?.drawsScene || (mode === 'Direct' && !renderer.hasDirectScene)) {
    return mode + ' — required WebGL 2 features unavailable';
  }
  let update, failure;
  const firstFrame = new Promise((resolve, reject) => { update = resolve; failure = reject; });
  const sim = createThreadedCircleExperiment({ trayTop, bulkRight: chamber.right, target: 1000, speed: 1 },
    () => update(), () => failure(new Error('Physics worker unavailable')));
  try {
    await firstFrame;
    const disk = sim.disks.at(-1), origin = { ...disk.body.getPosition() };
    sim.grab(disk, origin);
    const sx = base.width / trayWidth, sy = base.height / trayHeight;
    const filters = forceOptics.polarizers(.38, 1.95);
    const scene = { right: chamber.right, floor: chamber.floor, lens: true, moving: true, mode };
    const frames = [], debts = [], submission = [], gpu = [];
    let last = await nextFrame(), start = last, firstTick = sim.tick, now = last;
    while (now - start < 3000) {
      now = await nextFrame();
      if (document.hidden || now - last > 1000) throw new Error('Replay interrupted. Keep this tab visible.');
      frames.push(now - last);
      last = now;
      sim.dragSamples([{ x: origin.x + .26 * Math.sin((now - start) / 140), y: origin.y,
        time: performance.timeOrigin + now }]);
      debts.push(sim.debt * 1000);
      const before = performance.now();
      if (!renderer(ctx, sim, filters, sx, sy, -chamber.left * sx, -trayTop * sy, 1, scene)) {
        throw new Error('WebGL renderer unavailable');
      }
      submission.push(performance.now() - before);
      gpu.push(...renderer.takeGpuTimes());
    }
    const speed = (sim.tick - firstTick) * forceModel.timeStep * 1000 / (now - start);
    const milliseconds = samples => percentile(samples).toFixed(2) + ' ms';
    return mode + ' · ' + speed.toFixed(2) + '× physics · p95 frame ' + milliseconds(frames) +
      ' · p95 debt ' + milliseconds(debts) + ' · p95 CPU submission ' + milliseconds(submission) +
      ' · p95 GPU ' + (gpu.length ? milliseconds(gpu) : 'unavailable');
  } finally { sim.dispose(); renderer.takeGpuTimes(); }
}

document.querySelector('#run').onclick = async function () {
  this.disabled = true;
  const ratio = Math.min(devicePixelRatio, 2.5);
  base.width = Math.round(base.clientWidth * ratio);
  base.height = Math.round(base.clientHeight * ratio);
  result.textContent = '';
  try {
    for (const mode of ['Atlas', 'Direct']) result.textContent += await replay(mode) + '\n';
  } catch (error) { result.textContent += error.message; }
  finally { this.disabled = false; }
};
