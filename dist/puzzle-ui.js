/* Force Chains Puzzle UI: Goal HUD, Victory Action Bar, 4-Branch Puzzle Tree, Medal Banking & Stack Round. */
function updateStackGoalUi() {
  if (!stackGoalWrap || !stackGoalOutput) return;
  if (!currentPuzzle) { stackGoalWrap.hidden = true; return; }
  stackGoalWrap.hidden = false;
  const g = currentPuzzle.goal;
  const tier = stackRound?.medal ?? 0;
  const next = puzzleCatalog?.nextMedalTarget(currentPuzzle, tier);
  if (stackHandWrap) stackHandWrap.hidden = g.type !== 'height';
  if (stackHeightWrap) {
    const labelNode = stackHeightWrap.firstChild;
    if (g.type === 'height') {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Best ';
    } else if (g.type === 'excavate') {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Removed ';
      stackHeight.value = String(stackRound?.removed ?? 0);
    } else if (g.type === 'span') {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Best ';
      stackHeight.value = formatSpanHuman(currentPuzzle, puzzleRecords[currentPuzzle.id] || 0);
    } else if (g.type === 'unclog') {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Pulls ';
      stackHeight.value = String(stackRound?.removed ?? 0);
    } else {
      if (labelNode?.nodeType === 3) labelNode.textContent = 'Moves ';
      stackHeight.value = String(stackRound?.removed ?? 0);
    }
  }
  if (g.type === 'height') {
    if (next) {
      if (stackGoalLabel) stackGoalLabel.textContent = next.name;
      stackGoalOutput.value = `+${next.value.toFixed(1)}`;
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = 'Gold ✓';
    }
  } else if (g.type === 'excavate') {
    if (next) {
      if (stackGoalLabel) stackGoalLabel.textContent = next.name;
      stackGoalOutput.value = `${stackRound?.removed ?? 0}/${next.value}`;
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = 'Gold ✓';
    }
  } else if (g.type === 'span') {
    if (next) {
      if (stackGoalLabel) stackGoalLabel.textContent = next.name;
      stackGoalOutput.value = formatSpanHuman(currentPuzzle, next.value);
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = 'Gold ✓';
    }
  } else if (g.type === 'unclog') {
    if (stackRound?.collapsed) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Chute';
      stackGoalOutput.value = 'Jammed';
    } else if (stackRound?.medal) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = `${puzzleCatalog.MEDAL_NAMES[stackRound.medal]} ✓`;
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Goal';
      stackGoalOutput.value = `≤${g.gold} pull`;
    }
  } else {
    if (stackRound?.collapsed) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Target';
      stackGoalOutput.value = 'Lost';
    } else if (stackRound?.medal) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Medal';
      stackGoalOutput.value = `${puzzleCatalog.MEDAL_NAMES[stackRound.medal]} ✓`;
    } else if (stackRound?.targetRescued) {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Target';
      stackGoalOutput.value = 'Settling…';
    } else {
      if (stackGoalLabel) stackGoalLabel.textContent = 'Target';
      const target = experiment?.disks?.find(d => d.isTarget && !d.hidden);
      let crit = null;
      if (target && typeof forceKeystone !== 'undefined') {
        const ks = forceKeystone.computeKeystones(experiment);
        crit = ks.criticality[target.slot] ?? null;
      }
      if (crit !== null) {
        if (crit < .22) stackGoalOutput.value = 'Safe!';
        else if (crit < .48) stackGoalOutput.value = 'Calming';
        else stackGoalOutput.value = 'Heavy';
      } else {
        const curLoad = measureRescueTargetLoad();
        const baseLoad = stackRound?.initialTargetLoad || 1;
        if (curLoad === null) stackGoalOutput.value = 'Heavy';
        else if (curLoad / baseLoad <= .45) stackGoalOutput.value = 'Safe!';
        else if (curLoad / baseLoad <= .72) stackGoalOutput.value = 'Calming';
        else stackGoalOutput.value = 'Heavy';
      }
    }
  }
}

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

