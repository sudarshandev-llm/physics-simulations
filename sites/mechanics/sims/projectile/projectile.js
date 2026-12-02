/**
 * projectile.js — Projectile Motion Physics Engine, Visual Renderer, and Controller
 *
 * Implements:
 *   - 4th-order Runge-Kutta (RK4) integration on state [x, y, vx, vy] with quadratic drag
 *   - Closed-form zero-drag analytic solver + numerical check
 *   - Auto-scaled coordinate world with ground/height rulers, rotating cannon, fading trail
 *   - Dotted trajectory preview, stroboscopic ghost snapshots, max height & range markers
 *   - Draggable ground target pad with Hit/Miss feedback
 *   - Velocity, velocity components, acceleration (g), and drag force vectors via vectors.js
 *   - 5 live Canvas 2D graphs (y vs t, x vs t, vx & vy vs t, y vs x trajectory, energy vs t)
 *   - Presets, Predict mode, Compare ghost trajectory, Formulas, 3 graded Problems
 */

import { DEFAULT_FIXED_DT, createRK4Workspace, rk4Step, createFixedStepper } from '../../../../shared/js/integrator.js';
import { createSimLoop } from '../../../../shared/js/simLoop.js';
import { createLiveGraph } from '../../../../shared/js/graph.js';
import { getVectorColors, scaleVectorLength, drawVector, createVectorLabeler } from '../../../../shared/js/vectors.js';
import { createSliderInput, createToggle, createSelect } from '../../../../shared/js/controls.js';
import { decodeStateFromURL, syncURLState, copyShareURL } from '../../../../shared/js/urlState.js';
import { initProjectorMode } from '../../../../shared/js/projector.js';
import { captureCanvasPNG, createCanvasRecorder } from '../../../../shared/js/recorder.js';
import { initSmartboardInk } from '../../../../shared/js/smartboard.js';
import { formatNumber, formatWithUnit, formatTime } from '../../../../shared/js/format.js';
import { drawLabBackdrop, drawBrushedMetalRect, createParticleSystem } from '../../../../shared/js/labStudio.js';
import { createVideoDemoPlayer } from './demoPlayer.js';
import {
  PROJECTILE_SPRITES,
  drawLauncherSprite,
  drawProjectileSprite,
  defaultCustomSpec,
  sanitizeCustomSpec,
  createCustomState,
  resetCustomState,
  stepCustom,
  resolveObstaclePlacement,
  hitTestCustomElement,
  drawCustom,
  refreshCustomPreview,
  getCustomFormulaHTML,
  runCustomEnergyConservationTest
} from './customProjectile.js';

export const TARGET_RADIUS_M = 2.0;

export const GRAVITY_PRESETS = [
  { id: 'earth', label: 'Earth (9.80 m/s²)', g: 9.8 },
  { id: 'moon', label: 'Moon (1.62 m/s²)', g: 1.62 },
  { id: 'mars', label: 'Mars (3.71 m/s²)', g: 3.71 },
  { id: 'jupiter', label: 'Jupiter (24.79 m/s²)', g: 24.79 },
  { id: 'custom', label: 'Custom g', g: null }
];

const MAX_TRAIL = 3600;
const MAX_STROBE = 256;
const MAX_CURVE_PTS = 1200;

/**
 * URL-serializable parameter schema.
 */
export function defineParams() {
  return {
    u: { type: 'number', min: 0, max: 100, step: 0.5, default: 25, precision: 1 },
    angle: { type: 'number', min: 0, max: 90, step: 0.5, default: 45, precision: 1 },
    h0: { type: 'number', min: 0, max: 50, step: 0.5, default: 0, precision: 1 },
    g: { type: 'number', min: 1, max: 30, step: 0.01, default: 9.8, precision: 2 },
    dragEnabled: { type: 'boolean', default: false },
    dragK: { type: 'number', min: 0, max: 0.5, step: 0.005, default: 0.02, precision: 3 },
    mass: { type: 'number', min: 0.1, max: 20, step: 0.1, default: 1.0, precision: 2 },
    targetEnabled: { type: 'boolean', default: true },
    targetX: { type: 'number', min: 0, max: 6500, step: 0.5, default: 63.8, precision: 2 },
    strobeInterval: { type: 'number', min: 0.1, max: 2.0, step: 0.1, default: 0.5, precision: 1 },
    showPreview: { type: 'boolean', default: true },
    showStrobe: { type: 'boolean', default: true },
    showVel: { type: 'boolean', default: true },
    showVelComp: { type: 'boolean', default: false },
    showAccel: { type: 'boolean', default: true },
    showDrag: { type: 'boolean', default: true },
    showMarkers: { type: 'boolean', default: true },
    showLabels: { type: 'boolean', default: true },
    showGraphs: { type: 'boolean', default: true },
    showFormula: { type: 'boolean', default: true },
    showEnergy: { type: 'boolean', default: true },
    spriteStyle: {
      type: 'string',
      default: 'cannon-ball',
      allowed: ['cannon-ball', 'human-ball', 'mascot-ball', 'flying-mascot']
    },
    customMode: { type: 'boolean', default: false },
    customSpec: { type: 'json', default: defaultCustomSpec() }
  };
}

/**
 * Preset configurations requested for Projectile Motion.
 */
export const presets = [
  {
    id: 'max-range-45',
    label: '45° max range',
    params: { u: 30, angle: 45, h0: 0, g: 9.8, dragEnabled: false, dragK: 0.02, mass: 1, targetX: 91.8 },
    compare: false
  },
  {
    id: 'complementary-30-60',
    label: 'Complementary angles 30° and 60°',
    params: { u: 30, angle: 30, h0: 0, g: 9.8, dragEnabled: false, dragK: 0.02, mass: 1, targetX: 79.5 },
    compare: true,
    ghost: { u: 30, angle: 60, h0: 0, g: 9.8, dragEnabled: false, dragK: 0.02, mass: 1 }
  },
  {
    id: 'horizontal-cliff',
    label: 'Horizontal launch from cliff',
    params: { u: 20, angle: 0, h0: 45, g: 9.8, dragEnabled: false, dragK: 0.02, mass: 1, targetX: 60.6 },
    compare: false
  },
  {
    id: 'moon-vs-earth',
    label: 'Moon vs Earth',
    params: { u: 25, angle: 45, h0: 0, g: 1.62, dragEnabled: false, dragK: 0.02, mass: 1, targetX: 385.8 },
    compare: true,
    ghost: { u: 25, angle: 45, h0: 0, g: 9.8, dragEnabled: false, dragK: 0.02, mass: 1 }
  },
  {
    id: 'with-air-drag',
    label: 'With air drag',
    params: { u: 35, angle: 45, h0: 0, g: 9.8, dragEnabled: true, dragK: 0.02, mass: 1, targetX: 65.0 },
    compare: true,
    ghost: { u: 35, angle: 45, h0: 0, g: 9.8, dragEnabled: false, dragK: 0, mass: 1 }
  }
];

/**
 * Tiered Practice Problems (Foundation, Core, Advanced).
 */
export const problems = [
  {
    id: 'proj-prob-1',
    level: 'Foundation',
    title: 'Problem 1: Ground-to-Ground Launch',
    question:
      'A ball is launched from ground level (h₀ = 0) with initial speed u = 20 m/s at an angle θ = 30° above the horizontal (g = 9.8 m/s², no air drag). Find the time of flight T, horizontal range R, and maximum height H_max.',
    setupParams: { u: 20, angle: 30, h0: 0, g: 9.8, dragEnabled: false, targetX: 35.35 },
    inputs: [
      { key: 'T', label: 'Time of Flight (T)', unit: 's', answer: 2.04, tolerance: 0.05 },
      { key: 'R', label: 'Horizontal Range (R)', unit: 'm', answer: 35.35, tolerance: 0.6 },
      { key: 'H', label: 'Max Height (H_max)', unit: 'm', answer: 5.10, tolerance: 0.15 }
    ],
    hint:
      'Resolve initial velocity into vₓ₀ = u cos(30°) and vᵧ₀ = u sin(30°) = 10 m/s. Since launch and landing heights match, T = 2vᵧ₀/g, R = vₓ₀T, and H_max = vᵧ₀²/(2g).',
    solutionHtml: `
      <p><strong>1. Velocity components:</strong></p>
      <p class="mono">vₓ₀ = 20 cos 30° = 17.32 m/s, &nbsp; vᵧ₀ = 20 sin 30° = 10.00 m/s</p>
      <p><strong>2. Time of flight:</strong></p>
      <p class="mono">T = 2 vᵧ₀ / g = (2 × 10.00) / 9.8 ≈ <strong>2.04 s</strong></p>
      <p><strong>3. Horizontal range:</strong></p>
      <p class="mono">R = vₓ₀ · T = u² sin(2θ) / g = 400 × sin(60°) / 9.8 ≈ <strong>35.35 m</strong></p>
      <p><strong>4. Maximum height:</strong></p>
      <p class="mono">H_max = vᵧ₀² / (2g) = 100 / 19.6 ≈ <strong>5.10 m</strong></p>
    `
  },
  {
    id: 'proj-prob-2',
    level: 'Core',
    title: 'Problem 2: Horizontal Launch from a Cliff',
    question:
      'A ball is thrown horizontally (θ = 0°) at u = 15 m/s from the edge of a h₀ = 45 m vertical cliff (g = 9.8 m/s², ignore air drag). Find the time taken to hit the ground and the horizontal distance covered.',
    setupParams: { u: 15, angle: 0, h0: 45, g: 9.8, dragEnabled: false, targetX: 45.46 },
    inputs: [
      { key: 'T', label: 'Time to Land (T)', unit: 's', answer: 3.03, tolerance: 0.06 },
      { key: 'R', label: 'Horizontal Distance (R)', unit: 'm', answer: 45.46, tolerance: 0.7 }
    ],
    hint:
      'For horizontal launch, initial vertical velocity vᵧ₀ = 0. Vertical fall distance is h₀ = ½ g T². Once you have T, multiply by constant horizontal speed vₓ₀ = u.',
    solutionHtml: `
      <p><strong>1. Vertical free-fall equation (vᵧ₀ = 0):</strong></p>
      <p class="mono">y(T) = h₀ − ½ g T² = 0 &rArr; T = √(2 h₀ / g) = √(90 / 9.8) ≈ <strong>3.03 s</strong></p>
      <p><strong>2. Horizontal distance:</strong></p>
      <p class="mono">R = u · T = 15 × 3.030 ≈ <strong>45.46 m</strong></p>
    `
  },
  {
    id: 'proj-prob-3',
    level: 'Advanced',
    title: 'Problem 3: Complementary Angles & Optimal Cliff Angle',
    question:
      'First verify mentally (and in Compare mode) why angles θ and (90° − θ) give equal range on flat ground (h₀ = 0). Then, when launching from an elevated cliff of height h₀ = 10 m at u = 20 m/s (g = 9.8 m/s², zero drag), find the optimal launch angle θ_max that maximizes horizontal range and that maximum range R_max.',
    setupParams: { u: 20, angle: 39.3, h0: 10, g: 9.8, dragEnabled: false, targetX: 49.82 },
    inputs: [
      { key: 'theta', label: 'Optimal Angle (θ_max)', unit: '°', answer: 39.33, tolerance: 0.6 },
      { key: 'Rmax', label: 'Maximum Range (R_max)', unit: 'm', answer: 49.82, tolerance: 0.8 }
    ],
    hint:
      'On flat ground, sin(2(90° − θ)) = sin(180° − 2θ) = sin(2θ), giving identical R = u² sin(2θ)/g. From height h₀ > 0, staying longer in air helps horizontal drift, pushing θ_max below 45° via sin(θ_max) = u / √(2u² + 2gh₀).',
    solutionHtml: `
      <p><strong>Part A — Complementary angles on level ground (h₀ = 0):</strong></p>
      <p class="mono">R(θ) = u² sin(2θ) / g; &nbsp; sin(2(90° − θ)) = sin(180° − 2θ) = sin(2θ) &rArr; R(θ) = R(90° − θ)</p>
      <p><strong>Part B — Optimal angle from height h₀ = 10 m, u = 20 m/s:</strong></p>
      <p>Maximizing R(θ) = (u cosθ / g) [u sinθ + √(u² sin²θ + 2gh₀)] gives dR/dθ = 0 when:</p>
      <p class="mono">sin(θ_max) = u / √(2u² + 2gh₀) = 20 / √(800 + 196) = 20 / √996 ≈ 0.6337 &rArr; θ_max ≈ <strong>39.33°</strong></p>
      <p class="mono">R_max = (u / g) √(u² + 2gh₀) = (20 / 9.8) √(400 + 196) ≈ <strong>49.82 m</strong></p>
    `
  }
];

/**
 * Closed-form zero-drag kinematics and instantaneous verification values.
 */
export function computeAnalytic(params, tNow = 0) {
  const { u, angle, h0, g, mass } = params;
  const rad = (angle * Math.PI) / 180;
  const vx0 = u * Math.cos(rad);
  const vy0 = u * Math.sin(rad);

  const disc = vy0 * vy0 + 2 * g * h0;
  const vyLand = -Math.sqrt(Math.max(0, disc));
  const timeOfFlight = g > 0 ? Math.max(0, (vy0 + Math.sqrt(Math.max(0, disc))) / g) : 0;
  const range = vx0 * timeOfFlight;
  const tPeak = vy0 > 0 && g > 0 ? vy0 / g : 0;
  const xPeak = vx0 * tPeak;
  const maxHeight = vy0 > 0 && g > 0 ? h0 + (vy0 * vy0) / (2 * g) : h0;

  const tEval = Math.min(Math.max(0, tNow), timeOfFlight);
  const xExact = vx0 * tEval;
  const yExact = Math.max(0, h0 + vy0 * tEval - 0.5 * g * tEval * tEval);
  const vxExact = vx0;
  const vyExact = vy0 - g * tEval;
  const speedExact = Math.hypot(vxExact, vyExact);

  const ke0 = 0.5 * mass * u * u;
  const pe0 = mass * g * h0;
  const totalE0 = ke0 + pe0;

  return {
    rad,
    vx0,
    vy0,
    vyLand,
    timeOfFlight,
    range,
    tPeak,
    xPeak,
    maxHeight,
    xExact,
    yExact,
    vxExact,
    vyExact,
    speedExact,
    ke0,
    pe0,
    totalE0
  };
}

/**
 * Derivatives for [x, y, vx, vy] with optional quadratic air drag F = -k * |v| * v.
 */
function projDeriv(yVec, _t, out, params) {
  const vx = yVec[2];
  const vy = yVec[3];
  const { g, dragEnabled, dragK, mass } = params;

  let ax = 0;
  let ay = -g;

  if (dragEnabled && dragK > 0) {
    const speed = Math.hypot(vx, vy);
    if (speed > 0) {
      const coeff = -(dragK / mass) * speed;
      ax += coeff * vx;
      ay += coeff * vy;
    }
  }

  out[0] = vx;
  out[1] = vy;
  out[2] = ax;
  out[3] = ay;
}

