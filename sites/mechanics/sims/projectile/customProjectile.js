/**
 * customProjectile.js — Interactive Custom Workbench for Projectile Motion
 *
 * Allows students & mentors to place and drag elements directly on canvas:
 *   - Movable Launcher (x0, y0, u, angle)
 *   - Obstacles / Platforms / Cliffs (x, y, width, height) with bounce restitution
 *   - Target Hoops (mid-air rings) & Ground/Platform Target Pads
 *   - Wind Zones (local horizontal/vertical wind field regions)
 *   - Full RK4 solver (integrator.js), collision resolution, preview curve, & energy test
 */

import { DEFAULT_FIXED_DT, createRK4Workspace, rk4Step } from '../../../../shared/js/integrator.js';
import { scaleVectorLength, drawVector } from '../../../../shared/js/vectors.js';
import { drawLabBackdrop, drawBrushedMetalRect, drawSphere3D } from '../../../../shared/js/labStudio.js';

const MAX_TRAIL = 3600;
const MAX_STROBE = 256;
const MAX_PREVIEW = 1200;

export function defaultCustomSpec() {
  return {
    u: 28,
    angle: 48,
    g: 9.8,
    mass: 1.0,
    restitution: 0.45,
    dragEnabled: false,
    dragK: 0.015,
    launcher: { x: 2, y: 4 },
    obstacles: [
      { id: 'W1', label: 'Wall 1', x: 34, y: 0, w: 3, h: 16 },
      { id: 'P1', label: 'Roof', x: 56, y: 0, w: 14, h: 8 }
    ],
    targets: [
      { id: 'H1', kind: 'hoop', label: 'Hoop 1', x: 35.5, y: 22, r: 3.0 },
      { id: 'T1', kind: 'pad', label: 'Target 1', x: 63, y: 8, r: 2.5 }
    ],
    winds: [
      { id: 'Z1', label: 'Tailwind', x: 14, y: 6, w: 18, h: 24, vx: 6.0, vy: 0.0, k: 0.04 }
    ]
  };
}

function clamp(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

export function sanitizeCustomSpec(raw) {
  const base = defaultCustomSpec();
  if (!raw || typeof raw !== 'object') return base;

  const spec = {
    u: clamp(raw.u, 0, 100, base.u),
    angle: clamp(raw.angle, 0, 90, base.angle),
    g: clamp(raw.g, 1, 30, base.g),
    mass: clamp(raw.mass, 0.1, 20, base.mass),
    restitution: clamp(raw.restitution, 0, 0.95, base.restitution),
    dragEnabled: Boolean(raw.dragEnabled),
    dragK: clamp(raw.dragK, 0, 0.5, base.dragK),
    launcher: {
      x: clamp(raw.launcher?.x, 0, 120, base.launcher.x),
      y: clamp(raw.launcher?.y, 0, 50, base.launcher.y)
    },
    obstacles: Array.isArray(raw.obstacles)
      ? raw.obstacles.slice(0, 12).map((o, idx) => ({
          id: typeof o?.id === 'string' && o.id ? o.id : `W${idx + 1}`,
          label: typeof o?.label === 'string' && o.label ? o.label : `Block ${idx + 1}`,
          x: clamp(o?.x, 0, 240, 25 + idx * 12),
          y: clamp(o?.y, 0, 60, 0),
          w: clamp(o?.w, 1, 60, 4),
          h: clamp(o?.h, 1, 60, 12)
        }))
      : base.obstacles,
    targets: Array.isArray(raw.targets)
      ? raw.targets.slice(0, 12).map((t, idx) => ({
          id: typeof t?.id === 'string' && t.id ? t.id : `T${idx + 1}`,
          kind: t?.kind === 'hoop' ? 'hoop' : 'pad',
          label: typeof t?.label === 'string' && t.label ? t.label : (t?.kind === 'hoop' ? `Hoop ${idx + 1}` : `Pad ${idx + 1}`),
          x: clamp(t?.x, 0, 260, 30 + idx * 15),
          y: clamp(t?.y, 0, 80, t?.kind === 'hoop' ? 18 : 0),
          r: clamp(t?.r, 1, 10, t?.kind === 'hoop' ? 3 : 2.5)
        }))
      : base.targets,
    winds: Array.isArray(raw.winds)
      ? raw.winds.slice(0, 8).map((z, idx) => ({
          id: typeof z?.id === 'string' && z.id ? z.id : `Z${idx + 1}`,
          label: typeof z?.label === 'string' && z.label ? z.label : `Wind ${idx + 1}`,
          x: clamp(z?.x, 0, 240, 15 + idx * 15),
          y: clamp(z?.y, 0, 80, 4),
          w: clamp(z?.w, 4, 80, 18),
          h: clamp(z?.h, 4, 80, 24),
          vx: clamp(z?.vx, -40, 40, 6),
          vy: clamp(z?.vy, -30, 30, 0),
          k: clamp(z?.k, 0.005, 0.25, 0.04)
        }))
      : base.winds
  };

  return spec;
}

/**
 * Computes aerodynamic force from global quadratic drag plus any enclosing Wind Zones.
 */
function evalForcesAt(x, y, vx, vy, spec, out) {
  let fx = 0;
  let fy = -spec.mass * spec.g;
  let windFx = 0;
  let windFy = 0;
  let inWind = false;

  let dragFx = 0;
  let dragFy = 0;

  if (spec.dragEnabled && spec.dragK > 0) {
    const sp = Math.hypot(vx, vy);
    if (sp > 0) {
      dragFx = -spec.dragK * sp * vx;
      dragFy = -spec.dragK * sp * vy;
      fx += dragFx;
      fy += dragFy;
    }
  }

  for (let i = 0; i < spec.winds.length; i++) {
    const z = spec.winds[i];
    if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) {
      inWind = true;
      const rvx = z.vx - vx;
      const rvy = z.vy - vy;
      const rSp = Math.hypot(rvx, rvy);
      if (rSp > 0) {
        const zfx = z.k * rSp * rvx;
        const zfy = z.k * rSp * rvy;
        windFx += zfx;
        windFy += zfy;
        fx += zfx;
        fy += zfy;
      }
    }
  }

  out.ax = fx / spec.mass;
  out.ay = fy / spec.mass;
  out.windFx = windFx;
  out.windFy = windFy;
  out.inWind = inWind;
  out.dragFx = dragFx;
  out.dragFy = dragFy;
}