function showStackAction(kind) {
  if (!stackAction) return;
  if (!kind) { stackAction.hidden = true; stackAction.replaceChildren(); return; }
  stackAction.hidden = false;
  const makeBtn = (label, cls, fn) => Object.assign(document.createElement('button'), {
    type: 'button', className: cls, textContent: label, onclick: fn
  });
  const makeMedalBadge = tier => {
    const key = puzzleCatalog?.MEDAL_KEYS[tier] || 'bronze';
    const name = puzzleCatalog?.MEDAL_NAMES[tier] || 'Bronze';
    const span = document.createElement('span');
    span.className = `action-medal medal-${key}`;
    span.innerHTML = `<i class="medal-dot medal-${key}" aria-hidden="true"></i>${name}`;
    return span;
  };
  const next = nextRecommendedPuzzle();
  const hasNext = next && next.id !== currentPuzzle?.id;
  const compact = innerWidth <= 500;
  const nextLabel = hasNext ? (compact ? 'Next →' : `Next: ${next.title} →`) : '';
  if (kind === 'collapse') {
    stage.classList.add('is-collapsed');
    // Spatial consistency: Undo & Restart stay permanently in the lower-right dock and light up in place!
    // Only show a compact plaque if the player already banked a medal and can advance.
    const banked = Math.max(stackRound?.medal || 0, currentPuzzle ? levelMedal(currentPuzzle.id) : 0);
    if (banked > 0 && hasNext) {
      stackAction.replaceChildren(makeMedalBadge(banked), makeBtn(nextLabel, 'action-win', () => selectPuzzle(next.id)));
    } else {
      stackAction.hidden = true;
      stackAction.replaceChildren();
    }
  } else if (kind === 'medal') {
    stage.classList.remove('is-collapsed');
    const tier = stackRound?.medal || 1;
    const nextTarget = puzzleCatalog?.nextMedalTarget(currentPuzzle, tier);
    const items = [makeMedalBadge(tier)];
    const gr = currentPuzzle ? globalRecords[currentPuzzle.id] : null;
    const hasCommunity = Boolean(gr && gr.clears >= 5 && gr.worldBest !== undefined);
    const scoreVal = currentPuzzle.engine === 'continuum' && Number.isFinite(stackRound.continuumScore)
      ? stackRound.continuumScore
      : currentPuzzle.goal.type === 'height'
      ? Math.max(0, (stackRound.start - stackRound.best) / stackRound.diameter)
      : currentPuzzle.goal.type === 'span'
      ? (puzzleRecords[currentPuzzle.id] || 0)
      : stackRound.removed;
    const lower = currentPuzzle.goal.type === 'rescue' || currentPuzzle.goal.type === 'unclog';
    const isFloat = currentPuzzle.goal.type === 'height' || currentPuzzle.goal.type === 'span';
    const beatWr = hasCommunity
      ? (lower ? scoreVal <= gr.worldBest : scoreVal >= gr.worldBest - (isFloat ? 0.03 : 0))
      : false;
    const scoreChipText = currentPuzzle.goal.type === 'height' ? `+${Number(scoreVal).toFixed(1)}`
      : currentPuzzle.goal.type === 'span' ? formatSpanHuman(currentPuzzle, scoreVal)
      : currentPuzzle.goal.type === 'unclog' ? `${Math.round(scoreVal)} ${Math.round(scoreVal) === 1 ? 'pull' : 'pulls'}`
      : currentPuzzle.goal.type === 'excavate' ? `${Math.round(scoreVal)} removed`
      : `${Math.round(scoreVal)} ${Math.round(scoreVal) === 1 ? 'move' : 'moves'}`;
    if (hasCommunity) {
      const beatP90 = gr.p90 !== undefined && (lower ? scoreVal <= gr.p90 : scoreVal >= gr.p90);
      const beatP50 = gr.p50 !== undefined && (lower ? scoreVal <= gr.p50 : scoreVal >= gr.p50);
      const est = estimatePercentileTop(gr.histogram, scoreVal, lower);
      const tag = document.createElement('span');
      tag.className = 'action-community' + (beatWr ? ' is-wr' : '');
      const rankTxt = beatWr ? '★ WORLD RECORD'
        : (est && est.pct <= 50) ? `Top ${est.pct}%`
        : beatP90 ? 'Top 10%'
        : beatP50 ? 'Top 50%'
        : '';
      const wrTxt = `WR ${formatGlobalScore(currentPuzzle, gr.worldBest)}`;
      const label = beatWr ? rankTxt : (rankTxt ? `${rankTxt} · ${wrTxt}` : `${scoreChipText} · ${wrTxt}`);
      if (gr.histogram?.counts?.length) {
        const maxC = Math.max(1, ...gr.histogram.counts);
        const histWrap = document.createElement('span');
        histWrap.className = 'mini-hist';
        histWrap.setAttribute('aria-hidden', 'true');
        const span = Math.max(0.2, gr.histogram.max - gr.histogram.min);
        const myBucket = est ? est.myBucket : Math.max(0, Math.min(gr.histogram.counts.length - 1, Math.floor(((scoreVal - gr.histogram.min) / span) * gr.histogram.counts.length)));
        gr.histogram.counts.forEach((c, idx) => {
          const bar = document.createElement('i');
          if (idx === myBucket) bar.className = 'me';
          bar.style.height = `${Math.max(18, Math.round((c / maxC) * 100))}%`;
          histWrap.append(bar);
        });
        const lbl = document.createElement('span');
        lbl.textContent = label;
        tag.append(histWrap, lbl);
      } else {
        tag.textContent = label;
      }
      items.push(tag);
    } else {
      const scoreTag = document.createElement('span');
      scoreTag.className = 'action-community';
      scoreTag.textContent = scoreChipText;
      items.push(scoreTag);
    }
    if (hasCommunity && gr?.wrSilhouette?.length) {
      items.push(makeBtn(showWrGhost ? 'Hide WR Ghost' : 'WR Ghost', 'action-secondary', () => {
        showWrGhost = !showWrGhost;
        telemetry?.track('signal', { level: currentPuzzle?.id || 'vault', action: 'wr_ghost', meta: { wrGhost: showWrGhost } });
        showStackAction('medal');
        requestFrame();
      }));
    }
    const shareBtn = makeBtn('Share Arch', 'action-secondary', async () => {
      const shareText = buildShareArtifact(currentPuzzle, tier, scoreVal, stackRound.removed + stackRound.placed);
      const urlMatch = shareText.match(/https?:\/\/\S+/);
      const scoreLabel = currentPuzzle.goal.type === 'height' ? `+${Number(scoreVal).toFixed(1)} discs`
        : currentPuzzle.goal.type === 'span' ? formatSpanHuman(currentPuzzle, scoreVal)
        : currentPuzzle.goal.type === 'unclog' ? `${Math.round(scoreVal)} ${Math.round(scoreVal) === 1 ? 'pull' : 'pulls'}`
        : currentPuzzle.goal.type === 'excavate' ? `${Math.round(scoreVal)} removed`
        : `${Math.round(stackRound.removed + stackRound.placed)} moves`;
      const estShare = hasCommunity && gr?.histogram ? estimatePercentileTop(gr.histogram, scoreVal, lower) : null;
      const shareRank = beatWr ? 'World Record'
        : (hasCommunity && estShare && estShare.pct <= 25) ? `Top ${estShare.pct}%`
        : '';
      if (typeof forceShareCard === 'undefined') {
        try { await loadScript('share-card.js'); } catch { /* Fall through to text copy. */ }
      }
      if (typeof forceShareCard !== 'undefined') {
        try {
          const res = await forceShareCard.shareOrDownloadArch({
            boardCanvas: board,
            opticalCanvas: opticalLayer,
            title: currentPuzzle.title,
            medalName: puzzleCatalog?.MEDAL_NAMES[tier] || 'Bronze',
            medalKey: puzzleCatalog?.MEDAL_KEYS[tier] || 'bronze',
            scoreLabel,
            rankLabel: shareRank,
            streakText: currentPuzzle.id?.startsWith('daily-') && dailyStreak.count > 0 ? `${dailyStreak.count}d streak` : '',
            shareText,
            shareUrl: urlMatch ? urlMatch[0] : location.href
          });
          shareBtn.textContent = res?.method === 'download' ? 'Saved PNG ✓' : 'Shared ✓';
          setTimeout(() => { shareBtn.textContent = 'Share Arch'; }, 2000);
          return;
        } catch { /* Fall through to text copy. */ }
      }
      navigator.clipboard?.writeText(shareText).then(() => {
        shareBtn.textContent = 'Copied ✓';
        setTimeout(() => { shareBtn.textContent = 'Share Arch'; }, 1800);
      }).catch(() => {
        stackHelp.textContent = 'Challenge link ready in address bar.';
      });
    });
    items.push(shareBtn);
    if (hasNext) items.push(makeBtn(nextLabel, 'action-win', () => selectPuzzle(next.id)));
    if (currentPuzzle?.goal.type === 'rescue' || currentPuzzle?.goal.type === 'unclog') {
      if (nextTarget) items.push(makeBtn(`Retry for ${nextTarget.name}`, 'action-secondary', () => reset()));
    } else {
      const keepLabel = nextTarget ? `Go for ${nextTarget.name}` : 'Keep going';
      items.push(makeBtn(keepLabel, 'action-secondary', () => showStackAction(null)));
    }
    stackAction.replaceChildren(...items);
  }
}

