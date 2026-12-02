/**
 * collisions-1d.js — 1D Collisions Physics Engine, Canvas Renderer & Interactive Controller
 *
 * Implements:
 *   - Exact event-based 1D elastic, partial, and perfectly inelastic collisions (zero tunnelling/overlap)
 *   - Optional kinetic friction on the track with exact zero-crossing snap (zero jitter)
 *   - Optional left/right walls with independent restitution e_wall (multi-bounce support)
 *   - Optional Spring Bumper mode (RK4 integration via /shared/js/integrator.js) with live max compression
 *   - Centre-of-Mass (CM) frame toggle, Before-and-After ghost snapshot, squash animation, impact flash
 *   - Shared Before/After Momentum & Kinetic Energy Bar Chart (/shared/js/barChart.js)
 *   - 5 live graphs (/shared/js/graph.js), 7 presets, Predict Mode, Compare Mode, Formulas, 3 Problems
 */

import { DEFAULT_FIXED_DT, createRK4Workspace, rk4Step, createFixedStepper } from '../../../../shared/js/integrator.js';
import { createSimLoop } from '../../../../shared/js/simLoop.js';
import { createLiveGraph } from '../../../../shared/js/graph.js';
import { createComparisonBarChart } from '../../../../shared/js/barChart.js';
import { scaleVectorLength, drawVector, createVectorLabeler, isDebugLabels } from '../../../../shared/js/vectors.js';
import { createSliderInput, createToggle, createSelect } from '../../../../shared/js/controls.js';
import { decodeStateFromURL, syncURLState, copyShareURL } from '../../../../shared/js/urlState.js';
import { initProjectorMode } from '../../../../shared/js/projector.js';
import { captureCanvasPNG, createCanvasRecorder } from '../../../../shared/js/recorder.js';
import { initSmartboardInk } from '../../../../shared/js/smartboard.js';
import { formatNumber, formatWithUnit, formatSigned, formatTime } from '../../../../shared/js/format.js';
import { drawLabBackdrop, drawBrushedMetalRect, createParticleSystem } from '../../../../shared/js/labStudio.js';
import {
  CUSTOM_SHAPES,
  CUSTOM_COLORS,
  CUSTOM_TEMPLATES,
  MAX_CUSTOM_BLOCKS,
  defaultCustomSpec,
  cloneCustomSpec,
  sanitizeCustomSpec,
  createCustomState,
  resetCustomState,
  stepCustom,
  getCustomMetrics,
  hitTestCustomTrack,
  drawCustomScene,
  getCustomFormulaHTML
} from './customCollisions.js';
import { createVideoDemoPlayer } from './demoPlayer.js';

const G_ACCEL = 9.8;
export const WALL_LEFT = -11.0;
export const WALL_RIGHT = 11.0;
const SPRING_LEN0 = 0.65;

export const COLLISION_COLORS = {
  block1: '#2563eb',     // Blue
  block2: '#ea580c',     // Orange
  cm: '#7c3aed',         // Purple
  impulse: '#dc2626',    // Red
  momentum: '#0d9488',   // Teal
  total: '#16a34a'       // Green
};

export function blockHalfWidth(mass) {
  return 0.36 + 0.14 * Math.cbrt(Math.max(0.1, mass));
}

export function blockHeight(mass) {
  return 0.68 + 0.24 * Math.cbrt(Math.max(0.1, mass));
}

export function defineParams() {
  return {
    m1: { type: 'number', min: 0.1, max: 20, step: 0.1, default: 2, precision: 2 },
    m2: { type: 'number', min: 0.1, max: 20, step: 0.1, default: 4, precision: 2 },
    u1: { type: 'number', min: -15, max: 15, step: 0.2, default: 6, precision: 2 },
    u2: { type: 'number', min: -15, max: 15, step: 0.2, default: 0, precision: 2 },
    e: { type: 'number', min: 0, max: 1, step: 0.01, default: 1, precision: 2 },
    gap: { type: 'number', min: 1, max: 10, step: 0.2, default: 4, precision: 1 },
    mu: { type: 'number', min: 0, max: 0.5, step: 0.01, default: 0, precision: 2 },
    leftWall: { type: 'boolean', default: false },
    rightWall: { type: 'boolean', default: false },
    eWall: { type: 'number', min: 0, max: 1, step: 0.05, default: 1, precision: 2 },
    springBumper: { type: 'boolean', default: false },
    springK: { type: 'number', min: 20, max: 500, step: 5, default: 90, precision: 0 },
    showVel: { type: 'boolean', default: true },
    showMom: { type: 'boolean', default: false },
    showCM: { type: 'boolean', default: true },
    showImpulse: { type: 'boolean', default: false },
    showLabels: { type: 'boolean', default: true },
    beforeAfterGhost: { type: 'boolean', default: false },
    cmFrame: { type: 'boolean', default: false },
    soundEnabled: { type: 'boolean', default: false },
    customMode: { type: 'boolean', default: false },
    customSpec: { type: 'json', default: null }
  };
}

let audioCtx = null;
function playCollisionSound(relSpeed) {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) return;
    if (!audioCtx) audioCtx = new AudioCtor();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});

    const now = audioCtx.currentTime;
    const gain = audioCtx.createGain();
    const amp = Math.min(0.32, 0.04 + Math.min(18, Math.abs(relSpeed)) * 0.015);
    gain.gain.setValueAtTime(amp, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    const osc = audioCtx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340 + Math.min(260, Math.abs(relSpeed) * 14), now);
    osc.frequency.exponentialRampToValueAtTime(95, now + 0.08);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  } catch {
    // Ignore Web Audio errors in restricted environments
  }
}

export const presets = [
  {
    id: 'equal-elastic-swap',
    label: 'Equal masses elastic (velocities swap)',
    params: { m1: 4, m2: 4, u1: 6, u2: -2, e: 1, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false }
  },
  {
    id: 'heavy-hits-light',
    label: 'Heavy hits light',
    params: { m1: 12, m2: 2, u1: 5, u2: 0, e: 1, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false }
  },
  {
    id: 'light-hits-heavy',
    label: 'Light hits heavy (bounces back)',
    params: { m1: 1, m2: 10, u1: 8, u2: 0, e: 1, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false }
  },
  {
    id: 'perfectly-inelastic',
    label: 'Perfectly inelastic (stick together)',
    params: { m1: 3, m2: 5, u1: 8, u2: -2, e: 0, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false }
  },
  {
    id: 'equal-opposite-stop',
    label: 'Equal and opposite momenta (both stop)',
    params: { m1: 2, m2: 4, u1: 6, u2: -3, e: 0, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false }
  },
  {
    id: 'newtons-cradle',
    label: "Newton's cradle style, 1 into 1",
    params: { m1: 2, m2: 2, u1: 6, u2: 0, e: 1, gap: 3, mu: 0, leftWall: false, rightWall: false, springBumper: false }
  },
  {
    id: 'block-wall-bounce',
    label: 'Block-wall bouncing',
    params: { m1: 0.5, m2: 12, u1: 0, u2: -6, e: 1, gap: 2, mu: 0, leftWall: true, rightWall: false, eWall: 1, springBumper: false }
  }
];

export const problems = [
  {
    id: 'col-prob-1',
    level: 'Foundation',
    title: 'Problem 1: Elastic Collision of 2 kg and 4 kg',
    question:
      'A 2 kg block moving at 6 m/s hits a 4 kg block at rest in a perfectly elastic collision (e = 1). Find the velocity of each block after the collision.',
    setupParams: { m1: 2, m2: 4, u1: 6, u2: 0, e: 1, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false },
    inputs: [
      { key: 'v1', label: "Final velocity v₁'", unit: 'm/s', answer: -2.0, tolerance: 0.08 },
      { key: 'v2', label: "Final velocity v₂'", unit: 'm/s', answer: 4.0, tolerance: 0.08 }
    ],
    hint:
      'Use v₁\' = ((m₁ − e m₂)u₁ + (1 + e)m₂ u₂)/(m₁ + m₂) and v₂\' = ((m₂ − e m₁)u₂ + (1 + e)m₁ u₁)/(m₁ + m₂) with e = 1 and u₂ = 0.',
    solutionHtml: `
      <p><strong>Apply the 1D elastic collision formulas (e = 1, u₂ = 0):</strong></p>
      <p class="mono">v₁' = (2 − 4) × 6 / (2 + 4) = −12 / 6 = <strong>−2.00 m/s</strong></p>
      <p class="mono">v₂' = (2 × 2 × 6) / (2 + 4) = 24 / 6 = <strong>4.00 m/s</strong></p>
      <p class="mono">Check momentum: 2(6) = 12 kg·m/s; after: 2(−2) + 4(4) = 12 kg·m/s.</p>
    `
  },
  {
    id: 'col-prob-2',
    level: 'Core',
    title: 'Problem 2: Perfectly Inelastic Head-On Collision',
    question:
      'A 3 kg block moving at 8 m/s collides head-on with a 5 kg block moving at −2 m/s and they stick together (e = 0). Find their common final velocity and the kinetic energy lost.',
    setupParams: { m1: 3, m2: 5, u1: 8, u2: -2, e: 0, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false },
    inputs: [
      { key: 'vc', label: 'Common velocity v', unit: 'm/s', answer: 1.75, tolerance: 0.05 },
      { key: 'loss', label: 'Kinetic energy lost', unit: 'J', answer: 93.75, tolerance: 0.5 }
    ],
    hint:
      'Conserve momentum for common velocity: v = (m₁u₁ + m₂u₂)/(m₁ + m₂). Then compute ΔKE = KE_before − KE_after.',
    solutionHtml: `
      <p><strong>1. Common velocity after sticking:</strong></p>
      <p class="mono">v = (3×8 + 5×(−2)) / (3 + 5) = (24 − 10) / 8 = 14 / 8 = <strong>1.75 m/s</strong></p>
      <p><strong>2. Kinetic energy before vs after:</strong></p>
      <p class="mono">KE_before = ½(3)(8²) + ½(5)(−2)² = 96 + 10 = 106.00 J</p>
      <p class="mono">KE_after = ½(3 + 5)(1.75)² = 4 × 3.0625 = 12.25 J</p>
      <p class="mono">ΔKE_lost = 106.00 − 12.25 = <strong>93.75 J</strong></p>
    `
  },
  {
    id: 'col-prob-3',
    level: 'Advanced',
    title: 'Problem 3: Partial Restitution & Energy Loss Fraction',
    question:
      'A 1 kg block at 10 m/s hits a 3 kg block at rest with coefficient of restitution e = 0.6. Find the final velocities v₁\' and v₂\', the kinetic energy lost (J), and the percentage of kinetic energy lost (%).',
    setupParams: { m1: 1, m2: 3, u1: 10, u2: 0, e: 0.6, gap: 4, mu: 0, leftWall: false, rightWall: false, springBumper: false },
    inputs: [
      { key: 'v1', label: "Final velocity v₁'", unit: 'm/s', answer: -2.0, tolerance: 0.08 },
      { key: 'v2', label: "Final velocity v₂'", unit: 'm/s', answer: 4.0, tolerance: 0.08 },
      { key: 'lossJ', label: 'Energy lost', unit: 'J', answer: 24.0, tolerance: 0.5 },
      { key: 'lossPct', label: 'Percent KE lost', unit: '%', answer: 48.0, tolerance: 0.5 }
    ],
    hint:
      'Use the general restitution formulas for v₁\' and v₂\' with e = 0.6, or ΔKE = ½ [m₁m₂/(m₁+m₂)] (u₁ − u₂)² (1 − e²).',
    solutionHtml: `
      <p><strong>1. Final velocities (m₁ = 1, m₂ = 3, u₁ = 10, u₂ = 0, e = 0.6):</strong></p>
      <p class="mono">v₁' = (1 − 0.6×3)×10 / 4 = −8 / 4 = <strong>−2.00 m/s</strong></p>
      <p class="mono">v₂' = (1 + 0.6)×1×10 / 4 = 16 / 4 = <strong>4.00 m/s</strong></p>
      <p><strong>2. Energy lost &amp; percentage:</strong></p>
      <p class="mono">KE_before = ½(1)(10²) = 50.00 J</p>
      <p class="mono">KE_after = ½(1)(−2)² + ½(3)(4²) = 2 + 24 = 26.00 J</p>
      <p class="mono">ΔKE = 50 − 26 = <strong>24.00 J</strong> &nbsp;|&nbsp; Fraction = 24 / 50 = <strong>48.0%</strong></p>
    `
  }
];

/**
 * Closed-form single block-block collision analytic prediction.
 */
export function computeAnalytic(params) {
  const { m1, m2, u1, u2, e } = params;
  const sumM = m1 + m2;
  const v1 = ((m1 - e * m2) * u1 + (1 + e) * m2 * u2) / sumM;
  const v2 = ((m2 - e * m1) * u2 + (1 + e) * m1 * u1) / sumM;

  const p1Before = m1 * u1;
  const p2Before = m2 * u2;
  const pTotBefore = p1Before + p2Before;
  const vCM = pTotBefore / sumM;

  const ke1Before = 0.5 * m1 * u1 * u1;
  const ke2Before = 0.5 * m2 * u2 * u2;
  const keTotBefore = ke1Before + ke2Before;

  const ke1After = 0.5 * m1 * v1 * v1;
  const ke2After = 0.5 * m2 * v2 * v2;
  const keTotAfter = ke1After + ke2After;
  const keLost = Math.max(0, keTotBefore - keTotAfter);
  const keLostPct = keTotBefore > 1e-9 ? (keLost / keTotBefore) * 100 : 0;

  const J1 = m1 * (v1 - u1);
  const J2 = m2 * (v2 - u2);
  const willCollide = u1 > u2 + 1e-9;
  const muRed = (m1 * m2) / sumM;
  const maxSpringComp = params.springK > 0 ? Math.abs(u1 - u2) * Math.sqrt(muRed / params.springK) : 0;

  return {
    v1,
    v2,
    p1Before,
    p2Before,
    pTotBefore,
    vCM,
    ke1Before,
    ke2Before,
    keTotBefore,
    ke1After,
    ke2After,
    keTotAfter,
    keLost,
    keLostPct,
    J1,
    J2,
    willCollide,
    maxSpringComp
  };
}

export function createState(params) {
  const state = {
    t: 0,
    x1: 0,
    x2: 0,
    v1: 0,
    v2: 0,
    hw1: blockHalfWidth(params.m1),
    hw2: blockHalfWidth(params.m2),
    stuck: false,
    stopped: false,
    stopReason: '',
    collisionCount: 0,
    wallHitCount: 0,
    collisionLossJ: 0,
    frictionLossJ: 0,
    springPE: 0,
    springDelta: 0,
    maxCompression: 0,
    maxCompVel: null,
    impactFlash: 0,
    squash1: 0,
    squash2: 0,
    wheel1Angle: 0,
    wheel2Angle: 0,
    hitLayout: null,
    lastImpactX: 0,
    lastImpulse1: 0,
    lastImpulse2: 0,
    impulseTimer: 0,
    lastCollision: null, // { t, x, u1, u2, v1, v2, J1, J2, keLost }
    beforeFirstSnapshot: null, // { x1, x2, u1, u2, p1, p2, pTot, ke1, ke2, keTot }
    initialSnapshot: null,
    rk4ws: createRK4Workspace(5),
    y: new Float64Array(5),
    graphBuf: new Float64Array(4)
  };
  return resetState(state, params);
}

