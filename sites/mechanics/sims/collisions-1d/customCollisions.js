/**
 * customCollisions.js — Multi-Body 1D Custom Workbench Engine & Renderer
 *
 * Supports up to 6 blocks/carts/spheres on a metallic air-track with:
 *   - Event-driven exact N-body 1D collisions + optional left/right walls + optional friction
 *   - Optional per-block spring bumpers (RK4 / sub-stepped spring contact)
 *   - Drag blocks along track, drag velocity tips, 2-finger pinch to scale mass
 *   - Starter templates (5-Ball Newton's Cradle, 3-Block Chain, Heavy-Light Wall Bouncer, Spring Crash)
 */

import { drawVector, scaleVectorLength } from '../../../../shared/js/vectors.js';
import { formatNumber, formatSigned } from '../../../../shared/js/format.js';
import { drawLabBackdrop, drawBrushedMetalRect, drawWoodBlock, drawSphere3D } from '../../../../shared/js/labStudio.js';

const G_ACCEL = 9.8;
export const CUSTOM_WALL_LEFT = -11.0;
export const CUSTOM_WALL_RIGHT = 11.0;
export const MAX_CUSTOM_BLOCKS = 6;
const SPRING_LEN0 = 0.55;

export const CUSTOM_SHAPES = [
  { id: 'cart', label: 'Dynamics Cart' },
  { id: 'crate', label: 'Lab Block' },
  { id: 'sphere', label: 'Steel Sphere' }
];

export const CUSTOM_COLORS = [
  '#2563eb',
  '#ea580c',
  '#0d9488',
  '#7c3aed',
  '#16a34a',
  '#b45309'
];

export function customHalfWidth(mass, shape = 'cart') {
  const base = shape === 'sphere' ? 0.34 : 0.36;
  return base + 0.13 * Math.cbrt(Math.max(0.1, mass));
}

export function customBlockHeight(mass, shape = 'cart') {
  if (shape === 'sphere') return customHalfWidth(mass, shape) * 2;
  return 0.66 + 0.22 * Math.cbrt(Math.max(0.1, mass));
}

export function defaultCustomSpec() {
  return {
    mu: 0,
    leftWall: true,
    rightWall: true,
    eWall: 1,
    blocks: [
      { id: 'cb-1', label: 'm₁', shape: 'cart', color: '#2563eb', mass: 2.0, x0: -6.0, v0: 7.0, e: 1.0, spring: false, k: 120 },
      { id: 'cb-2', label: 'm₂', shape: 'cart', color: '#ea580c', mass: 2.0, x0: -1.5, v0: 0.0, e: 1.0, spring: false, k: 120 },
      { id: 'cb-3', label: 'm₃', shape: 'cart', color: '#0d9488', mass: 4.0, x0: 3.0, v0: -2.0, e: 1.0, spring: false, k: 120 }
    ]
  };
}

