/**
 * demoPlayer.js — 60 fps Visual Video-Style Auto-Demo Player for Vector Addition & Resolution
 *
 * Animates a simulated walkthrough onto #demo-video-canvas:
 *   - Standard Mode: drag tip handle to change B, watch Triangle head-to-tail slide & resultant R, hover to expand value + Smartboard ink
 *   - Custom Mode: spawn + Vector, + Anchor Node, + Equilibrant (-R), 2-finger Smartboard Pinch scaling, and closed force equilibrium
 */

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function easeInOut(t) {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) ** 2) / 2;
}

function drawCursor(ctx, x, y, clicking = false, ripple = 0) {
  if (ripple > 0 && ripple < 1) {
    ctx.save();
    ctx.strokeStyle = `rgba(37, 99, 235, ${1 - ripple})`;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(x, y, 8 + ripple * 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.save();
  ctx.translate(x, y);
  if (clicking) ctx.scale(0.86, 0.86);
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 17);
  ctx.lineTo(5, 13.5);
  ctx.lineTo(9, 20.5);
  ctx.lineTo(12, 19);
  ctx.lineTo(8, 12);
  ctx.lineTo(14, 12);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawTouchFinger(ctx, x, y, label = '') {
  ctx.save();
  ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
  ctx.strokeStyle = '#2563eb';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(x, y, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#2563eb';
  ctx.beginPath();
  ctx.arc(x, y, 5.5, 0, Math.PI * 2);
  ctx.fill();

  if (label) {
    ctx.font = '700 10px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(label, x, y - 20);
  }
  ctx.restore();
}

function drawGridBg(ctx, W, H, ox, oy, step = 28) {
  ctx.save();
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.08)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = ox % step; x < W; x += step) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, H);
  }
  for (let y = oy % step; y < H; y += step) {
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
  }
  ctx.stroke();

  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(12, oy);
  ctx.lineTo(W - 12, oy);
  ctx.moveTo(ox, 12);
  ctx.lineTo(ox, H - 12);
  ctx.stroke();
  ctx.restore();
}

function drawMiniVec(ctx, x1, y1, dx, dy, color, label, lineWidth = 3, dashed = false) {
  const len = Math.hypot(dx, dy);
  if (len < 4) return;
  const ux = dx / len;
  const uy = dy / len;
  const x2 = x1 + dx;
  const y2 = y1 + dy;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  if (dashed) ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - ux * 7, y2 - uy * 7);
  ctx.stroke();
  if (dashed) ctx.setLineDash([]);

  const px = -uy;
  const py = ux;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - ux * 9 + px * 4.5, y2 - uy * 9 + py * 4.5);
  ctx.lineTo(x2 - ux * 9 - px * 4.5, y2 - uy * 9 - py * 4.5);
  ctx.closePath();
  ctx.fill();

  if (label) {
    ctx.font = '700 11px Inter, sans-serif';
    const tx = x2 + ux * 15;
    const ty = y2 + uy * 15;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(tx - tw * 0.5 - 5, ty - 9, tw + 10, 18, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, tx, ty + 0.5);
  }
  ctx.restore();
}

