// Each probe owns one child and one private profile. Never infer ownership from
// process names, ports, parent IDs or age: other agents run Chromium here too.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export async function launchChromium({
  size = '1280,800', gpu = false, extra = [], timeout = 15000
} = {}, start = spawn) {
  const profile = mkdtempSync(join(tmpdir(), 'forcechains-'));
  const removeProfile = () => rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  let child;
  try {
    child = start(process.env.CHROME_BIN || 'chromium', [
      '--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile,
      '--no-sandbox', '--disable-dev-shm-usage', '--use-gl=angle',
      ...(gpu ? ['--use-angle=gl-egl', '--enable-gpu']
        : ['--use-angle=swiftshader-webgl', '--enable-unsafe-swiftshader']),
      '--enable-webgl', '--ignore-gpu-blocklist', '--window-size=' + size, ...extra, 'about:blank'
    ], { stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (error) {
    removeProfile();
    throw error;
  }

  let exited = false, stopping = false, forceTimer;
  const terminate = () => { if (!exited && child.pid) child.kill('SIGTERM'); };
  const interrupt = () => close().then(() => process.exit(130));
  const stop = () => close().then(() => process.exit(143));
  process.once('exit', terminate);
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', stop);

  const closed = new Promise(resolve => {
    child.once('close', () => {
      exited = true;
      clearTimeout(forceTimer);
      process.off('exit', terminate);
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', stop);
      try { removeProfile(); } catch (err) { console.warn('Chromium profile cleanup:', err.message); }
      resolve();
    });
  });
  function close() {
    if (!exited && !stopping) {
      stopping = true;
      forceTimer = setTimeout(() => { if (!exited && child.pid) child.kill('SIGKILL'); }, 2000);
      terminate();
    }
    return closed;
  }

  let timer, ready = false, stderr = '';
  try {
    const wsUrl = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('Chromium launch timeout: ' + stderr)), timeout);
      child.once('error', reject);
      child.once('exit', code => reject(new Error('Chromium exited (' + code + '): ' + stderr)));
      child.stderr.on('data', chunk => {
        if (ready) return;
        stderr = (stderr + chunk).slice(-8192);
        const match = stderr.match(/DevTools listening on (ws:\/\/\S+)\s/);
        if (match) resolve(match[1]);
      });
    });
    ready = true;
    stderr = '';
    return { wsUrl, close };
  } catch (error) {
    await close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
