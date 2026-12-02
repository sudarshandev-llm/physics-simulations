/**
 * demoPlayer.js — 60 fps Visual Video-Style Auto-Demo Player for 1D Collisions
 *
 * Animates a simulated walkthrough onto #demo-video-canvas:
 *   - Standard Mode (9.0s): Drag block/velocity handle on metallic air-track, watch realistic cart collision + shockwave + Before/After Bar Chart
 *   - Custom Mode (11.0s): Spawn + Cart, + Sphere, + Spring Bumper, Smartboard 2-finger pinch mass resize, and Newton's Cradle multi-body impact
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

function drawAirTrack(ctx, W, railY) {
  ctx.save();
  const railGrad = ctx.createLinearGradient(0, railY, 0, railY + 26);
  railGrad.addColorStop(0, '#cbd5e1');
  railGrad.addColorStop(0.25, '#94a3b8');
  railGrad.addColorStop(0.7, '#64748b');
  railGrad.addColorStop(1, '#334155');
  ctx.fillStyle = railGrad;
  ctx.fillRect(24, railY, W - 48, 22);

  // Specular top edge highlight
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(24, railY, W - 48, 2);

  // Air-track ruler ticks
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let x = 44; x < W - 44; x += 28) {
    ctx.moveTo(x, railY + 3);
    ctx.lineTo(x, railY + 10);
  }
  ctx.stroke();
  ctx.restore();
}

function drawSpokedWheel(ctx, cx, cy, r, angle) {
  ctx.save();
  ctx.fillStyle = '#1e293b';
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.3;
  for (let i = 0; i < 3; i += 1) {
    const a = angle + (i * Math.PI) / 3;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r * 0.72), cy + Math.sin(a) * (r * 0.72));
    ctx.lineTo(cx - Math.cos(a) * (r * 0.72), cy - Math.sin(a) * (r * 0.72));
    ctx.stroke();
  }

  ctx.fillStyle = '#f8fafc';
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.25, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawDemoCart(ctx, cx, railY, w, h, color, label, wheelAngle = 0, velPx = 0, velLabel = '') {
  const wheelR = 7.5;
  const bodyBottom = railY - wheelR * 1.1;
  const bodyTop = bodyBottom - h;
  const left = cx - w * 0.5;

  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
  ctx.beginPath();
  ctx.ellipse(cx, railY + 1, w * 0.44, 3.5, 0, 0, Math.PI * 2);
  ctx.fill();

  const grad = ctx.createLinearGradient(left, bodyTop, left, bodyBottom);
  grad.addColorStop(0, color);
  grad.addColorStop(1, '#0f172a');
  ctx.fillStyle = grad;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.roundRect(left, bodyTop, w, h, 8);
  ctx.fill();
  ctx.stroke();

  // Glassy bevel highlight
  ctx.fillStyle = 'rgba(255,255,255,0.22)';
  ctx.beginPath();
  ctx.roundRect(left + 4, bodyTop + 3, w - 8, h * 0.34, 5);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 12px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, bodyTop + h * 0.52);

  drawSpokedWheel(ctx, left + w * 0.24, railY - wheelR, wheelR, wheelAngle);
  drawSpokedWheel(ctx, left + w * 0.76, railY - wheelR, wheelR, wheelAngle);

  if (Math.abs(velPx) > 8) {
    const ay = bodyTop - 16;
    const tipX = cx + velPx;
    const dir = Math.sign(velPx);
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx, ay);
    ctx.lineTo(tipX - dir * 8, ay);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(tipX, ay);
    ctx.lineTo(tipX - dir * 10, ay - 5);
    ctx.lineTo(tipX - dir * 10, ay + 5);
    ctx.closePath();
    ctx.fill();

    // Handle ring
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(tipX, ay, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (velLabel) {
      ctx.fillStyle = color;
      ctx.font = '700 11px Inter, sans-serif';
      ctx.fillText(velLabel, cx + velPx * 0.5, ay - 12);
    }
  }
  ctx.restore();
}

function drawDemoSphere(ctx, cx, railY, r, color, label, wheelAngle = 0) {
  const cy = railY - r;
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
  ctx.beginPath();
  ctx.ellipse(cx, railY + 1, r * 0.78, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();

  const radGrad = ctx.createRadialGradient(cx - r * 0.3, cy - r * 0.35, r * 0.12, cx, cy, r);
  radGrad.addColorStop(0, '#ffffff');
  radGrad.addColorStop(0.28, color);
  radGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = radGrad;
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // Subtle equator rotation mark
  ctx.strokeStyle = 'rgba(255,255,255,0.4)';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 0.62, wheelAngle, wheelAngle + Math.PI * 0.55);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 11px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy);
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
    const s = Math.max(0, sec);
    const m = Math.floor(s / 60);
    const rem = Math.floor(s % 60);
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  function renderStandardFrame(W, H, t) {
    const railY = H * 0.56;
    drawAirTrack(ctx, W, railY);

    // Phase 1 (0..3.0s): Drag v1 handle from 40px to 88px
    // Phase 2 (3.0..6.2s): Approach -> Collision at t = 5.0s -> Separation
    // Phase 3 (6.2..9.0s): Post-collision roll + Before/After Bar Chart comparison
    const dragFrac = t < 2.6 ? easeInOut(t / 2.2) : 1;
    const v1HandlePx = lerp(42, 88, dragFrac);

    const collideT = 5.0;
    let x1;
    let x2;
    let wAngle1 = 0;
    let wAngle2 = 0;
    let v1Draw = v1HandlePx;
    let v2Draw = -28;
    let v1Tag = 'v1';
    let v2Tag = 'v2';

    const hitX1 = W * 0.5 - 38;
    const hitX2 = W * 0.5 + 34;

    if (t < 3.0) {
      x1 = W * 0.24;
      x2 = W * 0.66;
    } else if (t < collideT) {
      const f = clamp01((t - 3.0) / (collideT - 3.0));
      x1 = lerp(W * 0.24, hitX1, f);
      x2 = lerp(W * 0.66, hitX2, f);
      wAngle1 = f * 7.5;
      wAngle2 = -f * 2.5;
    } else {
      const f = clamp01((t - collideT) / (duration - collideT));
      x1 = lerp(hitX1, W * 0.42, f);
      x2 = lerp(hitX2, W * 0.85, f);
      wAngle1 = 7.5 + f * 1.4;
      wAngle2 = -2.5 + f * 9.0;
      v1Draw = 24;
      v2Draw = 86;
      v1Tag = "v1'";
      v2Tag = "v2'";
    }

    // Impact shockwave at t = collideT
    if (t >= collideT && t < collideT + 1.0) {
      const rf = (t - collideT) / 1.0;
      const ix = (hitX1 + hitX2) * 0.5;
      const iy = railY - 28;
      ctx.save();
      ctx.strokeStyle = `rgba(220, 38, 38, ${1 - rf})`;
      ctx.lineWidth = 3 * (1 - rf);
      ctx.beginPath();
      ctx.arc(ix, iy, 8 + rf * 56, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = `rgba(220, 38, 38, ${Math.max(0, 1 - rf * 1.15)})`;
      ctx.font = '800 12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('COLLISION!', ix, iy - 34 - rf * 14);
      ctx.restore();
    }

    drawDemoCart(ctx, x1, railY, 68, 42, '#2563eb', '4 kg', wAngle1, v1Draw, v1Tag);
    drawDemoCart(ctx, x2, railY, 60, 38, '#ea580c', '2 kg', wAngle2, v2Draw, v2Tag);

    // Mini Before/After Momentum & KE bar chart in Phase 3
    if (t >= 5.2) {
      const bx = W * 0.5 - 150;
      const by = H * 0.69;
      ctx.save();
      ctx.fillStyle = '#f8fafc';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.roundRect(bx, by, 300, 82, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '700 11px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText('Total Momentum p: Before = +20  |  After = +20 kg·m/s', bx + 12, by + 20);

      // Bars
      ctx.fillStyle = '#2563eb';
      ctx.fillRect(bx + 14, by + 32, 118, 13);
      ctx.fillStyle = '#0d9488';
      ctx.fillRect(bx + 14, by + 51, 118, 13);
      ctx.fillStyle = '#64748b';
      ctx.font = '600 10px Inter, sans-serif';
      ctx.fillText('Conserved (100%)', bx + 140, by + 50);
      ctx.restore();
    }

    // Cursor cues
    if (t < 2.8) {
      const tipX = x1 + v1HandlePx;
      const tipY = railY - 64;
      drawCursor(ctx, tipX + 4, tipY + 4, t > 0.3 && t < 2.3, t < 0.7 ? t / 0.7 : 0);
      captionEl.textContent = '1/3 • Drag velocity handles or carts directly on the metallic air track';
    } else if (t < 6.0) {
      captionEl.textContent = '2/3 • Exact event-based collision with spinning spoked wheels & shockwave';
    } else {
      captionEl.textContent = '3/3 • Live Before vs After momentum conservation & energy loss breakdown';
    }
  }

  function renderCustomFrame(W, H, t) {
    const railY = H * 0.62;
    drawAirTrack(ctx, W, railY);

    // Top workbench toolbar mockup
    const pills = ['+ Cart', '+ Sphere', '+ Spring', 'Crade (5)', 'Clear'];
    let px = 22;
    ctx.font = '700 11px Inter, sans-serif';
    for (let i = 0; i < pills.length; i += 1) {
      const pw = 68;
      const activePill = (t < 3.4 && i === 1) || (t >= 3.4 && t < 6.6 && i === 2);
      ctx.fillStyle = activePill ? '#dbeafe' : '#f8fafc';
      ctx.strokeStyle = activePill ? '#2563eb' : '#cbd5e1';
      ctx.lineWidth = activePill ? 1.8 : 1;
      ctx.beginPath();
      ctx.roundRect(px, 12, pw, 26, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = activePill ? '#1d4ed8' : '#334155';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pills[i], px + pw * 0.5, 25);
      px += pw + 8;
    }

    // Center 4 Cradle spheres + 1 striker sphere
    const r = 18;
    const baseRightX = W * 0.56;
    const colors = ['#2563eb', '#ea580c', '#16a34a', '#9333ea', '#0284c7'];

    // Pinch scale factor on striker during 3.4..6.4s
    const pinchFrac = t < 3.4 ? 0 : (t < 6.4 ? easeInOut((t - 3.4) / 2.6) : 1);
    const strikerR = lerp(18, 25, pinchFrac);
    const strikerLabel = `${lerp(2, 6, pinchFrac).toFixed(0)}kg`;

    const hitTime = 7.9;
    let x0;
    let x4 = baseRightX + 3 * (r * 2);
    let ang0 = 0;
    let ang4 = 0;

    if (t < 6.6) {
      x0 = W * 0.24;
    } else if (t < hitTime) {
      const f = clamp01((t - 6.6) / (hitTime - 6.6));
      x0 = lerp(W * 0.24, baseRightX - r - strikerR, f);
      ang0 = f * 8.0;
    } else {
      const f = clamp01((t - hitTime) / (duration - hitTime));
      x0 = lerp(baseRightX - r - strikerR, W * 0.34, f);
      x4 = lerp(baseRightX + 3 * (r * 2), W * 0.88, f);
      ang4 = f * 12.0;
    }

    drawDemoSphere(ctx, x0, railY, strikerR, colors[0], strikerLabel, ang0);
    for (let i = 1; i <= 3; i += 1) {
      drawDemoSphere(ctx, baseRightX + (i - 1) * (r * 2), railY, r, colors[i], '2kg', 0);
    }
    drawDemoSphere(ctx, x4, railY, r, colors[4], '2kg', ang4);

    if (t >= hitTime && t < hitTime + 0.9) {
      const rf = (t - hitTime) / 0.9;
      const sx = baseRightX - r;
      ctx.save();
      ctx.strokeStyle = `rgba(220, 38, 38, ${1 - rf})`;
      ctx.lineWidth = 2.6 * (1 - rf);
      ctx.beginPath();
      ctx.arc(sx, railY - r, 8 + rf * 44, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    if (t < 3.4) {
      captionEl.textContent = '1/3 • Custom Workbench: spawn + Cart, + Sphere, + Spring or Newton’s Cradle';
    } else if (t < 6.6) {
      const spread = lerp(18, 44, pinchFrac);
      const cy = railY - strikerR;
      drawTouchFinger(ctx, x0 - spread, cy - spread * 0.3, 'Touch 1');
      drawTouchFinger(ctx, x0 + spread, cy + spread * 0.3, 'Touch 2');
      captionEl.textContent = '2/3 • Smartboard 2-Finger Pinch: dynamically resize selected body mass';
    } else {
      captionEl.textContent = '3/3 • Multi-body chain collisions propagate impulse along the track!';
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
        ? 'Custom Collision Workbench & Smartboard Demo'
        : '1D Collisions Air-Track — Visual Auto Demo';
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