export const CUSTOM_TEMPLATES = [
  {
    id: 'cradle-5',
    label: "5-Ball Newton's Cradle",
    build: () => ({
      mu: 0,
      leftWall: true,
      rightWall: true,
      eWall: 1,
      blocks: [
        { id: 'cb-1', label: 'm₁', shape: 'sphere', color: '#2563eb', mass: 2.0, x0: -6.0, v0: 8.0, e: 1.0, spring: false, k: 120 },
        { id: 'cb-2', label: 'm₂', shape: 'sphere', color: '#ea580c', mass: 2.0, x0: 0.0, v0: 0.0, e: 1.0, spring: false, k: 120 },
        { id: 'cb-3', label: 'm₃', shape: 'sphere', color: '#0d9488', mass: 2.0, x0: 1.15, v0: 0.0, e: 1.0, spring: false, k: 120 },
        { id: 'cb-4', label: 'm₄', shape: 'sphere', color: '#7c3aed', mass: 2.0, x0: 2.3, v0: 0.0, e: 1.0, spring: false, k: 120 },
        { id: 'cb-5', label: 'm₅', shape: 'sphere', color: '#16a34a', mass: 2.0, x0: 3.45, v0: 0.0, e: 1.0, spring: false, k: 120 }
      ]
    })
  },
  {
    id: 'chain-3',
    label: '3-Cart Velocity Multiplier',
    build: () => ({
      mu: 0,
      leftWall: false,
      rightWall: false,
      eWall: 1,
      blocks: [
        { id: 'cb-1', label: 'm₁', shape: 'cart', color: '#2563eb', mass: 9.0, x0: -6.5, v0: 4.0, e: 1.0, spring: false, k: 120 },
        { id: 'cb-2', label: 'm₂', shape: 'cart', color: '#ea580c', mass: 3.0, x0: -1.5, v0: 0.0, e: 1.0, spring: false, k: 120 },
        { id: 'cb-3', label: 'm₃', shape: 'cart', color: '#0d9488', mass: 1.0, x0: 3.5, v0: 0.0, e: 1.0, spring: false, k: 120 }
      ]
    })
  },
  {
    id: 'pi-wall',
    label: 'Heavy-Light Wall Bouncer',
    build: () => ({
      mu: 0,
      leftWall: true,
      rightWall: false,
      eWall: 1,
      blocks: [
        { id: 'cb-1', label: 'm₁', shape: 'crate', color: '#2563eb', mass: 0.5, x0: -5.5, v0: 0.0, e: 1.0, spring: false, k: 120 },
        { id: 'cb-2', label: 'm₂', shape: 'crate', color: '#ea580c', mass: 16.0, x0: 2.0, v0: -4.5, e: 1.0, spring: false, k: 120 }
      ]
    })
  },
  {
    id: 'spring-crash',
    label: 'Spring-Bumper Train',
    build: () => ({
      mu: 0,
      leftWall: true,
      rightWall: true,
      eWall: 1,
      blocks: [
        { id: 'cb-1', label: 'm₁', shape: 'cart', color: '#2563eb', mass: 3.0, x0: -6.0, v0: 6.5, e: 1.0, spring: true, k: 95 },
        { id: 'cb-2', label: 'm₂', shape: 'cart', color: '#ea580c', mass: 3.0, x0: 0.0, v0: -3.5, e: 1.0, spring: true, k: 95 },
        { id: 'cb-3', label: 'm₃', shape: 'cart', color: '#7c3aed', mass: 4.0, x0: 5.5, v0: 0.0, e: 1.0, spring: false, k: 120 }
      ]
    })
  }
];

export function cloneCustomSpec(spec) {
  return JSON.parse(JSON.stringify(spec));
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function sanitizeCustomSpec(raw) {
  const base = defaultCustomSpec();
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.blocks)) return base;

  const blocks = [];
  const used = new Set();
  for (let i = 0; i < Math.min(MAX_CUSTOM_BLOCKS, raw.blocks.length); i++) {
    const b = raw.blocks[i];
    if (!b || typeof b !== 'object') continue;
    const id = typeof b.id === 'string' && b.id && !used.has(b.id) ? b.id : `cb-${i + 1}`;
    used.add(id);
    const shape = b.shape === 'crate' || b.shape === 'sphere' ? b.shape : 'cart';
    const mass = Number(clampNum(b.mass, 0.1, 20, 2).toFixed(2));
    blocks.push({
      id,
      label: typeof b.label === 'string' && b.label.trim() ? b.label.trim().slice(0, 8) : `m${i + 1}`,
      shape,
      color: typeof b.color === 'string' && b.color.startsWith('#') ? b.color : CUSTOM_COLORS[i % CUSTOM_COLORS.length],
      mass,
      x0: Number(clampNum(b.x0, CUSTOM_WALL_LEFT + 0.8, CUSTOM_WALL_RIGHT - 0.8, -4 + i * 2.5).toFixed(2)),
      v0: Number(clampNum(b.v0, -15, 15, 0).toFixed(2)),
      e: Number(clampNum(b.e, 0, 1, 1).toFixed(2)),
      spring: Boolean(b.spring),
      k: Math.round(clampNum(b.k, 20, 500, 120))
    });
  }

  // Sort left-to-right and resolve initial overlaps cleanly
  blocks.sort((a, b) => a.x0 - b.x0);
  for (let i = 1; i < blocks.length; i++) {
    const prev = blocks[i - 1];
    const cur = blocks[i];
    const minDist = customHalfWidth(prev.mass, prev.shape) + customHalfWidth(cur.mass, cur.shape) + 0.08;
    if (cur.x0 - prev.x0 < minDist) {
      cur.x0 = Number(Math.min(CUSTOM_WALL_RIGHT - 0.6, prev.x0 + minDist).toFixed(2));
    }
  }

  return {
    mu: Number(clampNum(raw.mu, 0, 0.5, 0).toFixed(2)),
    leftWall: raw.leftWall !== false,
    rightWall: raw.rightWall !== false,
    eWall: Number(clampNum(raw.eWall, 0, 1, 1).toFixed(2)),
    blocks
  };
}

