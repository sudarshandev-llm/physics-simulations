/**
 * demoPlayer.js — 60 fps Video-Style Auto-Demo Player (No External Video Files)
 *
 * Renders a smooth, interactive visual walkthrough onto #demo-video-canvas with a simulated
 * pointer, click ripples, button highlights, live rope threading, and animated physics motion
 * for both Standard Mode and Custom Mode, complete with Skip Demo & timeline scrubbing.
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

function drawMiniPulley(ctx, x, y, r, angle, label, highlight = false, labelBelow = false) {
  ctx.save();
  if (highlight) {
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, r + 5, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = '#e2e8f0';
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 6; i++) {
    const a = (i * Math.PI) / 3;
    ctx.strokeStyle = i === 0 ? '#ea580c' : '#334155';
    ctx.lineWidth = i === 0 ? 2.4 : 1.4;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a) * (r - 4), Math.sin(a) * (r - 4));
    ctx.stroke();
  }
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.arc(0, 0, 5, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (label) {
    ctx.fillStyle = '#334155';
    ctx.font = '600 11px Inter, sans-serif';
    ctx.textAlign = labelBelow ? 'center' : 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, labelBelow ? x - 6 : x + r + 7, labelBelow ? y + r + 13 : y);
  }
}

function drawMiniBlock(ctx, x, y, w, h, color, title, sub) {
  ctx.fillStyle = color;
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 2;
  ctx.fillRect(x - w * 0.5, y - h * 0.5, w, h);
  ctx.strokeRect(x - w * 0.5, y - h * 0.5, w, h);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 12px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, x, y - 6);
  ctx.font = '600 10.5px ui-monospace, monospace';
  ctx.fillText(sub, x, y + 8);
}

function drawMiniArrow(ctx, x1, y1, x2, y2, color, label) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  const ang = Math.atan2(y2 - y1, x2 - x1);
  ctx.beginPath();
  ctx.moveTo(x2, y2);
  ctx.lineTo(x2 - Math.cos(ang - 0.45) * 8, y2 - Math.sin(ang - 0.45) * 8);
  ctx.lineTo(x2 - Math.cos(ang + 0.45) * 8, y2 - Math.sin(ang + 0.45) * 8);
  ctx.closePath();
  ctx.fill();

  if (label) {
    ctx.font = '700 10.5px ui-monospace, monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x2 + 6, (y1 + y2) * 0.5);
  }
  ctx.restore();
}

export function createVideoDemoPlayer({
  layerEl,
  canvasEl,
  titleEl,
  modePillEl,
  captionEl,
  playPauseBtn,
  replayBtn,
  skipBtn,
  doneBtn,
  timelineEl,
  timelineFillEl,
  timeLabelEl,
  onClose
}) {
  const ctx = canvasEl.getContext('2d');
  let mode = 'custom';
  let duration = 11.0;
  let elapsed = 0;
  let playing = false;
  let rafId = 0;
  let lastTs = 0;
  let active = false;

  const formatSec = (s) => {
    const whole = Math.max(0, Math.floor(s));
    const rem = whole % 60;
    return `${Math.floor(whole / 60)}:${rem < 10 ? '0' : ''}${rem}`;
  };

  function resizeCanvas() {
    const rect = canvasEl.getBoundingClientRect();
    const w = Math.max(320, rect.width || 720);
    const h = Math.max(180, rect.height || 405);
    const dpr = window.devicePixelRatio || 1;
    canvasEl.width = Math.round(w * dpr);
    canvasEl.height = Math.round(h * dpr);
    return { w, h, dpr };
  }

  function renderCustomFrame(t, w, h) {
    // Stage geometry
    const barY = 56;
    const pBtn1 = { x: 24, y: 12, w: 96, h: 32, label: '+ Pulley' };
    const pBtn2 = { x: 128, y: 12, w: 96, h: 32, label: '+ Mass' };
    const pBtn3 = { x: 232, y: 12, w: 96, h: 32, label: '+ String' };
    const pBtnPlay = { x: w - 108, y: 12, w: 84, h: 32, label: '▶ Play' };

    const activeBtn =
      t < 2.2 ? pBtn1 : t < 4.4 ? pBtn2 : t < 7.4 ? pBtn3 : t < 8.1 ? pBtnPlay : null;

    // Mini toolbar background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, barY);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, barY);
    ctx.lineTo(w, barY);
    ctx.stroke();

    [pBtn1, pBtn2, pBtn3, pBtnPlay].forEach((b) => {
      const isLit = activeBtn === b;
      ctx.fillStyle = isLit ? '#2563eb' : '#ffffff';
      ctx.strokeStyle = isLit ? '#1d4ed8' : '#cbd5e1';
      ctx.lineWidth = 1.5;
      drawRoundedRect(ctx, b.x, b.y, b.w, b.h, 7);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isLit ? '#ffffff' : '#0f172a';
      ctx.font = '700 12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.label, b.x + b.w * 0.5, b.y + b.h * 0.5);
    });

    // Ceiling beam & Floor
    const ceilY = 78;
    const floorY = h - 62;
    ctx.fillStyle = '#334155';
    ctx.fillRect(46, ceilY - 7, w - 92, 7);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(40, floorY, w - 80, 4);

    // Elements coordinates
    const p1x = w * 0.38;
    const p1y = ceilY + 40;
    const r = 26;

    const p2Start = { x: w * 0.62, y: ceilY + 95 };
    const p2End = { x: w * 0.62, y: ceilY + 108 };
    const p2DragT = easeInOut((t - 1.3) / 0.8);
    const p2x = t < 1.3 ? p2Start.x : lerp(p2Start.x, p2End.x, p2DragT);
    const p2y = t < 1.3 ? p2Start.y : lerp(p2Start.y, p2End.y, p2DragT);

    // Motion kinematics after t >= 7.8s (m1=4, m2=2, P1=0.5, P2=0.5 => a = 3.02)
    const runT = Math.max(0, t - 7.8);
    const dispPx = Math.min(48, 0.5 * 3.02 * runT * runT * 9);
    const velPx = 3.02 * runT;
    const theta = dispPx / r;

    const m1x = p1x - r;
    const m1y = ceilY + 146 + dispPx;
    const m2x = p2x + r;
    const m2y = ceilY + 206 - dispPx;

    // Step captions
    if (t < 2.3) {
      captionEl.textContent = '1. Click "+ Pulley": P₁ pins on top; P₂ floats in place & rotates without moving';
    } else if (t < 4.5) {
      captionEl.textContent = '2. Click "+ Mass": Add blocks (m₁ = 4.0 kg, m₂ = 2.0 kg) and drag to position';
    } else if (t < 7.6) {
      captionEl.textContent = '3. Click "+ String": Connect m₁ → P₁ (rim) → P₂ (rim) → m₂ seamlessly';
    } else {
      captionEl.textContent = '4. Press Play: Only masses translate (a = 3.02 m/s²); both pulleys spin in place!';
    }

    // Draw P1 bracket
    if (t >= 0.45) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(p1x, ceilY);
      ctx.lineTo(p1x, p1y);
      ctx.stroke();
    }

    // Draw String (animating progressive wiring during t=4.8..7.3, then solid taut rope!)
    if (t >= 5.0) {
      ctx.save();
      const wiring = t < 7.3;
      ctx.strokeStyle = wiring ? '#2563eb' : '#475569';
      ctx.lineWidth = 2.6;
      if (wiring) ctx.setLineDash([6, 4]);

      ctx.beginPath();
      ctx.moveTo(m1x, m1y - 16);
      const pSeg1 = easeInOut((t - 5.0) / 0.7);
      if (t < 5.7) {
        ctx.lineTo(lerp(m1x, p1x - r, pSeg1), lerp(m1y - 16, p1y, pSeg1));
      } else {
        ctx.lineTo(p1x - r, p1y);
        ctx.arc(p1x, p1y, r, Math.PI, -0.95, false);
        const pSeg2 = easeInOut((t - 5.7) / 0.7);
        const tx1 = p1x + Math.cos(-0.95) * r;
        const ty1 = p1y + Math.sin(-0.95) * r;
        const tx2 = p2x + Math.cos(-0.95) * r;
        const ty2 = p2y + Math.sin(-0.95) * r;
        if (t < 6.4) {
          ctx.lineTo(lerp(tx1, tx2, pSeg2), lerp(ty1, ty2, pSeg2));
        } else {
          ctx.lineTo(tx2, ty2);
          ctx.arc(p2x, p2y, r, -0.95, 0, false);
          const pSeg3 = easeInOut((t - 6.4) / 0.7);
          ctx.lineTo(lerp(p2x + r, m2x, pSeg3), lerp(p2y, m2y - 16, pSeg3));
        }
      }
      ctx.stroke();
      ctx.restore();
    }

    // Draw Pulleys
    if (t >= 0.45) {
      drawMiniPulley(ctx, p1x, p1y, r, -theta, 'P₁ (0.5 kg)', t < 1.0);
    }
    if (t >= 1.15) {
      drawMiniPulley(ctx, p2x, p2y, r, -theta, 'P₂ (0.5 kg, Fixed)', t >= 1.15 && t < 2.3, true);
    }

    // Draw Masses
    if (t >= 2.75) {
      drawMiniBlock(ctx, m1x, m1y, 44, 34, '#2563eb', 'm₁', '4.0 kg');
    }
    if (t >= 3.6) {
      drawMiniBlock(ctx, m2x, m2y, 38, 30, '#0d9488', 'm₂', '2.0 kg');
    }

    // Vectors & Value Readout Pill during live run
    if (t >= 7.8) {
      drawMiniArrow(ctx, m1x - 4, m1y + 18, m1x - 4, m1y + 62, '#dc2626', 'm₁g=39.2N');
      drawMiniArrow(ctx, m1x + 4, m1y - 18, m1x + 4, m1y - 54, '#2563eb', 'T₁=27.1N');
      drawMiniArrow(ctx, m2x - 4, m2y + 16, m2x - 4, m2y + 48, '#dc2626', 'm₂g=19.6N');
      drawMiniArrow(ctx, m2x + 4, m2y - 16, m2x + 4, m2y - 52, '#2563eb', 'T₃=25.6N');

      // Mini Equation Callout
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1;
      drawRoundedRect(ctx, w - 210, ceilY + 12, 194, 62, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#0f172a';
      ctx.font = '700 11px ui-monospace, monospace';
      ctx.textAlign = 'left';
      ctx.fillText('a = 3.02 m/s²', w - 198, ceilY + 30);
      ctx.fillText(`v = ${velPx.toFixed(2)} m/s`, w - 198, ceilY + 46);
      ctx.fillText('T₁=27.1 | T₂=26.4 | T₃=25.6 N', w - 198, ceilY + 62);
    }

    // Animated Simulated Cursor
    let cx = w * 0.5;
    let cy = h * 0.5;
    let click = false;
    let rip = 0;

    if (t < 0.6) {
      const k = easeInOut(t / 0.4);
      cx = lerp(w * 0.5, pBtn1.x + 48, k);
      cy = lerp(h * 0.5, pBtn1.y + 16, k);
      click = t >= 0.4 && t < 0.55;
      rip = t >= 0.4 ? clamp01((t - 0.4) / 0.35) : 0;
    } else if (t < 2.2) {
      if (t < 1.25) {
        cx = pBtn1.x + 48;
        cy = pBtn1.y + 16;
        click = t >= 1.0 && t < 1.15;
        rip = t >= 1.0 ? clamp01((t - 1.0) / 0.3) : 0;
      } else {
        cx = p2x;
        cy = p2y;
        click = true;
      }
    } else if (t < 4.4) {
      const k = easeInOut((t - 2.2) / 0.4);
      cx = lerp(p2x, pBtn2.x + 48, k);
      cy = lerp(p2y, pBtn2.y + 16, k);
      click = (t >= 2.7 && t < 2.85) || (t >= 3.55 && t < 3.7);
      rip = t >= 3.55 ? clamp01((t - 3.55) / 0.3) : (t >= 2.7 ? clamp01((t - 2.7) / 0.3) : 0);
    } else if (t < 7.3) {
      if (t < 4.95) {
        const k = easeInOut((t - 4.4) / 0.4);
        cx = lerp(pBtn2.x + 48, pBtn3.x + 48, k);
        cy = lerp(pBtn2.y + 16, pBtn3.y + 16, k);
        click = t >= 4.75;
      } else if (t < 5.7) {
        const k = easeInOut((t - 5.0) / 0.7);
        cx = lerp(m1x, p1x - r, k);
        cy = lerp(m1y - 16, p1y, k);
        click = true;
      } else if (t < 6.4) {
        const k = easeInOut((t - 5.7) / 0.7);
        cx = lerp(p1x, p2x, k);
        cy = lerp(p1y - r, p2y - r, k);
        click = true;
      } else {
        const k = easeInOut((t - 6.4) / 0.7);
        cx = lerp(p2x + r, m2x, k);
        cy = lerp(p2y, m2y - 16, k);
        click = true;
      }
    } else if (t < 8.1) {
      const k = easeInOut((t - 7.3) / 0.4);
      cx = lerp(m2x, pBtnPlay.x + 42, k);
      cy = lerp(m2y, pBtnPlay.y + 16, k);
      click = t >= 7.75 && t < 7.95;
      rip = t >= 7.75 ? clamp01((t - 7.75) / 0.35) : 0;
    }

    if (t < 8.2) {
      drawPointerCursor(ctx, cx, cy, click, rip);
    }
  }

  function renderStandardFrame(t, w, h) {
    const ceilY = 38;
    const floorY = h - 62;
    const stageW = w * 0.62;
    const panelX = stageW + 14;
    const panelW = w - panelX - 14;

    // Right mini sliders panel
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1.5;
    drawRoundedRect(ctx, panelX, 16, panelW, h - 78, 10);
    ctx.fill();
    ctx.stroke();

    const m1 = lerp(3, 5, easeInOut(t / 1.2));
    const m2 = lerp(2, 3, easeInOut((t - 1.0) / 1.0));
    const M = lerp(0, 2, easeInOut((t - 1.8) / 1.0));

    const sliders = [
      { label: `Mass m₁ = ${m1.toFixed(1)} kg`, pct: (m1 - 0.1) / 9.9, y: 46 },
      { label: `Mass m₂ = ${m2.toFixed(1)} kg`, pct: (m2 - 0.1) / 9.9, y: 102 },
      { label: `Pulley M = ${M.toFixed(1)} kg`, pct: M / 5.0, y: 158 },
      { label: `Gravity g = 9.80 m/s²`, pct: 0.32, y: 214 }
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

    // Ceiling & floor on left stage
    const cx = stageW * 0.5;
    const cy = ceilY + 46;
    const r = 34;
    ctx.fillStyle = '#334155';
    ctx.fillRect(cx - 56, ceilY - 6, 112, 6);
    ctx.fillRect(cx - 2.5, ceilY, 5, 46);
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(24, floorY, stageW - 40, 4);

    // Motion for t >= 5.2s: a = (5-3)*9.8 / (5+3+1) = 2.18 m/s²
    const runT = Math.max(0, t - 5.2);
    const dispPx = 0.5 * 2.18 * runT * runT * 12;
    const theta = dispPx / r;

    const m1y = 185 + dispPx;
    const m2y = 185 - dispPx;

    if (t < 3.0) {
      captionEl.textContent = '1. Adjust parameters (m₁, m₂, Pulley M, g, friction) or choose a preset';
    } else if (t < 5.2) {
      captionEl.textContent = '2. Massive pulley M > 0 creates distinct tensions T₁ > T₂ and adds I/R² = ½M';
    } else {
      captionEl.textContent = '3. Press Play: Observe exact RK4 motion (a = 2.18 m/s²) alongside live graphs';
    }

    // Rope
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(cx - r, m1y - 16);
    ctx.lineTo(cx - r, cy);
    ctx.arc(cx, cy, r, Math.PI, 0, false);
    ctx.lineTo(cx + r, m2y - 16);
    ctx.stroke();

    drawMiniPulley(ctx, cx, cy, r, -theta, M > 0.1 ? `M=${M.toFixed(1)}kg` : 'M=0', false);
    drawMiniBlock(ctx, cx - r, m1y, 44, 34, '#2563eb', 'm₁', `${m1.toFixed(1)} kg`);
    drawMiniBlock(ctx, cx + r, m2y, 40, 31, '#0d9488', 'm₂', `${m2.toFixed(1)} kg`);

    if (t >= 3.0) {
      const aVal = ((m1 - m2) * 9.8) / (m1 + m2 + 0.5 * M);
      const t1Val = m1 * (9.8 - aVal);
      const t2Val = m2 * (9.8 + aVal);
      drawMiniArrow(ctx, cx - r - 5, m1y - 18, cx - r - 5, m1y - 54, '#2563eb', `T₁=${t1Val.toFixed(1)}N`);
      drawMiniArrow(ctx, cx + r + 5, m2y - 16, cx + r + 5, m2y - 50, '#2563eb', `T₂=${t2Val.toFixed(1)}N`);
      drawMiniArrow(ctx, cx - r - 26, m1y, cx - r - 26, m1y + 32, '#ea580c', `a=${aVal.toFixed(2)}`);
    }

    // Simulated cursor adjusting sliders
    if (t < 3.0) {
      const idx = t < 1.1 ? 0 : t < 2.1 ? 1 : 2;
      const s = sliders[idx];
      drawPointerCursor(ctx, panelX + 14 + (panelW - 28) * s.pct, s.y + 15, true, 0);
    }
  }

  function renderFrame() {
    const { w, h, dpr } = resizeCanvas();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);

    if (mode === 'custom') {
      renderCustomFrame(elapsed, w, h);
    } else {
      renderStandardFrame(elapsed, w, h);
    }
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

    titleEl.textContent = mode === 'custom' ? 'Custom Mode — Visual Auto Demo' : 'Standard Mode — Visual Auto Demo';
    modePillEl.textContent = mode === 'custom' ? 'Custom Demo' : 'Standard Demo';
    playPauseBtn.textContent = 'Pause';
    layerEl.classList.remove('hidden');

    cancelAnimationFrame(rafId);
    renderFrame();
    rafId = requestAnimationFrame(tick);
  }

  function stop(markSkipped = true) {
    if (!active) return;
    active = false;
    playing = false;
    cancelAnimationFrame(rafId);
    layerEl.classList.add('hidden');
    if (onClose) onClose(mode, markSkipped);
  }

  playPauseBtn.addEventListener('click', () => {
    if (elapsed >= duration) elapsed = 0;
    playing = !playing;
    lastTs = 0;
    playPauseBtn.textContent = playing ? 'Pause' : 'Play';
  });

  replayBtn.addEventListener('click', () => {
    elapsed = 0;
    playing = true;
    lastTs = 0;
    playPauseBtn.textContent = 'Pause';
    renderFrame();
  });

  skipBtn.addEventListener('click', () => stop(true));
  doneBtn.addEventListener('click', () => stop(true));

  layerEl.addEventListener('click', (e) => {
    if (e.target === layerEl) stop(true);
  });

  timelineEl.addEventListener('click', (e) => {
    const rect = timelineEl.getBoundingClientRect();
    const frac = clamp01((e.clientX - rect.left) / Math.max(1, rect.width));
    elapsed = frac * duration;
    renderFrame();
  });

  return {
    start,
    stop,
    isActive: () => active,
    seek: (sec) => {
      elapsed = Math.max(0, Math.min(duration, sec));
      renderFrame();
    }
  };
}
