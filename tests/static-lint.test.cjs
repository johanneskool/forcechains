const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const FUNCTIONS_API = path.join(ROOT, 'functions', 'api');

// Lightweight JS stripper: replaces comments and string/template contents with spaces
// so line numbers stay intact and regex/token scans never see strings or comments.
function stripCommentsAndStrings(src) {
  let out = '';
  const n = src.length;
  let i = 0;
  let prevNonWs = '';
  const regexPrev = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '^', '~', '\n']);
  while (i < n) {
    const ch = src[i];
    const next = src[i + 1];
    // Line comment
    if (ch === '/' && next === '/') {
      while (i < n && src[i] !== '\n') { out += ' '; i++; }
      continue;
    }
    // Block comment
    if (ch === '/' && next === '*') {
      out += '  '; i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) { out += '  '; i += 2; }
      continue;
    }
    // Single / double quoted string
    if (ch === '"' || ch === "'") {
      const q = ch;
      out += ' '; i++;
      while (i < n && src[i] !== q) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      if (i < n) { out += ' '; i++; }
      prevNonWs = 's';
      continue;
    }
    // Template literal (preserve ${...} expressions!)
    if (ch === '`') {
      out += ' '; i++;
      let depth = 0;
      while (i < n) {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        if (depth === 0 && src[i] === '`') { out += ' '; i++; break; }
        if (depth === 0 && src[i] === '$' && src[i + 1] === '{') {
          out += ' ('; i += 2; depth = 1; continue;
        }
        if (depth > 0) {
          if (src[i] === '"' || src[i] === "'") {
            const q = src[i];
            out += ' '; i++;
            while (i < n && src[i] !== q) {
              if (src[i] === '\\') { out += '  '; i += 2; continue; }
              out += src[i] === '\n' ? '\n' : ' ';
              i++;
            }
            if (i < n) { out += ' '; i++; }
            continue;
          }
          if (src[i] === '{') { depth++; out += '{'; i++; continue; }
          if (src[i] === '}') {
            depth--;
            out += depth === 0 ? ') ' : '}';
            i++; continue;
          }
          out += src[i]; i++; continue;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      prevNonWs = 's';
      continue;
    }
    // Regex literal heuristic
    if (ch === '/' && regexPrev.has(prevNonWs)) {
      out += ' '; i++;
      let inClass = false;
      while (i < n && (inClass || src[i] !== '/') && src[i] !== '\n') {
        if (src[i] === '\\') { out += '  '; i += 2; continue; }
        if (src[i] === '[') inClass = true;
        else if (src[i] === ']') inClass = false;
        out += ' '; i++;
      }
      if (i < n && src[i] === '/') { out += ' '; i++; }
      while (i < n && /[a-z]/i.test(src[i])) { out += ' '; i++; }
      prevNonWs = 'r';
      continue;
    }
    out += ch;
    if (ch !== ' ' && ch !== '\t' && ch !== '\r') prevNonWs = ch;
    i++;
  }
  return out;
}

const JS_KEYWORDS = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue',
  'return', 'throw', 'try', 'catch', 'finally', 'function', 'class', 'extends', 'super',
  'new', 'typeof', 'instanceof', 'void', 'delete', 'in', 'of', 'await', 'async', 'yield',
  'import', 'export', 'from', 'as', 'const', 'let', 'var', 'true', 'false', 'null', 'this',
  'get', 'set', 'static', 'constructor'
]);