/**
 * Pre-rolls a trajectory curve cleanly into provided Float64Array buffers without GC churn.
 */
function rolloutTrajectory(params, outX, outY, outT, outVx, outVy, maxPoints) {
  const analytic = computeAnalytic(params, 0);
  const { u, h0, dragEnabled } = params;
  const rad = analytic.rad;
  const vx0 = analytic.vx0;
  const vy0 = analytic.vy0;

  // Immediate stop when starting on the ground with zero upward velocity
  if (h0 <= 0 && vy0 <= 0) {
    outX[0] = 0;
    outY[0] = 0;
    if (outT) outT[0] = 0;
    if (outVx) outVx[0] = vx0;
    if (outVy) outVy[0] = vy0;
    return {
      count: 1,
      range: 0,
      timeOfFlight: 0,
      maxHeight: h0,
      maxHx: 0
    };
  }

  // Zero-drag fast exact sampler
  if (!dragEnabled) {
    const T = analytic.timeOfFlight;
    const n = Math.max(2, Math.min(maxPoints, 180));
    for (let i = 0; i < n; i++) {
      const f = i / (n - 1);
      const t = T * f;
      const x = vx0 * t;
      const y = Math.max(0, h0 + vy0 * t - 0.5 * params.g * t * t);
      outX[i] = x;
      outY[i] = y;
      if (outT) outT[i] = t;
      if (outVx) outVx[i] = vx0;
      if (outVy) outVy[i] = vy0 - params.g * t;
    }
    return {
      count: n,
      range: analytic.range,
      timeOfFlight: analytic.timeOfFlight,
      maxHeight: analytic.maxHeight,
      maxHx: analytic.xPeak
    };
  }

  // Numerical RK4 pre-roll for quadratic drag
  const estT = Math.max(2, analytic.timeOfFlight * 1.15);
  const dt = Math.max(1 / 120, estT / (maxPoints - 2));
  const yVec = new Float64Array([0, h0, vx0, vy0]);
  const ws = createRK4Workspace(4);

  let count = 0;
  outX[count] = 0;
  outY[count] = h0;
  if (outT) outT[count] = 0;
  if (outVx) outVx[count] = vx0;
  if (outVy) outVy[count] = vy0;
  count++;

  let t = 0;
  let maxH = h0;
  let maxHx = 0;
  let range = 0;
  let tof = 0;
  const maxTime = Math.max(180, estT * 4);

  while (count < maxPoints - 1 && t < maxTime) {
    const prevX = yVec[0];
    const prevY = yVec[1];
    const prevVx = yVec[2];
    const prevVy = yVec[3];

    rk4Step(yVec, t, dt, projDeriv, ws, params);
    const nextT = t + dt;

    if (prevVy > 0 && yVec[3] <= 0) {
      const frac = prevVy / (prevVy - yVec[3]);
      const peakX = prevX + frac * (yVec[0] - prevX);
      const peakY = Math.max(prevY, yVec[1]) + 0.5 * prevVy * frac * dt * 0.25;
      if (peakY >= maxH) {
        maxH = peakY;
        maxHx = peakX;
      }
    } else if (yVec[1] > maxH) {
      maxH = yVec[1];
      maxHx = yVec[0];
    }

    if (yVec[1] <= 0 && t >= 0 && (prevY > 0 || yVec[3] < 0)) {
      const denom = prevY - yVec[1];
      const frac = denom > 1e-9 ? Math.max(0, Math.min(1, prevY / denom)) : 1;
      range = prevX + frac * (yVec[0] - prevX);
      tof = t + frac * dt;
      outX[count] = range;
      outY[count] = 0;
      if (outT) outT[count] = tof;
      if (outVx) outVx[count] = prevVx + frac * (yVec[2] - prevVx);
      if (outVy) outVy[count] = prevVy + frac * (yVec[3] - prevVy);
      count++;
      break;
    }

    t = nextT;
    outX[count] = yVec[0];
    outY[count] = yVec[1];
    if (outT) outT[count] = t;
    if (outVx) outVx[count] = yVec[2];
    if (outVy) outVy[count] = yVec[3];
    count++;
  }

  return { count, range, timeOfFlight: tof, maxHeight: maxH, maxHx };
}

/**
 * Recomputes preview dotted arc buffers cleanly whenever parameters change.
 */
export function refreshPreview(state, params) {
  const res = rolloutTrajectory(
    params,
    state.previewX,
    state.previewY,
    null,
    null,
    null,
    MAX_CURVE_PTS
  );
  state.previewCount = res.count;
  state.previewRange = res.range;
  state.previewT = res.timeOfFlight;
  state.previewMaxH = res.maxHeight;
  state.previewMaxHx = res.maxHx;
}

/**
 * Recomputes ghost trajectory curve for Compare Mode.
 */
export function refreshGhost(state, ghostParams) {
  const res = rolloutTrajectory(
    ghostParams,
    state.ghostX,
    state.ghostY,
    state.ghostT,
    state.ghostVx,
    state.ghostVy,
    MAX_CURVE_PTS
  );
  state.ghostCount = res.count;
  state.ghostRange = res.range;
  state.ghostTimeOfFlight = res.timeOfFlight;
  state.ghostMaxH = res.maxHeight;
  state.ghostMaxHx = res.maxHx;
}

/**
 * Allocates full reusable physics & rendering state (zero per-frame heap allocation).
 */
export function createState(params) {
  const state = {
    y: new Float64Array(4),
    rk4ws: createRK4Workspace(4),
    t: 0,
    x: 0,
    posY: 0,
    vx: 0,
    vy: 0,
    speed: 0,
    velAngleDeg: 0,
    ax: 0,
    ay: 0,
    dragMag: 0,
    dragFx: 0,
    dragFy: 0,

    maxH: 0,
    maxHx: 0,
    landed: false,
    landX: 0,
    landT: 0,
    hitTarget: false,
    targetResultText: '',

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

    previewX: new Float64Array(MAX_CURVE_PTS),
    previewY: new Float64Array(MAX_CURVE_PTS),
    previewCount: 0,
    previewRange: 0,
    previewT: 0,
    previewMaxH: 0,
    previewMaxHx: 0,

    ghostX: new Float64Array(MAX_CURVE_PTS),
    ghostY: new Float64Array(MAX_CURVE_PTS),
    ghostT: new Float64Array(MAX_CURVE_PTS),
    ghostVx: new Float64Array(MAX_CURVE_PTS),
    ghostVy: new Float64Array(MAX_CURVE_PTS),
    ghostCount: 0,
    ghostRange: 0,
    ghostTimeOfFlight: 0,
    ghostMaxH: 0,
    ghostMaxHx: 0,

    // Pre-allocated tuples for createLiveGraph instances
    gPosY: [0],
    gPosX: [0],
    gVel: [0, 0],
    gTraj: [0],
    gEng: [0, 0, 0],

    // Cached screen <-> world mapping for draggable ground target
    lastTransform: {
      originPx: 60,
      groundPx: 320,
      scale: 4,
      worldMaxX: 80,
      targetPx: 260,
      targetPy: 320
    }
  };

  resetState(state, params);
  return state;
}

function updateDerivedKinematics(state, params) {
  const { mass, g, dragEnabled, dragK, targetEnabled, targetX } = params;
  state.x = state.y[0];
  state.posY = state.y[1];
  state.vx = state.y[2];
  state.vy = state.y[3];
  state.speed = Math.hypot(state.vx, state.vy);
  state.velAngleDeg =
    state.speed > 1e-6 ? (Math.atan2(state.vy, state.vx) * 180) / Math.PI : params.angle;

  if (dragEnabled && dragK > 0 && state.speed > 0) {
    state.dragMag = dragK * state.speed * state.speed;
    const invSpeed = 1 / state.speed;
    state.dragFx = -state.dragMag * state.vx * invSpeed;
    state.dragFy = -state.dragMag * state.vy * invSpeed;
  } else {
    state.dragMag = 0;
    state.dragFx = 0;
    state.dragFy = 0;
  }

  state.ax = state.dragFx / mass;
  state.ay = -g + state.dragFy / mass;

  state.ke = 0.5 * mass * state.speed * state.speed;
  state.pe = mass * g * state.posY;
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

  if (state.landed) {
    const err = Math.abs(state.landX - targetX);
    state.hitTarget = targetEnabled && err <= TARGET_RADIUS_M;
  }
}

/**
 * Resets state to launch configuration without reallocating arrays.
 */
export function resetState(state, params) {
  const analytic = computeAnalytic(params, 0);
  state.t = 0;
  state.y[0] = 0;
  state.y[1] = params.h0;
  state.y[2] = analytic.vx0;
  state.y[3] = analytic.vy0;

  state.maxH = params.h0;
  state.maxHx = 0;
  state.landed = false;
  state.landX = 0;
  state.landT = 0;
  state.hitTarget = false;
  state.targetResultText = '';

  state.trailX[0] = 0;
  state.trailY[0] = params.h0;
  state.trailCount = 1;

  state.strobeCount = 0;
  state.nextStrobeT = Math.max(0.1, params.strobeInterval || 0.5);

  state.initialE = analytic.totalE0;
  updateDerivedKinematics(state, params);
  refreshPreview(state, params);
}

/**
 * Advances projectile simulation by one fixed RK4 timestep `dt`.
 * Returns `false` when the projectile hits ground level (`y = 0`).
 */
export function step(state, dt, params, options = { checkStops: true }) {
  if (state.landed && options.checkStops) return false;

  const prevX = state.y[0];
  const prevY = state.y[1];
  const prevVx = state.y[2];
  const prevVy = state.y[3];
  const prevT = state.t;

  // Edge case: launching with h0 = 0 and angle = 0 (already on floor with vy0 <= 0)
  if (options.checkStops && prevT === 0 && prevY <= 0 && prevVy <= 0) {
    state.y[1] = 0;
    state.landed = true;
    state.landX = 0;
    state.landT = 0;
    updateDerivedKinematics(state, params);
    return false;
  }

  rk4Step(state.y, state.t, dt, projDeriv, state.rk4ws, params);
  state.t += dt;

  // Sub-step peak height interpolation
  if (prevVy > 0 && state.y[3] <= 0) {
    const frac = prevVy / (prevVy - state.y[3]);
    const peakX = prevX + frac * (state.y[0] - prevX);
    const peakY = prevY + 0.5 * prevVy * frac * dt;
    if (peakY >= state.maxH) {
      state.maxH = peakY;
      state.maxHx = peakX;
    }
  } else if (state.y[1] > state.maxH) {
    state.maxH = state.y[1];
    state.maxHx = state.y[0];
  }

  // Record equal-interval strobe ghost balls
  const interval = Math.max(0.1, params.strobeInterval || 0.5);
  while (state.t >= state.nextStrobeT - 1e-9 && state.strobeCount < MAX_STROBE) {
    const alpha = Math.max(0, Math.min(1, (state.nextStrobeT - prevT) / dt));
    const sx = prevX + alpha * (state.y[0] - prevX);
    const sy = prevY + alpha * (state.y[1] - prevY);
    if (!options.checkStops || sy >= 0) {
      const idx = state.strobeCount++;
      state.strobeX[idx] = sx;
      state.strobeY[idx] = Math.max(0, sy);
      state.strobeT[idx] = state.nextStrobeT;
    }
    state.nextStrobeT += interval;
  }

  // Ground landing check with linear sub-step root interpolation
  if (options.checkStops && state.y[1] <= 0 && (prevY > 0 || state.y[3] <= 0)) {
    const denom = prevY - state.y[1];
    const frac = denom > 1e-9 ? Math.max(0, Math.min(1, prevY / denom)) : 1;
    state.y[0] = prevX + frac * (state.y[0] - prevX);
    state.y[1] = 0;
    state.y[2] = prevVx + frac * (state.y[2] - prevVx);
    state.y[3] = prevVy + frac * (state.y[3] - prevVy);
    state.t = prevT + frac * dt;

    state.landed = true;
    state.landX = state.y[0];
    state.landT = state.t;

    if (state.trailCount < MAX_TRAIL) {
      state.trailX[state.trailCount] = state.landX;
      state.trailY[state.trailCount] = 0;
      state.trailCount++;
    }

    updateDerivedKinematics(state, params);
    return false;
  }

  // Record fading trail point cleanly without exceeding buffer
  if (state.trailCount < MAX_TRAIL) {
    const lastIdx = state.trailCount - 1;
    const dx = state.y[0] - state.trailX[lastIdx];
    const dy = state.y[1] - state.trailY[lastIdx];
    if (dx * dx + dy * dy >= 0.015 || state.trailCount < 4) {
      state.trailX[state.trailCount] = state.y[0];
      state.trailY[state.trailCount] = state.y[1];
      state.trailCount++;
    }
  }

  updateDerivedKinematics(state, params);
  return true;
}

export function getGraphData(state) {
  return {
    posY: state.gPosY,
    posX: state.gPosX,
    vel: state.gVel,
    traj: state.gTraj,
    eng: state.gEng
  };
}

function niceRulerStep(span, targetTicks = 6) {
  if (span <= 0 || !Number.isFinite(span)) return 5;
  const rough = span / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  let nice;
  if (norm < 1.5) nice = 1;
  else if (norm < 3) nice = 2;
  else if (norm < 7) nice = 5;
  else nice = 10;
  return Math.max(0.5, nice * mag);
}

function sampleGhostAtTime(state, tQuery) {
  const n = state.ghostCount;
  if (n <= 0) return null;
  const tArr = state.ghostT;
  if (tQuery <= tArr[0]) return { x: state.ghostX[0], y: state.ghostY[0], done: false };
  if (tQuery >= tArr[n - 1]) return { x: state.ghostX[n - 1], y: state.ghostY[n - 1], done: true };

  let lo = 0;
  let hi = n - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (tArr[mid] <= tQuery) lo = mid;
    else hi = mid;
  }
  const span = tArr[hi] - tArr[lo];
  const f = span > 1e-9 ? (tQuery - tArr[lo]) / span : 0;
  return {
    x: state.ghostX[lo] + f * (state.ghostX[hi] - state.ghostX[lo]),
    y: state.ghostY[lo] + f * (state.ghostY[hi] - state.ghostY[lo]),
    done: false
  };
}

/**
 * Renders the projectile workbench, cannon, rulers, trails, strobe balls, target, and vectors.
 */
