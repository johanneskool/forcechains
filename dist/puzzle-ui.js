/* Force Chains Puzzle UI: Unified Rigid PuzzleSession, Victory Action Bar, 16-Level Catalog & Stack Round. */
function nextRecommendedPuzzle() {
  if (!puzzleCatalog) return null;
  const order = typeof TREE_ORDER !== 'undefined' ? TREE_ORDER : puzzleCatalog.levels.map(l => l.id);
  const idx = currentPuzzle ? order.indexOf(currentPuzzle.id) : -1;
  if (idx >= 0 && idx + 1 < order.length) return puzzleCatalog.getLevel(order[idx + 1]);
  const firstUncleared = order.find(id => id !== currentPuzzle?.id && levelMedal(id) === 0);
  return firstUncleared ? puzzleCatalog.getLevel(firstUncleared) : null;
}

function estimatePercentileTop(hist, scoreVal, lowerIsBetter) {
  if (!hist?.counts?.length) return null;
  const counts = hist.counts;
  const total = counts.reduce((a, b) => a + b, 0);
  if (total < 3) return null;
  const span = Math.max(0.2, hist.max - hist.min);
  const myBucket = Math.max(0, Math.min(counts.length - 1, Math.floor(((scoreVal - hist.min) / span) * counts.length)));
  let strictlyBetter = 0;
  for (let i = 0; i < counts.length; i++) {
    if (lowerIsBetter ? i < myBucket : i > myBucket) strictlyBetter += counts[i];
  }
  const pct = Math.max(1, Math.min(99, Math.round(((strictlyBetter + counts[myBucket] * 0.35) / total) * 100)));
  return { pct, myBucket };
}

let stackCollapseNote = '';

// The live value of the current level's goal in its own unit — added disc
// height for height levels, pulls for the carving ones, clear span for the
// masonry ones — or null before the round has produced a number.
function liveGoalValue(level) {
  const type = level?.goal?.type;
  if (!type || typeof stackRound === 'undefined' || !stackRound) return null;
  if (type === 'height') {
    if (!(stackRound.diameter > 0) || !Number.isFinite(stackRound.start) || !Number.isFinite(stackRound.best)) return 0;
    return Math.max(0, Number(((stackRound.start - stackRound.best) / stackRound.diameter).toFixed(2)));
  }
  if (type === 'span') return Number.isFinite(stackRound.continuumScore) ? stackRound.continuumScore : null;
  return Number(stackRound.removed) || 0;
}

const TIER_NAMES = ['', 'Bronze', 'Silver', 'Gold'];
function tierValue(level, tier) {
  const g = level?.goal || {};
  return [null, g.bronze, g.silver, g.gold][tier];
}

// One tier in the level's own unit: "Bronze +0.6 discs", "Silver ≤4 pulls".
function tierTargetText(level, tier) {
  const g = level?.goal || {};
  const name = TIER_NAMES[tier] || '';
  const value = tierValue(level, tier);
  const n = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v);
  switch (g.type) {
    case 'height': return `${name} +${n(value)} discs`;
    case 'span': return `${name} ${n(value)} span`;
    case 'excavate': return `${name} ${value} removed`;
    case 'unclog': return `${name} \u2264${value} pulls`;
    case 'rescue': return tier === 1 ? `${name}: free the gold disc` : `${name} \u2264${value} pulls`;
    default: return '';
  }
}

// The Levels popover is the one place a player can read all three targets before
// banking any: the same three numbers and one unit word the rigid levels already
// carry, so the masonry ones cannot drift into a second formatter (app.js used to
// answer lintel/roman/wedge/cushion with prose instead of a ladder — U8).
const LADDER_TAILS = {
  // archScore (continuum-puzzles.js) counts removed centering blocks *plus*
  // seated crown loads, and only the bronze tier's blocks exist, so silver and
  // gold are that many blocks out plus one crown load each. A bare "removed"
  // tail would name a fifth support that is not on the board.
  roman: g => `\u2014 ${g.bronze} supports out, then a load per tier`
};
const LADDER_UNITS = { height: 'discs', span: 'span', unclog: 'pulls', excavate: 'removed' };

function goalLadderText(level) {
  const g = level?.goal;
  if (!g) return '';
  const n = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v);
  if (g.type === 'rescue') {
    // U10: bronze is the only tier on any level that is not a number (the 99
    // is a sentinel), so without the label a player scanning the ladder for
    // their first target found no row that called itself bronze. Only the name
    // changes; the harder silver/gold pulls stay as they were.
    return `Bronze: free the gold disc \u00b7 Silver \u2264${g.silver} \u00b7 Gold \u2264${g.gold} pulls`;
  }
  const triple = g.type === 'height'
    ? `Bronze +${n(g.bronze)} \u00b7 Silver +${n(g.silver)} \u00b7 Gold +${n(g.gold)}`
    : `Bronze ${n(g.bronze)} \u00b7 Silver ${n(g.silver)} \u00b7 Gold ${n(g.gold)}`;
  const tail = LADDER_TAILS[level.id];
  const unit = tail ? tail(g) : (LADDER_UNITS[g.type] || 'removed');
  return `${triple} ${unit}`;
}

function puzzleGoalTag(level) {
  return level ? goalLadderText(level) : '';
}

// The full triple belongs in the Levels popover (puzzleGoalTag); the line above
// the board names only the tier the player can still reach, so a failure is never
// shown next to a gold target.
function goalSentence(level, compact = false) {
  const value = liveGoalValue(level);
  const tier = value === null ? 0 : (puzzleCatalog?.medalFor(level, value) ?? 0);
  if (tier >= 3) return `${tierTargetText(level, 3)} \u2014 met.`;
  const target = tierTargetText(level, Math.max(1, Math.min(3, tier + 1)));
  if (!target) return '';
  return compact ? `${target}.` : `Next tier: ${target}.`;
}

// The two numbers a collapse needs, in the level's own unit: what the attempt
// reached ("+0.2 discs", "2.9 span", "3 removed") and what the next tier asks
// for ("+0.6 discs", "4 removed"). The plaque reads from here.
function goalGapParts(level, value) {
  const g = level?.goal || {};
  const n = v => (Number.isFinite(v) ? Math.round(v * 100) / 100 : v);
  const num = g.type === 'height' ? `+${n(value)}` : g.type === 'span' ? `${n(value)}` : `${Math.round(value)}`;
  const you = g.type === 'height' ? `${num} discs`
    : g.type === 'span' ? `${num} span`
    : g.type === 'rescue' || g.type === 'unclog' ? `${num} ${Math.round(value) === 1 ? 'pull' : 'pulls'}`
    : `${num} removed`;
  const tier = puzzleCatalog?.medalFor(level, value) ?? 0;
  // Past the top tier there is no next target to name. U9: the Soft Wedge tips
  // at 4.58 span against a gold of 3.5, and "gold is 3.5 span" told a player who
  // had already cleared it that the tier was still unmet. Say the tiers were
  // cleared instead — without the tier's name, because U1 keeps reward
  // vocabulary off a failure screen.
  if (tier >= 3) return { you, name: '', targetText: '', next: 0, cleared: true };
  const next = Math.max(1, Math.min(3, tier + 1));
  const target = tierValue(level, next);
  const name = (TIER_NAMES[next] || '').toLowerCase();
  let targetText;
  if (g.type === 'height') targetText = `+${n(target)} discs`;
  else if (g.type === 'rescue' && next === 1) targetText = 'free the gold disc';
  else if (g.type === 'unclog' || g.type === 'rescue') targetText = `\u2264${target} pulls`;
  else if (g.type === 'span') targetText = `${n(target)} span`;
  else targetText = `${target} removed`;
  return { you, name, targetText, next, cleared: false };
}

function levelInteraction(level, compact = false) {
  const pull = ['excavate', 'unclog', 'rescue'].includes(level?.goal?.type);
  if (compact) return pull ? 'Tap to pull discs.' : 'Drag discs from the rack.';
  return pull ? 'Tap a disc to pull it out; the pile must not collapse.' : 'Drag a disc out of the rack and place it on the pile.';
}