export function createCustomState(spec) {
  const blocks = spec.blocks.map((b) => ({
    id: b.id,
    label: b.label,
    shape: b.shape,
    color: b.color,
    mass: b.mass,
    hw: customHalfWidth(b.mass, b.shape),
    h: customBlockHeight(b.mass, b.shape),
    x: b.x0,
    v: b.v0,
    e: b.e,
    spring: b.spring,
    k: b.k,
    wheelAngle: 0,
    squash: 0
  }));

  let pInit = 0;
  let keInit = 0;
  for (const b of blocks) {
    pInit += b.mass * b.v;
    keInit += 0.5 * b.mass * b.v * b.v;
  }

  return {
    t: 0,
    blocks,
    stopped: false,
    stopReason: '',
    collisionCount: 0,
    wallHitCount: 0,
    impactFlash: 0,
    lastImpactX: 0,
    springPE: 0,
    pInit,
    keInit,
    lastTransform: { scale: 30, worldCenter: 0, groundY: 260, width: 700, height: 420 }
  };
}

export function resetCustomState(state, spec) {
  const fresh = createCustomState(spec);
  const keepT = state.lastTransform;
  Object.assign(state, fresh);
  if (keepT) state.lastTransform = keepT;
  return state;
}

export function stepCustom(state, dt, spec, { onImpact = null } = {}) {
  if (state.stopped || state.blocks.length === 0) return false;

  const blocks = state.blocks;
  const mu = spec.mu || 0;

  // Sub-step into 8 micro-steps when springs are active, or event-driven impacts
  const hasSpring = blocks.some((b) => b.spring);
  const subN = hasSpring ? 6 : 1;
  const subDt = dt / subN;

  for (let s = 0; s < subN; s++) {
    let rem = subDt;
    let guard = 0;

    while (rem > 1e-12 && guard < 128) {
      guard++;

      // Spring forces between adjacent blocks if left block has spring enabled
      const accel = new Float64Array(blocks.length);
      let curSpringPE = 0;

      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        if (mu > 0 && Math.abs(b.v) > 1e-6) {
          accel[i] += -Math.sign(b.v) * mu * G_ACCEL;
        }
        if (b.spring && i + 1 < blocks.length) {
          const nb = blocks[i + 1];
          const dist = (nb.x - nb.hw) - (b.x + b.hw);
          if (dist < SPRING_LEN0) {
            const delta = SPRING_LEN0 - dist;
            const fS = b.k * delta;
            accel[i] -= fS / b.mass;
            accel[i + 1] += fS / nb.mass;
            curSpringPE += 0.5 * b.k * delta * delta;
          }
        }
      }
      state.springPE = curSpringPE;

      // Find earliest hard contact or wall hit
      let dtEv = rem;
      let evType = 'none';
      let evIdx = -1;

      for (let i = 0; i < blocks.length - 1; i++) {
        const a = blocks[i];
        const b = blocks[i + 1];
        const gap = (b.x - b.hw) - (a.x + a.hw);
        const relV = a.v - b.v;
        if (gap <= 1e-10 && relV > 1e-10) {
          dtEv = 0;
          evType = 'pair';
          evIdx = i;
          break;
        }
        if (relV > 1e-11) {
          const tHit = gap / relV;
          if (tHit < dtEv) {
            dtEv = tHit;
            evType = 'pair';
            evIdx = i;
          }
        }
      }

      if (spec.leftWall && blocks.length > 0) {
        const b0 = blocks[0];
        if (b0.v < -1e-11) {
          const dL = (b0.x - b0.hw) - CUSTOM_WALL_LEFT;
          const tL = dL <= 1e-10 ? 0 : dL / (-b0.v);
          if (tL < dtEv) {
            dtEv = tL;
            evType = 'wallL';
            evIdx = 0;
          }
        }
      }

      if (spec.rightWall && blocks.length > 0) {
        const bn = blocks[blocks.length - 1];
        if (bn.v > 1e-11) {
          const dR = CUSTOM_WALL_RIGHT - (bn.x + bn.hw);
          const tR = dR <= 1e-10 ? 0 : dR / bn.v;
          if (tR < dtEv) {
            dtEv = tR;
            evType = 'wallR';
            evIdx = blocks.length - 1;
          }
        }
      }

      if (dtEv > 0) {
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i];
          const nextV = b.v + accel[i] * dtEv;
          if (mu > 0 && b.v * nextV < 0 && !b.spring) {
            b.v = 0;
          } else {
            b.x += b.v * dtEv + 0.5 * accel[i] * dtEv * dtEv;
            b.v = nextV;
          }
          b.wheelAngle += (b.v * dtEv) / 0.14;
        }
        state.t += dtEv;
        rem -= dtEv;
      }

      if (evType === 'pair' && evIdx >= 0) {
        const a = blocks[evIdx];
        const b = blocks[evIdx + 1];
        const mid = 0.5 * (a.x + a.hw + (b.x - b.hw));
        a.x = mid - a.hw;
        b.x = mid + b.hw;

        const e = Math.min(a.e, b.e);
        const u1 = a.v;
        const u2 = b.v;
        const sumM = a.mass + b.mass;
        a.v = ((a.mass - e * b.mass) * u1 + (1 + e) * b.mass * u2) / sumM;
        b.v = ((b.mass - e * a.mass) * u2 + (1 + e) * a.mass * u1) / sumM;

        const relS = Math.abs(u1 - u2);
        a.squash = Math.min(0.24, relS * 0.015);
        b.squash = Math.min(0.24, relS * 0.015);
        state.collisionCount += 1;
        state.impactFlash = 1.0;
        state.lastImpactX = mid;
        if (onImpact) onImpact(relS);
      } else if (evType === 'wallL') {
        const b0 = blocks[0];
        const u = b0.v;
        b0.x = CUSTOM_WALL_LEFT + b0.hw;
        b0.v = -spec.eWall * u;
        b0.squash = Math.min(0.24, Math.abs(u) * 0.015);
        state.wallHitCount += 1;
        state.collisionCount += 1;
        state.impactFlash = 1.0;
        state.lastImpactX = CUSTOM_WALL_LEFT;
        if (onImpact) onImpact(Math.abs(u));
      } else if (evType === 'wallR') {
        const bn = blocks[blocks.length - 1];
        const u = bn.v;
        bn.x = CUSTOM_WALL_RIGHT - bn.hw;
        bn.v = -spec.eWall * u;
        bn.squash = Math.min(0.24, Math.abs(u) * 0.015);
        state.wallHitCount += 1;
        state.collisionCount += 1;
        state.impactFlash = 1.0;
        state.lastImpactX = CUSTOM_WALL_RIGHT;
        if (onImpact) onImpact(Math.abs(u));
      } else {
        break;
      }
    }
  }

  state.impactFlash = Math.max(0, state.impactFlash - dt * 3.4);
  for (const b of blocks) {
    b.squash = Math.max(0, b.squash - dt * 1.4);
  }

  // Track-end auto-pause when walls are off
  if (blocks.length > 0) {
    const first = blocks[0];
    const last = blocks[blocks.length - 1];
    if (!spec.leftWall && first.x - first.hw <= -15 && first.v < -1e-6) {
      state.stopped = true;
      state.stopReason = 'Left track end reached — enable Left Wall to bounce';
    } else if (!spec.rightWall && last.x + last.hw >= 15 && last.v > 1e-6) {
      state.stopped = true;
      state.stopReason = 'Right track end reached — enable Right Wall to bounce';
    } else if (mu > 0 && state.t > 0.1 && blocks.every((b) => Math.abs(b.v) < 1e-5)) {
      state.stopped = true;
      state.stopReason = 'Friction brought all blocks to rest';
    }
  }

  return !state.stopped;
}

