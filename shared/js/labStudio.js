/**
 * labStudio.js — Shared Photorealistic 2D Lab Apparatus Materials, Backdrops & Particle FX
 *
 * Keeps all physics simulations looking tactile, grounded, and crisp while cleanly
 * falling back to ultra-high-contrast vector silhouettes in Projector Mode or prefers-reduced-motion.
 */

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Draws an architectural lab room backdrop, outdoor ballistics range, or engineering drafting mat.
 */
export function drawLabBackdrop(ctx, width, height, opts = {}) {
  const {
    style = 'studio', // 'studio' | 'outdoor' | 'drafting'
    isDark = false,
    projector = false,
    groundY = height * 0.72
  } = opts;

  if (projector) {
    ctx.fillStyle = '#070d1c';
    ctx.fillRect(0, 0, width, height);
    return;
  }

  if (style === 'outdoor') {
    const sky = ctx.createLinearGradient(0, 0, 0, groundY);
    if (isDark) {
      sky.addColorStop(0, '#0b1224');
      sky.addColorStop(0.55, '#172554');
      sky.addColorStop(1, '#1e293b');
    } else {
      sky.addColorStop(0, '#bae6fd');
      sky.addColorStop(0.55, '#e0f2fe');
      sky.addColorStop(0.88, '#f8fafc');
      sky.addColorStop(1, '#fef9c3');
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, width, height);

    // Soft atmospheric sun glow (top-right)
    ctx.save();
    const sunX = width * 0.82;
    const sunY = Math.max(48, height * 0.16);
    const halo = ctx.createRadialGradient(sunX, sunY, 6, sunX, sunY, Math.min(width, height) * 0.24);
    if (isDark) {
      halo.addColorStop(0, 'rgba(226, 232, 240, 0.35)');
      halo.addColorStop(1, 'rgba(226, 232, 240, 0)');
    } else {
      halo.addColorStop(0, 'rgba(254, 240, 138, 0.75)');
      halo.addColorStop(0.4, 'rgba(254, 249, 195, 0.3)');
      halo.addColorStop(1, 'rgba(254, 249, 195, 0)');
    }
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, groundY);

    // Distant layered hills on horizon
    ctx.fillStyle = isDark ? 'rgba(30, 41, 59, 0.75)' : 'rgba(148, 163, 184, 0.22)';
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    for (let x = 0; x <= width + 40; x += 40) {
      const hill = Math.sin(x * 0.008) * 22 + Math.cos(x * 0.019) * 11 + 26;
      ctx.lineTo(x, groundY - hill);
    }
    ctx.lineTo(width, groundY);
    ctx.closePath();
    ctx.fill();

    // Closer rolling ridge
    ctx.fillStyle = isDark ? 'rgba(20, 83, 45, 0.35)' : 'rgba(134, 239, 172, 0.3)';
    ctx.beginPath();
    ctx.moveTo(0, groundY);
    for (let x = 0; x <= width + 32; x += 32) {
      const hill = Math.sin(x * 0.013 + 1.4) * 14 + 14;
      ctx.lineTo(x, groundY - hill);
    }
    ctx.lineTo(width, groundY);
    ctx.closePath();
    ctx.fill();

    // Rich grassy turf & soil cross-section below groundY
    const turfH = Math.min(18, height - groundY);
    if (turfH > 0) {
      const turfGrad = ctx.createLinearGradient(0, groundY, 0, groundY + turfH);
      if (isDark) {
        turfGrad.addColorStop(0, '#166534');
        turfGrad.addColorStop(1, '#14532d');
      } else {
        turfGrad.addColorStop(0, '#4ade80');
        turfGrad.addColorStop(0.55, '#22c55e');
        turfGrad.addColorStop(1, '#15803d');
      }
      ctx.fillStyle = turfGrad;
      ctx.fillRect(0, groundY, width, turfH);
    }

    const soilTop = groundY + turfH;
    if (soilTop < height) {
      const soilGrad = ctx.createLinearGradient(0, soilTop, 0, height);
      if (isDark) {
        soilGrad.addColorStop(0, '#27272a');
        soilGrad.addColorStop(1, '#18181b');
      } else {
        soilGrad.addColorStop(0, '#78350f');
        soilGrad.addColorStop(0.25, '#57534e');
        soilGrad.addColorStop(1, '#44403c');
      }
      ctx.fillStyle = soilGrad;
      ctx.fillRect(0, soilTop, width, height - soilTop);
    }
    ctx.restore();
    return;
  }

  if (style === 'drafting') {
    const bg = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      40,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    if (isDark) {
      bg.addColorStop(0, '#131d33');
      bg.addColorStop(1, '#0b1222');
    } else {
      bg.addColorStop(0, '#ffffff');
      bg.addColorStop(0.75, '#f8fafc');
      bg.addColorStop(1, '#eef2f6');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    // Subtle engineering drafting border & corner brackets
    ctx.save();
    ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.18)' : 'rgba(100, 116, 139, 0.2)';
    ctx.lineWidth = 1;
    ctx.strokeRect(8, 8, width - 16, height - 16);
    ctx.restore();
    return;
  }

  // 'studio' — Architectural Physics Lab wall + ambient light + oak-slate bench surface
  const wallGrad = ctx.createLinearGradient(0, 0, 0, groundY);
  if (isDark) {
    wallGrad.addColorStop(0, '#0b1220');
    wallGrad.addColorStop(0.75, '#111c32');
    wallGrad.addColorStop(1, '#17233b');
  } else {
    wallGrad.addColorStop(0, '#f1f5f9');
    wallGrad.addColorStop(0.65, '#f8fafc');
    wallGrad.addColorStop(1, '#e2e8f0');
  }
  ctx.fillStyle = wallGrad;
  ctx.fillRect(0, 0, width, height);

  // Soft overhead studio spotlight cone
  ctx.save();
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.25,
    20,
    width * 0.5,
    height * 0.38,
    Math.max(width, height) * 0.6
  );
  glow.addColorStop(0, isDark ? 'rgba(56, 189, 248, 0.06)' : 'rgba(255, 255, 255, 0.72)');
  glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, groundY);

  // Architectural wall acoustic panel seams
  ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.04)';
  ctx.lineWidth = 1;
  const panelStep = Math.max(96, Math.round(width / 6));
  ctx.beginPath();
  for (let x = panelStep; x < width; x += panelStep) {
    ctx.moveTo(x, 0);
    ctx.lineTo(x, groundY);
  }
  ctx.stroke();

  // Floor / Lab Bench Slab below groundY
  if (groundY < height) {
    const tableLipH = Math.min(10, height - groundY);
    const lipGrad = ctx.createLinearGradient(0, groundY, 0, groundY + tableLipH);
    if (isDark) {
      lipGrad.addColorStop(0, '#475569');
      lipGrad.addColorStop(1, '#1e293b');
    } else {
      lipGrad.addColorStop(0, '#cbd5e1');
      lipGrad.addColorStop(1, '#94a3b8');
    }
    ctx.fillStyle = lipGrad;
    ctx.fillRect(0, groundY, width, tableLipH);

    // Subtle oak/slate bench body underneath lip
    if (groundY + tableLipH < height) {
      const benchGrad = ctx.createLinearGradient(0, groundY + tableLipH, 0, height);
      if (isDark) {
        benchGrad.addColorStop(0, '#1e293b');
        benchGrad.addColorStop(1, '#0f172a');
      } else {
        benchGrad.addColorStop(0, '#d6c3a5');
        benchGrad.addColorStop(0.2, '#b99c74');
        benchGrad.addColorStop(1, '#8c6d46');
      }
      ctx.fillStyle = benchGrad;
      ctx.fillRect(0, groundY + tableLipH, width, height - (groundY + tableLipH));

      // Subtle wood/bench grain lines
      ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.03)' : 'rgba(92, 64, 32, 0.12)';
      ctx.lineWidth = 1;
      for (let gy = groundY + tableLipH + 8; gy < height; gy += 11) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(width, gy);
        ctx.stroke();
      }
    }
  }
  ctx.restore();
}