// Which levels have already shown their interaction line. The dock verb differs
// per level type (drag vs pull), so it is worth one line on a level's first
// visit and noise after that: the owner's L1 read "Drag dark unloaded discs onto
// the top. Bronze +0.6 discs. Drag discs from the rack." — one instruction twice.
// Storage is untrusted: the array is capped at 64 ids, every id is re-checked
// before it can be used, and a bad or oversized blob is treated as "nothing seen".
const LEVEL_VISITS_KEY = 'force-chains-levels-visited';
const LEVEL_VISITS_MAX = 64;

function readLevelVisits() {
  let raw;
  try { raw = localStorage.getItem(LEVEL_VISITS_KEY); } catch { return []; }
  if (typeof raw !== 'string' || raw.length > 2048) return [];
  let data;
  try { data = JSON.parse(raw); } catch { return []; }
  const list = Array.isArray(data) ? data : (Array.isArray(data?.levels) ? data.levels : null);
  if (!list) return [];
  const seen = list.filter(id => typeof id === 'string' && /^[a-z0-9-]{1,24}$/.test(id)).slice(-LEVEL_VISITS_MAX);
  // Rewrite the bounded form when the stored blob was anything else, so junk
  // does not survive a visit that never re-records the level.
  if (JSON.stringify(seen) !== raw) {
    try { localStorage.setItem(LEVEL_VISITS_KEY, JSON.stringify(seen)); } catch { /* storage is optional */ }
  }
  return seen;
}

function noteLevelVisited(level) {
  const id = level?.id;
  if (typeof id !== 'string' || !/^[a-z0-9-]{1,24}$/.test(id)) return;
  const seen = readLevelVisits();
  const next = seen.includes(id) ? seen : seen.concat(id).slice(-LEVEL_VISITS_MAX);
  try { localStorage.setItem(LEVEL_VISITS_KEY, JSON.stringify(next)); } catch { /* storage is optional */ }
}

function interactionHintDue(level) {
  return Boolean(level?.id) && !readLevelVisits().includes(level.id);
}

// Copy stop list for the "does the prompt add anything" check: function words
// and the verbs every level already carries in its goal or interaction line.
const COPY_STOP = new Set(('a an the to of on onto into it its and or for from with in at is are be been ' +
  'you your this that these those then than while as by so if no not up down over under out off all any ' +
  'some one more most less until when after before only just still again also there their them').split(' '));

