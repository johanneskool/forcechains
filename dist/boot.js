/* Synchronous pre-paint mode class to prevent Sandbox HUD FOUC on Puzzle/Waterfall load. */
(function () {
  try {
    var q = new URLSearchParams(location.search);
    var h = location.hostname;
    var isStack = q.get('stack') === '1' || q.has('level') || h === 'play.jkool.dev' || h.startsWith('puzzles.');
    if (isStack) {
      document.documentElement.classList.add('boot-stack');
      if (q.get('material') === '1' || q.get('solid') === '1') {
        document.documentElement.classList.add('pm-root', 'ui-photoelastic');
      }
    }
    else if (q.get('waterfall') === '1') document.documentElement.classList.add('boot-waterfall');
  } catch (e) { /* Ignore malformed URLs. */ }
})();