export function getCustomMetrics(state) {
  let pTot = 0;
  let keTot = 0;
  let mTot = 0;
  let mxSum = 0;
  for (const b of state.blocks) {
    pTot += b.mass * b.v;
    keTot += 0.5 * b.mass * b.v * b.v;
    mTot += b.mass;
    mxSum += b.mass * b.x;
  }
  return {
    pTot,
    keTot: keTot + state.springPE,
    xCM: mTot > 0 ? mxSum / mTot : 0,
    vCM: mTot > 0 ? pTot / mTot : 0
  };
}

export function hitTestCustomTrack(state, px, py) {
  const tr = state.lastTransform;
  if (!tr) return null;
  const toPxX = (wx) => tr.width * 0.5 + (wx - tr.worldCenter) * tr.scale;

  // 1. Check velocity tip handles first
  for (let i = state.blocks.length - 1; i >= 0; i--) {
    const b = state.blocks[i];
    if (Math.abs(b.v) < 0.05) continue;
    const cx = toPxX(b.x);
    const hPx = Math.max(40, b.h * tr.scale);
    const topY = tr.groundY - 7 - hPx;
    const len = scaleVectorLength(b.v, 11, 20, 115);
    const tipX = cx + Math.sign(b.v) * len;
    const tipY = topY - 12;
    if (Math.hypot(px - tipX, py - tipY) <= 24) {
      return { kind: 'vel', id: b.id };
    }
  }

  // 2. Check block bodies
  for (let i = state.blocks.length - 1; i >= 0; i--) {
    const b = state.blocks[i];
    const cx = toPxX(b.x);
    const wPx = Math.max(54, b.hw * 2 * tr.scale);
    const hPx = Math.max(40, b.h * tr.scale);
    const topY = tr.groundY - 7 - hPx;
    if (px >= cx - wPx * 0.5 - 8 && px <= cx + wPx * 0.5 + 8 && py >= topY - 10 && py <= tr.groundY + 8) {
      return { kind: 'block', id: b.id };
    }
  }

  return null;
}