function copyWords(text) {
  const words = String(text || '').toLowerCase().replace(/[^a-z0-9+\u2264\s-]/g, ' ').split(/\s+/);
  const out = [];
  for (const word of words) {
    if (!word) continue;
    const w = word.replace(/-+$/, '');
    if (w.length < 3 || COPY_STOP.has(w)) continue;
    out.push(w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
  }
  return out;
}

// A prompt earns its line only when it carries a word the goal sentence and the
// interaction line do not. Compared against both the compact and the full form
// of the level's own copy, since either can be the one on screen. Deliberately
// lexical and conservative: an unmatched word keeps the prompt, so the rule can
// only drop a literal restatement.
function promptAddsSomething(level, compact = false) {
  if (!level?.prompt) return false;
  const own = [goalSentence(level, compact), goalSentence(level, !compact), levelInteraction(level, true), levelInteraction(level, false)];
  const rest = new Set(copyWords(own.join(' ')));
  return copyWords(level.prompt).some(word => !rest.has(word));
}

// A collapse states two numbers: what broke (how far the attempt went past the
// limit) and how far it still was from the next tier. Naming the target alone
// ("bronze needs +0.6") told the player only what the goal line already said.
function collapseNoteText(reason, level, ctx = {}) {
  const why = reason === 'bridge_lost' ? 'the bridge gave way'
    : reason === 'impact' ? 'the last disc hit too hard'
    : reason === 'keystone' ? 'a keystone was pulled'
    : reason === 'arch_buckle' ? 'the arch buckled'
    : reason === 'cantilever_tip' ? 'the slab tipped off the edge'
    : reason === 'notch_tension' ? 'the beam tore at the notch'
    : reason === 'hogging_tension' ? 'the beam split over the support'
    : reason === 'overload' ? 'the load crushed the pile'
    : reason === 'drop' ? 'too many discs fell'
    : 'the pile gave way';
  let broke = why;
  if (Number.isFinite(ctx.dropped) && Number.isFinite(ctx.limit)) {
    const fell = `${ctx.dropped} disc${ctx.dropped === 1 ? '' : 's'} fell (${ctx.limit} is the limit)`;
    // "too many discs fell" plus the count would say it twice.
    broke = reason === 'drop' ? fell : `${why} \u2014 ${fell}`;
  }
  const value = liveGoalValue(level);
  const p = value === null ? null : goalGapParts(level, value);
  let gap = '';
  if (p) {
    gap = p.cleared
      ? ` You were ${p.you}; every tier was already cleared.`
      : (p.next === 1 && level?.goal?.type === 'rescue')
        ? ` Bronze: ${p.targetText}.`
        : ` You were ${p.you}; ${p.name} is ${p.targetText}.`;
  }
  return `Collapsed: ${broke}.${gap}`;
}

function renderLevelGoal() {
  const el = document.getElementById('level-goal');
  if (!el) return;
  if (!stackGame || !currentPuzzle) { el.hidden = true; return; }
  const compact = innerWidth <= 480;
  const failed = Boolean(stackRound?.collapsed);
  const parts = [];
  // Prompt only when it carries information the goal and the verb do not.
  if (currentPuzzle.prompt && promptAddsSomething(currentPuzzle, compact)) parts.push(currentPuzzle.prompt);
  let due = false;
  // On a collapse the plaque below the board owns both numbers (what broke and
  // how far the next tier was), so this line keeps only the prompt instead of
  // repeating the gap one row above it.
  if (!failed) {
    const goal = goalSentence(currentPuzzle, compact);
    if (goal) parts.push(goal);
    // The dock verb is worth saying once per level, not on every retry.
    due = interactionHintDue(currentPuzzle);
    if (due) parts.push(levelInteraction(currentPuzzle, compact));
  }
  const text = parts.join(' ').replace(/\s+/g, ' ').trim();
  if (el.textContent !== text) el.textContent = text;
  el.hidden = false;
  // Record the visit only once the line is actually on screen, so a level that
  // never rendered its hint does not lose it.
  if (due) noteLevelVisited(currentPuzzle);
}

function showStackAction(kind) {
  if (!stackAction) return;
  if (!kind) { stackAction.hidden = true; stackAction.replaceChildren(); return; }
  stackAction.hidden = false;
  // The line above the board follows the bar: a collapse shows the gap, a medal
  // shows the tier that was met.
  if (kind === 'collapse' || kind === 'medal') renderLevelGoal();
  const makeBtn = (label, cls, fn) => Object.assign(document.createElement('button'), {
    type: 'button', className: cls, textContent: label, onclick: fn
  });
  const makeMedalBadge = (tier, suffix = '') => {
    const key = puzzleCatalog?.MEDAL_KEYS[tier] || 'bronze';
    const name = puzzleCatalog?.MEDAL_NAMES[tier] || 'Bronze';
    const span = document.createElement('span');
    span.className = `action-medal medal-${key}`;
    const dot = document.createElement('i');
    dot.className = `medal-dot medal-${key}`;
    dot.setAttribute('aria-hidden', 'true');
    span.append(dot, document.createTextNode(suffix ? `${name} · ${suffix}` : name));
    return span;
  };
  const next = nextRecommendedPuzzle();
  const hasNext = next && next.id !== currentPuzzle?.id;
  const compact = innerWidth <= 640;
  const nextLabel = hasNext ? (compact ? 'Next →' : `Next: ${next.title} →`) : '';
  if (kind === 'collapse') {
    stage.classList.add('is-collapsed');
    // Exactly one primary on a failure screen: Retry carries the brass on both
    // engines. The rigid stack disables the dock Undo here (its snapshot restore
    // loses the fallen discs, so it re-collapses); the continuum dock stays enabled
    // because its checkpoint undo really rewinds, but it wears the plain dock
    // styling, so there is never a second brass control.
    if (typeof syncUndoButton === 'function') syncUndoButton();
    // A collapse is a failure: say why, and offer the thing the player actually
    // wants next — another attempt. A medal badge or a "Next level" button here
    // reads as if the collapse earned something and as a nudge to skip the level.
    const note = document.createElement('span');
    note.className = 'action-note';
    note.textContent = stackCollapseNote || 'The pile gave way.';
    const retry = makeBtn('Retry', 'action-win', () => reset());
    const levels = makeBtn('Levels', 'action-secondary', () => levelsButton?.click());
    stackAction.replaceChildren(note, retry, levels);
    stackAction.hidden = false;
  } else if (kind === 'medal') {
    stage.classList.remove('is-collapsed');
    const tier = puzzleSession?.medal || stackRound?.medal || 1;
    const gr = currentPuzzle ? globalRecords[currentPuzzle.id] : null;
    const hasCommunity = Boolean(gr && gr.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS && gr.worldBest !== undefined);
    const scoreVal = currentPuzzle.goal.type === 'span'
      ? (puzzleSession?.bestScore || puzzleRecords[currentPuzzle.id] || 0)
      : (puzzleSession?.bestScore ?? puzzleSession?.score ?? stackRound?.removed ?? 0);
    const lower = currentPuzzle.goal.type === 'rescue' || currentPuzzle.goal.type === 'unclog';
    const isFloat = currentPuzzle.goal.type === 'height' || currentPuzzle.goal.type === 'span';
    const beatWr = hasCommunity
      ? (lower ? scoreVal <= gr.worldBest : scoreVal >= gr.worldBest - (isFloat ? 0.03 : 0))
      : false;
    let rankSuffix = '';
    if (hasCommunity) {
      const beatP90 = gr.p90 !== undefined && (lower ? scoreVal <= gr.p90 : scoreVal >= gr.p90);
      const beatP50 = gr.p50 !== undefined && (lower ? scoreVal <= gr.p50 : scoreVal >= gr.p50);
      const est = estimatePercentileTop(gr.histogram, scoreVal, lower);
      rankSuffix = beatWr ? '★ WR'
        : (est && est.pct <= 50) ? `Top ${est.pct}%`
        : beatP90 ? 'Top 10%'
        : beatP50 ? 'Top 50%'
        : '';
    }
    const scoreUnits = currentPuzzle.goal.type === 'height' ? ' discs' : '';
    const scoreLabel = currentPuzzle.goal.type === 'height' ? `+${puzzleCatalog.scoreText(scoreVal)}`
      : currentPuzzle.goal.type === 'span' ? formatSpanHuman(currentPuzzle, scoreVal)
      : currentPuzzle.goal.type === 'unclog' ? `${Math.round(scoreVal)} ${Math.round(scoreVal) === 1 ? 'pull' : 'pulls'}`
      : currentPuzzle.goal.type === 'excavate' ? `${Math.round(scoreVal)} removed`
      : `${Math.round(puzzleSession?.moveCount || 0)} moves`;
    const items = [makeMedalBadge(tier, [scoreLabel, rankSuffix].filter(Boolean).join(' \u00b7 '))];
    // U5: below gold the win screen owes the player the thing the game is actually
    // about — another attempt at the next tier. Replay sits first among the
    // actions and carries the brass while a tier is still open, so "Next" reads
    // as the option instead of the instruction. At gold nothing is left to earn
    // on this level and Next keeps the primary; on the last level there is no
    // Next at all, and before this the bar had offered no action but Share.
    const canReplay = tier < 3 && Boolean(currentPuzzle);
    if (canReplay) items.push(makeBtn('Replay', 'action-win', () => reset()));
    if (hasCommunity && gr?.wrSilhouette?.length) {
      items.push(makeBtn(showWrGhost ? 'Hide Ghost' : 'WR Ghost', 'action-secondary', () => {
        showWrGhost = !showWrGhost;
        telemetry?.track('signal', { level: currentPuzzle?.id || 'vault', action: 'wr_ghost', meta: { wrGhost: showWrGhost } });
        showStackAction('medal');
        requestFrame();
      }));
    }
    const shareBtn = makeBtn('Share', 'action-secondary', async () => {
      const moveCount = puzzleSession?.moveCount || 0;
      const shareText = buildShareArtifact(currentPuzzle, tier, scoreVal, moveCount);
      const urlMatch = shareText.match(/https?:\/\/\S+/);
      const estShare = hasCommunity && gr?.histogram ? estimatePercentileTop(gr.histogram, scoreVal, lower) : null;
      const shareRank = beatWr ? 'World Record'
        : (hasCommunity && estShare && estShare.pct <= 25) ? `Top ${estShare.pct}%`
        : '';
      if (typeof forceShareCard === 'undefined') {
        try { await loadScript('share-card.js'); } catch { /* Fall through to text copy. */ }
      }
      if (typeof forceShareCard !== 'undefined') {
        try {
          if (typeof prepareShareCanvases === 'function') prepareShareCanvases();
          const res = await forceShareCard.shareOrDownloadArch({
            boardCanvas: board,
            opticalCanvas: opticalLayer.hidden ? null : opticalLayer,
            gpuScene: Boolean(gpuScene),
            title: currentPuzzle.title,
            medalName: puzzleCatalog?.MEDAL_NAMES[tier] || 'Bronze',
            medalKey: puzzleCatalog?.MEDAL_KEYS[tier] || 'bronze',
            scoreLabel: scoreLabel + scoreUnits,
            rankLabel: shareRank,
            streakText: currentPuzzle.id?.startsWith('daily-') && dailyStreak.count > 0 ? `${dailyStreak.count}d streak` : '',
            shareText,
            shareUrl: urlMatch ? urlMatch[0] : location.href
          });
          shareBtn.textContent = res?.method === 'download' ? 'Saved ✓' : 'Shared ✓';
          setTimeout(() => { shareBtn.textContent = 'Share'; }, 2000);
          return;
        } catch { /* Fall through to text copy. */ }
      }
      navigator.clipboard?.writeText(shareText).then(() => {
        shareBtn.textContent = 'Copied ✓';
        setTimeout(() => { shareBtn.textContent = 'Share'; }, 1800);
      }).catch(() => {
        showTransientHelp('Challenge link ready in address bar.');
      });
    });
    items.push(shareBtn);
    if (hasNext) items.push(makeBtn(nextLabel, canReplay ? 'action-secondary' : 'action-win', () => selectPuzzle(next.id)));
    stackAction.replaceChildren(...items);
  }
}

function renderLevelsTree() {
  if (!stackGame || !puzzleCatalog || !levelsTree) return;
  if (levelsButton && currentPuzzle) {
    levelsButton.hidden = false;
    const m = levelMedal(currentPuzzle.id);
    const pips = [1, 2, 3].map(t => `<i class="lvl-pip pip-${t}${m >= t ? ' earned' : ''}" aria-hidden="true"></i>`).join('');
    const num = puzzleDisplayNum(currentPuzzle);
    levelsButton.innerHTML = `<span class="lvl-title">${num ? `${num}. ` : ''}${currentPuzzle.title}</span><span class="lvl-pips" aria-label="${m} of 3 medals">${pips}</span><svg class="lvl-caret" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>`;
  }
  const visibleIds = typeof TREE_ORDER !== 'undefined' ? TREE_ORDER : (puzzleCatalog.levels || []).map(l => l.id);
  const visibleLevels = visibleIds.map(id => puzzleCatalog.getLevel(id)).filter(Boolean);
  const totalMedals = visibleLevels.reduce((sum, lv) => sum + levelMedal(lv.id), 0);
  const maxMedals = Math.max(1, visibleLevels.length * 3);
  const medalFill = document.querySelector('#levels-medal-fill');
  if (medalFill) medalFill.style.width = `${Math.round((totalMedals / maxMedals) * 100)}%`;
  if (levelsProgress) {
    levelsProgress.textContent = `${medalSummaryText()} · ${totalMedals} of ${maxMedals} medals`;
    levelsProgress.title = 'WR is the world record for that level, from everyone who cleared it.';
    // A tooltip is not a legend on a phone; keep the words on the page.
    if (!levelsProgress.parentElement.querySelector('.levels-legend')) {
      const legend = document.createElement('p');
      legend.className = 'levels-legend';
      legend.textContent = 'WR = world record, from everyone who cleared that level.';
      levelsProgress.after(legend);
    }
    // The ladder has an end. Say it once the last rung is cleared, instead of leaving
    // a full board and no next move.
    const total = menuLevels().length;
    const done = clearedCount();
    const existing = levelsProgress.parentElement.querySelector('.levels-complete');
    if (done >= total && !existing) {
      const doneLine = document.createElement('p');
      doneLine.className = 'levels-complete';
      doneLine.textContent = 'Every rung cleared. The records are the game now.';
      levelsProgress.after(doneLine);
    } else if (done < total && existing) {
      existing.remove();
    }
  }
  const makeNode = id => {
    const lv = puzzleCatalog.getLevel(id);
    const m = levelMedal(id);
    const active = currentPuzzle?.id === id;
    const parentsOk = !lv.parents.length || lv.parents.some(p => levelMedal(p) >= 1);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'level-node' + (active ? ' active' : '') + (m ? ` cleared medal-${m}` : '') + (parentsOk && !m ? ' recommended' : '');
    btn.dataset.level = id;
    btn.dataset.pmRole = 'card';
    const key = puzzleCatalog.MEDAL_KEYS[m];
    const name = puzzleCatalog.MEDAL_NAMES[m];
    const badge = m
      ? `<span class="medal-pill medal-${key}"><i class="medal-dot medal-${key}" aria-hidden="true"></i>${name}</span>`
      : (active ? '<span class="active-dot" aria-hidden="true">●</span>' : '');
    const gr = globalRecords[id];
    const wrTag = gr?.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS && gr?.worldBest !== undefined ? ` <span class="node-wr">· WR ${formatGlobalScore(lv, gr.worldBest)}</span>` : '';
    btn.innerHTML = `<span class="node-num">${puzzleDisplayNum(lv)}</span>` +
      `<span class="node-meta"><span class="node-name">${lv.title}</span><span class="node-goal">${puzzleGoalTag(lv)}${wrTag}</span></span>` +
      `<span class="node-badge">${badge}</span>`;
    btn.onclick = () => selectPuzzle(id);
    return btn;
  };
  const makeDailyNode = rootCleared => {
    if (typeof forceDailyPuzzles === 'undefined') return null;
    const daily = forceDailyPuzzles.getDailyPuzzle();
    const dm = levelMedal(daily.id);
    const active = currentPuzzle?.id === daily.id;
    const dBtn = document.createElement('button');
    dBtn.type = 'button';
    dBtn.dataset.pmRole = 'card';
    dBtn.className = 'level-node daily-node' + (active ? ' active' : '') + (dm ? ` cleared medal-${dm}` : '') + (!rootCleared ? ' daily-secondary' : '');
    const key = puzzleCatalog.MEDAL_KEYS[dm];
    const name = puzzleCatalog.MEDAL_NAMES[dm];
    const streakTxt = dailyStreak.count > 0 ? ` · ${dailyStreak.count}d streak` : '';
    const countdown = dm ? ` · ${formatNextDailyCountdown()}` : '';
    const dGr = globalRecords[daily.id];
    const dWr = dGr?.clears >= forcePuzzles.WORLD_RECORD_MIN_CLEARS && dGr?.worldBest !== undefined ? ` <span class="node-wr">· WR ${formatGlobalScore(daily, dGr.worldBest)}</span>` : '';
    const badge = dm ? `<span class="medal-pill medal-${key}"><i class="medal-dot medal-${key}" aria-hidden="true"></i>${name}</span>` : '<span class="daily-pill">DAILY</span>';
    dBtn.innerHTML = `<span class="node-num">★</span>` +
      `<span class="node-meta"><span class="node-name">${daily.title} (${daily.dateLabel}${streakTxt})</span><span class="node-goal">${puzzleGoalTag(daily)}${countdown}${dWr}</span></span>` +
      `<span class="node-badge">${badge}</span>`;
    dBtn.onclick = () => selectPuzzle(daily.id);
    return dBtn;
  };
  const clearedTotal = clearedCount();
  const rootCleared = clearedTotal > 0;
  // The Daily Arch can be an excavate or rescue day, so it is parked with the
  // other mechanisms until the height loop is the only thing on offer.
  const DAILY_IN_MENU = false;
  const dailyBtn = DAILY_IN_MENU ? makeDailyNode(rootCleared) : null;
  const listGrid = document.createElement('div');
  listGrid.className = 'levels-list-grid';
  const order = typeof TREE_ORDER !== 'undefined' ? TREE_ORDER : allLevels.map(l => l.id);
  if (currentPuzzle && !order.includes(currentPuzzle.id)) {
    const parked = document.createElement('div');
    parked.className = 'levels-parked';
    parked.innerHTML = `<span>${currentPuzzle.title} is parked while the game is just about building higher.</span>`;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'sheet-action';
    back.textContent = 'Back to the game';
    back.onclick = () => selectPuzzle(order[0]);
    parked.append(back);
    listGrid.append(parked);
  }
  for (const id of order) listGrid.append(makeNode(id));
  if (dailyBtn) {
    const dailyRow = document.createElement('div');
    dailyRow.className = 'levels-daily-row' + (clearedTotal === 0 ? ' is-below' : '');
    dailyRow.append(dailyBtn);
    if (clearedTotal === 0) levelsTree.replaceChildren(listGrid, dailyRow);
    else levelsTree.replaceChildren(dailyRow, listGrid);
  } else {
    levelsTree.replaceChildren(listGrid);
  }
}

function selectPuzzle(id) {
  // If the leaderboard was down when the page loaded, one level change is a
  // fair moment to look again (the retry itself is rate-limited in app.js).
  if (typeof retryRecordsIfStale === 'function') retryRecordsIfStale();
  if (!puzzleCatalog) return;
  if (currentPuzzle && stackRound) {
    telemetry?.track('level_switch', {
      level: currentPuzzle.id,
      attempt: puzzleAttemptCount.get(currentPuzzle.id) || 1,
      moves: puzzleSession?.moveCount || (stackRound.removed + stackRound.placed),
      durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0
    });
  }
  if (currentPuzzle && stackLiftedThisRun.size) {
    stackPrevLiftedByLevel.set(currentPuzzle.id, new Set(stackLiftedThisRun));
  }
  stackLiftedThisRun = new Set();
  stackMoveSeq = [];
  currentPuzzle = puzzleCatalog.getLevel(id);
  const url = new URL(location.href);
  if (isPuzzlesHost) url.searchParams.delete('stack');
  else url.searchParams.set('stack', '1');
  if (currentPuzzle.id === 'vault') url.searchParams.delete('level');
  else url.searchParams.set('level', currentPuzzle.id);
  history.replaceState(null, '', url);
  levelsMenu?.hidePopover?.();
  reset();
}

// If the worker refuses, put the disc where the game always used to put it rather
// than leaving the hand full and the board unchanged with no explanation.
function retryAsSeat(point, item) {
  if (!point || !item) return false;
  const disk = experiment.placeOnStack?.(point.x, point.y, item.radius, item.density);
  return Boolean(disk);
}

function finishStackPlacement(accepted) {
  stackPlacing = false;
  const undoPushed = stackUndoPushedForPlace;
  stackUndoPushedForPlace = false;
  const pending = stackPendingPlace;
  stackPendingPlace = null;
  if (accepted) {
    if (pending) stackMoveSeq.push(pending);
    stackHand.shift();
    if (stackRound) stackRound.placed++;
    // Placement rows are no longer sent: moves are counted on the level's collapse/medal event.
    stackScorePending = true;
    setStackHelp('');
    if (typeof updateWrLine === 'function') updateWrLine();
    audio?.clink(.26);
  } else {
    if (undoPushed) {
      stackUndoHistory.pop();
      experiment.popStackUndo?.();
    }
    const item = stackHand[0];
    const seated = item && retryAsSeat(stackLastPlaced, item);
    if (seated) {
      stackHand.shift();
      if (stackRound) stackRound.placed++;
      stackScorePending = true;
      showTransientHelp('No room there — the disc went on top instead.');
    } else {
      showTransientHelp('Drag or tap open space above the pile.');
    }
  }
  syncUndoButton();
  requestFrame();
}

function awardPuzzleMedal(tier) {
  if (!stackRound || !currentPuzzle || tier <= stackRound.medal) return;
  stackRound.medal = tier;
  stackRound.cleared = true;
  if (tier > levelMedal(currentPuzzle.id)) {
    puzzleMedals[currentPuzzle.id] = tier;
    savePuzzleProgress();
  }
  if (currentPuzzle.isDaily && currentPuzzle.dateLabel) recordDailyWin(currentPuzzle.dateLabel);
  stackMedalSweep = { tier, start: performance.now() };
  const scoreVal = currentPuzzle.goal.type === 'height'
    ? Number(Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter).toFixed(2))
    : stackRound.removed;
  const isWr = checkWorldRecord(currentPuzzle, scoreVal);
  telemetry?.track('medal', {
    level: currentPuzzle.id,
    attempt: puzzleAttemptCount.get(currentPuzzle.id) || 1,
    tier,
    score: scoreVal,
    moves: stackRound.removed + stackRound.placed,
    // Unknown is null, not zero: the reader treats a positive short duration as a cheat but
    // a zero as "no information", and 0 used to be what we sent when we simply did not know.
    durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : null,
    silhouette: captureArchSilhouette()
  });
  renderLevelsTree();
  audio?.chime?.(isWr ? 4 : tier);
  vibrate(tier >= 3 ? 18 : 12);
  setStackHelp('');
  showStackAction('medal');
  requestFrame();
}