let levelsTreeMode = false;

function renderLevelsTree() {
  if (!stackGame || !puzzleCatalog || !levelsTree) return;
  if (levelsMenu) levelsMenu.classList.toggle('is-tree', levelsTreeMode);
  const viewToggle = document.querySelector('#levels-view-toggle');
  if (viewToggle) {
    viewToggle.setAttribute('aria-pressed', String(levelsTreeMode));
    viewToggle.textContent = levelsTreeMode ? 'Simple list' : 'Tree map';
  }
  if (levelsButton && currentPuzzle) {
    levelsButton.hidden = false;
    const m = levelMedal(currentPuzzle.id);
    const pips = [1, 2, 3].map(t => `<i class="lvl-pip pip-${t}${m >= t ? ' earned' : ''}" aria-hidden="true"></i>`).join('');
    levelsButton.innerHTML = `<span class="lvl-title">${puzzleDisplayNum(currentPuzzle)}. ${currentPuzzle.title}</span><span class="lvl-pips" aria-label="${m} of 3 medals">${pips}</span><svg class="lvl-caret" width="11" height="11" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4.5l3 3 3-3"/></svg>`;
  }
  const allLevels = puzzleCatalog.levels || [];
  const totalMedals = allLevels.reduce((sum, lv) => sum + levelMedal(lv.id), 0);
  const maxMedals = Math.max(1, allLevels.length * 3);
  const medalFill = document.querySelector('#levels-medal-fill');
  if (medalFill) medalFill.style.width = `${Math.round((totalMedals / maxMedals) * 100)}%`;
  if (levelsProgress) {
    levelsProgress.textContent = `${medalSummaryText()} · ${totalMedals} of ${maxMedals} medals`;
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
    const wrTag = gr?.clears >= 5 && gr?.worldBest !== undefined ? ` <span class="node-wr">· WR ${formatGlobalScore(lv, gr.worldBest)}</span>` : '';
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
    const dWr = dGr?.clears >= 5 && dGr?.worldBest !== undefined ? ` <span class="node-wr">· WR ${formatGlobalScore(daily, dGr.worldBest)}</span>` : '';
    const badge = dm ? `<span class="medal-pill medal-${key}"><i class="medal-dot medal-${key}" aria-hidden="true"></i>${name}</span>` : '<span class="daily-pill">DAILY</span>';
    dBtn.innerHTML = `<span class="node-num">★</span>` +
      `<span class="node-meta"><span class="node-name">${daily.title} (${daily.dateLabel}${streakTxt})</span><span class="node-goal">${puzzleGoalTag(daily)}${countdown}${dWr}</span></span>` +
      `<span class="node-badge">${badge}</span>`;
    dBtn.onclick = () => selectPuzzle(daily.id);
    return dBtn;
  };
  const rootCleared = levelMedal('vault') >= 1;
  const dailyBtn = makeDailyNode(rootCleared);
  if (!levelsTreeMode) {
    const listGrid = document.createElement('div');
    listGrid.className = 'levels-list-grid';
    const order = typeof TREE_ORDER !== 'undefined' ? TREE_ORDER : allLevels.map(l => l.id);
    for (const id of order) listGrid.append(makeNode(id));
    if (dailyBtn) {
      const dailyRow = document.createElement('div');
      dailyRow.className = 'levels-daily-row';
      dailyRow.append(dailyBtn);
      levelsTree.replaceChildren(dailyRow, listGrid);
    } else {
      levelsTree.replaceChildren(listGrid);
    }
    return;
  }
  const makeBranch = (title, ids) => {
    const col = document.createElement('div');
    col.className = 'tree-branch';
    const h = document.createElement('div');
    h.className = 'branch-title';
    h.textContent = title;
    col.append(h);
    ids.forEach((id, i) => {
      if (i > 0) {
        const stem = document.createElement('div');
        stem.className = 'tree-connector';
        stem.setAttribute('aria-hidden', 'true');
        col.append(stem);
      }
      col.append(makeNode(id));
    });
    return col;
  };
  const makeSvgConnector = (dir, litFlags) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 400 26');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('aria-hidden', 'true');
    svg.classList.add('tree-svg');
    const xs = [50, 150, 250, 350];
    const paths = dir === 'split'
      ? xs.map(x => `M 200 0 C 200 14, ${x} 10, ${x} 26`)
      : xs.map(x => `M ${x} 0 C ${x} 14, 200 10, 200 26`);
    paths.forEach((d, i) => {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      if (litFlags[i]) p.classList.add('lit');
      svg.append(p);
    });
    return svg;
  };
  const rootRow = document.createElement('div');
  rootRow.className = 'tree-row-center';
  rootRow.append(makeNode('vault'));
  if (dailyBtn) rootRow.append(dailyBtn);
  const c1 = makeSvgConnector('split', [
    rootCleared || levelMedal('hollow') >= 1,
    rootCleared || levelMedal('overhang') >= 1,
    rootCleared || levelMedal('ballast') >= 1,
    rootCleared || levelMedal('lintel') >= 1
  ]);
  const branches = document.createElement('div');
  branches.className = 'tree-branches';
  for (const b of TREE_BRANCHES) branches.append(makeBranch(b.title, b.ids));
  const c2 = makeSvgConnector('merge', [
    levelMedal('silo') >= 1 || levelMedal('rescue') >= 1,
    levelMedal('boulders') >= 1,
    levelMedal('blindspot') >= 1 || levelMedal('squeeze') >= 1,
    levelMedal('cushion') >= 1 || levelMedal('wedge') >= 1 || levelMedal('roman') >= 1
  ]);
  const capRow = document.createElement('div');
  capRow.className = 'tree-row-center';
  capRow.append(makeNode('cathedral'));
  levelsTree.replaceChildren(rootRow, c1, branches, c2, capRow);
}