/**
 * Draws a brushed-metal machined plate or strut with specular edge highlights and optional corner bolts.
 */
export function drawBrushedMetalRect(ctx, x, y, w, h, opts = {}) {
  const {
    radius = 4,
    vertical = false,
    isDark = false,
    projector = false,
    tint = 'steel', // 'steel' | 'brass' | 'darkIron'
    bolts = false
  } = opts;

  if (projector) {
    ctx.save();
    ctx.fillStyle = tint === 'darkIron' ? '#334155' : '#cbd5e1';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  const grad = vertical
    ? ctx.createLinearGradient(x, y, x + w, y)
    : ctx.createLinearGradient(x, y, x, y + h);

  if (tint === 'brass') {
    grad.addColorStop(0, '#fef08a');
    grad.addColorStop(0.28, '#eab308');
    grad.addColorStop(0.7, '#ca8a04');
    grad.addColorStop(1, '#854d0e');
  } else if (tint === 'darkIron') {
    grad.addColorStop(0, '#64748b');
    grad.addColorStop(0.25, '#334155');
    grad.addColorStop(0.75, '#1e293b');
    grad.addColorStop(1, '#0f172a');
  } else {
    grad.addColorStop(0, isDark ? '#94a3b8' : '#f1f5f9');
    grad.addColorStop(0.22, isDark ? '#64748b' : '#cbd5e1');
    grad.addColorStop(0.75, isDark ? '#475569' : '#94a3b8');
    grad.addColorStop(1, isDark ? '#1e293b' : '#64748b');
  }

  ctx.fillStyle = grad;
  ctx.strokeStyle = isDark ? '#0f172a' : '#334155';
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.stroke();

  // Clip interior brushed metallic micro-streaks
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2), Math.max(0, radius - 1));
  ctx.clip();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
  ctx.lineWidth = 1;
  if (vertical) {
    for (let sx = x + 3; sx < x + w; sx += 5) {
      ctx.beginPath();
      ctx.moveTo(sx, y);
      ctx.lineTo(sx, y + h);
      ctx.stroke();
    }
  } else {
    for (let sy = y + 3; sy < y + h; sy += 4) {
      ctx.beginPath();
      ctx.moveTo(x, sy);
      ctx.lineTo(x + w, sy);
      ctx.stroke();
    }
  }

  // Top/left specular glint
  ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
  if (vertical) ctx.fillRect(x, y, Math.min(2.5, w * 0.25), h);
  else ctx.fillRect(x, y, w, Math.min(2, h * 0.25));

  if (bolts && w > 24 && h > 16) {
    const br = 2.6;
    const pad = Math.min(7, w * 0.22, h * 0.28);
    const pts = [
      [x + pad, y + pad],
      [x + w - pad, y + pad],
      [x + pad, y + h - pad],
      [x + w - pad, y + h - pad]
    ];
    for (const [bx, by] of pts) {
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(bx - 0.6, by - 0.6, br * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * Draws a natural oak/beech wood physics block (used on Incline / Crates) with real curved grain.
 */
export function drawWoodBlock(ctx, x, y, w, h, opts = {}) {
  const { radius = 5, accentColor = null, projector = false } = opts;

  ctx.save();
  if (projector) {
    ctx.fillStyle = accentColor || '#2563eb';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, radius);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  const grad = ctx.createLinearGradient(x, y, x, y + h);
  grad.addColorStop(0, '#e5b887');
  grad.addColorStop(0.35, '#c9935b');
  grad.addColorStop(0.8, '#a86e3b');
  grad.addColorStop(1, '#7c4d25');

  ctx.fillStyle = grad;
  ctx.strokeStyle = '#451a03';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
  ctx.stroke();

  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x + 1, y + 1, Math.max(1, w - 2), Math.max(1, h - 2), Math.max(0, radius - 1));
  ctx.clip();

  // Organic grain lines
  ctx.strokeStyle = 'rgba(92, 46, 12, 0.24)';
  ctx.lineWidth = 1.1;
  const rows = Math.max(3, Math.floor(h / 7));
  for (let i = 1; i < rows; i++) {
    const yy = y + (i / rows) * h;
    ctx.beginPath();
    ctx.moveTo(x, yy);
    ctx.bezierCurveTo(
      x + w * 0.33,
      yy + (i % 2 === 0 ? 3 : -3),
      x + w * 0.66,
      yy + (i % 2 === 0 ? -2.5 : 2.5),
      x + w,
      yy
    );
    ctx.stroke();
  }

  // Optional anodized corner/band stripe so mass retains color identity
  if (accentColor) {
    ctx.fillStyle = accentColor;
    ctx.fillRect(x, y, w, Math.max(4, h * 0.14));
  }

  // Chamfer highlight
  ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.fillRect(x, y, w, 2);
  ctx.restore();
  ctx.restore();
}

/**
 * Draws a machined cylindrical brass or anodized slotted lab mass (great for Atwood!).
 */
export function drawCylindricalMass(ctx, cx, topY, w, h, opts = {}) {
  const {
    color = '#2563eb',
    metallicStyle = 'anodized', // 'anodized' | 'brass'
    label = '',
    subLabel = '',
    dashed = false,
    alpha = 1,
    projector = false
  } = opts;

  const left = cx - w * 0.5;
  ctx.save();
  ctx.globalAlpha = alpha;

  if (dashed) {
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(left, topY, w, h, 6);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Top steel hanging eyelet & brass collar neck
  const eyeY = topY - 4;
  ctx.strokeStyle = projector ? '#ffffff' : '#cbd5e1';
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.arc(cx, eyeY, 5, 0, Math.PI * 2);
  ctx.stroke();

  if (projector) {
    ctx.fillStyle = color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.roundRect(left, topY, w, h, 7);
    ctx.fill();
    ctx.stroke();
  } else {
    // 3D cylindrical horizontal lighting across mass body
    const cylGrad = ctx.createLinearGradient(left, topY, left + w, topY);
    if (metallicStyle === 'brass') {
      cylGrad.addColorStop(0, '#92400e');
      cylGrad.addColorStop(0.24, '#fbbf24');
      cylGrad.addColorStop(0.42, '#fef08a');
      cylGrad.addColorStop(0.75, '#d97706');
      cylGrad.addColorStop(1, '#78350f');
    } else {
      cylGrad.addColorStop(0, '#0f172a');
      cylGrad.addColorStop(0.22, color);
      cylGrad.addColorStop(0.42, '#ffffff');
      cylGrad.addColorStop(0.48, color);
      cylGrad.addColorStop(1, '#090d16');
    }
    ctx.fillStyle = cylGrad;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(left, topY, w, h, 7);
    ctx.fill();
    ctx.stroke();

    // Subtle horizontal lathe grooves & dark tint band behind label so text ALWAYS reads crisply
    ctx.fillStyle = 'rgba(15, 23, 42, 0.56)';
    ctx.beginPath();
    ctx.roundRect(left + 4, topY + h * 0.2, w - 8, h * 0.6, 5);
    ctx.fill();

    // Top specular rim bevel
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.fillRect(left + 5, topY + 2, w - 10, 2.5);
  }

  // Labels inside weight
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = `750 ${projector ? 13 : 11.5}px Inter, sans-serif`;
  if (label && subLabel) {
    ctx.fillText(label, cx, topY + h * 0.39);
    ctx.font = `600 ${projector ? 11.5 : 10}px ui-monospace, monospace`;
    ctx.fillText(subLabel, cx, topY + h * 0.67);
  } else if (label || subLabel) {
    ctx.fillText(label || subLabel, cx, topY + h * 0.5);
  }

  ctx.restore();
}

/**
 * Draws a continuous woven/braided cord segment whose diagonal twist marks move accurately by `offsetPx`.
 */
export function drawBraidedRope(ctx, x1, y1, x2, y2, opts = {}) {
  const { offsetPx = 0, width = 3.2, isDark = false, projector = false } = opts;
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;

  ctx.save();
  ctx.lineCap = 'round';

  if (projector) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = width + 1;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Base dark cord core + inner braided tone
  ctx.strokeStyle = isDark ? '#475569' : '#334155';
  ctx.lineWidth = width + 1.2;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  ctx.strokeStyle = isDark ? '#cbd5e1' : '#d6d3d1';
  ctx.lineWidth = width - 0.6;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();

  // Moving diagonal fiber weave ticks along segment
  const ux = dx / len;
  const uy = dy / len;
  const nx = -uy;
  const ny = ux;
  const step = 9;
  const phase = ((offsetPx % step) + step) % step;

  ctx.strokeStyle = isDark ? '#475569' : '#57534e';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  for (let d = phase; d < len - 2; d += step) {
    const px = x1 + ux * d;
    const py = y1 + uy * d;
    ctx.moveTo(px - nx * (width * 0.52) - ux * 1.6, py - ny * (width * 0.52) - uy * 1.6);
    ctx.lineTo(px + nx * (width * 0.52) + ux * 1.6, py + ny * (width * 0.52) + uy * 1.6);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws a 3D glossy steel/painted sphere with studio lighting & rotating surface arc.
 */
export function drawSphere3D(ctx, cx, cy, r, opts = {}) {
  const { color = '#2563eb', angle = 0, label = '', subLabel = '', projector = false } = opts;

  ctx.save();
  if (projector) {
    ctx.fillStyle = color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    const g = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.34, r * 0.1, cx, cy, r);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(0.25, color);
    g.addColorStop(0.82, '#0f172a');
    g.addColorStop(1, '#020617');
    ctx.fillStyle = g;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Subtle rotation seam
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.32)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.65, angle, angle + Math.PI * 0.55);
    ctx.stroke();
  }

  if (label || subLabel) {
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `750 ${projector ? 12.5 : 11}px Inter, sans-serif`;
    if (label && subLabel && r >= 18) {
      ctx.fillText(label, cx, cy - 5.5);
      ctx.font = `600 9.5px ui-monospace, monospace`;
      ctx.fillText(subLabel, cx, cy + 7);
    } else {
      ctx.fillText(label || subLabel, cx, cy);
    }
  }
  ctx.restore();
}

/**
 * Lightweight pooled particle engine for sparks, muzzle smoke puffs, and floor dust.
 */
export function createParticleSystem(maxCount = 96) {
  const pool = [];

  function spawn(p) {
    if (pool.length >= maxCount) pool.shift();
    pool.push(p);
  }

  function spawnSparks(x, y, count = 10, color = '#f59e0b', speedScale = 1) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.random() * Math.PI * 2);
      const spd = (35 + Math.random() * 115) * speedScale;
      spawn({
        kind: 'spark',
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 35,
        r: 1.6 + Math.random() * 1.8,
        life: 0.25 + Math.random() * 0.25,
        maxLife: 0.48,
        color,
        gravity: 340
      });
    }
  }

  function spawnSmoke(x, y, dirX = 0, dirY = -1, count = 12) {
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 0.9;
      const baseAng = Math.atan2(dirY, dirX) + spread;
      const spd = 28 + Math.random() * 75;
      spawn({
        kind: 'smoke',
        x: x + (Math.random() - 0.5) * 8,
        y: y + (Math.random() - 0.5) * 8,
        vx: Math.cos(baseAng) * spd,
        vy: Math.sin(baseAng) * spd - 12,
        r: 5 + Math.random() * 9,
        life: 0.55 + Math.random() * 0.55,
        maxLife: 1.1,
        color: 'rgba(226, 232, 240, 0.72)',
        gravity: -18
      });
    }
  }

  function spawnDust(x, y, count = 8) {
    for (let i = 0; i < count; i++) {
      spawn({
        kind: 'smoke',
        x: x + (Math.random() - 0.5) * 18,
        y: y - Math.random() * 3,
        vx: (Math.random() - 0.5) * 85,
        vy: -14 - Math.random() * 38,
        r: 3.5 + Math.random() * 6,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7,
        color: 'rgba(180, 165, 140, 0.65)',
        gravity: 40
      });
    }
  }

  function step(dt) {
    for (let i = pool.length - 1; i >= 0; i--) {
      const p = pool[i];
      p.life -= dt;
      if (p.life <= 0) {
        pool.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.vx *= 1 - Math.min(0.9, dt * 1.8);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'smoke') p.r += dt * 14;
    }
  }

  function draw(ctx) {
    if (pool.length === 0) return;
    ctx.save();
    for (const p of pool) {
      const a = clamp(p.life / p.maxLife, 0, 1);
      ctx.globalAlpha = p.kind === 'spark' ? a : a * 0.55;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function clear() {
    pool.length = 0;
  }

  return {
    spawnSparks,
    spawnSmoke,
    spawnDust,
    step,
    draw,
    clear,
    hasActive: () => pool.length > 0
  };
}