function updateStackRound() {
  archGate = experiment.stackGate;
  archGate2 = experiment.stackGate2 ?? null;
  if (!archGate) return;
  floorOpenedAt = -Infinity;
  if (stackRound?.collapsed) return;
  let top = chamber.floor;
  let count = 0, diameterSum = 0;
  for (const disk of experiment.disks) {
    if (disk.hidden || disk.pinned) continue;
    top = Math.min(top, disk.body.getPosition().y - disk.radius);
    diameterSum += disk.radius * 2;
    count++;
  }
  if (!stackRound) {
    if (!count) return;
    const diam = currentPuzzle?.layout.scoreDiameter ?? (diameterSum / count);
    stackRound = {
      start: top, best: top, diameter: diam, initial: count,
      initialTargetLoad: measureRescueTargetLoad() || 100,
      removed: 0, placed: 0, targetRescued: false, collapsed: false, cleared: false, medal: 0
    };
    setStackHelp(friendChallengeText());
    renderLevelsTree();
    requestFrame();
    return;
  }
  if (stackPlacing || stackRestoring) return;
  const isExcavate = currentPuzzle?.goal.type === 'excavate';
  const isUnclog = currentPuzzle?.goal.type === 'unclog';
  const removedByPlayer = (isExcavate || isUnclog) ? stackRound.removed : (stackHand.length + (stackRound.discarded || 0));
  const dropped = stackRound.initial - (count + removedByPlayer);
  if (isUnclog) {
    const minDrops = currentPuzzle.goal.minDrops || 8;
    if (dropped >= minDrops && !stackRound.cleared) {
      const tier = puzzleCatalog.medalFor(currentPuzzle, stackRound.removed);
      if (tier > 0) awardPuzzleMedal(tier);
      return;
    }
    if (!simulationMoving() && stackRound.removed >= currentPuzzle.goal.bronze && dropped < minDrops && !stackRound.cleared) {
      stackRound.collapsed = true;
      audio?.collapse?.();
      if (stackLastRemoved) stackCollapseMark = { ...stackLastRemoved, time: performance.now() };
      setStackHelp('');
      stackCollapseNote = `Jam: ${dropped} of ${minDrops} discs fell, so the gap never flushed after ${stackRound.removed} pulls.`;
      showStackAction('collapse');
      requestFrame();
    }
    return;
  }
  const maxAllowedDrop = isExcavate ? 1 : Math.max(3, Math.ceil(stackRound.initial * .05));
  const settled = !simulationMoving();
  let bridgeLostReason = null;
  if (isExcavate && settled && stackRound.removed > 0) {
    if (currentPuzzle.layout.lockedVise) {
      let stressed = 0;
      for (const d of experiment.disks) {
        if (!d.hidden && experiment.loadCounts[d.slot] > 0) stressed++;
      }
      if (count < 2 || stressed < 2) bridgeLostReason = 'Force chain broken — keep a bridge spanning wall to wall!';
    } else if (archGate) {
      let overGap = 0;
      for (const d of experiment.disks) {
        if (d.hidden) continue;
        const px = d.body.getPosition().x;
        if (px > archGate[0] && px < archGate[1]) overGap++;
      }
      if (overGap < 1) bridgeLostReason = 'Bridge demolished — keep an arch spanning the gap!';
    }
  }
  if (dropped >= maxAllowedDrop || bridgeLostReason) {
    stackRound.collapsed = true;
    audio?.collapse?.();
    vibrate(24);
    const recentPlace = stackLastPlaced && (!stackLastRemoved || stackLastPlaced.time >= stackLastRemoved.time)
      && performance.now() - stackLastPlaced.time < 4500;
    if (bridgeLostReason) {
      if (stackLastRemoved) stackCollapseMark = { ...stackLastRemoved, time: performance.now() };
    } else if (recentPlace) {
      stackCollapseMark = { x: stackLastPlaced.x, y: stackLastPlaced.y, radius: stackLastPlaced.radius, wasKeystone: false, time: performance.now() };
    } else if (stackLastRemoved) {
      stackCollapseMark = { ...stackLastRemoved, time: performance.now() };
    }
    setStackHelp('');
    const collapseReason = bridgeLostReason ? 'bridge_lost'
      : recentPlace ? 'impact'
      : stackLastRemoved?.wasKeystone ? 'keystone'
      : dropped >= maxAllowedDrop ? 'drop' : 'other';
    stackCollapseNote = collapseNoteText(collapseReason, currentPuzzle, { dropped, limit: maxAllowedDrop });
    showStackAction('collapse');
    const scoreVal = currentPuzzle?.goal.type === 'height'
      ? Number(Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter).toFixed(2))
      : stackRound.removed;
    telemetry?.track('collapse', {
      level: currentPuzzle?.id || 'vault',
      attempt: puzzleAttemptCount.get(currentPuzzle?.id || 'vault') || 1,
      reason: collapseReason,
      dropped,
      score: scoreVal,
      moves: stackRound.removed + stackRound.placed,
      durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
      ...(stackMoveSeq.length ? { meta: { seq: stackMoveSeq.slice(0, 40) } } : {})
    });
    requestFrame();
    return;
  }
  if (settled && currentPuzzle) {
    const g = currentPuzzle.goal;
    if (g.type === 'excavate' && stackRound.removed > 0) {
      const id = currentPuzzle.id;
      const isNewRec = stackRound.removed > currentPuzzleRecord();
      if (isNewRec) {
        puzzleRecords[id] = stackRound.removed;
        savePuzzleProgress();
      }
      const tier = puzzleCatalog.medalFor(currentPuzzle, stackRound.removed);
      if (tier > stackRound.medal) {
        awardPuzzleMedal(tier);
      } else if (isNewRec && stackRound.medal >= 3) {
        const isWr = checkWorldRecord(currentPuzzle, stackRound.removed);
        telemetry?.track('record', {
          level: id,
          attempt: puzzleAttemptCount.get(id) || 1,
          score: stackRound.removed,
          moves: stackRound.removed,
          durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
          silhouette: captureArchSilhouette()
        });
        audio?.chime?.(isWr ? 4 : 3);
        requestFrame();
      }
    } else if (g.type === 'rescue' && stackRound.targetRescued && !stackRound.medal) {
      const tier = puzzleCatalog.medalFor(currentPuzzle, stackRound.removed);
      awardPuzzleMedal(tier || 1);
    }
  }
  if (settled && (stackScorePending || (stackRound.placed > 0 && top < stackRound.best - .02))) {
    const wasPending = stackScorePending;
    stackScorePending = false;
    const delta = (stackRound.start - top) / stackRound.diameter;
    if (top < stackRound.best - .02 && (!currentPuzzle || currentPuzzle.goal.type === 'height')) {
      stackRound.best = top;
      const id = currentPuzzle?.id || 'vault';
      const isRecord = delta > currentPuzzleRecord() + .05;
      if (isRecord) {
        puzzleRecords[id] = Number(delta.toFixed(2));
        savePuzzleProgress();
      }
      const tier = currentPuzzle?.goal.type === 'height' ? puzzleCatalog.medalFor(currentPuzzle, delta) : 0;
      if (tier > stackRound.medal) {
        awardPuzzleMedal(tier);
      } else {
        const isWr = isRecord && stackRound.medal >= 3 && checkWorldRecord(currentPuzzle, delta);
        if (isRecord && stackRound.medal >= 1) {
          telemetry?.track('record', {
            level: id,
            attempt: puzzleAttemptCount.get(id) || 1,
            score: Number(delta.toFixed(2)),
            moves: stackRound.removed + stackRound.placed,
            durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
            silhouette: captureArchSilhouette()
          });
        }
        setStackHelp('');
        audio?.chime?.(isWr ? 4 : isRecord ? 3 : 1);
        requestFrame();
      }
    } else if (wasPending) {
      setStackHelp(friendChallengeText());
    }
  }
}

