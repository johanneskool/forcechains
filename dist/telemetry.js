/* Cookieless, zero-PII first-party gameplay telemetry for Force Chains Puzzles. */
(function (root) {
  const OPTOUT_KEY = 'force-chains-telemetry-optout';
  const SEEN_KEY = 'force-chains-telemetry-seen';
  const SID_KEY = 'force-chains-telemetry-sid';
  const ENDPOINT = '/api/telemetry';

  function browserSignalsOptOut() {
    try {
      return navigator.doNotTrack === '1' || window.doNotTrack === '1' || navigator.globalPrivacyControl === true;
    } catch { return false; }
  }

  function getSessionId() {
    try {
      let sid = sessionStorage.getItem(SID_KEY);
      if (!sid) {
        sid = typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID().slice(0, 16)
          : Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-6);
        sessionStorage.setItem(SID_KEY, sid);
      }
      return sid;
    } catch {
      return 'ephemeral';
    }
  }

  function createTelemetry({ active = false, build = 'dev' } = {}) {
    let optedOut = false;
    let seenBanner = false;
    try {
      const saved = localStorage.getItem(OPTOUT_KEY);
      optedOut = saved === null ? browserSignalsOptOut() : saved === '1';
      seenBanner = localStorage.getItem(SEEN_KEY) === '1';
    } catch { /* Storage optional. */ }

    const sid = getSessionId();
    const queue = [];
    let flushTimer = null;

    function isEnabled() {
      return active && !optedOut;
    }

    function setOptOut(value) {
      optedOut = Boolean(value);
      if (optedOut) queue.length = 0;
      try {
        localStorage.setItem(OPTOUT_KEY, optedOut ? '1' : '0');
        localStorage.setItem(SEEN_KEY, '1');
        seenBanner = true;
      } catch { /* Storage optional. */ }
    }

    function acknowledgeBanner() {
      seenBanner = true;
      try { localStorage.setItem(SEEN_KEY, '1'); } catch { /* Storage optional. */ }
    }

    function flush() {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      if (!isEnabled() || !queue.length) { queue.length = 0; return; }
      const batch = queue.splice(0, 25);
      const body = JSON.stringify({ events: batch });
      try {
        if (navigator.sendBeacon) {
          const blob = new Blob([body], { type: 'application/json' });
          if (navigator.sendBeacon(ENDPOINT, blob)) return;
        }
        fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
      } catch { /* Never interrupt gameplay. */ }
    }

    function track(type, fields = {}) {
      if (!isEnabled()) return;
      queue.push({
        type: String(type).slice(0, 32),
        sid,
        build: String(build).slice(0, 24),
        ts: Date.now(),
        ...fields
      });
      // One beacon per 25 events: request count is the other half of the edge cost.
      if (queue.length >= 25) flush();
      else if (!flushTimer) flushTimer = setTimeout(flush, 10000);
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flush();
      });
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('pagehide', flush);
    }

    return {
      isEnabled,
      isOptedOut: () => optedOut,
      shouldShowBanner: () => active && !seenBanner && !optedOut,
      setOptOut,
      acknowledgeBanner,
      track,
      flush
    };
  }

  root.forceTelemetry = { createTelemetry };
})(globalThis);