export function drawCustomScene(ctx, state, spec, layout, opts = {}) {
  const { width, height, dpr } = layout;
  const {
    selectedId = null,
    labeler = null,
    toggles = {},
    projector = false,
    reducedMotion = false,
    drawSpark = true,
    particles = null
  } = opts;

  const root = document.documentElement;
  const isDark =
    root.getAttribute('data-theme') === 'dark' ||
    projector ||
    (root.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const lineCol = isDark ? '#64748b' : '#334155';
  const gridCol = isDark ? 'rgba(241,245,249,0.06)' : 'rgba(15,23,42,0.045)';
  const labelBg = projector ? 'rgba(7, 13, 28, 0.94)' : isDark ? '#0f172a' : '#ffffff';

  const groundY = Math.round(height * 0.65);
  const benchY = Math.round(height * 0.80);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabBackdrop(ctx, width, height, { style: 'studio', isDark, projector, groundY: benchY });

  let minX = spec.leftWall ? CUSTOM_WALL_LEFT - 0.8 : -7.5;
  let maxX = spec.rightWall ? CUSTOM_WALL_RIGHT + 0.8 : 7.5;
  for (const b of state.blocks) {
    minX = Math.min(minX, b.x - b.hw - 1.5);
    maxX = Math.max(maxX, b.x + b.hw + 1.5);
  }
  const span = Math.max(11.5, maxX - minX + 1.6);
  const padLR = width < 440 ? 22 : 38;
  const scale = Math.max(4, Math.min(68, (width - padLR * 2) / span));
  const worldCenter = (minX + maxX) * 0.5;
  const toPxX = (wx) => width * 0.5 + (wx - worldCenter) * scale;

  state.lastTransform = { scale, worldCenter, groundY, width, height };

  // Background meter grid
  const step = scale < 22 ? 5 : scale < 34 ? 2 : 1;
  const leftW = (0 - width * 0.5) / scale + worldCenter;
  const rightW = (width - width * 0.5) / scale + worldCenter;
  const sTick = Math.floor(leftW / step) * step;
  const eTick = Math.ceil(rightW / step) * step;

  ctx.strokeStyle = gridCol;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let wx = sTick; wx <= eTick; wx += step) {
    const px = toPxX(wx);
    ctx.moveTo(px, 12);
    ctx.lineTo(px, groundY);
  }
  ctx.stroke();

  // Extruded Air-Track Pedestals + Brushed Aluminum Track Beam
  const railH = 26;
  if (!projector && benchY > groundY + railH + 6) {
    for (const lx of [Math.round(width * 0.18), Math.round(width * 0.82)]) {
      drawBrushedMetalRect(ctx, lx - 10, groundY + railH - 2, 20, benchY - (groundY + railH) + 2, {
        vertical: true,
        tint: 'darkIron',
        isDark
      });
      drawBrushedMetalRect(ctx, lx - 28, benchY - 8, 56, 9, {
        radius: 3,
        tint: 'darkIron',
        isDark,
        bolts: true
      });
    }
  }
  drawBrushedMetalRect(ctx, -4, groundY, width + 8, railH, {
    radius: 0,
    tint: 'steel',
    isDark,
    projector
  });

  // Graduated ruler ticks engraved onto rail face
  ctx.font = `700 ${projector ? 11.5 : 10}px ui-monospace, monospace`;
  ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.strokeStyle = lineCol;
  ctx.lineWidth = 1.3;
  for (let wx = sTick; wx <= eTick; wx += step) {
    const px = toPxX(wx);
    if (px < 16 || px > width - 16) continue;
    ctx.beginPath();
    ctx.moveTo(px, groundY);
    ctx.lineTo(px, groundY + 7);
    ctx.stroke();
    ctx.fillText(`${wx}m`, px, groundY + 11);
  }

  const obstacles = [];

  // End Walls with rubber bumper strips
  const wallW = 16;
  const wallH = Math.max(88, scale * 2.3);
  if (spec.leftWall) {
    const wx = toPxX(CUSTOM_WALL_LEFT);
    ctx.fillStyle = isDark ? '#334155' : '#94a3b8';
    ctx.fillRect(wx - wallW, groundY - wallH, wallW, wallH);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(wx - 4, groundY - wallH + 6, 4, wallH - 12);
    obstacles.push({ x: wx - wallW, y: groundY - wallH, w: wallW, h: wallH, margin: 4, label: 'wallL' });
  }
  if (spec.rightWall) {
    const wx = toPxX(CUSTOM_WALL_RIGHT);
    ctx.fillStyle = isDark ? '#334155' : '#94a3b8';
    ctx.fillRect(wx, groundY - wallH, wallW, wallH);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(wx, groundY - wallH + 6, 4, wallH - 12);
    obstacles.push({ x: wx, y: groundY - wallH, w: wallW, h: wallH, margin: 4, label: 'wallR' });
  }

  // Draw Springs between blocks
  for (let i = 0; i < state.blocks.length; i++) {
    const b = state.blocks[i];
    if (!b.spring) continue;
    const face1 = toPxX(b.x + b.hw);
    const nextB = state.blocks[i + 1];
    const maxEnd = nextB ? Math.min(nextB.x - nextB.hw, b.x + b.hw + SPRING_LEN0) : b.x + b.hw + SPRING_LEN0;
    const face2 = toPxX(maxEnd);
    const sy = groundY - 22;
    const len = face2 - face1;
    if (len > 4) {
      ctx.save();
      ctx.strokeStyle = nextB && nextB.x - nextB.hw < b.x + b.hw + SPRING_LEN0 ? '#dc2626' : '#475569';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(face1, sy);
      for (let k = 1; k < 10; k++) {
        ctx.lineTo(face1 + (k / 10) * len, sy + (k % 2 === 1 ? -7 : 7));
      }
      ctx.lineTo(face2, sy);
      ctx.stroke();
      ctx.restore();
    }
  }

  // Draw Blocks (Cart / Crate / Sphere) with spinning wheels
  const vecQueue = [];
  for (const b of state.blocks) {
    const cx = toPxX(b.x);
    const sq = projector || reducedMotion ? 0 : b.squash;
    const wPx = Math.max(54, b.hw * 2 * scale * (1 - sq * 0.45));
    const hPx = Math.max(40, b.h * scale * (1 + sq * 0.45));
    const wheelR = b.shape === 'sphere' ? 0 : 6;
    const topY = groundY - wheelR * 1.4 - hPx;
    const leftX = cx - wPx * 0.5;
    const isSel = selectedId === b.id;

    ctx.save();
    if (isSel) {
      ctx.strokeStyle = '#0ea5e9';
      ctx.lineWidth = 3;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.roundRect(leftX - 5, topY - 5, wPx + 10, hPx + 10, 9);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    if (b.shape === 'sphere') {
      const rPx = Math.max(22, Math.min(wPx, hPx) * 0.5);
      const sy = groundY - rPx;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.2)';
      ctx.beginPath();
      ctx.ellipse(cx, groundY + 1, rPx * 0.72, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      drawSphere3D(ctx, cx, sy, rPx, { color: b.color, angle: b.wheelAngle, projector });
      obstacles.push({ kind: 'circle', cx, cy: sy, r: rPx + 4, label: b.label });
    } else if (b.shape === 'crate') {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.beginPath();
      ctx.ellipse(cx, groundY + 1, wPx * 0.44, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      drawWoodBlock(ctx, leftX, topY, wPx, hPx, { radius: 6, accentColor: b.color, projector });
      // Dark badge behind text so wood grain never compromises label readability
      ctx.fillStyle = 'rgba(15, 23, 42, 0.65)';
      ctx.beginPath();
      ctx.roundRect(cx - 21, topY + hPx * 0.22, 42, hPx * 0.58, 5);
      ctx.fill();
      obstacles.push({ x: leftX, y: topY, w: wPx, h: hPx, margin: 5, label: b.label });
    } else {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.beginPath();
      ctx.ellipse(cx, groundY + 1, wPx * 0.44, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      const grad = ctx.createLinearGradient(leftX, topY, leftX, topY + hPx);
      grad.addColorStop(0, b.color);
      grad.addColorStop(1, '#0f172a');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.roundRect(leftX, topY, wPx, hPx, 7);
      ctx.fill();
      ctx.stroke();

      // Specular bevel highlight
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.roundRect(leftX + 3, topY + 2.5, wPx - 6, hPx * 0.34, 5);
      ctx.fill();

      // Dynamics cart spinning spoked wheels
      for (const wxOff of [0.24, 0.76]) {
        const wx = leftX + wPx * wxOff;
        const wy = groundY - wheelR;
        ctx.fillStyle = '#1e293b';
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(wx, wy, wheelR, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 1.2;
        for (let k = 0; k < 3; k += 1) {
          const a = b.wheelAngle + (k * Math.PI) / 3;
          ctx.beginPath();
          ctx.moveTo(wx + Math.cos(a) * (wheelR * 0.72), wy + Math.sin(a) * (wheelR * 0.72));
          ctx.lineTo(wx - Math.cos(a) * (wheelR * 0.72), wy - Math.sin(a) * (wheelR * 0.72));
          ctx.stroke();
        }
      }
      obstacles.push({ x: leftX, y: topY, w: wPx, h: hPx, margin: 5, label: b.label });
    }

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const cyText = b.shape === 'sphere' ? groundY - Math.max(22, Math.min(wPx, hPx) * 0.5) : topY + hPx * 0.5;
    ctx.font = `750 ${projector ? 13 : 11.5}px Inter, sans-serif`;
    ctx.fillText(b.label, cx, cyText - 7);
    ctx.font = `600 ${projector ? 11 : 9.5}px ui-monospace, monospace`;
    ctx.fillText(`${b.mass.toFixed(1)}kg`, cx, cyText + 8);
    ctx.restore();

    if (toggles.showVel !== false && Math.abs(b.v) > 0.05) {
      const len = scaleVectorLength(b.v, 11, 20, 115);
      const dx = Math.sign(b.v) * len;
      const vy = (b.shape === 'sphere' ? groundY - Math.max(22, Math.min(wPx, hPx) * 0.5) * 2 : topY) - 12;
      vecQueue.push({
        key: `v-${b.id}`,
        x: cx,
        y: vy,
        dx,
        dy: 0,
        color: b.color,
        shortLabel: `v${b.label.replace('m', '')}`,
        fullLabel: `v(${b.label}) = ${formatSigned(b.v, 'm/s')}`,
        labelSide: 'top'
      });
      const sLen = Math.max(4, Math.abs(dx) - 16);
      obstacles.push({
        kind: 'obb',
        cx: cx + Math.sign(dx) * (sLen * 0.5),
        cy: vy,
        w: sLen,
        h: 10,
        angleRad: 0,
        margin: 3,
        label: `shaft:${b.id}`
      });
    }
  }

  if (particles && !projector && !reducedMotion) {
    particles.draw(ctx);
  }

  // Impact shockwave ring
  if (drawSpark && state.impactFlash > 0.02) {
    const ix = toPxX(state.lastImpactX);
    ctx.save();
    ctx.strokeStyle = '#dc2626';
    ctx.globalAlpha = state.impactFlash * 0.65;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(ix, groundY - 26, 12 + (1 - state.impactFlash) * 34, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (labeler) {
    labeler.beginFrame({
      bounds: { width, height, pad: 8 },
      obstacles,
      labelBg,
      projector,
      debug: opts.debugLabels
    });
  }

  for (const v of vecQueue) {
    drawVector(ctx, {
      x: v.x,
      y: v.y,
      dx: v.dx,
      dy: v.dy,
      color: v.color,
      shortLabel: v.shortLabel,
      fullLabel: v.fullLabel,
      labelKey: v.key,
      showLabel: toggles.showLabels !== false,
      labelSide: v.labelSide,
      lineWidth: projector ? 3.6 : 2.9,
      labeler,
      labelBg,
      projector,
      fontSize: projector ? 13 : 11.5
    });
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

export function getCustomFormulaHTML(spec, state) {
  const m = getCustomMetrics(state);
  return `
    <div class="formula-step">
      <div class="formula-step__title">Multi-Body Linear Momentum</div>
      <div class="formula-step__eq">
        P_init = ${formatNumber(state.pInit, 2)} kg·m/s &nbsp;|&nbsp; P_now = <strong>${formatNumber(m.pTot, 2)} kg·m/s</strong><br>
        v_CM = <strong>${formatNumber(m.vCM, 3)} m/s</strong> &nbsp;|&nbsp; Collisions: <strong>${state.collisionCount}</strong>
      </div>
    </div>
    <div class="formula-step">
      <div class="formula-step__title">Total Kinetic + Spring Energy</div>
      <div class="formula-step__eq">
        E_init = ${formatNumber(state.keInit, 2)} J &nbsp;|&nbsp; E_now = <strong>${formatNumber(m.keTot, 2)} J</strong>
        ${spec.mu > 0 ? `<br>Friction μ = ${spec.mu.toFixed(2)} dissipating energy` : ''}
      </div>
    </div>
  `;
}