function selectPuzzle(id) {
  if (!puzzleCatalog) return;
  if (currentPuzzle && stackRound) {
    telemetry?.track('level_switch', {
      level: currentPuzzle.id,
      attempt: puzzleAttemptCount.get(currentPuzzle.id) || 1,
      moves: stackRound.removed + stackRound.placed,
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

function flashStackStats(tier = 0) {
  if (!stackStats) return;
  stackStats.classList.remove('celebrate', 'cleared', 'medal-1', 'medal-2', 'medal-3');
  const cls = tier >= 1 ? `medal-${tier}` : 'celebrate';
  stackStats.classList.add(cls);
  clearTimeout(stackCelebrateTimer);
  stackCelebrateTimer = setTimeout(() => stackStats.classList.remove('celebrate', 'cleared', 'medal-1', 'medal-2', 'medal-3'), 1200);
}

function finishStackPlacement(accepted) {
  stackPlacing = false;
  const pending = stackPendingPlace;
  stackPendingPlace = null;
  if (accepted) {
    if (pending) stackMoveSeq.push(pending);
    stackHand.shift();
    if (stackRound) stackRound.placed++;
    telemetry?.track('move', {
      level: currentPuzzle?.id || 'vault',
      attempt: puzzleAttemptCount.get(currentPuzzle?.id || 'vault') || 1,
      action: 'place',
      moves: (stackRound?.removed || 0) + (stackRound?.placed || 0)
    });
    stackScorePending = true;
    syncHandUi();
    stackHelp.textContent = 'Settling…';
    audio?.clink(.26);
  } else {
    stackHelp.textContent = 'Drag or tap open space above the pile.';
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
    durationMs: stackRoundStartedAt ? Math.round(performance.now() - stackRoundStartedAt) : 0,
    silhouette: captureArchSilhouette()
  });
  renderLevelsTree();
  updateStackGoalUi();
  audio?.chime?.(isWr ? 4 : tier);
  vibrate(tier >= 3 ? 18 : 12);
  flashStackStats(tier);
  const name = puzzleCatalog.MEDAL_NAMES[tier];
  const next = puzzleCatalog.nextMedalTarget(currentPuzzle, tier);
  stackHelp.textContent = next && currentPuzzle.goal.type !== 'rescue'
    ? `${name} medal banked! Keep going for ${next.name}, or advance.`
    : `${name} medal banked — ${currentPuzzle.title} mastered!`;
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
    stackHelp.textContent = idlePromptFor(currentPuzzle);
    updateStackRecordUi();
    updateStackGoalUi();
    renderLevelsTree();
    requestFrame();
    return;
  }
  if (stackPlacing || stackRestoring) return;
  if (currentPuzzle?.goal.type === 'rescue' && !stackRound.medal) updateStackGoalUi();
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
    if (stackRound.removed > 0 && dropped < minDrops && !stackRound.cleared) {
      stackHelp.textContent = `Flushed ${dropped} of ${minDrops} discs — pull another load-bearing keystone!`;
    }
    if (!simulationMoving() && stackRound.removed >= currentPuzzle.goal.bronze && dropped < minDrops && !stackRound.cleared) {
      stackRound.collapsed = true;
      audio?.collapse?.();
      stackHelp.textContent = `Still jammed after ${stackRound.removed} pulls — undo or restart to find the keystone!`;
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
    updateStackGoalUi();
    audio?.collapse?.();
    vibrate(24);
    const bankedName = stackRound.medal ? `${puzzleCatalog.MEDAL_NAMES[stackRound.medal]} banked — ` : '';
    const prefix = bankedName || (stackRound.best < stackRound.start && currentPuzzle?.goal.type === 'height'
      ? `Reached +${((stackRound.start - stackRound.best) / stackRound.diameter).toFixed(1)} — `
      : 'Arch collapsed — ');
    const recentPlace = stackLastPlaced && (!stackLastRemoved || stackLastPlaced.time >= stackLastRemoved.time)
      && performance.now() - stackLastPlaced.time < 4500;
    if (bridgeLostReason) {
      if (stackLastRemoved) stackCollapseMark = { ...stackLastRemoved, time: performance.now() };
      stackHelp.textContent = bankedName ? `${bankedName}${bridgeLostReason}` : bridgeLostReason;
    } else if (recentPlace) {
      stackCollapseMark = { x: stackLastPlaced.x, y: stackLastPlaced.y, radius: stackLastPlaced.radius, wasKeystone: false, time: performance.now() };
      stackHelp.textContent = prefix + (stackLastPlaced.heavy
        ? 'the heavy impact shifted the arch!'
        : 'the dropped disc shifted the arch under load.');
    } else if (stackLastRemoved) {
      stackCollapseMark = { ...stackLastRemoved, time: performance.now() };
      stackHelp.textContent = prefix + (stackLastRemoved.wasKeystone
        ? 'you pulled a load-bearing keystone!'
        : isExcavate ? 'a disc fell — zero drops allowed!' : 'the arch shifted under load.');
    } else {
      stackHelp.textContent = bankedName ? `${bankedName}Arch collapsed.` : 'Arch collapsed.';
    }
    showStackAction('collapse');
    const collapseReason = bridgeLostReason ? 'bridge_lost'
      : recentPlace ? 'impact'
      : stackLastRemoved?.wasKeystone ? 'keystone'
      : dropped >= maxAllowedDrop ? 'drop' : 'other';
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
        updateStackRecordUi();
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
        stackHelp.textContent = isWr
          ? `★ New World Record! ${stackRound.removed} carved with zero drops!`
          : `New record! ${stackRound.removed} carved with zero drops.`;
        audio?.chime?.(isWr ? 4 : 3);
        flashStackStats(3);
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
      stackHeight.value = `+${delta.toFixed(1)} discs`;
      const id = currentPuzzle?.id || 'vault';
      const isRecord = delta > currentPuzzleRecord() + .05;
      if (isRecord) {
        puzzleRecords[id] = Number(delta.toFixed(2));
        savePuzzleProgress();
        updateStackRecordUi();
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
        stackHelp.textContent = isWr
          ? `★ New World Record! +${delta.toFixed(1)} discs`
          : isRecord ? `New record! +${delta.toFixed(1)} discs` : `New best! +${delta.toFixed(1)} discs`;
        audio?.chime?.(isWr ? 4 : isRecord ? 3 : 1);
        flashStackStats(0);
        requestFrame();
      }
    } else if (wasPending) {
      if (stackRound.medal && currentPuzzle) {
        const name = puzzleCatalog.MEDAL_NAMES[stackRound.medal];
        const next = puzzleCatalog.nextMedalTarget(currentPuzzle, stackRound.medal);
        stackHelp.textContent = next && currentPuzzle.goal.type !== 'rescue'
          ? `${name} banked — aim for ${next.name} (+${next.value.toFixed(1)}).`
          : `${name} medal banked — ${currentPuzzle.title} mastered!`;
      } else {
        stackHelp.textContent = idlePromptFor(currentPuzzle);
      }
    }
  }
}

function placeStackDisc(point) {
  if (!canPlaceInPuzzle() || !stackHand.length || stackPlacing) return;
  if (!gesture?.lifted) pushStackUndo();
  const item = stackHand[0];
  stackPlacing = true;
  syncUndoButton();
  stackLastPlaced = { x: point.x, y: point.y, radius: item.radius, heavy: item.heavy, time: performance.now() };
  stackPendingPlace = ['p', Math.round(point.x * 100) / 100, Math.round(point.y * 100) / 100, Math.round(item.radius * 100) / 100, item.heavy ? 1 : 0];
  if (experiment.threaded) experiment.placeOnStack(point.x, point.y, item.radius, item.density);
  else {
    const disk = experiment.placeOnStack(point.x, point.y, item.radius, item.density);
    finishStackPlacement(Boolean(disk));
    if (disk) { quietTicks = 0; framesLeft = 420; }
  }
}
