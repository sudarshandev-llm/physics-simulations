/**
 * demoPlayer.js — 60 fps Visual Video-Style Auto-Demo Player for Projectile Motion
 *
 * Renders an interactive walkthrough onto #demo-video-canvas with a simulated cursor,
 * 2-finger pinch resize animation, smartboard ink drawing, cannon/mascot launch,
 * and trajectory motion for both Standard Mode and Custom Mode.
 */

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function easeInOut(t) {
  const x = clamp01(t);
  return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) ** 2) / 2;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

function drawPointerCursor(ctx, x, y, clicking = false, ripple = 0) {
  if (ripple > 0 && ripple < 1) {
    ctx.save();
    ctx.strokeStyle = `rgba(37, 99, 235, ${1 - ripple})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, 8 + ripple * 22, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  ctx.save();
  ctx.translate(x, y);
  if (clicking) ctx.scale(0.88, 0.88);
  ctx.fillStyle = '#0f172a';
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, 18);
  ctx.lineTo(5, 14);
  ctx.lineTo(9, 21);
  ctx.lineTo(12, 19.5);
  ctx.lineTo(8, 12.5);
  ctx.lineTo(14, 12.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawMiniArrow(ctx, x1, y1, x2, y2, color, label) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 4) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.2;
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
    ctx.font = '700 10.5px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x2 + 6, y2);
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
  let mode = 'standard';
  let duration = 9.0;
  let elapsed = 0;
  let playing = false;
  let active = false;
  let rafId = 0;
  let lastTs = 0;

  function formatSec(sec) {
    const s = Math.max(0, Math.round(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem < 10 ? '0' : ''}${rem}`;
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(320, rect.width || 680);
    const h = Math.max(180, rect.height || 382);
    const dpr = window.devicePixelRatio || 1;
    const tw = Math.round(w * dpr);
    const th = Math.round(h * dpr);
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }
    return { w, h, dpr };
  }

  function renderStandardFrame(t, w, h) {
    const floorY = h - 62;
    const stageW = w * 0.62;
    const panelX = stageW + 14;
    const panelW = w - panelX - 14;

    // Right mini controls panel
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, panelX, 16, panelW, h - 82, 10);
    ctx.fill();
    ctx.stroke();

    const angleVal = t < 2.4 ? lerp(25, 45, easeInOut(t / 2.2)) : 45;
    const uVal = t < 1.2 ? lerp(18, 25, easeInOut(t / 1.1)) : 25;
    const targetM = t >= 2.4 && t < 4.1 ? lerp(42, 63.8, easeInOut((t - 2.4) / 1.5)) : (t < 2.4 ? 42 : 63.8);

    const sliders = [
      { label: `Launch Speed u = ${uVal.toFixed(1)} m/s`, pct: uVal / 100, y: 44 },
      { label: `Launch Angle θ = ${angleVal.toFixed(0)}°`, pct: angleVal / 90, y: 102 },
      { label: `Target Pad x = ${targetM.toFixed(1)} m`, pct: targetM / 90, y: 160 }
    ];

    sliders.forEach((s) => {
      ctx.fillStyle = '#334155';
      ctx.font = '600 11.5px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(s.label, panelX + 14, s.y);
      ctx.fillStyle = '#cbd5e1';
      drawRoundedRect(ctx, panelX + 14, s.y + 12, panelW - 28, 6, 3);
      ctx.fill();
      ctx.fillStyle = '#2563eb';
      drawRoundedRect(ctx, panelX + 14, s.y + 12, (panelW - 28) * s.pct, 6, 3);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(panelX + 14 + (panelW - 28) * s.pct, s.y + 15, 6.5, 0, Math.PI * 2);
      ctx.fill();
    });

    // Launch Button in panel
    const btnX = panelX + 14;
    const btnY = 216;
    const btnW = panelW - 28;
    const btnH = 34;
    const clickedBtn = t >= 4.2 && t < 4.7;
    ctx.fillStyle = clickedBtn ? '#1d4ed8' : '#2563eb';
    drawRoundedRect(ctx, btnX, btnY, btnW, btnH, 7);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 12px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('▶ Launch', btnX + btnW * 0.5, btnY + btnH * 0.5);

    // Ground stage left
    const ox = 46;
    const scaleX = (stageW - 74) / 76;
    const toX = (m) => ox + m * scaleX;
    const toY = (m) => floorY - m * scaleX;

    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(22, floorY, stageW - 30, 4);

    // Preview Dotted Arc
    ctx.save();
    ctx.strokeStyle = 'rgba(37, 99, 235, 0.42)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    const rad = (angleVal * Math.PI) / 180;
    const vx0 = uVal * Math.cos(rad);
    const vy0 = uVal * Math.sin(rad);
    const T = (2 * vy0) / 9.8;
    for (let i = 0; i <= 40; i++) {
      const ti = (T * i) / 40;
      const px = toX(vx0 * ti);
      const py = toY(vy0 * ti - 0.5 * 9.8 * ti * ti);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();

    // Target Pad
    const tx = toX(targetM);
    const landed = t >= 8.2;
    ctx.fillStyle = landed ? '#16a34a' : '#dc2626';
    ctx.beginPath();
    ctx.ellipse(tx, floorY, 13, 5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(tx, floorY, 7, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cannon Barrel
    ctx.save();
    ctx.translate(ox, floorY);
    ctx.rotate(-rad);
    ctx.fillStyle = '#334155';
    drawRoundedRect(ctx, -6, -5, 32, 10, 4);
    ctx.fill();
    ctx.restore();
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.arc(ox, floorY, 6, 0, Math.PI * 2);
    ctx.fill();

    // Projectile Motion after t >= 4.7s
    const flightFrac = clamp01((t - 4.7) / 3.5);
    const tFlight = T * flightFrac;
    const curX = vx0 * tFlight;
    const curY = Math.max(0, vy0 * tFlight - 0.5 * 9.8 * tFlight * tFlight);
    const bx = toX(curX);
    const by = toY(curY);

    if (t >= 4.7) {
      // Strobe ghosts & solid trail
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (let i = 0; i <= 32; i++) {
        const ts = tFlight * (i / 32);
        const px = toX(vx0 * ts);
        const py = toY(Math.max(0, vy0 * ts - 0.5 * 9.8 * ts * ts));
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();

      const vx = vx0;
      const vy = vy0 - 9.8 * tFlight;
      drawMiniArrow(ctx, bx, by, bx + vx * 1.1, by - vy * 1.1, '#16a34a', `v`);
      drawMiniArrow(ctx, bx, by, bx, by + 28, '#ea580c', 'g');
    }

    ctx.fillStyle = '#2563eb';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bx, by, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (landed) {
      ctx.fillStyle = '#15803d';
      ctx.font = '700 11.5px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('HIT! R = 63.8 m • T = 3.61 s', tx - 18, floorY - 24);
    }

    // Captions
    if (t < 2.4) {
      captionEl.textContent = '1. Adjust Launch Speed (u) and Angle (θ) or pick a 2D Human / Mascot sprite';
    } else if (t < 4.2) {
      captionEl.textContent = '2. Drag the red Target Pad along the ground ruler to aim';
    } else if (t < 6.4) {
      captionEl.textContent = '3. Press Launch: dotted preview, velocity & gravity vectors update via RK4';
    } else {
      captionEl.textContent = '4. Projectile hits Target Pad (y = 0) and checks Predict vs Formula values!';
    }

    // Simulated cursor
    if (t < 2.4) {
      const idx = t < 1.2 ? 0 : 1;
      const s = sliders[idx];
      drawPointerCursor(ctx, panelX + 14 + (panelW - 28) * s.pct, s.y + 15, true, 0);
    } else if (t < 4.1) {
      drawPointerCursor(ctx, tx, floorY, true, 0);
    } else if (t < 4.8) {
      const rip = clamp01((t - 4.2) / 0.45);
      drawPointerCursor(ctx, btnX + btnW * 0.5, btnY + btnH * 0.5, t < 4.5, rip);
    }
  }

  function renderCustomFrame(t, w, h) {
    const barY = 54;
    const btns = [
      { x: 18, y: 11, w: 96, h: 32, label: '+ Wall' },
      { x: 120, y: 11, w: 84, h: 32, label: '+ Hoop' },
      { x: 210, y: 11, w: 92, h: 32, label: '+ Wind' },
      { x: 308, y: 11, w: 92, h: 32, label: 'Draw Pen' },
      { x: w - 102, y: 11, w: 84, h: 32, label: '▶ Launch' }
    ];

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, barY);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, barY);
    ctx.lineTo(w, barY);
    ctx.stroke();

    const activeIdx = t < 1.5 ? 0 : t < 2.6 ? 1 : t < 4.8 ? -1 : t < 6.4 ? 3 : t < 7.0 ? 4 : -1;
    btns.forEach((b, idx) => {
      const isLit = idx === activeIdx;
      ctx.fillStyle = isLit ? '#2563eb' : '#ffffff';
      ctx.strokeStyle = isLit ? '#1d4ed8' : '#cbd5e1';
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, b.x, b.y, b.w, b.h, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isLit ? '#ffffff' : '#0f172a';
      ctx.font = '700 11.5px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, b.x + b.w * 0.5, b.y + b.h * 0.5);
    });

    const floorY = h - 62;
    const ox = 56;
    const scale = (w - 110) / 80;
    const toX = (m) => ox + m * scale;
    const toY = (m) => floorY - m * scale;

    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(28, floorY, w - 56, 4);

    // Wind Zone
    const wx0 = toX(14);
    const wy0 = toY(28);
    ctx.fillStyle = 'rgba(14, 165, 233, 0.12)';
    ctx.strokeStyle = 'rgba(14, 165, 233, 0.7)';
    ctx.setLineDash([5, 4]);
    ctx.fillRect(wx0, wy0, 18 * scale, 20 * scale);
    ctx.strokeRect(wx0, wy0, 18 * scale, 20 * scale);
    ctx.setLineDash([]);
    ctx.fillStyle = '#0284c7';
    ctx.font = '700 10.5px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('Wind (+6, 0)', wx0 + 9 * scale, wy0 + 14);

    // Wall (resized by 2-finger gesture between t=2.7..4.6s)
    const wallH = t < 2.7 ? 14 : (t < 4.6 ? lerp(14, 21, easeInOut((t - 2.7) / 1.8)) : 21);
    const wallX = toX(35);
    const wallTopY = toY(wallH);
    const wallHpx = wallH * scale;
    ctx.fillStyle = 'rgba(100, 116, 139, 0.28)';
    ctx.strokeStyle = t >= 2.6 && t < 4.7 ? '#2563eb' : '#334155';
    ctx.lineWidth = t >= 2.6 && t < 4.7 ? 2.5 : 1.8;
    ctx.fillRect(wallX, wallTopY, 3 * scale, wallHpx);
    ctx.strokeRect(wallX, wallTopY, 3 * scale, wallHpx);
    ctx.fillStyle = '#0f172a';
    ctx.font = '700 10.5px Inter, sans-serif';
    ctx.fillText(`Wall (H=${wallH.toFixed(0)}m)`, wallX + 1.5 * scale, wallTopY - 8);

    // 2-finger pinch visual indicators when resizing wall
    if (t >= 2.7 && t < 4.6) {
      const f1y = wallTopY + wallHpx * 0.28 - (wallH - 14) * 1.4;
      const f2y = wallTopY + wallHpx * 0.65 + (wallH - 14) * 1.4;
      ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2;
      [f1y, f2y].forEach((fy) => {
        ctx.beginPath();
        ctx.arc(wallX + 1.5 * scale, fy, 9, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      });
    }

    // Hoop above wall + Roof Target
    const hx = toX(36.5);
    const hy = toY(27);
    const hoopHit = t >= 8.2;
    ctx.strokeStyle = hoopHit ? '#16a34a' : '#ea580c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(hx, hy, 7, 16, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = hoopHit ? '#15803d' : '#334155';
    ctx.fillText(hoopHit ? 'Hoop HIT!' : 'Hoop 1', hx, hy - 22);

    // 2D Mascot Launcher at (3, 4)
    const lx = toX(3);
    const ly = toY(4);
    ctx.fillStyle = '#0ea5e9';
    drawRoundedRect(ctx, lx - 14, ly - 14, 18, 20, 6);
    ctx.fill();
    ctx.fillStyle = '#0f172a';
    drawRoundedRect(ctx, lx - 11, ly - 10, 12, 6, 3);
    ctx.fill();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(lx, ly - 4);
    ctx.lineTo(lx + 15, ly - 15);
    ctx.stroke();

    // Smartboard Draw Pen sketch at t >= 5.1s
    if (t >= 5.1) {
      const inkP = clamp01((t - 5.1) / 1.2);
      ctx.save();
      ctx.strokeStyle = '#dc2626';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(toX(14), toY(30));
      if (inkP > 0.05) ctx.lineTo(lerp(toX(14), toX(22), Math.min(1, inkP * 2)), lerp(toY(30), toY(34), Math.min(1, inkP * 2)));
      if (inkP > 0.5) ctx.lineTo(lerp(toX(22), toX(30), (inkP - 0.5) * 2), lerp(toY(34), toY(30), (inkP - 0.5) * 2));
      ctx.stroke();
      ctx.restore();
    }

    // Trajectory motion for t >= 7.0s
    const fT = clamp01((t - 7.0) / 3.4);
    const pX = lerp(3, 62, fT);
    const pY = 4 + Math.sin(fT * Math.PI) * 24 - 4 * fT;
    if (t >= 7.0) {
      ctx.save();
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      for (let i = 0; i <= 30; i++) {
        const k = fT * (i / 30);
        const cx = toX(lerp(3, 62, k));
        const cy = toY(Math.max(0, 4 + Math.sin(k * Math.PI) * 24 - 4 * k));
        if (i === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      }
      ctx.stroke();
      ctx.restore();
    }

    ctx.fillStyle = '#0ea5e9';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(toX(pX), toY(Math.max(0, pY)), 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Step Captions
    if (t < 2.6) {
      captionEl.textContent = '1. Add & drag Walls, Hoops, Target Pads, or Wind Zones directly on canvas';
    } else if (t < 4.8) {
      captionEl.textContent = '2. Smartboard 2-finger pinch (or top knob) resizes wall height cleanly without overlap';
    } else if (t < 6.8) {
      captionEl.textContent = '3. Toggle "Draw Pen" to annotate over any projectile flight & choose 2D Mascot/Human';
    } else {
      captionEl.textContent = '4. Press Launch: Projectile flies through Wind, clears Hoop 1 HIT!, & bounces!';
    }

    // Cursor during button & pen actions
    if (t < 1.5) {
      drawPointerCursor(ctx, btns[0].x + 44, btns[0].y + 16, true, clamp01(t / 0.5));
    } else if (t < 2.6) {
      drawPointerCursor(ctx, btns[1].x + 42, btns[1].y + 16, true, clamp01((t - 1.5) / 0.5));
    } else if (t >= 4.8 && t < 6.4) {
      const inkP = clamp01((t - 5.1) / 1.2);
      if (t < 5.1) {
        drawPointerCursor(ctx, btns[3].x + 46, btns[3].y + 16, true, 0);
      } else {
        const cx = inkP < 0.5 ? lerp(toX(14), toX(22), inkP * 2) : lerp(toX(22), toX(30), (inkP - 0.5) * 2);
        const cy = inkP < 0.5 ? lerp(toY(30), toY(34), inkP * 2) : lerp(toY(34), toY(30), (inkP - 0.5) * 2);
        drawPointerCursor(ctx, cx, cy, true, 0);
      }
    }
  }

  function renderFrame() {
    const { w, h, dpr } = resizeCanvas();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    if (mode === 'custom') renderCustomFrame(elapsed, w, h);
    else renderStandardFrame(elapsed, w, h);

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
    titleEl.textContent = mode === 'custom' ? 'Custom Workbench & Smartboard Demo' : 'Standard Projectile — Visual Auto Demo';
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
