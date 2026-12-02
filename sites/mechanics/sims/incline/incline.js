/**
 * incline.js — Block on an Incline Physics Engine, Canvas/FBD Renderer & Controller
 *
 * Implements:
 *   - 4th-order Runge-Kutta (RK4) integration on [s, v, W_app, Heat] along the incline
 *   - Static & kinetic friction with exact v -> 0 transition snapping (zero jitter)
 *   - Normal force clamping N >= 0, horizontal/up/down applied force components
 *   - Closed-form analytic checks: a = g(sinθ - μ_k cosθ), θ_c = atan(μ_s), t_bottom, v_bottom
 *   - Wedge geometry with bottom-left pivot, angle arc, incline ruler, roughness texture
 *   - Touch & mouse draggable top corner to change incline angle dynamically
 *   - Live separate Free-Body Diagram (FBD) canvas + vector overlay toggles
 *   - "Slowly raise the incline" mode & "Ramp applied force" mode (static-to-kinetic jump)
 *   - 6 live Canvas 2D graphs, 6 presets, Predict & Compare ghost modes, Formulas, 3 Problems
 */

import { DEFAULT_FIXED_DT, createRK4Workspace, rk4Step, createFixedStepper } from '../../../../shared/js/integrator.js';
import { createSimLoop } from '../../../../shared/js/simLoop.js';
import { createLiveGraph } from '../../../../shared/js/graph.js';
import { scaleVectorLength, drawVector, createVectorLabeler } from '../../../../shared/js/vectors.js';
import { createSliderInput, createToggle, createSelect } from '../../../../shared/js/controls.js';
import { decodeStateFromURL, syncURLState, copyShareURL } from '../../../../shared/js/urlState.js';
import { initProjectorMode } from '../../../../shared/js/projector.js';
import { captureCanvasPNG, createCanvasRecorder } from '../../../../shared/js/recorder.js';
import { initSmartboardInk } from '../../../../shared/js/smartboard.js';
import { formatNumber, formatWithUnit, formatTime } from '../../../../shared/js/format.js';
import { drawLabBackdrop, drawBrushedMetalRect, drawWoodBlock } from '../../../../shared/js/labStudio.js';
import { createVideoDemoPlayer } from './demoPlayer.js';
import {
  INCLINE_SHAPES,
  CUSTOM_TEMPLATES,
  defaultCustomSpec,
  cloneCustomSpec,
  sanitizeCustomSpec,
  getTrackGeom,
  pointAlongTrack,
  createCustomState,
  resetCustomState,
  stepCustom,
  drawCustom,
  hitTestCustomElement,
  getCustomSummary,
  getCustomFormulaHTML,
  runCustomEnergyConservationTest,
  runInclineHingeTests
} from './customIncline.js';

export const GRAVITY_PRESETS = [
  { id: 'earth', label: 'Earth (9.80 m/s²)', g: 9.8 },
  { id: 'moon', label: 'Moon (1.62 m/s²)', g: 1.62 },
  { id: 'mars', label: 'Mars (3.71 m/s²)', g: 3.71 },
  { id: 'jupiter', label: 'Jupiter (24.79 m/s²)', g: 24.79 },
  { id: 'custom', label: 'Custom g', g: null }
];

export const FORCE_DIRECTIONS = [
  { value: 'up', label: 'Parallel up the incline' },
  { value: 'down', label: 'Parallel down the incline' },
  { value: 'horizontal', label: 'Horizontal (into ramp)' }
];

// Consistent incline vector color palette as specified
export const INCLINE_COLORS = {
  weight: '#dc2626',     // Red
  normal: '#16a34a',     // Green
  friction: '#7c3aed',   // Purple
  applied: '#2563eb',    // Blue
  velocity: '#0d9488',   // Teal
  accel: '#ea580c',      // Orange
  netForce: '#0f172a'    // High-contrast slate
};

export function defineParams() {
  return {
    angle: { type: 'number', min: 0, max: 90, step: 0.5, default: 30, precision: 1 },
    mass: { type: 'number', min: 0.1, max: 20, step: 0.1, default: 5, precision: 2 },
    muS: { type: 'number', min: 0, max: 1.2, step: 0.01, default: 0, precision: 2 },
    muK: { type: 'number', min: 0, max: 1.2, step: 0.01, default: 0, precision: 2 },
    g: { type: 'number', min: 1, max: 30, step: 0.01, default: 9.8, precision: 2 },
    appliedForce: { type: 'number', min: 0, max: 200, step: 0.5, default: 0, precision: 1 },
    forceDir: { type: 'string', default: 'up', allowed: ['up', 'down', 'horizontal'] },
    v0: { type: 'number', min: -10, max: 10, step: 0.1, default: 0, precision: 2 },
    length: { type: 'number', min: 1, max: 10, step: 0.2, default: 6, precision: 1 },
    experiment: { type: 'string', default: 'normal', allowed: ['normal', 'raise', 'ramp-force'] },
    showTexture: { type: 'boolean', default: true },
    showWeight: { type: 'boolean', default: true },
    showWeightComp: { type: 'boolean', default: false },
    showNormal: { type: 'boolean', default: true },
    showFriction: { type: 'boolean', default: true },
    showApplied: { type: 'boolean', default: false },
    showNetForce: { type: 'boolean', default: false },
    showVel: { type: 'boolean', default: false },
    showAccel: { type: 'boolean', default: false },
    showBend: { type: 'boolean', default: false },
    showLabels: { type: 'boolean', default: true },
    showGraphs: { type: 'boolean', default: true },
    showEnergy: { type: 'boolean', default: true },
    showFormula: { type: 'boolean', default: true },
    customMode: { type: 'boolean', default: false },
    customSpec: { type: 'json', default: defaultCustomSpec(), sanitize: sanitizeCustomSpec }
  };
}

export const presets = [
  {
    id: 'frictionless',
    label: 'Frictionless incline',
    params: { angle: 30, mass: 5, muS: 0, muK: 0, g: 9.8, appliedForce: 0, forceDir: 'up', v0: 0, length: 6, experiment: 'normal' },
    compare: false
  },
  {
    id: 'about-to-slide',
    label: 'Block just about to slide',
    params: { angle: 26.5, mass: 4, muS: 0.5, muK: 0.4, g: 9.8, appliedForce: 0, forceDir: 'up', v0: 0, length: 6, experiment: 'raise' },
    compare: false
  },
  {
    id: 'slides-friction',
    label: 'Slides with friction',
    params: { angle: 37, mass: 10, muS: 0.4, muK: 0.3, g: 9.8, appliedForce: 0, forceDir: 'up', v0: 0, length: 5, experiment: 'normal' },
    compare: false
  },
  {
    id: 'pushed-up',
    label: 'Pushed up the incline',
    params: { angle: 30, mass: 4, muS: 0.35, muK: 0.25, g: 9.8, appliedForce: 0, forceDir: 'up', v0: -7.5, length: 6, experiment: 'normal' },
    compare: false
  },
  {
    id: 'moon-vs-earth',
    label: 'Moon vs Earth',
    params: { angle: 30, mass: 5, muS: 0.15, muK: 0.1, g: 1.62, appliedForce: 0, forceDir: 'up', v0: 0, length: 6, experiment: 'normal' },
    compare: true,
    ghost: { angle: 30, mass: 5, muS: 0.15, muK: 0.1, g: 9.8 }
  },
  {
    id: 'rough-at-rest',
    label: 'Rough surface stays at rest',
    params: { angle: 20, mass: 6, muS: 0.65, muK: 0.5, g: 9.8, appliedForce: 0, forceDir: 'up', v0: 0, length: 6, experiment: 'normal' },
    compare: false
  }
];

export const problems = [
  {
    id: 'inc-prob-1',
    level: 'Foundation',
    title: 'Problem 1: Smooth Incline Acceleration & Normal Force',
    question:
      'A 5 kg block is placed at the top of a smooth frictionless 30° incline (μ_s = μ_k = 0, g = 9.8 m/s²). Find the magnitude of the acceleration a down the incline and the normal force N.',
    setupParams: { angle: 30, mass: 5, muS: 0, muK: 0, g: 9.8, appliedForce: 0, forceDir: 'up', v0: 0, length: 6, experiment: 'normal' },
    inputs: [
      { key: 'a', label: 'Acceleration (a)', unit: 'm/s²', answer: 4.90, tolerance: 0.08 },
      { key: 'N', label: 'Normal Force (N)', unit: 'N', answer: 42.44, tolerance: 0.5 }
    ],
    hint:
      'Resolve weight mg along and perpendicular to the surface: mg sin(θ) drives motion down the ramp and N = mg cos(θ) balances the perpendicular component.',
    solutionHtml: `
      <p><strong>1. Acceleration down the smooth incline:</strong></p>
      <p class="mono">a = g sin(30°) = 9.8 × 0.5 = <strong>4.90 m/s²</strong></p>
      <p><strong>2. Normal force perpendicular to the surface:</strong></p>
      <p class="mono">N = m g cos(30°) = 5 × 9.8 × 0.8660 ≈ <strong>42.44 N</strong></p>
    `
  },
  {
    id: 'inc-prob-2',
    level: 'Core',
    title: 'Problem 2: Sliding Down a Rough Incline',
    question:
      'A 10 kg block is released from rest at the top of a L = 5 m incline tilted at θ = 37° with kinetic friction μ_k = 0.3 (use μ_s = 0.4, g = 9.8 m/s²). Find its acceleration a, time t to reach the bottom, and final speed v at the bottom.',
    setupParams: { angle: 37, mass: 10, muS: 0.4, muK: 0.3, g: 9.8, appliedForce: 0, forceDir: 'up', v0: 0, length: 5, experiment: 'normal' },
    inputs: [
      { key: 'a', label: 'Acceleration (a)', unit: 'm/s²', answer: 3.55, tolerance: 0.12 },
      { key: 't', label: 'Time to Bottom (t)', unit: 's', answer: 1.68, tolerance: 0.08 },
      { key: 'v', label: 'Bottom Speed (v)', unit: 'm/s', answer: 5.96, tolerance: 0.15 }
    ],
    hint:
      'First verify tan(37°) ≈ 0.754 > μ_s = 0.4 so the block slides. Then compute a = g(sin θ − μ_k cos θ), t = √(2L / a), and v = √(2aL).',
    solutionHtml: `
      <p><strong>1. Check breakaway &amp; acceleration:</strong> tan(37°) ≈ 0.754 &gt; 0.4 (slides).</p>
      <p class="mono">a = 9.8 × (sin 37° − 0.3 cos 37°) = 9.8 × (0.6018 − 0.2396) ≈ <strong>3.55 m/s²</strong></p>
      <p><strong>2. Time &amp; speed at bottom (L = 5 m):</strong></p>
      <p class="mono">t = √(2L / a) = √(10 / 3.550) ≈ <strong>1.68 s</strong></p>
      <p class="mono">v = √(2aL) = √(2 × 3.550 × 5) ≈ <strong>5.96 m/s</strong></p>
    `
  },
  {
    id: 'inc-prob-3',
    level: 'Advanced',
    title: 'Problem 3: Minimum Force to Hold vs Push Uphill',
    question:
      'A 4 kg block rests on a 45° incline with μ_s = 0.5, μ_k = 0.4, and g = 9.8 m/s². Find (a) the minimum parallel force F_hold up the incline needed to prevent sliding down, and (b) the minimum parallel force F_push needed to push it up at steady constant speed.',
    setupParams: { angle: 45, mass: 4, muS: 0.5, muK: 0.4, g: 9.8, appliedForce: 14, forceDir: 'up', v0: 0, length: 6, experiment: 'normal' },
    inputs: [
      { key: 'Fhold', label: 'Min Force to Hold (F_hold)', unit: 'N', answer: 13.86, tolerance: 0.35 },
      { key: 'Fpush', label: 'Min Force to Push Up (F_push)', unit: 'N', answer: 38.81, tolerance: 0.5 }
    ],
    hint:
      'To just prevent downward slipping, static friction acts UP the incline at μ_s N so F_hold + μ_s N = mg sinθ. To push uphill at constant speed, kinetic friction opposes uphill motion (acts DOWN) so F_push = mg sinθ + μ_k N.',
    solutionHtml: `
      <p><strong>Normal &amp; Gravity component (θ = 45°):</strong></p>
      <p class="mono">mg sin 45° = mg cos 45° = 4 × 9.8 × 0.7071 = <strong>27.72 N</strong></p>
      <p><strong>(a) Prevent sliding down (static friction assists uphill):</strong></p>
      <p class="mono">F_hold = mg sin 45° − μ_s N = 27.72 − 0.5 × 27.72 = <strong>13.86 N</strong></p>
      <p><strong>(b) Constant speed uphill (kinetic friction opposes uphill):</strong></p>
      <p class="mono">F_push = mg sin 45° + μ_k N = 27.72 + 0.4 × 27.72 = <strong>38.81 N</strong></p>
    `
  }
];

function computeInstantForces(angleDeg, mass, muS, muK, g, F, forceDir, v) {
  const rad = (angleDeg * Math.PI) / 180;
  const sinT = Math.sin(rad);
  const cosT = Math.cos(rad);

  const mgSin = mass * g * sinT;
  const mgCos = mass * g * cosT;

  let fPar = 0;
  let fPerp = 0;
  if (forceDir === 'up') {
    fPar = -F;
  } else if (forceDir === 'down') {
    fPar = F;
  } else {
    // Horizontal push into the incline wedge: pushes uphill (-F cosθ) & increases normal (+F sinθ)
    fPar = -F * cosT;
    fPerp = F * sinT;
  }

  const N = Math.max(0, mgCos + fPerp);
  const driving = mgSin + fPar;
  const maxStatic = muS * N;
  const kineticMag = muK * N;

  let friction = 0;
  let frictionType = 'none';
  if (muS <= 1e-9 && muK <= 1e-9) {
    friction = 0;
    frictionType = 'none';
  } else if (Math.abs(v) < 1e-7) {
    if (Math.abs(driving) <= maxStatic + 1e-9) {
      friction = -driving;
      frictionType = 'static';
    } else {
      friction = -Math.sign(driving) * kineticMag;
      frictionType = 'kinetic';
    }
  } else {
    friction = -Math.sign(v) * kineticMag;
    frictionType = 'kinetic';
  }

  const fNet = driving + friction;
  const accel = mass > 0 ? fNet / mass : 0;

  return {
    rad,
    sinT,
    cosT,
    mgSin,
    mgCos,
    fPar,
    fPerp,
    N,
    driving,
    maxStatic,
    kineticMag,
    friction,
    frictionType,
    fNet,
    accel
  };
}

/**
 * Computes closed-form analytic incline expectations.
 */
export function computeAnalytic(params, s0 = 0) {
  const { angle, mass, muS, muK, g, appliedForce, forceDir, v0, length } = params;
  const thetaC = (Math.atan(muS) * 180) / Math.PI;
  const f = computeInstantForces(angle, mass, muS, muK, g, appliedForce, forceDir, v0);

  const staysAtRest = Math.abs(v0) < 1e-7 && f.frictionType === 'static';
  const accelEq = staysAtRest ? 0 : f.accel;

  let tBottom = Infinity;
  let vBottom = 0;
  const distDown = Math.max(0, length - s0);
  if (Math.abs(v0) >= 0 && accelEq > 1e-7) {
    const disc = v0 * v0 + 2 * accelEq * distDown;
    if (disc >= 0) {
      tBottom = (-v0 + Math.sqrt(disc)) / accelEq;
      vBottom = Math.sqrt(disc);
    }
  }

  return {
    thetaC,
    normalEq: f.N,
    drivingEq: f.driving,
    frictionEq: f.friction,
    frictionTypeEq: f.frictionType,
    accelEq,
    staysAtRest,
    tBottom,
    vBottom,
    freeAccelEq: Math.max(0, g * (f.sinT - muK * f.cosT))
  };
}