// Dropping onto the heap should still seat the disc on the surface — that is the
// gesture players already learned — while a drop anywhere else lands where the
// hand is. Free placement everywhere made tower building worse: a disc released
// above the apex rolled off instead of seating.
// Dropping from height is the mechanic: the disc is released where the hand is and
// falls under gravity, so it arrives with momentum. The old assist seated it on the
// surface instead, which killed the fall. ?seat=1 brings the assist back for anyone
// who wants the gentle version.
const SEAT_ASSIST = (() => {
  try { return new URLSearchParams(location.search).get('seat') === '1'; } catch { return false; }
})();

// Placement grace: 'axis' (default) only slides sideways, so a disc released at a
// chosen height keeps that height and can still find a horizontal slot; 'nearest'
// searches everywhere within the reach and will also move vertically; 'cradle' only
// accepts a spot that two things will hold. See the comparison in BACKLOG.
const GRACE_MODE = (() => {
  try {
    const m = new URLSearchParams(location.search).get('grace');
    return m === 'nearest' || m === 'cradle' ? m : 'axis';
  } catch { return 'axis'; }
})();

// Is the release point close enough to the surface at this x that the disc should
// seat on it? The old test used the pile's bounding box, which on wall-to-wall
// levels covers the whole chamber — every drop counted as "over the pile" and the
// free placement never happened.
function overPileAt(disks, x, y, r) {
  let surface = Infinity;
  for (const d of disks || []) {
    if (d.hidden || d.pinned) continue;
    const p = d.body.getPosition();
    if (Math.abs(p.x - x) > d.radius + r * .7) continue;
    surface = Math.min(surface, p.y - d.radius);
  }
  if (!Number.isFinite(surface)) return false;
  return y > surface - r * 1.1 && y < surface + r * 2.2;
}