const WEB_GLOBALS = new Set([
  // JS built-ins
  'Object', 'Function', 'Boolean', 'Symbol', 'Error', 'EvalError', 'RangeError',
  'ReferenceError', 'SyntaxError', 'TypeError', 'URIError', 'Number', 'BigInt', 'Math',
  'Date', 'String', 'RegExp', 'Array', 'Int8Array', 'Uint8Array', 'Uint8ClampedArray',
  'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float32Array', 'Float64Array',
  'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'Map', 'Set', 'WeakMap', 'WeakSet',
  'Promise', 'Proxy', 'Reflect', 'JSON', 'Intl', 'Atomics', 'globalThis', 'undefined',
  'NaN', 'Infinity', 'isFinite', 'isNaN', 'parseFloat', 'parseInt', 'decodeURI',
  'decodeURIComponent', 'encodeURI', 'encodeURIComponent', 'structuredClone',
  // Browser / Worker Web APIs
  'window', 'self', 'document', 'navigator', 'location', 'history', 'screen', 'console',
  'performance', 'localStorage', 'sessionStorage', 'crypto', 'caches', 'indexedDB',
  'fetch', 'Request', 'Response', 'Headers', 'URL', 'URLSearchParams', 'Blob', 'File',
  'FileReader', 'FormData', 'Image', 'ImageData', 'Audio', 'AudioContext',
  'webkitAudioContext', 'OfflineAudioContext', 'Worker', 'MessageChannel', 'BroadcastChannel',
  'Event', 'CustomEvent', 'MouseEvent', 'PointerEvent', 'KeyboardEvent', 'TouchEvent',
  'AbortController', 'ResizeObserver', 'IntersectionObserver', 'MutationObserver',
  'TextEncoder', 'TextDecoder', 'DOMParser', 'XMLSerializer', 'Path2D', 'OffscreenCanvas', 'DOMMatrix',
  'WebGLRenderingContext', 'WebGL2RenderingContext', 'CanvasRenderingContext2D',
  'ClipboardItem', 'CSS', 'getComputedStyle', 'matchMedia', 'devicePixelRatio',
  'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'queueMicrotask',
  'atob', 'btoa', 'alert', 'confirm', 'prompt', 'open', 'close', 'print', 'scrollTo',
  'importScripts', 'postMessage', 'addEventListener', 'removeEventListener',
  // CommonJS / Node
  'module', 'exports', 'require'
]);

function collectDeclaredNames(stripped) {
  const names = new Set();
  // function name(  /  class name  /  var/let/const name
  for (const m of stripped.matchAll(/\b(?:function\*?|class)\s+([A-Za-z_$][\w$]*)/g)) {
    names.add(m[1]);
  }
  // const/let/var declarations (including comma-separated & simple destructuring)
  for (const m of stripped.matchAll(/\b(?:const|let|var)\s+([^;=\n]+?)(?=[=;\n]|\bin\b|\bof\b)/g)) {
    for (const id of m[1].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
      if (!JS_KEYWORDS.has(id[1])) names.add(id[1]);
    }
  }
  // Function / arrow / catch parameter lists: (a, b = 1, { c, d })
  for (const m of stripped.matchAll(/(?:\bfunction\b[^(]*|\bcatch\s*)\(([^)]*)\)/g)) {
    for (const id of m[1].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
      if (!JS_KEYWORDS.has(id[1])) names.add(id[1]);
    }
  }
  // Arrow function params: (a, b) => or a =>
  for (const m of stripped.matchAll(/\(([^()]*)\)\s*=>/g)) {
    for (const id of m[1].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
      if (!JS_KEYWORDS.has(id[1])) names.add(id[1]);
    }
  }
  for (const m of stripped.matchAll(/\b([A-Za-z_$][\w$]*)\s*=>/g)) {
    if (!JS_KEYWORDS.has(m[1])) names.add(m[1]);
  }
  // Global assignments like root.foo = ... or globalThis.foo = ... or window.foo = ...
  for (const m of stripped.matchAll(/\b(?:globalThis|window|self|root)\.([A-Za-z_$][\w$]*)\s*=/g)) {
    names.add(m[1]);
  }
  // Method shorthand inside object literals / classes: `  foo(args) {`
  for (const m of stripped.matchAll(/(?:^|[;{,\n])\s*(?:async\s+)?([A-Za-z_$][\w$]*)\s*\(([^()]*)\)\s*\{/g)) {
    if (!JS_KEYWORDS.has(m[1])) names.add(m[1]);
    for (const id of m[2].matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
      if (!JS_KEYWORDS.has(id[1])) names.add(id[1]);
    }
  }
  return names;
}

function findUndefinedCalls(src, declaredNames) {
  const stripped = stripCommentsAndStrings(src);
  const localDeclared = collectDeclaredNames(stripped);
  const known = new Set([...WEB_GLOBALS, ...declaredNames, ...localDeclared]);
  const issues = [];
  const lines = stripped.split('\n');
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    // Match bare identifier calls `ident(` not preceded by `.`, `?.`, `function `, `new `
    const re = /(?<![.\w$])([A-Za-z_$][\w$]*)\s*\(/g;
    let m;
    while ((m = re.exec(line)) !== null) {
      const name = m[1];
      if (JS_KEYWORDS.has(name) || known.has(name)) continue;
      // Ignore method definitions `name(...) {`
      const after = line.slice(m.index + m[0].length);
      if (/^[^()]*\)\s*\{/.test(after)) continue;
      // Ignore property access across line break or object method
      const before = line.slice(0, m.index).trimEnd();
      if (before.endsWith('.') || before.endsWith('?.') || /\bfunction\*?$/.test(before)) continue;
      issues.push({ line: li + 1, name });
    }
  }
  return issues;
}

function findInlineStyleViolations(src, filename) {
  const hits = [];
  const lines = src.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Skip comments in JS
    if (filename.endsWith('.js') && /^\s*(\/\/|\*)/.test(line)) continue;
    // Flag HTML inline style="..." attributes (blocked by CSP style-src 'self')
    if (/\bstyle\s*=\s*["']/.test(line) || /\bstyle\s*=\s*\\["']/.test(line)) {
      hits.push({ line: i + 1, text: line.trim().slice(0, 100) });
    }
  }
  return hits;
}

test('all dist/*.js and functions/api/*.js pass Node syntax check', () => {
  const distJs = fs.readdirSync(DIST).filter(f => f.endsWith('.js')).map(f => path.join(DIST, f));
  const fnJs = fs.readdirSync(FUNCTIONS_API).filter(f => f.endsWith('.js')).map(f => path.join(FUNCTIONS_API, f));
  for (const file of distJs) {
    const code = fs.readFileSync(file, 'utf8');
    assert.doesNotThrow(() => new vm.Script(code, { filename: path.basename(file) }),
      'Syntax error in ' + path.relative(ROOT, file));
  }
  for (const file of fnJs) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }
});

test('no undefined bare function calls across dist/index.html + lazy-loaded script bundle', () => {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const eagerScripts = [...html.matchAll(/<script[^>]+src="([^"?]+)/g)].map(m => m[1]);
  assert.ok(eagerScripts.length >= 8, 'expected main script bundle in dist/index.html');
  // Include dynamically lazy-loaded scripts so they remain statically verified too.
  const lazyScripts = ['circle-solver.js', 'circle-experiment.js', 'continuum-fem.js', 'continuum-puzzles.js', 'share-card.js', 'photoelastic-solid.js', 'ui-material.js', 'ui-sheet.js'];
  const scripts = [...new Set([...eagerScripts.slice(0, -1), ...lazyScripts, eagerScripts[eagerScripts.length - 1]])];

  // Pass 1: collect all declarations across the loaded + lazy script bundle
  const sources = scripts.map(rel => ({ rel, src: fs.readFileSync(path.join(DIST, rel), 'utf8') }));
  const bundleGlobals = new Set();
  for (const { src } of sources) {
    for (const name of collectDeclaredNames(stripCommentsAndStrings(src))) bundleGlobals.add(name);
  }
  // Pass 2: verify every bare function call resolves to a real declaration or Web global
  const allIssues = [];
  for (const { rel, src } of sources) {
    for (const iss of findUndefinedCalls(src, bundleGlobals)) {
      allIssues.push(`${rel}:${iss.line} -> ${iss.name}()`);
    }
  }
  assert.deepEqual(allIssues, [], 'Undefined function calls found:\n' + allIssues.join('\n'));
});