function resolveStartS(params) {
  if (params.experiment === 'raise') {
    return 0;
  }
  if (params.experiment === 'ramp-force') {
    return params.length * 0.5;
  }
  const f = computeInstantForces(
    params.angle,
    params.mass,
    params.muS,
    params.muK,
    params.g,
    params.appliedForce,
    params.forceDir,
    params.v0
  );
  if (params.v0 < -1e-6 || (Math.abs(params.v0) < 1e-6 && f.frictionType !== 'static' && f.accel < -1e-6)) {
    return params.length;
  }
  return 0;
}

/**
 * RK4 derivatives for [s, v, W_app, Heat].
 */
function inclineDeriv(yVec, _t, out, ctxParams) {
  const v = yVec[1];
  const f = computeInstantForces(
    ctxParams.curAngle,
    ctxParams.mass,
    ctxParams.muS,
    ctxParams.muK,
    ctxParams.g,
    ctxParams.curForce,
    ctxParams.forceDir,
    v
  );
  out[0] = v;
  out[1] = f.accel;
  out[2] = f.fPar * v;
  out[3] = Math.abs(f.friction) * Math.abs(v);
}

export function createState(params) {
  const state = {
    y: new Float64Array(4), // [s, v, W_app, Heat]
    rk4ws: createRK4Workspace(4),
    t: 0,
    s0: 0,
    s: 0,
    v: 0,
    a: 0,
    curAngle: params.angle,
    curForce: params.appliedForce,
    breakawayAngle: null,

    normal: 0,
    friction: 0,
    frictionType: 'static',
    driving: 0,
    fPar: 0,
    fNet: 0,
    mgSin: 0,
    mgCos: 0,

    ke: 0,
    pe: 0,
    heat: 0,
    totalE: 0,
    initialE: 0,
    workGrav: 0,
    workFric: 0,
    workApp: 0,
    energyError: 0,

    stopped: false,
    stopReason: '',
    stopMsg: '',

    // Scratch param object passed to RK4 without per-step allocation
    stepCtx: {
      curAngle: params.angle,
      mass: params.mass,
      muS: params.muS,
      muK: params.muK,
      g: params.g,
      curForce: params.appliedForce,
      forceDir: params.forceDir
    },

    // Pre-allocated tuples for 6 Live Graphs
    gS: [0],
    gV: [0],
    gA: [0],
    gForces: [0, 0, 0],
    gEng: [0, 0, 0, 0],
    gFvsF: [0],

    lastGeom: {
      pivotPx: 80,
      groundPx: 340,
      topPxX: 300,
      topPxY: 160,
      pxPerMeter: 50
    }
  };

  resetState(state, params);
  return state;
}

function updateDerived(state, params) {
  const angleDeg = state.curAngle;
  const appForce = state.curForce;
  const f = computeInstantForces(
    angleDeg,
    params.mass,
    params.muS,
    params.muK,
    params.g,
    appForce,
    params.forceDir,
    state.y[1]
  );

  state.s = state.y[0];
  state.v = state.y[1];
  state.workApp = state.y[2];
  state.heat = state.y[3];
  state.workFric = -state.heat;

  state.normal = f.N;
  state.friction = f.friction;
  state.frictionType = f.frictionType;
  state.driving = f.driving;
  state.fPar = f.fPar;
  state.fNet = f.fNet;
  state.a = f.accel;
  state.mgSin = f.mgSin;
  state.mgCos = f.mgCos;

  const hCur = (params.length - state.s) * f.sinT;
  state.ke = 0.5 * params.mass * state.v * state.v;
  state.pe = params.mass * params.g * hCur;
  state.totalE = state.ke + state.pe + state.heat;
  state.workGrav = params.mass * params.g * (state.s - state.s0) * f.sinT;
  state.energyError = Math.abs(state.totalE - state.workApp - state.initialE);

  state.gS[0] = state.s;
  state.gV[0] = state.v;
  state.gA[0] = state.a;
  state.gForces[0] = state.normal;
  state.gForces[1] = Math.abs(state.friction);
  state.gForces[2] = Math.abs(state.driving);
  state.gEng[0] = state.ke;
  state.gEng[1] = state.pe;
  state.gEng[2] = state.heat;
  state.gEng[3] = state.totalE;
  state.gFvsF[0] = Math.abs(state.friction);
}

export function resetState(state, params) {
  state.t = 0;
  state.curAngle = params.experiment === 'raise' ? 0 : params.angle;
  state.curForce = params.experiment === 'ramp-force' ? 0 : params.appliedForce;
  state.breakawayAngle = null;

  const sStart = resolveStartS(params);
  state.s0 = sStart;
  state.y[0] = sStart;
  state.y[1] = params.experiment === 'normal' ? params.v0 : 0;
  state.y[2] = 0;
  state.y[3] = 0;

  state.stopped = false;
  state.stopReason = '';
  state.stopMsg = '';

  const rad = (state.curAngle * Math.PI) / 180;
  state.initialE =
    0.5 * params.mass * state.y[1] * state.y[1] +
    params.mass * params.g * (params.length - sStart) * Math.sin(rad);

  updateDerived(state, params);
}

/**
 * Advances incline physics by one fixed RK4 substep dt with jitter-free v -> 0 transition.
 */
export function step(state, dt, params, options = { checkStops: true }) {
  if (state.stopped && options.checkStops) return false;

  // Dynamic parameter ramps for interactive classroom experiments
  if (params.experiment === 'raise') {
    state.curAngle = Math.min(89.5, state.curAngle + dt * 4.5);
  } else if (params.experiment === 'ramp-force') {
    state.curForce = Math.min(200, state.curForce + dt * 12.0);
  }

  const ctx = state.stepCtx;
  ctx.curAngle = state.curAngle;
  ctx.mass = params.mass;
  ctx.muS = params.muS;
  ctx.muK = params.muK;
  ctx.g = params.g;
  ctx.curForce = state.curForce;
  ctx.forceDir = params.forceDir;

  const prevS = state.y[0];
  const prevV = state.y[1];
  const prevW = state.y[2];
  const prevH = state.y[3];

  const fStart = computeInstantForces(
    ctx.curAngle,
    ctx.mass,
    ctx.muS,
    ctx.muK,
    ctx.g,
    ctx.curForce,
    ctx.forceDir,
    prevV
  );

  // Check breakaway angle in "Slowly raise the incline" mode
  if (params.experiment === 'raise' && state.breakawayAngle === null && fStart.frictionType !== 'static' && Math.abs(fStart.accel) > 1e-4) {
    state.breakawayAngle = state.curAngle;
  }

  // Case 1: Block starts at rest and static friction holds
  if (Math.abs(prevV) < 1e-7 && fStart.frictionType === 'static') {
    state.y[1] = 0;
    state.t += dt;
    updateDerived(state, params);
    if (options.checkStops && params.experiment === 'normal') {
      state.stopped = true;
      state.stopReason = 'static-hold';
      state.stopMsg = 'Block stays at rest: static friction is enough';
      return false;
    }
    return params.experiment !== 'raise' || state.curAngle < 89.5 ? true : false;
  }

  // Advance with RK4
  rk4Step(state.y, state.t, dt, inclineDeriv, state.rk4ws, ctx);

  // Case 2: Velocity reversed or hit zero inside step -> snap smoothly to v = 0 & re-check static!
  if ((prevV > 1e-7 && state.y[1] <= 0) || (prevV < -1e-7 && state.y[1] >= 0)) {
    const denom = Math.abs(prevV) + Math.abs(state.y[1]);
    const alpha = denom > 1e-12 ? Math.max(0, Math.min(1, Math.abs(prevV) / denom)) : 1;

    // Rewind & integrate exact sub-step alpha * dt cleanly to v = 0
    state.y[0] = prevS;
    state.y[1] = prevV;
    state.y[2] = prevW;
    state.y[3] = prevH;
    if (alpha > 1e-9) {
      rk4Step(state.y, state.t, alpha * dt, inclineDeriv, state.rk4ws, ctx);
    }
    state.y[1] = 0;

    const fAtZero = computeInstantForces(
      ctx.curAngle,
      ctx.mass,
      ctx.muS,
      ctx.muK,
      ctx.g,
      ctx.curForce,
      ctx.forceDir,
      0
    );

    if (fAtZero.frictionType === 'static') {
      state.t += alpha * dt;
      updateDerived(state, params);
      if (options.checkStops && params.experiment === 'normal') {
        state.stopped = true;
        state.stopReason = 'stopped-friction';
        state.stopMsg = 'Stopped cleanly: static friction holds the block';
        return false;
      }
      state.t += (1 - alpha) * dt;
      return true;
    }

    // Reversal: static cannot hold at rest -> continue sliding for remaining (1 - alpha) * dt
    const remDt = (1 - alpha) * dt;
    if (remDt > 1e-9) {
      rk4Step(state.y, state.t + alpha * dt, remDt, inclineDeriv, state.rk4ws, ctx);
    }
  }

  state.t += dt;

  // Case 3: Boundary checks (s >= L bottom or s <= 0 top)
  if (options.checkStops) {
    if (state.y[0] >= params.length && state.y[1] > 0) {
      const ds = state.y[0] - prevS;
      const alpha = ds > 1e-9 ? Math.max(0, Math.min(1, (params.length - prevS) / ds)) : 1;
      state.y[0] = prevS;
      state.y[1] = prevV;
      state.y[2] = prevW;
      state.y[3] = prevH;
      if (alpha > 1e-9) {
        rk4Step(state.y, state.t - dt, alpha * dt, inclineDeriv, state.rk4ws, ctx);
      }
      state.y[0] = params.length;
      state.t = (state.t - dt) + alpha * dt;
      state.stopped = true;
      state.stopReason = 'bottom';
      state.stopMsg = state.breakawayAngle !== null
        ? `Started sliding at θ = ${state.breakawayAngle.toFixed(2)}° • Reached bottom at v = ${state.y[1].toFixed(2)} m/s`
        : `Reached bottom (s = ${params.length.toFixed(1)} m) at t = ${state.t.toFixed(2)} s, v = ${state.y[1].toFixed(2)} m/s`;
      updateDerived(state, params);
      return false;
    }

    if (state.y[0] <= 0 && state.y[1] < 0) {
      const ds = prevS - state.y[0];
      const alpha = ds > 1e-9 ? Math.max(0, Math.min(1, prevS / ds)) : 1;
      state.y[0] = prevS;
      state.y[1] = prevV;
      state.y[2] = prevW;
      state.y[3] = prevH;
      if (alpha > 1e-9) {
        rk4Step(state.y, state.t - dt, alpha * dt, inclineDeriv, state.rk4ws, ctx);
      }
      state.y[0] = 0;
      state.t = (state.t - dt) + alpha * dt;
      state.stopped = true;
      state.stopReason = 'top';
      state.stopMsg = `Reached top of incline (s = 0 m) at t = ${state.t.toFixed(2)} s, v = ${Math.abs(state.y[1]).toFixed(2)} m/s`;
      updateDerived(state, params);
      return false;
    }
  }

  updateDerived(state, params);
  return true;
}

export function getGraphData(state) {
  return {
    s: state.gS,
    v: state.gV,
    a: state.gA,
    forces: state.gForces,
    eng: state.gEng,
    fvsf: state.gFvsF
  };
}

function getWedgeMargins(L) {
  return {
    topLeadM: Math.max(0.75, 0.22 * L),
    botLeadM: Math.max(0.45, 0.08 * L)
  };
}