export function resetState(state, params) {
  const hw1 = blockHalfWidth(params.m1);
  const hw2 = blockHalfWidth(params.m2);
  const x1 = -params.gap * 0.5 - hw1;
  const x2 = params.gap * 0.5 + hw2;

  state.t = 0;
  state.x1 = x1;
  state.x2 = x2;
  state.v1 = params.u1;
  state.v2 = params.u2;
  state.hw1 = hw1;
  state.hw2 = hw2;
  state.stuck = false;
  state.stopped = false;
  state.stopReason = '';
  state.collisionCount = 0;
  state.wallHitCount = 0;
  state.collisionLossJ = 0;
  state.frictionLossJ = 0;
  state.springPE = 0;
  state.springDelta = 0;
  state.maxCompression = 0;
  state.maxCompVel = null;
  state.impactFlash = 0;
  state.squash1 = 0;
  state.squash2 = 0;
  state.wheel1Angle = 0;
  state.wheel2Angle = 0;
  state.lastImpactX = 0;
  state.lastImpulse1 = 0;
  state.lastImpulse2 = 0;
  state.impulseTimer = 0;
  state.lastCollision = null;

  const p1 = params.m1 * params.u1;
  const p2 = params.m2 * params.u2;
  const ke1 = 0.5 * params.m1 * params.u1 * params.u1;
  const ke2 = 0.5 * params.m2 * params.u2 * params.u2;
  const snap = {
    x1,
    x2,
    u1: params.u1,
    u2: params.u2,
    p1,
    p2,
    pTot: p1 + p2,
    ke1,
    ke2,
    keTot: ke1 + ke2
  };
  state.initialSnapshot = snap;
  state.beforeFirstSnapshot = { ...snap };

  state.y[0] = x1;
  state.y[1] = params.u1;
  state.y[2] = x2;
  state.y[3] = params.u2;
  state.y[4] = 0;
  return state;
}

function solveSmallestPositiveQuad(a, b, c) {
  if (Math.abs(a) < 1e-13) {
    if (Math.abs(b) < 1e-13) return Infinity;
    const t = -c / b;
    return t >= -1e-12 ? Math.max(0, t) : Infinity;
  }
  const disc = b * b - 4 * a * c;
  if (disc < 0) return Infinity;
  const sq = Math.sqrt(disc);
  const t1 = (-b - sq) / (2 * a);
  const t2 = (-b + sq) / (2 * a);
  let best = Infinity;
  if (t1 >= -1e-12 && t1 < best) best = Math.max(0, t1);
  if (t2 >= -1e-12 && t2 < best) best = Math.max(0, t2);
  return best;
}

function applyBlockBlockImpact(state, params) {
  const m1 = params.m1;
  const m2 = params.m2;
  const e = params.e;
  const u1 = state.v1;
  const u2 = state.v2;
  const sumM = m1 + m2;

  // Enforce exact surface contact with zero overlap
  const mid = 0.5 * (state.x1 + state.hw1 + (state.x2 - state.hw2));
  state.x1 = mid - state.hw1;
  state.x2 = mid + state.hw2;

  const v1New = ((m1 - e * m2) * u1 + (1 + e) * m2 * u2) / sumM;
  const v2New = ((m2 - e * m1) * u2 + (1 + e) * m1 * u1) / sumM;

  const keBefore = 0.5 * m1 * u1 * u1 + 0.5 * m2 * u2 * u2;
  const keAfter = 0.5 * m1 * v1New * v1New + 0.5 * m2 * v2New * v2New;
  const keLost = Math.max(0, keBefore - keAfter);

  const J1 = m1 * (v1New - u1);
  const J2 = m2 * (v2New - u2);

  if (state.collisionCount === 0 && state.wallHitCount === 0) {
    state.beforeFirstSnapshot = {
      x1: state.x1,
      x2: state.x2,
      u1,
      u2,
      p1: m1 * u1,
      p2: m2 * u2,
      pTot: m1 * u1 + m2 * u2,
      ke1: 0.5 * m1 * u1 * u1,
      ke2: 0.5 * m2 * u2 * u2,
      keTot: keBefore
    };
  }

  state.v1 = v1New;
  state.v2 = v2New;
  if (e === 0) {
    state.stuck = true;
    state.v1 = v1New;
    state.v2 = v1New;
  }

  state.collisionCount += 1;
  state.collisionLossJ += keLost;
  state.lastImpactX = mid;
  state.lastImpulse1 = J1;
  state.lastImpulse2 = J2;
  state.impulseTimer = 0.85;
  state.impactFlash = 1.0;

  const relSpeed = Math.abs(u1 - u2);
  const squashAmp = Math.min(0.28, relSpeed * 0.016);
  state.squash1 = squashAmp;
  state.squash2 = squashAmp;

  state.lastCollision = {
    t: state.t,
    x: mid,
    u1,
    u2,
    v1: state.v1,
    v2: state.v2,
    J1,
    J2,
    keLost
  };
}

function stepSpringBumper(state, dt, params, checkStops) {
  const m1 = params.m1;
  const m2 = params.m2;
  const k = params.springK;
  const e = params.e;
  const mu = params.mu;
  const muRed = (m1 * m2) / (m1 + m2);
  const zeta =
    e >= 0.9999
      ? 0
      : (() => {
          const lnE = Math.log(Math.max(0.02, e));
          return -lnE / Math.sqrt(Math.PI * Math.PI + lnE * lnE);
        })();
  const dampC = 2 * zeta * Math.sqrt(k * muRed);

  state.y[0] = state.x1;
  state.y[1] = state.v1;
  state.y[2] = state.x2;
  state.y[3] = state.v2;
  state.y[4] = state.frictionLossJ;

  const prevRelV = state.v1 - state.v2;
  const prevDelta = Math.max(0, SPRING_LEN0 - ((state.x2 - state.hw2) - (state.x1 + state.hw1)));

  const deriv = (y, _t, out) => {
    const x1 = y[0];
    const v1 = y[1];
    const x2 = y[2];
    const v2 = y[3];

    const dist = (x2 - state.hw2) - (x1 + state.hw1);
    const delta = Math.max(0, SPRING_LEN0 - dist);
    let fSpring = 0;
    let dampPower = 0;
    if (delta > 0) {
      const relV = v1 - v2; // > 0 when compressing
      fSpring = Math.max(0, k * delta + dampC * relV);
      dampPower = Math.max(0, (fSpring - k * delta) * relV);
    }

    const fric1 = mu > 0 && Math.abs(v1) > 1e-6 ? -Math.sign(v1) * mu * m1 * G_ACCEL : 0;
    const fric2 = mu > 0 && Math.abs(v2) > 1e-6 ? -Math.sign(v2) * mu * m2 * G_ACCEL : 0;

    out[0] = v1;
    out[1] = (-fSpring + fric1) / m1;
    out[2] = v2;
    out[3] = (fSpring + fric2) / m2;
    out[4] = Math.abs(fric1 * v1) + Math.abs(fric2 * v2) + dampPower;
  };

  rk4Step(state.y, state.t, dt, deriv, state.rk4ws);
  state.t += dt;

  // Clean zero-crossing friction snap when not compressed
  if (mu > 0) {
    if (state.v1 * state.y[1] < 0 && Math.abs(state.v1) < mu * G_ACCEL * dt * 2) state.y[1] = 0;
    if (state.v2 * state.y[3] < 0 && Math.abs(state.v2) < mu * G_ACCEL * dt * 2) state.y[3] = 0;
  }

  const dx1 = state.y[0] - state.x1;
  const dx2 = state.y[2] - state.x2;
  state.x1 = state.y[0];
  state.v1 = state.y[1];
  state.x2 = state.y[2];
  state.v2 = state.y[3];
  state.frictionLossJ = state.y[4];
  state.wheel1Angle += dx1 / 0.14;
  state.wheel2Angle += dx2 / 0.14;

  // Hard core safety guard if spring bottoms out (delta >= SPRING_LEN0)
  const distNow = (state.x2 - state.hw2) - (state.x1 + state.hw1);
  if (distNow <= 0 && state.v1 > state.v2) {
    applyBlockBlockImpact(state, params);
  }

  // Wall checks in spring mode
  if (params.leftWall && state.x1 - state.hw1 <= WALL_LEFT && state.v1 < 0) {
    state.x1 = WALL_LEFT + state.hw1;
    const u = state.v1;
    state.v1 = -params.eWall * u;
    state.wallHitCount += 1;
    state.collisionCount += 1;
    state.lastImpactX = WALL_LEFT;
    state.impactFlash = 1.0;
    state.lastImpulse1 = m1 * (state.v1 - u);
    state.impulseTimer = 0.85;
  }
  if (params.rightWall && state.x2 + state.hw2 >= WALL_RIGHT && state.v2 > 0) {
    state.x2 = WALL_RIGHT - state.hw2;
    const u = state.v2;
    state.v2 = -params.eWall * u;
    state.wallHitCount += 1;
    state.collisionCount += 1;
    state.lastImpactX = WALL_RIGHT;
    state.impactFlash = 1.0;
    state.lastImpulse2 = m2 * (state.v2 - u);
    state.impulseTimer = 0.85;
  }

  const finalDist = (state.x2 - state.hw2) - (state.x1 + state.hw1);
  const delta = Math.max(0, SPRING_LEN0 - finalDist);
  state.springDelta = delta;
  state.springPE = 0.5 * k * delta * delta;

  if (delta > state.maxCompression) {
    state.maxCompression = delta;
  }
  if (prevDelta > 0 && delta > 0 && prevRelV > 0 && state.v1 - state.v2 <= 0) {
    state.maxCompVel = 0.5 * (state.v1 + state.v2);
    state.lastImpactX = state.x1 + state.hw1 + finalDist * 0.5;
    state.impactFlash = 0.8;
  }
  if (prevDelta > 0 && delta === 0) {
    state.collisionCount += 1;
    const u1Pre = state.beforeFirstSnapshot?.u1 ?? params.u1;
    const u2Pre = state.beforeFirstSnapshot?.u2 ?? params.u2;
    const keBefore = 0.5 * m1 * u1Pre * u1Pre + 0.5 * m2 * u2Pre * u2Pre;
    const keAfter = 0.5 * m1 * state.v1 * state.v1 + 0.5 * m2 * state.v2 * state.v2;
    state.lastCollision = {
      t: state.t,
      x: state.x1 + state.hw1,
      u1: u1Pre,
      u2: u2Pre,
      v1: state.v1,
      v2: state.v2,
      J1: m1 * (state.v1 - u1Pre),
      J2: m2 * (state.v2 - u2Pre),
      keLost: Math.max(0, keBefore - keAfter)
    };
    state.lastImpulse1 = state.lastCollision.J1;
    state.lastImpulse2 = state.lastCollision.J2;
    state.impulseTimer = 0.85;
  }

  // Decay visual timers
  state.impactFlash = Math.max(0, state.impactFlash - dt * 3.4);
  state.impulseTimer = Math.max(0, state.impulseTimer - dt);
  state.squash1 = Math.max(0, state.squash1 - dt * 1.4);
  state.squash2 = Math.max(0, state.squash2 - dt * 1.4);

  if (checkStops && state.v1 <= state.v2 + 1e-9) {
    const hitLeftEnd = !params.leftWall && state.x1 - state.hw1 <= -15 && state.v1 < -1e-6;
    const hitRightEnd = !params.rightWall && state.x2 + state.hw2 >= 15 && state.v2 > 1e-6;
    if (hitLeftEnd || hitRightEnd) {
      state.stopped = true;
      state.stopReason = 'Track end reached — enable Walls to bounce, or Reset';
    }
  }
  return true;
}

/**
 * Advances the 1D collision state by fixed timestep `dt`.
 */
export function step(state, dt, params, options = {}) {
  const { checkStops = true, onImpact = null } = options;
  if (state.stopped) return false;

  if (params.springBumper) {
    const prevHits = state.collisionCount;
    const ok = stepSpringBumper(state, dt, params, checkStops);
    if (onImpact && state.collisionCount > prevHits) onImpact(Math.abs(state.v1 - state.v2));
    return ok;
  }

  let rem = dt;
  let events = 0;
  const MAX_EVENTS = 4096;

  while (rem > 1e-13 && events < MAX_EVENTS) {
    events++;
    const mu = params.mu;

    let a1 = 0;
    let a2 = 0;
    let tStop1 = Infinity;
    let tStop2 = Infinity;

    if (state.stuck) {
      const v = state.v1;
      if (mu > 0 && Math.abs(v) > 1e-12) {
        const a = -Math.sign(v) * mu * G_ACCEL;
        a1 = a;
        a2 = a;
        const ts = Math.abs(v) / (mu * G_ACCEL);
        tStop1 = ts;
        tStop2 = ts;
      }
    } else {
      if (mu > 0 && Math.abs(state.v1) > 1e-12) {
        a1 = -Math.sign(state.v1) * mu * G_ACCEL;
        tStop1 = Math.abs(state.v1) / (mu * G_ACCEL);
      }
      if (mu > 0 && Math.abs(state.v2) > 1e-12) {
        a2 = -Math.sign(state.v2) * mu * G_ACCEL;
        tStop2 = Math.abs(state.v2) / (mu * G_ACCEL);
      }
    }

    // 1. Block-block contact time
    let t12 = Infinity;
    if (!state.stuck) {
      const gapNow = (state.x2 - state.hw2) - (state.x1 + state.hw1);
      if (gapNow <= 1e-11 && state.v1 > state.v2 + 1e-11) {
        t12 = 0;
      } else if (state.v1 > state.v2 + 1e-12 || a1 > a2 + 1e-12) {
        const cand = solveSmallestPositiveQuad(0.5 * (a1 - a2), state.v1 - state.v2, -Math.max(0, gapNow));
        if (cand <= Math.min(tStop1, tStop2) + 1e-12) {
          t12 = cand;
        }
      }
    }

    // 2. Left wall contact time
    let tL1 = Infinity;
    if (params.leftWall) {
      const distL = (state.x1 - state.hw1) - WALL_LEFT;
      if (distL <= 1e-11 && state.v1 < -1e-11) {
        tL1 = 0;
      } else if (state.v1 < -1e-12) {
        const cand = solveSmallestPositiveQuad(0.5 * a1, state.v1, distL);
        if (cand <= tStop1 + 1e-12) tL1 = cand;
      }
    }

    // 3. Right wall contact time
    let t2R = Infinity;
    if (params.rightWall) {
      const distR = WALL_RIGHT - (state.x2 + state.hw2);
      if (distR <= 1e-11 && state.v2 > 1e-11) {
        t2R = 0;
      } else if (state.v2 > 1e-12) {
        const cand = solveSmallestPositiveQuad(0.5 * a2, state.v2, -distR);
        if (cand <= tStop2 + 1e-12) t2R = cand;
      }
    }

    let dtEv = rem;
    let evKind = 'none';
    if (t12 < dtEv) { dtEv = t12; evKind = '12'; }
    if (tL1 < dtEv) { dtEv = tL1; evKind = 'L1'; }
    if (t2R < dtEv) { dtEv = t2R; evKind = '2R'; }
    if (tStop1 < dtEv) { dtEv = tStop1; evKind = 'stop1'; }
    if (tStop2 < dtEv) { dtEv = tStop2; evKind = 'stop2'; }

    if (dtEv > 0) {
      const dx1 = state.v1 * dtEv + 0.5 * a1 * dtEv * dtEv;
      const dx2 = state.v2 * dtEv + 0.5 * a2 * dtEv * dtEv;
      state.x1 += dx1;
      state.x2 += dx2;
      state.v1 += a1 * dtEv;
      state.v2 += a2 * dtEv;
      state.wheel1Angle += dx1 / 0.14;
      state.wheel2Angle += dx2 / 0.14;
      state.t += dtEv;
      if (mu > 0) {
        state.frictionLossJ += Math.abs(params.m1 * a1 * dx1) + Math.abs(params.m2 * a2 * dx2);
      }
      if (state.stuck) {
        state.v2 = state.v1;
        state.x2 = state.x1 + state.hw1 + state.hw2;
      }
      rem -= dtEv;
    }

    if (evKind === 'stop1' || evKind === 'stop2') {
      if (evKind === 'stop1' || state.stuck) state.v1 = 0;
      if (evKind === 'stop2' || state.stuck) state.v2 = 0;
    } else if (evKind === '12') {
      const hitRel = Math.abs(state.v1 - state.v2);
      applyBlockBlockImpact(state, params);
      if (onImpact) onImpact(hitRel);
    } else if (evKind === 'L1') {
      const u1 = state.v1;
      state.x1 = WALL_LEFT + state.hw1;
      state.v1 = -params.eWall * u1;
      if (state.stuck) {
        state.x2 = state.x1 + state.hw1 + state.hw2;
        state.v2 = state.v1;
      }
      state.wallHitCount += 1;
      state.collisionCount += 1;
      state.lastImpactX = WALL_LEFT;
      state.impactFlash = 1.0;
      state.lastImpulse1 = params.m1 * (state.v1 - u1);
      state.impulseTimer = 0.85;
      state.squash1 = Math.min(0.28, Math.abs(u1) * 0.016);
      if (onImpact) onImpact(Math.abs(u1));
    } else if (evKind === '2R') {
      const u2 = state.v2;
      state.x2 = WALL_RIGHT - state.hw2;
      state.v2 = -params.eWall * u2;
      if (state.stuck) {
        state.x1 = state.x2 - state.hw1 - state.hw2;
        state.v1 = state.v2;
      }
      state.wallHitCount += 1;
      state.collisionCount += 1;
      state.lastImpactX = WALL_RIGHT;
      state.impactFlash = 1.0;
      state.lastImpulse2 = params.m2 * (state.v2 - u2);
      state.impulseTimer = 0.85;
      state.squash2 = Math.min(0.28, Math.abs(u2) * 0.016);
      if (onImpact) onImpact(Math.abs(u2));
    } else {
      break;
    }
  }

  // Decay visual timers
  state.impactFlash = Math.max(0, state.impactFlash - dt * 3.4);
  state.impulseTimer = Math.max(0, state.impulseTimer - dt);
  state.squash1 = Math.max(0, state.squash1 - dt * 1.4);
  state.squash2 = Math.max(0, state.squash2 - dt * 1.4);

  if (checkStops) {
    if (params.mu > 0 && Math.abs(state.v1) < 1e-6 && Math.abs(state.v2) < 1e-6 && state.t > 0.05) {
      state.stopped = true;
      state.stopReason = 'Friction brought blocks to rest';
    } else if (state.v1 <= state.v2 + 1e-9) {
      const hitLeftEnd = !params.leftWall && state.x1 - state.hw1 <= -15 && state.v1 < -1e-6;
      const hitRightEnd = !params.rightWall && state.x2 + state.hw2 >= 15 && state.v2 > 1e-6;
      if (hitLeftEnd || hitRightEnd) {
        state.stopped = true;
        state.stopReason = 'Track end reached — enable Walls to bounce, or Reset';
      }
    }
  }

  return !state.stopped;
}