export function draw(ctx, state, layout, opts) {
  const { width, height, dpr } = layout;
  const { params, toggles, compareEnabled, projector, draggingTarget, labeler, particles = null } = opts;
  const styles = opts.themeStyles;
  const vecColors = opts.vectorColors;

  const bgColor = styles.bgCanvas;
  const gridColor = styles.gridColor;
  const axisColor = styles.axisColor;
  const textColor = styles.textPrimary;
  const mutedColor = styles.textMuted;
  const structColor = styles.structure;
  const floorColor = styles.floor;
  const ghostColor = styles.ghost;
  const labelBg = projector ? 'rgba(7, 13, 28, 0.92)' : styles.labelBg;
  const isDark =
    projector ||
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (document.documentElement.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  // Compute physical bounding extents so everything fits cleanly with 1:1 true aspect ratio
  let worldMaxX = Math.max(15, state.previewRange * 1.12, state.x * 1.12);
  let worldMaxY = Math.max(10, state.previewMaxH * 1.24, state.posY * 1.2, params.h0 + 4);
  if (params.targetEnabled) {
    worldMaxX = Math.max(worldMaxX, params.targetX * 1.08 + 6);
  }
  if (compareEnabled && state.ghostCount > 0) {
    worldMaxX = Math.max(worldMaxX, state.ghostRange * 1.12);
    worldMaxY = Math.max(worldMaxY, state.ghostMaxH * 1.24);
  }

  const padLeft = projector ? 64 : 52;
  const padRight = 28;
  const padTop = 34;
  const padBottom = projector ? 56 : 46;
  const plotW = Math.max(100, width - padLeft - padRight);
  const plotH = Math.max(100, height - padTop - padBottom);

  const scale = Math.min(plotW / worldMaxX, plotH / worldMaxY);
  const originPx = padLeft + (worldMaxX < 18 && params.angle >= 85 ? plotW * 0.28 : 0);
  const groundPx = padTop + plotH;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabBackdrop(ctx, width, height, { style: 'outdoor', isDark, projector, groundY: groundPx });

  const toPxX = (mx) => originPx + mx * scale;
  const toPxY = (my) => groundPx - my * scale;

  // Store cached screen transform for interactive target dragging
  state.lastTransform.originPx = originPx;
  state.lastTransform.groundPx = groundPx;
  state.lastTransform.scale = scale;
  state.lastTransform.worldMaxX = (width - originPx - padRight) / scale;
  state.lastTransform.targetPx = toPxX(params.targetX);
  state.lastTransform.targetPy = groundPx;

  const visibleMaxX = (width - originPx - 12) / scale;
  const visibleMaxY = (groundPx - 10) / scale;

  // 1. Auto-scaled coordinate grid & rulers
  const xStep = niceRulerStep(visibleMaxX, 7);
  const yStep = niceRulerStep(visibleMaxY, 5);
  const fontSizeAxis = projector ? 12 : 10.5;
  ctx.font = `600 ${fontSizeAxis}px ui-monospace, SFMono-Regular, Menlo, monospace`;

  for (let gx = 0; gx <= visibleMaxX; gx += xStep) {
    const px = toPxX(gx);
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(px, padTop - 8);
    ctx.lineTo(px, groundPx);
    ctx.stroke();

    // Tick along ground ruler
    ctx.strokeStyle = axisColor;
    ctx.beginPath();
    ctx.moveTo(px, groundPx);
    ctx.lineTo(px, groundPx + 6);
    ctx.stroke();

    ctx.fillStyle = isDark ? '#cbd5e1' : '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(`${Math.round(gx * 10) / 10}m`, px, groundPx + 8);
  }

  for (let gy = 0; gy <= visibleMaxY; gy += yStep) {
    const py = toPxY(gy);
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(originPx, py);
    ctx.lineTo(width - 14, py);
    ctx.stroke();

    ctx.strokeStyle = axisColor;
    ctx.beginPath();
    ctx.moveTo(originPx - 5, py);
    ctx.lineTo(originPx, py);
    ctx.stroke();

    ctx.fillStyle = mutedColor;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.round(gy * 10) / 10}m`, originPx - 8, py);
  }

  // Vertical origin axis
  ctx.strokeStyle = axisColor;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(originPx, padTop - 10);
  ctx.lineTo(originPx, groundPx);
  ctx.stroke();

  // 2. Elevated Masonry & Steel Launch Tower Platform when h0 > 0
  const launchPxX = toPxX(0);
  const launchPxY = toPxY(params.h0);
  if (params.h0 > 0.05) {
    const platW = 32;
    drawBrushedMetalRect(ctx, launchPxX - platW, launchPxY, platW, groundPx - launchPxY, {
      radius: 3,
      tint: 'darkIron',
      isDark,
      projector,
      bolts: true
    });
    drawBrushedMetalRect(ctx, launchPxX - platW - 3, launchPxY, platW + 10, 7, {
      radius: 2,
      tint: 'steel',
      isDark,
      projector
    });

    if (toggles.showLabels) {
      ctx.fillStyle = textColor;
      ctx.font = `700 ${projector ? 13 : 11}px Inter, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(`h₀=${params.h0.toFixed(1)}m`, launchPxX - platW - 6, (launchPxY + groundPx) * 0.5);
    }
  }

  // 3. Compare Mode Ghost Trajectory & Ball
  if (compareEnabled && state.ghostCount > 1) {
    ctx.save();
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    for (let i = 0; i < state.ghostCount; i++) {
      const px = toPxX(state.ghostX[i]);
      const py = toPxY(state.ghostY[i]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    const gSample = sampleGhostAtTime(state, state.t);
    if (gSample) {
      const gpx = toPxX(gSample.x);
      const gpy = toPxY(gSample.y);
      ctx.fillStyle = ghostColor;
      ctx.beginPath();
      ctx.arc(gpx, gpy, projector ? 10 : 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = structColor;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      if (toggles.showLabels) {
        ctx.fillStyle = mutedColor;
        ctx.font = `700 ${projector ? 12 : 10.5}px Inter, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`Ghost (R=${state.ghostRange.toFixed(1)}m)`, gpx + 10, gpy - 6);
      }
    }
    ctx.restore();
  }

  // 4. Predicted Dotted Trajectory Preview
  if (toggles.showPreview && state.previewCount > 1) {
    ctx.save();
    ctx.strokeStyle = params.dragEnabled ? '#f97316' : '#2563eb';
    ctx.globalAlpha = 0.55;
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

  // 5. Max Height & Range Markers
  if (toggles.showMarkers) {
    const dispRange = state.landed ? state.landX : state.previewRange;
    const dispMaxH = state.landed || state.t > 0.05 ? Math.max(state.maxH, state.previewMaxH) : state.previewMaxH;
    const dispMaxHx = state.landed ? state.maxHx : (state.posY >= state.previewMaxH ? state.x : state.previewMaxHx);

    if (dispMaxH > 0.2) {
      const hxPx = toPxX(dispMaxHx);
      const hyPx = toPxY(dispMaxH);
      ctx.save();
      ctx.strokeStyle = '#7c3aed';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(hxPx, groundPx);
      ctx.lineTo(hxPx, hyPx);
      ctx.moveTo(originPx, hyPx);
      ctx.lineTo(hxPx, hyPx);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#7c3aed';
      ctx.beginPath();
      ctx.arc(hxPx, hyPx, 4, 0, Math.PI * 2);
      ctx.fill();

      if (toggles.showLabels) {
        ctx.font = `700 ${projector ? 12.5 : 11}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`H_max = ${dispMaxH.toFixed(2)} m`, hxPx, Math.max(padTop + 14, hyPx - 6));
      }
      ctx.restore();
    }

    if (dispRange > 0.2) {
      const rPx = toPxX(dispRange);
      ctx.save();
      ctx.strokeStyle = '#0d9488';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(rPx, groundPx - 36);
      ctx.lineTo(rPx, groundPx + 2);
      ctx.stroke();
      ctx.setLineDash([]);

      if (toggles.showLabels) {
        ctx.fillStyle = '#0d9488';
        ctx.font = `700 ${projector ? 12.5 : 11}px ui-monospace, monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`R = ${dispRange.toFixed(2)} m`, rPx, groundPx - 39);
      }
      ctx.restore();
    }
  }

  // 6. Draggable Ground Target Pad
  if (params.targetEnabled) {
    const tx = toPxX(params.targetX);
    const hitHalfPx = Math.max(14, TARGET_RADIUS_M * scale);
    ctx.save();

    // Hit zone strip on ground
    const landed = state.landed;
    const isHit = landed && state.hitTarget;
    ctx.fillStyle = landed
      ? (isHit ? 'rgba(22, 163, 74, 0.25)' : 'rgba(220, 38, 38, 0.2)')
      : (draggingTarget ? 'rgba(37, 99, 235, 0.26)' : 'rgba(220, 38, 38, 0.16)');
    ctx.fillRect(tx - hitHalfPx, groundPx - 6, hitHalfPx * 2, 12);

    // Bullseye concentric rings
    ctx.fillStyle = isHit ? '#16a34a' : '#dc2626';
    ctx.beginPath();
    ctx.ellipse(tx, groundPx, hitHalfPx, 6.5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(tx, groundPx, hitHalfPx * 0.58, 3.8, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isHit ? '#16a34a' : '#dc2626';
    ctx.beginPath();
    ctx.ellipse(tx, groundPx, hitHalfPx * 0.26, 2, 0, 0, Math.PI * 2);
    ctx.fill();

    // Drag flag handle & label
    ctx.strokeStyle = structColor;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(tx, groundPx - 6);
    ctx.lineTo(tx, groundPx - 28);
    ctx.stroke();

    ctx.fillStyle = isHit ? '#16a34a' : '#dc2626';
    ctx.beginPath();
    ctx.moveTo(tx, groundPx - 28);
    ctx.lineTo(tx + 15, groundPx - 22);
    ctx.lineTo(tx, groundPx - 16);
    ctx.closePath();
    ctx.fill();

    if (toggles.showLabels) {
      ctx.font = `700 ${projector ? 12 : 10.5}px Inter, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = isHit ? '#4ade80' : '#fef08a';
      const tTxt = landed
        ? (isHit ? `HIT! (${params.targetX.toFixed(1)}m)` : `MISS (Δ=${Math.abs(state.landX - params.targetX).toFixed(1)}m)`)
        : `Target ${params.targetX.toFixed(1)}m`;
      ctx.fillText(tTxt, tx, groundPx + 22);
    }
    ctx.restore();
  }

  // 7. Fading Ball Trail
  if (state.trailCount > 1) {
    const n = state.trailCount;
    const segments = 24;
    const chunk = Math.max(1, Math.floor(n / segments));
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = projector ? 4 : 3;
    for (let start = 0; start < n - 1; start += chunk) {
      const end = Math.min(n - 1, start + chunk);
      const frac = end / Math.max(1, n - 1);
      ctx.strokeStyle = `rgba(37, 99, 235, ${0.15 + 0.85 * frac})`;
      ctx.beginPath();
      ctx.moveTo(toPxX(state.trailX[start]), toPxY(state.trailY[start]));
      for (let i = start + 1; i <= end; i++) {
        ctx.lineTo(toPxX(state.trailX[i]), toPxY(state.trailY[i]));
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  // 8. Stroboscopic Ghost Balls
  if (toggles.showStrobe && state.strobeCount > 0) {
    ctx.save();
    const strobeRadius = projector ? 8 : 6.5;
    for (let i = 0; i < state.strobeCount; i++) {
      const sx = toPxX(state.strobeX[i]);
      const sy = toPxY(state.strobeY[i]);
      ctx.fillStyle = 'rgba(37, 99, 235, 0.24)';
      ctx.strokeStyle = 'rgba(37, 99, 235, 0.72)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, strobeRadius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      if (toggles.showLabels) {
        ctx.fillStyle = mutedColor;
        ctx.font = '600 9.5px ui-monospace, monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText(`${state.strobeT[i].toFixed(1)}s`, sx + 8, sy - 4);
      }
    }
    ctx.restore();
  }

  // 9. Rotating Cannon / 2D Human / Mascot Launcher
  {
    const rad = (params.angle * Math.PI) / 180;
    const spriteStyle = params.spriteStyle || 'cannon-ball';

    // Angle arc indicator
    if (params.angle > 0.5) {
      ctx.save();
      ctx.translate(launchPxX, launchPxY);
      ctx.strokeStyle = '#2563eb';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(0, 0, 26, -rad, 0, false);
      ctx.stroke();

      if (toggles.showLabels) {
        ctx.fillStyle = '#2563eb';
        ctx.font = `700 ${projector ? 12 : 10.5}px Inter, sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        const midA = -rad * 0.45;
        ctx.fillText(`${params.angle.toFixed(0)}°`, Math.cos(midA) * 32, Math.sin(midA) * 32);
      }
      ctx.restore();
    }

    const recoilPx = state.t > 0 && state.t < 0.28 ? (1 - state.t / 0.28) * 9 : 0;
    drawLauncherSprite(ctx, launchPxX, launchPxY, params.angle, spriteStyle, {
      structColor,
      bgColor,
      projector,
      selected: false,
      recoilPx
    });
  }

  // 10. Projectile Sprite & Particle FX (Muzzle Smoke & Landing Turf Dust)
  const bx = toPxX(state.x);
  const by = toPxY(state.posY);
  drawProjectileSprite(ctx, bx, by, state.vx, state.vy, params.spriteStyle || 'cannon-ball', projector);
  if (particles && !projector) {
    particles.draw(ctx);
  }

  const bounds = { width, height, pad: 8 };
  const labelFont = projector ? 13 : 11.5;

  if (labeler) {
    labeler.beginFrame({
      bounds,
      labelBg,
      projector,
      obstacles: [
        { kind: 'circle', cx: bx, cy: by, r: projector ? 16 : 13, label: 'ball' },
        { kind: 'circle', cx: originPx, cy: toPxY(params.h0), r: 18, label: 'launcher' }
      ]
    });
  }

  // Velocity Vector (Green) & Velocity Components (vx, vy)
  if (toggles.showVelComp && state.speed > 0.05) {
    const pxPerVel = 2.0;
    const vxLen = scaleVectorLength(state.vx, pxPerVel, 14, 100);
    const vyLen = scaleVectorLength(state.vy, pxPerVel, 14, 100);
    if (vxLen > 0) {
      drawVector(ctx, {
        x: bx,
        y: by,
        dx: Math.sign(state.vx) * vxLen,
        dy: 0,
        color: vecColors.tension,
        shortLabel: 'vₓ',
        fullLabel: `vₓ = ${state.vx.toFixed(1)} m/s`,
        labelKey: 'proj-vx',
        showLabel: toggles.showLabels,
        labelSide: 'bottom',
        lineWidth: 2,
        dashed: true,
        bounds,
        labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
    }
    if (vyLen > 0) {
      drawVector(ctx, {
        x: bx,
        y: by,
        dx: 0,
        dy: -Math.sign(state.vy) * vyLen,
        color: vecColors.tension,
        shortLabel: 'vᵧ',
        fullLabel: `vᵧ = ${state.vy.toFixed(1)} m/s`,
        labelKey: 'proj-vy',
        showLabel: toggles.showLabels,
        labelSide: 'left',
        lineWidth: 2,
        dashed: true,
        bounds,
        labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
    }
  }

  if (toggles.showVel && state.speed > 0.05) {
    const vLen = scaleVectorLength(state.speed, 2.0, 18, 115);
    const ux = state.vx / state.speed;
    const uy = state.vy / state.speed;
    drawVector(ctx, {
      x: bx,
      y: by,
      dx: ux * vLen,
      dy: -uy * vLen,
      color: vecColors.velocity,
      shortLabel: 'v',
      fullLabel: `v = ${state.speed.toFixed(1)} m/s`,
      labelKey: 'proj-v',
      showLabel: toggles.showLabels,
      labelSide: state.vy >= 0 ? 'top' : 'right',
      lineWidth: 3,
      bounds,
      labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });
  }

  // Acceleration Vector (g / net acceleration — Orange)
  if (toggles.showAccel) {
    const aMag = Math.hypot(state.ax, state.ay);
    if (aMag > 0.05) {
      const aLen = scaleVectorLength(aMag, 4.2, 22, 90);
      drawVector(ctx, {
        x: bx,
        y: by,
        dx: (state.ax / aMag) * aLen,
        dy: -(state.ay / aMag) * aLen,
        color: vecColors.acceleration,
        shortLabel: params.dragEnabled ? 'a' : 'g',
        fullLabel: params.dragEnabled ? `a = ${aMag.toFixed(1)} m/s²` : `g = ${params.g.toFixed(2)} m/s²`,
        labelKey: 'proj-a',
        showLabel: toggles.showLabels,
        labelSide: by > groundPx - 52 ? 'left' : 'bottom',
        lineWidth: 2.6,
        bounds,
        labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
    }
  }

  // Drag Force Vector (Violet)
  if (toggles.showDrag && params.dragEnabled && state.dragMag > 0.02) {
    const dLen = scaleVectorLength(state.dragMag, 2.2, 16, 85);
    drawVector(ctx, {
      x: bx,
      y: by,
      dx: (state.dragFx / state.dragMag) * dLen,
      dy: -(state.dragFy / state.dragMag) * dLen,
      color: vecColors.netForce,
      shortLabel: 'F_d',
      fullLabel: `F_d = ${state.dragMag.toFixed(2)} N`,
      labelKey: 'proj-fd',
      showLabel: toggles.showLabels,
      labelSide: 'left',
      lineWidth: 2.5,
      bounds,
      labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

/**
 * Automated 60-second RK4 Energy Conservation Check (drag off, unbounded).
 */
export function runEnergyConservationTest() {
  const testParams = {
    u: 30,
    angle: 45,
    h0: 10,
    g: 9.8,
    dragEnabled: false,
    dragK: 0,
    mass: 1.5,
    targetEnabled: false,
    targetX: 0,
    strobeInterval: 1.0
  };
  const s = createState(testParams);
  const e0 = s.initialE;
  const totalSteps = Math.round(60 / DEFAULT_FIXED_DT);
  let maxRelDrift = 0;

  for (let i = 0; i < totalSteps; i++) {
    step(s, DEFAULT_FIXED_DT, testParams, { checkStops: false });
    const drift = Math.abs(s.totalE - e0) / Math.max(1e-9, e0);
    if (drift > maxRelDrift) maxRelDrift = drift;
  }

  return {
    initialEnergyJ: e0,
    finalEnergyJ: s.totalE,
    maxRelativeDrift: maxRelDrift,
    passed: maxRelDrift < 1e-4
  };
}

// ---------------------------------------------------------------------------
// DOM Controller
// ---------------------------------------------------------------------------

function mountSimulation() {
  const canvas = document.getElementById('sim-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');

  const schema = defineParams();
  let params = decodeStateFromURL(schema);
  params.customSpec = sanitizeCustomSpec(params.customSpec);
  let customSpec = params.customSpec;
  let isCustomMode = Boolean(params.customMode);

  let state = createState(params);
  let customState = createCustomState(customSpec);

  let selectedCustom = { type: 'launcher', id: 'launcher' };
  let customDrag = null; // { type, id, offX, offY }
  let customCounter = { wall: 2, hoop: 2, pad: 2, wind: 2 };

  let compareEnabled = false;
  let ghostParams = { ...params, angle: params.angle === 30 ? 60 : Math.max(5, Math.min(85, 90 - params.angle)) };
  refreshGhost(state, ghostParams);

  let cachedTheme = null;
  let cachedVecColors = null;
  let draggingTarget = false;

  function refreshThemeCache() {
    const styles = getComputedStyle(document.documentElement);
    cachedTheme = {
      bgCanvas: styles.getPropertyValue('--bg-canvas').trim() || '#ffffff',
      gridColor: styles.getPropertyValue('--canvas-grid').trim() || 'rgba(15,23,42,0.08)',
      axisColor: styles.getPropertyValue('--canvas-axis').trim() || '#64748b',
      textPrimary: styles.getPropertyValue('--text-primary').trim() || '#0f172a',
      textMuted: styles.getPropertyValue('--text-muted').trim() || '#64748b',
      structure: styles.getPropertyValue('--canvas-structure').trim() || '#334155',
      floor: styles.getPropertyValue('--canvas-floor').trim() || '#94a3b8',
      ghost: styles.getPropertyValue('--canvas-ghost').trim() || 'rgba(100,116,139,0.42)',
      labelBg: 'rgba(255, 255, 255, 0.9)'
    };
    if (document.documentElement.getAttribute('data-theme') === 'dark') {
      cachedTheme.labelBg = 'rgba(15, 23, 42, 0.92)';
    }
    cachedVecColors = getVectorColors(document.documentElement);
  }
  refreshThemeCache();

  // DOM References
  const stageBanner = document.getElementById('stage-banner');
  const targetPill = document.getElementById('target-status-pill');
  const numVsFormulaPill = document.getElementById('num-vs-formula-pill');
  const paramsModeBadge = document.getElementById('params-mode-badge');
  const formulaCaseBadge = document.getElementById('formula-case-badge');
  const formulaContent = document.getElementById('formula-content');

  const outTime = document.getElementById('out-time');
  const outPos = document.getElementById('out-pos');
  const outVcomp = document.getElementById('out-vcomp');
  const outSpeed = document.getElementById('out-speed');
  const outRange = document.getElementById('out-range');
  const outTof = document.getElementById('out-tof');
  const outMaxH = document.getElementById('out-maxh');
  const outStatus = document.getElementById('out-status');
  const outEnergyLoss = document.getElementById('out-energy-loss');

  const barKe = document.getElementById('bar-ke');
  const barPe = document.getElementById('bar-pe');
  const barEtot = document.getElementById('bar-etot');
  const valKe = document.getElementById('val-ke');
  const valPe = document.getElementById('val-pe');
  const valEtot = document.getElementById('val-etot');

  const energyCard = document.getElementById('energy-bars-card');
  const graphsCard = document.getElementById('graphs-card');
  const formulaCard = document.getElementById('formula-card');

  const btnPlay = document.getElementById('btn-play');
  const btnReset = document.getElementById('btn-reset');
  const btnStep = document.getElementById('btn-step');
  const speedRange = document.getElementById('speed-range');
  const speedValue = document.getElementById('speed-value');

  const btnModeStd = document.getElementById('btn-mode-standard');
  const btnModeCustom = document.getElementById('btn-mode-custom');
  const launchModeSwitchEl = document.getElementById('launch-mode-switch');
  const customWorkbenchBar = document.getElementById('custom-workbench-bar');
  const customBuilderPanel = document.getElementById('custom-builder-panel');
  const predictCard = document.getElementById('predict-card');
  const compareCard = document.getElementById('compare-card');
  const wbBtnWall = document.getElementById('wb-add-wall');
  const wbBtnHoop = document.getElementById('wb-add-hoop');
  const wbBtnPad = document.getElementById('wb-add-pad');
  const wbBtnWind = document.getElementById('wb-add-wind');
  const wbBtnDelete = document.getElementById('wb-delete-selected');
  const wbBtnClear = document.getElementById('wb-clear-canvas');

  const btnLModeGround = document.getElementById('btn-lmode-ground');
  const btnLModeElev = document.getElementById('btn-lmode-elevated');
  const btnLModeHoriz = document.getElementById('btn-lmode-horiz');

  const toastEl = document.getElementById('toast');
  let toastTimer = 0;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('toast--visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('toast--visible'), 2600);
  }

  // 5 Live Graphs
  const gY = createLiveGraph(document.getElementById('graph-y'), {
    yLabel: 'Height y',
    yUnit: 'm',
    series: [{ label: 'y(t)', color: '#2563eb' }]
  });
  const gX = createLiveGraph(document.getElementById('graph-x'), {
    yLabel: 'Distance x',
    yUnit: 'm',
    series: [{ label: 'x(t)', color: '#0d9488' }]
  });
  const gVel = createLiveGraph(document.getElementById('graph-vel'), {
    yLabel: 'Velocity',
    yUnit: 'm/s',
    includeZero: false,
    series: [
      { label: 'vₓ', color: '#2563eb' },
      { label: 'vᵧ', color: '#16a34a' }
    ]
  });
  const gTraj = createLiveGraph(document.getElementById('graph-traj'), {
    yLabel: 'Height y',
    yUnit: 'm',
    xLabel: 'Distance x (m)',
    tooltipXLabel: 'x',
    tooltipXUnit: 'm',
    allowDuplicateX: true,
    minWindowSec: 2,
    series: [{ label: 'y(x)', color: '#7c3aed' }]
  });
  const gEng = createLiveGraph(document.getElementById('graph-eng'), {
    yLabel: 'Energy',
    yUnit: 'J',
    stackedArea: true,
    series: [
      { label: 'KE', color: '#16a34a', fillColor: 'rgba(22,163,74,0.14)' },
      { label: 'PE', color: '#2563eb', fillColor: 'rgba(37,99,235,0.12)' },
      { label: 'Total E', color: '#7c3aed' }
    ]
  });
  const allGraphs = [gY, gX, gVel, gTraj, gEng];

  function populateGhostGraphs() {
    for (const gr of allGraphs) gr.clearGhost();
    if (!compareEnabled || state.ghostCount <= 0) return;

    const mass = ghostParams.mass || 1;
    const gVal = ghostParams.g || 9.8;
    for (let i = 0; i < state.ghostCount; i++) {
      const t = state.ghostT[i];
      const gx = state.ghostX[i];
      const gy = state.ghostY[i];
      const gvx = state.ghostVx[i];
      const gvy = state.ghostVy[i];
      const sp2 = gvx * gvx + gvy * gvy;
      const gKe = 0.5 * mass * sp2;
      const gPe = mass * gVal * Math.max(0, gy);
      gY.pushGhostSample(t, [gy]);
      gX.pushGhostSample(t, [gx]);
      gVel.pushGhostSample(t, [gvx, gvy]);
      gTraj.pushGhostSample(gx, [gy]);
      gEng.pushGhostSample(t, [gKe, gPe, gKe + gPe]);
    }
    for (const gr of allGraphs) gr.render();
  }

  function pushLiveSamples() {
    if (isCustomMode) {
      gY.pushSample(customState.t, customState.gPosY);
      gX.pushSample(customState.t, customState.gPosX);
      gVel.pushSample(customState.t, customState.gVel);
      gTraj.pushSample(customState.x, customState.gTraj);
      gEng.pushSample(customState.t, customState.gEng);
      return;
    }
    const d = getGraphData(state);
    gY.pushSample(state.t, d.posY);
    gX.pushSample(state.t, d.posX);
    gVel.pushSample(state.t, d.vel);
    gTraj.pushSample(state.x, d.traj);
    gEng.pushSample(state.t, d.eng);
  }

  function updateLaunchModeUI() {
    if (isCustomMode) {
      paramsModeBadge.textContent = 'Custom Workbench';
      return;
    }
    let activeMode = 'ground';
    let badgeText = 'Ground-to-Ground';
    if (params.h0 > 0.05 && params.angle <= 0.1) {
      activeMode = 'horizontal';
      badgeText = 'Horizontal Launch';
    } else if (params.h0 > 0.05) {
      activeMode = 'elevated';
      badgeText = 'Launch from Height';
    }
    btnLModeGround.setAttribute('aria-pressed', String(activeMode === 'ground'));
    btnLModeElev.setAttribute('aria-pressed', String(activeMode === 'elevated'));
    btnLModeHoriz.setAttribute('aria-pressed', String(activeMode === 'horizontal'));
    paramsModeBadge.textContent = badgeText;
  }

  // Formula Panel HTML
  function renderFormulaPanel() {
    if (isCustomMode) {
      formulaCaseBadge.textContent = 'Custom RK4';
      formulaCaseBadge.className = 'badge badge--advanced';
      formulaContent.innerHTML = getCustomFormulaHTML(customSpec, customState);
      return;
    }
    const an = computeAnalytic(params, state.t);
    if (params.dragEnabled) {
      formulaCaseBadge.textContent = 'Quadratic Drag (RK4)';
      formulaCaseBadge.className = 'badge badge--advanced';
      const fd = params.dragK * state.speed * state.speed;
      formulaContent.innerHTML = `
        <div class="formula-step">
          <div class="formula-step__title">1. Launch Decomposition</div>
          <div class="formula-step__eq">vₓ₀ = u cosθ = ${params.u.toFixed(1)} cos(${params.angle.toFixed(1)}°) = <strong>${an.vx0.toFixed(2)} m/s</strong><br>
          vᵧ₀ = u sinθ = ${params.u.toFixed(1)} sin(${params.angle.toFixed(1)}°) = <strong>${an.vy0.toFixed(2)} m/s</strong></div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">2. Drag Equations of Motion</div>
          <div class="formula-step__eq">F_d = −k |v| v (k = ${params.dragK.toFixed(3)} kg/m, m = ${params.mass.toFixed(1)} kg)<br>
          aₓ = −(k/m)|v|vₓ = <strong>${state.ax.toFixed(2)} m/s²</strong>, &nbsp; aᵧ = −g − (k/m)|v|vᵧ = <strong>${state.ay.toFixed(2)} m/s²</strong><br>
          Current |F_d| = <strong>${fd.toFixed(2)} N</strong></div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">3. RK4 Numerical Flight vs Zero-Drag Ideal</div>
          <div class="formula-step__eq">Drag R = <strong>${state.previewRange.toFixed(2)} m</strong> (Ideal: ${an.range.toFixed(2)} m)<br>
          Drag T = <strong>${state.previewT.toFixed(2)} s</strong> (Ideal: ${an.timeOfFlight.toFixed(2)} s)</div>
        </div>
      `;
    } else {
      formulaCaseBadge.textContent = params.h0 > 0 ? 'Elevated Ideal' : 'Level Ideal';
      formulaCaseBadge.className = 'badge badge--core';
      const rangeEq = params.h0 > 0
        ? `R = vₓ₀ · T = ${an.vx0.toFixed(2)} × ${an.timeOfFlight.toFixed(2)} = <strong>${an.range.toFixed(2)} m</strong>`
        : `R = u² sin(2θ) / g = ${params.u.toFixed(1)}² sin(${(2 * params.angle).toFixed(0)}°) / ${params.g.toFixed(2)} = <strong>${an.range.toFixed(2)} m</strong>`;
      formulaContent.innerHTML = `
        <div class="formula-step">
          <div class="formula-step__title">1. Initial Components</div>
          <div class="formula-step__eq">vₓ₀ = u cosθ = <strong>${an.vx0.toFixed(2)} m/s</strong> (constant)<br>
          vᵧ₀ = u sinθ = <strong>${an.vy0.toFixed(2)} m/s</strong></div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">2. Maximum Height</div>
          <div class="formula-step__eq">H_max = h₀ + vᵧ₀² / (2g) = ${params.h0.toFixed(1)} + ${an.vy0.toFixed(2)}² / ${(2 * params.g).toFixed(2)} = <strong>${an.maxHeight.toFixed(2)} m</strong></div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">3. Flight Time &amp; Range</div>
          <div class="formula-step__eq">T = [vᵧ₀ + √(vᵧ₀² + 2gh₀)] / g = <strong>${an.timeOfFlight.toFixed(2)} s</strong><br>${rangeEq}</div>
        </div>
      `;
    }
  }

  function updateReadoutsAndPredict() {
    if (isCustomMode) {
      const s = customState;
      const totalTargets = customSpec.targets.length;
      const hitCount = s.clearedIds.size;

      outTime.textContent = formatTime(s.t);
      outPos.textContent = `${formatNumber(s.x, 2)}, ${formatNumber(s.posY, 2)} m`;
      outVcomp.textContent = `${formatNumber(s.vx, 2)}, ${formatNumber(s.vy, 2)} m/s`;
      outSpeed.textContent = `${formatNumber(s.speed, 1)} m/s @ ${formatNumber(s.velAngleDeg, 1)}°`;
      outRange.textContent = `${formatNumber(s.x - customSpec.launcher.x, 2)} m (net Δx)`;
      outTof.textContent = s.stopped ? formatTime(s.t) : `${formatTime(s.t)} (flight)`;
      outMaxH.textContent = `${formatNumber(s.maxH, 2)} m (max)`;
      outStatus.textContent = s.stopped ? s.stopReason : (simLoop.isPlaying() ? 'In Flight' : (s.t > 0 ? 'Paused' : 'Ready'));

      numVsFormulaPill.textContent = `Custom RK4 • Bounces: ${s.bounces}`;
      numVsFormulaPill.className = 'check-pill';

      if (totalTargets > 0) {
        const allCleared = hitCount === totalTargets;
        targetPill.textContent = `Cleared: ${hitCount}/${totalTargets}`;
        targetPill.className = `badge ${allCleared ? 'target-pill--hit' : (s.stopped && hitCount === 0 ? 'target-pill--miss' : 'badge--neutral')}`;
      } else {
        targetPill.textContent = 'Sandbox Mode';
        targetPill.className = 'badge badge--neutral';
      }

      if (s.stopped) {
        stageBanner.textContent = totalTargets > 0
          ? `${s.stopReason} • Targets Cleared: ${hitCount}/${totalTargets} • T = ${s.t.toFixed(2)} s`
          : `${s.stopReason} at x = ${s.x.toFixed(2)} m • T = ${s.t.toFixed(2)} s`;
        stageBanner.className = `stage-banner ${hitCount === totalTargets && totalTargets > 0 ? 'stage-banner--eq' : 'stage-banner--stop'}`;
        stageBanner.classList.remove('hidden');
      } else {
        stageBanner.classList.add('hidden');
      }

      const eScale = Math.max(1e-6, s.initialE);
      barKe.style.width = `${Math.min(100, (s.ke / eScale) * 100)}%`;
      barPe.style.width = `${Math.min(100, (s.pe / eScale) * 100)}%`;
      barEtot.style.width = `${Math.min(100, (s.totalE / eScale) * 100)}%`;
      valKe.textContent = formatWithUnit(s.ke, 'J');
      valPe.textContent = formatWithUnit(s.pe, 'J');
      valEtot.textContent = formatWithUnit(s.totalE, 'J');
      outEnergyLoss.textContent = `Non-Cons. Loss: ${formatWithUnit(s.energyLoss, 'J')}`;
      renderFormulaPanel();
      return;
    }

    const an = computeAnalytic(params, state.t);

    outTime.textContent = formatTime(state.t);
    outPos.textContent = `${formatNumber(state.x, 2)}, ${formatNumber(state.posY, 2)} m`;
    outVcomp.textContent = `${formatNumber(state.vx, 2)}, ${formatNumber(state.vy, 2)} m/s`;
    outSpeed.textContent = `${formatNumber(state.speed, 1)} m/s @ ${formatNumber(state.velAngleDeg, 1)}°`;

    if (params.dragEnabled) {
      outRange.textContent = `${state.landed ? formatNumber(state.landX, 2) : formatNumber(state.previewRange, 2)} / ${formatNumber(an.range, 2)} m*`;
      outTof.textContent = `${state.landed ? formatNumber(state.landT, 2) : formatNumber(state.previewT, 2)} / ${formatNumber(an.timeOfFlight, 2)} s*`;
      outMaxH.textContent = `${formatNumber(Math.max(state.maxH, state.previewMaxH), 2)} / ${formatNumber(an.maxHeight, 2)} m*`;
      numVsFormulaPill.textContent = 'Quadratic Drag (RK4)';
      numVsFormulaPill.className = 'check-pill check-pill--warn';
    } else {
      const rNum = state.landed ? formatNumber(state.landX, 2) : '—';
      const tNum = state.landed ? formatNumber(state.landT, 2) : '—';
      outRange.textContent = `${rNum} / ${formatNumber(an.range, 2)} m`;
      outTof.textContent = `${tNum} / ${formatNumber(an.timeOfFlight, 2)} s`;
      outMaxH.textContent = `${formatNumber(state.maxH, 2)} / ${formatNumber(an.maxHeight, 2)} m`;

      const posErr = Math.hypot(state.x - an.xExact, state.posY - an.yExact);
      numVsFormulaPill.textContent = posErr < 0.05 ? 'RK4 vs Formula: Match' : `RK4 Δ = ${posErr.toFixed(2)} m`;
      numVsFormulaPill.className = posErr < 0.05 ? 'check-pill' : 'check-pill check-pill--warn';
    }

    // Status & Stage Banner
    if (state.landed) {
      outStatus.textContent = 'Landed (y = 0)';
      if (params.targetEnabled) {
        const err = Math.abs(state.landX - params.targetX);
        targetPill.textContent = state.hitTarget ? `Target: HIT! (±${err.toFixed(2)} m)` : `Target: MISS (Δ=${err.toFixed(2)} m)`;
        targetPill.className = `badge ${state.hitTarget ? 'target-pill--hit' : 'target-pill--miss'}`;
        stageBanner.textContent = state.hitTarget
          ? `HIT! Landed at x = ${state.landX.toFixed(2)} m in ${state.landT.toFixed(2)} s`
          : `Landed at x = ${state.landX.toFixed(2)} m (${err.toFixed(2)} m from target) • T = ${state.landT.toFixed(2)} s`;
      } else {
        targetPill.textContent = 'Target: Off';
        targetPill.className = 'badge badge--neutral';
        stageBanner.textContent = `Landed: R = ${state.landX.toFixed(2)} m • T = ${state.landT.toFixed(2)} s • H_max = ${state.maxH.toFixed(2)} m`;
      }
      stageBanner.className = `stage-banner ${state.hitTarget ? 'stage-banner--eq' : 'stage-banner--stop'}`;
      stageBanner.classList.remove('hidden');
    } else {
      outStatus.textContent = simLoop.isPlaying() ? 'In Flight' : (state.t > 0 ? 'Paused' : 'Ready');
      targetPill.textContent = params.targetEnabled ? `Target: x = ${params.targetX.toFixed(1)} m` : 'Target: Off';
      targetPill.className = 'badge badge--neutral';
      stageBanner.classList.add('hidden');
    }

    // Energy Bars
    const eScale = Math.max(1e-6, state.initialE);
    barKe.style.width = `${Math.min(100, (state.ke / eScale) * 100)}%`;
    barPe.style.width = `${Math.min(100, (state.pe / eScale) * 100)}%`;
    barEtot.style.width = `${Math.min(100, (state.totalE / eScale) * 100)}%`;
    valKe.textContent = formatWithUnit(state.ke, 'J');
    valPe.textContent = formatWithUnit(state.pe, 'J');
    valEtot.textContent = formatWithUnit(state.totalE, 'J');
    outEnergyLoss.textContent = `Drag Loss: ${formatWithUnit(state.energyLoss, 'J')}`;

    updatePredictFeedback();
  }

  // Predict Mode
  const predRangeInput = document.getElementById('predict-range-input');
  const predTofInput = document.getElementById('predict-tof-input');
  const predFeedback = document.getElementById('predict-feedback');
  document.getElementById('btn-predict-clear').addEventListener('click', () => {
    predRangeInput.value = '';
    predTofInput.value = '';
    predFeedback.classList.add('hidden');
  });

  function updatePredictFeedback() {
    const rEst = parseFloat(predRangeInput.value);
    const tEst = parseFloat(predTofInput.value);
    if (!state.landed || (!Number.isFinite(rEst) && !Number.isFinite(tEst))) {
      predFeedback.classList.add('hidden');
      return;
    }

    const rActual = state.landX;
    const tActual = state.landT;
    const rTol = Math.max(1.0, rActual * 0.05);
    const tTol = Math.max(0.15, tActual * 0.05);
    const checks = [];
    let allOk = true;

    if (Number.isFinite(rEst)) {
      const ok = Math.abs(rEst - rActual) <= rTol;
      if (!ok) allOk = false;
      checks.push(`Range: ${ok ? '✓ Spot-on' : `Predicted ${rEst.toFixed(1)} vs ${rActual.toFixed(2)} m`}`);
    }
    if (Number.isFinite(tEst)) {
      const ok = Math.abs(tEst - tActual) <= tTol;
      if (!ok) allOk = false;
      checks.push(`Flight Time: ${ok ? '✓ Spot-on' : `Predicted ${tEst.toFixed(2)} vs ${tActual.toFixed(2)} s`}`);
    }

    predFeedback.className = `predict-result ${allOk ? 'predict-result--ok' : 'predict-result--miss'}`;
    predFeedback.textContent = checks.join(' • ');
    predFeedback.classList.remove('hidden');
  }
  predRangeInput.addEventListener('input', updatePredictFeedback);
  predTofInput.addEventListener('input', updatePredictFeedback);

  // Physics Loop
  let graphAccum = 0;
  const fixedStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (fixedDt) => {
      const keep = isCustomMode
        ? stepCustom(customState, fixedDt, customSpec, { checkStops: true, strobeInterval: params.strobeInterval })
        : step(state, fixedDt, params, { checkStops: true });
      graphAccum += fixedDt;
      if (graphAccum >= 1 / 60 || !keep) {
        graphAccum = 0;
        pushLiveSamples();
      }
      return keep;
    }
  });

  const mainLabeler = createVectorLabeler('projectile');
  const customLabeler = createVectorLabeler('projectile-custom');

  const projParticles = createParticleSystem(80);

  function renderAll() {
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (rect.width >= 10 && rect.height >= 10) {
      const tw = Math.round(rect.width * dpr);
      const th = Math.round(rect.height * dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
      if (isCustomMode) {
        drawCustom(ctx, customState, customSpec, { width: rect.width, height: rect.height, dpr }, {
          toggles: params,
          selected: selectedCustom,
          projector: projector.isEnabled(),
          lockedTransform: lockedDragTransform,
          labeler: customLabeler,
          themeStyles: cachedTheme,
          vectorColors: cachedVecColors
        });
      } else {
        draw(ctx, state, { width: rect.width, height: rect.height, dpr }, {
          params,
          toggles: params,
          compareEnabled,
          projector: projector.isEnabled(),
          draggingTarget,
          labeler: mainLabeler,
          themeStyles: cachedTheme,
          vectorColors: cachedVecColors,
          particles: projParticles
        });
      }
    }
    updateReadoutsAndPredict();
    for (const gr of allGraphs) gr.render();
  }

  const simLoop = createSimLoop({
    onPhysicsFrame: (simDt, singleStep) => {
      const prevT = state.t;
      const prevLanded = state.landed;
      if (singleStep) {
        fixedStepper.stepExact(simDt);
      } else {
        fixedStepper.advance(simDt);
      }
      if (!isCustomMode && !projector.isEnabled() && state.lastTransform.scale > 0) {
        const tr = state.lastTransform;
        if (prevT === 0 && state.t > 0) {
          const rad = (params.angle * Math.PI) / 180;
          const mx = tr.originPx + Math.cos(rad) * 34;
          const my = tr.groundPx - params.h0 * tr.scale - Math.sin(rad) * 34;
          projParticles.spawnSmoke(mx, my, Math.cos(rad), -Math.sin(rad), 14);
          projParticles.spawnSparks(mx, my, 10, '#f59e0b', 1.1);
        }
        if (!prevLanded && state.landed) {
          projParticles.spawnDust(tr.originPx + state.landX * tr.scale, tr.groundPx, 12);
        }
      }
      projParticles.step(simDt);
      return isCustomMode ? !customState.stopped : (!state.landed || projParticles.hasActive());
    },
    onRender: renderAll,
    onReset: () => {
      projParticles.clear();
      fixedStepper.reset();
      graphAccum = 0;
      if (isCustomMode) {
        resetCustomState(customState, customSpec, params.strobeInterval);
        for (const gr of allGraphs) {
          gr.clear();
          gr.clearGhost();
        }
        pushLiveSamples();
      } else {
        resetState(state, params);
        for (const gr of allGraphs) gr.clear();
        pushLiveSamples();
        populateGhostGraphs();
      }
      renderFormulaPanel();
      updateLaunchModeUI();
    },
    onStateChange: ({ playing }) => {
      const ended = isCustomMode ? customState.stopped : state.landed;
      const elapsed = isCustomMode ? customState.t : state.t;
      btnPlay.textContent = playing ? 'Pause' : (ended ? 'Launch' : (elapsed > 0 ? 'Resume' : 'Launch'));
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => renderAll()).observe(canvas);
  }

  // Interactive Canvas Pointer Dragging (Standard Ground Target + Custom Elements)
  function clientToWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const tr = isCustomMode ? customState.lastTransform : state.lastTransform;
    const wx = (px - tr.originPx) / Math.max(0.01, tr.scale);
    const wy = (tr.groundPx - py) / Math.max(0.01, tr.scale);
    return { px, py, wx, wy };
  }

  function clientToWorldX(clientX) {
    return Math.max(0, Math.min(6500, Math.round(clientToWorld(clientX, 0).wx * 2) / 2));
  }

  function isNearTarget(clientX, clientY) {
    if (!params.targetEnabled) return false;
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const { targetPx, targetPy } = state.lastTransform;
    return Math.abs(px - targetPx) <= 28 && Math.abs(py - targetPy) <= 32;
  }

  function getSelectedItem(sel) {
    if (!sel) return null;
    if (sel.type === 'launcher') return customSpec.launcher;
    if (sel.type === 'obstacle') return customSpec.obstacles.find((o) => o.id === sel.id) || null;
    if (sel.type === 'target') return customSpec.targets.find((t) => t.id === sel.id) || null;
    if (sel.type === 'wind') return customSpec.winds.find((z) => z.id === sel.id) || null;
    return null;
  }

  const activePointers = new Map();
  let pinchWall = null; // { id, startDist, startSpanY, startH }
  let lockedDragTransform = null;

  function pickPinchObstacle(pts) {
    if (selectedCustom?.type === 'obstacle') {
      const sel = customSpec.obstacles.find((o) => o.id === selectedCustom.id);
      if (sel) return sel;
    }
    const midPx = (pts[0].px + pts[1].px) * 0.5;
    const midPy = (pts[0].py + pts[1].py) * 0.5;
    for (const checkPt of [{ px: midPx, py: midPy }, pts[0], pts[1]]) {
      const hit = hitTestCustomElement(customSpec, customState, checkPt.px, checkPt.py);
      if (hit && (hit.type === 'obstacle' || hit.type === 'obstacle-height')) {
        return customSpec.obstacles.find((o) => o.id === hit.id) || null;
      }
    }
    return customSpec.obstacles.length > 0 ? customSpec.obstacles[customSpec.obstacles.length - 1] : null;
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (isCustomMode) {
      const { px, py, wx, wy } = clientToWorld(e.clientX, e.clientY);
      activePointers.set(e.pointerId, { px, py, wx, wy });

      // Two-finger Smartboard/Touch Pinch-Spread to adjust Wall Height
      if (activePointers.size === 2) {
        const pts = [...activePointers.values()];
        const wall = pickPinchObstacle(pts);
        if (wall) {
          customDrag = null;
          selectedCustom = { type: 'obstacle', id: wall.id };
          wbBtnDelete.disabled = false;
          lockedDragTransform = { ...customState.lastTransform };
          pinchWall = {
            id: wall.id,
            startDist: Math.hypot(pts[0].px - pts[1].px, pts[0].py - pts[1].py),
            startSpanY: Math.abs(pts[0].py - pts[1].py),
            startH: wall.h
          };
          renderCustomBuilder();
          renderAll();
        }
        return;
      }

      const hit = hitTestCustomElement(customSpec, customState, px, py);
      if (hit) {
        const selType = hit.type === 'obstacle-height' ? 'obstacle' : hit.type;
        selectedCustom = { type: selType, id: hit.id };
        const obj = getSelectedItem(selectedCustom);
        if (obj) {
          lockedDragTransform = { ...customState.lastTransform };
          customDrag = {
            type: hit.type,
            id: hit.id,
            offX: obj.x - wx,
            offY: obj.y - wy
          };
          canvas.classList.add('is-dragging-target');
          if (canvas.setPointerCapture) {
            try { canvas.setPointerCapture(e.pointerId); } catch {}
          }
        }
        wbBtnDelete.disabled = selType === 'launcher';
        renderCustomBuilder();
        renderAll();
      } else {
        selectedCustom = null;
        wbBtnDelete.disabled = true;
        renderCustomBuilder();
        renderAll();
      }
      return;
    }

    if (!isNearTarget(e.clientX, e.clientY)) return;
    draggingTarget = true;
    canvas.classList.add('is-dragging-target');
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    }
    const nextX = clientToWorldX(e.clientX);
    params.targetX = nextX;
    paramControls.targetX.setValue(nextX, false);
    if (state.landed) {
      updateDerivedKinematics(state, params);
    }
    syncURLState(params, schema);
    renderAll();
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const hovPx = e.clientX - rect.left;
    const hovPy = e.clientY - rect.top;
    if (isCustomMode) {
      if (customLabeler.setPointer(hovPx, hovPy) && !customDrag && !pinchWall) renderAll();
      const { px, py, wx, wy } = clientToWorld(e.clientX, e.clientY);
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { px, py, wx, wy });
      }

      // Live Two-Finger Pinch/Spread Wall Height Update
      if (pinchWall && activePointers.size >= 2) {
        const pts = [...activePointers.values()];
        const wall = customSpec.obstacles.find((o) => o.id === pinchWall.id);
        if (wall) {
          const curDist = Math.hypot(pts[0].px - pts[1].px, pts[0].py - pts[1].py);
          const curSpanY = Math.abs(pts[0].py - pts[1].py);
          const deltaPx = Math.abs(curSpanY - pinchWall.startSpanY) > Math.abs(curDist - pinchWall.startDist) * 0.4
            ? (curSpanY - pinchWall.startSpanY)
            : (curDist - pinchWall.startDist);
          const deltaM = deltaPx / Math.max(0.01, customState.lastTransform.scale);
          const prevH = wall.h;
          wall.h = Math.max(1, Math.min(60, Math.round((pinchWall.startH + deltaM) * 2) / 2));
          resolveObstaclePlacement(wall, customSpec, wall.x, wall.y);
          if (wall.y > 0.05) {
            wall.h = prevH;
            wall.y = 0;
          }
          customSpec = sanitizeCustomSpec(customSpec);
          params.customSpec = customSpec;
          resetCustomState(customState, customSpec, params.strobeInterval);
          renderAll();
        }
        return;
      }

      if (customDrag) {
        const snap = (v) => Math.round(v * 2) / 2;
        if (customDrag.type === 'obstacle-height') {
          const wall = customSpec.obstacles.find((o) => o.id === customDrag.id);
          if (wall) {
            const prevH = wall.h;
            wall.h = Math.max(1, Math.min(60, snap(wy - wall.y)));
            resolveObstaclePlacement(wall, customSpec, wall.x, wall.y);
            if (wall.y > 0.05 && customSpec.obstacles.some((o) => o.id !== wall.id && wall.y >= o.y + o.h - 0.1)) {
              wall.h = prevH;
            }
            customSpec = sanitizeCustomSpec(customSpec);
            params.customSpec = customSpec;
            resetCustomState(customState, customSpec, params.strobeInterval);
            renderAll();
          }
          return;
        }
        const obj = getSelectedItem({ type: customDrag.type, id: customDrag.id });
        if (obj) {
          const prevX = obj.x;
          const prevY = obj.y;
          obj.x = Math.max(0, Math.min(240, snap(wx + customDrag.offX)));
          obj.y = Math.max(0, Math.min(60, snap(wy + customDrag.offY)));
          if (customDrag.type === 'obstacle') {
            resolveObstaclePlacement(obj, customSpec, prevX, prevY);
          }
          customSpec = sanitizeCustomSpec(customSpec);
          params.customSpec = customSpec;
          resetCustomState(customState, customSpec, params.strobeInterval);
          renderAll();
        }
      } else {
        canvas.classList.toggle('is-hover-target', Boolean(hitTestCustomElement(customSpec, customState, px, py)));
      }
      return;
    }

    if (draggingTarget) {
      mainLabeler.clearPointer();
      const nextX = clientToWorldX(e.clientX);
      params.targetX = nextX;
      paramControls.targetX.setValue(nextX, false);
      if (state.landed) updateDerivedKinematics(state, params);
      renderAll();
    } else {
      const hoverChanged = mainLabeler.setPointer(hovPx, hovPy);
      canvas.classList.toggle('is-hover-target', isNearTarget(e.clientX, e.clientY));
      if (hoverChanged) renderAll();
    }
  });

  canvas.addEventListener('pointerleave', () => {
    const ch = isCustomMode ? customLabeler.clearPointer() : mainLabeler.clearPointer();
    if (ch) renderAll();
  });

  function stopPointerDrag(e) {
    if (e && activePointers.has(e.pointerId)) {
      activePointers.delete(e.pointerId);
    }
    if (pinchWall && activePointers.size < 2) {
      pinchWall = null;
      lockedDragTransform = null;
      syncURLState(params, schema);
      renderCustomBuilder();
      simLoop.reset();
      return;
    }
    if (customDrag) {
      customDrag = null;
      lockedDragTransform = null;
      canvas.classList.remove('is-dragging-target');
      syncURLState(params, schema);
      renderCustomBuilder();
      simLoop.reset();
      return;
    }
    if (!draggingTarget) return;
    draggingTarget = false;
    canvas.classList.remove('is-dragging-target');
    syncURLState(params, schema);
    renderAll();
  }
  canvas.addEventListener('pointerup', stopPointerDrag);
  canvas.addEventListener('pointercancel', stopPointerDrag);

  // Build Parameter Controls
  const paramsContainer = document.getElementById('params-controls');
  const paramControls = {};

  function applyParamsAndReset(patch, { compare, ghost } = {}) {
    Object.assign(params, patch);
    for (const [key, ctrl] of Object.entries(paramControls)) {
      if (params[key] === undefined) continue;
      if (typeof ctrl.setValue === 'function') ctrl.setValue(params[key], false);
      else if (typeof ctrl.setChecked === 'function') ctrl.setChecked(params[key]);
    }
    syncGravitySelect();
    if (compare !== undefined) {
      compareEnabled = Boolean(compare);
      compareToggle.setChecked(compareEnabled);
      compareOptsEl.classList.toggle('hidden', !compareEnabled);
    }
    if (ghost) {
      ghostParams = { ...params, ...ghost };
      syncGhostControls();
      refreshGhost(state, ghostParams);
    }
    dragGroupWrap.classList.toggle('hidden', !params.dragEnabled);
    paramControls.targetX.setDisabled(!params.targetEnabled);
    syncURLState(params, schema);
    simLoop.reset();
  }

  // Presets Select
  const presetSelect = createSelect({
    id: 'preset-select',
    label: 'Preset Scenarios',
    options: [
      { value: 'custom', label: 'Choose a preset...' },
      ...presets.map((p) => ({ value: p.id, label: p.label }))
    ],
    value: 'custom',
    onChange: (val) => {
      const p = presets.find((x) => x.id === val);
      if (!p) return;
      applyParamsAndReset(p.params, { compare: p.compare, ghost: p.ghost });
      showToast(`Preset loaded: ${p.label}`);
    }
  });
  paramsContainer.appendChild(presetSelect.element);

  function onParamChanged() {
    presetSelect.setValue('custom');
    dragGroupWrap.classList.toggle('hidden', !params.dragEnabled);
    paramControls.targetX.setDisabled(!params.targetEnabled);
    syncURLState(params, schema);
    simLoop.reset();
  }

  paramControls.u = createSliderInput({
    id: 'u',
    label: 'Launch Speed (u)',
    unit: 'm/s',
    min: 0,
    max: 100,
    step: 0.5,
    precision: 1,
    value: params.u,
    onChange: (v) => { params.u = v; onParamChanged(); }
  });
  paramsContainer.appendChild(paramControls.u.element);

  paramControls.angle = createSliderInput({
    id: 'angle',
    label: 'Launch Angle (θ)',
    unit: 'deg',
    min: 0,
    max: 90,
    step: 0.5,
    precision: 1,
    value: params.angle,
    onChange: (v) => { params.angle = v; onParamChanged(); }
  });
  paramsContainer.appendChild(paramControls.angle.element);

  paramControls.h0 = createSliderInput({
    id: 'h0',
    label: 'Launch Height (h₀)',
    unit: 'm',
    min: 0,
    max: 50,
    step: 0.5,
    precision: 1,
    value: params.h0,
    onChange: (v) => { params.h0 = v; onParamChanged(); }
  });
  paramsContainer.appendChild(paramControls.h0.element);

  const gSelect = createSelect({
    id: 'g-preset',
    label: 'Gravity Environment',
    options: GRAVITY_PRESETS.map((gp) => ({ value: gp.id, label: gp.label })),
    value: 'earth',
    onChange: (id) => {
      const gp = GRAVITY_PRESETS.find((x) => x.id === id);
      if (gp && gp.g !== null) {
        params.g = gp.g;
        paramControls.g.setValue(gp.g, false);
        onParamChanged();
      }
    }
  });
  paramsContainer.appendChild(gSelect.element);

  paramControls.g = createSliderInput({
    id: 'g',
    label: 'Gravity (g)',
    unit: 'm/s²',
    min: 1,
    max: 30,
    step: 0.01,
    precision: 2,
    value: params.g,
    onChange: (v) => { params.g = v; syncGravitySelect(); onParamChanged(); }
  });
  paramsContainer.appendChild(paramControls.g.element);

  function syncGravitySelect() {
    const match = GRAVITY_PRESETS.find((gp) => gp.g !== null && Math.abs(gp.g - params.g) < 0.015);
    gSelect.setValue(match ? match.id : 'custom');
  }
  syncGravitySelect();

  // Air Resistance & Mass Sub-group
  const dragWrap = document.createElement('div');
  dragWrap.className = 'sub-group';
  paramControls.dragEnabled = createToggle({
    id: 'dragEnabled',
    label: 'Air Resistance (Quadratic F = k v²)',
    checked: params.dragEnabled,
    onChange: (v) => { params.dragEnabled = v; onParamChanged(); }
  });
  dragWrap.appendChild(paramControls.dragEnabled.element);

  const dragGroupWrap = document.createElement('div');
  dragGroupWrap.className = 'control-stack';
  if (!params.dragEnabled) dragGroupWrap.classList.add('hidden');

  paramControls.dragK = createSliderInput({
    id: 'dragK',
    label: 'Drag Coefficient (k)',
    unit: 'kg/m',
    min: 0,
    max: 0.5,
    step: 0.005,
    precision: 3,
    value: params.dragK,
    onChange: (v) => { params.dragK = v; onParamChanged(); }
  });
  dragGroupWrap.appendChild(paramControls.dragK.element);
  dragWrap.appendChild(dragGroupWrap);

  paramControls.mass = createSliderInput({
    id: 'mass',
    label: 'Projectile Mass (m)',
    unit: 'kg',
    min: 0.1,
    max: 20,
    step: 0.1,
    precision: 2,
    value: params.mass,
    onChange: (v) => { params.mass = v; onParamChanged(); }
  });
  dragWrap.appendChild(paramControls.mass.element);
  paramsContainer.appendChild(dragWrap);

  // Target Controls
  const targetWrap = document.createElement('div');
  targetWrap.className = 'sub-group';
  paramControls.targetEnabled = createToggle({
    id: 'targetEnabled',
    label: 'Show Ground Target (Draggable)',
    checked: params.targetEnabled,
    onChange: (v) => {
      params.targetEnabled = v;
      paramControls.targetX.setDisabled(!v);
      syncURLState(params, schema);
      renderAll();
    }
  });
  targetWrap.appendChild(paramControls.targetEnabled.element);

  paramControls.targetX = createSliderInput({
    id: 'targetX',
    label: 'Target Distance (x_target)',
    unit: 'm',
    min: 0,
    max: 600,
    step: 0.5,
    precision: 1,
    value: params.targetX,
    onChange: (v) => {
      params.targetX = v;
      if (state.landed) updateDerivedKinematics(state, params);
      syncURLState(params, schema);
      renderAll();
    }
  });
  paramControls.targetX.setDisabled(!params.targetEnabled);
  targetWrap.appendChild(paramControls.targetX.element);
  paramsContainer.appendChild(targetWrap);

  // Launch Geometry 3-Way Buttons
  btnLModeGround.addEventListener('click', () => {
    const patch = { h0: 0, angle: params.angle < 5 ? 45 : params.angle };
    applyParamsAndReset(patch);
  });
  btnLModeElev.addEventListener('click', () => {
    const patch = {
      h0: params.h0 < 1 ? 20 : params.h0,
      angle: params.angle < 5 ? 30 : params.angle
    };
    applyParamsAndReset(patch);
  });
  btnLModeHoriz.addEventListener('click', () => {
    const patch = { h0: params.h0 < 1 ? 45 : params.h0, angle: 0 };
    applyParamsAndReset(patch);
  });

  // Vector & Display Toggles
  const vecTogglesEl = document.getElementById('vector-toggles');
  const dispTogglesEl = document.getElementById('display-toggles');
  const strobeIntervalWrap = document.getElementById('strobe-interval-wrap');

  const vecDefs = [
    { key: 'showVel', label: 'Velocity v', dot: '#16a34a' },
    { key: 'showVelComp', label: 'Components vₓ, vᵧ', dot: '#2563eb' },
    { key: 'showAccel', label: 'Accel (g / a)', dot: '#ea580c' },
    { key: 'showDrag', label: 'Drag Force F_d', dot: '#7c3aed' }
  ];
  for (const vd of vecDefs) {
    const tgl = createToggle({
      id: vd.key,
      label: vd.label,
      checked: params[vd.key],
      colorDot: vd.dot,
      onChange: (v) => {
        params[vd.key] = v;
        syncURLState(params, schema);
        renderAll();
      }
    });
    paramControls[vd.key] = tgl;
    vecTogglesEl.appendChild(tgl.element);
  }

  const dispDefs = [
    { key: 'showPreview', label: 'Dotted Preview' },
    { key: 'showStrobe', label: 'Strobe Ghosts' },
    { key: 'showMarkers', label: 'Max H & Range' },
    { key: 'showLabels', label: 'Canvas Labels' },
    { key: 'showGraphs', label: 'Graphs' },
    { key: 'showEnergy', label: 'Energy Bars' },
    { key: 'showFormula', label: 'Formula Panel' }
  ];

  function applySectionVisibility() {
    graphsCard.classList.toggle('hidden', !params.showGraphs);
    energyCard.classList.toggle('hidden', !params.showEnergy);
    formulaCard.classList.toggle('hidden', !params.showFormula);
    strobeIntervalWrap.classList.toggle('hidden', !params.showStrobe);
  }

  for (const dd of dispDefs) {
    const tgl = createToggle({
      id: dd.key,
      label: dd.label,
      checked: params[dd.key],
      onChange: (v) => {
        params[dd.key] = v;
        applySectionVisibility();
        syncURLState(params, schema);
        renderAll();
      }
    });
    paramControls[dd.key] = tgl;
    dispTogglesEl.appendChild(tgl.element);
  }

  paramControls.strobeInterval = createSliderInput({
    id: 'strobeInterval',
    label: 'Strobe Time Interval (Δt)',
    unit: 's',
    min: 0.1,
    max: 2.0,
    step: 0.1,
    precision: 1,
    value: params.strobeInterval,
    onChange: (v) => { params.strobeInterval = v; syncURLState(params, schema); simLoop.reset(); }
  });
  strobeIntervalWrap.appendChild(paramControls.strobeInterval.element);

  paramControls.spriteStyle = createSelect({
    id: 'spriteStyle',
    label: '2D Character & Projectile',
    options: PROJECTILE_SPRITES.map((s) => ({ value: s.id, label: s.label })),
    value: params.spriteStyle,
    onChange: (v) => {
      params.spriteStyle = v;
      syncURLState(params, schema);
      renderAll();
    }
  });
  dispTogglesEl.parentNode.appendChild(paramControls.spriteStyle.element);
  applySectionVisibility();

  // Compare Mode Controls
  const compareToggleWrap = document.getElementById('compare-toggle-wrap');
  const compareOptsEl = document.getElementById('compare-options');
  const ghostSummaryBadge = document.getElementById('ghost-summary-badge');
  const ghostControlsEl = document.getElementById('ghost-controls');

  const compareToggle = createToggle({
    id: 'compare-enable',
    label: 'Enable Ghost Compare Trajectory',
    checked: compareEnabled,
    onChange: (v) => {
      compareEnabled = v;
      compareOptsEl.classList.toggle('hidden', !compareEnabled);
      if (compareEnabled) {
        refreshGhost(state, ghostParams);
        populateGhostGraphs();
      } else {
        for (const gr of allGraphs) gr.clearGhost();
      }
      renderAll();
    }
  });
  compareToggleWrap.appendChild(compareToggle.element);

  function updateGhostBadge() {
    ghostSummaryBadge.textContent = `Ghost: u=${ghostParams.u.toFixed(0)}, θ=${ghostParams.angle.toFixed(0)}°, g=${ghostParams.g.toFixed(2)}${ghostParams.dragEnabled ? ', Drag' : ''}`;
  }

  const gU = createSliderInput({
    id: 'ghost-u',
    label: 'Ghost Speed',
    unit: 'm/s',
    min: 0,
    max: 100,
    step: 0.5,
    precision: 1,
    value: ghostParams.u,
    onChange: (v) => { ghostParams.u = v; refreshGhost(state, ghostParams); populateGhostGraphs(); updateGhostBadge(); renderAll(); }
  });
  const gAng = createSliderInput({
    id: 'ghost-angle',
    label: 'Ghost Angle',
    unit: 'deg',
    min: 0,
    max: 90,
    step: 0.5,
    precision: 1,
    value: ghostParams.angle,
    onChange: (v) => { ghostParams.angle = v; refreshGhost(state, ghostParams); populateGhostGraphs(); updateGhostBadge(); renderAll(); }
  });
  const gG = createSliderInput({
    id: 'ghost-g',
    label: 'Ghost Gravity',
    unit: 'm/s²',
    min: 1,
    max: 30,
    step: 0.01,
    precision: 2,
    value: ghostParams.g,
    onChange: (v) => { ghostParams.g = v; refreshGhost(state, ghostParams); populateGhostGraphs(); updateGhostBadge(); renderAll(); }
  });
  const gDragTgl = createToggle({
    id: 'ghost-drag',
    label: 'Ghost Air Drag',
    checked: ghostParams.dragEnabled,
    onChange: (v) => { ghostParams.dragEnabled = v; refreshGhost(state, ghostParams); populateGhostGraphs(); updateGhostBadge(); renderAll(); }
  });
  ghostControlsEl.append(gU.element, gAng.element, gG.element, gDragTgl.element);

  function syncGhostControls() {
    gU.setValue(ghostParams.u, false);
    gAng.setValue(ghostParams.angle, false);
    gG.setValue(ghostParams.g, false);
    gDragTgl.setChecked(ghostParams.dragEnabled);
    updateGhostBadge();
  }
  updateGhostBadge();

  document.getElementById('btn-snapshot-ghost').addEventListener('click', () => {
    ghostParams = { ...params };
    syncGhostControls();
    refreshGhost(state, ghostParams);
    populateGhostGraphs();
    renderAll();
    showToast('Captured current trajectory as Ghost!');
  });

  // -------------------------------------------------------------------------
  // Custom Workbench Builder & Contextual Inspector
  // -------------------------------------------------------------------------
  function syncCustomAndReset() {
    customSpec = sanitizeCustomSpec(customSpec);
    params.customSpec = customSpec;
    syncURLState(params, schema);
    simLoop.reset();
  }

  function renderCustomBuilder() {
    customBuilderPanel.innerHTML = '';

    const globalBox = document.createElement('div');
    globalBox.className = 'control-stack';

    globalBox.appendChild(createSliderInput({
      id: 'cust-u', label: 'Launch Speed (u)', unit: 'm/s', min: 0, max: 100, step: 0.5, precision: 1, value: customSpec.u,
      onChange: (v) => { customSpec.u = v; syncCustomAndReset(); }
    }).element);

    globalBox.appendChild(createSliderInput({
      id: 'cust-angle', label: 'Launch Angle (θ)', unit: 'deg', min: 0, max: 90, step: 0.5, precision: 1, value: customSpec.angle,
      onChange: (v) => { customSpec.angle = v; syncCustomAndReset(); }
    }).element);

    globalBox.appendChild(createSliderInput({
      id: 'cust-g', label: 'Gravity (g)', unit: 'm/s²', min: 1, max: 30, step: 0.05, precision: 2, value: customSpec.g,
      onChange: (v) => { customSpec.g = v; syncCustomAndReset(); }
    }).element);

    globalBox.appendChild(createSliderInput({
      id: 'cust-rest', label: 'Bounce Restitution (e)', unit: '', min: 0, max: 0.95, step: 0.05, precision: 2, value: customSpec.restitution,
      onChange: (v) => { customSpec.restitution = v; syncCustomAndReset(); }
    }).element);

    globalBox.appendChild(createToggle({
      id: 'cust-drag', label: 'Global Air Drag (F = k v²)', checked: customSpec.dragEnabled,
      onChange: (v) => { customSpec.dragEnabled = v; renderCustomBuilder(); syncCustomAndReset(); }
    }).element);

    if (customSpec.dragEnabled) {
      globalBox.appendChild(createSliderInput({
        id: 'cust-dragk', label: 'Drag Coeff (k)', unit: 'kg/m', min: 0, max: 0.5, step: 0.005, precision: 3, value: customSpec.dragK,
        onChange: (v) => { customSpec.dragK = v; syncCustomAndReset(); }
      }).element);
    }

    globalBox.appendChild(createSliderInput({
      id: 'cust-mass', label: 'Mass (m)', unit: 'kg', min: 0.1, max: 20, step: 0.1, precision: 2, value: customSpec.mass,
      onChange: (v) => { customSpec.mass = v; syncCustomAndReset(); }
    }).element);

    customBuilderPanel.appendChild(globalBox);

    // Contextual Inspector for Selected Element
    const selItem = getSelectedItem(selectedCustom);
    if (selItem && selectedCustom) {
      const card = document.createElement('div');
      card.className = 'custom-inspector-card';
      const titleMap = {
        launcher: 'Selected: Cannon Launcher',
        obstacle: `Selected: ${selItem.label}`,
        target: `Selected: ${selItem.label} (${selItem.kind === 'hoop' ? 'Hoop' : 'Pad'})`,
        wind: `Selected: ${selItem.label} (Wind Zone)`
      };
      card.innerHTML = `
        <div class="custom-inspector-card__head">
          <span class="custom-inspector-card__title">${titleMap[selectedCustom.type] || 'Selected Item'}</span>
        </div>
      `;

      const fields = [];
      const tType = selectedCustom.type;
      const tId = selectedCustom.id;
      const findLive = () => getSelectedItem({ type: tType, id: tId });

      fields.push({ key: 'x', label: 'Position X', unit: 'm', min: 0, max: 200, step: 0.5, prec: 1, val: selItem.x });
      fields.push({ key: 'y', label: 'Height Y', unit: 'm', min: 0, max: 60, step: 0.5, prec: 1, val: selItem.y });

      if (tType === 'obstacle' || tType === 'wind') {
        fields.push({ key: 'w', label: 'Width', unit: 'm', min: 1, max: 60, step: 0.5, prec: 1, val: selItem.w });
        fields.push({ key: 'h', label: 'Height', unit: 'm', min: 1, max: 60, step: 0.5, prec: 1, val: selItem.h });
      }
      if (tType === 'target') {
        fields.push({ key: 'r', label: 'Radius / Size', unit: 'm', min: 1, max: 10, step: 0.5, prec: 1, val: selItem.r });
      }
      if (tType === 'wind') {
        fields.push({ key: 'vx', label: 'Wind vₓ', unit: 'm/s', min: -30, max: 30, step: 0.5, prec: 1, val: selItem.vx });
        fields.push({ key: 'vy', label: 'Wind vᵧ', unit: 'm/s', min: -25, max: 25, step: 0.5, prec: 1, val: selItem.vy });
      }

      for (const f of fields) {
        card.appendChild(createSliderInput({
          id: `insp-${tId}-${f.key}`,
          label: f.label,
          unit: f.unit,
          min: f.min,
          max: f.max,
          step: f.step,
          precision: f.prec,
          value: f.val,
          onChange: (v) => {
            const live = findLive();
            if (!live) return;
            const px = live.x;
            const py = live.y;
            live[f.key] = v;
            if (tType === 'obstacle') {
              resolveObstaclePlacement(live, customSpec, px, py);
            }
            syncCustomAndReset();
          }
        }).element);
      }

      customBuilderPanel.appendChild(card);
    }
  }

  function setSimulationMode(custom) {
    isCustomMode = Boolean(custom);
    params.customMode = isCustomMode;
    canvas.classList.toggle('is-custom-mode', isCustomMode);
    btnModeStd.setAttribute('aria-pressed', String(!isCustomMode));
    btnModeCustom.setAttribute('aria-pressed', String(isCustomMode));

    customWorkbenchBar.classList.toggle('hidden', !isCustomMode);
    customBuilderPanel.classList.toggle('hidden', !isCustomMode);
    paramsContainer.classList.toggle('hidden', isCustomMode);
    launchModeSwitchEl.classList.toggle('hidden', isCustomMode);
    predictCard.classList.toggle('hidden', isCustomMode);
    compareCard.classList.toggle('hidden', isCustomMode);

    if (isCustomMode) {
      wbBtnDelete.disabled = !selectedCustom || selectedCustom.type === 'launcher';
      renderCustomBuilder();
    }
    syncURLState(params, schema);
    simLoop.reset();
  }

  btnModeStd.addEventListener('click', () => {
    setSimulationMode(false);
    triggerModeVideoDemo('standard', false);
  });
  btnModeCustom.addEventListener('click', () => {
    setSimulationMode(true);
    triggerModeVideoDemo('custom', false);
  });

  const demoSeenKey = (m) => (m === 'custom' ? 'physics-lab-proj-demo-custom-v1' : 'physics-lab-proj-demo-standard-v1');
  const videoDemo = createVideoDemoPlayer({
    layerEl: document.getElementById('video-demo-layer'),
    canvas: document.getElementById('demo-video-canvas'),
    captionEl: document.getElementById('demo-caption-bar'),
    titleEl: document.getElementById('demo-video-title'),
    modePillEl: document.getElementById('demo-mode-pill'),
    skipBtn: document.getElementById('btn-demo-skip'),
    playPauseBtn: document.getElementById('btn-demo-playpause'),
    replayBtn: document.getElementById('btn-demo-replay'),
    doneBtn: document.getElementById('btn-demo-done'),
    timelineEl: document.getElementById('demo-timeline'),
    timelineFillEl: document.getElementById('demo-timeline-fill'),
    timeLabelEl: document.getElementById('demo-time-label'),
    onComplete: ({ mode }) => {
      localStorage.setItem(demoSeenKey(mode), '1');
    }
  });

  function triggerModeVideoDemo(targetMode, force = false) {
    if (!force && localStorage.getItem(demoSeenKey(targetMode)) === '1') return;
    localStorage.setItem(demoSeenKey(targetMode), '1');
    videoDemo.start(targetMode);
  }

  document.getElementById('btn-replay-demo').addEventListener('click', () => {
    triggerModeVideoDemo(isCustomMode ? 'custom' : 'standard', true);
  });

  wbBtnWall.addEventListener('click', () => {
    const idx = customCounter.wall++;
    const x = Math.min(180, customSpec.launcher.x + 18 + (idx % 4) * 14);
    const id = `W${Date.now().toString(36)}${idx}`;
    const wallObj = { id, label: `Wall ${idx}`, x, y: 0, w: 3, h: 14 };
    customSpec.obstacles.push(wallObj);
    resolveObstaclePlacement(wallObj, customSpec, x, 0);
    selectedCustom = { type: 'obstacle', id };
    wbBtnDelete.disabled = false;
    syncCustomAndReset();
    renderCustomBuilder();
    showToast(`Added Wall ${idx}`);
  });

  wbBtnHoop.addEventListener('click', () => {
    const idx = customCounter.hoop++;
    const x = Math.min(200, customSpec.launcher.x + 24 + (idx % 4) * 12);
    const id = `H${Date.now().toString(36)}${idx}`;
    customSpec.targets.push({ id, kind: 'hoop', label: `Hoop ${idx}`, x, y: 18, r: 3.0 });
    selectedCustom = { type: 'target', id };
    wbBtnDelete.disabled = false;
    syncCustomAndReset();
    renderCustomBuilder();
    showToast(`Added Hoop ${idx}`);
  });

  wbBtnPad.addEventListener('click', () => {
    const idx = customCounter.pad++;
    const x = Math.min(200, customSpec.launcher.x + 40 + (idx % 4) * 10);
    const id = `T${Date.now().toString(36)}${idx}`;
    customSpec.targets.push({ id, kind: 'pad', label: `Pad ${idx}`, x, y: 0, r: 2.5 });
    selectedCustom = { type: 'target', id };
    wbBtnDelete.disabled = false;
    syncCustomAndReset();
    renderCustomBuilder();
    showToast(`Added Target Pad ${idx}`);
  });

  wbBtnWind.addEventListener('click', () => {
    const idx = customCounter.wind++;
    const x = Math.min(180, customSpec.launcher.x + 12 + (idx % 3) * 15);
    const id = `Z${Date.now().toString(36)}${idx}`;
    customSpec.winds.push({ id, label: `Wind ${idx}`, x, y: 6, w: 18, h: 20, vx: -6, vy: 0, k: 0.04 });
    selectedCustom = { type: 'wind', id };
    wbBtnDelete.disabled = false;
    syncCustomAndReset();
    renderCustomBuilder();
    showToast(`Added Wind Zone ${idx}`);
  });

  wbBtnDelete.addEventListener('click', () => {
    if (!selectedCustom || selectedCustom.type === 'launcher') return;
    if (selectedCustom.type === 'obstacle') {
      customSpec.obstacles = customSpec.obstacles.filter((o) => o.id !== selectedCustom.id);
    } else if (selectedCustom.type === 'target') {
      customSpec.targets = customSpec.targets.filter((t) => t.id !== selectedCustom.id);
    } else if (selectedCustom.type === 'wind') {
      customSpec.winds = customSpec.winds.filter((z) => z.id !== selectedCustom.id);
    }
    selectedCustom = { type: 'launcher', id: 'launcher' };
    wbBtnDelete.disabled = true;
    syncCustomAndReset();
    renderCustomBuilder();
    showToast('Element removed');
  });

  wbBtnClear.addEventListener('click', () => {
    customSpec.obstacles = [];
    customSpec.targets = [];
    customSpec.winds = [];
    selectedCustom = { type: 'launcher', id: 'launcher' };
    wbBtnDelete.disabled = true;
    syncCustomAndReset();
    renderCustomBuilder();
    showToast('Cleared custom obstacles, targets, and wind zones');
  });

  // Transport Events
  btnPlay.addEventListener('click', () => {
    const ended = isCustomMode ? customState.stopped : state.landed;
    if (ended) simLoop.reset();
    simLoop.toggle();
  });
  btnReset.addEventListener('click', () => simLoop.reset());
  document.getElementById('btn-clear-canvas').addEventListener('click', () => {
    smartboardInk.clear();
    if (isCustomMode) {
      customSpec.obstacles = [];
      customSpec.targets = [];
      customSpec.winds = [];
      selectedCustom = { type: 'launcher', id: 'launcher' };
      wbBtnDelete.disabled = true;
      syncCustomAndReset();
      renderCustomBuilder();
      showToast('Cleared ink, trails, obstacles, targets, and wind zones');
    } else {
      simLoop.reset();
      showToast('Cleared trajectory trails & ink');
    }
  });
  btnStep.addEventListener('click', () => simLoop.stepFrame());
  speedRange.addEventListener('input', () => {
    const s = parseFloat(speedRange.value) || 1;
    speedValue.textContent = `${s.toFixed(1)}×`;
    simLoop.setSpeed(s);
  });

  // Collapsibles
  function wireCollapse(btnId, bodyId) {
    const b = document.getElementById(btnId);
    const body = document.getElementById(bodyId);
    b.addEventListener('click', () => {
      const hidden = body.classList.toggle('hidden');
      b.textContent = hidden ? 'Expand' : 'Collapse';
      b.setAttribute('aria-expanded', String(!hidden));
    });
  }
  wireCollapse('btn-collapse-graphs', 'graphs-body');
  wireCollapse('btn-collapse-predict', 'predict-body');

  // Share, Projector, Screenshot, Record, Theme
  document.getElementById('btn-share').addEventListener('click', async () => {
    const { url, copied } = await copyShareURL(params, schema);
    showToast(copied ? 'Shareable simulation link copied!' : `URL updated: ${url}`);
  });

  const projector = initProjectorMode({
    toggleBtns: [document.getElementById('btn-projector'), document.getElementById('btn-projector-exit')],
    onToggle: () => {
      refreshThemeCache();
      setTimeout(renderAll, 50);
    }
  });

  const smartboardInk = initSmartboardInk({
    stageEl: canvas.parentElement,
    toggleBtns: [document.getElementById('btn-annotate')],
    clearBtns: [document.getElementById('btn-ink-clear')],
    colorBtn: document.getElementById('btn-ink-color'),
    onStateChange: (on) => {
      showToast(on ? 'Smartboard Pen active — draw directly over stage' : 'Smartboard Pen off');
    }
  });

  document.getElementById('btn-screenshot').addEventListener('click', () => {
    const ok = captureCanvasPNG(canvas, 'projectile-motion.png', {
      backgroundColor: cachedTheme.bgCanvas,
      overlayCanvas: smartboardInk.hasInk() ? smartboardInk.getCanvas() : null
    });
    showToast(ok ? 'PNG screenshot saved!' : 'Screenshot failed.');
  });

  const btnRecord = document.getElementById('btn-record');
  const recorder = createCanvasRecorder(canvas, {
    filename: 'projectile-motion.webm',
    onStateChange: (rec) => {
      btnRecord.textContent = rec ? 'Stop Rec' : 'Record';
      btnRecord.classList.toggle('btn--recording', rec);
    },
    onError: (msg) => showToast(msg)
  });
  btnRecord.addEventListener('click', () => recorder.toggle());

  const btnTheme = document.getElementById('btn-theme');
  const savedTheme = localStorage.getItem('physics-sim-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    document.documentElement.setAttribute('data-theme', savedTheme);
  }
  btnTheme.addEventListener('click', () => {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const cur = document.documentElement.getAttribute('data-theme') || (prefersDark ? 'dark' : 'light');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('physics-sim-theme', next);
    refreshThemeCache();
    renderAll();
  });

  // Tabs & Problems Tab
  const tabSim = document.getElementById('tab-sim');
  const tabProblems = document.getElementById('tab-problems');
  const panelSim = document.getElementById('panel-sim');
  const panelProblems = document.getElementById('panel-problems');
  const problemsListEl = document.getElementById('problems-list');
  const problemBanner = document.getElementById('problem-active-banner');
  const problemBannerText = document.getElementById('problem-active-text');

  function switchTab(target) {
    const isSim = target === 'sim';
    tabSim.setAttribute('aria-selected', String(isSim));
    tabProblems.setAttribute('aria-selected', String(!isSim));
    panelSim.classList.toggle('hidden', !isSim);
    panelProblems.classList.toggle('hidden', isSim);
    if (isSim) {
      setTimeout(() => {
        for (const gr of allGraphs) gr.resize();
        renderAll();
      }, 30);
    }
  }
  tabSim.addEventListener('click', () => switchTab('sim'));
  tabProblems.addEventListener('click', () => switchTab('problems'));
  document.getElementById('btn-back-to-problems').addEventListener('click', () => switchTab('problems'));

  function renderProblemsTab() {
    problemsListEl.innerHTML = '';
    for (const prob of problems) {
      const card = document.createElement('article');
      card.className = 'card problem-card';

      const levelClass =
        prob.level === 'Foundation'
          ? 'badge--foundation'
          : prob.level === 'Core'
            ? 'badge--core'
            : 'badge--advanced';

      const head = document.createElement('div');
      head.className = 'problem-card__head';
      head.innerHTML = `
        <h2 class="card__title">${prob.title}</h2>
        <span class="badge ${levelClass}">${prob.level}</span>
      `;
      card.appendChild(head);

      const qP = document.createElement('p');
      qP.style.marginBottom = '0';
      qP.textContent = prob.question;
      card.appendChild(qP);

      const inputsRow = document.createElement('div');
      inputsRow.className = 'problem-inputs';
      const inputMap = {};

      for (const inpDef of prob.inputs) {
        const grp = document.createElement('div');
        grp.className = 'problem-input-group';
        const inputId = `${prob.id}-${inpDef.key}`;
        const lbl = document.createElement('label');
        lbl.htmlFor = inputId;
        lbl.textContent = `${inpDef.label} (${inpDef.unit})`;

        const inp = document.createElement('input');
        inp.type = 'number';
        inp.step = 'any';
        inp.id = inputId;
        inp.placeholder = `Enter ${inpDef.unit}`;
        inputMap[inpDef.key] = inp;

        grp.append(lbl, inp);
        inputsRow.appendChild(grp);
      }
      card.appendChild(inputsRow);

      const feedbackEl = document.createElement('div');
      feedbackEl.className = 'problem-feedback hidden';

      const hintEl = document.createElement('div');
      hintEl.className = 'problem-reveal hidden';
      hintEl.innerHTML = `<strong>Hint:</strong> ${prob.hint}`;

      const solEl = document.createElement('div');
      solEl.className = 'problem-reveal hidden';
      solEl.innerHTML = prob.solutionHtml;

      const actions = document.createElement('div');
      actions.className = 'problem-actions';

      const btnCheck = document.createElement('button');
      btnCheck.type = 'button';
      btnCheck.className = 'btn btn--primary';
      btnCheck.textContent = 'Check Answer';
      btnCheck.addEventListener('click', () => {
        const parts = [];
        let allCorrect = true;
        let anyMissing = false;
        for (const inpDef of prob.inputs) {
          const val = parseFloat(inputMap[inpDef.key].value);
          if (!Number.isFinite(val)) {
            anyMissing = true;
            allCorrect = false;
            continue;
          }
          const ok = Math.abs(val - inpDef.answer) <= inpDef.tolerance;
          if (!ok) allCorrect = false;
          parts.push(`${inpDef.label}: ${ok ? '✓ Correct' : `✗ Expected ≈ ${inpDef.answer} ${inpDef.unit}`}`);
        }
        feedbackEl.classList.remove('hidden', 'problem-feedback--ok', 'problem-feedback--bad');
        if (anyMissing && parts.length === 0) {
          feedbackEl.classList.add('problem-feedback--bad');
          feedbackEl.textContent = 'Please enter your numerical answer(s) first.';
        } else {
          feedbackEl.classList.add(allCorrect ? 'problem-feedback--ok' : 'problem-feedback--bad');
          feedbackEl.textContent = (anyMissing ? 'Incomplete — ' : '') + parts.join(' | ');
        }
      });

      const btnHint = document.createElement('button');
      btnHint.type = 'button';
      btnHint.className = 'btn';
      btnHint.textContent = 'Show Hint';
      btnHint.addEventListener('click', () => {
        const hidden = hintEl.classList.toggle('hidden');
        btnHint.textContent = hidden ? 'Show Hint' : 'Hide Hint';
      });

      const btnSol = document.createElement('button');
      btnSol.type = 'button';
      btnSol.className = 'btn';
      btnSol.textContent = 'Show Worked Solution';
      btnSol.addEventListener('click', () => {
        const hidden = solEl.classList.toggle('hidden');
        btnSol.textContent = hidden ? 'Show Worked Solution' : 'Hide Worked Solution';
      });

      const btnSetup = document.createElement('button');
      btnSetup.type = 'button';
      btnSetup.className = 'btn btn--ghost';
      btnSetup.textContent = 'Set up in simulation';
      btnSetup.addEventListener('click', () => {
        if (isCustomMode) setSimulationMode(false);
        applyParamsAndReset(prob.setupParams, { compare: false });
        problemBannerText.textContent = `Loaded ${prob.title} — Press Launch to verify numerically!`;
        problemBanner.classList.remove('hidden');
        switchTab('sim');
        window.scrollTo({ top: 0, behavior: 'auto' });
        showToast(`Loaded ${prob.title}`);
      });

      actions.append(btnCheck, btnHint, btnSol, btnSetup);
      card.append(actions, feedbackEl, hintEl, solEl);
      problemsListEl.appendChild(card);
    }
  }
  renderProblemsTab();

  // Keyboard Shortcuts
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (videoDemo.isActive()) {
      if (e.code === 'Escape') {
        e.preventDefault();
        videoDemo.stop(false);
      }
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      const ended = isCustomMode ? customState.stopped : state.landed;
      if (ended) simLoop.reset();
      simLoop.toggle();
    } else if (e.key === 'r' || e.key === 'R') {
      simLoop.reset();
    } else if (e.code === 'ArrowRight') {
      e.preventDefault();
      simLoop.stepFrame();
    } else if (e.key === 'p' || e.key === 'P') {
      projector.toggle();
    } else if (e.key === 'd' || e.key === 'D') {
      smartboardInk.toggle();
    }
  });

  // Expose console & test helpers matching Atwood convention
  window.runEnergyConservationTest = runEnergyConservationTest;
  window.runCustomEnergyConservationTest = runCustomEnergyConservationTest;

  // Initial render / mode initialization
  if (isCustomMode) {
    setSimulationMode(true);
  } else {
    pushLiveSamples();
    renderFormulaPanel();
    updateLaunchModeUI();
    renderAll();
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountSimulation);
  } else {
    mountSimulation();
  }
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('../../../../sw.js').catch(() => {});
}