function drawInclineWedge(ctx, pivotX, groundY, L, angleDeg, pxPerM, opts) {
  const {
    structColor,
    fillAlpha = 0.11,
    dashed = false,
    muS = 0,
    showTexture = false,
    showRuler = false,
    mutedColor = '#64748b',
    projector = false,
    isDark = false
  } = opts;
  const rad = (angleDeg * Math.PI) / 180;
  const { topLeadM, botLeadM } = getWedgeMargins(L);
  const totalWedgeM = topLeadM + L + botLeadM;
  const slopeLenPx = totalWedgeM * pxPerM;
  const topX = pivotX + Math.cos(rad) * slopeLenPx;
  const topY = groundY - Math.sin(rad) * slopeLenPx;

  ctx.save();
  if (dashed) ctx.setLineDash([6, 5]);

  // Shadow & vertical telescoping steel support strut under the ramp
  if (!dashed) {
    if (!projector) {
      // Soft contact shadow under wedge base
      const shGrad = ctx.createLinearGradient(0, groundY - 6, 0, groundY + 4);
      shGrad.addColorStop(0, 'rgba(15, 23, 42, 0.04)');
      shGrad.addColorStop(1, 'rgba(15, 23, 42, 0.22)');
      ctx.fillStyle = shGrad;
      ctx.fillRect(pivotX, groundY - 4, Math.max(10, topX - pivotX + 8), 5);
    }

    // Telescoping vertical brushed-steel support strut at tip
    if (groundY - topY > 18) {
      drawBrushedMetalRect(ctx, topX - 5, topY + 2, 10, groundY - topY - 2, {
        vertical: true,
        radius: 2,
        tint: 'steel',
        isDark,
        projector
      });
      // Locking clamp collar halfway down strut
      const midY = topY + (groundY - topY) * 0.45;
      drawBrushedMetalRect(ctx, topX - 9, midY - 4, 18, 8, {
        radius: 2,
        tint: 'darkIron',
        isDark,
        projector
      });
      // Foot flange resting on bench
      drawBrushedMetalRect(ctx, topX - 16, groundY - 7, 32, 7, {
        radius: 2,
        tint: 'darkIron',
        isDark,
        projector,
        bolts: true
      });
    }

    // Horizontal aluminum base bar linking hinge pivot to strut foot
    drawBrushedMetalRect(ctx, pivotX, groundY - 5, Math.max(20, topX - pivotX), 6, {
      radius: 2,
      tint: 'darkIron',
      isDark,
      projector
    });

    // Rotated laminated hardwood / anodized ramp beam whose top edge IS the physics track
    const plankT = projector ? 8 : 13;
    ctx.save();
    ctx.translate(pivotX, groundY);
    ctx.rotate(-rad);
    drawWoodBlock(ctx, 0, 0, slopeLenPx, plankT, { radius: 3, accentColor: '#475569', projector });
    ctx.restore();

    // Brass hinge clevis plate at bottom-left pivot
    if (!projector) {
      drawBrushedMetalRect(ctx, pivotX - 10, groundY - 10, 20, 12, {
        radius: 4,
        tint: 'brass',
        isDark,
        bolts: true
      });
    }
  } else {
    // Compare dashed outline
    ctx.strokeStyle = structColor;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(pivotX, groundY);
    ctx.lineTo(topX, topY);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Sandpaper roughness texture along full slope surface (denser spacing for higher muS)
  if (showTexture && muS > 0.01 && !dashed) {
    const numTeeth = Math.min(54, Math.max(8, Math.round(8 + muS * 36)));
    const inX = Math.sin(rad);
    const inY = Math.cos(rad);
    ctx.strokeStyle = '#7c3aed';
    ctx.globalAlpha = 0.72;
    ctx.lineWidth = 1.4;
    for (let i = 1; i < numTeeth; i++) {
      const f = i / numTeeth;
      const sx = pivotX + Math.cos(rad) * slopeLenPx * f;
      const sy = groundY - Math.sin(rad) * slopeLenPx * f;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + inX * 5.5 - Math.cos(rad) * 2.5, sy + inY * 5.5 + Math.sin(rad) * 2.5);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  // Ruler ticks strictly along the physics slide track (s = 0 .. L)
  if (showRuler && !dashed) {
    const inX = Math.sin(rad);
    const inY = Math.cos(rad);
    ctx.strokeStyle = projector ? mutedColor : '#f8fafc';
    ctx.lineWidth = 1.35;
    const step = L > 6 ? 2 : 1;
    for (let m = 0; m <= L + 0.01; m += step) {
      const distM = botLeadM + (L - m);
      const px = pivotX + Math.cos(rad) * distM * pxPerM;
      const py = groundY - Math.sin(rad) * distM * pxPerM;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + inX * 6, py + inY * 6);
      ctx.stroke();
    }
  }
  ctx.restore();

  return { topX, topY, rad, topLeadM, botLeadM, totalWedgeM };
}

/**
 * Renders the main Block-on-an-Incline canvas with draggable top corner & collision-free vector labels.
 */
export function draw(ctx, state, layout, opts) {
  const { width, height, dpr } = layout;
  const {
    params,
    toggles,
    compareEnabled,
    ghostState,
    ghostParams,
    projector,
    draggingAngle,
    hoverAngle,
    hasDraggedAngle = false,
    labeler,
    themeStyles
  } = opts;

  const bgColor = themeStyles.bgCanvas;
  const structColor = themeStyles.structure;
  const mutedColor = themeStyles.textMuted;
  const floorColor = themeStyles.floor;
  const ghostColor = themeStyles.ghost;
  const textColor = themeStyles.textPrimary;
  const labelBg = projector ? 'rgba(7, 13, 28, 0.94)' : themeStyles.labelBg;
  const isDark =
    projector ||
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (document.documentElement.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const L = params.length;
  const { topLeadM, botLeadM } = getWedgeMargins(L);
  const totalWedgeM = topLeadM + L + botLeadM;

  // Compute auto-fit scale: ~70% width at shallow angles while always fitting vertically up to 90 deg
  const curRad = (state.curAngle * Math.PI) / 180;
  let reqWM = Math.max(0.24 * totalWedgeM, Math.cos(curRad) * totalWedgeM);
  let reqHM = Math.max(0.18 * totalWedgeM, Math.sin(curRad) * totalWedgeM);
  if (compareEnabled && ghostState && ghostParams) {
    const gm = getWedgeMargins(ghostParams.length);
    const gTotal = gm.topLeadM + ghostParams.length + gm.botLeadM;
    const gRad = (ghostState.curAngle * Math.PI) / 180;
    reqWM = Math.max(reqWM, Math.cos(gRad) * gTotal);
    reqHM = Math.max(reqHM, Math.sin(gRad) * gTotal);
  }

  const padTop = projector ? 68 : 56;
  const padBottom = projector ? 124 : 112;
  const targetW = Math.max(120, width * 0.7);
  const availH = Math.max(110, height - padTop - padBottom);
  const pxPerMeter = Math.min(targetW / reqWM, availH / reqHM);

  const wedgePxW = Math.cos(curRad) * totalWedgeM * pxPerMeter;
  const minPivotX = width < 460 ? 30 : 48;
  const pivotPx = Math.max(minPivotX, Math.round((width - wedgePxW) * 0.44));
  const groundPx = height - padBottom;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabBackdrop(ctx, width, height, { style: 'studio', isDark, projector, groundY: groundPx });

  // Compare Ghost Incline & Ghost Block
  if (compareEnabled && ghostState && ghostParams) {
    const gRad = (ghostState.curAngle * Math.PI) / 180;
    const gm = getWedgeMargins(ghostParams.length);
    const gTotal = gm.topLeadM + ghostParams.length + gm.botLeadM;
    drawInclineWedge(ctx, pivotPx, groundPx, ghostParams.length, ghostState.curAngle, pxPerMeter, {
      structColor: ghostColor,
      floorColor,
      fillAlpha: 0.06,
      dashed: true,
      projector
    });
    const gSize = projector ? 32 : 26;
    const gHalfM = (gSize * 0.65) / Math.max(1, pxPerMeter);
    const gDist = Math.max(
      Math.min(gTotal * 0.45, gHalfM + 0.03),
      Math.min(gTotal - gHalfM - 0.03, gm.botLeadM + Math.max(0, ghostParams.length - ghostState.s))
    );
    const gSurfX = pivotPx + Math.cos(gRad) * gDist * pxPerMeter;
    const gSurfY = groundPx - Math.sin(gRad) * gDist * pxPerMeter;
    const gBx = gSurfX - Math.sin(gRad) * (gSize * 0.5);
    const gBy = gSurfY - Math.cos(gRad) * (gSize * 0.5);

    ctx.save();
    ctx.translate(gBx, gBy);
    ctx.rotate(-gRad);
    ctx.fillStyle = ghostColor;
    ctx.strokeStyle = mutedColor;
    ctx.setLineDash([4, 3]);
    ctx.lineWidth = 1.8;
    ctx.fillRect(-gSize * 0.65, -gSize * 0.5, gSize * 1.3, gSize);
    ctx.strokeRect(-gSize * 0.65, -gSize * 0.5, gSize * 1.3, gSize);
    ctx.restore();
  }

  // Primary Incline Wedge
  const { topX, topY, rad } = drawInclineWedge(
    ctx,
    pivotPx,
    groundPx,
    L,
    state.curAngle,
    pxPerMeter,
    {
      structColor,
      floorColor,
      fillAlpha: 0.11,
      muS: params.muS,
      showTexture: toggles.showTexture,
      showRuler: true,
      mutedColor,
      projector,
      isDark
    }
  );

  state.lastGeom.pivotPx = pivotPx;
  state.lastGeom.groundPx = groundPx;
  state.lastGeom.topPxX = topX;
  state.lastGeom.topPxY = topY;
  state.lastGeom.pxPerMeter = pxPerMeter;

  // Angle Arc & Degree Label at bottom-left pivot
  if (state.curAngle > 0.5) {
    const arcR = Math.max(24, Math.min(54, totalWedgeM * pxPerMeter * 0.24));
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pivotPx, groundPx, arcR, -rad, 0, false);
    ctx.stroke();

    ctx.fillStyle = '#2563eb';
    ctx.font = `700 ${projector ? 13.5 : 11.5}px Inter, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const midA = -rad * 0.45;
    ctx.fillText(
      `θ=${state.curAngle.toFixed(1)}°`,
      pivotPx + Math.cos(midA) * (arcR + 8),
      groundPx + Math.sin(midA) * (arcR + 8)
    );
    ctx.restore();
  }

  // Circular Draggable Angle Handle at top apex (hint text hides after first drag)
  ctx.save();
  const knobR = draggingAngle || hoverAngle ? 9 : 7;
  ctx.fillStyle = draggingAngle ? '#1d4ed8' : (hoverAngle ? '#2563eb' : structColor);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(topX, topY, knobR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  if (toggles.showLabels && !hasDraggedAngle) {
    ctx.fillStyle = mutedColor;
    ctx.font = `600 ${projector ? 12 : 10.5}px Inter, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const hintX = Math.min(width - 48, topX + knobR + 6);
    const hintY = Math.max(16, topY - 4);
    ctx.fillText('Drag θ', hintX, hintY);
  }
  ctx.restore();

  // Oriented Block clamped strictly inside surface ends (starts ~17% below apex)
  const blockH = (projector ? 34 : 26) + Math.min(12, params.mass * 0.55);
  const blockW = blockH * 1.38;
  const halfBlockM = (blockW * 0.5) / Math.max(1, pxPerMeter);
  const rawDistM = botLeadM + Math.max(0, L - state.s);
  const distFromBottom = Math.max(
    Math.min(totalWedgeM * 0.45, halfBlockM + 0.03),
    Math.min(totalWedgeM - halfBlockM - 0.03, rawDistM)
  );
  const surfX = pivotPx + Math.cos(rad) * distFromBottom * pxPerMeter;
  const surfY = groundPx - Math.sin(rad) * distFromBottom * pxPerMeter;
  const bx = surfX - Math.sin(rad) * (blockH * 0.5);
  const by = surfY - Math.cos(rad) * (blockH * 0.5);

  ctx.save();
  ctx.translate(bx, by);
  ctx.rotate(-rad);
  if (!projector) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.25)';
    ctx.fillRect(-blockW * 0.48, blockH * 0.5 - 2, blockW * 0.96, 4);
  }
  drawWoodBlock(ctx, -blockW * 0.5, -blockH * 0.5, blockW, blockH, {
    radius: 5,
    accentColor: '#2563eb',
    projector
  });

  // Recessed contrast badge + Mass label inside rotated block
  if (!projector) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(-21, -10, 42, 20, 4);
    ctx.fill();
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 ${projector ? 13 : 11}px Inter, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${params.mass.toFixed(1)}kg`, 0, 0.5);
  ctx.restore();

  // Unit vectors in screen coordinates (+down slope, +outward normal)
  const downUx = -Math.cos(rad);
  const downUy = Math.sin(rad);
  const normUx = -Math.sin(rad);
  const normUy = -Math.cos(rad);

  const bounds = { width, height, pad: 8 };
  const fontSize = projector ? 13.5 : 11.5;
  // Single global force scale across scene
  const fPxPerN = Math.max(0.85, Math.min(2.3, 92 / Math.max(20, params.mass * params.g * 1.25)));

  const obstacles = [
    { kind: 'obb', cx: bx, cy: by, w: blockW, h: blockH, angleRad: -rad, margin: 8, label: 'block' },
    { kind: 'circle', cx: topX, cy: topY, r: hasDraggedAngle ? 14 : 26, label: 'knob' }
  ];
  if (state.curAngle > 0.5) {
    obstacles.push({ kind: 'circle', cx: pivotPx + 24, cy: groundPx - 14, r: 22, label: 'angleArc' });
  }
  if (labeler) {
    labeler.beginFrame({ bounds, obstacles, labelBg, projector });
  }

  // Weight Decomposition Triangle (mg cos & mg sin) offset beside block (OFF by default)
  if (toggles.showWeightComp && state.curAngle >= 2.0) {
    const cosLen = scaleVectorLength(state.mgCos, fPxPerN, 16, 100);
    const sinLen = scaleVectorLength(state.mgSin, fPxPerN, 16, 100);
    // Offset laterally beside block toward whichever slope side has more room
    const sideSign = state.s > L * 0.55 ? -1 : 1;
    const compX = bx + sideSign * downUx * (blockW * 0.72 + 18) + normUx * (blockH * 0.15);
    const compY = by + sideSign * downUy * (blockW * 0.72 + 18) + normUy * (blockH * 0.15);
    if (cosLen > 0) {
      drawVector(ctx, {
        x: compX, y: compY, dx: -normUx * cosLen, dy: -normUy * cosLen,
        color: INCLINE_COLORS.weight,
        shortLabel: 'mg cosθ',
        fullLabel: `mg cosθ = ${state.mgCos.toFixed(1)} N`,
        labelKey: 'mgCos',
        showLabel: toggles.showLabels, labelSide: 'right', lineWidth: 2, dashed: true,
        bounds, labelBg, labeler, projector, fontSize
      });
    }
    if (sinLen > 0) {
      const tipCosX = compX - normUx * cosLen;
      const tipCosY = compY - normUy * cosLen;
      drawVector(ctx, {
        x: tipCosX, y: tipCosY, dx: downUx * sinLen, dy: downUy * sinLen,
        color: INCLINE_COLORS.weight,
        shortLabel: 'mg sinθ',
        fullLabel: `mg sinθ = ${state.mgSin.toFixed(1)} N`,
        labelKey: 'mgSin',
        showLabel: toggles.showLabels, labelSide: 'bottom', lineWidth: 2, dashed: true,
        bounds, labelBg, labeler, projector, fontSize
      });
    }
  }

  // Weight Vector (Red) from block center of mass
  if (toggles.showWeight) {
    const wMag = params.mass * params.g;
    const wLen = scaleVectorLength(wMag, fPxPerN, 22, 115);
    drawVector(ctx, {
      x: bx, y: by, dx: 0, dy: wLen,
      color: INCLINE_COLORS.weight,
      shortLabel: 'mg',
      fullLabel: `mg = ${wMag.toFixed(1)} N`,
      labelKey: 'mg',
      showLabel: toggles.showLabels, labelSide: 'left', lineWidth: 3,
      bounds, labelBg, labeler, projector, fontSize
    });
  }

  // Normal Force (Green) from center of contact face outward past block top
  if (toggles.showNormal && state.normal > 0.05) {
    const rawNLen = scaleVectorLength(state.normal, fPxPerN, 22, 115);
    const nLen = Math.max(blockH + 22, rawNLen);
    drawVector(ctx, {
      x: surfX, y: surfY, dx: normUx * nLen, dy: normUy * nLen,
      color: INCLINE_COLORS.normal,
      shortLabel: 'N',
      fullLabel: `N = ${state.normal.toFixed(1)} N`,
      labelKey: 'N',
      showLabel: toggles.showLabels, labelSide: 'top', lineWidth: 3,
      bounds, labelBg, labeler, projector, fontSize
    });
  }

  // Friction Force (Purple) from contact face edge along surface
  if (toggles.showFriction && Math.abs(state.friction) > 0.05) {
    const fLen = scaleVectorLength(Math.abs(state.friction), fPxPerN, 20, 105);
    const fSign = Math.sign(state.friction); // + = down slope, - = up slope
    const fAnchorX = surfX + fSign * downUx * (blockW * 0.42) + normUx * 2;
    const fAnchorY = surfY + fSign * downUy * (blockW * 0.42) + normUy * 2;
    drawVector(ctx, {
      x: fAnchorX, y: fAnchorY,
      dx: fSign * downUx * fLen, dy: fSign * downUy * fLen,
      color: INCLINE_COLORS.friction,
      shortLabel: 'f',
      fullLabel: `f = ${Math.abs(state.friction).toFixed(1)} N`,
      labelKey: 'f',
      showLabel: toggles.showLabels, labelSide: fSign < 0 ? 'top' : 'bottom', lineWidth: 3,
      bounds, labelBg, labeler, projector, fontSize
    });
  }

  // Applied Force (Blue) from pushed block side face
  if (toggles.showApplied && state.curForce > 0.05) {
    const aLen = scaleVectorLength(state.curForce, fPxPerN, 22, 110);
    let ax = bx;
    let ay = by;
    let dx = 0;
    let dy = 0;
    if (params.forceDir === 'up') {
      ax = bx - downUx * (blockW * 0.5);
      ay = by - downUy * (blockW * 0.5);
      dx = -downUx * aLen;
      dy = -downUy * aLen;
    } else if (params.forceDir === 'down') {
      ax = bx + downUx * (blockW * 0.5);
      ay = by + downUy * (blockW * 0.5);
      dx = downUx * aLen;
      dy = downUy * aLen;
    } else {
      ax = bx + blockW * 0.5 * Math.cos(rad);
      ay = by - blockW * 0.5 * Math.sin(rad);
      dx = aLen;
      dy = 0;
    }
    drawVector(ctx, {
      x: ax, y: ay, dx, dy,
      color: INCLINE_COLORS.applied,
      shortLabel: 'F',
      fullLabel: `F = ${state.curForce.toFixed(1)} N`,
      labelKey: 'F',
      showLabel: toggles.showLabels, labelSide: 'right', lineWidth: 3,
      bounds, labelBg, labeler, projector, fontSize
    });
  }

  // Net Force (Slate dashed) offset clearly outside block
  if (toggles.showNetForce && Math.abs(state.fNet) > 0.05) {
    const nfLen = scaleVectorLength(Math.abs(state.fNet), fPxPerN, 20, 100);
    const sgn = Math.sign(state.fNet);
    drawVector(ctx, {
      x: bx + normUx * (blockH * 0.72), y: by + normUy * (blockH * 0.72),
      dx: sgn * downUx * nfLen, dy: sgn * downUy * nfLen,
      color: textColor,
      shortLabel: 'F_net',
      fullLabel: `F_net = ${Math.abs(state.fNet).toFixed(1)} N`,
      labelKey: 'F_net',
      showLabel: toggles.showLabels, labelSide: 'top', lineWidth: 2.4, dashed: true,
      bounds, labelBg, labeler, projector, fontSize
    });
  }

  // Velocity (Teal) & Acceleration (Orange) offset cleanly above the block
  if (toggles.showVel && Math.abs(state.v) > 0.03) {
    const vLen = scaleVectorLength(state.v, 11, 22, 95);
    const vSgn = Math.sign(state.v);
    drawVector(ctx, {
      x: bx + normUx * (blockH * 0.96), y: by + normUy * (blockH * 0.96),
      dx: vSgn * downUx * vLen, dy: vSgn * downUy * vLen,
      color: INCLINE_COLORS.velocity,
      shortLabel: 'v',
      fullLabel: `v = ${Math.abs(state.v).toFixed(2)} m/s`,
      labelKey: 'v',
      showLabel: toggles.showLabels, labelSide: 'top', lineWidth: 2.8,
      bounds, labelBg, labeler, projector, fontSize
    });
  }

  if (toggles.showAccel && Math.abs(state.a) > 0.03) {
    const aLen = scaleVectorLength(state.a, 10, 22, 90);
    const aSgn = Math.sign(state.a);
    drawVector(ctx, {
      x: bx + normUx * (blockH * 1.44), y: by + normUy * (blockH * 1.44),
      dx: aSgn * downUx * aLen, dy: aSgn * downUy * aLen,
      color: INCLINE_COLORS.accel,
      shortLabel: 'a',
      fullLabel: `a = ${Math.abs(state.a).toFixed(2)} m/s²`,
      labelKey: 'a',
      showLabel: toggles.showLabels, labelSide: 'right', lineWidth: 2.8,
      bounds, labelBg, labeler, projector, fontSize
    });
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

/**
 * Renders the dedicated separate Free-Body Diagram (FBD) canvas with detailed full-value labels.
 */
export function drawFBD(ctx, state, params, layout, themeStyles, fbdLabeler) {
  const { width, height, dpr } = layout;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = themeStyles.bgCanvas;
  ctx.fillRect(0, 0, width, height);

  const cx = width * 0.5;
  const cy = height * 0.5;
  const rad = (state.curAngle * Math.PI) / 180;
  const downUx = -Math.cos(rad);
  const downUy = Math.sin(rad);
  const normUx = -Math.sin(rad);
  const normUy = -Math.cos(rad);

  // Dashed rotated slope axes (∥ and ⊥)
  ctx.save();
  ctx.strokeStyle = themeStyles.gridColor;
  ctx.lineWidth = 1.2;
  ctx.setLineDash([4, 4]);
  const axR = Math.min(width, height) * 0.44;
  ctx.beginPath();
  ctx.moveTo(cx - downUx * axR, cy - downUy * axR);
  ctx.lineTo(cx + downUx * axR, cy + downUy * axR);
  ctx.moveTo(cx - normUx * axR, cy - normUy * axR);
  ctx.lineTo(cx + normUx * axR, cy + normUy * axR);
  ctx.stroke();
  ctx.restore();

  const bounds = { width, height, pad: 6 };
  const labelBg = themeStyles.labelBg;
  const wMag = params.mass * params.g;
  const scalePx = 52 / Math.max(10, Math.max(wMag, state.normal, state.curForce));

  if (fbdLabeler) {
    fbdLabeler.beginFrame({
      bounds,
      obstacles: [{ kind: 'circle', cx, cy, r: 10, label: 'fbd-center' }],
      labelBg,
      projector: false
    });
  }

  // Weight (Red)
  drawVector(ctx, {
    x: cx, y: cy, dx: 0, dy: scaleVectorLength(wMag, scalePx, 20, 68),
    color: INCLINE_COLORS.weight,
    shortLabel: 'mg',
    fullLabel: `mg=${wMag.toFixed(1)}N`,
    labelKey: 'fbd-mg',
    forceFullLabel: true,
    showLabel: true,
    labelSide: 'left', lineWidth: 2.8, bounds, labelBg, labeler: fbdLabeler, fontSize: 10.5
  });

  // Normal (Green)
  if (state.normal > 0.05) {
    const nLen = scaleVectorLength(state.normal, scalePx, 20, 68);
    drawVector(ctx, {
      x: cx, y: cy, dx: normUx * nLen, dy: normUy * nLen,
      color: INCLINE_COLORS.normal,
      shortLabel: 'N',
      fullLabel: `N=${state.normal.toFixed(1)}N`,
      labelKey: 'fbd-N',
      forceFullLabel: true,
      showLabel: true,
      labelSide: 'right', lineWidth: 2.8, bounds, labelBg, labeler: fbdLabeler, fontSize: 10.5
    });
  }

  // Friction (Purple)
  if (Math.abs(state.friction) > 0.05) {
    const fLen = scaleVectorLength(Math.abs(state.friction), scalePx, 18, 64);
    const sgn = Math.sign(state.friction);
    drawVector(ctx, {
      x: cx, y: cy, dx: sgn * downUx * fLen, dy: sgn * downUy * fLen,
      color: INCLINE_COLORS.friction,
      shortLabel: 'f',
      fullLabel: `f=${Math.abs(state.friction).toFixed(1)}N`,
      labelKey: 'fbd-f',
      forceFullLabel: true,
      showLabel: true,
      labelSide: sgn < 0 ? 'top' : 'bottom', lineWidth: 2.8, bounds, labelBg, labeler: fbdLabeler, fontSize: 10.5
    });
  }

  // Applied Force (Blue)
  if (state.curForce > 0.05) {
    const aLen = scaleVectorLength(state.curForce, scalePx, 18, 64);
    let dx = 0; let dy = 0;
    if (params.forceDir === 'up') { dx = -downUx * aLen; dy = -downUy * aLen; }
    else if (params.forceDir === 'down') { dx = downUx * aLen; dy = downUy * aLen; }
    else { dx = aLen; dy = 0; }
    drawVector(ctx, {
      x: cx, y: cy, dx, dy,
      color: INCLINE_COLORS.applied,
      shortLabel: 'F',
      fullLabel: `F=${state.curForce.toFixed(1)}N`,
      labelKey: 'fbd-F',
      forceFullLabel: true,
      showLabel: true,
      labelSide: 'right', lineWidth: 2.8, bounds, labelBg, labeler: fbdLabeler, fontSize: 10.5
    });
  }

  if (fbdLabeler) {
    fbdLabeler.endFrame(ctx);
  }

  // Central Point Mass Dot
  ctx.fillStyle = themeStyles.textPrimary;
  ctx.beginPath();
  ctx.arc(cx, cy, 5, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/**
 * 60-second RK4 Energy + Heat Conservation Tests (with & without friction).
 */
export function runEnergyConservationTest(withFriction = false) {
  const testParams = {
    angle: 37,
    mass: 6,
    muS: withFriction ? 0.35 : 0,
    muK: withFriction ? 0.25 : 0,
    g: 9.8,
    appliedForce: 0,
    forceDir: 'up',
    v0: 0,
    length: 5,
    experiment: 'normal'
  };
  const s = createState(testParams);
  const e0 = s.initialE;
  const totalSteps = Math.round(60 / DEFAULT_FIXED_DT);
  let maxRelDrift = 0;

  for (let i = 0; i < totalSteps; i++) {
    step(s, DEFAULT_FIXED_DT, testParams, { checkStops: false });
    const drift = Math.abs(s.totalE - s.workApp - e0) / Math.max(1e-9, e0);
    if (drift > maxRelDrift) maxRelDrift = drift;
  }

  return {
    initialEnergyJ: e0,
    finalTotalJ: s.totalE,
    heatJ: s.heat,
    maxRelativeDrift: maxRelDrift,
    passed: maxRelDrift < 1e-4
  };
}

// ---------------------------------------------------------------------------
// DOM Controller
// ---------------------------------------------------------------------------

function mountSimulation() {
  const canvas = document.getElementById('sim-canvas');
  const fbdCanvas = document.getElementById('fbd-canvas');
  if (!canvas || !fbdCanvas) return;
  const ctx = canvas.getContext('2d');
  const fbdCtx = fbdCanvas.getContext('2d');

  const schema = defineParams();
  let params = decodeStateFromURL(schema);
  if (params.muK > params.muS) params.muK = params.muS;

  let state = createState(params);
  let compareEnabled = false;
  let ghostParams = { ...params, muS: params.muS === 0 ? 0.3 : 0, muK: params.muK === 0 ? 0.2 : 0 };
  let ghostState = createState(ghostParams);

  let isCustomMode = Boolean(params.customMode);
  let customSpec = sanitizeCustomSpec(params.customSpec);
  let customState = createCustomState(customSpec);
  let selectedCustom = customSpec.bodies[0] ? { type: 'body', id: customSpec.bodies[0].id } : null;
  let lockedDragTransform = null;
  let customDrag = null;
  const activePointers = new Map();
  let pinchSession = null;

  let cachedTheme = null;
  let hoverAngle = false;
  let draggingAngle = false;
  let hasDraggedAngle = false;
  const mainLabeler = createVectorLabeler('incline');
  const customLabeler = createVectorLabeler('incline-custom');
  const fbdLabeler = createVectorLabeler('incline-fbd');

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
  }
  refreshThemeCache();

  // DOM References
  const stageBanner = document.getElementById('stage-banner');
  const frictionBadge = document.getElementById('friction-type-badge');
  const numVsFormulaPill = document.getElementById('num-vs-formula-pill');
  const paramsExpBadge = document.getElementById('params-exp-badge');
  const fbdAngleBadge = document.getElementById('fbd-angle-badge');
  const formulaCaseBadge = document.getElementById('formula-case-badge');
  const formulaContent = document.getElementById('formula-content');

  const outTime = document.getElementById('out-time');
  const outPos = document.getElementById('out-pos');
  const outVel = document.getElementById('out-vel');
  const outAcc = document.getElementById('out-acc');
  const outNormal = document.getElementById('out-normal');
  const outFriction = document.getElementById('out-friction');
  const outNetForce = document.getElementById('out-netforce');
  const outThetaC = document.getElementById('out-thetac');
  const outBottomEq = document.getElementById('out-bottom-eq');
  const outStatus = document.getElementById('out-status');
  const outEnergyBalance = document.getElementById('out-energy-balance');
  const outWGrav = document.getElementById('out-w-grav');
  const outWFric = document.getElementById('out-w-fric');
  const outWApp = document.getElementById('out-w-app');

  const barKe = document.getElementById('bar-ke');
  const barPe = document.getElementById('bar-pe');
  const barHeat = document.getElementById('bar-heat');
  const barEtot = document.getElementById('bar-etot');
  const valKe = document.getElementById('val-ke');
  const valPe = document.getElementById('val-pe');
  const valHeat = document.getElementById('val-heat');
  const valEtot = document.getElementById('val-etot');

  const energyCard = document.getElementById('energy-bars-card');
  const graphsCard = document.getElementById('graphs-card');
  const formulaCard = document.getElementById('formula-card');

  const btnPlay = document.getElementById('btn-play');
  const btnReset = document.getElementById('btn-reset');
  const btnStep = document.getElementById('btn-step');
  const speedRange = document.getElementById('speed-range');
  const speedValue = document.getElementById('speed-value');

  const btnExpNormal = document.getElementById('btn-exp-normal');
  const btnExpRaise = document.getElementById('btn-exp-raise');
  const btnExpRamp = document.getElementById('btn-exp-ramp');

  const btnModeStd = document.getElementById('btn-mode-standard');
  const btnModeCustom = document.getElementById('btn-mode-custom');
  const expModeSwitch = document.getElementById('exp-mode-switch');
  const workbenchBar = document.getElementById('custom-workbench-bar');
  const customBuilderEl = document.getElementById('custom-builder-panel');
  const wbBtnDelete = document.getElementById('wb-delete-selected');
  const compareCard = document.getElementById('compare-card');
  const predictCard = document.getElementById('predict-card');

  const toastEl = document.getElementById('toast');
  let toastTimer = 0;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('toast--visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('toast--visible'), 2600);
  }

  // 6 Live Graphs
  const gS = createLiveGraph(document.getElementById('graph-s'), {
    yLabel: 'Position s', yUnit: 'm', series: [{ label: 's(t)', color: '#2563eb' }]
  });
  const gV = createLiveGraph(document.getElementById('graph-v'), {
    yLabel: 'Velocity v', yUnit: 'm/s', includeZero: false, series: [{ label: 'v(t)', color: '#0d9488' }]
  });
  const gA = createLiveGraph(document.getElementById('graph-a'), {
    yLabel: 'Accel a', yUnit: 'm/s²', includeZero: false, series: [{ label: 'a(t)', color: '#ea580c' }]
  });
  const gForces = createLiveGraph(document.getElementById('graph-forces'), {
    yLabel: 'Force', yUnit: 'N',
    series: [
      { label: 'Normal N', color: '#16a34a' },
      { label: '|Friction|', color: '#7c3aed' },
      { label: '|Driving|', color: '#dc2626' }
    ]
  });
  const gEng = createLiveGraph(document.getElementById('graph-eng'), {
    yLabel: 'Energy', yUnit: 'J', stackedArea: true,
    series: [
      { label: 'KE', color: '#16a34a', fillColor: 'rgba(22,163,74,0.14)' },
      { label: 'PE', color: '#2563eb', fillColor: 'rgba(37,99,235,0.12)' },
      { label: 'Heat Q', color: '#ea580c' },
      { label: 'Total', color: '#7c3aed' }
    ]
  });
  const gFvsF = createLiveGraph(document.getElementById('graph-fvsf'), {
    yLabel: '|Friction| f', yUnit: 'N',
    xLabel: 'Applied Force F (N)', tooltipXLabel: 'F', tooltipXUnit: 'N',
    allowDuplicateX: true, minWindowSec: 20,
    series: [{ label: '|f| vs F', color: '#7c3aed' }]
  });
  const timeGraphs = [gS, gV, gA, gForces, gEng];
  const allGraphs = [...timeGraphs, gFvsF];

  function pushLiveSamples() {
    if (isCustomMode) {
      const sum = getCustomSummary(customState, customSpec, selectedCustom);
      if (!sum) return;
      const b = sum.b;
      const sinT = Math.sin((b.angleDeg * Math.PI) / 180);
      const drv = b.mass * customSpec.g * sinT;
      gS.pushSample(customState.t, [b.s]);
      gV.pushSample(customState.t, [b.v]);
      gA.pushSample(customState.t, [b.a]);
      gForces.pushSample(customState.t, [b.normal, Math.abs(b.friction), Math.abs(drv)]);
      gEng.pushSample(customState.t, [b.ke, Math.max(0, b.pe), b.heat, b.totalE]);
      gFvsF.pushSample(b.normal, [Math.abs(b.friction)]);
      return;
    }
    const d = getGraphData(state);
    gS.pushSample(state.t, d.s);
    gV.pushSample(state.t, d.v);
    gA.pushSample(state.t, d.a);
    gForces.pushSample(state.t, d.forces);
    gEng.pushSample(state.t, d.eng);
    gFvsF.pushSample(state.curForce, d.fvsf);
  }

  function pushGhostSamples() {
    if (isCustomMode) return;
    const d = getGraphData(ghostState);
    gS.pushGhostSample(ghostState.t, d.s);
    gV.pushGhostSample(ghostState.t, d.v);
    gA.pushGhostSample(ghostState.t, d.a);
    gForces.pushGhostSample(ghostState.t, d.forces);
    gEng.pushGhostSample(ghostState.t, d.eng);
  }

  function renderFormulaPanel() {
    if (isCustomMode) {
      const sum = getCustomSummary(customState, customSpec, selectedCustom);
      formulaCaseBadge.textContent = sum?.b?.rolls ? 'Rolling & Slipping' : 'Custom Track';
      formulaCaseBadge.className = 'badge badge--core';
      formulaContent.innerHTML = getCustomFormulaHTML(customSpec, customState, selectedCustom);
      return;
    }
    const activeParams = {
      ...params,
      angle: state.curAngle,
      appliedForce: state.curForce,
      v0: params.experiment === 'normal' ? params.v0 : state.v
    };
    const an = computeAnalytic(activeParams, state.s0);

    if (params.muS <= 0 && params.muK <= 0) {
      formulaCaseBadge.textContent = 'Frictionless';
      formulaCaseBadge.className = 'badge badge--foundation';
    } else if (state.frictionType === 'static') {
      formulaCaseBadge.textContent = 'Static Equilibrium';
      formulaCaseBadge.className = 'badge badge--core';
    } else {
      formulaCaseBadge.textContent = 'Kinetic Friction';
      formulaCaseBadge.className = 'badge badge--advanced';
    }

    formulaContent.innerHTML = `
      <div class="formula-step">
        <div class="formula-step__title">1. Normal &amp; Gravity Components (&theta; = ${state.curAngle.toFixed(1)}°)</div>
        <div class="formula-step__eq">mg sin&theta; = <strong>${state.mgSin.toFixed(2)} N</strong>, &nbsp; N = <strong>${state.normal.toFixed(2)} N</strong><br>
        Critical Angle &theta;_c = atan(&mu;_s) = <strong>${an.thetaC.toFixed(2)}°</strong></div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">2. Friction Condition &amp; Acceleration</div>
        <div class="formula-step__eq">Driving F_drive = <strong>${state.driving.toFixed(2)} N</strong>, &nbsp; f_max = &mu;_s N = ${(params.muS * state.normal).toFixed(2)} N<br>
        a = F_net / m = ${state.fNet.toFixed(2)} / ${params.mass.toFixed(1)} = <strong>${state.a.toFixed(2)} m/s²</strong> (${state.frictionType})</div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">3. Free-Block Analytic Comparison</div>
        <div class="formula-step__eq">a_free = g(sin&theta; &minus; &mu;_k cos&theta;) = <strong>${an.freeAccelEq.toFixed(2)} m/s²</strong><br>
        Bottom T = <strong>${Number.isFinite(an.tBottom) ? an.tBottom.toFixed(2) + ' s' : 'At Rest'}</strong> &bull; v_bot = <strong>${an.vBottom.toFixed(2)} m/s</strong></div>
      </div>
    `;
  }

  function updateReadoutsAndPredict() {
    if (isCustomMode) {
      const sum = getCustomSummary(customState, customSpec, selectedCustom);
      if (sum) {
        const b = sum.b;
        const totalL = customSpec.len1 + customSpec.len2;
        outTime.textContent = formatTime(customState.t);
        outPos.textContent = `${formatNumber(b.s, 2)} / ${formatNumber(totalL, 1)} m`;
        outVel.textContent = `${formatNumber(b.v, 2)} m/s (${b.rolls ? `ω=${b.omega.toFixed(1)}` : 'slide'})`;
        outAcc.textContent = `${formatNumber(b.a, 2)} m/s²`;
        outNormal.textContent = formatWithUnit(b.normal, 'N');
        outFriction.textContent = `${formatNumber(b.friction, 2)} N (${b.regime})`;
        outNetForce.textContent = formatWithUnit(b.fNet, 'N');
        outThetaC.textContent = `${formatNumber((Math.atan(customSpec.muS) * 180) / Math.PI, 1)}°`;
        outBottomEq.textContent = b.finishTime !== null ? `${b.finishTime.toFixed(2)} s (#${b.finishRank})` : `${customSpec.bodies.length} shape(s)`;
        const activeSeg = b.s <= customSpec.len1 ? 'Upper slope' : 'Lower slope';
        frictionBadge.textContent = `${b.name}: ${b.regime}`;
        frictionBadge.className = 'badge badge--core';
        fbdAngleBadge.textContent = `${activeSeg} · θ = ${b.angleDeg.toFixed(1)}°`;
        numVsFormulaPill.textContent = `${activeSeg} · RK4`;
        numVsFormulaPill.className = 'check-pill';

        if (customState.stopped) {
          outStatus.textContent = `Finished · ${activeSeg}`;
          stageBanner.textContent = customState.stopMsg;
          stageBanner.className = 'stage-banner stage-banner--stop';
          stageBanner.classList.remove('hidden');
        } else {
          outStatus.textContent = `${simLoop.isPlaying() ? 'Running' : (customState.t > 0 ? 'Paused' : 'Ready')} · ${activeSeg}`;
          stageBanner.classList.add('hidden');
        }

        const eMax = Math.max(1e-6, b.initialE, b.totalE);
        barKe.style.width = `${Math.min(100, (b.ke / eMax) * 100)}%`;
        barPe.style.width = `${Math.min(100, (Math.max(0, b.pe) / eMax) * 100)}%`;
        barHeat.style.width = `${Math.min(100, (b.heat / eMax) * 100)}%`;
        barEtot.style.width = `${Math.min(100, (b.totalE / eMax) * 100)}%`;
        valKe.textContent = formatWithUnit(b.ke, 'J');
        valPe.textContent = formatWithUnit(b.pe, 'J');
        valHeat.textContent = formatWithUnit(b.heat, 'J');
        valEtot.textContent = formatWithUnit(b.totalE, 'J');
        outEnergyBalance.textContent = `Shape ΔE: ${(b.totalE - b.initialE).toFixed(3)} J`;
        outWGrav.textContent = formatWithUnit(b.initialE - b.pe, 'J');
        outWFric.textContent = formatWithUnit(-b.heat, 'J');
        outWApp.textContent = '0.00 J';
      }
      renderFormulaPanel();
      return;
    }
    const activeParams = {
      ...params,
      angle: state.curAngle,
      appliedForce: state.curForce,
      v0: params.experiment === 'normal' ? params.v0 : state.v
    };
    const an = computeAnalytic(activeParams, state.s0);

    outTime.textContent = formatTime(state.t);
    outPos.textContent = `${formatNumber(state.s, 2)} / ${formatNumber(params.length, 1)} m`;
    outVel.textContent = formatWithUnit(state.v, 'm/s');
    outAcc.textContent = `${formatNumber(state.a, 2)} / ${formatNumber(an.accelEq, 2)} m/s²`;
    outNormal.textContent = formatWithUnit(state.normal, 'N');
    const fLabel = state.frictionType === 'none' ? 'None' : (state.frictionType === 'static' ? 'Static' : 'Kinetic');
    outFriction.textContent = `${formatNumber(state.friction, 2)} N (${fLabel})`;
    outNetForce.textContent = formatWithUnit(state.fNet, 'N');
    outThetaC.textContent = `${formatNumber(an.thetaC, 2)}°`;
    outBottomEq.textContent = Number.isFinite(an.tBottom) ? `${an.tBottom.toFixed(2)} s @ ${an.vBottom.toFixed(2)} m/s` : 'Will not reach';

    frictionBadge.textContent = `${fLabel} Friction`;
    frictionBadge.className = `badge ${state.frictionType === 'static' ? 'badge--core' : (state.frictionType === 'kinetic' ? 'badge--advanced' : 'badge--neutral')}`;
    fbdAngleBadge.textContent = `θ = ${state.curAngle.toFixed(1)}°`;

    const aDiff = Math.abs(state.a - an.accelEq);
    if (params.experiment === 'normal') {
      numVsFormulaPill.textContent = aDiff < 0.03 ? 'RK4 vs Formula: Match' : `RK4 Δa = ${aDiff.toFixed(2)} m/s²`;
      numVsFormulaPill.className = aDiff < 0.03 ? 'check-pill' : 'check-pill check-pill--warn';
    } else if (params.experiment === 'raise') {
      numVsFormulaPill.textContent = state.breakawayAngle !== null
        ? `Slipped at ${state.breakawayAngle.toFixed(1)}° (θ_c=${an.thetaC.toFixed(1)}°)`
        : `Raising θ: ${state.curAngle.toFixed(1)}° / θ_c=${an.thetaC.toFixed(1)}°`;
      numVsFormulaPill.className = 'check-pill';
    } else {
      numVsFormulaPill.textContent = `Ramping F: ${state.curForce.toFixed(1)} N (${fLabel})`;
      numVsFormulaPill.className = 'check-pill';
    }

    if (state.stopped) {
      outStatus.textContent = state.stopReason === 'bottom' ? 'At Bottom' : (state.stopReason === 'top' ? 'At Top' : 'At Rest');
      stageBanner.textContent = state.stopMsg;
      stageBanner.className = `stage-banner ${state.stopReason === 'static-hold' || state.stopReason === 'stopped-friction' ? 'stage-banner--eq' : 'stage-banner--stop'}`;
      stageBanner.classList.remove('hidden');
    } else if (params.experiment === 'raise' && state.breakawayAngle !== null) {
      outStatus.textContent = 'Sliding (Post-Slip)';
      stageBanner.textContent = `Started sliding at θ = ${state.breakawayAngle.toFixed(2)}° vs atan(μ_s) = ${an.thetaC.toFixed(2)}°`;
      stageBanner.className = 'stage-banner stage-banner--eq';
      stageBanner.classList.remove('hidden');
    } else {
      outStatus.textContent = simLoop.isPlaying() ? 'Running' : (state.t > 0 ? 'Paused' : 'Ready');
      stageBanner.classList.add('hidden');
    }

    // Energy & Work breakdown
    const eMax = Math.max(1e-6, state.initialE + Math.max(0, state.workApp), state.totalE);
    barKe.style.width = `${Math.min(100, (state.ke / eMax) * 100)}%`;
    barPe.style.width = `${Math.min(100, (Math.max(0, state.pe) / eMax) * 100)}%`;
    barHeat.style.width = `${Math.min(100, (state.heat / eMax) * 100)}%`;
    barEtot.style.width = `${Math.min(100, (state.totalE / eMax) * 100)}%`;

    valKe.textContent = formatWithUnit(state.ke, 'J');
    valPe.textContent = formatWithUnit(state.pe, 'J');
    valHeat.textContent = formatWithUnit(state.heat, 'J');
    valEtot.textContent = formatWithUnit(state.totalE, 'J');
    outEnergyBalance.textContent = `Conservation ΔE: ${state.energyError.toFixed(3)} J`;
    outWGrav.textContent = formatWithUnit(state.workGrav, 'J');
    outWFric.textContent = formatWithUnit(state.workFric, 'J');
    outWApp.textContent = formatWithUnit(state.workApp, 'J');

    renderFormulaPanel();
    updatePredictFeedback();
  }

  // Predict Mode
  const predRadios = [...document.querySelectorAll('input[name="predict-slide"]')];
  const predAccInput = document.getElementById('predict-accel-input');
  const predFeedback = document.getElementById('predict-feedback');
  document.getElementById('btn-predict-clear').addEventListener('click', () => {
    for (const r of predRadios) r.checked = false;
    predAccInput.value = '';
    predFeedback.classList.add('hidden');
  });

  function updatePredictFeedback() {
    const picked = predRadios.find((r) => r.checked)?.value;
    const accEst = parseFloat(predAccInput.value);
    if (!picked && !Number.isFinite(accEst)) {
      predFeedback.classList.add('hidden');
      return;
    }
    if (state.t <= 0 && !state.stopped) {
      predFeedback.className = 'predict-result';
      predFeedback.textContent = 'Prediction locked — press Play to check your prediction!';
      predFeedback.classList.remove('hidden');
      return;
    }
    const an = computeAnalytic({ ...params, angle: state.curAngle, appliedForce: state.curForce }, state.s0);
    const slidesActual = !an.staysAtRest;
    const aActual = Math.abs(an.accelEq);
    const msgs = [];
    let allOk = true;
    if (picked) {
      const ok = (picked === 'yes') === slidesActual;
      if (!ok) allOk = false;
      msgs.push(`Motion: ${ok ? '✓ Correct' : `Actual: ${slidesActual ? 'Slides' : 'Stays at rest'}`}`);
    }
    if (Number.isFinite(accEst)) {
      const tol = Math.max(0.25, aActual * 0.08);
      const ok = Math.abs(accEst - aActual) <= tol;
      if (!ok) allOk = false;
      msgs.push(`|a|: ${ok ? '✓ Close' : `Predicted ${accEst.toFixed(2)} vs ${aActual.toFixed(2)} m/s²`}`);
    }
    predFeedback.className = `predict-result ${allOk ? 'predict-result--ok' : 'predict-result--miss'}`;
    predFeedback.textContent = msgs.join(' • ');
    predFeedback.classList.remove('hidden');
  }
  predRadios.forEach((r) => r.addEventListener('change', updatePredictFeedback));
  predAccInput.addEventListener('input', updatePredictFeedback);

  // Physics Stepper & Loop
  let graphAccum = 0;
  const fixedStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (fixedDt) => {
      let keep = false;
      if (isCustomMode) {
        stepCustom(customState, fixedDt, customSpec, { checkStops: true });
        keep = !customState.stopped;
      } else {
        keep = step(state, fixedDt, params, { checkStops: true });
        if (compareEnabled) {
          step(ghostState, fixedDt, ghostParams, { checkStops: true });
        }
      }
      graphAccum += fixedDt;
      if (graphAccum >= 1 / 60 || !keep) {
        graphAccum = 0;
        pushLiveSamples();
        if (compareEnabled && !isCustomMode) pushGhostSamples();
      }
      return keep;
    }
  });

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
          labeler: customLabeler,
          projector: projector.isEnabled(),
          lockedTransform: lockedDragTransform,
          themeStyles: cachedTheme
        });
      } else {
        draw(ctx, state, { width: rect.width, height: rect.height, dpr }, {
          params,
          toggles: params,
          compareEnabled,
          ghostState,
          ghostParams,
          projector: projector.isEnabled(),
          draggingAngle,
          hoverAngle,
          hasDraggedAngle,
          labeler: mainLabeler,
          themeStyles: cachedTheme
        });
      }
    }

    const fRect = fbdCanvas.getBoundingClientRect();
    if (fRect.width >= 10 && fRect.height >= 10) {
      const fw = Math.round(fRect.width * dpr);
      const fh = Math.round(fRect.height * dpr);
      if (fbdCanvas.width !== fw || fbdCanvas.height !== fh) {
        fbdCanvas.width = fw;
        fbdCanvas.height = fh;
      }
      if (isCustomMode) {
        const sum = getCustomSummary(customState, customSpec, selectedCustom);
        const fState = sum
          ? { curAngle: sum.b.angleDeg, normal: sum.b.normal, friction: sum.b.friction, curForce: 0 }
          : { curAngle: customSpec.angle1, normal: 0, friction: 0, curForce: 0 };
        const fParams = { mass: sum?.bSpec?.mass ?? 4, g: customSpec.g, forceDir: 'up' };
        drawFBD(fbdCtx, fState, fParams, { width: fRect.width, height: fRect.height, dpr }, cachedTheme, fbdLabeler);
      } else {
        drawFBD(fbdCtx, state, params, { width: fRect.width, height: fRect.height, dpr }, cachedTheme, fbdLabeler);
      }
    }

    updateReadoutsAndPredict();
    for (const gr of allGraphs) gr.render();
  }

  const simLoop = createSimLoop({
    onPhysicsFrame: (simDt, singleStep) => {
      if (singleStep) {
        fixedStepper.stepExact(simDt);
        return isCustomMode ? !customState.stopped : !state.stopped;
      }
      fixedStepper.advance(simDt);
      return isCustomMode ? !customState.stopped : !state.stopped;
    },
    onRender: renderAll,
    onReset: () => {
      fixedStepper.reset();
      graphAccum = 0;
      resetState(state, params);
      resetState(ghostState, ghostParams);
      resetCustomState(customState, customSpec);
      for (const gr of allGraphs) {
        gr.clear();
        gr.clearGhost();
      }
      pushLiveSamples();
      if (compareEnabled && !isCustomMode) pushGhostSamples();
    },
    onStateChange: ({ playing }) => {
      const done = isCustomMode ? customState.stopped : state.stopped;
      const tCur = isCustomMode ? customState.t : state.t;
      btnPlay.textContent = playing ? 'Pause' : (done ? 'Play' : (tCur > 0 ? 'Resume' : 'Play'));
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(() => renderAll()).observe(canvas);
    new ResizeObserver(() => renderAll()).observe(fbdCanvas);
  }

  // Interactive Draggable Top Corner to Adjust Angle (Touch + Mouse)
  function isNearTopCorner(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    return Math.hypot(px - state.lastGeom.topPxX, py - state.lastGeom.topPxY) <= 34;
  }

  function angleFromPointer(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const dx = Math.max(4, px - state.lastGeom.pivotPx);
    const dy = Math.max(0, state.lastGeom.groundPx - py);
    const deg = (Math.atan2(dy, dx) * 180) / Math.PI;
    return Math.max(0, Math.min(90, Math.round(deg * 2) / 2));
  }

  function clientToCustomWorld(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const px = clientX - rect.left;
    const py = clientY - rect.top;
    const t = lockedDragTransform || customState.lastTransform;
    const sc = Math.max(1, t.scale);
    return {
      px,
      py,
      wx: (px - t.originPx) / sc,
      wy: (t.groundPx - py) / sc
    };
  }

  function projectWorldToTrackS(wx, wy) {
    const geom = getTrackGeom(customSpec);
    const totalL = geom.totalL;
    // Seg 1: s from 0 (startX, startY) to len1 (hingeX, hingeY)
    const u1x = -Math.cos(geom.rad1);
    const u1y = -Math.sin(geom.rad1);
    const t1 = Math.max(0, Math.min(customSpec.len1, (wx - geom.startX) * u1x + (wy - geom.startY) * u1y));
    const p1x = geom.startX + t1 * u1x;
    const p1y = geom.startY + t1 * u1y;
    const d1 = (wx - p1x) ** 2 + (wy - p1y) ** 2;

    // Seg 2: s from len1 (hingeX, hingeY) to totalL (endX, endY)
    const u2x = -Math.cos(geom.rad2);
    const u2y = -Math.sin(geom.rad2);
    const t2 = Math.max(0, Math.min(customSpec.len2, (wx - geom.hingeX) * u2x + (wy - geom.hingeY) * u2y));
    const p2x = geom.hingeX + t2 * u2x;
    const p2y = geom.hingeY + t2 * u2y;
    const d2 = (wx - p2x) ** 2 + (wy - p2y) ** 2;

    const rawS = d1 <= d2 ? t1 : customSpec.len1 + t2;
    return Math.max(0, Math.min(totalL - 0.5, Math.round(rawS * 10) / 10));
  }

  function syncCustomAndReset(rebuildUI = false) {
    customSpec = sanitizeCustomSpec(customSpec);
    params.customSpec = cloneCustomSpec(customSpec);
    resetCustomState(customState, customSpec);
    if (rebuildUI) renderCustomBuilder();
    syncURLState(params, schema);
    simLoop.reset();
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (isCustomMode) {
      const { px, py, wx, wy } = clientToCustomWorld(e.clientX, e.clientY);
      activePointers.set(e.pointerId, { px, py });

      if (activePointers.size >= 2) {
        // Begin 2-finger Smartboard Pinch Gesture (resize selected shape OR tilt incline angle)
        customDrag = null;
        lockedDragTransform = { ...customState.lastTransform };
        const pts = [...activePointers.values()];
        const midX = (pts[0].px + pts[1].px) * 0.5;
        const midY = (pts[0].py + pts[1].py) * 0.5;
        const hitMid = hitTestCustomElement(customSpec, customState, midX, midY);
        let bodyTarget = null;
        if (hitMid?.type === 'body') {
          bodyTarget = customSpec.bodies.find((b) => b.id === hitMid.id);
        } else if (selectedCustom?.type === 'body') {
          const b = customSpec.bodies.find((x) => x.id === selectedCustom.id);
          const idx = customSpec.bodies.findIndex((x) => x.id === selectedCustom.id);
          if (b && idx >= 0) {
            const pt = pointAlongTrack(getTrackGeom(customSpec), customSpec, customState.bodies[idx].s);
            const t = customState.lastTransform;
            const bx = t.originPx + pt.x * t.scale;
            const by = t.groundPx - pt.y * t.scale;
            if (Math.hypot(midX - bx, midY - by) <= 130) bodyTarget = b;
          }
        }
        const dist = Math.max(12, Math.hypot(pts[0].px - pts[1].px, pts[0].py - pts[1].py));
        const spanY = Math.abs(pts[0].py - pts[1].py);
        if (bodyTarget) {
          selectedCustom = { type: 'body', id: bodyTarget.id };
          pinchSession = {
            kind: 'body-size',
            id: bodyTarget.id,
            startDist: dist,
            startR: bodyTarget.radius,
            startMass: bodyTarget.mass
          };
        } else {
          pinchSession = {
            kind: 'ramp-angle',
            startDist: dist,
            startSpanY: spanY,
            startAngle1: customSpec.angle1
          };
        }
        return;
      }

      customLabeler.setPointer(px, py);
      const hit = hitTestCustomElement(customSpec, customState, px, py);
      if (hit) {
        selectedCustom = hit;
        if (wbBtnDelete) {
          wbBtnDelete.disabled =
            hit.type !== 'patch' && !(hit.type === 'body' && customSpec.bodies.length > 1);
        }
        lockedDragTransform = { ...customState.lastTransform };
        if (hit.type === 'patch') {
          const patch = customSpec.patches.find((p) => p.id === hit.id);
          const curS = projectWorldToTrackS(wx, wy);
          customDrag = {
            type: 'patch',
            id: hit.id,
            sOff: patch ? patch.sStart - curS : 0
          };
        } else {
          customDrag = { type: hit.type, id: hit.id };
        }
        canvas.classList.add('is-dragging-target');
        if (canvas.setPointerCapture) {
          try { canvas.setPointerCapture(e.pointerId); } catch {}
        }
        renderCustomBuilder();
        renderAll();
      } else {
        renderAll();
      }
      return;
    }

    const rect = canvas.getBoundingClientRect();
    mainLabeler.setPointer(e.clientX - rect.left, e.clientY - rect.top);
    if (!isNearTopCorner(e.clientX, e.clientY)) {
      renderAll();
      return;
    }
    draggingAngle = true;
    hasDraggedAngle = true;
    canvas.classList.add('is-dragging-angle');
    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    }
    const nextDeg = angleFromPointer(e.clientX, e.clientY);
    params.angle = nextDeg;
    if (params.experiment === 'raise') params.experiment = 'normal';
    paramControls.angle.setValue(nextDeg, false);
    syncExperimentButtons();
    syncURLState(params, schema);
    simLoop.reset();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (isCustomMode) {
      const { px, py, wx, wy } = clientToCustomWorld(e.clientX, e.clientY);
      if (activePointers.has(e.pointerId)) {
        activePointers.set(e.pointerId, { px, py });
      }

      if (pinchSession && activePointers.size >= 2) {
        const pts = [...activePointers.values()];
        const curDist = Math.max(10, Math.hypot(pts[0].px - pts[1].px, pts[0].py - pts[1].py));
        if (pinchSession.kind === 'body-size') {
          const b = customSpec.bodies.find((x) => x.id === pinchSession.id);
          if (b) {
            const ratio = curDist / Math.max(10, pinchSession.startDist);
            const nextR = Math.max(0.18, Math.min(0.65, Number((pinchSession.startR * ratio).toFixed(2))));
            b.radius = nextR;
            b.mass = Math.max(0.2, Math.min(20, Number((pinchSession.startMass * (nextR / pinchSession.startR) ** 2).toFixed(2))));
            customSpec = sanitizeCustomSpec(customSpec);
            params.customSpec = cloneCustomSpec(customSpec);
            resetCustomState(customState, customSpec);
            renderAll();
          }
        } else {
          const deltaDeg = ((curDist - pinchSession.startDist) * 0.18);
          customSpec.angle1 = Math.max(2, Math.min(82, Math.round((pinchSession.startAngle1 + deltaDeg) * 2) / 2));
          customSpec = sanitizeCustomSpec(customSpec);
          params.customSpec = cloneCustomSpec(customSpec);
          resetCustomState(customState, customSpec);
          renderAll();
        }
        return;
      }

      if (customDrag) {
        customLabeler.clearPointer();
        if (customDrag.type === 'body') {
          const b = customSpec.bodies.find((x) => x.id === customDrag.id);
          if (b) {
            b.s0 = projectWorldToTrackS(wx, wy);
          }
        } else if (customDrag.type === 'patch') {
          const p = customSpec.patches.find((x) => x.id === customDrag.id);
          if (p) {
            const w = p.sEnd - p.sStart;
            const totalL = customSpec.len1 + customSpec.len2;
            const ns = Math.max(0, Math.min(totalL - w, Math.round((projectWorldToTrackS(wx, wy) + customDrag.sOff) * 10) / 10));
            p.sStart = Number(ns.toFixed(2));
            p.sEnd = Number((ns + w).toFixed(2));
          }
        } else if (customDrag.type === 'top-handle') {
          const geom = getTrackGeom(customSpec);
          const dx = Math.max(0.3, wx - geom.hingeX);
          const dy = Math.max(0.15, wy - geom.hingeY);
          customSpec.angle1 = Math.max(2, Math.min(82, Math.round(((Math.atan2(dy, dx) * 180) / Math.PI) * 2) / 2));
          customSpec.len1 = Math.max(2, Math.min(10, Math.round(Math.max(1.2, Math.hypot(dx, dy) - geom.topLeadM) * 2) / 2));
        } else if (customDrag.type === 'hinge-handle') {
          const geom = getTrackGeom(customSpec);
          const dx = Math.max(0.6, wx - geom.endX);
          const dy = Math.max(0.02, wy - geom.endY);
          customSpec.angle2 = Math.max(0, Math.min(55, Math.round(((Math.atan2(dy, dx) * 180) / Math.PI) * 2) / 2));
        }
        customSpec = sanitizeCustomSpec(customSpec);
        params.customSpec = cloneCustomSpec(customSpec);
        resetCustomState(customState, customSpec);
        renderAll();
        return;
      }

      const hoverChanged = customLabeler.setPointer(px, py);
      const hit = hitTestCustomElement(customSpec, customState, px, py);
      canvas.style.cursor = hit ? 'grab' : 'default';
      if (hoverChanged) renderAll();
      return;
    }

    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    if (draggingAngle) {
      mainLabeler.clearPointer();
      const nextDeg = angleFromPointer(e.clientX, e.clientY);
      params.angle = nextDeg;
      paramControls.angle.setValue(nextDeg, false);
      state.curAngle = nextDeg;
      resetState(state, params);
      renderAll();
    } else {
      const hoverChanged = mainLabeler.setPointer(px, py);
      const near = isNearTopCorner(e.clientX, e.clientY);
      if (near !== hoverAngle || hoverChanged) {
        hoverAngle = near;
        canvas.classList.toggle('is-hover-angle', near);
        renderAll();
      }
    }
  });

  canvas.addEventListener('pointerleave', () => {
    const ch = isCustomMode ? customLabeler.clearPointer() : mainLabeler.clearPointer();
    if (ch) renderAll();
  });

  fbdCanvas.addEventListener('pointermove', (e) => {
    const rect = fbdCanvas.getBoundingClientRect();
    if (fbdLabeler.setPointer(e.clientX - rect.left, e.clientY - rect.top)) {
      renderAll();
    }
  });
  fbdCanvas.addEventListener('pointerleave', () => {
    if (fbdLabeler.clearPointer()) renderAll();
  });

  function stopAngleDrag(e) {
    if (e && activePointers.has(e.pointerId)) {
      activePointers.delete(e.pointerId);
    }
    if (pinchSession && activePointers.size < 2) {
      pinchSession = null;
      lockedDragTransform = null;
      renderCustomBuilder();
      syncURLState(params, schema);
      simLoop.reset();
      return;
    }
    if (customDrag) {
      customDrag = null;
      lockedDragTransform = null;
      canvas.classList.remove('is-dragging-target');
      renderCustomBuilder();
      syncURLState(params, schema);
      simLoop.reset();
      return;
    }
    if (!draggingAngle) return;
    draggingAngle = false;
    canvas.classList.remove('is-dragging-angle');
    syncURLState(params, schema);
    simLoop.reset();
  }
  canvas.addEventListener('pointerup', stopAngleDrag);
  canvas.addEventListener('pointercancel', stopAngleDrag);

  // Controls
  const paramsContainer = document.getElementById('params-controls');
  const paramControls = {};

  function syncExperimentButtons() {
    btnExpNormal.setAttribute('aria-pressed', String(params.experiment === 'normal'));
    btnExpRaise.setAttribute('aria-pressed', String(params.experiment === 'raise'));
    btnExpRamp.setAttribute('aria-pressed', String(params.experiment === 'ramp-force'));
    paramsExpBadge.textContent =
      params.experiment === 'raise' ? 'Auto-Raise θ' : (params.experiment === 'ramp-force' ? 'Ramp Force F' : 'Normal Run');
  }

  function applyParamsAndReset(patch, { compare, ghost } = {}) {
    Object.assign(params, patch);
    if (params.muK > params.muS) params.muK = params.muS;
    for (const [key, ctrl] of Object.entries(paramControls)) {
      if (params[key] === undefined) continue;
      if (typeof ctrl.setValue === 'function') ctrl.setValue(params[key], false);
      else if (typeof ctrl.setChecked === 'function') ctrl.setChecked(params[key]);
    }
    syncGravitySelect();
    syncExperimentButtons();
    if (compare !== undefined) {
      compareEnabled = Boolean(compare);
      compareToggle.setChecked(compareEnabled);
      compareOptsEl.classList.toggle('hidden', !compareEnabled);
    }
    if (ghost) {
      ghostParams = { ...params, ...ghost };
      syncGhostControls();
    }
    syncURLState(params, schema);
    simLoop.reset();
  }

  btnExpNormal.addEventListener('click', () => { params.experiment = 'normal'; syncExperimentButtons(); syncURLState(params, schema); simLoop.reset(); });
  btnExpRaise.addEventListener('click', () => {
    params.experiment = 'raise';
    params.v0 = 0;
    paramControls.v0.setValue(0, false);
    if (params.muS < 0.05) { params.muS = 0.4; paramControls.muS.setValue(0.4, false); }
    syncExperimentButtons();
    syncURLState(params, schema);
    simLoop.reset();
    showToast('Press Play to slowly tilt the incline from 0° until slip!');
  });
  btnExpRamp.addEventListener('click', () => {
    params.experiment = 'ramp-force';
    params.v0 = 0;
    paramControls.v0.setValue(0, false);
    if (params.muS < 0.05) { params.muS = 0.5; params.muK = 0.35; paramControls.muS.setValue(0.5, false); paramControls.muK.setValue(0.35, false); }
    if (params.angle > 20) { params.angle = 0; paramControls.angle.setValue(0, false); }
    params.forceDir = 'down';
    paramControls.forceDir.setValue('down');
    syncExperimentButtons();
    syncURLState(params, schema);
    simLoop.reset();
    showToast('Press Play to ramp Applied Force F and plot the static → kinetic jump!');
  });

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
    syncURLState(params, schema);
    simLoop.reset();
  }

  paramControls.angle = createSliderInput({
    id: 'angle', label: 'Incline Angle (θ)', unit: 'deg', min: 0, max: 90, step: 0.5, precision: 1, value: params.angle,
    onChange: (v) => { hasDraggedAngle = true; params.angle = v; onParamChanged(); }
  });
  paramControls.mass = createSliderInput({
    id: 'mass', label: 'Block Mass (m)', unit: 'kg', min: 0.1, max: 20, step: 0.1, precision: 2, value: params.mass,
    onChange: (v) => { params.mass = v; onParamChanged(); }
  });
  paramControls.muS = createSliderInput({
    id: 'muS', label: 'Static Friction (μ_s)', unit: '', min: 0, max: 1.2, step: 0.01, precision: 2, value: params.muS,
    onChange: (v) => {
      params.muS = v;
      if (params.muK > params.muS) {
        params.muK = params.muS;
        paramControls.muK.setValue(params.muK, false);
      }
      onParamChanged();
    }
  });
  paramControls.muK = createSliderInput({
    id: 'muK', label: 'Kinetic Friction (μ_k ≤ μ_s)', unit: '', min: 0, max: 1.2, step: 0.01, precision: 2, value: params.muK,
    onChange: (v) => {
      const clamped = Math.min(v, params.muS);
      params.muK = clamped;
      if (clamped !== v) paramControls.muK.setValue(clamped, false);
      onParamChanged();
    }
  });
  paramsContainer.append(paramControls.angle.element, paramControls.mass.element, paramControls.muS.element, paramControls.muK.element);

  const gSelect = createSelect({
    id: 'g-preset', label: 'Gravity Environment',
    options: GRAVITY_PRESETS.map((gp) => ({ value: gp.id, label: gp.label })), value: 'earth',
    onChange: (id) => {
      const gp = GRAVITY_PRESETS.find((x) => x.id === id);
      if (gp && gp.g !== null) {
        params.g = gp.g;
        paramControls.g.setValue(gp.g, false);
        onParamChanged();
      }
    }
  });
  paramControls.g = createSliderInput({
    id: 'g', label: 'Gravity (g)', unit: 'm/s²', min: 1, max: 30, step: 0.01, precision: 2, value: params.g,
    onChange: (v) => { params.g = v; syncGravitySelect(); onParamChanged(); }
  });
  function syncGravitySelect() {
    const match = GRAVITY_PRESETS.find((gp) => gp.g !== null && Math.abs(gp.g - params.g) < 0.015);
    gSelect.setValue(match ? match.id : 'custom');
  }
  syncGravitySelect();
  paramsContainer.append(gSelect.element, paramControls.g.element);

  // Applied Force, Direction, Initial Velocity, Incline Length
  const forceSub = document.createElement('div');
  forceSub.className = 'sub-group';
  paramControls.appliedForce = createSliderInput({
    id: 'appliedForce', label: 'Applied Force (F)', unit: 'N', min: 0, max: 200, step: 0.5, precision: 1, value: params.appliedForce,
    onChange: (v) => { params.appliedForce = v; onParamChanged(); }
  });
  paramControls.forceDir = createSelect({
    id: 'forceDir', label: 'Applied Force Direction', options: FORCE_DIRECTIONS, value: params.forceDir,
    onChange: (v) => { params.forceDir = v; onParamChanged(); }
  });
  paramControls.v0 = createSliderInput({
    id: 'v0', label: 'Initial Velocity (+down / −up)', unit: 'm/s', min: -10, max: 10, step: 0.1, precision: 2, value: params.v0,
    onChange: (v) => { params.v0 = v; onParamChanged(); }
  });
  paramControls.length = createSliderInput({
    id: 'length', label: 'Incline Length (L)', unit: 'm', min: 1, max: 10, step: 0.2, precision: 1, value: params.length,
    onChange: (v) => { params.length = v; onParamChanged(); }
  });
  forceSub.append(paramControls.appliedForce.element, paramControls.forceDir.element, paramControls.v0.element, paramControls.length.element);
  paramsContainer.appendChild(forceSub);

  // Vector & Display Toggles
  const vecTogglesEl = document.getElementById('vector-toggles');
  const dispTogglesEl = document.getElementById('display-toggles');
  const vecDefs = [
    { key: 'showWeight', label: 'Weight mg', dot: INCLINE_COLORS.weight },
    { key: 'showWeightComp', label: 'mg sin/cos', dot: INCLINE_COLORS.weight },
    { key: 'showNormal', label: 'Normal N', dot: INCLINE_COLORS.normal },
    { key: 'showFriction', label: 'Friction f', dot: INCLINE_COLORS.friction },
    { key: 'showApplied', label: 'Applied F', dot: INCLINE_COLORS.applied },
    { key: 'showNetForce', label: 'Net F_net', dot: '#334155' },
    { key: 'showVel', label: 'Velocity v', dot: INCLINE_COLORS.velocity },
    { key: 'showAccel', label: 'Accel a', dot: INCLINE_COLORS.accel }
  ];
  for (const vd of vecDefs) {
    const tgl = createToggle({
      id: vd.key, label: vd.label, checked: params[vd.key], colorDot: vd.dot,
      onChange: (v) => { params[vd.key] = v; syncURLState(params, schema); renderAll(); }
    });
    paramControls[vd.key] = tgl;
    vecTogglesEl.appendChild(tgl.element);
  }

  const dispDefs = [
    { key: 'showTexture', label: 'Rough Texture' },
    { key: 'showBend', label: 'Hinge Bend Angle' },
    { key: 'showLabels', label: 'Canvas Labels' },
    { key: 'showGraphs', label: 'Live Graphs' },
    { key: 'showEnergy', label: 'Energy & Work' },
    { key: 'showFormula', label: 'Formula Panel' }
  ];
  function applySectionVisibility() {
    graphsCard.classList.toggle('hidden', !params.showGraphs);
    energyCard.classList.toggle('hidden', !params.showEnergy);
    formulaCard.classList.toggle('hidden', !params.showFormula);
  }
  for (const dd of dispDefs) {
    const tgl = createToggle({
      id: dd.key, label: dd.label, checked: params[dd.key],
      onChange: (v) => { params[dd.key] = v; applySectionVisibility(); syncURLState(params, schema); renderAll(); }
    });
    paramControls[dd.key] = tgl;
    dispTogglesEl.appendChild(tgl.element);
  }
  applySectionVisibility();

  // Compare Mode
  const compareToggleWrap = document.getElementById('compare-toggle-wrap');
  const compareOptsEl = document.getElementById('compare-options');
  const ghostSummaryBadge = document.getElementById('ghost-summary-badge');
  const ghostControlsEl = document.getElementById('ghost-controls');

  const compareToggle = createToggle({
    id: 'compare-enable', label: 'Enable Ghost Incline Overlay', checked: compareEnabled,
    onChange: (v) => {
      compareEnabled = v;
      compareOptsEl.classList.toggle('hidden', !compareEnabled);
      simLoop.reset();
    }
  });
  compareToggleWrap.appendChild(compareToggle.element);

  function updateGhostBadge() {
    ghostSummaryBadge.textContent = `Ghost: θ=${ghostParams.angle.toFixed(0)}°, μ_k=${ghostParams.muK.toFixed(2)}, g=${ghostParams.g.toFixed(2)}`;
  }
  const gAng = createSliderInput({
    id: 'ghost-angle', label: 'Ghost Angle', unit: 'deg', min: 0, max: 90, step: 0.5, precision: 1, value: ghostParams.angle,
    onChange: (v) => { ghostParams.angle = v; updateGhostBadge(); simLoop.reset(); }
  });
  const gMu = createSliderInput({
    id: 'ghost-mu', label: 'Ghost Friction (μ_s=μ_k)', unit: '', min: 0, max: 1.2, step: 0.01, precision: 2, value: ghostParams.muK,
    onChange: (v) => { ghostParams.muS = v; ghostParams.muK = v; updateGhostBadge(); simLoop.reset(); }
  });
  const gG = createSliderInput({
    id: 'ghost-g', label: 'Ghost Gravity', unit: 'm/s²', min: 1, max: 30, step: 0.01, precision: 2, value: ghostParams.g,
    onChange: (v) => { ghostParams.g = v; updateGhostBadge(); simLoop.reset(); }
  });
  ghostControlsEl.append(gAng.element, gMu.element, gG.element);

  function syncGhostControls() {
    gAng.setValue(ghostParams.angle, false);
    gMu.setValue(ghostParams.muK, false);
    gG.setValue(ghostParams.g, false);
    updateGhostBadge();
  }
  updateGhostBadge();

  document.getElementById('btn-snapshot-ghost').addEventListener('click', () => {
    ghostParams = { ...params };
    syncGhostControls();
    simLoop.reset();
    showToast('Captured current incline parameters as Ghost!');
  });

  // Transport Events
  btnPlay.addEventListener('click', () => {
    const done = isCustomMode ? customState.stopped : state.stopped;
    if (done) simLoop.reset();
    simLoop.toggle();
  });
  btnReset.addEventListener('click', () => simLoop.reset());
  document.getElementById('btn-clear-canvas').addEventListener('click', () => {
    smartboardInk.clear();
    if (isCustomMode) {
      customSpec.bodies = [];
      customSpec.patches = [];
      selectedCustom = null;
      wbBtnDelete.disabled = true;
      syncCustomAndReset(true);
      showToast('Cleared custom shapes, patches & ink');
    } else {
      simLoop.reset();
      showToast('Cleared ink, graphs & overlays');
    }
  });
  btnStep.addEventListener('click', () => simLoop.stepFrame());

  // =========================================================================
  // Custom Workbench Builder & Video Auto-Demo Integration
  // =========================================================================
  const customCounter = { body: 1, patch: 1 };

  function renderCustomBuilder() {
    customBuilderEl.innerHTML = '';

    // 1. Quick Multi-Shape Lab Template Picker
    const tplSelect = createSelect({
      id: 'custom-tpl-select',
      label: 'Quick Shape Lab Setup',
      options: [
        { value: 'current', label: 'Choose a custom setup...' },
        ...CUSTOM_TEMPLATES.map((t) => ({ value: t.id, label: t.label }))
      ],
      value: 'current',
      onChange: (val) => {
        const tpl = CUSTOM_TEMPLATES.find((x) => x.id === val);
        if (!tpl) return;
        customSpec = sanitizeCustomSpec(tpl.build());
        selectedCustom = customSpec.bodies[0] ? { type: 'body', id: customSpec.bodies[0].id } : null;
        if (wbBtnDelete) wbBtnDelete.disabled = !selectedCustom || customSpec.bodies.length <= 1;
        syncCustomAndReset(true);
        showToast(`Loaded: ${tpl.label}`);
      }
    });
    customBuilderEl.appendChild(tplSelect.element);

    // 2. Selected Item Inspector (Shape OR Surface Patch)
    if (selectedCustom?.type === 'body') {
      const b = customSpec.bodies.find((x) => x.id === selectedCustom.id);
      if (b) {
        const card = document.createElement('div');
        card.className = 'custom-inspector-card';
        card.innerHTML = `
          <div class="custom-inspector-card__head">
            <span class="custom-inspector-card__title">Selected Object: ${b.name}</span>
            <span class="badge badge--core" style="background:${b.color};color:#fff;">Shape</span>
          </div>
        `;
        const shapeSel = createSelect({
          id: 'cust-body-shape',
          label: 'Geometry & Inertia',
          options: INCLINE_SHAPES.map((s) => ({ value: s.id, label: s.label })),
          value: b.shape,
          onChange: (v) => {
            const meta = INCLINE_SHAPES.find((x) => x.id === v) || INCLINE_SHAPES[0];
            b.shape = meta.id;
            b.name = meta.short;
            b.color = meta.color;
            syncCustomAndReset(true);
          }
        });
        const mSlider = createSliderInput({
          id: 'cust-body-mass', label: 'Mass (m)', unit: 'kg', min: 0.2, max: 20, step: 0.2, precision: 1, value: b.mass,
          onChange: (v) => { b.mass = v; syncCustomAndReset(false); }
        });
        const rSlider = createSliderInput({
          id: 'cust-body-rad', label: 'Radius / Size (R)', unit: 'm', min: 0.18, max: 0.65, step: 0.02, precision: 2, value: b.radius,
          onChange: (v) => { b.radius = v; syncCustomAndReset(false); }
        });
        const sSlider = createSliderInput({
          id: 'cust-body-s0', label: 'Start Position (s₀, upper slope)', unit: 'm', min: 0,
          max: Math.max(0.5, customSpec.len1 - b.radius * 1.1 - 0.03),
          step: 0.1, precision: 1, value: b.s0,
          onChange: (v) => { b.s0 = v; syncCustomAndReset(false); }
        });
        card.append(shapeSel.element, mSlider.element, rSlider.element, sSlider.element);
        customBuilderEl.appendChild(card);
      }
    } else if (selectedCustom?.type === 'patch') {
      const p = customSpec.patches.find((x) => x.id === selectedCustom.id);
      if (p) {
        const card = document.createElement('div');
        card.className = 'custom-inspector-card';
        card.innerHTML = `
          <div class="custom-inspector-card__head">
            <span class="custom-inspector-card__title">Surface Patch: ${p.label}</span>
            <span class="badge badge--neutral">${p.kind === 'ice' ? 'Low μ' : 'High μ'}</span>
          </div>
        `;
        const muSSlider = createSliderInput({
          id: 'cust-patch-mus', label: 'Patch Static μ_s', unit: '', min: 0, max: 1.2, step: 0.01, precision: 2, value: p.muS,
          onChange: (v) => { p.muS = v; if (p.muK > v) p.muK = v; syncCustomAndReset(false); }
        });
        const muKSlider = createSliderInput({
          id: 'cust-patch-muk', label: 'Patch Kinetic μ_k', unit: '', min: 0, max: 1.2, step: 0.01, precision: 2, value: p.muK,
          onChange: (v) => { p.muK = Math.min(v, p.muS); syncCustomAndReset(false); }
        });
        card.append(muSSlider.element, muKSlider.element);
        customBuilderEl.appendChild(card);
      }
    }

    // 3. Two-Segment Ramp & Surface Properties
    const envCard = document.createElement('div');
    envCard.className = 'custom-inspector-card';
    envCard.innerHTML = `<div class="custom-inspector-card__head"><span class="custom-inspector-card__title">2-Segment Track &amp; Physics</span></div>`;

    const a1 = createSliderInput({
      id: 'cust-angle1', label: 'Upper Slope (θ₁)', unit: 'deg', min: 2, max: 82, step: 0.5, precision: 1, value: customSpec.angle1,
      onChange: (v) => { customSpec.angle1 = v; syncCustomAndReset(false); }
    });
    const a2 = createSliderInput({
      id: 'cust-angle2', label: 'Lower Run-Out (θ₂)', unit: 'deg', min: 0, max: 55, step: 0.5, precision: 1, value: customSpec.angle2,
      onChange: (v) => { customSpec.angle2 = v; syncCustomAndReset(false); }
    });
    const muBase = createSliderInput({
      id: 'cust-mus', label: 'Base Track Static μ_s', unit: '', min: 0, max: 1.2, step: 0.01, precision: 2, value: customSpec.muS,
      onChange: (v) => { customSpec.muS = v; if (customSpec.muK > v) customSpec.muK = v; syncCustomAndReset(false); }
    });
    const muKBase = createSliderInput({
      id: 'cust-muk', label: 'Base Track Kinetic μ_k', unit: '', min: 0, max: 1.2, step: 0.01, precision: 2, value: customSpec.muK,
      onChange: (v) => { customSpec.muK = Math.min(v, customSpec.muS); syncCustomAndReset(false); }
    });
    const hingeLoss = createSliderInput({
      id: 'cust-hinge-loss', label: 'Hinge Energy Loss', unit: '%', min: 0, max: 50, step: 1, precision: 0,
      value: Math.round((customSpec.hingeLoss || 0) * 100),
      onChange: (v) => { customSpec.hingeLoss = v / 100; syncCustomAndReset(false); }
    });
    const bumpTgl = createToggle({
      id: 'cust-bumper', label: 'Elastic End Bumper (Bounce)', checked: customSpec.bumperEnabled,
      onChange: (v) => { customSpec.bumperEnabled = v; syncCustomAndReset(true); }
    });
    envCard.append(a1.element, a2.element, muBase.element, muKBase.element, hingeLoss.element, bumpTgl.element);
    if (customSpec.bumperEnabled) {
      const restS = createSliderInput({
        id: 'cust-rest', label: 'Bumper Restitution (e)', unit: '', min: 0.2, max: 1.0, step: 0.05, precision: 2, value: customSpec.bumperRestitution,
        onChange: (v) => { customSpec.bumperRestitution = v; syncCustomAndReset(false); }
      });
      envCard.appendChild(restS.element);
    }
    customBuilderEl.appendChild(envCard);
  }

  function addCustomShape(shapeId) {
    const meta = INCLINE_SHAPES.find((s) => s.id === shapeId) || INCLINE_SHAPES[0];
    const existing = customSpec.bodies[0] || {
      id: 'b1',
      mass: 4.0,
      radius: 0.34
    };
    customSpec.bodies = [
      {
        id: existing.id || 'b1',
        name: meta.short,
        shape: meta.id,
        mass: existing.mass ?? 4.0,
        radius: existing.radius ?? 0.34,
        s0: existing.s0,
        color: meta.color
      }
    ];
    selectedCustom = { type: 'body', id: customSpec.bodies[0].id };
    if (wbBtnDelete) wbBtnDelete.disabled = true;
    syncCustomAndReset(true);
    showToast(`Shape set to ${meta.short} (single mass on ramp)`);
  }

  function addCustomPatch(kind) {
    if (customSpec.patches.length >= 6) {
      showToast('Max 6 surface patches allowed.');
      return;
    }
    const id = `p-${Date.now().toString(36)}-${customCounter.patch++}`;
    const totalL = customSpec.len1 + customSpec.len2;
    const sStart = Math.min(totalL - 2.2, 1.8 + customSpec.patches.length * 1.4);
    customSpec.patches.push({
      id,
      kind,
      label: kind === 'ice' ? 'Ice' : 'Sandpaper',
      sStart: Number(sStart.toFixed(1)),
      sEnd: Number(Math.min(totalL, sStart + 2.0).toFixed(1)),
      muS: kind === 'ice' ? 0.04 : 0.85,
      muK: kind === 'ice' ? 0.03 : 0.72
    });
    selectedCustom = { type: 'patch', id };
    if (wbBtnDelete) wbBtnDelete.disabled = false;
    syncCustomAndReset(true);
    showToast(kind === 'ice' ? 'Added Ice Patch (low friction)' : 'Added Sandpaper Patch (high friction)');
  }

  document.getElementById('wb-add-circle').addEventListener('click', () => addCustomShape('circle'));
  document.getElementById('wb-add-box').addEventListener('click', () => addCustomShape('box'));
  document.getElementById('wb-add-sphere').addEventListener('click', () => addCustomShape('sphere'));
  document.getElementById('wb-add-ring').addEventListener('click', () => addCustomShape('ring'));
  document.getElementById('wb-add-hex').addEventListener('click', () => addCustomShape('hex'));
  document.getElementById('wb-add-crate').addEventListener('click', () => addCustomShape('crate'));
  document.getElementById('wb-add-ice').addEventListener('click', () => addCustomPatch('ice'));
  document.getElementById('wb-add-rough').addEventListener('click', () => addCustomPatch('rough'));

  wbBtnDelete.addEventListener('click', () => {
    if (!selectedCustom) return;
    if (selectedCustom.type === 'body' && customSpec.bodies.length > 1) {
      customSpec.bodies = customSpec.bodies.filter((b) => b.id !== selectedCustom.id);
      selectedCustom = customSpec.bodies[0] ? { type: 'body', id: customSpec.bodies[0].id } : null;
    } else if (selectedCustom.type === 'patch') {
      customSpec.patches = customSpec.patches.filter((p) => p.id !== selectedCustom.id);
      selectedCustom = customSpec.bodies[0] ? { type: 'body', id: customSpec.bodies[0].id } : null;
    }
    wbBtnDelete.disabled = !selectedCustom || (selectedCustom.type === 'body' && customSpec.bodies.length <= 1);
    syncCustomAndReset(true);
  });

  document.getElementById('wb-clear-canvas').addEventListener('click', () => {
    customSpec = defaultCustomSpec();
    selectedCustom = customSpec.bodies[0] ? { type: 'body', id: customSpec.bodies[0].id } : null;
    wbBtnDelete.disabled = customSpec.bodies.length <= 1;
    syncCustomAndReset(true);
    showToast('Custom incline scene reset.');
  });

  const demoSeenKey = (m) => (m === 'custom' ? 'physics-lab-incline-demo-custom-v1' : 'physics-lab-incline-demo-standard-v1');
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
      try { localStorage.setItem(demoSeenKey(mode), '1'); } catch {}
    }
  });

  function triggerModeVideoDemo(targetMode, force = false) {
    if (!force) {
      if (new URLSearchParams(window.location.search).get('debug') === 'labels') return;
      try {
        if (localStorage.getItem(demoSeenKey(targetMode)) === '1') return;
      } catch {}
    }
    try { localStorage.setItem(demoSeenKey(targetMode), '1'); } catch {}
    videoDemo.start(targetMode);
  }

  document.getElementById('btn-replay-demo').addEventListener('click', () => {
    triggerModeVideoDemo(isCustomMode ? 'custom' : 'standard', true);
  });

  function setSimulationMode(custom, { showDemo = false } = {}) {
    isCustomMode = Boolean(custom);
    params.customMode = isCustomMode;
    btnModeStd.setAttribute('aria-pressed', String(!isCustomMode));
    btnModeCustom.setAttribute('aria-pressed', String(isCustomMode));
    canvas.classList.toggle('is-custom-mode', isCustomMode);
    workbenchBar.classList.toggle('hidden', !isCustomMode);
    customBuilderEl.classList.toggle('hidden', !isCustomMode);
    paramsContainer.classList.toggle('hidden', isCustomMode);
    expModeSwitch.classList.toggle('hidden', isCustomMode);
    compareCard.classList.toggle('hidden', isCustomMode);
    predictCard.classList.toggle('hidden', isCustomMode);
    paramsExpBadge.textContent = isCustomMode
      ? 'Custom Shapes'
      : (params.experiment === 'raise' ? 'Auto-Raise θ' : (params.experiment === 'ramp-force' ? 'Ramp Force F' : 'Normal Run'));

    if (isCustomMode) {
      renderCustomBuilder();
      if (wbBtnDelete) {
        wbBtnDelete.disabled = !selectedCustom || (selectedCustom.type === 'body' && customSpec.bodies.length <= 1);
      }
      if (showDemo) triggerModeVideoDemo('custom', false);
    }
    syncURLState(params, schema);
    simLoop.reset();
  }

  btnModeStd.addEventListener('click', () => setSimulationMode(false));
  btnModeCustom.addEventListener('click', () => setSimulationMode(true, { showDemo: true }));
  speedRange.addEventListener('input', () => {
    const s = parseFloat(speedRange.value) || 1;
    speedValue.textContent = `${s.toFixed(1)}×`;
    simLoop.setSpeed(s);
  });

  function wireCollapse(btnId, bodyId) {
    const b = document.getElementById(btnId);
    const body = document.getElementById(bodyId);
    b.addEventListener('click', () => {
      const hidden = body.classList.toggle('hidden');
      b.textContent = hidden ? 'Expand' : 'Collapse';
      b.setAttribute('aria-expanded', String(!hidden));
    });
  }
  wireCollapse('btn-collapse-vectors', 'vectors-body');
  wireCollapse('btn-collapse-graphs', 'graphs-body');
  wireCollapse('btn-collapse-predict', 'predict-body');

  // Share, Projector, Smartboard Pen, Screenshot, Record, Theme
  document.getElementById('btn-share').addEventListener('click', async () => {
    const { url, copied } = await copyShareURL(params, schema);
    showToast(copied ? 'Shareable simulation link copied!' : `URL updated: ${url}`);
  });

  const projector = initProjectorMode({
    toggleBtns: [document.getElementById('btn-projector'), document.getElementById('btn-projector-exit')],
    onToggle: () => { refreshThemeCache(); setTimeout(renderAll, 50); }
  });

  const smartboardInk = initSmartboardInk({
    stageEl: canvas.parentElement,
    toggleBtns: [document.getElementById('btn-annotate')],
    clearBtns: [document.getElementById('btn-ink-clear')],
    colorBtn: document.getElementById('btn-ink-color'),
    onStateChange: (on) => showToast(on ? 'Smartboard Pen active' : 'Smartboard Pen off')
  });

  document.getElementById('btn-screenshot').addEventListener('click', () => {
    const ok = captureCanvasPNG(canvas, 'block-on-incline.png', {
      backgroundColor: cachedTheme.bgCanvas,
      overlayCanvas: smartboardInk.hasInk() ? smartboardInk.getCanvas() : null
    });
    showToast(ok ? 'PNG screenshot saved!' : 'Screenshot failed.');
  });

  const btnRecord = document.getElementById('btn-record');
  const recorder = createCanvasRecorder(canvas, {
    filename: 'block-on-incline.webm',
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

  // Tabs & Problems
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
      setTimeout(() => { for (const gr of allGraphs) gr.resize(); renderAll(); }, 30);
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
      const levelClass = prob.level === 'Foundation' ? 'badge--foundation' : (prob.level === 'Core' ? 'badge--core' : 'badge--advanced');
      const head = document.createElement('div');
      head.className = 'problem-card__head';
      head.innerHTML = `<h2 class="card__title">${prob.title}</h2><span class="badge ${levelClass}">${prob.level}</span>`;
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
        inp.type = 'number'; inp.step = 'any'; inp.id = inputId; inp.placeholder = `Enter ${inpDef.unit}`;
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
      btnCheck.type = 'button'; btnCheck.className = 'btn btn--primary'; btnCheck.textContent = 'Check Answer';
      btnCheck.addEventListener('click', () => {
        const parts = []; let allOk = true; let anyMissing = false;
        for (const inpDef of prob.inputs) {
          const val = parseFloat(inputMap[inpDef.key].value);
          if (!Number.isFinite(val)) { anyMissing = true; allOk = false; continue; }
          const ok = Math.abs(val - inpDef.answer) <= inpDef.tolerance;
          if (!ok) allOk = false;
          parts.push(`${inpDef.label}: ${ok ? '✓ Correct' : `✗ Expected ≈ ${inpDef.answer} ${inpDef.unit}`}`);
        }
        feedbackEl.classList.remove('hidden', 'problem-feedback--ok', 'problem-feedback--bad');
        if (anyMissing && parts.length === 0) {
          feedbackEl.classList.add('problem-feedback--bad');
          feedbackEl.textContent = 'Please enter your numerical answer(s) first.';
        } else {
          feedbackEl.classList.add(allOk ? 'problem-feedback--ok' : 'problem-feedback--bad');
          feedbackEl.textContent = (anyMissing ? 'Incomplete — ' : '') + parts.join(' | ');
        }
      });

      const btnHint = document.createElement('button');
      btnHint.type = 'button'; btnHint.className = 'btn'; btnHint.textContent = 'Show Hint';
      btnHint.addEventListener('click', () => {
        const hidden = hintEl.classList.toggle('hidden');
        btnHint.textContent = hidden ? 'Show Hint' : 'Hide Hint';
      });

      const btnSol = document.createElement('button');
      btnSol.type = 'button'; btnSol.className = 'btn'; btnSol.textContent = 'Show Worked Solution';
      btnSol.addEventListener('click', () => {
        const hidden = solEl.classList.toggle('hidden');
        btnSol.textContent = hidden ? 'Show Worked Solution' : 'Hide Worked Solution';
      });

      const btnSetup = document.createElement('button');
      btnSetup.type = 'button'; btnSetup.className = 'btn btn--ghost'; btnSetup.textContent = 'Set up in simulation';
      btnSetup.addEventListener('click', () => {
        applyParamsAndReset(prob.setupParams, { compare: false });
        problemBannerText.textContent = `Loaded ${prob.title} — Press Play to verify numerically!`;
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
    if (videoDemo.isActive()) {
      if (e.key === 'Escape') {
        e.preventDefault();
        videoDemo.stop(false);
      }
      return;
    }
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (e.code === 'Space') {
      e.preventDefault();
      const done = isCustomMode ? customState.stopped : state.stopped;
      if (done) simLoop.reset();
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

  window.runEnergyConservationTest = runEnergyConservationTest;
  window.runCustomEnergyConservationTest = runCustomEnergyConservationTest;
  window.runInclineHingeTests = runInclineHingeTests;

  syncExperimentButtons();
  setSimulationMode(isCustomMode, { showDemo: false });
  pushLiveSamples();
  renderAll();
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