export function getGraphData(state, params) {
  const m1 = params.m1;
  const m2 = params.m2;
  const xCM = (m1 * state.x1 + m2 * state.x2) / (m1 + m2);
  const vCM = (m1 * state.v1 + m2 * state.v2) / (m1 + m2);
  const p1 = m1 * state.v1;
  const p2 = m2 * state.v2;
  const ke1 = 0.5 * m1 * state.v1 * state.v1;
  const ke2 = 0.5 * m2 * state.v2 * state.v2;
  return {
    xCM,
    vCM,
    p1,
    p2,
    pTot: p1 + p2,
    ke1,
    ke2,
    keTot: ke1 + ke2 + state.springPE
  };
}

/**
 * Runs 20 randomized 1D collision conservation checks for /tests/collisions.test.html.
 */
export function runCollisionConservationTests() {
  // Deterministic PRNG so test suite is 100% reproducible
  let seed = 421337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const results = [];
  for (let i = 0; i < 20; i++) {
    const isElastic = i < 8;
    const isInelastic = i >= 8 && i < 13;
    const isLargeRatio = i === 18 || i === 19;

    const m1 = isLargeRatio ? (i === 18 ? 20 : 0.1) : Number((0.2 + rand() * 19.5).toFixed(2));
    const m2 = isLargeRatio ? (i === 18 ? 0.1 : 20) : Number((0.2 + rand() * 19.5).toFixed(2));
    // Guarantee closing collision: u1 > u2 with mix of negative & positive velocities
    const u2 = Number((-12 + rand() * 18).toFixed(2));
    const u1 = Number((u2 + 1.5 + rand() * 12).toFixed(2));
    const e = isElastic ? 1.0 : isInelastic ? 0.0 : Number((0.1 + rand() * 0.85).toFixed(2));
    const gap = Number((1 + rand() * 8).toFixed(1));

    const p = {
      m1,
      m2,
      u1,
      u2,
      e,
      gap,
      mu: 0,
      leftWall: false,
      rightWall: false,
      eWall: 1,
      springBumper: false,
      springK: 90
    };

    const st = createState(p);
    const pInit = m1 * u1 + m2 * u2;
    const keInit = 0.5 * m1 * u1 * u1 + 0.5 * m2 * u2 * u2;
    let minGapSeen = (st.x2 - st.hw2) - (st.x1 + st.hw1);
    let maxMomErr = 0;

    // Step 4 simulated seconds (960 fixed steps) — ample time for gap <= 10 at rel >= 1.5
    const totalSteps = Math.round(7.5 / DEFAULT_FIXED_DT);
    for (let k = 0; k < totalSteps; k++) {
      step(st, DEFAULT_FIXED_DT, p, { checkStops: false });
      const gNow = (st.x2 - st.hw2) - (st.x1 + st.hw1);
      if (gNow < minGapSeen) minGapSeen = gNow;
      const pNow = m1 * st.v1 + m2 * st.v2;
      const pErr = Math.abs(pNow - pInit);
      if (pErr > maxMomErr) maxMomErr = pErr;
    }

    const keFinal = 0.5 * m1 * st.v1 * st.v1 + 0.5 * m2 * st.v2 * st.v2;
    const expectedLoss = 0.5 * ((m1 * m2) / (m1 + m2)) * (u1 - u2) * (u1 - u2) * (1 - e * e);
    const actualLoss = keInit - keFinal;
    const energyErr = Math.abs(actualLoss - expectedLoss);

    const momOk = maxMomErr < 1e-10;
    const energyOk = isElastic ? Math.abs(keFinal - keInit) < 1e-10 : energyErr < 1e-10;
    const noOverlap = minGapSeen >= -1e-10;
    const collided = st.collisionCount >= 1;

    results.push({
      idx: i + 1,
      m1,
      m2,
      u1,
      u2,
      e,
      pInit,
      pFinal: m1 * st.v1 + m2 * st.v2,
      maxMomErr,
      keInit,
      keFinal,
      energyErr,
      minGapSeen,
      collided,
      passed: momOk && energyOk && noOverlap && collided
    });
  }

  return results;
}

// ============================================================================
// Canvas 2D Renderer
// ============================================================================

function drawZigzagSpring(ctx, x1, y, x2, coils = 6, amp = 9, color = '#475569') {
  const len = x2 - x1;
  if (len <= 4) return;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x1, y);
  const lead = Math.min(8, len * 0.15);
  ctx.lineTo(x1 + lead, y);
  const body = len - lead * 2;
  const segs = coils * 2;
  for (let i = 1; i < segs; i++) {
    const px = x1 + lead + (i / segs) * body;
    const py = y + (i % 2 === 1 ? -amp : amp);
    ctx.lineTo(px, py);
  }
  ctx.lineTo(x2 - lead, y);
  ctx.lineTo(x2, y);
  ctx.stroke();

  // Bumper plate
  ctx.strokeStyle = color;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x2, y - amp - 3);
  ctx.lineTo(x2, y + amp + 3);
  ctx.stroke();
  ctx.restore();
}