const forceScratch = { ax: 0, ay: 0, windFx: 0, windFy: 0, inWind: false, dragFx: 0, dragFy: 0 };

function customDeriv(yVec, _t, out, spec) {
  const vx = yVec[2];
  const vy = yVec[3];
  evalForcesAt(yVec[0], yVec[1], vx, vy, spec, forceScratch);
  out[0] = vx;
  out[1] = vy;
  out[2] = forceScratch.ax;
  out[3] = forceScratch.ay;
}

function pointSegDistSq(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= 1e-12) return (px - ax) * (px - ax) + (py - ay) * (py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/**
 * Resolves ground & rectangular obstacle collisions for one sub-step segment.
 * Returns { stopped: boolean }.
 */
function resolveCollisions(yVec, prevX, prevY, spec, options) {
  if (!options.checkStops) return false;

  const e = spec.restitution;
  let x = yVec[0];
  let y = yVec[1];
  let vx = yVec[2];
  let vy = yVec[3];

  // Obstacle AABB sweep tests (top surface & side walls)
  for (let i = 0; i < spec.obstacles.length; i++) {
    const ob = spec.obstacles[i];
    const left = ob.x;
    const right = ob.x + ob.w;
    const bot = ob.y;
    const top = ob.y + ob.h;

    if (x >= left && x <= right && y >= bot && y <= top) {
      if (prevY >= top && vy <= 0) {
        y = top;
        if (e > 0.02 && Math.abs(vy) > 0.85) {
          vy = -e * vy;
          vx *= 0.92;
        } else {
          vy = 0;
          vx = 0;
          yVec[0] = x; yVec[1] = y; yVec[2] = 0; yVec[3] = 0;
          return true;
        }
      } else if (prevX <= left && vx > 0) {
        x = left - 0.01;
        if (e > 0.02 && Math.abs(vx) > 0.5) {
          vx = -e * vx;
        } else {
          vx = 0;
          vy = 0;
          yVec[0] = x; yVec[1] = y; yVec[2] = 0; yVec[3] = 0;
          return true;
        }
      } else if (prevX >= right && vx < 0) {
        x = right + 0.01;
        if (e > 0.02 && Math.abs(vx) > 0.5) {
          vx = -e * vx;
        } else {
          vx = 0;
          vy = 0;
          yVec[0] = x; yVec[1] = y; yVec[2] = 0; yVec[3] = 0;
          return true;
        }
      } else if (prevY <= bot && vy > 0) {
        y = bot - 0.01;
        vy = -Math.max(0.15, e) * vy;
      } else {
        // Fallback if spawned or moved inside an obstacle: settle cleanly without jitter
        vx = 0;
        vy = 0;
        yVec[0] = x; yVec[1] = y; yVec[2] = 0; yVec[3] = 0;
        return true;
      }
    }
  }

  // Ground plane y = 0
  if (y <= 0 && (prevY > 0 || vy <= 0)) {
    const denom = prevY - y;
    const frac = denom > 1e-9 && prevY > 0 ? Math.max(0, Math.min(1, prevY / denom)) : 1;
    x = prevX + frac * (x - prevX);
    y = 0;
    if (e > 0.02 && Math.abs(vy) > 0.85) {
      vy = -e * vy;
      vx *= 0.92;
    } else {
      vy = 0;
      vx = 0;
      yVec[0] = x; yVec[1] = 0; yVec[2] = 0; yVec[3] = 0;
      return true;
    }
  }

  yVec[0] = x;
  yVec[1] = y;
  yVec[2] = vx;
  yVec[3] = vy;
  return false;
}

export function createCustomState(spec) {
  const state = {
    y: new Float64Array(4),
    rk4ws: createRK4Workspace(4),
    t: 0,
    x: spec.launcher.x,
    posY: spec.launcher.y,
    vx: 0,
    vy: 0,
    speed: 0,
    velAngleDeg: spec.angle,
    ax: 0,
    ay: -spec.g,
    windFx: 0,
    windFy: 0,
    inWind: false,

    maxH: spec.launcher.y,
    maxHx: spec.launcher.x,
    stopped: false,
    stopReason: '',
    bounces: 0,
    clearedIds: new Set(),

    ke: 0,
    pe: 0,
    totalE: 0,
    initialE: 0,
    energyLoss: 0,

    trailX: new Float64Array(MAX_TRAIL),
    trailY: new Float64Array(MAX_TRAIL),
    trailCount: 0,

    strobeX: new Float64Array(MAX_STROBE),
    strobeY: new Float64Array(MAX_STROBE),
    strobeT: new Float64Array(MAX_STROBE),
    strobeCount: 0,
    nextStrobeT: 0.5,

    previewX: new Float64Array(MAX_PREVIEW),
    previewY: new Float64Array(MAX_PREVIEW),
    previewCount: 0,
    previewRange: 0,
    previewMaxH: spec.launcher.y,

    gPosY: [0],
    gPosX: [0],
    gVel: [0, 0],
    gTraj: [0],
    gEng: [0, 0, 0],

    lastTransform: {
      originPx: 52,
      groundPx: 320,
      scale: 4,
      worldMaxX: 90,
      worldMaxY: 50
    }
  };

  resetCustomState(state, spec);
  return state;
}

function updateCustomDerived(state, spec) {
  state.x = state.y[0];
  state.posY = state.y[1];
  state.vx = state.y[2];
  state.vy = state.y[3];
  state.speed = Math.hypot(state.vx, state.vy);
  state.velAngleDeg =
    state.speed > 1e-6 ? (Math.atan2(state.vy, state.vx) * 180) / Math.PI : spec.angle;

  evalForcesAt(state.x, state.posY, state.vx, state.vy, spec, forceScratch);
  state.ax = forceScratch.ax;
  state.ay = forceScratch.ay;
  state.windFx = forceScratch.windFx;
  state.windFy = forceScratch.windFy;
  state.inWind = forceScratch.inWind;
  state.dragFx = forceScratch.dragFx;
  state.dragFy = forceScratch.dragFy;
  state.dragMag = Math.hypot(forceScratch.dragFx, forceScratch.dragFy);

  state.ke = 0.5 * spec.mass * state.speed * state.speed;
  state.pe = spec.mass * spec.g * state.posY;
  state.totalE = state.ke + state.pe;
  state.energyLoss = Math.max(0, state.initialE - state.totalE);

  state.gPosY[0] = state.posY;
  state.gPosX[0] = state.x;
  state.gVel[0] = state.vx;
  state.gVel[1] = state.vy;
  state.gTraj[0] = state.posY;
  state.gEng[0] = state.ke;
  state.gEng[1] = state.pe;
  state.gEng[2] = state.totalE;
}

export function refreshCustomPreview(state, spec) {
  const rad = (spec.angle * Math.PI) / 180;
  const yVec = new Float64Array([
    spec.launcher.x,
    spec.launcher.y,
    spec.u * Math.cos(rad),
    spec.u * Math.sin(rad)
  ]);
  const ws = createRK4Workspace(4);

  let count = 0;
  state.previewX[count] = yVec[0];
  state.previewY[count] = yVec[1];
  count++;

  let t = 0;
  let iter = 0;
  let maxH = yVec[1];
  const dt = 1 / 90;
  while (count < MAX_PREVIEW - 1 && t < 35) {
    const px = yVec[0];
    const py = yVec[1];
    rk4Step(yVec, t, dt, customDeriv, ws, spec);
    t += dt;
    if (yVec[1] > maxH) maxH = yVec[1];
    const stopped = resolveCollisions(yVec, px, py, spec, { checkStops: true });
    if (iter++ % 2 === 0 || stopped) {
      state.previewX[count] = yVec[0];
      state.previewY[count] = yVec[1];
      count++;
    }
    if (stopped || yVec[0] > 320 || yVec[0] < -20) break;
  }

  state.previewCount = count;
  state.previewRange = yVec[0];
  state.previewMaxH = maxH;
}

export function resetCustomState(state, spec, strobeInterval = 0.5) {
  const rad = (spec.angle * Math.PI) / 180;
  state.t = 0;
  state.y[0] = spec.launcher.x;
  state.y[1] = spec.launcher.y;
  state.y[2] = spec.u * Math.cos(rad);
  state.y[3] = spec.u * Math.sin(rad);

  state.maxH = spec.launcher.y;
  state.maxHx = spec.launcher.x;
  state.stopped = false;
  state.stopReason = '';
  state.bounces = 0;
  state.clearedIds.clear();

  state.trailX[0] = spec.launcher.x;
  state.trailY[0] = spec.launcher.y;
  state.trailCount = 1;

  state.strobeCount = 0;
  state.nextStrobeT = Math.max(0.1, strobeInterval || 0.5);

  state.initialE = 0.5 * spec.mass * spec.u * spec.u + spec.mass * spec.g * spec.launcher.y;
  updateCustomDerived(state, spec);
  refreshCustomPreview(state, spec);
}

export function stepCustom(state, dt, spec, options = { checkStops: true, strobeInterval: 0.5 }) {
  if (state.stopped && options.checkStops) return false;

  const prevX = state.y[0];
  const prevY = state.y[1];
  const prevVy = state.y[3];
  const prevT = state.t;

  if (options.checkStops && prevT === 0 && prevY <= 0 && prevVy <= 0) {
    state.y[1] = 0;
    state.stopped = true;
    state.stopReason = 'Grounded at launch';
    updateCustomDerived(state, spec);
    return false;
  }

  rk4Step(state.y, state.t, dt, customDeriv, state.rk4ws, spec);
  state.t += dt;

  if (state.y[1] > state.maxH) {
    state.maxH = state.y[1];
    state.maxHx = state.y[0];
  }

  // Check Target & Hoop hits along sub-step segment
  for (let i = 0; i < spec.targets.length; i++) {
    const tgt = spec.targets[i];
    const hitR = tgt.r;
    if (pointSegDistSq(tgt.x, tgt.y, prevX, prevY, state.y[0], state.y[1]) <= hitR * hitR) {
      state.clearedIds.add(tgt.id);
    }
  }

  // Check collisions with ground / walls / platforms
  const preBounceVy = state.y[3];
  const preBounceVx = state.y[2];
  const halted = resolveCollisions(state.y, prevX, prevY, spec, options);
  if (!halted && (state.y[3] * preBounceVy < 0 || state.y[2] * preBounceVx < 0)) {
    state.bounces += 1;
  }

  // Record strobe snapshots
  const interval = Math.max(0.1, options.strobeInterval || 0.5);
  while (state.t >= state.nextStrobeT - 1e-9 && state.strobeCount < MAX_STROBE) {
    const idx = state.strobeCount++;
    state.strobeX[idx] = state.y[0];
    state.strobeY[idx] = Math.max(0, state.y[1]);
    state.strobeT[idx] = state.nextStrobeT;
    state.nextStrobeT += interval;
  }

  // Record trail
  if (state.trailCount < MAX_TRAIL) {
    const lastIdx = state.trailCount - 1;
    const dx = state.y[0] - state.trailX[lastIdx];
    const dy = state.y[1] - state.trailY[lastIdx];
    if (dx * dx + dy * dy >= 0.02 || halted) {
      state.trailX[state.trailCount] = state.y[0];
      state.trailY[state.trailCount] = state.y[1];
      state.trailCount++;
    }
  }

  if (halted) {
    state.stopped = true;
    state.stopReason = state.y[1] <= 0.02 ? 'Landed on ground' : 'Stopped on surface';
    updateCustomDerived(state, spec);
    return false;
  }

  updateCustomDerived(state, spec);
  return true;
}

function boxesOverlap(ax, ay, aw, ah, bx, by, bw, bh, eps = 0.05) {
  return ax < bx + bw - eps && ax + aw > bx + eps && ay < by + bh - eps && ay + ah > by + eps;
}

/**
 * Prevents a wall/obstacle from overlapping other walls or the launcher hub,
 * eliminating collision jitter and double-alpha visual glitches during drags.
 */
export function resolveObstaclePlacement(ob, spec, fallbackX = ob.x, fallbackY = ob.y) {
  const lx = spec.launcher.x - 1.6;
  const ly = Math.max(0, spec.launcher.y - 1.6);
  const lw = 3.2;
  const lh = 3.2;

  const blockers = [
    { x: lx, y: ly, w: lw, h: lh },
    ...spec.obstacles.filter((o) => o.id !== ob.id)
  ];

  const hasConflict = (cx, cy) =>
    blockers.some((b) => boxesOverlap(cx, cy, ob.w, ob.h, b.x, b.y, b.w, b.h));

  if (!hasConflict(ob.x, ob.y)) return;

  // Try snapping flush against the closest non-overlapping edge of any blocking box
  const candidates = [];
  for (const b of blockers) {
    if (!boxesOverlap(ob.x, ob.y, ob.w, ob.h, b.x, b.y, b.w, b.h)) continue;
    candidates.push(
      { x: Math.max(0, b.x - ob.w), y: ob.y },
      { x: Math.min(240, b.x + b.w), y: ob.y },
      { x: ob.x, y: Math.min(60, b.y + b.h) }
    );
  }

  candidates.sort(
    (a, b) => Math.hypot(a.x - ob.x, a.y - ob.y) - Math.hypot(b.x - ob.x, b.y - ob.y)
  );
  for (const cand of candidates) {
    if (!hasConflict(cand.x, cand.y)) {
      ob.x = cand.x;
      ob.y = cand.y;
      return;
    }
  }

  // Fallback to last clean non-overlapping coordinate
  ob.x = fallbackX;
  ob.y = fallbackY;
}

export function hitTestCustomElement(spec, state, px, py) {
  const { originPx, groundPx, scale } = state.lastTransform;
  const wx = (px - originPx) / Math.max(0.01, scale);
  const wy = (groundPx - py) / Math.max(0.01, scale);

  // 0. Priority: Top-edge Height Resize Knob on obstacles (touch/smartboard friendly)
  for (let i = spec.obstacles.length - 1; i >= 0; i--) {
    const o = spec.obstacles[i];
    const knobPx = originPx + (o.x + o.w * 0.5) * scale;
    const knobPy = groundPx - (o.y + o.h) * scale;
    if (Math.abs(px - knobPx) <= 26 && Math.abs(py - knobPy) <= 18) {
      return { type: 'obstacle-height', id: o.id, wx, wy };
    }
  }

  // 1. Launcher hub priority
  if (Math.hypot(wx - spec.launcher.x, wy - spec.launcher.y) <= Math.max(2.4, 18 / scale)) {
    return { type: 'launcher', id: 'launcher', wx, wy };
  }

  // 2. Targets & Hoops
  for (let i = spec.targets.length - 1; i >= 0; i--) {
    const t = spec.targets[i];
    if (Math.hypot(wx - t.x, wy - t.y) <= Math.max(t.r + 1.0, 20 / scale)) {
      return { type: 'target', id: t.id, wx, wy };
    }
  }

  // 3. Obstacles / Walls / Roofs
  for (let i = spec.obstacles.length - 1; i >= 0; i--) {
    const o = spec.obstacles[i];
    if (wx >= o.x - 1 && wx <= o.x + o.w + 1 && wy >= o.y - 1 && wy <= o.y + o.h + 1) {
      return { type: 'obstacle', id: o.id, wx, wy };
    }
  }

  // 4. Wind Zones
  for (let i = spec.winds.length - 1; i >= 0; i--) {
    const z = spec.winds[i];
    if (wx >= z.x && wx <= z.x + z.w && wy >= z.y && wy <= z.y + z.h) {
      return { type: 'wind', id: z.id, wx, wy };
    }
  }

  return null;
}

export const PROJECTILE_SPRITES = [
  { id: 'cannon-ball', label: 'Cannon + Ball' },
  { id: 'human-ball', label: '2D Human + Ball' },
  { id: 'mascot-ball', label: '2D Mascot + Ball' },
  { id: 'flying-mascot', label: 'Launcher + Flying Mascot' }
];

/**
 * Draws the launch mechanism at (lx, ly) using the selected visual character/launcher style.
 */
export function drawLauncherSprite(ctx, lx, ly, angleDeg, spriteStyle = 'cannon-ball', opts = {}) {
  const { structColor = '#334155', bgColor = '#ffffff', projector = false, selected = false } = opts;
  const rad = (angleDeg * Math.PI) / 180;

  if (spriteStyle === 'human-ball') {
    ctx.save();
    ctx.translate(lx, ly);
    const s = projector ? 1.25 : 1.0;
    ctx.scale(s, s);
    // Grounded 2D human athlete aiming from pivot (lx, ly)
    ctx.strokeStyle = structColor;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    // Legs
    ctx.beginPath();
    ctx.moveTo(-10, -2);
    ctx.lineTo(-15, 12);
    ctx.moveTo(-10, -2);
    ctx.lineTo(-4, 12);
    // Torso
    ctx.moveTo(-10, -2);
    ctx.lineTo(-10, -17);
    ctx.stroke();

    // Head + visor cap
    ctx.fillStyle = '#fde68a';
    ctx.strokeStyle = structColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(-10, -23, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#2563eb';
    ctx.beginPath();
    ctx.arc(-10, -25, 6.2, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(-10, -26, 9, 2.5);

    // Throwing arm aimed along angle rad
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 3.4;
    ctx.beginPath();
    ctx.moveTo(-10, -14);
    ctx.lineTo(Math.cos(-rad) * 18, Math.sin(-rad) * 18);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (spriteStyle === 'mascot-ball') {
    ctx.save();
    ctx.translate(lx, ly);
    const s = projector ? 1.22 : 1.0;
    ctx.scale(s, s);
    // Cute 2D Lab Mascot ("Alum-Bot") aiming along launch angle
    ctx.fillStyle = '#0ea5e9';
    ctx.strokeStyle = structColor;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(-20, -18, 22, 24, 8);
    ctx.fill();
    ctx.stroke();
    // Visor + Glowing Eyes
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(-17, -14, 16, 8, 4);
    ctx.fill();
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.arc(-13, -10, 1.8, 0, Math.PI * 2);
    ctx.arc(-5, -10, 1.8, 0, Math.PI * 2);
    ctx.fill();
    // Antenna
    ctx.strokeStyle = '#0284c7';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-9, -18);
    ctx.lineTo(-9, -24);
    ctx.stroke();
    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.arc(-9, -25, 2.6, 0, Math.PI * 2);
    ctx.fill();

    // Mechanical launch arm
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-3, -6);
    ctx.lineTo(Math.cos(-rad) * 20, Math.sin(-rad) * 20);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Realistic Field Cannon Barrel & Wheeled Carriage (used by cannon-ball and flying-mascot)
  const recoilPx = opts.recoilPx || 0;
  const barrelLen = projector ? 44 : 38;
  const barrelW = projector ? 13 : 11.5;

  if (!projector) {
    // Gun carriage trail resting behind pivot
    ctx.save();
    ctx.translate(lx, ly);
    ctx.fillStyle = '#78350f';
    ctx.strokeStyle = '#451a03';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-4, -3);
    ctx.lineTo(-24, 9);
    ctx.lineTo(-22, 13);
    ctx.lineTo(2, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Gun barrel with metallic cylindrical shading & recoil kickback
    ctx.save();
    ctx.rotate(-rad);
    ctx.translate(-recoilPx, 0);
    const bGrad = ctx.createLinearGradient(0, -barrelW * 0.6, 0, barrelW * 0.6);
    bGrad.addColorStop(0, '#94a3b8');
    bGrad.addColorStop(0.28, '#475569');
    bGrad.addColorStop(0.75, '#1e293b');
    bGrad.addColorStop(1, '#0f172a');
    ctx.fillStyle = bGrad;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-10, -barrelW * 0.62);
    ctx.lineTo(barrelLen - 8, -barrelW * 0.44);
    ctx.lineTo(barrelLen - 8, barrelW * 0.44);
    ctx.lineTo(-10, barrelW * 0.62);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Brass breech knob & muzzle flare ring
    ctx.fillStyle = '#d97706';
    ctx.beginPath();
    ctx.arc(-11.5, 0, 3.8, 0, Math.PI * 2);
    ctx.fill();
    drawBrushedMetalRect(ctx, barrelLen - 11, -barrelW * 0.56, 5.5, barrelW * 1.12, {
      radius: 1.5,
      tint: 'brass'
    });
    ctx.restore();

    // Spoked wooden & steel-rimmed carriage wheel
    const wy = ly + 4;
    const wr = 9.5;
    ctx.fillStyle = '#92400e';
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(lx, wy, wr, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = '#b45309';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 6; i += 1) {
      const a = (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(lx, wy);
      ctx.lineTo(lx + Math.cos(a) * (wr - 1.5), wy + Math.sin(a) * (wr - 1.5));
      ctx.stroke();
    }
    ctx.fillStyle = selected ? '#1d4ed8' : '#eab308';
    ctx.strokeStyle = selected ? '#93c5fd' : '#0f172a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(lx, wy, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.translate(lx, ly);
  ctx.rotate(-rad);
  ctx.fillStyle = structColor;
  ctx.strokeStyle = bgColor;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(-8, -barrelW * 0.5, barrelLen, barrelW, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#475569';
  ctx.fillRect(barrelLen - 12, -barrelW * 0.58, 5, barrelW * 1.16);
  ctx.restore();

  ctx.save();
  ctx.fillStyle = selected ? '#1d4ed8' : '#2563eb';
  ctx.strokeStyle = selected ? '#93c5fd' : '#ffffff';
  ctx.lineWidth = selected ? 3 : 2;
  ctx.beginPath();
  ctx.arc(lx, ly, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

/**
 * Draws the projectile body (Sports Ball, Cannonball, or Flying 2D Mascot).
 */
export function drawProjectileSprite(ctx, bx, by, vx, vy, spriteStyle = 'cannon-ball', projector = false) {
  const r = projector ? 11.5 : 9;

  if (spriteStyle === 'flying-mascot') {
    const ang = Math.hypot(vx, vy) > 0.2 ? Math.atan2(-vy, vx) : 0;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(ang);
    // Fluttering orange cape
    ctx.fillStyle = '#f97316';
    ctx.beginPath();
    ctx.moveTo(-2, -2);
    ctx.lineTo(-18, -7);
    ctx.lineTo(-14, 0);
    ctx.lineTo(-18, 6);
    ctx.closePath();
    ctx.fill();

    // Mascot Helmet & Goggles
    ctx.fillStyle = '#0ea5e9';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r + 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(1, -5, 7.5, 6, 3);
    ctx.fill();
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(5, -2, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  if (spriteStyle === 'human-ball') {
    // Crisp orange/white sports ball
    ctx.save();
    ctx.fillStyle = '#ea580c';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(bx - r * 0.7, by);
    ctx.lineTo(bx + r * 0.7, by);
    ctx.moveTo(bx, by - r * 0.7);
    ctx.lineTo(bx, by + r * 0.7);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Standard 3D Metallic Cannonball or Aero Ball
  drawSphere3D(ctx, bx, by, r, {
    color: spriteStyle === 'mascot-ball' ? '#0ea5e9' : '#2563eb',
    angle: Math.atan2(-vy, vx),
    projector
  });
}

export function drawCustom(ctx, state, spec, layout, opts) {
  const { width, height, dpr } = layout;
  const { toggles, selected, projector, labeler } = opts;
  const styles = opts.themeStyles;
  const vecColors = opts.vectorColors;

  const bgColor = styles.bgCanvas;
  const gridColor = styles.gridColor;
  const axisColor = styles.axisColor;
  const textColor = styles.textPrimary;
  const mutedColor = styles.textMuted;
  const structColor = styles.structure;
  const floorColor = styles.floor;
  const labelBg = projector ? 'rgba(7, 13, 28, 0.92)' : styles.labelBg;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);

  // Auto-scale world bounds to encompass launcher, obstacles, targets, wind zones & trajectory
  let maxX = Math.max(40, spec.launcher.x + 25, state.previewRange + 8, state.x + 8);
  let maxY = Math.max(24, spec.launcher.y + 12, state.previewMaxH * 1.2, state.posY * 1.15);
  for (const o of spec.obstacles) {
    maxX = Math.max(maxX, o.x + o.w + 10);
    maxY = Math.max(maxY, o.y + o.h + 8);
  }
  for (const t of spec.targets) {
    maxX = Math.max(maxX, t.x + t.r + 10);
    maxY = Math.max(maxY, t.y + t.r + 8);
  }
  for (const z of spec.winds) {
    maxX = Math.max(maxX, z.x + z.w + 8);
    maxY = Math.max(maxY, z.y + z.h + 6);
  }

  const padLeft = projector ? 60 : 48;
  const padRight = 24;
  const padTop = 32;
  const padBottom = projector ? 52 : 42;
  const plotW = Math.max(100, width - padLeft - padRight);
  const plotH = Math.max(100, height - padTop - padBottom);
  const locked = opts.lockedTransform;
  const scale = locked ? locked.scale : Math.min(plotW / maxX, plotH / maxY);
  const originPx = locked ? locked.originPx : padLeft;
  const groundPx = locked ? locked.groundPx : padTop + plotH;

  const isDarkCustom =
    projector ||
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (document.documentElement.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  drawLabBackdrop(ctx, width, height, { style: 'outdoor', isDark: isDarkCustom, projector, groundY: groundPx });

  state.lastTransform.originPx = originPx;
  state.lastTransform.groundPx = groundPx;
  state.lastTransform.scale = scale;
  state.lastTransform.worldMaxX = (width - originPx - 12) / scale;
  state.lastTransform.worldMaxY = (groundPx - 12) / scale;

  const toPxX = (mx) => originPx + mx * scale;
  const toPxY = (my) => groundPx - my * scale;

  const bounds = { width, height, pad: 8 };
  if (labeler) {
    const obsList = [
      { kind: 'circle', cx: toPxX(state.x), cy: toPxY(state.posY), r: projector ? 16 : 13, label: 'ball' },
      { kind: 'circle', cx: toPxX(spec.launcher.x), cy: toPxY(spec.launcher.y), r: 18, label: 'launcher' }
    ];
    for (const ob of spec.obstacles) {
      obsList.push({
        kind: 'aabb',
        x: toPxX(ob.x),
        y: toPxY(ob.y + ob.h),
        w: Math.max(4, ob.w * scale),
        h: Math.max(4, ob.h * scale),
        margin: 4,
        label: `wall-${ob.id}`
      });
    }
    labeler.beginFrame({ bounds, labelBg, projector, obstacles: obsList });
  }

  // Grid & Rulers
  const stepX = maxX > 100 ? 20 : maxX > 50 ? 10 : 5;
  const stepY = maxY > 60 ? 20 : maxY > 25 ? 10 : 5;
  ctx.font = `600 ${projector ? 12 : 10.5}px ui-monospace, monospace`;

  for (let gx = 0; gx <= state.lastTransform.worldMaxX; gx += stepX) {
    const px = toPxX(gx);
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, padTop - 8);
    ctx.lineTo(px, groundPx);
    ctx.stroke();
    ctx.fillStyle = mutedColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${gx}m`, px, groundPx + 8);
  }
  for (let gy = 0; gy <= state.lastTransform.worldMaxY; gy += stepY) {
    const py = toPxY(gy);
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(originPx, py);
    ctx.lineTo(width - 12, py);
    ctx.stroke();
    ctx.fillStyle = mutedColor;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${gy}m`, originPx - 7, py);
  }

  // Ground line
  ctx.fillStyle = floorColor;
  ctx.globalAlpha = 0.16;
  ctx.fillRect(0, groundPx, width, height - groundPx);
  ctx.globalAlpha = 1;
  ctx.strokeStyle = structColor;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(12, groundPx);
  ctx.lineTo(width - 12, groundPx);
  ctx.stroke();

  // 1. Wind Zones
  for (const z of spec.winds) {
    const zx = toPxX(z.x);
    const zy = toPxY(z.y + z.h);
    const zw = z.w * scale;
    const zh = z.h * scale;
    const isSel = selected?.type === 'wind' && selected.id === z.id;

    ctx.save();
    ctx.fillStyle = 'rgba(14, 165, 233, 0.11)';
    ctx.strokeStyle = isSel ? '#2563eb' : 'rgba(14, 165, 233, 0.65)';
    ctx.lineWidth = isSel ? 2.5 : 1.5;
    ctx.setLineDash([6, 4]);
    ctx.fillRect(zx, zy, zw, zh);
    ctx.strokeRect(zx, zy, zw, zh);
    ctx.setLineDash([]);

    // Wind arrow chevron inside box
    const wMag = Math.hypot(z.vx, z.vy);
    if (wMag > 0.2) {
      const midX = zx + zw * 0.5;
      const midY = zy + zh * 0.5;
      const dirX = z.vx / wMag;
      const dirY = -z.vy / wMag;
      const len = Math.min(24, Math.min(zw, zh) * 0.35);
      drawVector(ctx, {
        x: midX - dirX * len * 0.5,
        y: midY - dirY * len * 0.5,
        dx: dirX * len,
        dy: dirY * len,
        color: '#0284c7',
        shortLabel: z.label,
        fullLabel: `${z.label} (${z.vx >= 0 ? '+' : ''}${z.vx.toFixed(0)},${z.vy.toFixed(0)})`,
        labelKey: `cp-wind-${z.id}`,
        showLabel: toggles.showLabels,
        labelSide: 'top',
        lineWidth: 2,
        bounds: { width, height, pad: 6 },
        labelBg,
        labeler,
        projector,
        fontSize: 10.5
      });
    }
    ctx.restore();
  }

  // 2. Obstacles / Platforms
  for (const ob of spec.obstacles) {
    const ox = toPxX(ob.x);
    const oy = toPxY(ob.y + ob.h);
    const ow = Math.max(4, ob.w * scale);
    const oh = Math.max(4, ob.h * scale);
    const isSel = selected?.type === 'obstacle' && selected.id === ob.id;

    ctx.save();
    ctx.fillStyle = 'rgba(100, 116, 139, 0.28)';
    ctx.strokeStyle = isSel ? '#2563eb' : structColor;
    ctx.lineWidth = isSel ? 2.6 : 1.8;
    ctx.fillRect(ox, oy, ow, oh);
    ctx.strokeRect(ox, oy, ow, oh);

    // Top-Edge Height Resize Handle (for touch / smartboard 1-finger or 2-finger drag)
    const knobX = ox + ow * 0.5;
    const knobY = oy;
    ctx.fillStyle = isSel ? '#2563eb' : '#475569';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(knobX, knobY, isSel ? 7 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (toggles.showLabels) {
      ctx.fillStyle = textColor;
      ctx.font = '700 10.5px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${ob.label} (H=${ob.h.toFixed(1)}m)`, ox + ow * 0.5, oy - 9);
    }
    ctx.restore();
  }

  // 3. Preview Curve
  if (toggles.showPreview && state.previewCount > 1) {
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 5]);
    ctx.beginPath();
    for (let i = 0; i < state.previewCount; i++) {
      const px = toPxX(state.previewX[i]);
      const py = toPxY(state.previewY[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 4. Target Pads & Mid-Air Hoops
  for (const t of spec.targets) {
    const tx = toPxX(t.x);
    const ty = toPxY(t.y);
    const cleared = state.clearedIds.has(t.id);
    const isSel = selected?.type === 'target' && selected.id === t.id;
    const radPx = Math.max(10, t.r * scale);

    ctx.save();
    if (t.kind === 'hoop') {
      ctx.strokeStyle = cleared ? '#16a34a' : (isSel ? '#2563eb' : '#ea580c');
      ctx.lineWidth = cleared ? 4 : 3;
      ctx.beginPath();
      ctx.ellipse(tx, ty, Math.max(5, radPx * 0.35), radPx, 0, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = cleared ? '#16a34a' : '#dc2626';
      ctx.beginPath();
      ctx.ellipse(tx, ty, radPx, 6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(tx, ty, radPx * 0.55, 3.2, 0, 0, Math.PI * 2);
      ctx.fill();
      if (isSel) {
        ctx.strokeStyle = '#2563eb';
        ctx.lineWidth = 2;
        ctx.strokeRect(tx - radPx - 3, ty - 9, (radPx + 3) * 2, 18);
      }
    }
    if (toggles.showLabels) {
      ctx.fillStyle = cleared ? '#15803d' : textColor;
      ctx.font = '700 10.5px Inter, sans-serif';
      ctx.textAlign = 'center';
      if (t.kind === 'hoop') {
        ctx.textBaseline = 'bottom';
        ctx.fillText(cleared ? `${t.label} HIT!` : t.label, tx, ty - radPx - 5);
      } else {
        ctx.textBaseline = 'top';
        ctx.fillText(cleared ? `${t.label} HIT!` : t.label, tx, ty + 10);
      }
    }
    ctx.restore();
  }

  // 5. Fading Trail & Strobe
  if (state.trailCount > 1) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = projector ? 4 : 3;
    ctx.strokeStyle = '#2563eb';
    ctx.beginPath();
    for (let i = 0; i < state.trailCount; i++) {
      const px = toPxX(state.trailX[i]);
      const py = toPxY(state.trailY[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  if (toggles.showStrobe && state.strobeCount > 0) {
    ctx.save();
    for (let i = 0; i < state.strobeCount; i++) {
      const sx = toPxX(state.strobeX[i]);
      const sy = toPxY(state.strobeY[i]);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.22)';
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.72)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(sx, sy, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // 6. Draggable Launcher & Character/Cannon
  const spriteStyle = toggles.spriteStyle || 'cannon-ball';
  const lx = toPxX(spec.launcher.x);
  const ly = toPxY(spec.launcher.y);
  const isLSel = selected?.type === 'launcher';
  if (spec.launcher.y > 0.1) {
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 2;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(lx, ly);
    ctx.lineTo(lx, groundPx);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  drawLauncherSprite(ctx, lx, ly, spec.angle, spriteStyle, {
    structColor,
    bgColor,
    projector,
    selected: isLSel
  });

  // 7. Projectile Sprite & Vectors
  const bx = toPxX(state.x);
  const by = toPxY(state.posY);
  drawProjectileSprite(ctx, bx, by, state.vx, state.vy, spriteStyle, projector);

  if (toggles.showVelComp && state.speed > 0.05) {
    const pxPerVel = 1.9;
    const vxLen = scaleVectorLength(state.vx, pxPerVel, 14, 95);
    const vyLen = scaleVectorLength(state.vy, pxPerVel, 14, 95);
    if (vxLen > 0) {
      drawVector(ctx, {
        x: bx, y: by, dx: Math.sign(state.vx) * vxLen, dy: 0,
        color: vecColors.tension, shortLabel: 'vₓ', fullLabel: `vₓ = ${state.vx.toFixed(1)} m/s`,
        labelKey: 'cp-vx', showLabel: toggles.showLabels, labelSide: 'bottom', lineWidth: 2, dashed: true,
        bounds, labelBg, labeler, projector, fontSize: 11
      });
    }
    if (vyLen > 0) {
      drawVector(ctx, {
        x: bx, y: by, dx: 0, dy: -Math.sign(state.vy) * vyLen,
        color: vecColors.tension, shortLabel: 'vᵧ', fullLabel: `vᵧ = ${state.vy.toFixed(1)} m/s`,
        labelKey: 'cp-vy', showLabel: toggles.showLabels, labelSide: 'left', lineWidth: 2, dashed: true,
        bounds, labelBg, labeler, projector, fontSize: 11
      });
    }
  }
  if (toggles.showVel && state.speed > 0.05) {
    const vLen = scaleVectorLength(state.speed, 1.9, 16, 105);
    drawVector(ctx, {
      x: bx,
      y: by,
      dx: (state.vx / state.speed) * vLen,
      dy: -(state.vy / state.speed) * vLen,
      color: vecColors.velocity,
      shortLabel: 'v',
      fullLabel: `v = ${state.speed.toFixed(1)} m/s`,
      labelKey: 'cp-v',
      showLabel: toggles.showLabels,
      labelSide: 'top',
      lineWidth: 2.8,
      bounds,
      labelBg,
      labeler,
      projector,
      fontSize: 11.5
    });
  }
  if (toggles.showDrag && spec.dragEnabled && state.dragMag > 0.02) {
    const dLen = scaleVectorLength(state.dragMag, 2.2, 16, 85);
    drawVector(ctx, {
      x: bx,
      y: by,
      dx: (state.dragFx / state.dragMag) * dLen,
      dy: -(state.dragFy / state.dragMag) * dLen,
      color: vecColors.netForce,
      shortLabel: 'F_d',
      fullLabel: `F_d = ${state.dragMag.toFixed(2)} N`,
      labelKey: 'cp-fd',
      showLabel: toggles.showLabels,
      labelSide: 'left',
      lineWidth: 2.4,
      bounds,
      labelBg,
      labeler,
      projector,
      fontSize: 11
    });
  }
  if (toggles.showAccel) {
    const aMag = Math.hypot(state.ax, state.ay);
    if (aMag > 0.05) {
      const aLen = scaleVectorLength(aMag, 4, 20, 80);
      drawVector(ctx, {
        x: bx,
        y: by,
        dx: (state.ax / aMag) * aLen,
        dy: -(state.ay / aMag) * aLen,
        color: vecColors.acceleration,
        shortLabel: 'a',
        fullLabel: `a = ${aMag.toFixed(1)} m/s²`,
        labelKey: 'cp-a',
        showLabel: toggles.showLabels,
        labelSide: by > groundPx - 50 ? 'left' : 'bottom',
        lineWidth: 2.4,
        bounds,
        labelBg,
        labeler,
        projector,
        fontSize: 11.5
      });
    }
  }
  if (state.inWind && Math.hypot(state.windFx, state.windFy) > 0.05) {
    const wF = Math.hypot(state.windFx, state.windFy);
    const wLen = scaleVectorLength(wF, 2.2, 16, 75);
    drawVector(ctx, {
      x: bx,
      y: by,
      dx: (state.windFx / wF) * wLen,
      dy: -(state.windFy / wF) * wLen,
      color: '#0284c7',
      shortLabel: 'F_w',
      fullLabel: `F_wind = ${wF.toFixed(1)} N`,
      labelKey: 'cp-fw',
      showLabel: toggles.showLabels,
      labelSide: 'right',
      lineWidth: 2.2,
      bounds,
      labelBg,
      labeler,
      projector,
      fontSize: 11
    });
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

export function getCustomFormulaHTML(spec, state) {
  const rad = (spec.angle * Math.PI) / 180;
  const vx0 = spec.u * Math.cos(rad);
  const vy0 = spec.u * Math.sin(rad);
  const clearedCount = state.clearedIds.size;
  const totalTargets = spec.targets.length;
  return `
    <div class="formula-step">
      <div class="formula-step__title">1. Custom Launch State</div>
      <div class="formula-step__eq">Origin = (${spec.launcher.x.toFixed(1)}, ${spec.launcher.y.toFixed(1)}) m, &nbsp; vₓ₀ = ${vx0.toFixed(2)} m/s, &nbsp; vᵧ₀ = ${vy0.toFixed(2)} m/s</div>
    </div>
    <div class="formula-step">
      <div class="formula-step__title">2. Obstacles, Wind &amp; Restitution (e = ${spec.restitution.toFixed(2)})</div>
      <div class="formula-step__eq">aₓ = ${state.ax.toFixed(2)} m/s², &nbsp; aᵧ = ${state.ay.toFixed(2)} m/s² &bull; Bounces: <strong>${state.bounces}</strong></div>
    </div>
    <div class="formula-step">
      <div class="formula-step__title">3. Objectives Cleared</div>
      <div class="formula-step__eq">Hoops &amp; Targets Hit: <strong>${clearedCount} / ${totalTargets}</strong> &bull; Max Height: <strong>${state.maxH.toFixed(2)} m</strong></div>
    </div>
  `;
}

export function runCustomEnergyConservationTest() {
  const spec = {
    ...defaultCustomSpec(),
    dragEnabled: false,
    dragK: 0,
    winds: [],
    obstacles: [],
    targets: [],
    restitution: 0
  };
  const s = createCustomState(spec);
  const e0 = s.initialE;
  const steps = Math.round(60 / DEFAULT_FIXED_DT);
  let maxDrift = 0;
  for (let i = 0; i < steps; i++) {
    stepCustom(s, DEFAULT_FIXED_DT, spec, { checkStops: false, strobeInterval: 1 });
    const d = Math.abs(s.totalE - e0) / Math.max(1e-9, e0);
    if (d > maxDrift) maxDrift = d;
  }
  return { initialEnergyJ: e0, finalEnergyJ: s.totalE, maxRelativeDrift: maxDrift, passed: maxDrift < 1e-4 };
}
