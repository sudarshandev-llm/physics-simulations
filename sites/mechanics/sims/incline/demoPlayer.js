/**
 * demoPlayer.js — 60 fps Visual Video-Style Auto-Demo Player for Block on an Incline
 *
 * Animates a simulated walkthrough onto #demo-video-canvas:
 *   - Standard Mode: drag top corner angle knob, watch block breakaway & FBD forces, Smartboard ink pen
 *   - Custom Mode: spawn Circle / Sphere / Ring / Block / Patch, 2-finger smartboard pinch tilt/scale, live Shape Race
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

function drawMiniVec(ctx, x1, y1, dx, dy, color, label) {
  const len = Math.hypot(dx, dy);
  if (len < 4) return;
  const ux = dx / len;
  const uy = dy / len;
  const x2 = x1 + dx;
  const y2 = y1 + dy;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2 - ux * 6, y2 - uy * 6);
  ctx.stroke();

  const px = -uy;
  const py = ux;
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - ux * 8 + px * 4, y2 - uy * 8 + py * 4);
  ctx.lineTo(x2 - ux * 8 - px * 4, y2 - uy * 8 - py * 4);
  ctx.closePath();
  ctx.fill();

  if (label) {
    ctx.font = '700 11px Inter, sans-serif';
    const tx = x2 + ux * 12;
    const ty = y2 + uy * 12;
    const tw = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.roundRect(tx - tw * 0.5 - 4, ty - 8, tw + 8, 16, 4);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, tx, ty);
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
    // Timeline: 0-3s drag angle 16 -> 36 deg, 3-6.4s slide down, 6.4-9s smartboard ink + hover readout
    const dragFrac = clamp01((t - 0.5) / 2.2);
    const angleDeg = t < 0.5 ? 16 : lerp(16, 36, easeInOut(dragFrac));
    const rad = (angleDeg * Math.PI) / 180;

    const pivotX = W * 0.14;
    const groundY = H * 0.80;
    const slopePx = W * 0.66;
    const topX = pivotX + Math.cos(rad) * slopePx;
    const topY = groundY - Math.sin(rad) * slopePx;

    // Ground
    ctx.fillStyle = 'rgba(148,163,184,0.16)';
    ctx.fillRect(0, groundY, W, H - groundY);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(16, groundY);
    ctx.lineTo(W - 16, groundY);
    ctx.stroke();

    // Wedge + faint vertical edge + angle arc
    ctx.fillStyle = 'rgba(100,116,139,0.12)';
    ctx.beginPath();
    ctx.moveTo(pivotX, groundY);
    ctx.lineTo(topX, groundY);
    ctx.lineTo(topX, topY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(51,65,85,0.15)';
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(topX, groundY);
    ctx.lineTo(topX, topY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(pivotX, groundY);
    ctx.lineTo(topX, topY);
    ctx.stroke();

    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pivotX, groundY, 42, -rad, 0, false);
    ctx.stroke();
    ctx.fillStyle = '#2563eb';
    ctx.font = '700 12px Inter, sans-serif';
    ctx.fillText(`θ=${angleDeg.toFixed(0)}°`, pivotX + 48, groundY - 12);

    // Top Knob
    ctx.fillStyle = t >= 0.4 && t <= 2.9 ? '#1d4ed8' : '#334155';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(topX, topY, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Block slides smoothly from 17% below apex down to bottom
    const slideT = clamp01((t - 3.0) / 3.2);
    const sFrac = lerp(0.83, 0.14, easeInOut(slideT));
    const surfX = pivotX + Math.cos(rad) * slopePx * sFrac;
    const surfY = groundY - Math.sin(rad) * slopePx * sFrac;
    const bh = 28;
    const bw = 38;
    const bx = surfX - Math.sin(rad) * (bh * 0.5);
    const by = surfY - Math.cos(rad) * (bh * 0.5);

    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(-rad);
    ctx.fillStyle = '#2563eb';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-bw * 0.5, -bh * 0.5, bw, bh, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 11px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('5.0kg', 0, 0);
    ctx.restore();

    // Clean short vectors (hover expands mg -> mg=49.0N around t=6.8s)
    const normUx = -Math.sin(rad);
    const normUy = -Math.cos(rad);
    const downUx = -Math.cos(rad);
    const downUy = Math.sin(rad);
    const hoveringVec = t >= 6.4 && t <= 8.6;
    drawMiniVec(ctx, bx, by, 0, 56, '#dc2626', hoveringVec ? 'mg = 49.0 N' : 'mg');
    drawMiniVec(ctx, surfX, surfY, normUx * 68, normUy * 68, '#16a34a', 'N');
    drawMiniVec(ctx, surfX - downUx * 16, surfY - downUy * 16, -downUx * 34, -downUy * 34, '#7c3aed', 'f');

    // Mini FBD Inset card in bottom-right
    const fx = W - 118;
    const fy = H * 0.25;
    ctx.fillStyle = 'rgba(248, 250, 252, 0.94)';
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(fx - 54, fy - 52, 108, 104, 8);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#475569';
    ctx.font = '700 10px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('FBD Panel', fx, fy - 38);
    drawMiniVec(ctx, fx, fy, 0, 32, '#dc2626', 'mg=49N');
    drawMiniVec(ctx, fx, fy, normUx * 34, normUy * 34, '#16a34a', 'N');
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(fx, fy, 4, 0, Math.PI * 2);
    ctx.fill();

    // Smartboard ink annotation + simulated cursor
    if (t >= 6.0) {
      const inkP = clamp01((t - 6.0) / 1.4);
      ctx.save();
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(pivotX + 18, groundY - 8, 36, -0.9, -0.9 + inkP * 2.1);
      ctx.stroke();
      ctx.restore();
    }

    if (t < 3.0) {
      drawCursor(ctx, topX + 3, topY + 2, t >= 0.45 && t <= 2.7, t < 0.6 ? (t / 0.6) : 0);
      captionEl.textContent = '1/3 • Drag the circular top handle (or slider) to set incline angle θ';
    } else if (t < 6.2) {
      captionEl.textContent = '2/3 • Watch sliding motion with clean outward vectors & live FBD panel';
    } else {
      drawCursor(ctx, bx + 2, by + 56, false, 0);
      captionEl.textContent = '3/3 • Hover any arrow tip to expand exact force values — or sketch with Smartboard Pen!';
    }
  }

  function renderCustomFrame(W, H, t) {
    // 0-3.2s: spawn Circle + Sphere + Ring + Block & Sandpaper patch
    // 3.2-6.2s: 2-finger Smartboard Pinch tilting ramp & scaling Circle radius
    // 6.2-11.0s: Rolling vs Sliding Shape Race + rotating spokes + rankings!
    const pinchFrac = t < 3.2 ? 0 : (t < 6.0 ? easeInOut((t - 3.2) / 2.6) : 1);
    const ang1 = lerp(22, 34, pinchFrac);
    const rad1 = (ang1 * Math.PI) / 180;
    const ang2 = 7;
    const rad2 = (ang2 * Math.PI) / 180;

    const pivotX = W * 0.14;
    const groundY = H * 0.80;
    const l2Px = W * 0.25;
    const l1Px = W * 0.44;
    const hingeX = pivotX + Math.cos(rad2) * l2Px;
    const hingeY = groundY - Math.sin(rad2) * l2Px;
    const topX = hingeX + Math.cos(rad1) * l1Px;
    const topY = hingeY - Math.sin(rad1) * l1Px;

    // Toolbar preview strip at top
    const pills = ['Shape: Circle', 'Shape: Sphere', 'Shape: Block', '+ Ice Patch', '+ Sandpaper'];
    let px = 16;
    const activeToolIdx = Math.min(4, Math.floor(t / 0.55));
    for (let i = 0; i < pills.length; i++) {
      ctx.font = '700 10.5px Inter, sans-serif';
      const pw = ctx.measureText(pills[i]).width + 16;
      const hi = t < 3.1 && i === activeToolIdx;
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

    // Ground & 2-Segment Track
    ctx.fillStyle = 'rgba(148,163,184,0.16)';
    ctx.fillRect(0, groundY, W, H - groundY);
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(14, groundY);
    ctx.lineTo(W - 14, groundY);
    ctx.stroke();

    ctx.fillStyle = 'rgba(100,116,139,0.12)';
    ctx.beginPath();
    ctx.moveTo(pivotX, groundY);
    ctx.lineTo(hingeX, hingeY);
    ctx.lineTo(topX, topY);
    ctx.lineTo(topX, groundY);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(pivotX, groundY);
    ctx.lineTo(hingeX, hingeY);
    ctx.lineTo(topX, topY);
    ctx.stroke();

    // Sandpaper patch along lower segment
    if (t >= 2.2) {
      ctx.strokeStyle = '#7c3aed';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(lerp(pivotX, hingeX, 0.25), lerp(groundY, hingeY, 0.25));
      ctx.lineTo(lerp(pivotX, hingeX, 0.85), lerp(groundY, hingeY, 0.85));
      ctx.stroke();
      ctx.fillStyle = '#7c3aed';
      ctx.font = '700 10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Sandpaper μ=0.72', lerp(pivotX, hingeX, 0.55), lerp(groundY, hingeY, 0.55) + 16);
    }

    // Helper along track s in [0..1] (0 = near top, 1 = bottom)
    const ptAt = (u) => {
      if (u <= 0.64) {
        const k = 1 - (u / 0.64) * 0.86;
        return { x: lerp(hingeX, topX, k), y: lerp(hingeY, topY, k), rad: rad1 };
      }
      const k = 1 - (u - 0.64) / 0.36;
      return { x: lerp(pivotX, hingeX, k), y: lerp(groundY, hingeY, k), rad: rad2 };
    };

    const raceT = clamp01((t - 6.0) / 4.4);
    const rCircle = lerp(15, 21, pinchFrac);

    // Single Rolling Disk on Two-Segment Ramp (pinch scaled!)
    const cp = ptAt(0.05 + raceT * 0.86);
    const cx = cp.x - Math.sin(cp.rad) * rCircle;
    const cy = cp.y - Math.cos(cp.rad) * rCircle;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-raceT * 15);
    ctx.fillStyle = '#16a34a';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, rCircle, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.beginPath();
    ctx.moveTo(-rCircle * 0.7, 0);
    ctx.lineTo(rCircle * 0.7, 0);
    ctx.moveTo(0, -rCircle * 0.7);
    ctx.lineTo(0, rCircle * 0.7);
    ctx.stroke();
    ctx.restore();

    // Smartboard 2-Finger Pinch Indicator during t = 3.2..6.0s
    if (t >= 3.2 && t <= 6.0) {
      const spread = lerp(18, 46, pinchFrac);
      drawTouchFinger(ctx, cx - spread, cy - spread * 0.45, 'Touch 1');
      drawTouchFinger(ctx, cx + spread, cy + spread * 0.45, 'Touch 2');
      captionEl.textContent = '2/3 • Smartboard 2-Finger Pinch: spread/pinch to resize Circle or tilt ramp angle!';
    } else if (t < 3.2) {
      captionEl.textContent = '1/3 • Choose single mass shape (Block, Circle, Sphere, Ring, Hex) + Ice/Sandpaper Patches';
    } else {
      captionEl.textContent = '3/3 • Hit Play to roll & slide across the 2-segment ramp and Sandpaper friction zone!';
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
        ? 'Custom Shapes, Ramps & Smartboard Demo'
        : 'Block on an Incline — Visual Auto Demo';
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
