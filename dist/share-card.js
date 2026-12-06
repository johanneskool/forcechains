/* Standalone, zero-dependency, CSP-safe share card generator for Force Chains. */
(function (root) {
  'use strict';

  const CARD_W = 1200;
  const CARD_H = 675;
  const VIEWPORT_H = 565;
  const PLAQUE_Y = VIEWPORT_H;
  const PLAQUE_H = CARD_H - VIEWPORT_H;

  const COLOR_BG = '#0e1310';
  const COLOR_BORDER = '#353f37';
  const COLOR_PLAQUE_BG = '#141a16';
  const COLOR_PLAQUE_HIGHLIGHT = '#3e4a41';
  const COLOR_DIVIDER = '#27312a';
  const COLOR_TEXT_PRIMARY = '#f5f1e7';
  const COLOR_TEXT_SECONDARY = '#c8cfc7';
  const COLOR_TEXT_MUTED = '#9da49a';
  const COLOR_TEXT_RANK = '#e6d3a3';

  const MEDAL_COLORS = {
    bronze: '#d98a54',
    silver: '#d4dfe6',
    gold: '#ffd264'
  };

  const FONT_SANS = '"IBM Plex Sans", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
  const FONT_MONO = '"IBM Plex Mono", "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

  function resolveMedalColor(medalKey, medalName) {
    const key = String(medalKey || '').trim().toLowerCase();
    if (MEDAL_COLORS[key]) return MEDAL_COLORS[key];
    const name = String(medalName || '').trim().toLowerCase();
    if (name.includes('gold')) return MEDAL_COLORS.gold;
    if (name.includes('silver')) return MEDAL_COLORS.silver;
    if (name.includes('bronze')) return MEDAL_COLORS.bronze;
    return COLOR_TEXT_MUTED;
  }

  function hasDrawableDimensions(source) {
    if (!source) return false;
    const w = source.width || source.naturalWidth || 0;
    const h = source.height || source.naturalHeight || 0;
    return w > 0 && h > 0;
  }

  function computeContainRect(srcW, srcH, dstX, dstY, dstW, dstH) {
    const scale = Math.min(dstW / srcW, dstH / srcH);
    const w = srcW * scale;
    const h = srcH * scale;
    const x = dstX + (dstW - w) * 0.5;
    const y = dstY + (dstH - h) * 0.5;
    return { x, y, w, h };
  }

  function truncateText(ctx, text, maxWidth) {
    const str = String(text || '').trim();
    if (!str) return '';
    if (ctx.measureText(str).width <= maxWidth) return str;
    const ellipsis = '\u2026';
    const ellipsisW = ctx.measureText(ellipsis).width;
    let lo = 0;
    let hi = str.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(str.slice(0, mid)).width + ellipsisW <= maxWidth) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
    }
    return str.slice(0, Math.max(0, lo)).trimEnd() + ellipsis;
  }

  function slugify(value) {
    const cleaned = String(value || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return cleaned || 'arch';
  }

  function canvasToPngBlob(canvas) {
    if (typeof canvas.toBlob === 'function') {
      return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Failed to encode share card PNG.'));
        }, 'image/png');
      });
    }
    if (typeof canvas.convertToBlob === 'function') {
      return canvas.convertToBlob({ type: 'image/png' });
    }
    return Promise.reject(new Error('Canvas PNG export is not supported in this environment.'));
  }

  function drawViewport(ctx, boardCanvas, opticalCanvas, gpuScene = false) {
    const padX = 1;
    const padY = 1;
    const vpW = CARD_W - 2;
    const vpH = VIEWPORT_H - 1;

    ctx.save();
    ctx.beginPath();
    ctx.rect(padX, padY, vpW, vpH);
    ctx.clip();

    ctx.fillStyle = COLOR_BG;
    ctx.fillRect(padX, padY, vpW, vpH);

    ctx.imageSmoothingEnabled = true;
    if ('imageSmoothingQuality' in ctx) {
      ctx.imageSmoothingQuality = 'high';
    }

    const hasBoard = hasDrawableDimensions(boardCanvas);
    const hasOptical = hasDrawableDimensions(opticalCanvas);

    let destRect = null;
    if (hasBoard) {
      const sw = boardCanvas.width || boardCanvas.naturalWidth;
      const sh = boardCanvas.height || boardCanvas.naturalHeight;
      destRect = computeContainRect(sw, sh, padX, padY, vpW, vpH);
    }

    const drawBoard = () => {
      if (!hasBoard || !destRect) return;
      try {
        ctx.drawImage(boardCanvas, destRect.x, destRect.y, destRect.w, destRect.h);
      } catch {
        // Ignore tainted or unready canvas source.
      }
    };

    const drawOptical = (compositeOp) => {
      if (!hasOptical) return;
      const ow = opticalCanvas.width || opticalCanvas.naturalWidth;
      const oh = opticalCanvas.height || opticalCanvas.naturalHeight;
      const optRect = destRect || computeContainRect(ow, oh, padX, padY, vpW, vpH);
      ctx.save();
      ctx.globalCompositeOperation = compositeOp;
      try {
        ctx.drawImage(opticalCanvas, optRect.x, optRect.y, optRect.w, optRect.h);
      } catch {
        // Ignore unready optical canvas.
      }
      ctx.restore();
    };

    if (gpuScene) {
      drawOptical('source-over');
      drawBoard();
    } else {
      drawBoard();
      drawOptical('screen');
    }

    // Subtle bottom optical-bench vignette transitioning into the engraved plaque.
    const vignette = ctx.createLinearGradient(0, VIEWPORT_H - 28, 0, VIEWPORT_H);
    vignette.addColorStop(0, 'rgba(14, 19, 16, 0)');
    vignette.addColorStop(1, 'rgba(14, 19, 16, 0.42)');
    ctx.fillStyle = vignette;
    ctx.fillRect(padX, VIEWPORT_H - 28, vpW, 28);

    ctx.restore();
  }

  function drawPlaque(ctx, { title, medalName, medalKey, scoreLabel, rankLabel, streakText, urlLabel }) {
    // Anodized-steel plaque base.
    ctx.fillStyle = COLOR_PLAQUE_BG;
    ctx.fillRect(0, PLAQUE_Y, CARD_W, PLAQUE_H);

    const sheen = ctx.createLinearGradient(0, PLAQUE_Y, 0, CARD_H);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0.025)');
    sheen.addColorStop(0.5, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(1, 'rgba(0, 0, 0, 0.14)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, PLAQUE_Y, CARD_W, PLAQUE_H);

    // 1px top highlight bevel.
    ctx.strokeStyle = COLOR_PLAQUE_HIGHLIGHT;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(1, PLAQUE_Y + 0.5);
    ctx.lineTo(CARD_W - 1, PLAQUE_Y + 0.5);
    ctx.stroke();

    const plaqueCenterY = PLAQUE_Y + PLAQUE_H * 0.5;
    const leftX = 36;
    const rightX = CARD_W - 36;

    // Right: subtle monospace URL label.
    const urlStr = String(urlLabel || 'play.jkool.dev').trim();
    ctx.save();
    ctx.font = '500 15px ' + FONT_MONO;
    ctx.fillStyle = COLOR_TEXT_MUTED;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const urlW = urlStr ? ctx.measureText(urlStr).width : 0;
    if (urlStr) {
      ctx.fillText(urlStr, rightX, plaqueCenterY);
    }
    ctx.restore();

    // Left: Force Chains micro-label + puzzle title.
    const dividerLeftX = 484;
    const titleMaxW = dividerLeftX - leftX - 24;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    ctx.font = '600 11px ' + FONT_MONO;
    ctx.fillStyle = COLOR_TEXT_MUTED;
    ctx.fillText('FORCE CHAINS', leftX, PLAQUE_Y + 40);

    ctx.font = '600 26px ' + FONT_SANS;
    ctx.fillStyle = COLOR_TEXT_PRIMARY;
    const displayTitle = truncateText(ctx, title || 'Arch Solution', titleMaxW);
    ctx.fillText(displayTitle, leftX, PLAQUE_Y + 75);
    ctx.restore();

    // Subtle vertical divider between left and middle sections.
    ctx.strokeStyle = COLOR_DIVIDER;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(dividerLeftX + 0.5, PLAQUE_Y + 24);
    ctx.lineTo(dividerLeftX + 0.5, CARD_H - 24);
    ctx.stroke();

    // Middle: medal dot + medalName + scoreLabel (+ optional rankLabel & streakText).
    const midStartX = dividerLeftX + 28;
    const midEndX = rightX - urlW - (urlStr ? 32 : 0);
    const midMaxW = Math.max(120, midEndX - midStartX);

    const medalStr = String(medalName || '').trim();
    const scoreStr = String(scoreLabel || '').trim();
    const rankStr = String(rankLabel || '').trim();
    const streakStr = String(streakText || '').trim();
    const hasSecondRow = Boolean(rankStr || streakStr);

    const primaryY = hasSecondRow ? PLAQUE_Y + 42 : plaqueCenterY;
    const secondaryY = PLAQUE_Y + 74;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    let cursorX = midStartX;

    if (medalKey || medalStr) {
      const dotColor = resolveMedalColor(medalKey, medalStr);
      const dotR = 6.5;
      const dotCx = cursorX + dotR;

      // Subtle metallic halo.
      ctx.beginPath();
      ctx.arc(dotCx, primaryY, dotR + 3, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dotCx, primaryY, dotR, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();

      cursorX = dotCx + dotR + 12;
    }

    if (medalStr) {
      ctx.font = '600 18px ' + FONT_SANS;
      ctx.fillStyle = COLOR_TEXT_PRIMARY;
      const avail = Math.max(60, midEndX - cursorX);
      const fittedMedal = truncateText(ctx, medalStr, avail);
      ctx.fillText(fittedMedal, cursorX, primaryY);
      cursorX += ctx.measureText(fittedMedal).width;
    }

    if (scoreStr) {
      if (medalStr) {
        ctx.font = '500 16px ' + FONT_MONO;
        ctx.fillStyle = COLOR_TEXT_MUTED;
        const sep = ' \u00b7 ';
        ctx.fillText(sep, cursorX, primaryY);
        cursorX += ctx.measureText(sep).width;
      }
      ctx.font = '500 16px ' + FONT_MONO;
      ctx.fillStyle = COLOR_TEXT_SECONDARY;
      const avail = Math.max(40, midEndX - cursorX);
      const fittedScore = truncateText(ctx, scoreStr, avail);
      ctx.fillText(fittedScore, cursorX, primaryY);
    }

    if (hasSecondRow) {
      let subX = midStartX;
      if (rankStr) {
        ctx.font = '600 14px ' + FONT_MONO;
        ctx.fillStyle = COLOR_TEXT_RANK;
        const fittedRank = truncateText(ctx, rankStr, midMaxW);
        ctx.fillText(fittedRank, subX, secondaryY);
        subX += ctx.measureText(fittedRank).width;
      }
      if (streakStr) {
        if (rankStr) {
          ctx.font = '500 14px ' + FONT_MONO;
          ctx.fillStyle = COLOR_TEXT_MUTED;
          const sep = ' \u00b7 ';
          ctx.fillText(sep, subX, secondaryY);
          subX += ctx.measureText(sep).width;
        }
        ctx.font = '500 14px ' + FONT_MONO;
        ctx.fillStyle = COLOR_TEXT_MUTED;
        const avail = Math.max(40, midEndX - subX);
        const fittedStreak = truncateText(ctx, streakStr, avail);
        ctx.fillText(fittedStreak, subX, secondaryY);
      }
    }

    ctx.restore();
  }

  function renderShareCardBlob({
    boardCanvas,
    opticalCanvas,
    gpuScene = false,
    title,
    medalName,
    medalKey,
    scoreLabel,
    rankLabel,
    streakText,
    urlLabel = 'play.jkool.dev'
  } = {}) {
    if (typeof document === 'undefined') {
      return Promise.reject(new Error('renderShareCardBlob requires a browser DOM environment.'));
    }

    const canvas = document.createElement('canvas');
    canvas.width = CARD_W;
    canvas.height = CARD_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return Promise.reject(new Error('2D canvas context is unavailable.'));
    }

    // Background base.
    ctx.fillStyle = COLOR_BG;
    ctx.fillRect(0, 0, CARD_W, CARD_H);

    // Top 565px viewport.
    drawViewport(ctx, boardCanvas, opticalCanvas, Boolean(gpuScene));

    // Bottom 110px anodized-steel plaque.
    drawPlaque(ctx, {
      title,
      medalName,
      medalKey,
      scoreLabel,
      rankLabel,
      streakText,
      urlLabel
    });

    // Subtle calibrated 1px hairline border framing the full card.
    ctx.strokeStyle = COLOR_BORDER;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, CARD_W - 1, CARD_H - 1);

    return canvasToPngBlob(canvas);
  }

  function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    link.rel = 'noopener';
    const host = document.body || document.documentElement;
    if (host) {
      host.appendChild(link);
      link.click();
      link.remove();
    } else {
      link.click();
    }
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // Ignore revoke errors.
      }
    }, 10000);
  }

  async function shareOrDownloadArch(opts = {}) {
    const blob = opts.blob instanceof Blob ? opts.blob : await renderShareCardBlob(opts);
    const slug = slugify(opts.slug || opts.title || 'arch');
    const filename = 'force-chains-' + slug + '.png';
    const file = typeof File !== 'undefined'
      ? new File([blob], filename, { type: 'image/png' })
      : null;

    const nav = typeof navigator !== 'undefined' ? navigator : null;

    // 1. Mobile / Web Share API with file support.
    if (file && nav && typeof nav.share === 'function' && typeof nav.canShare === 'function') {
      let canShareFiles = false;
      try {
        canShareFiles = Boolean(nav.canShare({ files: [file] }));
      } catch {
        canShareFiles = false;
      }

      if (canShareFiles) {
        const shareData = { files: [file] };
        if (opts.title) shareData.title = String(opts.title);
        if (opts.shareText) shareData.text = String(opts.shareText);
        if (opts.shareUrl) shareData.url = String(opts.shareUrl);
        try {
          await nav.share(shareData);
          return { method: 'share' };
        } catch (err) {
          if (err && err.name === 'AbortError') {
            throw err;
          }
          // Fall through to clipboard/download on non-cancel share failures.
        }
      }
    }

    // 2. Desktop clipboard image write (with optional plain text companion).
    if (nav && nav.clipboard && typeof nav.clipboard.write === 'function' && typeof ClipboardItem !== 'undefined') {
      const hasShareText = Boolean(opts.shareText);
      if (hasShareText) {
        try {
          const textBlob = new Blob([String(opts.shareText)], { type: 'text/plain' });
          await nav.clipboard.write([
            new ClipboardItem({
              'image/png': blob,
              'text/plain': textBlob
            })
          ]);
          return { method: 'clipboard' };
        } catch {
          // Some browsers reject multi-type ClipboardItem; retry with image/png only.
        }
      }

      try {
        await nav.clipboard.write([
          new ClipboardItem({ 'image/png': blob })
        ]);
        return { method: 'clipboard' };
      } catch {
        // Fall through to download fallback.
      }
    }

    // 3. Fallback: best-effort copy shareText to clipboard + trigger PNG download.
    if (opts.shareText && nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
      try {
        await nav.clipboard.writeText(String(opts.shareText));
      } catch {
        // Clipboard text write is optional during download fallback.
      }
    }

    triggerBlobDownload(blob, filename);
    return { method: 'download' };
  }

  function formatNextDailyCountdown(now = new Date()) {
    const date = now instanceof Date ? now : new Date(now);
    const validDate = Number.isNaN(date.getTime()) ? new Date() : date;
    const nextUtcMidnight = Date.UTC(
      validDate.getUTCFullYear(),
      validDate.getUTCMonth(),
      validDate.getUTCDate() + 1,
      0,
      0,
      0,
      0
    );
    const remainingMs = Math.max(0, nextUtcMidnight - validDate.getTime());
    const totalMinutes = Math.floor(remainingMs / 60000);
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return 'Next Daily in ' + hours + 'h ' + minutes + 'm';
  }

  const api = {
    renderShareCardBlob,
    shareOrDownloadArch,
    formatNextDailyCountdown
  };

  root.forceShareCard = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