function overPile(x, y, r) {
  const discs = (typeof experiment !== 'undefined' && experiment?.disks) || [];
  return overPileAt(discs, x, y, r);
}


// Where is the finger, relative to the surface of whatever is under it? Three zones:
//   above the band  -> drop:   the disc falls and arrives with momentum (the fun part)
//   on the band     -> seat:   your finger is on the pile, so it goes on top
//   inside the pile -> pocket: you are aiming into a gap, so the grace may slide it in
function surfaceUnder(disks, x, r) {
  let surface = Infinity;
  for (const d of disks || []) {
    if (d.hidden || d.pinned) continue;
    const p = d.body.getPosition();
    if (Math.abs(p.x - x) > d.radius + r * .7) continue;
    surface = Math.min(surface, p.y - d.radius);
  }
  return surface;
}

function placementPlan(disks, x, y, r) {
  const surface = surfaceUnder(disks, x, r);
  if (!Number.isFinite(surface)) return { mode: 'drop', reach: r * .35 };
  if (y < surface - r * 1.1) return { mode: 'drop', reach: r * .35 };
  if (y <= surface + r * .7) return { mode: 'seat', reach: r * .35 };
  return { mode: 'pocket', reach: r * .6 };
}

function placeStackDisc(point, alreadyLifted = false) {
  if (!canPlaceInPuzzle() || !stackHand.length || stackPlacing) return;
  if (stackAction && !stackAction.hidden) showStackAction(null);
  stackUndoPushedForPlace = !alreadyLifted;
  if (stackUndoPushedForPlace) pushStackUndo();
  const item = stackHand[0];
  stackPlacing = true;
  syncUndoButton();
  stackLastPlaced = { x: point.x, y: point.y, radius: item.radius, heavy: item.heavy, time: performance.now() };
  stackPendingPlace = ['p', Math.round(point.x * 100) / 100, Math.round(point.y * 100) / 100, Math.round(item.radius * 100) / 100, item.heavy ? 1 : 0];
  // Free placement first: drop the disc where the hand is, and only fall back to
  // the snapped stack surface when it would not fit there. "Always on top" made
  // every drop look like the game had already decided where it goes.
  // Exact spot first; if that is illegal, let the press slide to the nearest spot
  // that fits (a hole one disc wide, the space under an arch). Never more than a
  // third of a radius, and never over the heap when the seat assist is on.
  // Drop from height, seat when the finger is on the pile, and lean on the grace when
  // the finger is inside it looking for a gap.
  const plan = (SEAT_ASSIST && overPile(point.x, point.y, item.radius))
    ? { mode: 'seat', reach: item.radius * .35 }
    : placementPlan(experiment.disks, point.x, point.y, item.radius);
  const reach = plan.reach;
  let free = false, px = point.x, py = point.y;
  if (typeof experiment.canPlaceFree === 'function' && plan.mode !== 'seat') {
    if (experiment.canPlaceFree(point.x, point.y, item.radius)) free = true;
    else {
      const spot = experiment.resolvePlacement?.(point.x, point.y, item.radius, reach, GRACE_MODE);
      if (spot) { free = true; px = spot.x; py = spot.y; }
    }
  }
  // The worker resolves the grace itself, against its own positions: handing it a
  // spot computed from a one-frame-old snapshot produced releases that lit the ghost
  // green and then placed nothing.
  if (experiment.threaded) {
    if (free) experiment.placeFree(point.x, point.y, item.radius, item.density, reach, GRACE_MODE);
    else experiment.placeOnStack(point.x, point.y, item.radius, item.density);
  } else {
    const disk = free
      ? experiment.placeFree(point.x, point.y, item.radius, item.density, reach, GRACE_MODE)
      : experiment.placeOnStack(point.x, point.y, item.radius, item.density);
    finishStackPlacement(Boolean(disk));
    if (disk) { quietTicks = 0; framesLeft = 420; }
  }
}