export function createVideoDemoPlayer({
  layerEl,
  canvas,
  captionEl,
  titleEl,
  modePillEl,
  skipBtn,
  playPauseBtn,
  replayBtn,
  doneBtn,
  timelineEl,
  timelineFillEl,
  timeLabelEl,
  onComplete
}) {
  const ctx = canvas.getContext('2d');
  let active = false;
  let playing = false;
  let mode = 'standard';
  let elapsed = 0;
  let duration = 9.0;
  let lastTs = 0;
  let rafId = 0;

  function formatSec(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function renderStandardFrame(W, H, t) {
    const ox = W * 0.24;
    const oy = H * 0.72;
    drawGridBg(ctx, W, H, ox, oy, 28);

    // Vector A: fixed (140, -34)
    const ax = 152;
    const ay = -34;
    drawMiniVec(ctx, ox, oy, ax, ay, '#2563eb', 'A', 3.2);

    // 0-3s: Drag B tip from angle 45 -> 95 deg
    const dragFrac = clamp01((t - 0.5) / 2.2);
    const bAng = t < 0.5 ? 42 : lerp(42, 88, easeInOut(dragFrac));
    const bRad = (bAng * Math.PI) / 180;
    const bLen = 118;
    const bx = Math.cos(bRad) * bLen;
    const by = -Math.sin(bRad) * bLen;

    // 3-6s: Triangle slide of B from origin to tip of A
    const slideT = t < 3.0 ? 0 : easeInOut(clamp01((t - 3.0) / 1.4));
    const curBx1 = lerp(ox, ox + ax, slideT);
    const curBy1 = lerp(oy, oy + ay, slideT);

    // Faint ghost B at origin once sliding starts
    if (slideT > 0.05) {
      drawMiniVec(ctx, ox, oy, bx, by, 'rgba(100,116,139,0.45)', '', 2, true);
    }

    drawMiniVec(ctx, curBx1, curBy1, bx, by, '#ea580c', 'B', 3.2);

    // Visible grab handle on B's tip
    const bTipX = curBx1 + bx;
    const bTipY = curBy1 + by;
    ctx.save();
    ctx.strokeStyle = '#ea580c';
    ctx.fillStyle = 'rgba(234,88,12,0.16)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bTipX, bTipY, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Resultant R draws from 4.4s to 6.0s
    const rT = t < 4.4 ? 0 : easeInOut(clamp01((t - 4.4) / 1.4));
    const rx = ax + bx;
    const ry = ay + by;
    const hoveringR = t >= 6.4 && t <= 8.7;
    if (rT > 0.02) {
      drawMiniVec(
        ctx,
        ox,
        oy,
        rx * rT,
        ry * rT,
        '#dc2626',
        rT > 0.4 ? (hoveringR ? 'R = 7.9 @ 39.2°' : 'R') : '',
        4.2
      );
    }

    // Angle arc at origin
    ctx.save();
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(ox, oy, 38, -bRad, Math.atan2(-ay, ax) * -1, false);
    ctx.stroke();
    ctx.restore();

    // Smartboard ink highlight from 6.4s
    if (t >= 6.6) {
      const inkP = clamp01((t - 6.6) / 1.4);
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(ox + rx, oy + ry, 24, -0.8, -0.8 + inkP * Math.PI * 1.9);
      ctx.stroke();
      ctx.restore();
    }

    if (t < 3.0) {
      drawCursor(ctx, bTipX + 2, bTipY + 2, t >= 0.45 && t <= 2.75, t < 0.6 ? t / 0.6 : 0);
      captionEl.textContent = '1/3 • Drag any circular vector tip handle (or use sliders) to set magnitude & angle';
    } else if (t < 6.2) {
      captionEl.textContent = '2/3 • Watch head-to-tail Triangle / Parallelogram construction & resultant R draw in';
    } else {
      drawCursor(ctx, ox + rx * 0.9, oy + ry * 0.9, false, 0);
      captionEl.textContent = '3/3 • Hover any arrow tip to expand exact values — or annotate with Smartboard Pen!';
    }
  }

  function renderCustomFrame(W, H, t) {
    const ox = W * 0.36;
    const oy = H * 0.56;
    drawGridBg(ctx, W, H, ox, oy, 26);

    // Top toolbar pills
    const pills = ['+ Vector', '+ Anchor Node', '+ Equilibrant (-R)', '3-Force Knot'];
    let px = 16;
    const activeToolIdx = t < 3.2 ? Math.min(3, Math.floor(t / 0.8)) : (t >= 6.4 && t < 8.4 ? 2 : -1);
    for (let i = 0; i < pills.length; i++) {
      ctx.font = '700 10.5px Inter, sans-serif';
      const pw = ctx.measureText(pills[i]).width + 16;
      const hi = i === activeToolIdx;
      ctx.fillStyle = hi ? '#dbeafe' : '#f1f5f9';
      ctx.strokeStyle = hi ? '#2563eb' : '#cbd5e1';
      ctx.lineWidth = hi ? 1.8 : 1;
      ctx.beginPath();
      ctx.roundRect(px, 12, pw, 26, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = hi ? '#1d4ed8' : '#334155';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pills[i], px + pw * 0.5, 25);
      px += pw + 8;
    }

    // Pinch scaling factor for F1 during t = 3.2..6.2s
    const pinchFrac = t < 3.2 ? 0 : (t < 6.2 ? easeInOut((t - 3.2) / 2.8) : 1);
    const f1Len = lerp(82, 126, pinchFrac);
    const f1dx = f1Len * Math.cos(25 * Math.PI / 180);
    const f1dy = -f1Len * Math.sin(25 * Math.PI / 180);

    const f2dx = 104 * Math.cos(128 * Math.PI / 180);
    const f2dy = -104 * Math.sin(128 * Math.PI / 180);

    // Anchor node at (ox, oy)
    ctx.save();
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(ox, oy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    drawMiniVec(ctx, ox, oy, f1dx, f1dy, '#2563eb', 'F1', 3.4);
    if (t >= 0.8) {
      drawMiniVec(ctx, ox, oy, f2dx, f2dy, '#ea580c', 'F2', 3.2);
    }

    // Net vector before equilibrant vs after equilibrant (-R)
    const netDx = f1dx + f2dx;
    const netDy = f1dy + f2dy;
    const eqFrac = t < 6.4 ? 0 : easeInOut(clamp01((t - 6.4) / 1.5));

    if (t >= 1.4 && eqFrac < 0.96) {
      drawMiniVec(ctx, ox, oy, netDx, netDy, '#dc2626', 'R', 4.0, false);
    }

    if (eqFrac > 0.02) {
      drawMiniVec(ctx, ox, oy, -netDx * eqFrac, -netDy * eqFrac, '#0d9488', eqFrac > 0.5 ? '-R' : '', 3.4);
    }

    if (t >= 8.2) {
      ctx.save();
      ctx.fillStyle = '#dcfce7';
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(W * 0.5 - 125, 48, 250, 26, 999);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#166534';
      ctx.font = '700 11px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Equilibrium: ΣF = 0 (Polygon closes)', W * 0.5, 61);
      ctx.restore();
    }

    if (t < 3.2) {
      captionEl.textContent = '1/3 • Spawn custom vectors, anchor nodes & templates onto the grid';
    } else if (t < 6.4) {
      const spread = lerp(18, 46, pinchFrac);
      const midX = ox + f1dx * 0.65;
      const midY = oy + f1dy * 0.65;
      drawTouchFinger(ctx, midX - spread, midY - spread * 0.35, 'Touch 1');
      drawTouchFinger(ctx, midX + spread, midY + spread * 0.35, 'Touch 2');
      captionEl.textContent = '2/3 • Smartboard 2-Finger Pinch: resize selected vector or zoom grid';
    } else {
      captionEl.textContent = '3/3 • Click + Equilibrant (-R) to balance any force system to ΣF = 0!';
    }
  }

  function renderFrame() {
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(320, rect.width || 680);
    const H = Math.max(220, rect.height || 360);
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);

    if (mode === 'custom') renderCustomFrame(W, H, elapsed);
    else renderStandardFrame(W, H, elapsed);

    ctx.restore();

    const pct = clamp01(elapsed / duration) * 100;
    timelineFillEl.style.width = `${pct.toFixed(1)}%`;
    timelineEl.setAttribute('aria-valuenow', String(Math.round(pct)));
    timeLabelEl.textContent = `${formatSec(elapsed)} / ${formatSec(duration)}`;
  }

  function tick(ts) {
    if (!active) return;
    if (playing) {
      if (lastTs === 0) lastTs = ts;
      const dt = Math.min(0.05, (ts - lastTs) / 1000);
      lastTs = ts;
      elapsed += dt;
      if (elapsed >= duration) {
        elapsed = duration;
        playing = false;
        playPauseBtn.textContent = 'Play';
      }
      renderFrame();
    } else {
      lastTs = ts;
    }
    rafId = requestAnimationFrame(tick);
  }

  function start(targetMode) {
    mode = targetMode === 'custom' ? 'custom' : 'standard';
    duration = mode === 'custom' ? 11.0 : 9.0;
    elapsed = 0;
    playing = true;
    active = true;
    lastTs = 0;

    modePillEl.textContent = mode === 'custom' ? 'Custom Demo' : 'Standard Demo';
    titleEl.textContent =
      mode === 'custom'
        ? 'Custom Vector Workbench & Smartboard Demo'
        : 'Vector Addition & Resolution — Visual Auto Demo';
    playPauseBtn.textContent = 'Pause';
    layerEl.classList.remove('hidden');

    renderFrame();
    if (rafId) cancelAnimationFrame(rafId);
    rafId = requestAnimationFrame(tick);
  }

  function stop(completed = false) {
    if (!active) return;
    active = false;
    playing = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    layerEl.classList.add('hidden');
    if (onComplete) onComplete({ mode, completed });
  }

  skipBtn.addEventListener('click', () => stop(false));
  doneBtn.addEventListener('click', () => stop(true));
  playPauseBtn.addEventListener('click', () => {
    if (elapsed >= duration) elapsed = 0;
    playing = !playing;
    playPauseBtn.textContent = playing ? 'Pause' : 'Play';
    lastTs = 0;
  });
  replayBtn.addEventListener('click', () => {
    elapsed = 0;
    playing = true;
    playPauseBtn.textContent = 'Pause';
    lastTs = 0;
    renderFrame();
  });

  function seekFromEvent(e) {
    const rect = timelineEl.getBoundingClientRect();
    const frac = clamp01((e.clientX - rect.left) / Math.max(1, rect.width));
    elapsed = frac * duration;
    renderFrame();
  }
  timelineEl.addEventListener('pointerdown', seekFromEvent);
  layerEl.addEventListener('click', (e) => {
    if (e.target === layerEl) stop(false);
  });

  return {
    start,
    stop,
    isActive: () => active
  };
}