test('CSP style-src self: zero inline style="..." attributes in dist/*.html and dist/*.js', () => {
  const files = fs.readdirSync(DIST).filter(f => f.endsWith('.html') || f.endsWith('.js'));
  const violations = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(DIST, f), 'utf8');
    for (const hit of findInlineStyleViolations(src, f)) {
      violations.push(`${f}:${hit.line}: ${hit.text}`);
    }
  }
  assert.deepEqual(violations, [], 'CSP-blocked inline style="..." found:\n' + violations.join('\n'));
});

test('dist/index.html excludes PhotoelasticUI assets from the default critical path', () => {
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  for (const asset of ['ui-material.css', 'ui-material.js', 'ui-sheet.js', 'photoelastic-solid.js']) {
    assert.ok(!html.includes(asset), `dist/index.html must not statically reference ${asset}`);
  }
});

test('all local HTML asset references exist in dist/ and carry ?build=dev where cache-busted', () => {
  const htmlFiles = ['index.html', 'continuum.html', 'privacy.html', '404.html'];
  for (const f of htmlFiles) {
    const html = fs.readFileSync(path.join(DIST, f), 'utf8');
    for (const m of html.matchAll(/(?:src|href)="([^"#]+)"/g)) {
      const ref = m[1];
      if (/^(https?:|mailto:|$|\.)/.test(ref)) continue;
      const [cleanPath, query] = ref.replace(/^\//, '').split('?');
      if (!cleanPath) continue;
      assert.ok(fs.existsSync(path.join(DIST, cleanPath)), `${f} references missing file: ${cleanPath}`);
      if (cleanPath.endsWith('.js') || cleanPath.endsWith('.css')) {
        assert.equal(query, 'build=dev', `${f} asset "${ref}" must use ?build=dev for immutable cache-busting`);
      }
    }
  }
  // Ensure no unreferenced dead .png bloat sneaks back into dist/
  const allText = fs.readdirSync(DIST)
    .filter(f => /\.(html|js|css)$/.test(f))
    .map(f => fs.readFileSync(path.join(DIST, f), 'utf8'))
    .join('\n');
  for (const f of fs.readdirSync(DIST).filter(f => f.endsWith('.png'))) {
    assert.ok(allText.includes(f), `Unreferenced dead image in dist/: ${f}`);
  }
});

test('every deployed HTML page is reachable from index.html (no orphan pages)', () => {
  // D1r: diagnostics.html and material-demo.html shipped unlinked after the About trim.
  // Cloudflare Pages serves anything in dist/, so an unlinked page is a public URL nobody
  // explains. index.html, 404.html (served by Pages on a miss) and anything linked from the
  // simulator are the allowed set.
  const index = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  const linked = new Set([...index.matchAll(/(?:src|href)="([^"#?]+)/g)].map(m => m[1]));
  const allowed = new Set(['index.html', '404.html']);
  for (const f of fs.readdirSync(DIST).filter(f => f.endsWith('.html'))) {
    if (allowed.has(f)) continue;
    assert.ok(linked.has(f), `dist/${f} is deployed but unlinked from index.html (orphan page)`);
  }
});

test('LEVEL_BOUNDS in functions/api/records.js stays in parity with all puzzles in dist/puzzles.js', () => {
  const puzzlesMod = require(path.join(DIST, 'puzzles.js'));
  const recordsSrc = fs.readFileSync(path.join(FUNCTIONS_API, 'records.js'), 'utf8');
  const m = recordsSrc.match(/const LEVEL_BOUNDS\s*=\s*(\{[\s\S]*?\n\});/);
  assert.ok(m, 'LEVEL_BOUNDS not found in functions/api/records.js');
  const bounds = vm.runInNewContext('(' + m[1] + ')');
  assert.deepEqual(Object.keys(bounds).sort(), puzzlesMod.levels.map(l => l.id).sort(),
    'Record bounds must match the campaign in both directions');

  for (const lvl of puzzlesMod.levels) {
    const b = bounds[lvl.id];
    assert.ok(b, `Missing LEVEL_BOUNDS entry for puzzle "${lvl.id}"`);
    assert.equal(b.type, lvl.goal.type, `LEVEL_BOUNDS type mismatch for "${lvl.id}"`);
    for (const tier of ['bronze', 'silver', 'gold']) {
      const v = lvl.goal[tier];
      if (lvl.goal.type === 'rescue' && tier === 'bronze' && v >= 99) continue; // sentinel for "any moves"
      assert.ok(v >= b.min && v <= b.max,
        `Puzzle "${lvl.id}" ${tier}=${v} falls outside LEVEL_BOUNDS [${b.min}, ${b.max}]`);
    }
  }
});

test('deploy.yml still rewrites the #build-stamp placeholder', () => {
  // The live stamp is the only proof a deploy landed (BACKLOG rule 2). It is produced
  // by a sed in deploy.yml; if either side of that pair drifts, the deploy succeeds and
  // the stamp silently stays on the old commit.
  const htmlPath = path.join(DIST, 'index.html');
  const html = fs.readFileSync(htmlPath, 'utf8');
  const stamps = html.match(/id="build-stamp"[^>]*>[^<]*</g) || [];
  assert.equal(stamps.length, 1, 'dist/index.html must carry exactly one #build-stamp element');
  assert.equal(stamps[0], 'id="build-stamp">Build · local dev<',
    'stamp placeholder drifted from the one deploy.yml rewrites');

  const wf = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
  const sedLine = wf.split('\n').map(l => l.trim())
    .find(l => l.startsWith('sed -i') && l.includes('build-stamp'));
  assert.ok(sedLine, 'deploy.yml must contain a one-line sed that stamps #build-stamp');

  // Run the workflow's own sed line against a scratch copy: prove it transforms the
  // shipped file instead of matching nothing.
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'fc-stamp-'));
  try {
    fs.mkdirSync(path.join(scratch, 'dist'));
    fs.copyFileSync(htmlPath, path.join(scratch, 'dist', 'index.html'));
    execFileSync('bash', ['-c', `set -euo pipefail\nSHA=deadbee\nSTAMP="2026-12-08 07:00 UTC"\n${sedLine}`], { cwd: scratch });
    const out = fs.readFileSync(path.join(scratch, 'dist', 'index.html'), 'utf8');
    assert.match(out, /id="build-stamp">Build · deadbee · 2026-12-08 07:00 UTC</,
      'deploy.yml sed did not stamp the build hash');
    assert.ok(!out.includes('Build · local dev'), 'placeholder survived the rewrite');
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
});

test('a collapse screen has exactly one primary, and the dock Undo is dead only where it lies', () => {
  // U2. Three parts, none visible in one screenshot:
  //  (1) no brass rule may style #undo-button while collapsed — the plaque's Retry is
  //      the single primary (`action-win`);
  //  (2) the rigid stack disables Undo while collapsed, because the snapshot restore
  //      loses the fallen discs and the round re-collapses;
  //  (3) the continuum checkpoint really does rewind a fracture (L14 e2e), so it keeps
  //      its own undimmed undo — the dock there is styled by `.is-continuum`.
  const css = fs.readFileSync(path.join(DIST, 'style.css'), 'utf8');
  assert.doesNotMatch(css, /\.is-collapsed[^{]*#undo-button/i,
    'no collapse rule may restyle #undo-button: Retry is the only primary');

  const app = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8');
  const syncFn = app.slice(app.indexOf('function syncUndoButton()'), app.indexOf('function pushStackUndo()'));
  assert.match(syncFn, /stackRound\?\.collapsed\)\s*&&\s*!undoRecoversCollapse\(\)/,
    'syncUndoButton must disable Undo on a collapse the restore cannot recover');
  assert.match(app, /function undoRecoversCollapse\(\)[\s\S]*?return currentPuzzle\?\.engine === 'continuum';/,
    'undoRecoversCollapse must be the continuum checkpoint, not a blanket yes');
  const undoFn = app.slice(app.indexOf('function undoStackMove()'), app.indexOf('function canPlaceInPuzzle()'));
  assert.match(undoFn, /stackRound\?\.collapsed && !undoRecoversCollapse\(\)/,
    'undoStackMove must refuse the same collapses (the Z key and every other caller)');

  const ui = fs.readFileSync(path.join(DIST, 'puzzle-ui.js'), 'utf8');
  const collapseBranch = ui.slice(ui.indexOf("if (kind === 'collapse') {"), ui.indexOf("} else if (kind === 'medal')"));
  assert.match(collapseBranch, /syncUndoButton\(\)/,
    "showStackAction('collapse') must sync the dock in the same frame");
  assert.match(collapseBranch, /makeBtn\('Retry', 'action-win'/,
    'the collapse plaque must mount Retry as the brass primary');
});

test('mutation self-test: static verifier catches all 3 historical P0 bug classes', () => {
  const known = new Set(['awardPuzzleMedal', 'savePuzzleProgress']);
  // Mutant 1: Jammed Silo typo `bankPuzzleMedal(tier)`
  const m1 = findUndefinedCalls('function check() { bankPuzzleMedal(tier); }', known);
  assert.equal(m1.length, 1);
  assert.equal(m1[0].name, 'bankPuzzleMedal');

  // Mutant 2: Lintel typo `savePuzzleRecords(x)`
  const m2 = findUndefinedCalls('function win() { savePuzzleRecords(1); savePuzzleMedal(2); }', known);
  assert.deepEqual(m2.map(x => x.name), ['savePuzzleRecords', 'savePuzzleMedal']);

  // Mutant 3: CSP-blocked inline style="..." in innerHTML
  const m3 = findInlineStyleViolations('el.innerHTML = `<i class="bar" style="height:${h}%"></i>`;', 'app.js');
  assert.equal(m3.length, 1);
});

test('a ?discs= URL cannot ask for a count the slider cannot express (D4r)', () => {
  const app = fs.readFileSync(path.join(DIST, 'app.js'), 'utf8');
  const decl = app.indexOf('const DISC_MIN = 40, DISC_MAX = 3000');
  const read = app.indexOf("query.get('discs')");
  assert.ok(decl > -1, 'app.js must declare DISC_MIN/DISC_MAX');
  assert.ok(read > -1, 'app.js must still read ?discs=');
  assert.ok(decl < read, 'DISC_MIN/DISC_MAX must be declared before the ?discs= clamp (else TDZ)');
  const clamp = app.slice(read, read + 260);
  assert.match(clamp, /Math\.min\(DISC_MAX/, 'the ?discs= clamp must use DISC_MAX');
  assert.match(clamp, /Math\.max\(DISC_MIN/, 'the ?discs= clamp must use DISC_MIN');
  assert.doesNotMatch(clamp, /\b10000\b/,
    'a literal 10000 lets the URL exceed the slider; the label then lies and the first nudge snaps');
});