function createRigidPuzzleSession(level, host = {}) {
  let localRound = null;
  const localHand = [];
  const localUndo = [];
  let localSelected = null;
  let activeGesture = null;
  let currentSpeed = 1;
  let accumulator = 0;
  let disposed = false;

  const getExp = () => host.getExperiment ? host.getExperiment() : host.experiment;
  const getRound = () => host.getRound ? host.getRound() : localRound;
  const getHand = () => host.getHand ? host.getHand() : localHand;
  const getUndoHist = () => host.getUndoHistory ? host.getUndoHistory() : localUndo;
  const getModel = () => host.model || (typeof forceModel !== 'undefined' ? forceModel : null);
  const getCatalog = () => host.catalog || (typeof forcePuzzles !== 'undefined' ? forcePuzzles : null);
  const isMoving = () => host.isMoving ? host.isMoving() : Boolean(getExp()?.isMoving?.());
  const canPlace = () => {
    if (host.canPlace) return host.canPlace();
    if (!level) return true;
    if (level.goal.type === 'excavate' || level.goal.type === 'unclog') return false;
    if (level.goal.type === 'rescue' && getRound()?.targetRescued) return false;
    return true;
  };

  function pickDisk(e, point, slop = 0) {
    if (!e?.disks?.length) return null;
    let best = null, nearest = Infinity;
    for (const d of e.disks) {
      if (d.hidden) continue;
      const pos = d.body.getPosition();
      const distSq = (pos.x - point.x) ** 2 + (pos.y - point.y) ** 2;
      if (distSq <= (d.radius + slop) ** 2 && distSq < nearest) {
        nearest = distSq;
        best = d;
      }
    }
    return best;
  }

  function inDropZone(pt, r, right, top, ch) {
    return pt.x >= ch.left - r && pt.x <= right + r && pt.y >= top - r * .45 && pt.y <= ch.floor;
  }

  function syncStandaloneRound(e) {
    const m = getModel();
    const chFloor = m?.chamber?.floor ?? 7.75;
    let top = chFloor, count = 0, diamSum = 0;
    for (const d of e.disks) {
      if (d.hidden || d.pinned) continue;
      top = Math.min(top, d.body.getPosition().y - d.radius);
      diamSum += d.radius * 2;
      count++;
    }
    if (!localRound) {
      if (!count) return;
      localRound = {
        start: top, best: top, diameter: level?.layout?.scoreDiameter ?? (diamSum / count),
        initial: count, removed: 0, placed: 0, targetRescued: false,
        collapsed: false, cleared: false, medal: 0
      };
      return;
    }
    if (localRound.collapsed || !level) return;
    const isExc = level.goal.type === 'excavate';
    const isUnc = level.goal.type === 'unclog';
    const removedByPlayer = (isExc || isUnc) ? localRound.removed : localHand.length;
    const dropped = localRound.initial - (count + removedByPlayer);
    const maxDrop = isExc ? 1 : Math.max(3, Math.ceil(localRound.initial * .05));
    if (!isUnc && dropped >= maxDrop) { localRound.collapsed = true; return; }
    if (!e.isMoving?.()) {
      const cat = getCatalog();
      if (isExc && localRound.removed > 0) {
        const tier = cat?.medalFor(level, localRound.removed) || 0;
        if (tier > localRound.medal) { localRound.medal = tier; localRound.cleared = true; }
      } else if (level.goal.type === 'height' && top < localRound.best - .02) {
        localRound.best = top;
        const delta = (localRound.start - top) / localRound.diameter;
        const tier = cat?.medalFor(level, delta) || 0;
        if (tier > localRound.medal) { localRound.medal = tier; localRound.cleared = true; }
      }
    }
  }

  function standaloneRemove(disks) {
    const e = getExp();
    const list = disks.filter(d => d && !d.pinned && !d.hidden);
    if (!e || !list.length) return;
    e.pushStackUndo?.();
    localUndo.push({
      hand: localHand.map(h => ({ ...h })),
      round: localRound ? { ...localRound } : null
    });
    const keepInHand = !level || level.goal.type === 'height' || level.goal.type === 'rescue';
    for (const d of list) {
      d.hidden = true;
      if (keepInHand) localHand.push({ radius: d.radius, density: d.density || 1, heavy: Boolean(d.heavy), soft: Boolean(d.soft) });
      if (localRound) {
        localRound.removed++;
        if (d.isTarget) localRound.targetRescued = true;
      }
    }
    e.removeMany?.(list);
  }

  function standalonePlace(pt, alreadyLifted = false) {
    const e = getExp();
    if (!e || !canPlace() || !localHand.length) return;
    const item = localHand[0];
    if (!alreadyLifted) {
      e.pushStackUndo?.();
      localUndo.push({
        hand: localHand.map(h => ({ ...h })),
        round: localRound ? { ...localRound } : null
      });
    }
    const plan = (SEAT_ASSIST && overPile(pt.x, pt.y, item.radius))
      ? { mode: 'seat', reach: item.radius * .35 }
      : placementPlan(e.disks, pt.x, pt.y, item.radius);
    const reach = plan.reach;
    let free = false, px = pt.x, py = pt.y;
    if (typeof e.canPlaceFree === 'function' && plan.mode !== 'seat') {
      if (e.canPlaceFree(pt.x, pt.y, item.radius)) free = true;
      else {
        const spot = e.resolvePlacement?.(pt.x, pt.y, item.radius, reach, GRACE_MODE);
        if (spot) { free = true; px = spot.x; py = spot.y; }
      }
    }
    const disk = free
      ? e.placeFree?.(px, py, item.radius, item.density)
      : e.placeOnStack?.(pt.x, pt.y, item.radius, item.density);
    if (disk) {
      localHand.shift();
      if (localRound) localRound.placed++;
    } else if (!alreadyLifted) {
      localUndo.pop();
      e.popStackUndo?.();
    }
  }

  const removeFn = (disks, lift = 0) => host.removeDiscs ? host.removeDiscs(disks, lift) : standaloneRemove(disks);
  const placeFn = (pt, alreadyLifted = false) => host.placeDisc ? host.placeDisc(pt, alreadyLifted) : standalonePlace(pt, alreadyLifted);

  function step(dt, speed) {
    if (disposed) return false;
    const e = getExp();
    if (!e) return false;
    if (host.stepPhysics) return host.stepPhysics(dt, speed ?? currentSpeed);
    const mult = Math.max(0.25, Math.min(2, Number(speed) || currentSpeed || 1));
    if (dt === undefined) {
      e.step?.(0, true);
      syncStandaloneRound(e);
      return Boolean(e.isMoving?.());
    }
    const stepDt = e.timeStep || 1 / 120;
    accumulator = Math.min(8 * stepDt, accumulator + Math.min(0.1, Math.max(0, dt)) * mult);
    let ran = 0;
    while (accumulator >= stepDt && ran < 8) {
      e.step?.(0, accumulator - stepDt < stepDt || ran === 7);
      accumulator -= stepDt;
      ran++;
    }
    syncStandaloneRound(e);
    return Boolean(e.isMoving?.());
  }

  function setSpeed(speed) {
    currentSpeed = Math.max(0.25, Math.min(2, Number(speed) || 1));
    getExp()?.setRate?.(currentSpeed);
  }

  function isSettled() {
    if (host.isSettled) return host.isSettled();
    return !isMoving() && !activeGesture && !host.isPlacing?.();
  }

  function canUndo() {
    return getUndoHist().length > 0 && !host.isPlacing?.();
  }

  function undo() {
    if (host.isPlacing?.()) return false;
    if (host.undo) return host.undo();
    const e = getExp();
    if (!localUndo.length || !e) return false;
    const snap = localUndo.pop();
    e.undoStack?.();
    localHand.length = 0;
    for (const h of snap.hand) localHand.push(h);
    if (snap.round) localRound = { ...snap.round };
    return true;
  }

  function pointerDown(point, evt = {}) {
    const round = getRound();
    const e = getExp();
    if (!round || round.collapsed || !e || host.isPlacing?.()) return false;
    const pointerType = evt.pointerType || 'mouse';
    const hand = getHand();
    const rackIdx = canPlace() && hand.length && host.pickRackSlot ? host.pickRackSlot(point) : -1;
    if (rackIdx >= 0 && rackIdx < hand.length) {
      if (rackIdx > 0) {
        const [chosen] = hand.splice(rackIdx, 1);
        hand.unshift(chosen);
      }
      host.setHover?.(point, null);
      activeGesture = {
        x: evt.clientX ?? 0, y: evt.clientY ?? 0, slop: 8, moved: false,
        startDisk: null, lifted: true, aiming: true, fromRack: true, pointerType
      };
      host.onRackDrag?.(point, hand[0]);
      return true;
    }
    const slop = (pointerType === 'touch' ? 8 : 0) * (host.pixelScale?.() ?? 1);
    const startDisk = pickDisk(e, point, slop);
    if (startDisk && level?.goal.type === 'excavate' && isMoving()) {
      host.onTransientHelp?.('Let the arch settle before the next pull…');
      host.onDetent?.(60);
      return false;
    }
    if (startDisk && !startDisk.pinned && (!level || level.goal.type === 'height') && hand.length >= 3) {
      host.onTransientHelp?.('Tray full (3/3) — place a disc before taking another.');
      host.onDetent?.(70);
      host.vibrate?.(6);
      return false;
    }
    if (startDisk?.pinned) {
      host.onPinnedTap?.(startDisk);
      return false;
    }
    const aiming = !startDisk && canPlace() && hand.length > 0;
    if ((startDisk && !startDisk.pinned) || aiming) host.clearAction?.();
    host.setHover?.(point, startDisk);
    activeGesture = {
      x: evt.clientX ?? 0, y: evt.clientY ?? 0, slop: startDisk ? 12 : 8,
      moved: false, startPoint: point, startDisk, lifted: false, aiming, pointerType
    };
    host.updateCursor?.(startDisk, activeGesture);
    return true;
  }

  function pointerMove(point, evt = {}) {
    if (activeGesture) {
      if (evt.clientX !== undefined && evt.clientY !== undefined) {
        activeGesture.moved ||= Math.hypot(evt.clientY - activeGesture.y, evt.clientX - activeGesture.x) > activeGesture.slop;
      }
      const hoverPt = (activeGesture.aiming && host.boardPoint && evt.clientX !== undefined) ? host.boardPoint(evt, 48) : point;
      if (canPlace() && activeGesture.startDisk && !activeGesture.lifted && activeGesture.moved && !activeGesture.startDisk.hidden && !activeGesture.startDisk.pinned) {
        removeFn([activeGesture.startDisk]);
        const hand = getHand();
        if (hand.length > 1) hand.unshift(hand.pop());
        activeGesture.lifted = true;
        activeGesture.aiming = true;
        host.setHover?.(hoverPt, null);
      } else {
        host.setHover?.(hoverPt, activeGesture.aiming ? null : activeGesture.startDisk);
      }
      host.updateCursor?.(activeGesture.aiming ? null : activeGesture.startDisk, activeGesture);
      return true;
    }
    const round = getRound();
    const e = getExp();
    if (!round || round.collapsed || !e || host.isPlacing?.() || evt.pointerType === 'touch') return false;
    const over = pickDisk(e, point, 0);
    host.setHover?.(point, over && !over.pinned ? over : null);
    host.updateCursor?.(over, null);
    return true;
  }

  function pointerUp(point, evt = {}) {
    if (!activeGesture) return false;
    const g = activeGesture;
    activeGesture = null;
    const round = getRound();
    const e = getExp();
    const m = getModel();
    if (round && !round.collapsed && e && m) {
      const pt = ((g.lifted || g.aiming) && host.boardPoint && evt.clientX !== undefined) ? host.boardPoint(evt, 48) : point;
      const right = host.innerRight ? host.innerRight() : (e.piston.getPosition().x - m.pistonHalfWidth);
      const top = host.trayTop ? host.trayTop() : (level?.layout?.top ?? -2.2);
      const hand = getHand();
      if (g.lifted && canPlace() && hand.length) {
        const r = hand[0].radius;
        const clampedX = Math.max(m.chamber.left + r + .01, Math.min(right - r - .01, pt.x));
        if (inDropZone(pt, r, right, top, m.chamber) &&
            m.stackPlacementY(e.disks, clampedX, pt.y, r, right, top) !== null) {
          placeFn({ x: clampedX, y: pt.y }, true);
        }
      } else if (g.aiming && canPlace() && hand.length) {
        const r = hand[0].radius;
        const clampedX = Math.max(m.chamber.left + r + .01, Math.min(right - r - .01, pt.x));
        if (inDropZone(pt, r, right, top, m.chamber)) placeFn({ x: clampedX, y: pt.y }, false);
      } else if (!g.moved) {
        const slop = (g.pointerType === 'touch' ? 8 : 0) * (host.pixelScale?.() ?? 1);
        const disk = pickDisk(e, pt, slop);
        if (disk && !disk.pinned) removeFn([disk]);
        else if (!disk && canPlace() && hand.length) {
          const r = hand[0].radius;
          const clampedX = Math.max(m.chamber.left + r + .01, Math.min(right - r - .01, pt.x));
          if (inDropZone(pt, r, right, top, m.chamber)) placeFn({ x: clampedX, y: pt.y }, false);
        }
      }
      if (g.pointerType === 'touch') host.setHover?.(null, null);
    }
    host.updateCursor?.(null, null);
    return true;
  }

  function pointerLeave() {
    activeGesture = null;
    host.setHover?.(null, null);
    host.updateCursor?.(null, null);
  }

  function keyDown(evt) {
    const round = getRound();
    const e = getExp();
    if (!round || round.collapsed || !e || activeGesture || host.isPlacing?.()) return false;
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = dirs[evt?.key];
    if (!direction && !['Enter', ' ', 'Escape'].includes(evt?.key)) return false;
    const curSel = host.getSelected ? host.getSelected() : localSelected;
    const setSel = d => { if (host.setSelected) host.setSelected(d); else localSelected = d; };
    if (evt.key === 'Escape') {
      setSel(null);
      host.clearSelection?.();
      return true;
    }
    if (!curSel) {
      setSel(e.disks.find(disk => !disk.hidden && disk.id === 33) || e.disks.find(disk => !disk.hidden) || null);
      return true;
    }
    if (!direction && !evt.repeat) {
      if (evt.shiftKey) {
        const top = host.trayTop ? host.trayTop() : (level?.layout?.top ?? -2.2);
        placeFn({ x: curSel.body.getPosition().x, y: top }, false);
      } else {
        removeFn([curSel]);
      }
      return true;
    }
    if (direction) {
      const origin = curSel.body.getPosition();
      const [dx, dy] = direction;
      let nearest = Infinity, choice = curSel;
      for (const disk of e.disks) {
        if (disk.hidden) continue;
        const pos = disk.body.getPosition();
        const along = (pos.x - origin.x) * dx + (pos.y - origin.y) * dy;
        const across = Math.abs((pos.x - origin.x) * dy - (pos.y - origin.y) * dx);
        if (along < Math.max(.04, curSel.radius * .3)) continue;
        const distance = along + across * 2;
        if (distance < nearest) { nearest = distance; choice = disk; }
      }
      setSel(choice);
      return true;
    }
    return false;
  }

  function captureSilhouette() {
    const e = getExp();
    if (!e?.disks?.length) return null;
    const out = [];
    for (const d of e.disks) {
      if (d.hidden) continue;
      const p = d.body.getPosition();
      out.push([Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100, Math.round(d.radius * 100) / 100]);
    }
    return out.length >= 3 && out.length <= 48 ? out : null;
  }

  function scoreValue() {
    const round = getRound();
    if (!round) return 0;
    if (!level || level.goal.type === 'height') {
      const e = getExp();
      const chFloor = getModel()?.chamber?.floor ?? 7.75;
      let top = chFloor;
      if (e?.disks?.length) {
        for (const d of e.disks) if (!d.hidden && !d.pinned) top = Math.min(top, d.body.getPosition().y - d.radius);
      }
      return Math.max(0, (round.start - top) / round.diameter);
    }
    return round.removed;
  }

  function bestScoreValue() {
    const round = getRound();
    if (!round) return 0;
    if (!level || level.goal.type === 'height') return Math.max(0, (round.start - round.best) / round.diameter);
    return round.removed;
  }

  return {
    engine: 'rigid',
    level,
    step,
    setSpeed,
    isSettled,
    undo,
    canUndo,
    pointerDown,
    pointerMove,
    pointerUp,
    pointerLeave,
    keyDown,
    renderGpu: (now, force) => host.renderGpu ? host.renderGpu(now, force) : false,
    renderOverlay: (now, holdProgress) => { host.renderOverlay?.(now, holdProgress); },
    captureSilhouette,
    dispose: () => { disposed = true; activeGesture = null; localSelected = null; },
    get undoCount() { return getUndoHist().length; },
    get score() { return scoreValue(); },
    get bestScore() { return bestScoreValue(); },
    get moveCount() { const r = getRound(); return r ? (r.removed + r.placed) : 0; },
    get removed() { return getRound()?.removed || 0; },
    get medal() { return getRound()?.medal || 0; },
    get cleared() { return Boolean(getRound()?.cleared); },
    get collapsed() { return Boolean(getRound()?.collapsed); }
  };
}