export function draw(ctx, state, layout, opts = {}) {
  const { params, ghostState = null, labeler, projector = false, reducedMotion = false, particles = null } = opts;
  const { width, height, dpr } = layout;

  const root = document.documentElement;
  const isDark =
    root.getAttribute('data-theme') === 'dark' ||
    projector ||
    (root.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const textColor = projector ? '#ffffff' : isDark ? '#f1f5f9' : '#0f172a';
  const mutedColor = projector ? '#cbd5e1' : isDark ? '#94a3b8' : '#64748b';
  const railColor = isDark ? '#475569' : '#334155';
  const gridColor = isDark ? 'rgba(241,245,249,0.06)' : 'rgba(15,23,42,0.045)';
  const labelBg = projector ? 'rgba(7, 13, 28, 0.94)' : isDark ? '#0f172a' : '#ffffff';

  const groundY = Math.round(height * 0.65);
  const benchY = Math.round(height * 0.80);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabBackdrop(ctx, width, height, { style: 'studio', isDark, projector, groundY: benchY });

  const m1 = params.m1;
  const m2 = params.m2;
  const xCM = (m1 * state.x1 + m2 * state.x2) / (m1 + m2);
  const vCM = (m1 * state.v1 + m2 * state.v2) / (m1 + m2);
  const camOffsetX = params.cmFrame ? xCM : 0;

  // Snug auto-scale camera so dynamics carts fill the lab air-track naturally
  let minWorldX = params.leftWall ? WALL_LEFT - 0.8 : Math.min(state.x1 - state.hw1 - 1.6, -5.0);
  let maxWorldX = params.rightWall ? WALL_RIGHT + 0.8 : Math.max(state.x2 + state.hw2 + 1.6, 5.0);
  if (params.beforeAfterGhost && state.beforeFirstSnapshot && state.collisionCount > 0) {
    minWorldX = Math.min(minWorldX, state.beforeFirstSnapshot.x1 - state.hw1 - 1.2);
    maxWorldX = Math.max(maxWorldX, state.beforeFirstSnapshot.x2 + state.hw2 + 1.2);
  }
  if (ghostState) {
    minWorldX = Math.min(minWorldX, ghostState.x1 - ghostState.hw1 - 1.2);
    maxWorldX = Math.max(maxWorldX, ghostState.x2 + ghostState.hw2 + 1.2);
  }
  if (params.cmFrame) {
    const halfSpan = Math.max(6.2, Math.abs(state.x1 - xCM) + state.hw1 + 2.0, Math.abs(state.x2 - xCM) + state.hw2 + 2.0);
    minWorldX = -halfSpan;
    maxWorldX = halfSpan;
  }

  const worldSpan = Math.max(10.5, maxWorldX - minWorldX + 1.4);
  const padLR = width < 440 ? 22 : 38;
  const scale = Math.max(4, Math.min(72, (width - padLR * 2) / worldSpan));
  const worldCenter = (minWorldX + maxWorldX) * 0.5;
  const toPxX = (wx) => width * 0.5 + (wx - camOffsetX - (params.cmFrame ? 0 : worldCenter)) * scale;

  // Subtle vertical meter gridlines
  const rulerStep = scale < 22 ? 5 : scale < 34 ? 2 : 1;
  const viewLeftWorld = (0 - width * 0.5) / scale + (params.cmFrame ? xCM : worldCenter);
  const viewRightWorld = (width - width * 0.5) / scale + (params.cmFrame ? xCM : worldCenter);
  const startTick = Math.floor(viewLeftWorld / rulerStep) * rulerStep;
  const endTick = Math.ceil(viewRightWorld / rulerStep) * rulerStep;

  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let wx = startTick; wx <= endTick; wx += rulerStep) {
    const px = toPxX(wx);
    ctx.moveTo(px, 12);
    ctx.lineTo(px, groundY);
  }
  ctx.stroke();

  // Extruded Air-Track Pedestal Support Feet resting on benchY
  const railH = 26;
  if (!projector && benchY > groundY + railH + 6) {
    const legXs = [Math.round(width * 0.18), Math.round(width * 0.82)];
    for (const lx of legXs) {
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

  // Extruded Anodized Aluminum Air-Track Rail
  drawBrushedMetalRect(ctx, -4, groundY, width + 8, railH, {
    radius: 0,
    tint: 'steel',
    isDark,
    projector
  });

  // Air-cushion micro-jets along upper track shoulder
  if (!projector) {
    ctx.fillStyle = isDark ? 'rgba(15, 23, 42, 0.55)' : 'rgba(51, 65, 85, 0.35)';
    for (let px = 18; px < width - 18; px += 22) {
      ctx.beginPath();
      ctx.arc(px, groundY + 4, 1.15, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Optical Photogates clamped along the air-track (x = -2.5m and +2.5m)
  if (!projector) {
    for (const gx of [-2.5, 2.5]) {
      const gpx = toPxX(gx);
      if (gpx < 36 || gpx > width - 36) continue;
      const b1Hits = Math.abs(state.x1 - gx) <= state.hw1;
      const b2Hits = Math.abs(state.x2 - gx) <= state.hw2;
      const triggered = b1Hits || b2Hits;

      // Photogate U-clamp mounted under rail apron
      drawBrushedMetalRect(ctx, gpx - 9, groundY + railH - 2, 18, 11, {
        radius: 3,
        tint: 'darkIron',
        isDark
      });
      // Vertical laser beam across rail
      ctx.save();
      ctx.strokeStyle = triggered ? 'rgba(239, 68, 68, 0.72)' : 'rgba(16, 185, 129, 0.35)';
      ctx.lineWidth = triggered ? 1.8 : 1.1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(gpx, groundY);
      ctx.lineTo(gpx, groundY - 46);
      ctx.stroke();
      ctx.restore();

      // Status LED dot on clamp housing
      ctx.fillStyle = triggered ? '#ef4444' : '#10b981';
      ctx.beginPath();
      ctx.arc(gpx, groundY + railH + 3.5, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Friction texture ticks when mu > 0
  if (params.mu > 0) {
    ctx.strokeStyle = isDark ? 'rgba(251,191,36,0.45)' : 'rgba(180,83,9,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let wx = startTick; wx <= endTick; wx += 0.5) {
      const px = toPxX(wx);
      ctx.moveTo(px, groundY + 1);
      ctx.lineTo(px - 4, groundY + 7);
    }
    ctx.stroke();
  }

  // Engraved Metric Ruler Scale right on the extruded aluminum track face
  ctx.font = `700 ${projector ? 11.5 : 10}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let wx = startTick; wx <= endTick; wx += rulerStep) {
    const px = toPxX(wx);
    if (px < 18 || px > width - 18) continue;
    ctx.strokeStyle = railColor;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(px, groundY);
    ctx.lineTo(px, groundY + 7);
    ctx.stroke();
    ctx.fillText(`${wx}m`, px, groundY + 11);
  }

  // CM Frame indicator badge on canvas
  if (params.cmFrame) {
    ctx.save();
    ctx.fillStyle = 'rgba(124, 58, 237, 0.14)';
    ctx.strokeStyle = COLLISION_COLORS.cm;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(12, 12, 230, 26, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = COLLISION_COLORS.cm;
    ctx.font = '700 11px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`CM Frame (v_CM = ${vCM.toFixed(2)} m/s)`, 22, 25);
    ctx.restore();
  }

  const obstacles = [];

  // Optional Left / Right Walls with rubber bumper strips
  const wallW = 18;
  const wallH = Math.max(85, scale * 2.2);
  if (params.leftWall) {
    const wxPx = toPxX(WALL_LEFT);
    const wGrad = ctx.createLinearGradient(wxPx - wallW, 0, wxPx, 0);
    wGrad.addColorStop(0, isDark ? '#1e293b' : '#64748b');
    wGrad.addColorStop(1, isDark ? '#475569' : '#cbd5e1');
    ctx.fillStyle = wGrad;
    ctx.strokeStyle = railColor;
    ctx.lineWidth = 2;
    ctx.fillRect(wxPx - wallW, groundY - wallH, wallW, wallH);
    ctx.strokeRect(wxPx - wallW, groundY - wallH, wallW, wallH);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(wxPx - 4, groundY - wallH + 6, 4, wallH - 12);
    obstacles.push({ x: wxPx - wallW, y: groundY - wallH, w: wallW, h: wallH, margin: 4, label: 'left-wall' });
  }
  if (params.rightWall) {
    const wxPx = toPxX(WALL_RIGHT);
    const wGrad = ctx.createLinearGradient(wxPx, 0, wxPx + wallW, 0);
    wGrad.addColorStop(0, isDark ? '#475569' : '#cbd5e1');
    wGrad.addColorStop(1, isDark ? '#1e293b' : '#64748b');
    ctx.fillStyle = wGrad;
    ctx.strokeStyle = railColor;
    ctx.lineWidth = 2;
    ctx.fillRect(wxPx, groundY - wallH, wallW, wallH);
    ctx.strokeRect(wxPx, groundY - wallH, wallW, wallH);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(wxPx, groundY - wallH + 6, 4, wallH - 12);
    obstacles.push({ x: wxPx, y: groundY - wallH, w: wallW, h: wallH, margin: 4, label: 'right-wall' });
  }

  const drawSpokedWheel = (wx, wy, wr, angle) => {
    ctx.save();
    ctx.fillStyle = isDark ? '#0f172a' : '#1e293b';
    ctx.strokeStyle = '#64748b';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(wx, wy, wr, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1.25;
    for (let i = 0; i < 3; i += 1) {
      const a = angle + (i * Math.PI) / 3;
      ctx.beginPath();
      ctx.moveTo(wx + Math.cos(a) * (wr * 0.72), wy + Math.sin(a) * (wr * 0.72));
      ctx.lineTo(wx - Math.cos(a) * (wr * 0.72), wy - Math.sin(a) * (wr * 0.72));
      ctx.stroke();
    }
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.arc(wx, wy, wr * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  };

  const wheelR = 6.5;
  const drawBlock = (cxWorld, mass, hwWorld, hWorld, color, labelTag, squash = 0, alpha = 1, dashed = false, wheelAngle = 0) => {
    const cx = toPxX(cxWorld);
    const sq = projector || reducedMotion ? 0 : squash;
    const wPx = Math.max(54, hwWorld * 2 * scale * (1 - sq * 0.45));
    const hPx = Math.max(40, hWorld * scale * (1 + sq * 0.45));
    const topY = groundY - wheelR * 1.45 - hPx;
    const leftX = cx - wPx * 0.5;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (!dashed) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.16)';
      ctx.beginPath();
      ctx.ellipse(cx, groundY + 1, wPx * 0.44, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (dashed) ctx.setLineDash([5, 4]);
    if (!dashed) {
      const bodyGrad = ctx.createLinearGradient(leftX, topY, leftX, topY + hPx);
      bodyGrad.addColorStop(0, color);
      bodyGrad.addColorStop(1, '#0f172a');
      ctx.fillStyle = bodyGrad;
    } else {
      ctx.fillStyle = 'transparent';
    }
    ctx.strokeStyle = dashed ? color : '#ffffff';
    ctx.lineWidth = dashed ? 2 : 2.1;
    ctx.beginPath();
    ctx.roundRect(leftX, topY, wPx, hPx, 7);
    if (!dashed) ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    // 3D specular bevel highlight on solid cart
    if (!dashed) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.2)';
      ctx.beginPath();
      ctx.roundRect(leftX + 3, topY + 2.5, wPx - 6, hPx * 0.34, 5);
      ctx.fill();

      drawSpokedWheel(leftX + wPx * 0.24, groundY - wheelR, wheelR, wheelAngle);
      drawSpokedWheel(leftX + wPx * 0.76, groundY - wheelR, wheelR, wheelAngle);
    }

    // Label m1 / m2 & mass value inside the block
    ctx.fillStyle = dashed ? color : '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `750 ${projector ? 13 : 11.5}px Inter, sans-serif`;
    if (hPx >= 40 && wPx >= 50) {
      ctx.fillText(labelTag, cx, topY + hPx * 0.38);
      ctx.font = `600 ${projector ? 11.5 : 10}px ui-monospace, monospace`;
      ctx.fillText(`${mass.toFixed(1)}kg`, cx, topY + hPx * 0.68);
    } else {
      ctx.fillText(`${labelTag} ${mass.toFixed(1)}`, cx, topY + hPx * 0.5);
    }
    ctx.restore();

    return { cx, cy: topY + hPx * 0.5, topY, leftX, wPx, hPx };
  };

  // Before-and-After Ghost Snapshot (if enabled & collision happened)
  if (params.beforeAfterGhost && state.beforeFirstSnapshot && state.collisionCount > 0) {
    const snap = state.beforeFirstSnapshot;
    drawBlock(snap.x1, m1, state.hw1, blockHeight(m1), COLLISION_COLORS.block1, 'm₁ pre', 0, 0.34, true);
    drawBlock(snap.x2, m2, state.hw2, blockHeight(m2), COLLISION_COLORS.block2, 'm₂ pre', 0, 0.34, true);
  }

  // Compare Mode Ghost Blocks
  if (ghostState) {
    drawBlock(ghostState.x1, ghostState.hw1 ? ghostState.m1 ?? m1 : m1, ghostState.hw1, blockHeight(ghostState.m1 ?? m1), COLLISION_COLORS.block1, 'G1', 0, 0.28, true);
    drawBlock(ghostState.x2, ghostState.hw2 ? ghostState.m2 ?? m2 : m2, ghostState.hw2, blockHeight(ghostState.m2 ?? m2), COLLISION_COLORS.block2, 'G2', 0, 0.28, true);
  }

  // Spring Bumper on Block 1's right face
  if (params.springBumper) {
    const face1X = toPxX(state.x1 + state.hw1);
    const face2X = toPxX(state.x2 - state.hw2);
    const springEndWorld = Math.min(state.x2 - state.hw2, state.x1 + state.hw1 + SPRING_LEN0);
    const springEndPx = toPxX(springEndWorld);
    const springY = groundY - wheelR * 1.4 - blockHeight(m1) * scale * 0.5;
    const isCompressed = state.springDelta > 0.01;
    const springCol = isCompressed ? '#dc2626' : '#475569';
    drawZigzagSpring(ctx, face1X, springY, Math.min(face2X, springEndPx), 6, 8, springCol);
  }

  // Main Blocks
  const b1 = drawBlock(state.x1, m1, state.hw1, blockHeight(m1), COLLISION_COLORS.block1, 'm₁', state.squash1, 1, false, state.wheel1Angle);
  const b2 = drawBlock(state.x2, m2, state.hw2, blockHeight(m2), COLLISION_COLORS.block2, 'm₂', state.squash2, 1, false, state.wheel2Angle);
  obstacles.push({ x: b1.leftX, y: b1.topY, w: b1.wPx, h: b1.hPx, margin: 5, label: 'block-1' });
  obstacles.push({ x: b2.leftX, y: b2.topY, w: b2.wPx, h: b2.hPx, margin: 5, label: 'block-2' });

  // COLLISION Marker & Expanding Shockwave Flash
  if (state.collisionCount > 0) {
    const impPx = toPxX(state.lastImpactX);
    const impY = groundY - Math.min(b1.hPx, b2.hPx) * 0.55;
    ctx.save();
    ctx.strokeStyle = COLLISION_COLORS.impulse;
    ctx.globalAlpha = 0.45 + state.impactFlash * 0.55;
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(impPx, groundY - Math.max(b1.hPx, b2.hPx) - 34);
    ctx.lineTo(impPx, groundY);
    ctx.stroke();
    ctx.setLineDash([]);

    if (state.impactFlash > 0.02 && !reducedMotion && !projector) {
      const f = 1 - state.impactFlash;
      ctx.fillStyle = COLLISION_COLORS.impulse;
      ctx.globalAlpha = state.impactFlash * 0.3;
      ctx.beginPath();
      ctx.arc(impPx, impY, 14 + f * 32, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = COLLISION_COLORS.impulse;
      ctx.globalAlpha = state.impactFlash * 0.85;
      ctx.lineWidth = 2.6 * state.impactFlash;
      ctx.beginPath();
      ctx.arc(impPx, impY, 10 + f * 52, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Small COLLISION pill
    const badgeY = Math.min(b1.topY, b2.topY) - 24;
    ctx.globalAlpha = 0.92;
    ctx.font = '700 10px Inter, sans-serif';
    const tag = 'COLLISION';
    const tw = ctx.measureText(tag).width + 12;
    ctx.fillStyle = labelBg;
    ctx.strokeStyle = COLLISION_COLORS.impulse;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(impPx - tw * 0.5, badgeY - 9, tw, 18, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = COLLISION_COLORS.impulse;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, impPx, badgeY);
    ctx.restore();
    obstacles.push({ x: impPx - tw * 0.5, y: badgeY - 9, w: tw, h: 18, margin: 4, label: 'collision-marker' });
  }

  if (particles && !projector && !reducedMotion) {
    particles.draw(ctx);
  }

  // Centre of Mass Diamond Marker (below air-track rail scale)
  const cmPxX = toPxX(xCM);
  const cmPxY = groundY + 46;
  if (params.showCM) {
    ctx.save();
    ctx.fillStyle = COLLISION_COLORS.cm;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cmPxX, cmPxY - 8);
    ctx.lineTo(cmPxX + 8, cmPxY);
    ctx.lineTo(cmPxX, cmPxY + 8);
    ctx.lineTo(cmPxX - 8, cmPxY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = COLLISION_COLORS.cm;
    ctx.font = '700 10px Inter, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('CM', cmPxX, cmPxY + 10);
    ctx.restore();
    obstacles.push({ kind: 'circle', cx: cmPxX, cy: cmPxY + 4, r: 16, margin: 3, label: 'cm-diamond' });
  }

  // Prepare Vector Arrows + Shaft Obstacles for Label Collision Avoidance
  const frameRefV = params.cmFrame ? vCM : 0;
  const v1Disp = state.v1 - frameRefV;
  const v2Disp = state.v2 - frameRefV;
  const p1Disp = m1 * v1Disp;
  const p2Disp = m2 * v2Disp;
  const vCMDisp = params.cmFrame ? 0 : vCM;

  const vecQueue = [];
  const addArrow = (spec) => {
    const lenPx = Math.abs(spec.dx);
    if (lenPx < 1) return;
    vecQueue.push(spec);
    if (lenPx > 20) {
      const sLen = Math.max(4, lenPx - 16);
      const sx = spec.x + Math.sign(spec.dx) * (sLen * 0.5);
      obstacles.push({
        kind: 'obb',
        cx: sx,
        cy: spec.y,
        w: sLen,
        h: 10,
        angleRad: 0,
        margin: 3,
        label: `shaft:${spec.key}`
      });
    }
  };

  const fontSize = projector ? 13 : 11.5;

  if (params.showVel) {
    const len1 = scaleVectorLength(v1Disp, 11, 20, 120);
    if (len1 > 0) {
      addArrow({
        key: 'v1',
        x: b1.cx,
        y: b1.topY - 12,
        dx: Math.sign(v1Disp) * len1,
        dy: 0,
        color: COLLISION_COLORS.block1,
        shortLabel: 'v₁',
        fullLabel: `v₁ = ${formatSigned(v1Disp, 'm/s')}`,
        labelSide: 'top'
      });
    }
    const len2 = scaleVectorLength(v2Disp, 11, 20, 120);
    if (len2 > 0) {
      addArrow({
        key: 'v2',
        x: b2.cx,
        y: b2.topY - 12,
        dx: Math.sign(v2Disp) * len2,
        dy: 0,
        color: COLLISION_COLORS.block2,
        shortLabel: 'v₂',
        fullLabel: `v₂ = ${formatSigned(v2Disp, 'm/s')}`,
        labelSide: 'top'
      });
    }
  }

  if (params.showMom) {
    const pScale = 1.6;
    const lenP1 = scaleVectorLength(p1Disp, pScale, 20, 125);
    if (lenP1 > 0) {
      addArrow({
        key: 'p1',
        x: b1.cx,
        y: b1.topY - (params.showVel ? 30 : 12),
        dx: Math.sign(p1Disp) * lenP1,
        dy: 0,
        color: COLLISION_COLORS.momentum,
        shortLabel: 'p₁',
        fullLabel: `p₁ = ${formatSigned(p1Disp, 'kg·m/s')}`,
        labelSide: 'top'
      });
    }
    const lenP2 = scaleVectorLength(p2Disp, pScale, 20, 125);
    if (lenP2 > 0) {
      addArrow({
        key: 'p2',
        x: b2.cx,
        y: b2.topY - (params.showVel ? 30 : 12),
        dx: Math.sign(p2Disp) * lenP2,
        dy: 0,
        color: COLLISION_COLORS.momentum,
        shortLabel: 'p₂',
        fullLabel: `p₂ = ${formatSigned(p2Disp, 'kg·m/s')}`,
        labelSide: 'top'
      });
    }
  }

  if (params.showCM) {
    const lenCM = scaleVectorLength(vCMDisp, 11, 18, 100);
    if (lenCM > 0) {
      addArrow({
        key: 'v_cm',
        x: cmPxX,
        y: cmPxY,
        dx: Math.sign(vCMDisp) * lenCM,
        dy: 0,
        color: COLLISION_COLORS.cm,
        shortLabel: 'v_CM',
        fullLabel: `v_CM = ${formatSigned(vCMDisp, 'm/s')}`,
        labelSide: 'bottom'
      });
    }
  }

  if (params.showImpulse && state.impulseTimer > 0) {
    const lenJ1 = scaleVectorLength(state.lastImpulse1, 2.2, 20, 105);
    if (lenJ1 > 0) {
      addArrow({
        key: 'J1',
        x: b1.cx,
        y: b1.cy,
        dx: Math.sign(state.lastImpulse1) * lenJ1,
        dy: 0,
        color: COLLISION_COLORS.impulse,
        shortLabel: 'J₁',
        fullLabel: `J₁ = ${formatSigned(state.lastImpulse1, 'N·s')}`,
        labelSide: 'left'
      });
    }
    const lenJ2 = scaleVectorLength(state.lastImpulse2, 2.2, 20, 105);
    if (lenJ2 > 0) {
      addArrow({
        key: 'J2',
        x: b2.cx,
        y: b2.cy,
        dx: Math.sign(state.lastImpulse2) * lenJ2,
        dy: 0,
        color: COLLISION_COLORS.impulse,
        shortLabel: 'J₂',
        fullLabel: `J₂ = ${formatSigned(state.lastImpulse2, 'N·s')}`,
        labelSide: 'right'
      });
    }
  }

  if (labeler) {
    labeler.beginFrame({
      bounds: { width, height, pad: 8 },
      obstacles,
      labelBg,
      projector,
      debug: isDebugLabels()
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
      showLabel: Boolean(params.showLabels),
      labelSide: v.labelSide,
      lineWidth: projector ? 3.6 : 2.9,
      labeler,
      labelBg,
      projector,
      fontSize
    });
  }

  // Interactive tip handles on v1 / v2 when paused at t = 0
  const velHandles = [];
  if (state.t === 0 && !projector) {
    const drawVelTipHandle = (bodyIndex, bx, by, vVal, color) => {
      const len = vVal === 0 ? 0 : scaleVectorLength(vVal, 11, 18, 115);
      const tipX = bx + (vVal === 0 ? 0 : Math.sign(vVal) * len);
      const tipY = by - 12;
      velHandles.push({ bodyIndex, x: tipX, y: tipY, baseX: bx });
      ctx.save();
      ctx.fillStyle = labelBg;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(tipX, tipY, 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };
    if (params.showVel) {
      drawVelTipHandle(1, b1.cx, b1.topY, v1Disp, COLLISION_COLORS.block1);
      drawVelTipHandle(2, b2.cx, b2.topY, v2Disp, COLLISION_COLORS.block2);
    }
  }

  state.hitLayout = { scale, groundY, toPxX, b1, b2, velHandles };

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

// ============================================================================
// DOM & Interactive Controller
// ============================================================================

if (typeof document !== 'undefined' && document.getElementById('sim-canvas')) {
  initCollisionsApp();
}

function initCollisionsApp() {
  const schema = defineParams();
  const params = decodeStateFromURL(schema);
  const state = createState(params);

  let customSpec = sanitizeCustomSpec(params.customSpec);
  params.customSpec = cloneCustomSpec(customSpec);
  const customState = createCustomState(customSpec);
  let selectedCustomId = customSpec.blocks[0] ? customSpec.blocks[0].id : null;

  let ghostParams = { ...params, e: params.e > 0.5 ? 0 : 1 };
  const ghostState = createState(ghostParams);
  let compareEnabled = false;

  const canvas = document.getElementById('sim-canvas');
  const ctx = canvas.getContext('2d');
  const stageEl = canvas.closest('.canvas-stage');
  const labeler = createVectorLabeler('collisions');
  const barChart = createComparisonBarChart(document.getElementById('bar-chart-canvas'));
  const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  let canvasLayout = { width: 700, height: 480, dpr: window.devicePixelRatio || 1 };

  // Theme initialization
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('physics-sim-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    root.setAttribute('data-theme', savedTheme);
  }

  const toastEl = document.getElementById('toast');
  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('toast--visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('toast--visible'), 2400);
  }

  // DOM References
  const tabSim = document.getElementById('tab-sim');
  const tabProblems = document.getElementById('tab-problems');
  const panelSim = document.getElementById('panel-sim');
  const panelProblems = document.getElementById('panel-problems');
  const problemBanner = document.getElementById('problem-active-banner');
  const problemBannerText = document.getElementById('problem-active-text');
  const stageBanner = document.getElementById('stage-banner');

  const btnPlay = document.getElementById('btn-play');
  const btnReset = document.getElementById('btn-reset');
  const btnClearCanvas = document.getElementById('btn-clear-canvas');
  const btnStep = document.getElementById('btn-step');
  const speedRange = document.getElementById('speed-range');
  const speedValue = document.getElementById('speed-value');

  const summaryMomentum = document.getElementById('summary-momentum');
  const summaryEnergy = document.getElementById('summary-energy');
  const conservationPill = document.getElementById('conservation-pill');
  const collisionCountBadge = document.getElementById('collision-count-badge');
  const numVsFormulaPill = document.getElementById('num-vs-formula-pill');
  const collisionTypeBadge = document.getElementById('collision-type-badge');

  const outTime = document.getElementById('out-time');
  const outB1 = document.getElementById('out-b1');
  const outB2 = document.getElementById('out-b2');
  const outMom = document.getElementById('out-mom');
  const outKe = document.getElementById('out-ke');
  const outCM = document.getElementById('out-cm');
  const outImpulse = document.getElementById('out-impulse');
  const outColTime = document.getElementById('out-col-time');
  const frozenBox = document.getElementById('frozen-snapshot-box');
  const frozenBody = document.getElementById('frozen-snapshot-body');

  const paramsControls = document.getElementById('params-controls');
  const controlsCardTitle = document.getElementById('controls-card-title');
  const btnReplayDemo = document.getElementById('btn-replay-demo');
  const btnModeStandard = document.getElementById('btn-mode-standard');
  const btnModeCustom = document.getElementById('btn-mode-custom');
  const standardControlsWrap = document.getElementById('standard-controls-wrap');
  const customBuilderPanel = document.getElementById('custom-builder-panel');
  const customWorkbenchBar = document.getElementById('custom-workbench-bar');
  const wbAddCart = document.getElementById('wb-add-cart');
  const wbAddSphere = document.getElementById('wb-add-sphere');
  const wbAddCrate = document.getElementById('wb-add-crate');
  const wbToggleSpring = document.getElementById('wb-toggle-spring');
  const wbDeleteSelected = document.getElementById('wb-delete-selected');
  const wbClearCanvas = document.getElementById('wb-clear-canvas');
  const vectorsBody = document.getElementById('vectors-body');
  const predictV1Input = document.getElementById('predict-v1-input');
  const predictV2Input = document.getElementById('predict-v2-input');
  const predictFeedback = document.getElementById('predict-feedback');
  const compareToggleWrap = document.getElementById('compare-toggle-wrap');
  const compareOptions = document.getElementById('compare-options');
  const ghostSummaryBadge = document.getElementById('ghost-summary-badge');
  const ghostControls = document.getElementById('ghost-controls');
  const formulaCaseBadge = document.getElementById('formula-case-badge');
  const formulaContent = document.getElementById('formula-content');

  // 5 Live Graphs
  const gPos = createLiveGraph(document.getElementById('graph-pos'), {
    yLabel: 'Position x',
    yUnit: 'm',
    includeZero: false,
    minSpan: 4,
    series: [
      { label: 'x₁', color: COLLISION_COLORS.block1 },
      { label: 'x₂', color: COLLISION_COLORS.block2 },
      { label: 'x_CM', color: COLLISION_COLORS.cm, dashed: true }
    ]
  });

  const gVel = createLiveGraph(document.getElementById('graph-vel'), {
    yLabel: 'Velocity v',
    yUnit: 'm/s',
    includeZero: true,
    minSpan: 2,
    series: [
      { label: 'v₁', color: COLLISION_COLORS.block1 },
      { label: 'v₂', color: COLLISION_COLORS.block2 },
      { label: 'v_CM', color: COLLISION_COLORS.cm, dashed: true }
    ]
  });

  const gMom = createLiveGraph(document.getElementById('graph-mom'), {
    yLabel: 'Momentum p',
    yUnit: 'kg·m/s',
    includeZero: true,
    minSpan: 4,
    series: [
      { label: 'p₁', color: COLLISION_COLORS.block1 },
      { label: 'p₂', color: COLLISION_COLORS.block2 },
      { label: 'p_tot', color: COLLISION_COLORS.cm, lineWidth: 2.6 }
    ]
  });

  const gKE = createLiveGraph(document.getElementById('graph-ke'), {
    yLabel: 'Energy',
    yUnit: 'J',
    includeZero: true,
    minSpan: 4,
    series: [
      { label: 'KE₁', color: COLLISION_COLORS.block1 },
      { label: 'KE₂', color: COLLISION_COLORS.block2 },
      { label: 'Total E', color: COLLISION_COLORS.total, lineWidth: 2.6 }
    ]
  });

  const gVsE = createLiveGraph(document.getElementById('graph-vse'), {
    yLabel: 'Final Velocity',
    yUnit: 'm/s',
    xLabel: 'Restitution e',
    tooltipXLabel: 'e',
    tooltipXUnit: '',
    includeZero: true,
    minSpan: 2,
    fixedXMax: 1.0,
    fixedXStep: 0.2,
    series: [
      { label: "v₁'(e)", color: COLLISION_COLORS.block1, lineWidth: 2.4 },
      { label: "v₂'(e)", color: COLLISION_COLORS.block2, lineWidth: 2.4 }
    ]
  });

  const timeGraphs = [gPos, gVel, gMom, gKE];
  const allGraphs = [gPos, gVel, gMom, gKE, gVsE];

  function updateVsEGraph() {
    gVsE.clear(true);
    for (let i = 0; i <= 50; i++) {
      const eVal = i / 50;
      const a = computeAnalytic({ ...params, e: eVal });
      gVsE.pushSample(eVal, [a.v1, a.v2]);
    }
    const cur = computeAnalytic(params);
    gVsE.setMarker(params.e, [cur.v1, cur.v2]);
    gVsE.render();
  }

  function pushTimeSamples() {
    if (params.customMode) {
      const m = getCustomMetrics(customState);
      const b0 = customState.blocks[0];
      const b1 = customState.blocks[1] || b0;
      const p1 = b0 ? b0.mass * b0.v : 0;
      const pRest = m.pTot - p1;
      const ke1 = b0 ? 0.5 * b0.mass * b0.v * b0.v : 0;
      const keRest = Math.max(0, m.keTot - ke1);
      gPos.pushSample(customState.t, [b0 ? b0.x : 0, b1 ? b1.x : 0, m.xCM]);
      gVel.pushSample(customState.t, [b0 ? b0.v : 0, b1 ? b1.v : 0, m.vCM]);
      gMom.pushSample(customState.t, [p1, pRest, m.pTot]);
      gKE.pushSample(customState.t, [ke1, keRest, m.keTot]);
      return;
    }

    const d = getGraphData(state, params);
    const xCM = d.xCM;
    gPos.pushSample(state.t, [state.x1, state.x2, xCM]);
    gVel.pushSample(state.t, [state.v1, state.v2, d.vCM]);
    gMom.pushSample(state.t, [d.p1, d.p2, d.pTot]);
    gKE.pushSample(state.t, [d.ke1, d.ke2, d.keTot]);

    if (compareEnabled) {
      const gd = getGraphData(ghostState, ghostParams);
      gPos.pushGhostSample(ghostState.t, [ghostState.x1, ghostState.x2, gd.xCM]);
      gVel.pushGhostSample(ghostState.t, [ghostState.v1, ghostState.v2, gd.vCM]);
      gMom.pushGhostSample(ghostState.t, [gd.p1, gd.p2, gd.pTot]);
      gKE.pushGhostSample(ghostState.t, [gd.ke1, gd.ke2, gd.keTot]);
    }
  }

  function clearAndSeedGraphs() {
    for (const g of timeGraphs) {
      g.clear(true);
      g.clearGhost(true);
    }
    pushTimeSamples();
    for (const g of timeGraphs) g.render();
    updateVsEGraph();
  }

  // Projector, Smartboard Ink, Recorder
  const projectorCtrl = initProjectorMode({
    toggleBtns: [document.getElementById('btn-projector'), document.getElementById('btn-projector-exit')],
    targetRoot: root,
    onToggle: () => {
      resizeCanvas();
      barChart.resize();
      renderAll();
    }
  });

  const smartboard = initSmartboardInk({
    stageEl,
    toggleBtns: [document.getElementById('btn-annotate')],
    clearBtns: [document.getElementById('btn-ink-clear')],
    colorBtn: document.getElementById('btn-ink-color')
  });

  const recorder = createCanvasRecorder(canvas, {
    fps: 30,
    filename: 'collisions-1d.webm',
    onStateChange: (isRec) => {
      const btn = document.getElementById('btn-record');
      btn.textContent = isRec ? 'Stop Rec' : 'Record';
      btn.classList.toggle('btn--recording', isRec);
    },
    onError: (msg) => showToast(msg)
  });

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    canvasLayout = {
      width: rect.width,
      height: rect.height,
      dpr: window.devicePixelRatio || 1
    };
    const tw = Math.round(canvasLayout.width * canvasLayout.dpr);
    const th = Math.round(canvasLayout.height * canvasLayout.dpr);
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }
    renderAll();
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resizeCanvas).observe(stageEl);
  }
  window.addEventListener('resize', resizeCanvas);

  // ========================================================================
  // Readouts, Bar Chart, Formulas, Prediction Check
  // ========================================================================
  let predictionEvaluatedForRun = false;

  function evaluatePrediction() {
    if (predictionEvaluatedForRun) return;
    const pv1 = parseFloat(predictV1Input.value);
    const pv2 = parseFloat(predictV2Input.value);
    if (!Number.isFinite(pv1) && !Number.isFinite(pv2)) return;

    predictionEvaluatedForRun = true;
    const ana = computeAnalytic(params);
    if (!ana.willCollide) {
      predictFeedback.className = 'predict-result predict-result--miss';
      predictFeedback.textContent = 'Blocks are moving apart (u₁ ≤ u₂), so no collision occurs.';
      predictFeedback.classList.remove('hidden');
      return;
    }
    const ok1 = Number.isFinite(pv1) ? Math.abs(pv1 - ana.v1) <= 0.2 : false;
    const ok2 = Number.isFinite(pv2) ? Math.abs(pv2 - ana.v2) <= 0.2 : false;
    const allOk = ok1 && ok2;
    predictFeedback.className = `predict-result ${allOk ? 'predict-result--ok' : 'predict-result--miss'}`;
    predictFeedback.innerHTML = allOk
      ? `<strong>Spot on!</strong> Actual post-collision velocities: v₁' = <strong>${formatNumber(ana.v1)} m/s</strong>, v₂' = <strong>${formatNumber(ana.v2)} m/s</strong>.`
      : `<strong>Actual outcome:</strong> v₁' = <strong>${formatNumber(ana.v1)} m/s</strong>, v₂' = <strong>${formatNumber(ana.v2)} m/s</strong>.`;
    predictFeedback.classList.remove('hidden');
  }

  function updateReadoutsAndUI() {
    if (params.customMode) {
      const m = getCustomMetrics(customState);
      const initSnap = customState.initialSnapshot || { pTot: m.pTot, keTot: m.keTot, blocks: [] };
      const sel = customState.blocks.find((b) => b.id === selectedCustomId) || customState.blocks[0] || null;
      const restB = customState.blocks.find((b) => b.id !== sel?.id) || null;
      const p1Now = sel ? sel.mass * sel.v : 0;
      const ke1Now = sel ? 0.5 * sel.mass * sel.v * sel.v : 0;
      const p1Init = initSnap.blocks?.find((b) => b.id === sel?.id)?.p ?? p1Now;
      const ke1Init = initSnap.blocks?.find((b) => b.id === sel?.id)?.ke ?? ke1Now;

      outTime.textContent = formatTime(customState.t);
      outB1.textContent = sel ? `${sel.label}: ${formatNumber(sel.x, 2)} m, ${formatNumber(sel.v, 2)} m/s` : '—';
      outB2.textContent = restB
        ? `${restB.label}: ${formatNumber(restB.x, 2)} m, ${formatNumber(restB.v, 2)} m/s (+${Math.max(0, customState.blocks.length - 2)} more)`
        : `${customState.blocks.length} body`;
      outMom.textContent = `${formatNumber(p1Now, 1)} / ${formatNumber(m.pTot - p1Now, 1)} / ${formatNumber(m.pTot, 2)}`;
      outKe.textContent = `${formatNumber(ke1Now, 1)} / ${formatNumber(Math.max(0, m.keTot - ke1Now), 1)} / ${formatNumber(m.keTot, 2)} J`;
      outCM.textContent = `${formatNumber(m.xCM, 2)} m, ${formatNumber(m.vCM, 2)} m/s`;
      collisionCountBadge.textContent = `Collisions: ${customState.collisionCount}`;
      outImpulse.textContent = customState.collisionCount > 0 ? 'Active chain' : '—';
      outColTime.textContent = `${customState.blocks.length} custom bodies`;
      frozenBox.classList.add('hidden');

      const keLostTotal = Math.max(0, initSnap.keTot - m.keTot);
      const keLostPct = initSnap.keTot > 1e-9 ? (keLostTotal / initSnap.keTot) * 100 : 0;
      summaryMomentum.textContent = `Momentum before = ${formatNumber(initSnap.pTot, 2)}, after = ${formatNumber(m.pTot, 2)} kg·m/s`;
      summaryEnergy.textContent = `Energy lost = ${formatNumber(keLostTotal, 2)} J (${formatNumber(keLostPct, 1)}%)`;

      conservationPill.className = 'badge badge--core';
      conservationPill.textContent = `Custom (${customState.blocks.length} bodies)`;
      numVsFormulaPill.className = 'check-pill';
      numVsFormulaPill.textContent = 'Multi-Body N-Track';

      barChart.update({
        p1Before: p1Init,
        p2Before: initSnap.pTot - p1Init,
        pTotBefore: initSnap.pTot,
        p1After: p1Now,
        p2After: m.pTot - p1Now,
        pTotAfter: m.pTot,
        ke1Before: ke1Init,
        ke2Before: Math.max(0, initSnap.keTot - ke1Init),
        keTotBefore: initSnap.keTot,
        ke1After: ke1Now,
        ke2After: Math.max(0, m.keTot - ke1Now),
        keTotAfter: m.keTot,
        keLost: keLostTotal
      });

      if (customState.stopped) {
        stageBanner.className = 'stage-banner stage-banner--stop';
        stageBanner.textContent = customState.stopReason;
      } else {
        stageBanner.className = 'stage-banner hidden';
        stageBanner.textContent = '';
      }

      collisionTypeBadge.textContent = `${customState.blocks.length} Custom Bodies`;
      formulaCaseBadge.textContent = 'Custom Mode';
      formulaContent.innerHTML = getCustomFormulaHTML(customSpec, customState);
      return;
    }

    const d = getGraphData(state, params);
    const bef = state.beforeFirstSnapshot || state.initialSnapshot;
    const ana = computeAnalytic(params);

    outTime.textContent = formatTime(state.t);
    outB1.textContent = `${formatNumber(state.x1, 2)} m, ${formatNumber(state.v1, 2)} m/s`;
    outB2.textContent = `${formatNumber(state.x2, 2)} m, ${formatNumber(state.v2, 2)} m/s`;
    outMom.textContent = `${formatNumber(d.p1, 1)} / ${formatNumber(d.p2, 1)} / ${formatNumber(d.pTot, 2)}`;
    outKe.textContent = `${formatNumber(d.ke1, 1)} / ${formatNumber(d.ke2, 1)} / ${formatNumber(d.keTot, 2)} J`;
    outCM.textContent = `${formatNumber(d.xCM, 2)} m, ${formatNumber(d.vCM, 2)} m/s`;

    collisionCountBadge.textContent = `Collisions: ${state.collisionCount}`;

    if (state.lastCollision) {
      const lc = state.lastCollision;
      outImpulse.textContent = `${formatSigned(lc.J1, '', 2)} / ${formatSigned(lc.J2, 'N·s', 2)}`;
      outColTime.textContent = `t = ${formatNumber(lc.t, 3)} s (loss ${formatNumber(lc.keLost, 2)} J)`;
      frozenBox.classList.remove('hidden');
      frozenBody.innerHTML =
        `t = ${formatNumber(lc.t, 3)} s &bull; Before: u₁ = ${formatSigned(lc.u1, 'm/s')}, u₂ = ${formatSigned(lc.u2, 'm/s')} &rarr; ` +
        `After: v₁' = ${formatSigned(lc.v1, 'm/s')}, v₂' = ${formatSigned(lc.v2, 'm/s')} &bull; ` +
        `J₁ = ${formatSigned(lc.J1, 'N·s')}, J₂ = ${formatSigned(lc.J2, 'N·s')} &bull; ΔKE = ${formatNumber(lc.keLost, 2)} J` +
        (params.springBumper ? ` &bull; Max Spring Compression x_max = ${formatNumber(state.maxCompression, 3)} m` : '');
    } else if (params.springBumper && state.springDelta > 0) {
      outImpulse.textContent = 'Compressing...';
      outColTime.textContent = `x_max = ${formatNumber(state.maxCompression, 3)} m (PE = ${formatNumber(state.springPE, 2)} J)`;
      frozenBox.classList.remove('hidden');
      frozenBody.innerHTML =
        `Spring Compression: δ = <strong>${formatNumber(state.springDelta, 3)} m</strong> &bull; ` +
        `Max δ = ${formatNumber(state.maxCompression, 3)} m &bull; Spring PE = <strong>${formatNumber(state.springPE, 2)} J</strong>` +
        (state.maxCompVel !== null ? ` &bull; Equal velocity at max compression: v = ${formatNumber(state.maxCompVel, 2)} m/s` : '');
    } else {
      outImpulse.textContent = '—';
      outColTime.textContent = ana.willCollide || params.leftWall || params.rightWall ? 'Awaiting contact' : 'Moving apart';
      frozenBox.classList.add('hidden');
    }

    // Conservation Bar Chart & Text Summary
    const keLostTotal = Math.max(0, bef.keTot - d.keTot);
    const keLostPct = bef.keTot > 1e-9 ? (keLostTotal / bef.keTot) * 100 : 0;
    const momNote = state.wallHitCount > 0 ? ' (wall hit)' : '';
    summaryMomentum.textContent = `Momentum before = ${formatNumber(bef.pTot, 2)}, after = ${formatNumber(d.pTot, 2)} kg·m/s${momNote}`;
    summaryEnergy.textContent = `Energy lost = ${formatNumber(keLostTotal, 2)} J (${formatNumber(keLostPct, 1)}%)`;

    if (params.e === 1 && params.mu === 0) {
      conservationPill.className = 'badge badge--foundation';
      conservationPill.textContent = params.springBumper ? 'Elastic Spring (E Conserved)' : 'Elastic (KE Conserved)';
    } else if (params.e === 0) {
      conservationPill.className = 'badge badge--advanced';
      conservationPill.textContent = 'Perfectly Inelastic (Stick)';
    } else {
      conservationPill.className = 'badge badge--core';
      conservationPill.textContent = params.mu > 0 ? 'Inelastic + Friction' : `Inelastic (e = ${params.e.toFixed(2)})`;
    }

    barChart.update({
      p1Before: bef.p1,
      p2Before: bef.p2,
      pTotBefore: bef.pTot,
      p1After: d.p1,
      p2After: d.p2,
      pTotAfter: d.pTot,
      ke1Before: bef.ke1,
      ke2Before: bef.ke2,
      keTotBefore: bef.keTot,
      ke1After: d.ke1,
      ke2After: d.ke2,
      keTotAfter: d.keTot,
      keLost: keLostTotal
    });

    // Numerical vs Formula check (for single frictionless blocks-only collision)
    if (state.lastCollision && state.wallHitCount === 0 && params.mu === 0 && !params.springBumper) {
      const err1 = Math.abs(state.v1 - ana.v1);
      const err2 = Math.abs(state.v2 - ana.v2);
      const match = err1 < 1e-6 && err2 < 1e-6;
      numVsFormulaPill.className = `check-pill ${match ? '' : 'check-pill--warn'}`;
      numVsFormulaPill.textContent = match ? 'Sim vs Formula: Exact Match' : `Δv = ${Math.max(err1, err2).toExponential(1)}`;
    } else {
      numVsFormulaPill.className = 'check-pill';
      numVsFormulaPill.textContent = params.springBumper ? 'RK4 Spring Solver' : 'Event-Driven Exact';
    }

    // Stage Banner
    if (state.stopped) {
      stageBanner.className = 'stage-banner stage-banner--stop';
      stageBanner.textContent = state.stopReason;
    } else if (state.stuck) {
      stageBanner.className = 'stage-banner stage-banner--eq';
      stageBanner.textContent = `Blocks stuck together (v = ${formatNumber(state.v1, 2)} m/s)`;
    } else if (params.springBumper && state.springDelta > 0.01) {
      stageBanner.className = 'stage-banner stage-banner--eq';
      stageBanner.textContent = `Spring Bumper Compressed: δ = ${formatNumber(state.springDelta, 3)} m (max ${formatNumber(state.maxCompression, 3)} m)`;
    } else {
      stageBanner.className = 'stage-banner hidden';
      stageBanner.textContent = '';
    }

    // Formula Panel
    collisionTypeBadge.textContent =
      params.e === 1 ? 'Elastic (e = 1.00)' : params.e === 0 ? 'Inelastic (e = 0.00)' : `e = ${params.e.toFixed(2)}`;
    formulaCaseBadge.textContent = params.springBumper ? 'Spring Bumper' : params.e === 1 ? 'Elastic' : params.e === 0 ? 'Sticking' : 'Partial e';

    formulaContent.innerHTML = `
      <div class="formula-step">
        <div class="formula-step__title">1. Post-Collision Velocities (Analytic)</div>
        <div class="formula-step__eq">
          v₁' = ((m₁ − e m₂)u₁ + (1 + e)m₂ u₂) / (m₁ + m₂) = <strong>${formatNumber(ana.v1, 3)} m/s</strong><br>
          v₂' = ((m₂ − e m₁)u₂ + (1 + e)m₁ u₁) / (m₁ + m₂) = <strong>${formatNumber(ana.v2, 3)} m/s</strong>
          ${!ana.willCollide ? '<br><span style="color:var(--text-muted)">(u₁ ≤ u₂: blocks separate unless walls bounce them)</span>' : ''}
        </div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">2. Total Momentum &amp; CM Velocity</div>
        <div class="formula-step__eq">
          p_tot = ${formatNumber(params.m1, 1)}(${formatSigned(params.u1)}) + ${formatNumber(params.m2, 1)}(${formatSigned(params.u2)}) = <strong>${formatNumber(ana.pTotBefore, 2)} kg·m/s</strong><br>
          v_CM = p_tot / (m₁ + m₂) = <strong>${formatNumber(ana.vCM, 3)} m/s</strong>
        </div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">3. Kinetic Energy Loss</div>
        <div class="formula-step__eq">
          ΔKE = ½ [m₁m₂/(m₁+m₂)] (u₁ − u₂)² (1 − e²) = <strong>${formatNumber(ana.keLost, 2)} J (${formatNumber(ana.keLostPct, 1)}%)</strong>
          ${params.springBumper ? `<br>Max spring compression: δ_max = |u₁−u₂|√(μ_red/k) = <strong>${formatNumber(ana.maxSpringComp, 3)} m</strong>` : ''}
        </div>
      </div>
    `;
  }

  const particles = createParticleSystem(90);

  function renderAll() {
    if (params.customMode) {
      drawCustomScene(ctx, customState, customSpec, canvasLayout, {
        selectedId: selectedCustomId,
        labeler,
        toggles: {
          showVel: params.showVel,
          showMom: params.showMom,
          showCM: params.showCM,
          showLabels: params.showLabels
        },
        projector: projectorCtrl.isEnabled(),
        reducedMotion: Boolean(reducedMotionQuery && reducedMotionQuery.matches),
        drawSpark: !projectorCtrl.isEnabled(),
        debugLabels: isDebugLabels(),
        particles
      });
      updateReadoutsAndUI();
      return;
    }

    draw(ctx, state, canvasLayout, {
      params,
      ghostState: compareEnabled ? ghostState : null,
      labeler,
      projector: projectorCtrl.isEnabled(),
      reducedMotion: Boolean(reducedMotionQuery && reducedMotionQuery.matches),
      particles
    });
    updateReadoutsAndUI();
  }

  // Steppers & Simulation Loop
  const handleImpact = (relS) => {
    if (params.soundEnabled) playCollisionSound(relS);
    if (!projectorCtrl.isEnabled() && !(reducedMotionQuery && reducedMotionQuery.matches)) {
      const hl = state.hitLayout;
      const tr = customState.lastTransform;
      if (params.customMode && tr) {
        const px = tr.width * 0.5 + (customState.lastImpactX - tr.worldCenter) * tr.scale;
        particles.spawnSparks(px, tr.groundY - 26, Math.min(18, 6 + Math.round(relS * 0.9)), '#f59e0b', Math.min(1.5, 0.7 + relS * 0.08));
      } else if (!params.customMode && hl && hl.toPxX) {
        const px = hl.toPxX(state.lastImpactX);
        if (params.e <= 0.1) {
          particles.spawnDust(px, hl.groundY - 12, 10);
        } else {
          particles.spawnSparks(px, hl.groundY - 26, Math.min(18, 6 + Math.round(relS * 0.9)), '#f59e0b', Math.min(1.5, 0.7 + relS * 0.08));
        }
      }
    }
  };

  const mainStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (dt) =>
      params.customMode
        ? stepCustom(customState, dt, customSpec, { onImpact: handleImpact })
        : step(state, dt, params, { checkStops: true, onImpact: handleImpact })
  });

  const ghostStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (dt) => step(ghostState, dt, ghostParams, { checkStops: true })
  });

  const simLoop = createSimLoop({
    onPhysicsFrame: (simDt, isSingleStep) => {
      if (isSingleStep) {
        mainStepper.stepExact(simDt);
        if (compareEnabled && !params.customMode) ghostStepper.stepExact(simDt);
      } else {
        mainStepper.advance(simDt);
        if (compareEnabled && !params.customMode) ghostStepper.advance(simDt);
      }
      particles.step(simDt);

      if (!params.customMode && state.collisionCount > 0) {
        evaluatePrediction();
      }
      pushTimeSamples();
      for (const g of timeGraphs) g.render();
      return !(params.customMode ? customState.stopped : state.stopped);
    },
    onRender: renderAll,
    onReset: () => {
      particles.clear();
      mainStepper.reset();
      ghostStepper.reset();
      resetState(state, params);
      resetCustomState(customState, customSpec);
      resetState(ghostState, ghostParams);
      predictionEvaluatedForRun = false;
      predictFeedback.classList.add('hidden');
      clearAndSeedGraphs();
      renderAll();
    },
    onStateChange: ({ playing, speed }) => {
      btnPlay.textContent = playing ? 'Pause' : 'Play';
      btnPlay.setAttribute('aria-pressed', String(playing));
      speedRange.value = String(speed);
      speedValue.textContent = `${speed.toFixed(2)}×`;
    }
  });

  // ========================================================================
  // Controls Builders
  // ========================================================================
  const sliderRefs = {};
  const toggleRefs = {};
  let presetSelect = null;

  function onParamChanged(rebuildVsE = true) {
    ghostParams = { ...ghostParams, u1: params.u1, u2: params.u2, gap: params.gap, mu: params.mu, leftWall: params.leftWall, rightWall: params.rightWall, eWall: params.eWall, springBumper: params.springBumper, springK: params.springK };
    syncURLState(params, schema);
    simLoop.reset();
    if (rebuildVsE) updateVsEGraph();
  }

  function buildParameterControls() {
    paramsControls.innerHTML = '';

    presetSelect = createSelect({
      id: 'preset-select',
      label: 'Preset Scenarios',
      options: [
        { value: '', label: 'Select a preset...' },
        ...presets.map((pr) => ({ value: pr.id, label: pr.label }))
      ],
      value: '',
      onChange: (val) => {
        const pr = presets.find((p) => p.id === val);
        if (!pr) return;
        applyParams(pr.params);
        showToast(`Loaded preset: ${pr.label}`);
      }
    });
    paramsControls.appendChild(presetSelect.element);

    const addSlider = (key, label, unit, min, max, stepSize, precision) => {
      const s = createSliderInput({
        id: `param-${key}`,
        label,
        unit,
        min,
        max,
        step: stepSize,
        value: params[key],
        precision,
        onChange: (val) => {
          params[key] = val;
          onParamChanged(true);
        }
      });
      sliderRefs[key] = s;
      paramsControls.appendChild(s.element);
    };

    addSlider('m1', 'Mass m₁ (Blue)', 'kg', 0.1, 20, 0.1, 2);
    addSlider('u1', 'Initial velocity u₁', 'm/s', -15, 15, 0.2, 2);
    addSlider('m2', 'Mass m₂ (Orange)', 'kg', 0.1, 20, 0.1, 2);
    addSlider('u2', 'Initial velocity u₂', 'm/s', -15, 15, 0.2, 2);
    addSlider('e', 'Restitution (e)', '', 0, 1, 0.01, 2);

    const inelasticBtn = document.createElement('button');
    inelasticBtn.type = 'button';
    inelasticBtn.id = 'btn-perf-inelastic';
    inelasticBtn.className = 'btn btn--ghost quick-action-btn';
    inelasticBtn.textContent = 'Set Perfectly Inelastic (e = 0, Stick Together)';
    inelasticBtn.addEventListener('click', () => {
      params.e = 0;
      sliderRefs.e.setValue(0, false);
      onParamChanged(true);
      showToast('Restitution set to e = 0 (blocks stick on impact)');
    });
    paramsControls.appendChild(inelasticBtn);

    addSlider('gap', 'Initial Gap', 'm', 1, 10, 0.2, 1);
    addSlider('mu', 'Track Friction (μ)', '', 0, 0.5, 0.01, 2);

    // Walls & Spring Bumper Sub-group
    const sub = document.createElement('div');
    sub.className = 'sub-group';

    const wallToggles = document.createElement('div');
    wallToggles.className = 'toggle-grid';
    const lwTog = createToggle({
      id: 'tog-left-wall',
      label: 'Left Wall',
      checked: params.leftWall,
      onChange: (c) => { params.leftWall = c; onParamChanged(false); }
    });
    const rwTog = createToggle({
      id: 'tog-right-wall',
      label: 'Right Wall',
      checked: params.rightWall,
      onChange: (c) => { params.rightWall = c; onParamChanged(false); }
    });
    toggleRefs.leftWall = lwTog;
    toggleRefs.rightWall = rwTog;
    wallToggles.appendChild(lwTog.element);
    wallToggles.appendChild(rwTog.element);
    sub.appendChild(wallToggles);

    const eWallSlider = createSliderInput({
      id: 'param-eWall',
      label: 'Wall Restitution (e_wall)',
      unit: '',
      min: 0,
      max: 1,
      step: 0.05,
      value: params.eWall,
      precision: 2,
      onChange: (val) => { params.eWall = val; onParamChanged(false); }
    });
    sliderRefs.eWall = eWallSlider;
    sub.appendChild(eWallSlider.element);

    const springTog = createToggle({
      id: 'tog-spring-bumper',
      label: 'Spring Bumper (Core)',
      checked: params.springBumper,
      onChange: (c) => {
        params.springBumper = c;
        springKSlider.setDisabled(!c);
        onParamChanged(false);
      }
    });
    toggleRefs.springBumper = springTog;
    sub.appendChild(springTog.element);

    const springKSlider = createSliderInput({
      id: 'param-springK',
      label: 'Spring Stiffness (k)',
      unit: 'N/m',
      min: 20,
      max: 500,
      step: 5,
      value: params.springK,
      precision: 0,
      onChange: (val) => { params.springK = val; onParamChanged(false); }
    });
    springKSlider.setDisabled(!params.springBumper);
    sliderRefs.springK = springKSlider;
    sub.appendChild(springKSlider.element);

    paramsControls.appendChild(sub);
  }

  function buildVectorAndDisplayToggles() {
    vectorsBody.innerHTML = '';
    const items = [
      { key: 'showVel', label: 'Velocity (v₁, v₂)', dot: COLLISION_COLORS.block1 },
      { key: 'showMom', label: 'Momentum (p₁, p₂)', dot: COLLISION_COLORS.momentum },
      { key: 'showCM', label: 'Centre of Mass (CM)', dot: COLLISION_COLORS.cm },
      { key: 'showImpulse', label: 'Impulse (J₁, J₂)', dot: COLLISION_COLORS.impulse },
      { key: 'showLabels', label: 'Vector labels', dot: '' },
      { key: 'beforeAfterGhost', label: 'Before & After ghost', dot: '' },
      { key: 'cmFrame', label: 'CM Reference Frame', dot: COLLISION_COLORS.cm },
      { key: 'soundEnabled', label: 'Impact Sound Clack', dot: '' }
    ];

    for (const it of items) {
      const t = createToggle({
        id: `tog-${it.key}`,
        label: it.label,
        checked: params[it.key],
        colorDot: it.dot,
        onChange: (c) => {
          params[it.key] = c;
          syncURLState(params, schema);
          renderAll();
        }
      });
      toggleRefs[it.key] = t;
      vectorsBody.appendChild(t.element);
    }
  }

  function buildCompareControls() {
    const cmpTog = createToggle({
      id: 'tog-compare',
      label: 'Overlay Ghost Collision Run',
      checked: compareEnabled,
      onChange: (c) => {
        compareEnabled = c;
        compareOptions.classList.toggle('hidden', !c);
        simLoop.reset();
      }
    });
    compareToggleWrap.appendChild(cmpTog.element);

    const ge = createSliderInput({
      id: 'ghost-e',
      label: 'Ghost Restitution (e)',
      unit: '',
      min: 0,
      max: 1,
      step: 0.01,
      value: ghostParams.e,
      precision: 2,
      onChange: (v) => {
        ghostParams.e = v;
        ghostSummaryBadge.textContent = `Ghost: e=${ghostParams.e.toFixed(2)}, m₁=${ghostParams.m1.toFixed(1)}`;
        simLoop.reset();
      }
    });
    const gm1 = createSliderInput({
      id: 'ghost-m1',
      label: 'Ghost Mass m₁',
      unit: 'kg',
      min: 0.1,
      max: 20,
      step: 0.1,
      value: ghostParams.m1,
      precision: 2,
      onChange: (v) => {
        ghostParams.m1 = v;
        ghostSummaryBadge.textContent = `Ghost: e=${ghostParams.e.toFixed(2)}, m₁=${ghostParams.m1.toFixed(1)}`;
        simLoop.reset();
      }
    });
    ghostControls.appendChild(ge.element);
    ghostControls.appendChild(gm1.element);

    document.getElementById('btn-snapshot-ghost').addEventListener('click', () => {
      ghostParams = { ...params };
      ge.setValue(ghostParams.e, false);
      gm1.setValue(ghostParams.m1, false);
      ghostSummaryBadge.textContent = `Ghost: e=${ghostParams.e.toFixed(2)}, m₁=${ghostParams.m1.toFixed(1)}`;
      simLoop.reset();
      showToast('Copied current parameters to Ghost');
    });
  }

  function applyParams(patch) {
    Object.assign(params, patch);
    for (const [k, ctrl] of Object.entries(sliderRefs)) {
      if (params[k] !== undefined) ctrl.setValue(params[k], false);
    }
    for (const [k, ctrl] of Object.entries(toggleRefs)) {
      if (params[k] !== undefined) ctrl.setChecked(params[k]);
    }
    sliderRefs.springK?.setDisabled(!params.springBumper);
    onParamChanged(true);
  }

  function resetToDefaults() {
    const defaults = decodeStateFromURL(schema, '');
    applyParams(defaults);
    if (presetSelect) presetSelect.setValue('');
    predictV1Input.value = '';
    predictV2Input.value = '';
    predictFeedback.classList.add('hidden');
    showToast('Simulation reset to defaults');
  }

  // ========================================================================
  // Problems Tab
  // ========================================================================
  function buildProblemsTab() {
    const list = document.getElementById('problems-list');
    list.innerHTML = '';

    for (const prob of problems) {
      const card = document.createElement('article');
      card.className = 'card problem-card';
      const badgeCls =
        prob.level === 'Foundation'
          ? 'badge--foundation'
          : prob.level === 'Core'
            ? 'badge--core'
            : 'badge--advanced';

      card.innerHTML = `
        <div class="problem-card__head">
          <h2 class="card__title">${prob.title}</h2>
          <span class="badge ${badgeCls}">${prob.level}</span>
        </div>
        <p>${prob.question}</p>
      `;

      const inputsWrap = document.createElement('div');
      inputsWrap.className = 'problem-inputs';
      const inputEls = {};
      for (const inp of prob.inputs) {
        const grp = document.createElement('div');
        grp.className = 'problem-input-group';
        const lbl = document.createElement('label');
        lbl.htmlFor = `${prob.id}-${inp.key}`;
        lbl.textContent = `${inp.label}${inp.unit ? ` (${inp.unit})` : ''}`;
        const el = document.createElement('input');
        el.type = 'number';
        el.step = 'any';
        el.id = `${prob.id}-${inp.key}`;
        el.placeholder = 'Enter answer';
        grp.appendChild(lbl);
        grp.appendChild(el);
        inputsWrap.appendChild(grp);
        inputEls[inp.key] = el;
      }

      const actions = document.createElement('div');
      actions.className = 'problem-actions';
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'btn btn--primary';
      checkBtn.textContent = 'Check Answer';

      const hintBtn = document.createElement('button');
      hintBtn.type = 'button';
      hintBtn.className = 'btn';
      hintBtn.textContent = 'Show Hint';

      const solBtn = document.createElement('button');
      solBtn.type = 'button';
      solBtn.className = 'btn';
      solBtn.textContent = 'Show Solution';

      const setupBtn = document.createElement('button');
      setupBtn.type = 'button';
      setupBtn.className = 'btn btn--ghost';
      setupBtn.textContent = 'Set up in simulation';

      actions.appendChild(checkBtn);
      actions.appendChild(hintBtn);
      actions.appendChild(solBtn);
      actions.appendChild(setupBtn);

      const feedbackEl = document.createElement('div');
      feedbackEl.className = 'problem-feedback hidden';
      const hintEl = document.createElement('div');
      hintEl.className = 'problem-reveal hidden';
      hintEl.innerHTML = `<strong>Hint:</strong> ${prob.hint}`;
      const solEl = document.createElement('div');
      solEl.className = 'problem-reveal hidden';
      solEl.innerHTML = prob.solutionHtml;

      checkBtn.addEventListener('click', () => {
        let allOk = true;
        const msgs = [];
        for (const inp of prob.inputs) {
          const val = parseFloat(inputEls[inp.key].value);
          if (!Number.isFinite(val)) {
            allOk = false;
            msgs.push(`${inp.label}: missing`);
            continue;
          }
          const ok = Math.abs(val - inp.answer) <= inp.tolerance;
          if (!ok) allOk = false;
          msgs.push(`${inp.label}: ${ok ? 'Correct' : 'Check again'}`);
        }
        feedbackEl.className = `problem-feedback ${allOk ? 'problem-feedback--ok' : 'problem-feedback--bad'}`;
        feedbackEl.textContent = allOk
          ? `All correct! (${msgs.join(' • ')})`
          : `Not quite yet (${msgs.join(' • ')})`;
      });

      hintBtn.addEventListener('click', () => hintEl.classList.toggle('hidden'));
      solBtn.addEventListener('click', () => solEl.classList.toggle('hidden'));
      setupBtn.addEventListener('click', () => {
        if (params.customMode) setSimulationMode(false, { skipDemo: true });
        applyParams(prob.setupParams);
        problemBannerText.textContent = `Active Problem: ${prob.title}`;
        problemBanner.classList.remove('hidden');
        switchView('sim');
        showToast(`Loaded "${prob.title}" into simulation`);
      });

      card.appendChild(inputsWrap);
      card.appendChild(actions);
      card.appendChild(feedbackEl);
      card.appendChild(hintEl);
      card.appendChild(solEl);
      list.appendChild(card);
    }
  }

  // ========================================================================
  // Transport, View Tabs, Header, Keyboard Shortcuts
  // ========================================================================
  function switchView(view) {
    const isSim = view === 'sim';
    tabSim.setAttribute('aria-selected', String(isSim));
    tabProblems.setAttribute('aria-selected', String(!isSim));
    panelSim.classList.toggle('hidden', !isSim);
    panelProblems.classList.toggle('hidden', isSim);
    if (isSim) {
      resizeCanvas();
      barChart.resize();
      allGraphs.forEach((g) => g.resize());
    }
  }

  tabSim.addEventListener('click', () => switchView('sim'));
  tabProblems.addEventListener('click', () => switchView('problems'));
  document.getElementById('btn-back-to-problems').addEventListener('click', () => {
    problemBanner.classList.add('hidden');
    switchView('problems');
  });

  btnPlay.addEventListener('click', () => {
    const activeStopped = params.customMode ? customState.stopped : state.stopped;
    if (activeStopped) simLoop.reset();
    if (!params.customMode) evaluatePrediction();
    simLoop.toggle();
  });
  btnReset.addEventListener('click', () => simLoop.reset());
  btnClearCanvas.addEventListener('click', () => {
    smartboard.clear();
    simLoop.pause();
    if (params.customMode) {
      resetCustomState(customState, customSpec);
    } else {
      resetState(state, params);
      resetState(ghostState, ghostParams);
      predictV1Input.value = '';
      predictV2Input.value = '';
      predictFeedback.classList.add('hidden');
      predictionEvaluatedForRun = false;
    }
    clearAndSeedGraphs();
    renderAll();
    showToast('Cleared ink, graphs & collision snapshots');
  });
  btnStep.addEventListener('click', () => {
    if (!params.customMode) evaluatePrediction();
    simLoop.stepFrame();
  });
  speedRange.addEventListener('input', () => {
    const s = parseFloat(speedRange.value) || 1;
    speedValue.textContent = `${s.toFixed(2)}×`;
    simLoop.setSpeed(s);
  });

  document.getElementById('btn-predict-clear').addEventListener('click', () => {
    predictV1Input.value = '';
    predictV2Input.value = '';
    predictionEvaluatedForRun = false;
    predictFeedback.classList.add('hidden');
  });

  document.getElementById('btn-share').addEventListener('click', async () => {
    const { copied } = await copyShareURL(params, schema);
    showToast(copied ? 'Share URL copied to clipboard!' : 'URL updated in address bar');
  });

  document.getElementById('btn-screenshot').addEventListener('click', () => {
    const ok = captureCanvasPNG(canvas, 'collisions-1d.png', {
      overlayCanvas: smartboard.hasInk() ? smartboard.getCanvas() : null
    });
    showToast(ok ? 'PNG screenshot saved!' : 'Screenshot failed');
  });

  document.getElementById('btn-record').addEventListener('click', () => recorder.toggle());

  document.getElementById('btn-theme').addEventListener('click', () => {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const current = root.getAttribute('data-theme') || (prefersDark ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    localStorage.setItem('physics-sim-theme', next);
    barChart.resize();
    allGraphs.forEach((g) => g.render());
    renderAll();
  });

  function wireCollapse(btnId, bodyId) {
    const btn = document.getElementById(btnId);
    const body = document.getElementById(bodyId);
    if (!btn || !body) return;
    btn.addEventListener('click', () => {
      const hidden = body.classList.toggle('hidden');
      btn.textContent = hidden ? 'Expand' : 'Collapse';
      btn.setAttribute('aria-expanded', String(!hidden));
      if (!hidden && bodyId === 'graphs-body') {
        allGraphs.forEach((g) => g.resize());
      }
    });
  }
  wireCollapse('btn-collapse-graphs', 'graphs-body');
  wireCollapse('btn-collapse-vectors', 'vectors-body');
  wireCollapse('btn-collapse-predict', 'predict-body');

  function commitCustomSpec(rebuildUi = false) {
    customSpec = sanitizeCustomSpec(customSpec);
    params.customSpec = cloneCustomSpec(customSpec);
    syncURLState(params, schema);
    simLoop.pause();
    resetCustomState(customState, customSpec);
    clearAndSeedGraphs();
    if (rebuildUi) renderCustomBuilder();
    renderAll();
  }

  function updateWorkbenchButtons() {
    if (!wbAddCart) return;
    const count = customSpec.blocks.length;
    const full = count >= MAX_CUSTOM_BLOCKS;
    wbAddCart.disabled = full;
    wbAddSphere.disabled = full;
    wbAddCrate.disabled = full;
    const sel = customSpec.blocks.find((b) => b.id === selectedCustomId) || null;
    wbDeleteSelected.disabled = !sel || count <= 1;
    wbToggleSpring.disabled = !sel;
    if (sel) {
      wbToggleSpring.textContent = sel.spring ? 'Spring: ON' : '+ Spring';
      wbToggleSpring.setAttribute('aria-pressed', String(Boolean(sel.spring)));
    } else {
      wbToggleSpring.textContent = '+ Spring';
      wbToggleSpring.setAttribute('aria-pressed', 'false');
    }
  }

  function addCustomBody(shape) {
    if (customSpec.blocks.length >= MAX_CUSTOM_BLOCKS) {
      showToast(`Maximum ${MAX_CUSTOM_BLOCKS} bodies reached`);
      return;
    }
    const idx = customSpec.blocks.length;
    // Pick a free slot that avoids overlapping existing blocks
    const sorted = [...customSpec.blocks].sort((a, b) => a.x0 - b.x0);
    let bestX = -8.0;
    for (let cand = -8.5; cand <= 8.5; cand += 0.6) {
      if (sorted.every((b) => Math.abs(b.x0 - cand) >= 1.5)) {
        bestX = Math.round(cand * 10) / 10;
        break;
      }
    }
    const nb = {
      id: `cb-${Date.now().toString(36)}-${idx}`,
      label: `m${idx + 1}`,
      shape,
      color: CUSTOM_COLORS[idx % CUSTOM_COLORS.length],
      mass: 2.0,
      x0: bestX,
      v0: bestX < 0 ? 4.0 : -2.0,
      e: 1.0,
      spring: false,
      k: 120
    };
    customSpec.blocks.push(nb);
    selectedCustomId = nb.id;
    commitCustomSpec(true);
    showToast(`Added ${shape} ${nb.label}`);
  }

  function renderCustomBuilder() {
    if (!customBuilderPanel) return;
    customBuilderPanel.innerHTML = '';

    // Starter Templates
    const tmplSel = createSelect({
      id: 'custom-template-select',
      label: 'Starter Templates',
      options: [
        { value: '', label: 'Load a multi-body template...' },
        ...CUSTOM_TEMPLATES.map((t) => ({ value: t.id, label: t.label }))
      ],
      value: '',
      onChange: (val) => {
        const found = CUSTOM_TEMPLATES.find((t) => t.id === val);
        if (!found) return;
        customSpec = sanitizeCustomSpec(found.build());
        selectedCustomId = customSpec.blocks[0]?.id || null;
        commitCustomSpec(true);
        showToast(`Loaded "${found.label}"`);
      }
    });
    customBuilderPanel.appendChild(tmplSel.element);

    // Track Settings
    const trackCard = document.createElement('div');
    trackCard.className = 'custom-inspector-card';
    trackCard.innerHTML = '<div class="custom-inspector-card__head"><span class="custom-inspector-card__title">Track &amp; Walls</span></div>';
    const muSlider = createSliderInput({
      id: 'custom-mu',
      label: 'Track Friction (μ)',
      unit: '',
      min: 0,
      max: 0.5,
      step: 0.01,
      value: customSpec.mu,
      precision: 2,
      onChange: (v) => {
        customSpec.mu = v;
        commitCustomSpec(false);
      }
    });
    const wallRow = document.createElement('div');
    wallRow.className = 'toggle-grid';
    const lwTog = createToggle({
      id: 'custom-lw',
      label: 'Left Wall',
      checked: customSpec.leftWall,
      onChange: (c) => { customSpec.leftWall = c; commitCustomSpec(false); }
    });
    const rwTog = createToggle({
      id: 'custom-rw',
      label: 'Right Wall',
      checked: customSpec.rightWall,
      onChange: (c) => { customSpec.rightWall = c; commitCustomSpec(false); }
    });
    wallRow.appendChild(lwTog.element);
    wallRow.appendChild(rwTog.element);
    const ewSlider = createSliderInput({
      id: 'custom-ewall',
      label: 'Wall Restitution',
      unit: '',
      min: 0,
      max: 1,
      step: 0.05,
      value: customSpec.eWall,
      precision: 2,
      onChange: (v) => { customSpec.eWall = v; commitCustomSpec(false); }
    });
    trackCard.appendChild(muSlider.element);
    trackCard.appendChild(wallRow);
    trackCard.appendChild(ewSlider.element);
    customBuilderPanel.appendChild(trackCard);

    // Body Selector Pills
    const pillsRow = document.createElement('div');
    pillsRow.className = 'custom-vec-pills';
    for (const b of customSpec.blocks) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn custom-vec-pill';
      btn.setAttribute('aria-pressed', String(b.id === selectedCustomId));
      btn.innerHTML = `<span style="width:10px;height:10px;border-radius:50%;background:${b.color};display:inline-block;"></span><span>${b.label}</span>`;
      btn.addEventListener('click', () => {
        selectedCustomId = b.id;
        renderCustomBuilder();
        renderAll();
      });
      pillsRow.appendChild(btn);
    }
    customBuilderPanel.appendChild(pillsRow);

    // Selected Body Inspector
    const sel = customSpec.blocks.find((b) => b.id === selectedCustomId) || customSpec.blocks[0] || null;
    if (sel) {
      selectedCustomId = sel.id;
      const insp = document.createElement('div');
      insp.className = 'custom-inspector-card';
      insp.innerHTML = `<div class="custom-inspector-card__head"><span class="custom-inspector-card__title">Selected Body (${sel.label})</span></div>`;

      // Shape Selector Pills
      const shapeRow = document.createElement('div');
      shapeRow.className = 'custom-vec-pills';
      for (const sh of CUSTOM_SHAPES) {
        const sb = document.createElement('button');
        sb.type = 'button';
        sb.className = 'btn custom-vec-pill';
        sb.textContent = sh.label;
        sb.setAttribute('aria-pressed', String(sel.shape === sh.id));
        sb.addEventListener('click', () => {
          sel.shape = sh.id;
          commitCustomSpec(true);
        });
        shapeRow.appendChild(sb);
      }
      insp.appendChild(shapeRow);

      // Color Swatches
      const colRow = document.createElement('div');
      colRow.className = 'color-chip-row';
      for (const col of CUSTOM_COLORS) {
        const ch = document.createElement('button');
        ch.type = 'button';
        ch.className = 'color-chip';
        ch.style.background = col;
        ch.setAttribute('aria-pressed', String(sel.color === col));
        ch.setAttribute('aria-label', `Color ${col}`);
        ch.addEventListener('click', () => {
          sel.color = col;
          commitCustomSpec(true);
        });
        colRow.appendChild(ch);
      }
      insp.appendChild(colRow);

      // Label input
      const fieldRow = document.createElement('div');
      fieldRow.className = 'custom-field';
      const lblId = 'custom-body-label-input';
      fieldRow.innerHTML = `<label for="${lblId}">Label</label><input id="${lblId}" type="text" maxlength="10" value="${sel.label}">`;
      fieldRow.querySelector('input').addEventListener('input', (e) => {
        sel.label = e.target.value.trim() || sel.label;
        params.customSpec = cloneCustomSpec(customSpec);
        syncURLState(params, schema);
        renderAll();
      });
      insp.appendChild(fieldRow);

      insp.appendChild(createSliderInput({
        id: 'custom-mass',
        label: 'Mass',
        unit: 'kg',
        min: 0.1,
        max: 20,
        step: 0.1,
        value: sel.mass,
        precision: 1,
        onChange: (v) => { sel.mass = v; commitCustomSpec(false); }
      }).element);

      insp.appendChild(createSliderInput({
        id: 'custom-x0',
        label: 'Initial Position (x₀)',
        unit: 'm',
        min: -10,
        max: 10,
        step: 0.1,
        value: sel.x0,
        precision: 1,
        onChange: (v) => { sel.x0 = v; commitCustomSpec(false); }
      }).element);

      insp.appendChild(createSliderInput({
        id: 'custom-v0',
        label: 'Initial Velocity (v₀)',
        unit: 'm/s',
        min: -15,
        max: 15,
        step: 0.2,
        value: sel.v0,
        precision: 1,
        onChange: (v) => { sel.v0 = v; commitCustomSpec(false); }
      }).element);

      insp.appendChild(createSliderInput({
        id: 'custom-e',
        label: 'Body Restitution (e)',
        unit: '',
        min: 0,
        max: 1,
        step: 0.05,
        value: sel.e,
        precision: 2,
        onChange: (v) => { sel.e = v; commitCustomSpec(false); }
      }).element);

      insp.appendChild(createToggle({
        id: 'custom-spring-tog',
        label: 'Spring Bumper on Right Face',
        checked: Boolean(sel.spring),
        onChange: (c) => { sel.spring = c; commitCustomSpec(true); }
      }).element);

      if (sel.spring) {
        insp.appendChild(createSliderInput({
          id: 'custom-k',
          label: 'Spring Stiffness (k)',
          unit: 'N/m',
          min: 20,
          max: 500,
          step: 5,
          value: sel.k || 120,
          precision: 0,
          onChange: (v) => { sel.k = v; commitCustomSpec(false); }
        }).element);
      }

      customBuilderPanel.appendChild(insp);
    }

    updateWorkbenchButtons();
  }

  // Video Auto-Demo Player
  const demoPlayer = createVideoDemoPlayer({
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
      try {
        localStorage.setItem(`collisions-demo-seen-${mode}`, '1');
      } catch {
        // ignore storage restrictions
      }
    }
  });

  function triggerModeVideoDemo(targetMode, force = false) {
    const dbg = isDebugLabels() || (typeof window !== 'undefined' && window.location.search.includes('debug=labels'));
    if (!force && dbg) return;
    const key = `collisions-demo-seen-${targetMode}`;
    if (!force) {
      try {
        if (localStorage.getItem(key) === '1') return;
      } catch {
        // ignore storage errors
      }
    }
    demoPlayer.start(targetMode);
  }

  function setSimulationMode(isCustom, { skipDemo = false } = {}) {
    params.customMode = Boolean(isCustom);
    simLoop.pause();
    btnModeStandard?.setAttribute('aria-pressed', String(!params.customMode));
    btnModeCustom?.setAttribute('aria-pressed', String(params.customMode));
    standardControlsWrap?.classList.toggle('hidden', params.customMode);
    customBuilderPanel?.classList.toggle('hidden', !params.customMode);
    customWorkbenchBar?.classList.toggle('hidden', !params.customMode);
    document.body.classList.toggle('is-custom-mode', params.customMode);
    if (controlsCardTitle) {
      controlsCardTitle.textContent = params.customMode ? 'Custom Builder & Templates' : 'Parameters & Presets';
    }
    const compareCard = compareToggleWrap?.closest('.card');
    if (compareCard) compareCard.classList.toggle('hidden', params.customMode);
    const predictCard = predictV1Input?.closest('.card');
    if (predictCard) predictCard.classList.toggle('hidden', params.customMode);

    if (params.customMode) {
      customSpec = sanitizeCustomSpec(customSpec);
      params.customSpec = cloneCustomSpec(customSpec);
      resetCustomState(customState, customSpec);
      renderCustomBuilder();
      if (!skipDemo) triggerModeVideoDemo('custom', false);
    } else {
      resetState(state, params);
    }
    syncURLState(params, schema);
    clearAndSeedGraphs();
    renderAll();
  }

  btnModeStandard?.addEventListener('click', () => setSimulationMode(false, { skipDemo: true }));
  btnModeCustom?.addEventListener('click', () => setSimulationMode(true, { skipDemo: false }));
  btnReplayDemo?.addEventListener('click', () => triggerModeVideoDemo(params.customMode ? 'custom' : 'standard', true));

  wbAddCart?.addEventListener('click', () => addCustomBody('cart'));
  wbAddSphere?.addEventListener('click', () => addCustomBody('sphere'));
  wbAddCrate?.addEventListener('click', () => addCustomBody('crate'));
  wbToggleSpring?.addEventListener('click', () => {
    const sel = customSpec.blocks.find((b) => b.id === selectedCustomId);
    if (!sel) return;
    sel.spring = !sel.spring;
    commitCustomSpec(true);
  });
  wbDeleteSelected?.addEventListener('click', () => {
    if (customSpec.blocks.length <= 1) return;
    customSpec.blocks = customSpec.blocks.filter((b) => b.id !== selectedCustomId);
    selectedCustomId = customSpec.blocks[0]?.id || null;
    commitCustomSpec(true);
    showToast('Removed body');
  });
  wbClearCanvas?.addEventListener('click', () => {
    customSpec = defaultCustomSpec();
    selectedCustomId = customSpec.blocks[0]?.id || null;
    commitCustomSpec(true);
    showToast('Custom workbench reset');
  });

  // Direct Canvas Pointer Dragging (Standard + Custom) & 2-Finger Pinch Mass/Gap Scaling
  const activePts = new Map();
  let dragTarget = null;
  let pinchStart = null;

  function toCanvasCoords(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (smartboard.isEnabled()) return;
    const pt = toCanvasCoords(e);
    activePts.set(e.pointerId, pt);
    canvas.setPointerCapture(e.pointerId);

    if (activePts.size === 2) {
      const [p1, p2] = [...activePts.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      dragTarget = null;
      if (params.customMode) {
        const sel = customSpec.blocks.find((b) => b.id === selectedCustomId);
        if (sel) pinchStart = { dist: Math.max(12, dist), mass: sel.mass };
      } else {
        pinchStart = { dist: Math.max(12, dist), gap: params.gap };
      }
      return;
    }

    if (params.customMode) {
      const hit = hitTestCustomTrack(customState, pt.x, pt.y);
      if (!hit) return;
      simLoop.pause();
      selectedCustomId = hit.id;
      const specBody = customSpec.blocks.find((b) => b.id === hit.id);
      if (!specBody) return;
      renderCustomBuilder();
      dragTarget = { mode: 'custom', kind: hit.kind, id: hit.id, startX: pt.x, origX0: specBody.x0, origV0: specBody.v0 };
      renderAll();
    } else if (state.hitLayout) {
      const hl = state.hitLayout;
      const velHit = hl.velHandles.find((h) => Math.hypot(pt.x - h.x, pt.y - h.y) <= 26);
      if (velHit) {
        simLoop.pause();
        if (state.t > 0) simLoop.reset();
        dragTarget = { mode: 'std', kind: 'vel', bodyIndex: velHit.bodyIndex, startX: pt.x, baseX: velHit.baseX };
        return;
      }
      const inB1 = pt.x >= hl.b1.leftX - 8 && pt.x <= hl.b1.leftX + hl.b1.wPx + 8 && pt.y >= hl.b1.topY - 8 && pt.y <= hl.groundY + 8;
      const inB2 = pt.x >= hl.b2.leftX - 8 && pt.x <= hl.b2.leftX + hl.b2.wPx + 8 && pt.y >= hl.b2.topY - 8 && pt.y <= hl.groundY + 8;
      if (inB1 || inB2) {
        simLoop.pause();
        if (state.t > 0) simLoop.reset();
        dragTarget = { mode: 'std', kind: 'block', bodyIndex: inB2 ? 2 : 1, startX: pt.x, origGap: params.gap };
      }
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!activePts.has(e.pointerId)) return;
    const pt = toCanvasCoords(e);
    activePts.set(e.pointerId, pt);

    if (activePts.size === 2 && pinchStart) {
      const [p1, p2] = [...activePts.values()];
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const ratio = dist / pinchStart.dist;
      if (params.customMode && pinchStart.mass !== undefined) {
        const sel = customSpec.blocks.find((b) => b.id === selectedCustomId);
        if (sel) {
          sel.mass = Math.round(Math.max(0.1, Math.min(20, pinchStart.mass * ratio)) * 10) / 10;
          commitCustomSpec(true);
        }
      } else if (!params.customMode && pinchStart.gap !== undefined) {
        params.gap = Math.round(Math.max(1, Math.min(10, pinchStart.gap * ratio)) * 5) / 5;
        sliderRefs.gap?.setValue(params.gap, false);
        onParamChanged(true);
      }
      return;
    }

    if (!dragTarget) return;
    if (dragTarget.mode === 'custom') {
      const b = customSpec.blocks.find((item) => item.id === dragTarget.id);
      const tr = customState.lastTransform;
      if (!b || !tr) return;
      if (dragTarget.kind === 'block') {
        const dxM = (pt.x - dragTarget.startX) / Math.max(4, tr.scale);
        b.x0 = Math.round(Math.max(-10, Math.min(10, dragTarget.origX0 + dxM)) * 10) / 10;
      } else if (dragTarget.kind === 'vel') {
        const basePx = tr.width * 0.5 + (b.x0 - tr.worldCenter) * tr.scale;
        const vNew = Math.max(-15, Math.min(15, (pt.x - basePx) / 8.5));
        b.v0 = Math.round(vNew * 5) / 5;
      }
      params.customSpec = cloneCustomSpec(customSpec);
      syncURLState(params, schema);
      resetCustomState(customState, customSpec);
      clearAndSeedGraphs();
      renderAll();
    } else if (dragTarget.mode === 'std' && state.hitLayout) {
      const hl = state.hitLayout;
      if (dragTarget.kind === 'block') {
        const dxM = (pt.x - dragTarget.startX) / Math.max(4, hl.scale);
        const deltaGap = dragTarget.bodyIndex === 1 ? -2 * dxM : 2 * dxM;
        params.gap = Math.round(Math.max(1, Math.min(10, dragTarget.origGap + deltaGap)) * 5) / 5;
        sliderRefs.gap?.setValue(params.gap, false);
        onParamChanged(true);
      } else if (dragTarget.kind === 'vel') {
        const vNew = Math.max(-15, Math.min(15, (pt.x - dragTarget.baseX) / 8.5));
        const val = Math.round(vNew * 5) / 5;
        if (dragTarget.bodyIndex === 1) {
          params.u1 = val;
          sliderRefs.u1?.setValue(val, false);
        } else {
          params.u2 = val;
          sliderRefs.u2?.setValue(val, false);
        }
        onParamChanged(true);
      }
    }
  });

  const endPointerDrag = (e) => {
    activePts.delete(e.pointerId);
    if (activePts.size < 2) pinchStart = null;
    if (dragTarget) {
      if (dragTarget.mode === 'custom') renderCustomBuilder();
      dragTarget = null;
    }
  };
  canvas.addEventListener('pointerup', endPointerDrag);
  canvas.addEventListener('pointercancel', endPointerDrag);

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && demoPlayer.isActive()) {
      demoPlayer.stop(false);
      return;
    }
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === 'Space') {
      e.preventDefault();
      const stopped = params.customMode ? customState.stopped : state.stopped;
      if (stopped) simLoop.reset();
      if (!params.customMode) evaluatePrediction();
      simLoop.toggle();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      if (params.customMode) {
        wbClearCanvas?.click();
      } else {
        resetToDefaults();
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (!params.customMode) evaluatePrediction();
      simLoop.stepFrame();
    } else if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      projectorCtrl.toggle();
    } else if (e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      smartboard.toggle();
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('../../../../sw.js').catch(() => {});
  }

  // Boot
  buildParameterControls();
  buildVectorAndDisplayToggles();
  buildCompareControls();
  buildProblemsTab();
  resizeCanvas();
  setSimulationMode(params.customMode, { skipDemo: true });
}
