/**
 * atwood.js — Atwood Machine Simulation Module
 *
 * Follows the canonical simulation contract documented in /docs/NEW_SIMULATION.md:
 *   defineParams(), createState(params), resetState(state, params),
 *   step(state, dt, params, options), draw(ctx, state, layout, opts),
 *   getGraphData(state), presets, problems
 */

import { DEFAULT_FIXED_DT, createRK4Workspace, rk4Step, createFixedStepper } from '../../../../shared/js/integrator.js';
import { createSimLoop } from '../../../../shared/js/simLoop.js';
import { createLiveGraph } from '../../../../shared/js/graph.js';
import { drawVector, getVectorColors, scaleVectorLength, createVectorLabeler } from '../../../../shared/js/vectors.js';
import { createSliderInput, createToggle, createSelect } from '../../../../shared/js/controls.js';
import { decodeStateFromURL, syncURLState, copyShareURL } from '../../../../shared/js/urlState.js';
import { initProjectorMode } from '../../../../shared/js/projector.js';
import { captureCanvasPNG, createCanvasRecorder } from '../../../../shared/js/recorder.js';
import { initSmartboardInk } from '../../../../shared/js/smartboard.js';
import { formatNumber, formatWithUnit, formatTime, formatSigned } from '../../../../shared/js/format.js';
import { drawLabBackdrop, drawBrushedMetalRect, drawCylindricalMass, drawBraidedRope } from '../../../../shared/js/labStudio.js';
import {
  CUSTOM_MAX_HEIGHT_M,
  defaultCustomSpec,
  cloneSpec,
  sanitizeCustomSpec,
  nextElementId,
  formatElementLabel,
  getWorkbenchMetrics,
  visualPulleyPx,
  alignConnectedElements,
  getWorkbenchDiagnostics,
  compileCustomSpec,
  createCustomState,
  resetCustomState,
  stepCustom,
  hitTestCustomElement,
  drawCustom,
  getCustomFormulaHTML
} from './customAtwood.js';
import { createVideoDemoPlayer } from './demoPlayer.js';

export const PULLEY_RADIUS = 0.1; // Fixed 0.1 m radius
export const INITIAL_HEIGHT = 2.0; // Both masses start 2.0 m above floor (4.0 m max height)
export const MAX_HEIGHT = INITIAL_HEIGHT * 2;

export const GRAVITY_PRESETS = [
  { value: 'earth', label: 'Earth (9.80 m/s²)', g: 9.8 },
  { value: 'moon', label: 'Moon (1.62 m/s²)', g: 1.62 },
  { value: 'mars', label: 'Mars (3.71 m/s²)', g: 3.71 },
  { value: 'jupiter', label: 'Jupiter (24.80 m/s²)', g: 24.8 },
  { value: 'custom', label: 'Custom', g: null }
];

/**
 * Parameter & URL state schema for the Atwood Machine simulation.
 */
export function defineParams() {
  return {
    m1: { type: 'number', min: 0.1, max: 10, step: 0.1, default: 3, precision: 2 },
    m2: { type: 'number', min: 0.1, max: 10, step: 0.1, default: 2, precision: 2 },
    M: { type: 'number', min: 0, max: 5, step: 0.1, default: 0, precision: 2 },
    g: { type: 'number', min: 0.1, max: 30, step: 0.01, default: 9.8, precision: 2 },
    friction: { type: 'number', min: 0, max: 0.5, step: 0.01, default: 0, precision: 2 },
    speed: { type: 'number', min: 0.1, max: 4, step: 0.1, default: 1, precision: 1 },

    // Vector & Display Toggles
    showWeight: { type: 'boolean', default: true },
    showTension: { type: 'boolean', default: true },
    showNetForce: { type: 'boolean', default: false },
    showVelocity: { type: 'boolean', default: true },
    showAccel: { type: 'boolean', default: true },
    showLabels: { type: 'boolean', default: true },
    showGraphs: { type: 'boolean', default: true },
    showFormula: { type: 'boolean', default: true },
    showEnergyBars: { type: 'boolean', default: true },

    // Custom Builder Mode
    customMode: { type: 'boolean', default: false },
    customSpec: { type: 'json', default: defaultCustomSpec() },

    // Compare (Ghost) Mode
    compareMode: { type: 'boolean', default: false },
    gm1: { type: 'number', min: 0.1, max: 10, step: 0.1, default: 3, precision: 2 },
    gm2: { type: 'number', min: 0.1, max: 10, step: 0.1, default: 2, precision: 2 },
    gM: { type: 'number', min: 0, max: 5, step: 0.1, default: 2, precision: 2 },
    gg: { type: 'number', min: 0.1, max: 30, step: 0.01, default: 9.8, precision: 2 },
    gfriction: { type: 'number', min: 0, max: 0.5, step: 0.01, default: 0, precision: 2 }
  };
}

/**
 * Named simulation presets.
 */
export const presets = [
  {
    id: 'm3_m2',
    label: 'm₁ = 3 kg, m₂ = 2 kg (Ideal)',
    params: { m1: 3, m2: 2, M: 0, g: 9.8, friction: 0 }
  },
  {
    id: 'equilibrium',
    label: 'Equal masses (equilibrium)',
    params: { m1: 3, m2: 3, M: 0, g: 9.8, friction: 0 }
  },
  {
    id: 'heavy_light',
    label: 'Heavy vs light (m₁ = 9, m₂ = 1)',
    params: { m1: 9, m2: 1, M: 0, g: 9.8, friction: 0 }
  },
  {
    id: 'moon',
    label: 'Moon (g = 1.62 m/s²)',
    params: { m1: 3, m2: 2, M: 0, g: 1.62, friction: 0 }
  },
  {
    id: 'massive_pulley',
    label: 'Massive pulley (M = 2 kg)',
    params: { m1: 5, m2: 3, M: 2, g: 9.8, friction: 0 }
  },
  {
    id: 'pulley_friction',
    label: 'Pulley with friction',
    params: { m1: 4, m2: 2, M: 1, g: 9.8, friction: 0.35 }
  }
];

/**
 * Practice problems JSON array (Foundation, Core, Advanced levels only).
 */
export const problems = [
  {
    id: 'prob-1',
    level: 'Foundation',
    title: 'Problem 1: Ideal Atwood Machine',
    question:
      'Two blocks of mass m₁ = 3 kg and m₂ = 2 kg hang over an ideal massless, frictionless pulley (M = 0). With g = 9.8 m/s², find the magnitude of the acceleration a and the string tension T.',
    setupParams: { m1: 3, m2: 2, M: 0, g: 9.8, friction: 0 },
    inputs: [
      { key: 'a', label: 'Acceleration (a)', unit: 'm/s²', answer: 1.96, tolerance: 0.05 },
      { key: 'T', label: 'String Tension (T)', unit: 'N', answer: 23.52, tolerance: 0.3 }
    ],
    hint:
      'Treat both masses together along the string: net driving force is (m₁ − m₂)g and total inertia is (m₁ + m₂). Then isolate either block (e.g. T = m₂(g + a)) to solve for tension.',
    solutionHtml: `
      <p><strong>1. Acceleration:</strong> For an ideal pulley (M = 0), tension is uniform throughout the light string:</p>
      <p class="mono">a = (m₁ − m₂)g / (m₁ + m₂) = (3 − 2) × 9.8 / (3 + 2) = 9.8 / 5 = <strong>1.96 m/s²</strong></p>
      <p><strong>2. Tension:</strong> Using T = 2 m₁ m₂ g / (m₁ + m₂) (or isolating m₂: T − m₂g = m₂a):</p>
      <p class="mono">T = 2 × 3 × 2 × 9.8 / (3 + 2) = 117.6 / 5 = <strong>23.52 N</strong></p>
    `
  },
  {
    id: 'prob-2',
    level: 'Core',
    title: 'Problem 2: Massive Uniform Disc Pulley',
    question:
      'Blocks m₁ = 5 kg and m₂ = 3 kg hang over a uniform disc pulley of mass M = 2 kg and radius R = 0.1 m (axle friction = 0, g = 9.8 m/s²). Find the acceleration a and both tensions T₁ (on m₁) and T₂ (on m₂).',
    setupParams: { m1: 5, m2: 3, M: 2, g: 9.8, friction: 0 },
    inputs: [
      { key: 'a', label: 'Acceleration (a)', unit: 'm/s²', answer: 2.18, tolerance: 0.05 },
      { key: 'T1', label: 'Tension T₁ (left)', unit: 'N', answer: 38.11, tolerance: 0.4 },
      { key: 'T2', label: 'Tension T₂ (right)', unit: 'N', answer: 35.93, tolerance: 0.4 }
    ],
    hint:
      'A uniform disc has I = ½MR², so I/R² = ½M = 1 kg adds to the effective inertia in the denominator. Notice that T₁ must exceed T₂ to supply torque (T₁ − T₂)R = Iα.',
    solutionHtml: `
      <p><strong>1. Effective inertia of the pulley:</strong> I = ½MR², so I/R² = 0.5 × 2 = 1.0 kg.</p>
      <p><strong>2. Acceleration:</strong></p>
      <p class="mono">a = (m₁ − m₂)g / (m₁ + m₂ + I/R²) = (5 − 3) × 9.8 / (5 + 3 + 1) = 19.6 / 9 ≈ <strong>2.18 m/s²</strong></p>
      <p><strong>3. Tensions on each side:</strong></p>
      <p class="mono">T₁ = m₁(g − a) = 5 × (9.8 − 2.178) = <strong>38.11 N</strong></p>
      <p class="mono">T₂ = m₂(g + a) = 3 × (9.8 + 2.178) = <strong>35.93 N</strong></p>
    `
  },
  {
    id: 'prob-3',
    level: 'Advanced',
    title: 'Problem 3: Floor Impact Speed & Time',
    question:
      'Two masses m₁ = 4 kg and m₂ = 1 kg are released from rest over an ideal pulley (M = 0, g = 9.8 m/s²). The heavier mass starts 2 m above the floor. Find the speed v with which it hits the floor and the time t taken.',
    setupParams: { m1: 4, m2: 1, M: 0, g: 9.8, friction: 0 },
    inputs: [
      { key: 'v', label: 'Impact Speed (v)', unit: 'm/s', answer: 4.85, tolerance: 0.08 },
      { key: 't', label: 'Time Taken (t)', unit: 's', answer: 0.825, tolerance: 0.03 }
    ],
    hint:
      'First calculate the constant downward acceleration a = (m₁ − m₂)g / (m₁ + m₂), then apply constant-acceleration kinematics over distance s = 2.0 m starting from rest (v² = 2as, s = ½at²).',
    solutionHtml: `
      <p><strong>1. Constant acceleration:</strong></p>
      <p class="mono">a = (4 − 1) × 9.8 / (4 + 1) = 29.4 / 5 = <strong>5.88 m/s²</strong></p>
      <p><strong>2. Impact speed after falling s = 2.0 m from rest:</strong></p>
      <p class="mono">v = √(2 a s) = √(2 × 5.88 × 2.0) = √23.52 ≈ <strong>4.85 m/s</strong></p>
      <p><strong>3. Time taken to reach the floor:</strong></p>
      <p class="mono">t = √(2 s / a) = √(4.0 / 5.88) ≈ <strong>0.825 s</strong> (or v / a ≈ 0.825 s)</p>
    `
  }
];

/**
 * Computes closed-form analytic Atwood kinematics and tensions.
 */
export function computeAnalytic(params, velocity = 0) {
  const { m1, m2, M, g, friction } = params;
  const R = PULLEY_RADIUS;
  const I = 0.5 * M * R * R;
  const iOverR2 = 0.5 * M;
  const mEff = m1 + m2 + iOverR2;
  const fDrive = (m1 - m2) * g;
  const fFricMax = friction / R;

  let a = 0;
  let heldByEquilibrium = false;

  if (Math.abs(velocity) < 1e-7) {
    if (Math.abs(fDrive) <= fFricMax + 1e-12) {
      a = 0;
      heldByEquilibrium = true;
    } else {
      a = (fDrive - Math.sign(fDrive) * fFricMax) / mEff;
    }
  } else {
    a = (fDrive - Math.sign(velocity) * fFricMax) / mEff;
  }

  const T1 = m1 * (g - a);
  const T2 = m2 * (g + a);
  const tIdeal = (2 * m1 * m2 * g) / (m1 + m2);

  return {
    R,
    I,
    iOverR2,
    mEff,
    fDrive,
    fFricMax,
    a,
    T1,
    T2,
    tIdeal,
    heldByEquilibrium
  };
}

/**
 * ODE derivative function for RK4: y = [x, v] where x is m1 downward displacement (m).
 * Mutates `out` in place with zero allocations.
 */
function atwoodDeriv(y, _t, out, params) {
  const v = y[1];
  out[0] = v;

  const { m1, m2, M, g, friction } = params;
  const fDrive = (m1 - m2) * g;
  const fFric = friction / PULLEY_RADIUS;
  const mEff = m1 + m2 + 0.5 * M;

  if (Math.abs(v) < 1e-7) {
    if (Math.abs(fDrive) <= fFric) {
      out[1] = 0;
    } else {
      out[1] = (fDrive - Math.sign(fDrive) * fFric) / mEff;
    }
  } else {
    out[1] = (fDrive - Math.sign(v) * fFric) / mEff;
  }
}

/**
 * Allocates reusable simulation state object (zero allocations during step/draw).
 */
export function createState(params, initialX = 0, initialV = 0) {
  const state = {
    y: new Float64Array([initialX, initialV]),
    rk4ws: createRK4Workspace(2),
    t: 0,
    x: initialX,
    v: initialV,
    a: 0,
    theta: -initialX / PULLEY_RADIUS,
    h1: INITIAL_HEIGHT - initialX,
    h2: INITIAL_HEIGHT + initialX,
    T1: 0,
    T2: 0,
    ke1: 0,
    ke2: 0,
    kep: 0,
    ke: 0,
    pe1: 0,
    pe2: 0,
    pe: 0,
    totalE: 0,
    initialE: 0,
    frictionLoss: 0,
    impactLoss: 0,
    stopped: false,
    stopReason: '',
    equilibrium: false,
    impactSpeed: 0,
    impactTime: 0,
    // Pre-allocated arrays for graphs (mutated in place)
    graphPos: [INITIAL_HEIGHT, INITIAL_HEIGHT],
    graphVel: [0, 0],
    graphAcc: [0, 0],
    graphEng: [0, 0, 0]
  };
  resetState(state, params, initialX, initialV);
  return state;
}

function updateDerivedQuantities(state, params) {
  const { m1, m2, M, g } = params;
  const x = state.y[0];
  const v = state.y[1];

  state.x = x;
  state.v = v;
  state.theta = -x / PULLEY_RADIUS;
  state.h1 = INITIAL_HEIGHT - x;
  state.h2 = INITIAL_HEIGHT + x;

  if (state.stopped) {
    state.a = 0;
    state.T1 = m1 * g;
    state.T2 = m2 * g;
    state.equilibrium = false;
  } else {
    const ana = computeAnalytic(params, v);
    state.a = ana.a;
    state.T1 = ana.T1;
    state.T2 = ana.T2;
    state.equilibrium = ana.heldByEquilibrium;
  }

  state.ke1 = 0.5 * m1 * v * v;
  state.ke2 = 0.5 * m2 * v * v;
  state.kep = 0.25 * M * v * v; // 0.5 * (0.5*M*R^2) * (v/R)^2 = 0.25*M*v^2
  state.ke = state.ke1 + state.ke2 + state.kep;

  state.pe1 = m1 * g * state.h1;
  state.pe2 = m2 * g * state.h2;
  state.pe = state.pe1 + state.pe2;
  state.totalE = state.ke + state.pe;

  const dissipated = Math.max(0, state.initialE - state.totalE);
  if (state.stopped) {
    state.frictionLoss = Math.max(0, dissipated - state.impactLoss);
  } else {
    state.frictionLoss = dissipated;
  }

  // Update graph tuples in place (zero allocation)
  state.graphPos[0] = state.h1;
  state.graphPos[1] = state.h2;
  state.graphVel[0] = state.v;
  state.graphVel[1] = -state.v;
  state.graphAcc[0] = state.a;
  state.graphAcc[1] = -state.a;
  state.graphEng[0] = state.ke;
  state.graphEng[1] = state.pe;
  state.graphEng[2] = state.totalE;
}

export function resetState(state, params, initialX = 0, initialV = 0) {
  state.y[0] = initialX;
  state.y[1] = initialV;
  state.t = 0;
  state.stopped = false;
  state.stopReason = '';
  state.impactSpeed = 0;
  state.impactTime = 0;
  state.impactLoss = 0;
  state.frictionLoss = 0;

  const { m1, m2, M, g } = params;
  const h1 = INITIAL_HEIGHT - initialX;
  const h2 = INITIAL_HEIGHT + initialX;
  const ke0 = 0.5 * (m1 + m2 + 0.5 * M) * initialV * initialV;
  const pe0 = m1 * g * h1 + m2 * g * h2;
  state.initialE = ke0 + pe0;

  updateDerivedQuantities(state, params);
}

/**
 * Advances simulation by one fixed step `dt` using RK4.
 * Returns false if simulation hits floor/pulley stop.
 */
export function step(state, dt, params, options = { checkStops: true }) {
  if (state.stopped) return false;

  const checkStops = options?.checkStops !== false;
  const { m1, m2, M, g, friction } = params;
  const fDrive = (m1 - m2) * g;
  const fFric = friction / PULLEY_RADIUS;

  // Exact static equilibrium / stiction when starting at rest
  if (Math.abs(state.y[1]) < 1e-12 && Math.abs(fDrive) <= fFric) {
    state.t += dt;
    updateDerivedQuantities(state, params);
    return true;
  }

  const xPrev = state.y[0];
  const vPrev = state.y[1];
  const tPrev = state.t;

  rk4Step(state.y, tPrev, dt, atwoodDeriv, state.rk4ws, params);

  // Stiction capture if friction brings velocity across zero
  if (friction > 0 && vPrev * state.y[1] <= 0 && Math.abs(fDrive) <= fFric) {
    state.y[1] = 0;
  }

  state.t = tPrev + dt;

  // Check inelastic floor & pulley stops (unless disabled for unbounded energy conservation test)
  if (checkStops && (state.y[0] >= INITIAL_HEIGHT || state.y[0] <= -INITIAL_HEIGHT)) {
    const targetX = state.y[0] >= INITIAL_HEIGHT ? INITIAL_HEIGHT : -INITIAL_HEIGHT;
    const dx = state.y[0] - xPrev;
    const aAvg = (state.y[1] - vPrev) / dt;

    // Solve xPrev + vPrev * tau + 0.5 * aAvg * tau^2 = targetX for precise sub-step impact
    let tau = dt;
    if (Math.abs(dx) > 1e-12) {
      if (Math.abs(aAvg) > 1e-9) {
        const disc = Math.max(0, vPrev * vPrev + 2 * aAvg * (targetX - xPrev));
        const r1 = (-vPrev + Math.sqrt(disc)) / aAvg;
        const r2 = (-vPrev - Math.sqrt(disc)) / aAvg;
        const valid1 = r1 >= 0 && r1 <= dt + 1e-9;
        const valid2 = r2 >= 0 && r2 <= dt + 1e-9;
        if (valid1 && valid2) tau = Math.min(r1, r2);
        else if (valid1) tau = r1;
        else if (valid2) tau = r2;
        else tau = dt * ((targetX - xPrev) / dx);
      } else {
        tau = dt * ((targetX - xPrev) / dx);
      }
      tau = Math.max(0, Math.min(dt, tau));
    }

    const vImpact = vPrev + aAvg * tau;
    state.impactTime = tPrev + tau;
    state.impactSpeed = Math.abs(vImpact);
    state.impactLoss = 0.5 * (m1 + m2 + 0.5 * M) * vImpact * vImpact;
    state.t = state.impactTime;
    state.y[0] = targetX;
    state.y[1] = 0;
    state.stopped = true;
    state.stopReason = targetX > 0 ? 'm1-floor' : 'm2-floor';

    updateDerivedQuantities(state, params);
    return false;
  }

  updateDerivedQuantities(state, params);
  return true;
}

/**
 * Returns pre-allocated graph sample arrays for the 4 live graphs.
 */
export function getGraphData(state) {
  return {
    t: state.t,
    pos: state.graphPos,
    vel: state.graphVel,
    acc: state.graphAcc,
    eng: state.graphEng
  };
}

// Cached Canvas theme colors (refreshed only on init / theme / projector change)
const drawThemeCache = {
  bg: '#ffffff',
  structure: '#334155',
  rope: '#475569',
  pulleyFill: '#e2e8f0',
  pulleyStroke: '#1e293b',
  mass1: '#2563eb',
  mass2: '#0d9488',
  floor: '#94a3b8',
  text: '#0f172a',
  muted: '#64748b',
  grid: 'rgba(15, 23, 42, 0.08)',
  ghost: 'rgba(100, 116, 139, 0.42)',
  labelBg: 'rgba(255, 255, 255, 0.88)',
  vectors: {
    weight: '#dc2626',
    tension: '#2563eb',
    velocity: '#16a34a',
    acceleration: '#ea580c',
    netForce: '#7c3aed'
  }
};

function refreshDrawThemeCache() {
  if (typeof getComputedStyle !== 'function') return;
  const s = getComputedStyle(document.documentElement);
  drawThemeCache.bg = s.getPropertyValue('--bg-canvas').trim() || '#ffffff';
  drawThemeCache.structure = s.getPropertyValue('--canvas-structure').trim() || '#334155';
  drawThemeCache.rope = s.getPropertyValue('--canvas-rope').trim() || '#475569';
  drawThemeCache.pulleyFill = s.getPropertyValue('--canvas-pulley-fill').trim() || '#e2e8f0';
  drawThemeCache.pulleyStroke = s.getPropertyValue('--canvas-pulley-stroke').trim() || '#1e293b';
  drawThemeCache.mass1 = s.getPropertyValue('--canvas-mass1').trim() || '#2563eb';
  drawThemeCache.mass2 = s.getPropertyValue('--canvas-mass2').trim() || '#0d9488';
  drawThemeCache.floor = s.getPropertyValue('--canvas-floor').trim() || '#94a3b8';
  drawThemeCache.text = s.getPropertyValue('--text-primary').trim() || '#0f172a';
  drawThemeCache.muted = s.getPropertyValue('--text-muted').trim() || '#64748b';
  drawThemeCache.grid = s.getPropertyValue('--canvas-grid').trim() || 'rgba(15,23,42,0.08)';
  drawThemeCache.ghost = s.getPropertyValue('--canvas-ghost').trim() || 'rgba(100,116,139,0.42)';
  const isDarkLike =
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    document.documentElement.getAttribute('data-projector') === 'true' ||
    (!document.documentElement.getAttribute('data-theme') &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  drawThemeCache.isDark = isDarkLike;
  drawThemeCache.labelBg = isDarkLike ? 'rgba(15, 23, 42, 0.90)' : 'rgba(255, 255, 255, 0.90)';
  drawThemeCache.vectors = getVectorColors(document.documentElement);
}

function blockSizeFromMass(mass, compact) {
  const scale = Math.cbrt(Math.max(0.1, mass));
  const w = (compact ? 28 : 34) + scale * (compact ? 8 : 10);
  const h = (compact ? 26 : 32) + scale * (compact ? 7.5 : 9.5);
  return { w, h };
}

/**
 * Renders the Atwood Machine apparatus, ruler, blocks, ghost overlay, and vectors onto Canvas 2D.
 */
export function draw(ctx, state, layout, opts) {
  const { width, height, dpr } = layout;
  if (width < 20 || height < 20) return;

  const compact = width < 480;
  const projector = opts.projector === true;
  const baseFont = projector ? 15 : (compact ? 10.5 : 12);
  const { params, toggles, ghostState, ghostParams, labeler } = opts;

  const isDark = Boolean(drawThemeCache.isDark);
  // Geometry metrics (leave top breathing room for stage banner)
  const yCeiling = compact ? 52 : 58;
  const pulleyR = Math.min(50, Math.max(34, width * 0.08));
  const cx = Math.round(width * 0.54);
  const cy = yCeiling + pulleyR + 12;
  const maxBlockH = compact ? 44 : 56;
  const yTopLimit = cy + pulleyR + maxBlockH + 14; // Bottom edge of block when h = 4.0 m
  const yFloor = height - 42;
  const travelSpan = Math.max(96, yFloor - yTopLimit);
  const pxPerMeter = travelSpan / MAX_HEIGHT;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Studio Backdrop & Lab Bench Floor
  drawLabBackdrop(ctx, width, height, { style: 'studio', isDark, projector, groundY: yFloor });

  const x1 = cx - pulleyR;
  const x2 = cx + pulleyR;
  const rulerX = Math.max(46, cx - pulleyR - (compact ? 82 : 145));
  const canvasBounds = { width, height, pad: 6 };

  // Subtle height grid & side ruler (0 m to 4 m)
  ctx.strokeStyle = drawThemeCache.grid;
  ctx.lineWidth = 1;
  for (let h = 0; h <= MAX_HEIGHT + 1e-6; h += 0.5) {
    const gy = yFloor - h * pxPerMeter;
    ctx.beginPath();
    ctx.moveTo(rulerX, gy);
    ctx.lineTo(width - 16, gy);
    ctx.stroke();
  }

  // Ruler spine
  ctx.strokeStyle = drawThemeCache.muted;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rulerX, yFloor);
  ctx.lineTo(rulerX, yFloor - MAX_HEIGHT * pxPerMeter);
  ctx.stroke();

  ctx.fillStyle = drawThemeCache.muted;
  ctx.font = `600 ${compact ? 10 : 11}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let h = 0; h <= MAX_HEIGHT + 1e-6; h += 0.5) {
    const ty = yFloor - h * pxPerMeter;
    const major = Math.abs(h - Math.round(h)) < 1e-6;
    ctx.beginPath();
    ctx.moveTo(rulerX - (major ? 8 : 4), ty);
    ctx.lineTo(rulerX, ty);
    ctx.stroke();
    if (major) {
      ctx.fillText(`${h.toFixed(0)} m`, rulerX - 11, h < 0.01 ? ty - 6 : ty);
    }
  }

  // Floor surface
  ctx.fillStyle = drawThemeCache.floor;
  ctx.fillRect(14, yFloor, width - 28, 6);
  ctx.strokeStyle = drawThemeCache.structure;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(14, yFloor);
  ctx.lineTo(width - 14, yFloor);
  ctx.stroke();

  if (toggles.showLabels) {
    ctx.fillStyle = drawThemeCache.muted;
    ctx.font = `600 ${compact ? 10 : 11}px Inter, sans-serif`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillText('Floor (0.0 m)', width - 18, yFloor + 12);
  }

  // Laboratory Steel Gantry Stand + Pulley Mounting Bracket
  const colX = Math.max(14, rulerX - (compact ? 42 : 58));
  if (!projector && colX >= 14) {
    // Cast-iron base bolted onto floor
    drawBrushedMetalRect(ctx, colX - 18, yFloor - 9, 44, 10, { radius: 3, tint: 'darkIron', isDark, bolts: true });
    // Vertical brushed steel upright column
    drawBrushedMetalRect(ctx, colX - 6, yCeiling - 14, 12, yFloor - (yCeiling - 14) - 8, { vertical: true, radius: 2, tint: 'steel', isDark });
    // Overhead steel cross-arm clamping column to pulley clevis
    drawBrushedMetalRect(ctx, colX - 8, yCeiling - 14, cx + 48 - (colX - 8), 11, { radius: 3, tint: 'darkIron', isDark, bolts: true });
  } else {
    drawBrushedMetalRect(ctx, cx - 56, yCeiling - 12, 112, 11, { radius: 3, tint: 'darkIron', isDark, projector });
  }
  // Brushed clevis support arm to pulley axle
  drawBrushedMetalRect(ctx, cx - 4, yCeiling - 4, 8, cy - (yCeiling - 4), { vertical: true, radius: 2, tint: 'steel', isDark, projector });

  // Ghost Run Overlay (Compare mode)
  if (toggles.compareMode && ghostState && ghostParams) {
    const gSize1 = blockSizeFromMass(ghostParams.m1, compact);
    const gSize2 = blockSizeFromMass(ghostParams.m2, compact);
    const gBottom1 = yFloor - ghostState.h1 * pxPerMeter;
    const gBottom2 = yFloor - ghostState.h2 * pxPerMeter;

    ctx.save();
    ctx.strokeStyle = drawThemeCache.ghost;
    ctx.fillStyle = drawThemeCache.ghost;
    ctx.lineWidth = 2;
    ctx.setLineDash([5, 4]);

    // Ghost ropes
    ctx.beginPath();
    ctx.moveTo(x1, cy);
    ctx.lineTo(x1, gBottom1 - gSize1.h);
    ctx.moveTo(x2, cy);
    ctx.lineTo(x2, gBottom2 - gSize2.h);
    ctx.stroke();

    // Ghost pulley spoke marker
    ctx.beginPath();
    const gSpokeX = cx + Math.cos(ghostState.theta) * (pulleyR - 5);
    const gSpokeY = cy + Math.sin(ghostState.theta) * (pulleyR - 5);
    ctx.moveTo(cx, cy);
    ctx.lineTo(gSpokeX, gSpokeY);
    ctx.stroke();

    // Ghost blocks
    ctx.strokeRect(x1 - gSize1.w * 0.5, gBottom1 - gSize1.h, gSize1.w, gSize1.h);
    ctx.strokeRect(x2 - gSize2.w * 0.5, gBottom2 - gSize2.h, gSize2.w, gSize2.h);

    if (toggles.showLabels) {
      ctx.setLineDash([]);
      ctx.font = `600 ${Math.max(10, baseFont - 2)}px Inter, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText('Ghost', x1 + gSize1.w * 0.5 + 4, gBottom1 - 2);
      ctx.textAlign = 'right';
      ctx.fillText('Ghost', x2 - gSize2.w * 0.5 - 4, gBottom2 - 2);
    }
    ctx.restore();
  }

  // Main Blocks geometry
  const size1 = blockSizeFromMass(params.m1, compact);
  const size2 = blockSizeFromMass(params.m2, compact);
  const bottom1 = yFloor - state.h1 * pxPerMeter;
  const bottom2 = yFloor - state.h2 * pxPerMeter;
  const top1 = bottom1 - size1.h;
  const top2 = bottom2 - size2.h;

  // Moving Braided Cord (taut over pulley groove with continuous weave motion)
  const ropeOffsetPx = (state.x || 0) * pxPerMeter;
  ctx.save();
  ctx.strokeStyle = projector ? '#ffffff' : isDark ? '#94a3b8' : '#57534e';
  ctx.lineWidth = 3.2;
  ctx.beginPath();
  ctx.arc(cx, cy, pulleyR, Math.PI, 0, false);
  ctx.stroke();
  ctx.restore();
  drawBraidedRope(ctx, x1, cy, x1, top1 - 4, { offsetPx: ropeOffsetPx, width: 3.2, isDark, projector });
  drawBraidedRope(ctx, x2, cy, x2, top2 - 4, { offsetPx: -ropeOffsetPx, width: 3.2, isDark, projector });

  // Machined Grooved Pulley Wheel
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(state.theta);

  if (projector) {
    ctx.fillStyle = drawThemeCache.pulleyFill;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, pulleyR - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else {
    const rimGrad = ctx.createRadialGradient(-pulleyR * 0.25, -pulleyR * 0.25, 4, 0, 0, pulleyR);
    rimGrad.addColorStop(0, isDark ? '#94a3b8' : '#f8fafc');
    rimGrad.addColorStop(0.65, isDark ? '#475569' : '#cbd5e1');
    rimGrad.addColorStop(1, isDark ? '#1e293b' : '#64748b');
    ctx.fillStyle = rimGrad;
    ctx.strokeStyle = isDark ? '#0f172a' : '#334155';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, pulleyR - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // Inner machined flange groove
  ctx.strokeStyle = isDark ? '#1e293b' : '#475569';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, pulleyR - 6.5, 0, Math.PI * 2);
  ctx.stroke();

  // 6 machined spokes (with orange reference spoke for unambiguous angular velocity)
  for (let i = 0; i < 6; i++) {
    const ang = (i * Math.PI) / 3;
    ctx.strokeStyle = i === 0 ? drawThemeCache.vectors.acceleration : (isDark ? '#cbd5e1' : '#334155');
    ctx.lineWidth = i === 0 ? 3.2 : 2.1;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(ang) * (pulleyR - 7.5), Math.sin(ang) * (pulleyR - 7.5));
    ctx.stroke();
  }

  // Ball-bearing brass/steel axle cap
  ctx.fillStyle = projector ? '#ffffff' : '#d97706';
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.beginPath();
  ctx.arc(0, 0, 2.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (toggles.showLabels) {
    ctx.fillStyle = drawThemeCache.muted;
    ctx.font = `600 ${Math.max(10, baseFont - 1)}px Inter, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const pulleyLabel = params.M > 0 ? `Pulley M = ${formatNumber(params.M, 1)} kg` : 'Ideal Pulley (M = 0)';
    ctx.fillText(pulleyLabel, cx + pulleyR + 10, cy - 10);
    if (params.friction > 0) {
      ctx.fillText(`Axle τ = ${formatNumber(params.friction, 2)} N·m`, cx + pulleyR + 10, cy + 8);
    }
  }

  // Draw Mass 1 (anodized steel) and Mass 2 (machined brass) + proximity floor shadows
  function drawMassBlock(bx, topY, bw, bh, mass, labelPrefix, color, metallicStyle) {
    const bottomY = topY + bh;
    if (!projector) {
      const distRatio = Math.max(0, 1 - (yFloor - bottomY) / 180);
      if (distRatio > 0.04) {
        ctx.save();
        ctx.fillStyle = `rgba(15, 23, 42, ${0.06 + distRatio * 0.22})`;
        ctx.beginPath();
        ctx.ellipse(bx, yFloor + 2, bw * (0.35 + distRatio * 0.16), 3 + distRatio * 2.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
    drawCylindricalMass(ctx, bx, topY, bw, bh, {
      color,
      metallicStyle,
      label: labelPrefix,
      subLabel: toggles.showLabels ? `${formatNumber(mass, 1)} kg` : '',
      projector
    });
  }

  drawMassBlock(x1, top1, size1.w, size1.h, params.m1, 'm₁', drawThemeCache.mass1, 'anodized');
  drawMassBlock(x2, top2, size2.w, size2.h, params.m2, 'm₂', drawThemeCache.mass2, 'brass');

  // Subtle horizontal height alignment ticks to ruler
  ctx.save();
  ctx.strokeStyle = drawThemeCache.mass1;
  ctx.globalAlpha = 0.45;
  ctx.setLineDash([3, 3]);
  ctx.beginPath();
  ctx.moveTo(rulerX, bottom1);
  ctx.lineTo(x1 - size1.w * 0.5, bottom1);
  ctx.stroke();

  ctx.strokeStyle = drawThemeCache.mass2;
  ctx.beginPath();
  ctx.moveTo(rulerX, bottom2);
  ctx.lineTo(x2 - size2.w * 0.5, bottom2);
  ctx.stroke();
  ctx.restore();

  // Force, Velocity, and Acceleration Vectors
  const maxForceRef = Math.max(10, Math.max(params.m1, params.m2) * params.g);
  const maxVecPx = compact ? 84 : 118;
  const forceScale = maxVecPx / maxForceRef;
  const velScale = 22;
  const accScale = 12;

  const cy1 = top1 + size1.h * 0.5;
  const cy2 = top2 + size2.h * 0.5;
  const vc = drawThemeCache.vectors;
  const labelFont = Math.max(10, baseFont - 1);

  if (labeler) {
    labeler.beginFrame({
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      projector,
      obstacles: [
        { kind: 'circle', cx, cy, r: pulleyR + 6, label: 'pulley' },
        { kind: 'aabb', x: x1 - size1.w * 0.5, y: top1, w: size1.w, h: size1.h, margin: 6, label: 'm1' },
        { kind: 'aabb', x: x2 - size2.w * 0.5, y: top2, w: size2.w, h: size2.h, margin: 6, label: 'm2' }
      ]
    });
  }

  // 1. Weight vectors (Red, pointing downward)
  if (toggles.showWeight) {
    const w1 = params.m1 * params.g;
    const w2 = params.m2 * params.g;
    const len1 = scaleVectorLength(w1, forceScale, 18, maxVecPx);
    const len2 = scaleVectorLength(w2, forceScale, 18, maxVecPx);

    drawVector(ctx, {
      x: x1 - 7,
      y: bottom1 - 4,
      dx: 0,
      dy: len1,
      color: vc.weight,
      shortLabel: 'm₁g',
      fullLabel: `m₁g = ${formatNumber(w1, 1)} N`,
      labelKey: 'atwood-w1',
      showLabel: toggles.showLabels,
      labelSide: 'left',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });

    drawVector(ctx, {
      x: x2 + 7,
      y: bottom2 - 4,
      dx: 0,
      dy: len2,
      color: vc.weight,
      shortLabel: 'm₂g',
      fullLabel: `m₂g = ${formatNumber(w2, 1)} N`,
      labelKey: 'atwood-w2',
      showLabel: toggles.showLabels,
      labelSide: 'right',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });
  }

  // 2. Tension vectors (Blue, pointing upward from top hooks)
  if (toggles.showTension) {
    const lenT1 = scaleVectorLength(state.T1, forceScale, 18, maxVecPx);
    const lenT2 = scaleVectorLength(state.T2, forceScale, 18, maxVecPx);

    drawVector(ctx, {
      x: x1 - 7,
      y: top1,
      dx: 0,
      dy: -lenT1,
      color: vc.tension,
      shortLabel: 'T₁',
      fullLabel: `T₁ = ${formatNumber(state.T1, 1)} N`,
      labelKey: 'atwood-t1',
      showLabel: toggles.showLabels,
      labelSide: 'left',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });

    drawVector(ctx, {
      x: x2 + 7,
      y: top2,
      dx: 0,
      dy: -lenT2,
      color: vc.tension,
      shortLabel: 'T₂',
      fullLabel: `T₂ = ${formatNumber(state.T2, 1)} N`,
      labelKey: 'atwood-t2',
      showLabel: toggles.showLabels,
      labelSide: 'right',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });
  }

  // 3. Net force vectors (Violet)
  if (toggles.showNetForce && !state.stopped) {
    const fNet1 = params.m1 * state.a; // downward positive for m1
    const fNet2 = -params.m2 * state.a; // downward positive for m2
    if (Math.abs(fNet1) > 1e-3) {
      const lenF1 = scaleVectorLength(fNet1, forceScale, 18, maxVecPx);
      const lenF2 = scaleVectorLength(fNet2, forceScale, 18, maxVecPx);
      drawVector(ctx, {
        x: x1 + size1.w * 0.5 + 10,
        y: cy1,
        dx: 0,
        dy: Math.sign(fNet1) * lenF1,
        color: vc.netForce,
        shortLabel: 'F₁',
        fullLabel: `F₁ = ${formatNumber(Math.abs(fNet1), 1)} N`,
        labelKey: 'atwood-f1',
        showLabel: toggles.showLabels,
        labelSide: fNet1 > 0 ? 'bottom' : 'top',
        bounds: canvasBounds,
        labelBg: drawThemeCache.labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
      drawVector(ctx, {
        x: x2 - size2.w * 0.5 - 10,
        y: cy2,
        dx: 0,
        dy: Math.sign(fNet2) * lenF2,
        color: vc.netForce,
        shortLabel: 'F₂',
        fullLabel: `F₂ = ${formatNumber(Math.abs(fNet2), 1)} N`,
        labelKey: 'atwood-f2',
        showLabel: toggles.showLabels,
        labelSide: fNet2 > 0 ? 'bottom' : 'top',
        bounds: canvasBounds,
        labelBg: drawThemeCache.labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
    }
  }

  // 4. Velocity vectors (Green, outboard of blocks)
  if (toggles.showVelocity && Math.abs(state.v) > 1e-3) {
    const lenV = scaleVectorLength(state.v, velScale, 18, maxVecPx);
    const dir1 = Math.sign(state.v); // +down for m1
    drawVector(ctx, {
      x: x1 - size1.w * 0.5 - 14,
      y: cy1,
      dx: 0,
      dy: dir1 * lenV,
      color: vc.velocity,
      shortLabel: 'v₁',
      fullLabel: `v₁ = ${formatNumber(Math.abs(state.v), 2)} m/s`,
      labelKey: 'atwood-v1',
      showLabel: toggles.showLabels,
      labelSide: 'left',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });
    drawVector(ctx, {
      x: x2 + size2.w * 0.5 + 14,
      y: cy2,
      dx: 0,
      dy: -dir1 * lenV,
      color: vc.velocity,
      shortLabel: 'v₂',
      fullLabel: `v₂ = ${formatNumber(Math.abs(state.v), 2)} m/s`,
      labelKey: 'atwood-v2',
      showLabel: toggles.showLabels,
      labelSide: 'right',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });
  }

  // 5. Acceleration vectors (Orange, outboard)
  if (toggles.showAccel && Math.abs(state.a) > 1e-3 && !state.stopped) {
    const lenA = scaleVectorLength(state.a, accScale, 18, maxVecPx);
    const dirA = Math.sign(state.a);
    const offsetOut = Math.abs(state.v) > 1e-3 && toggles.showVelocity ? 30 : 14;
    drawVector(ctx, {
      x: x1 - size1.w * 0.5 - offsetOut,
      y: cy1,
      dx: 0,
      dy: dirA * lenA,
      color: vc.acceleration,
      shortLabel: 'a',
      fullLabel: `a = ${formatNumber(Math.abs(state.a), 2)} m/s²`,
      labelKey: 'atwood-a1',
      showLabel: toggles.showLabels,
      labelSide: 'left',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
      labeler,
      projector,
      fontSize: labelFont
    });
    drawVector(ctx, {
      x: x2 + size2.w * 0.5 + offsetOut,
      y: cy2,
      dx: 0,
      dy: -dirA * lenA,
      color: vc.acceleration,
      shortLabel: 'a',
      fullLabel: `a = ${formatNumber(Math.abs(state.a), 2)} m/s²`,
      labelKey: 'atwood-a2',
      showLabel: toggles.showLabels,
      labelSide: 'right',
      bounds: canvasBounds,
      labelBg: drawThemeCache.labelBg,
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
 * Self-contained energy conservation test over 60 simulated seconds (14,400 RK4 steps).
 * Verifies relative energy drift stays well below 0.01% (1e-4).
 */
export function runEnergyConservationTest() {
  const testParams = { m1: 3, m2: 2, M: 1.5, g: 9.8, friction: 0 };
  const s = createState(testParams);
  const E0 = s.initialE;
  const totalSteps = Math.round(60 / DEFAULT_FIXED_DT); // 14,400 steps

  let maxRelDrift = 0;
  for (let i = 0; i < totalSteps; i++) {
    step(s, DEFAULT_FIXED_DT, testParams, { checkStops: false });
    const drift = Math.abs(s.totalE - E0) / E0;
    if (drift > maxRelDrift) maxRelDrift = drift;
  }

  const passed = maxRelDrift < 1e-4;
  const report = {
    passed,
    simulatedSeconds: s.t,
    steps: totalSteps,
    initialEnergyJ: E0,
    finalEnergyJ: s.totalE,
    maxRelativeDrift: maxRelDrift,
    maxDriftPercent: `${(maxRelDrift * 100).toFixed(8)}%`,
    thresholdPercent: '0.01000000%'
  };
  console.info('[Atwood Energy Conservation Test]', report);
  return report;
}

export function runCustomEnergyConservationTest() {
  const cases = [
    {
      id: 'basic_workbench',
      maxSec: 20,
      spec: defaultCustomSpec()
    },
    {
      id: 'double_atwood',
      maxSec: 20,
      spec: {
        g: 9.8,
        pulleys: [
          { id: 'P1', x: 0.5, y: 0.16, pinned: true, M: 0.5, R: 0.1, friction: 0 },
          { id: 'P2', x: 0.62, y: 0.42, pinned: false, M: 0.4, R: 0.08, friction: 0 }
        ],
        masses: [
          { id: 'm1', x: 0.38, y: 0.56, mass: 4.0 },
          { id: 'm2', x: 0.54, y: 0.68, mass: 2.5 },
          { id: 'm3', x: 0.70, y: 0.68, mass: 1.0 }
        ],
        strings: [
          { id: 'S1', stringMass: 0, nodes: [{ kind: 'mass', id: 'm1' }, { kind: 'pulley', id: 'P1', role: 'wheel' }, { kind: 'pulley', id: 'P2', role: 'axle' }] },
          { id: 'S2', stringMass: 0, nodes: [{ kind: 'mass', id: 'm2' }, { kind: 'pulley', id: 'P2', role: 'wheel' }, { kind: 'mass', id: 'm3' }] }
        ]
      }
    },
    {
      id: 'block_tackle_2to1',
      maxSec: 20,
      spec: {
        g: 9.8,
        pulleys: [
          { id: 'P1', x: 0.42, y: 0.16, pinned: true, M: 0.2, R: 0.1, friction: 0 },
          { id: 'P2', x: 0.62, y: 0.48, pinned: false, M: 0.5, R: 0.09, friction: 0 }
        ],
        masses: [
          { id: 'm1', x: 0.34, y: 0.56, mass: 3.0 },
          { id: 'm2', x: 0.62, y: 0.72, mass: 5.0 }
        ],
        strings: [
          { id: 'S1', stringMass: 0, nodes: [{ kind: 'ceiling', x: 0.68 }, { kind: 'pulley', id: 'P2', role: 'wheel' }, { kind: 'pulley', id: 'P1', role: 'wheel' }, { kind: 'mass', id: 'm1' }] },
          { id: 'S2', stringMass: 0, nodes: [{ kind: 'pulley', id: 'P2', role: 'axle' }, { kind: 'mass', id: 'm2' }] }
        ]
      }
    },
    {
      id: 'series_blocks',
      maxSec: 20,
      spec: {
        g: 9.8,
        pulleys: [{ id: 'P1', x: 0.5, y: 0.16, pinned: true, M: 0.5, R: 0.1, friction: 0 }],
        masses: [
          { id: 'm1', x: 0.4, y: 0.45, mass: 2.5 },
          { id: 'm2', x: 0.6, y: 0.55, mass: 2.0 },
          { id: 'm3', x: 0.4, y: 0.70, mass: 1.5 }
        ],
        strings: [
          { id: 'S1', stringMass: 0, nodes: [{ kind: 'mass', id: 'm1' }, { kind: 'pulley', id: 'P1', role: 'wheel' }, { kind: 'mass', id: 'm2' }] },
          { id: 'S2', stringMass: 0, nodes: [{ kind: 'mass', id: 'm1' }, { kind: 'mass', id: 'm3' }] }
        ]
      }
    },
    {
      id: 'heavy_rope',
      maxSec: 2.5,
      spec: {
        g: 9.8,
        pulleys: [{ id: 'P1', x: 0.5, y: 0.16, pinned: true, M: 1.0, R: 0.1, friction: 0 }],
        masses: [
          { id: 'm1', x: 0.4, y: 0.56, mass: 3.0 },
          { id: 'm2', x: 0.6, y: 0.56, mass: 2.6 }
        ],
        strings: [
          { id: 'S1', stringMass: 0.8, nodes: [{ kind: 'mass', id: 'm1' }, { kind: 'pulley', id: 'P1', role: 'wheel' }, { kind: 'mass', id: 'm2' }] }
        ]
      }
    }
  ];

  const results = [];
  for (const c of cases) {
    const model = compileCustomSpec(cloneSpec(c.spec));
    const s = createCustomState(model);
    const E0 = s.initialE;
    const totalSteps = Math.round(c.maxSec / DEFAULT_FIXED_DT);
    let maxRelDrift = 0;
    for (let i = 0; i < totalSteps; i++) {
      stepCustom(s, DEFAULT_FIXED_DT, model, { checkStops: false });
      const drift = Math.abs(s.totalE - E0) / Math.max(1e-6, E0);
      if (drift > maxRelDrift) maxRelDrift = drift;
    }
    results.push({
      id: c.id,
      passed: maxRelDrift < 1e-4,
      maxRelativeDrift: maxRelDrift,
      initialEnergyJ: E0,
      finalEnergyJ: s.totalE
    });
  }
  return {
    passed: results.every((r) => r.passed),
    results
  };
}

if (typeof window !== 'undefined') {
  window.runEnergyConservationTest = runEnergyConservationTest;
  window.runCustomEnergyConservationTest = runCustomEnergyConservationTest;
}

// ============================================================================
// UI Bootstrap (only runs on the Atwood simulation page)
// ============================================================================

function initAtwoodUI() {
  const canvas = document.getElementById('sim-canvas');
  if (!canvas) return;

  const schema = defineParams();
  const initialConfig = decodeStateFromURL(schema);

  // Active simulation parameters (kept in a mutable object to avoid allocations)
  const simParams = {
    m1: initialConfig.m1,
    m2: initialConfig.m2,
    M: initialConfig.M,
    g: initialConfig.g,
    friction: initialConfig.friction
  };

  let isCustomMode = Boolean(initialConfig.customMode);
  let customSpec = sanitizeCustomSpec(initialConfig.customSpec);
  let customModel = compileCustomSpec(customSpec);
  let customState = createCustomState(customModel);

  const ghostParams = {
    m1: initialConfig.gm1,
    m2: initialConfig.gm2,
    M: initialConfig.gM,
    g: initialConfig.gg,
    friction: initialConfig.gfriction
  };

  const toggles = {
    showWeight: initialConfig.showWeight,
    showTension: initialConfig.showTension,
    showNetForce: initialConfig.showNetForce,
    showVelocity: initialConfig.showVelocity,
    showAccel: initialConfig.showAccel,
    showLabels: initialConfig.showLabels,
    showGraphs: initialConfig.showGraphs,
    showFormula: initialConfig.showFormula,
    showEnergyBars: initialConfig.showEnergyBars,
    compareMode: initialConfig.compareMode
  };

  let currentSpeed = initialConfig.speed;

  // Theme setup (follows system preference unless toggled)
  const savedTheme = localStorage.getItem('physics-sim-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    document.documentElement.setAttribute('data-theme', savedTheme);
  }
  refreshDrawThemeCache();

  // Simulation states
  const mainState = createState(simParams);
  const ghostState = createState(ghostParams);

  // Canvas layout metrics (updated by ResizeObserver)
  const canvasLayout = { width: 600, height: 420, dpr: window.devicePixelRatio || 1 };
  const ctx = canvas.getContext('2d');

  // DOM References
  const stageBanner = document.getElementById('stage-banner');
  const btnPlay = document.getElementById('btn-play');
  const btnReset = document.getElementById('btn-reset');
  const btnStep = document.getElementById('btn-step');
  const speedRange = document.getElementById('speed-range');
  const speedValue = document.getElementById('speed-value');

  const outTime = document.getElementById('out-time');
  const outDisp = document.getElementById('out-disp');
  const outVel = document.getElementById('out-vel');
  const outAcc = document.getElementById('out-acc');
  const outT1 = document.getElementById('out-t1');
  const outT2 = document.getElementById('out-t2');
  const outEnergy = document.getElementById('out-energy');
  const outStatus = document.getElementById('out-status');
  const checkPill = document.getElementById('num-vs-formula-pill');

  const energyCard = document.getElementById('energy-bars-card');
  const outEnergyLoss = document.getElementById('out-energy-loss');
  const barKe1 = document.getElementById('bar-ke1');
  const barKe2 = document.getElementById('bar-ke2');
  const barKep = document.getElementById('bar-kep');
  const barPe1 = document.getElementById('bar-pe1');
  const barPe2 = document.getElementById('bar-pe2');
  const barEtot = document.getElementById('bar-etot');
  const valKe1 = document.getElementById('val-ke1');
  const valKe2 = document.getElementById('val-ke2');
  const valKep = document.getElementById('val-kep');
  const valPe1 = document.getElementById('val-pe1');
  const valPe2 = document.getElementById('val-pe2');
  const valEtot = document.getElementById('val-etot');

  const graphsCard = document.getElementById('graphs-card');
  const graphsBody = document.getElementById('graphs-body');
  const btnCollapseGraphs = document.getElementById('btn-collapse-graphs');

  const formulaCard = document.getElementById('formula-card');
  const formulaCaseBadge = document.getElementById('formula-case-badge');
  const formulaContent = document.getElementById('formula-content');

  const toastEl = document.getElementById('toast');
  let toastTimer = 0;

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('toast--visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('toast--visible');
    }, 2400);
  }

  // Live Graphs
  const vc = getVectorColors();
  const graphPos = createLiveGraph(document.getElementById('graph-pos'), {
    yLabel: 'Height',
    yUnit: 'm',
    includeZero: true,
    minSpan: 1.0,
    series: [
      { key: 'y1', label: 'y₁ (m₁)', color: '#2563eb' },
      { key: 'y2', label: 'y₂ (m₂)', color: '#0d9488' }
    ]
  });

  const graphVel = createLiveGraph(document.getElementById('graph-vel'), {
    yLabel: 'Velocity',
    yUnit: 'm/s',
    includeZero: true,
    minSpan: 1.0,
    series: [
      { key: 'v1', label: 'v₁ (m₁↓)', color: vc.velocity },
      { key: 'v2', label: 'v₂ (m₂↓)', color: '#0d9488', dashed: true }
    ]
  });

  const graphAcc = createLiveGraph(document.getElementById('graph-acc'), {
    yLabel: 'Accel',
    yUnit: 'm/s²',
    includeZero: true,
    minSpan: 1.0,
    series: [
      { key: 'a1', label: 'a₁ (m₁↓)', color: vc.acceleration },
      { key: 'a2', label: 'a₂ (m₂↓)', color: '#7c3aed', dashed: true }
    ]
  });

  const graphEng = createLiveGraph(document.getElementById('graph-eng'), {
    yLabel: 'Energy',
    yUnit: 'J',
    includeZero: true,
    minSpan: 5.0,
    stackedArea: true,
    series: [
      { key: 'ke', label: 'KE', color: '#16a34a', fillColor: 'rgba(22, 163, 74, 0.14)' },
      { key: 'pe', label: 'PE', color: '#2563eb', fillColor: 'rgba(37, 99, 235, 0.10)' },
      { key: 'tot', label: 'Total E', color: '#7c3aed', lineWidth: 2.4 }
    ]
  });

  const allGraphs = [graphPos, graphVel, graphAcc, graphEng];

  function recordGraphPoint(isGhostOnly = false) {
    if (!isGhostOnly) {
      const gd = isCustomMode
        ? {
            t: customState.t,
            pos: customState.graphPos,
            vel: customState.graphVel,
            acc: customState.graphAcc,
            eng: customState.graphEng
          }
        : getGraphData(mainState);
      graphPos.pushSample(gd.t, gd.pos);
      graphVel.pushSample(gd.t, gd.vel);
      graphAcc.pushSample(gd.t, gd.acc);
      graphEng.pushSample(gd.t, gd.eng);
    }
    if (!isCustomMode && toggles.compareMode) {
      const gg = getGraphData(ghostState);
      graphPos.pushGhostSample(gg.t, gg.pos);
      graphVel.pushGhostSample(gg.t, gg.vel);
      graphAcc.pushGhostSample(gg.t, gg.acc);
      graphEng.pushGhostSample(gg.t, gg.eng);
    }
  }

  function clearAndSeedGraphs() {
    for (const g of allGraphs) {
      g.clear();
      g.clearGhost();
    }
    recordGraphPoint(false);
    renderAllGraphs();
  }

  function renderAllGraphs() {
    if (!toggles.showGraphs) return;
    for (const g of allGraphs) g.render();
  }

  // Predict Mode State
  const predictFeedback = document.getElementById('predict-feedback');
  const predictAccelInput = document.getElementById('predict-accel-input');
  const predictDirInputs = Array.from(document.querySelectorAll('input[name="predict-dir"]'));
  const btnPredictClear = document.getElementById('btn-predict-clear');
  const btnCollapsePredict = document.getElementById('btn-collapse-predict');
  const predictBody = document.getElementById('predict-body');

  function evaluatePrediction() {
    const selected = predictDirInputs.find((el) => el.checked)?.value;
    const estRaw = parseFloat(predictAccelInput.value);
    const hasEst = Number.isFinite(estRaw);
    if (!selected && !hasEst) {
      predictFeedback.classList.add('hidden');
      return;
    }

    let refA = 0;
    if (isCustomMode) {
      const fresh = createCustomState(customModel);
      refA = fresh.bodyAcc[0] ?? 0;
    } else {
      refA = computeAnalytic(simParams, 0).a;
    }
    const actualDir = Math.abs(refA) < 1e-4 ? 'still' : (refA > 0 ? 'down' : 'up');
    const dirLabelMap = {
      down: 'Downward',
      still: 'Stays still (Equilibrium)',
      up: 'Upward'
    };
    const actualAbsA = Math.abs(refA);

    let dirHtml = '';
    let allGood = true;
    if (selected) {
      const dirOk = selected === actualDir;
      if (!dirOk) allGood = false;
      dirHtml = dirOk
        ? `<div><strong>Direction:</strong> Correct — m₁ ${actualDir === 'still' ? 'stays still' : `moves ${actualDir}`}.</div>`
        : `<div><strong>Direction:</strong> You predicted <em>${dirLabelMap[selected]}</em>; m₁ actually <strong>${actualDir === 'still' ? 'stays still' : `moves ${actualDir}`}</strong>.</div>`;
    }

    let estHtml = '';
    if (hasEst) {
      const diff = Math.abs(estRaw - actualAbsA);
      const relErr = actualAbsA > 1e-4 ? (diff / actualAbsA) * 100 : diff * 100;
      const closeEnough = diff <= Math.max(0.15, actualAbsA * 0.1);
      if (!closeEnough) allGood = false;
      estHtml = `<div><strong>Acceleration:</strong> Estimated <span class="mono">${formatNumber(estRaw, 2)} m/s²</span> vs Actual <span class="mono">${formatNumber(actualAbsA, 2)} m/s²</span> (${formatNumber(relErr, 1)}% diff).</div>`;
    }

    predictFeedback.className = `predict-result ${allGood ? 'predict-result--ok' : 'predict-result--miss'}`;
    predictFeedback.innerHTML = `${dirHtml}${estHtml}`;
  }

  function clearPrediction() {
    predictDirInputs.forEach((el) => {
      el.checked = false;
    });
    predictAccelInput.value = '';
    predictFeedback.classList.add('hidden');
  }

  btnPredictClear.addEventListener('click', clearPrediction);
  btnCollapsePredict.addEventListener('click', () => {
    const expanded = btnCollapsePredict.getAttribute('aria-expanded') === 'true';
    btnCollapsePredict.setAttribute('aria-expanded', String(!expanded));
    btnCollapsePredict.textContent = expanded ? 'Expand' : 'Collapse';
    predictBody.classList.toggle('hidden', expanded);
  });

  function updateCustomReadoutsAndFormulas() {
    const b0 = customModel.bodies[0];
    const h0 = b0 ? b0.h0 : 2.0;
    const hNow = customState.bodyPos[0] ?? 0;
    const disp = h0 - hNow;
    const v0 = customState.bodyVel[0] ?? 0;
    const a0 = customState.stopped ? 0 : (customState.bodyAcc[0] ?? 0);
    const t0 = customState.tensions[0] ?? 0;
    const t1 = customState.tensions[1] ?? t0;

    outTime.textContent = formatTime(customState.t, 2);
    outDisp.textContent = `${formatNumber(hNow, 2)} m / ${formatSigned(disp, 'm', 2)}`;
    outVel.textContent = formatSigned(v0, 'm/s', 2);
    outAcc.textContent = `${formatNumber(a0, 2)} m/s² (RK4)`;
    outT1.textContent = formatWithUnit(t0, 'N', 2);
    outT2.textContent = formatWithUnit(t1, 'N', 2);
    outEnergy.textContent = formatWithUnit(customState.totalE, 'J', 2);

    checkPill.className = 'check-pill';
    checkPill.textContent = `Custom RK4 · ${customModel.bodies.length} Masses · ${customModel.stringInfos.length} Strings ✓`;

    if (customState.stopped) {
      outStatus.textContent = 'Stopped';
      stageBanner.textContent = `Stopped — ${customState.stopReason} | v = ${formatNumber(customState.impactSpeed, 2)} m/s at t = ${formatNumber(customState.impactTime, 2)} s`;
      stageBanner.className = 'stage-banner stage-banner--stop';
    } else if (customState.equilibrium) {
      outStatus.textContent = 'Equilibrium';
      stageBanner.textContent = 'Static Equilibrium (a = 0)';
      stageBanner.className = 'stage-banner stage-banner--eq';
    } else {
      outStatus.textContent = simLoop.isPlaying() ? 'Running' : (customState.t > 0 ? 'Paused' : 'Ready');
      stageBanner.className = 'stage-banner hidden';
    }

    if (toggles.showEnergyBars) {
      const refE = Math.max(1e-3, customState.initialE);
      const pct = (val) => `${Math.max(0, Math.min(100, (val / refE) * 100)).toFixed(1)}%`;
      const m1Ke = b0 ? 0.5 * b0.mass * (customState.bodyVel[0] ** 2) : 0;
      const otherKe = Math.max(0, customState.keMasses - m1Ke);
      const pulAndStrKe = customState.kePulleys + customState.keStrings;
      const m1Pe = b0 ? b0.mass * customSpec.g * (customState.bodyPos[0] ?? 0) : 0;
      const otherPe = Math.max(0, customState.pe - m1Pe);

      barKe1.style.width = pct(m1Ke);
      barKe2.style.width = pct(otherKe);
      barKep.style.width = pct(pulAndStrKe);
      barPe1.style.width = pct(m1Pe);
      barPe2.style.width = pct(otherPe);
      barEtot.style.width = pct(customState.totalE);

      valKe1.textContent = formatWithUnit(m1Ke, 'J', 2);
      valKe2.textContent = formatWithUnit(otherKe, 'J', 2);
      valKep.textContent = formatWithUnit(pulAndStrKe, 'J', 2);
      valPe1.textContent = formatWithUnit(m1Pe, 'J', 2);
      valPe2.textContent = formatWithUnit(otherPe, 'J', 2);
      valEtot.textContent = formatWithUnit(customState.totalE, 'J', 2);

      const lossTotal = customState.frictionLoss + customState.impactLoss;
      outEnergyLoss.textContent = `Friction / Stop Loss: ${formatNumber(lossTotal, 2)} J`;
    }

    if (toggles.showFormula) {
      const fInfo = getCustomFormulaHTML(customModel, customState);
      formulaCaseBadge.textContent = fInfo.badgeText;
      formulaContent.innerHTML = fInfo.html;
    }
  }

  // Update Readouts & Formula Panel
  function updateReadoutsAndFormulas() {
    if (isCustomMode) {
      updateCustomReadoutsAndFormulas();
      return;
    }
    const ana = computeAnalytic(simParams, mainState.v);

    outTime.textContent = formatTime(mainState.t, 2);
    outDisp.textContent = `${formatNumber(mainState.h1, 2)} m / ${formatSigned(mainState.x, 'm', 2)}`;
    outVel.textContent = formatSigned(mainState.v, 'm/s', 2);

    // Compare RK4 instantaneous acceleration vs analytic value
    const aRk4 = mainState.stopped ? 0 : mainState.a;
    const aEq = mainState.stopped ? 0 : ana.a;
    outAcc.textContent = `${formatNumber(aRk4, 2)} / ${formatNumber(aEq, 2)} m/s²`;

    outT1.textContent = formatWithUnit(mainState.T1, 'N', 2);
    outT2.textContent = formatWithUnit(mainState.T2, 'N', 2);
    outEnergy.textContent = formatWithUnit(mainState.totalE, 'J', 2);

    const diffA = Math.abs(aRk4 - aEq);
    if (diffA < 1e-4) {
      checkPill.className = 'check-pill';
      checkPill.textContent = `RK4 vs Formula: Δa = ${diffA.toFixed(4)} m/s² ✓`;
    } else {
      checkPill.className = 'check-pill check-pill--warn';
      checkPill.textContent = `RK4 vs Formula: Δa = ${diffA.toFixed(4)} m/s²`;
    }

    // Status & Canvas Banner
    if (mainState.stopped) {
      const who = mainState.stopReason === 'm1-floor' ? 'm₁ hit the floor (m₂ at pulley)' : 'm₂ hit the floor (m₁ at pulley)';
      outStatus.textContent = 'Stopped';
      stageBanner.textContent = `Mass hit the floor — ${who} | v = ${formatNumber(mainState.impactSpeed, 2)} m/s at t = ${formatNumber(mainState.impactTime, 2)} s`;
      stageBanner.className = 'stage-banner stage-banner--stop';
    } else if (mainState.equilibrium) {
      outStatus.textContent = 'Equilibrium';
      stageBanner.textContent = simParams.friction > 0
        ? 'Static Equilibrium (held by axle friction)'
        : 'Equilibrium (m₁ = m₂, a = 0)';
      stageBanner.className = 'stage-banner stage-banner--eq';
    } else {
      outStatus.textContent = simLoop.isPlaying() ? 'Running' : (mainState.t > 0 ? 'Paused' : 'Ready');
      stageBanner.className = 'stage-banner hidden';
    }

    // Energy Bars
    if (toggles.showEnergyBars) {
      const refE = Math.max(1e-3, mainState.initialE);
      const pct = (val) => `${Math.max(0, Math.min(100, (val / refE) * 100)).toFixed(1)}%`;
      barKe1.style.width = pct(mainState.ke1);
      barKe2.style.width = pct(mainState.ke2);
      barKep.style.width = pct(mainState.kep);
      barPe1.style.width = pct(mainState.pe1);
      barPe2.style.width = pct(mainState.pe2);
      barEtot.style.width = pct(mainState.totalE);

      valKe1.textContent = formatWithUnit(mainState.ke1, 'J', 2);
      valKe2.textContent = formatWithUnit(mainState.ke2, 'J', 2);
      valKep.textContent = formatWithUnit(mainState.kep, 'J', 2);
      valPe1.textContent = formatWithUnit(mainState.pe1, 'J', 2);
      valPe2.textContent = formatWithUnit(mainState.pe2, 'J', 2);
      valEtot.textContent = formatWithUnit(mainState.totalE, 'J', 2);

      const lossTotal = mainState.frictionLoss + mainState.impactLoss;
      outEnergyLoss.textContent = `Friction / Stop Loss: ${formatNumber(lossTotal, 2)} J`;
    }

    // Step-by-step Formula Panel
    if (toggles.showFormula) {
      const { m1, m2, M, g, friction } = simParams;
      const isIdeal = M === 0 && friction === 0;
      formulaCaseBadge.textContent =
        friction > 0 ? 'Massive + Friction' : (M > 0 ? 'Massive Pulley' : 'Ideal Pulley');

      const fFric = friction / PULLEY_RADIUS;
      const fricTerm = friction > 0 ? ` − ${formatNumber(fFric, 2)}` : '';
      const iTerm = M > 0 ? ` + ${formatNumber(ana.iOverR2, 2)}` : '';

      formulaContent.innerHTML = `
        <div class="formula-step">
          <div class="formula-step__title">1. Pulley Inertia &amp; Effective Mass</div>
          <div class="formula-step__eq">
            I = ½MR² = 0.5 × ${formatNumber(M, 1)} × (${PULLEY_RADIUS})² = ${formatNumber(ana.I, 4)} kg·m²<br>
            I/R² = 0.5 × ${formatNumber(M, 1)} = ${formatNumber(ana.iOverR2, 2)} kg &nbsp;|&nbsp;
            M_eff = ${formatNumber(m1, 1)} + ${formatNumber(m2, 1)}${iTerm} = <strong>${formatNumber(ana.mEff, 2)} kg</strong>
          </div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">2. Acceleration (m₁ downward positive)</div>
          <div class="formula-step__eq">
            F_drive = (m₁ − m₂)g = (${formatNumber(m1, 1)} − ${formatNumber(m2, 1)}) × ${formatNumber(g, 2)} = ${formatSigned(ana.fDrive, 'N', 2)}<br>
            ${friction > 0 ? `F_fric = τ_f / R = ${formatNumber(friction, 2)} / ${PULLEY_RADIUS} = ${formatNumber(fFric, 2)} N<br>` : ''}
            a = (${formatNumber(ana.fDrive, 2)}${fricTerm}) / ${formatNumber(ana.mEff, 2)} = <strong>${formatSigned(ana.a, 'm/s²', 3)}</strong>
            ${ana.heldByEquilibrium ? ' (Equilibrium)' : ''}
          </div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">3. String Tensions</div>
          <div class="formula-step__eq">
            T₁ = m₁(g − a) = ${formatNumber(m1, 1)} × (${formatNumber(g, 2)} − (${formatNumber(ana.a, 3)})) = <strong>${formatNumber(ana.T1, 2)} N</strong><br>
            T₂ = m₂(g + a) = ${formatNumber(m2, 1)} × (${formatNumber(g, 2)} + (${formatNumber(ana.a, 3)})) = <strong>${formatNumber(ana.T2, 2)} N</strong>
            ${isIdeal ? `<br><span style="color:var(--text-muted)">Ideal shortcut: T = 2m₁m₂g/(m₁+m₂) = ${formatNumber(ana.tIdeal, 2)} N</span>` : ''}
          </div>
        </div>
      `;
    }
  }

  // Steppers & Simulation Loop
  const mainStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (dt) => step(mainState, dt, simParams, { checkStops: true })
  });

  const ghostStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (dt) => step(ghostState, dt, ghostParams, { checkStops: true })
  });

  const customStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (dt) => stepCustom(customState, dt, customModel, { checkStops: true })
  });

  function isActiveStopped() {
    return isCustomMode ? customState.stopped : mainState.stopped;
  }

  const mainLabeler = createVectorLabeler('atwood');
  const customLabeler = createVectorLabeler('atwood-custom');

  function renderFrame() {
    if (isCustomMode) {
      drawCustom(ctx, customState, canvasLayout, {
        model: customModel,
        toggles,
        drawThemeCache,
        selected: selectedCustom,
        hoverTarget,
        drawStringDraft,
        labeler: customLabeler,
        projector: document.documentElement.getAttribute('data-projector') === 'true'
      });
    } else {
      draw(ctx, mainState, canvasLayout, {
        params: simParams,
        toggles,
        ghostState: toggles.compareMode ? ghostState : null,
        ghostParams: toggles.compareMode ? ghostParams : null,
        labeler: mainLabeler,
        projector: document.documentElement.getAttribute('data-projector') === 'true'
      });
    }
    updateReadoutsAndFormulas();
  }

  const simLoop = createSimLoop({
    onPhysicsFrame: (simDt, isSingleStep) => {
      if (isCustomMode) {
        if (isSingleStep) customStepper.stepExact(simDt);
        else customStepper.advance(simDt);

        recordGraphPoint(false);
        renderAllGraphs();
        return !customState.stopped;
      }

      if (isSingleStep) {
        mainStepper.stepExact(simDt);
        if (toggles.compareMode) ghostStepper.stepExact(simDt);
      } else {
        mainStepper.advance(simDt);
        if (toggles.compareMode) ghostStepper.advance(simDt);
      }

      recordGraphPoint(false);
      renderAllGraphs();

      const mainDone = mainState.stopped;
      const ghostDone = !toggles.compareMode || ghostState.stopped;
      if (mainDone && ghostDone) {
        return false; // Auto-pause when stops reached
      }
      return true;
    },
    onRender: renderFrame,
    onReset: () => {
      mainStepper.reset();
      ghostStepper.reset();
      customStepper.reset();
      resetState(mainState, simParams);
      resetState(ghostState, ghostParams);
      resetCustomState(customState, customModel);
      clearAndSeedGraphs();
    },
    onStateChange: ({ playing, speed }) => {
      btnPlay.textContent = playing ? 'Pause' : 'Play';
      btnPlay.setAttribute('aria-pressed', String(playing));
      speedRange.value = String(speed);
      speedValue.textContent = `${speed.toFixed(1)}×`;
      updateReadoutsAndFormulas();
    }
  });

  simLoop.setSpeed(currentSpeed);

  function getURLPayload() {
    return {
      ...simParams,
      ...toggles,
      customMode: isCustomMode,
      customSpec: isCustomMode ? customSpec : defaultCustomSpec(),
      speed: currentSpeed,
      gm1: ghostParams.m1,
      gm2: ghostParams.m2,
      gM: ghostParams.M,
      gg: ghostParams.g,
      gfriction: ghostParams.friction
    };
  }

  // Sync URL helper
  function persistURL() {
    syncURLState(getURLPayload(), schema);
  }

  // Custom Workbench State & Mode Switcher
  const paramsContainer = document.getElementById('params-controls');
  const customBuilderEl = document.getElementById('custom-builder-panel');
  const workbenchBar = document.getElementById('custom-workbench-bar');
  const wbAddPulley = document.getElementById('wb-add-pulley');
  const wbAddMass = document.getElementById('wb-add-mass');
  const wbDrawString = document.getElementById('wb-draw-string');
  const wbFinishString = document.getElementById('wb-finish-string');
  const wbCancelString = document.getElementById('wb-cancel-string');
  const wbAlignRopes = document.getElementById('wb-align-ropes');
  const wbDeleteSelected = document.getElementById('wb-delete-selected');
  const wbClearCanvas = document.getElementById('wb-clear-canvas');
  const wbHint = document.getElementById('wb-hint');

  const btnModeStandard = document.getElementById('btn-mode-standard');
  const btnModeCustom = document.getElementById('btn-mode-custom');
  const btnReplayDemo = document.getElementById('btn-replay-demo');
  const paramsRadiusBadge = document.getElementById('params-radius-badge');
  const compareCardEl = document.getElementById('compare-card');
  const predictCardEl = document.getElementById('predict-card');

  const videoDemoLayer = document.getElementById('video-demo-layer');

  let selectedCustom = customSpec.pulleys[0] ? { kind: 'pulley', id: customSpec.pulleys[0].id } : null;
  let hoverTarget = null;
  let drawStringDraft = null; // { nodes: [], cursor: { x, y } | null }
  let dragState = null;

  function updateWorkbenchToolbar() {
    if (!workbenchBar) return;
    const isDrawing = Boolean(drawStringDraft);
    wbDrawString.setAttribute('aria-pressed', String(isDrawing));
    wbCancelString.classList.toggle('hidden', !isDrawing);

    const canTieAxle =
      isDrawing &&
      drawStringDraft.nodes.length >= 2 &&
      drawStringDraft.nodes[drawStringDraft.nodes.length - 1].kind === 'pulley';
    wbFinishString.classList.toggle('hidden', !canTieAxle);

    wbDeleteSelected.disabled = isDrawing || !selectedCustom;
    if (wbAlignRopes) wbAlignRopes.disabled = isDrawing || customSpec.strings.length === 0;

    wbHint.className = 'workbench-hint';
    if (!isDrawing) {
      const diag = getWorkbenchDiagnostics(customModel, customState);
      if (!diag) {
        wbHint.textContent = '';
        wbHint.classList.add('hidden');
        return;
      }
      wbHint.textContent = diag.text;
      if (diag.type === 'warn') wbHint.classList.add('workbench-hint--warn');
      else if (diag.type === 'info') wbHint.classList.add('workbench-hint--info');
    } else if (hoverTarget) {
      if (hoverTarget.kind === 'mass') {
        wbHint.textContent =
          drawStringDraft.nodes.length === 0
            ? `Start string at ${formatElementLabel(hoverTarget.id)}`
            : `Finish string at ${formatElementLabel(hoverTarget.id)}`;
      } else if (hoverTarget.kind === 'ceiling') {
        wbHint.textContent =
          drawStringDraft.nodes.length === 0 ? 'Start string at Ceiling' : 'Anchor & finish at Ceiling';
      } else if (hoverTarget.kind === 'pulley') {
        if (hoverTarget.role === 'axle') {
          wbHint.textContent =
            drawStringDraft.nodes.length === 0
              ? `Start from ${formatElementLabel(hoverTarget.id)} Axle`
              : `Tie & finish at ${formatElementLabel(hoverTarget.id)} Axle`;
        } else {
          wbHint.textContent = `Wrap around ${formatElementLabel(hoverTarget.id)} Rim`;
        }
      }
      wbHint.classList.add('workbench-hint--info');
    } else if (drawStringDraft.nodes.length === 0) {
      wbHint.textContent = 'Drag or click a Mass, Ceiling, or Pulley Hub to start (Esc cancels)';
      wbHint.classList.add('workbench-hint--info');
    } else {
      wbHint.textContent = 'Click Pulley Rim to wrap, or Mass / Ceiling / Center Hub to finish';
      wbHint.classList.add('workbench-hint--info');
    }
  }

  function applyCustomSpecUpdate(rerenderBuilder = false) {
    customSpec = sanitizeCustomSpec(customSpec);
    customModel = compileCustomSpec(customSpec);
    customState = createCustomState(customModel);
    if (selectedCustom) {
      const exists =
        (selectedCustom.kind === 'pulley' && customSpec.pulleys.some((p) => p.id === selectedCustom.id)) ||
        (selectedCustom.kind === 'mass' && customSpec.masses.some((m) => m.id === selectedCustom.id)) ||
        (selectedCustom.kind === 'string' && customSpec.strings.some((s) => s.id === selectedCustom.id));
      if (!exists) selectedCustom = null;
    }
    if (rerenderBuilder) renderCustomBuilderUI();
    updateWorkbenchToolbar();
    simLoop.reset();
    persistURL();
  }

  function cancelDrawString() {
    drawStringDraft = null;
    hoverTarget = null;
    updateWorkbenchToolbar();
    renderFrame();
  }

  function finishNewString(nodes) {
    const id = nextElementId(customSpec.strings, 'S');
    customSpec.strings.push({ id, stringMass: 0, nodes });
    alignConnectedElements(customSpec, canvasLayout.width, canvasLayout.height);
    drawStringDraft = null;
    hoverTarget = null;
    selectedCustom = { kind: 'string', id };
    applyCustomSpecUpdate(true);
    showToast(`Connected String ${formatElementLabel(id)}`);
  }

  function deleteSelectedCustomElement() {
    if (!selectedCustom) return;
    if (selectedCustom.kind === 'pulley') {
      customSpec.pulleys = customSpec.pulleys.filter((p) => p.id !== selectedCustom.id);
    } else if (selectedCustom.kind === 'mass') {
      customSpec.masses = customSpec.masses.filter((m) => m.id !== selectedCustom.id);
    } else if (selectedCustom.kind === 'string') {
      customSpec.strings = customSpec.strings.filter((s) => s.id !== selectedCustom.id);
    }
    selectedCustom = null;
    applyCustomSpecUpdate(true);
    showToast('Element removed');
  }

  function setSimulationMode(nextCustom) {
    isCustomMode = Boolean(nextCustom);
    if (!isCustomMode) {
      drawStringDraft = null;
      dragState = null;
    }
    btnModeStandard.setAttribute('aria-pressed', String(!isCustomMode));
    btnModeCustom.setAttribute('aria-pressed', String(isCustomMode));
    paramsContainer.classList.toggle('hidden', isCustomMode);
    customBuilderEl.classList.toggle('hidden', !isCustomMode);
    if (workbenchBar) workbenchBar.classList.toggle('hidden', !isCustomMode);
    if (compareCardEl) compareCardEl.classList.toggle('hidden', isCustomMode);
    if (predictCardEl) predictCardEl.classList.toggle('hidden', isCustomMode);
    if (paramsRadiusBadge) {
      paramsRadiusBadge.textContent = isCustomMode ? 'Workbench' : 'R = 0.10 m';
    }
    canvas.style.cursor = isCustomMode ? 'grab' : 'default';
    canvas.style.touchAction = isCustomMode ? 'none' : 'auto';
    if (isCustomMode) {
      renderCustomBuilderUI();
      updateWorkbenchToolbar();
    }
    simLoop.reset();
    persistURL();
  }

  // Auto-Playing Visual Video Demo Overlay (opens when tapping Standard or Custom Mode, with Skip Demo)
  const DEMO_STORAGE_KEYS = {
    standard: 'physics-lab-demo-standard-v2',
    custom: 'physics-lab-demo-custom-v2'
  };

  const videoDemoPlayer = videoDemoLayer
    ? createVideoDemoPlayer({
        layerEl: videoDemoLayer,
        canvasEl: document.getElementById('demo-video-canvas'),
        titleEl: document.getElementById('demo-video-title'),
        modePillEl: document.getElementById('demo-mode-pill'),
        captionEl: document.getElementById('demo-caption-bar'),
        playPauseBtn: document.getElementById('btn-demo-playpause'),
        replayBtn: document.getElementById('btn-demo-replay'),
        skipBtn: document.getElementById('btn-demo-skip'),
        doneBtn: document.getElementById('btn-demo-done'),
        timelineEl: document.getElementById('demo-timeline'),
        timelineFillEl: document.getElementById('demo-timeline-fill'),
        timeLabelEl: document.getElementById('demo-time-label'),
        onClose: (mode) => {
          try { localStorage.setItem(DEMO_STORAGE_KEYS[mode], '1'); } catch {}
        }
      })
    : null;

  function triggerModeVideoDemo(mode, force = false) {
    if (!videoDemoPlayer) return;
    if (!force) {
      try {
        if (localStorage.getItem(DEMO_STORAGE_KEYS[mode]) === '1') return;
      } catch {}
    }
    if (simLoop.isPlaying()) simLoop.pause();
    videoDemoPlayer.start(mode);
  }

  if (btnReplayDemo) {
    btnReplayDemo.addEventListener('click', () => {
      triggerModeVideoDemo(isCustomMode ? 'custom' : 'standard', true);
    });
  }

  btnModeStandard.addEventListener('click', () => {
    if (isCustomMode) setSimulationMode(false);
    triggerModeVideoDemo('standard', false);
  });
  btnModeCustom.addEventListener('click', () => {
    if (!isCustomMode) setSimulationMode(true);
    triggerModeVideoDemo('custom', false);
  });

  // Workbench Toolbar Buttons
  wbAddPulley.addEventListener('click', () => {
    cancelDrawString();
    if (customSpec.pulleys.length >= 6) {
      showToast('Max 6 pulleys on canvas');
      return;
    }
    const id = nextElementId(customSpec.pulleys, 'P');
    const isFirstPulley = customSpec.pulleys.length === 0;
    const floatingSpots = [0.74, 0.28, 0.52, 0.82, 0.22];
    const x = isFirstPulley
      ? 0.52
      : floatingSpots[(customSpec.pulleys.length - 1) % floatingSpots.length];
    const y = isFirstPulley ? 0.16 : 0.38;
    const mountMode = isFirstPulley ? 'ceiling' : 'fixed-xy';

    customSpec.pulleys.push({
      id,
      x,
      y,
      mountMode,
      pinned: true,
      M: 0.5,
      R: 0.1,
      friction: 0
    });
    selectedCustom = { kind: 'pulley', id };
    applyCustomSpecUpdate(true);
    showToast(
      isFirstPulley
        ? `Added Pulley ${formatElementLabel(id)} on ceiling bar`
        : `Added Pulley ${formatElementLabel(id)} (fixed in place, rotates only — drag anywhere)`
    );
  });

  wbAddMass.addEventListener('click', () => {
    cancelDrawString();
    if (customSpec.masses.length >= 8) {
      showToast('Max 8 masses on canvas');
      return;
    }
    const id = nextElementId(customSpec.masses, 'm');
    const idx = customSpec.masses.length;
    const spots = [0.38, 0.58, 0.26, 0.76, 0.46, 0.66];
    const x = spots[idx % spots.length];
    const y = Math.min(0.76, 0.58 + Math.floor(idx / 6) * 0.14);
    customSpec.masses.push({ id, x, y, mass: 2.0 });
    selectedCustom = { kind: 'mass', id };
    applyCustomSpecUpdate(true);
    showToast(`Added Mass ${formatElementLabel(id)} — drag it & connect with + String`);
  });

  wbDrawString.addEventListener('click', () => {
    if (drawStringDraft) {
      cancelDrawString();
    } else {
      if (simLoop.isPlaying()) simLoop.pause();
      if (customState.t > 0) simLoop.reset();
      drawStringDraft = { nodes: [], cursor: null, isHolding: false, dragMoved: false, startPx: null };
      updateWorkbenchToolbar();
      renderFrame();
    }
  });

  wbFinishString.addEventListener('click', () => {
    if (!drawStringDraft || drawStringDraft.nodes.length < 2) return;
    const nodes = drawStringDraft.nodes.map((nd, idx) =>
      idx === drawStringDraft.nodes.length - 1 && nd.kind === 'pulley'
        ? { kind: 'pulley', id: nd.id, role: 'axle' }
        : nd
    );
    finishNewString(nodes);
  });

  wbCancelString.addEventListener('click', cancelDrawString);
  if (wbAlignRopes) {
    wbAlignRopes.addEventListener('click', () => {
      alignConnectedElements(customSpec, canvasLayout.width, canvasLayout.height);
      applyCustomSpecUpdate(false);
      showToast('Aligned hanging masses vertically under pulley tangents');
    });
  }
  wbDeleteSelected.addEventListener('click', deleteSelectedCustomElement);
  wbClearCanvas.addEventListener('click', () => {
    cancelDrawString();
    customSpec = { g: customSpec.g, pulleys: [], masses: [], strings: [] };
    selectedCustom = null;
    applyCustomSpecUpdate(true);
    showToast('Cleared custom canvas — add pulleys, masses & strings');
  });

  // Canvas Pointer Dragging, Selection & Non-Sticky String Connecting
  function getCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top
    };
  }

  canvas.addEventListener('pointerdown', (e) => {
    if (!isCustomMode) return;
    const { x, y } = getCanvasCoords(e);
    const metrics = getWorkbenchMetrics(canvasLayout.width, canvasLayout.height);
    const hit = hitTestCustomElement(x, y, customModel, customState, metrics, {
      isDrawingString: Boolean(drawStringDraft)
    });

    if (drawStringDraft) {
      if (!hit) {
        // Clicking empty background cancels string drawing immediately so nothing sticks to cursor
        cancelDrawString();
        return;
      }

      drawStringDraft.isHolding = true;
      drawStringDraft.dragMoved = false;
      drawStringDraft.startPx = { x, y };
      drawStringDraft.cursor = { x, y };

      const prev = drawStringDraft.nodes[drawStringDraft.nodes.length - 1];
      const isSameAsPrev = prev && prev.kind === hit.kind && prev.id === hit.id && hit.kind !== 'ceiling';

      if (drawStringDraft.nodes.length === 0) {
        if (hit.kind === 'pulley') {
          drawStringDraft.nodes.push({ kind: 'pulley', id: hit.id, role: hit.role || 'axle' });
        } else if (hit.kind === 'mass') {
          drawStringDraft.nodes.push({ kind: 'mass', id: hit.id });
        } else if (hit.kind === 'ceiling') {
          drawStringDraft.nodes.push({ kind: 'ceiling', x: hit.xNorm });
        }
        try { canvas.setPointerCapture(e.pointerId); } catch {}
        updateWorkbenchToolbar();
        renderFrame();
        return;
      }

      if (!isSameAsPrev) {
        if (hit.kind === 'mass' || hit.kind === 'ceiling') {
          const endNode = hit.kind === 'mass' ? { kind: 'mass', id: hit.id } : { kind: 'ceiling', x: hit.xNorm };
          finishNewString([...drawStringDraft.nodes, endNode]);
          return;
        }
        if (hit.kind === 'pulley') {
          if (hit.role === 'axle') {
            finishNewString([...drawStringDraft.nodes, { kind: 'pulley', id: hit.id, role: 'axle' }]);
            return;
          }
          drawStringDraft.nodes.push({ kind: 'pulley', id: hit.id, role: 'wheel' });
        }
      }
      try { canvas.setPointerCapture(e.pointerId); } catch {}
      updateWorkbenchToolbar();
      renderFrame();
      return;
    }

    // Normal mode: select & optionally drag pulley or mass (with 4px click threshold)
    if (hit && hit.kind !== 'ceiling') {
      selectedCustom = { kind: hit.kind, id: hit.id };
      renderCustomBuilderUI();
      updateWorkbenchToolbar();
      renderFrame();

      if (hit.kind === 'pulley' || hit.kind === 'mass') {
        if (simLoop.isPlaying()) simLoop.pause();
        if (customState.t > 0) simLoop.reset();
        dragState = { kind: hit.kind, id: hit.id, startPx: { x, y }, moved: false };
        try { canvas.setPointerCapture(e.pointerId); } catch {}
        canvas.style.cursor = 'grabbing';
      }
    } else {
      selectedCustom = null;
      renderCustomBuilderUI();
      updateWorkbenchToolbar();
      renderFrame();
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const { x, y } = getCanvasCoords(e);
    if (!isCustomMode) {
      if (mainLabeler.setPointer(x, y)) renderFrame();
      return;
    }
    if (customLabeler.setPointer(x, y)) renderFrame();
    const metrics = getWorkbenchMetrics(canvasLayout.width, canvasLayout.height);

    if (drawStringDraft) {
      hoverTarget = hitTestCustomElement(x, y, customModel, customState, metrics, { isDrawingString: true });
      canvas.style.cursor = hoverTarget ? 'crosshair' : 'default';

      if (drawStringDraft.isHolding) {
        // Check if mouse button was actually released outside
        if (e.buttons === 0 && e.pointerType === 'mouse') {
          drawStringDraft.isHolding = false;
          drawStringDraft.cursor = null;
          renderFrame();
          return;
        }
        drawStringDraft.cursor = { x, y };
        if (
          drawStringDraft.startPx &&
          Math.hypot(x - drawStringDraft.startPx.x, y - drawStringDraft.startPx.y) > 10
        ) {
          drawStringDraft.dragMoved = true;
        }
        // If swipe-dragging over a pulley rim, automatically thread that pulley wheel
        if (drawStringDraft.dragMoved && hoverTarget && hoverTarget.kind === 'pulley' && hoverTarget.role === 'wheel') {
          const prev = drawStringDraft.nodes[drawStringDraft.nodes.length - 1];
          if (!(prev && prev.kind === 'pulley' && prev.id === hoverTarget.id)) {
            drawStringDraft.nodes.push({ kind: 'pulley', id: hoverTarget.id, role: 'wheel' });
          }
        }
      } else {
        // Hand is OFF mouse button — NEVER drag a loose rubber-band line with the mouse!
        drawStringDraft.cursor = null;
      }

      updateWorkbenchToolbar();
      renderFrame();
      return;
    }

    if (dragState) {
      if (e.buttons === 0 && e.pointerType === 'mouse') {
        endPointerAction(e);
        return;
      }
      if (!dragState.moved) {
        if (Math.hypot(x - dragState.startPx.x, y - dragState.startPx.y) < 4) return;
        dragState.moved = true;
      }

      const nx = Math.min(0.92, Math.max(0.14, x / metrics.width));
      const nyRaw = (y - metrics.yCeilingPx) / Math.max(1, metrics.yFloorPx - metrics.yCeilingPx);
      const ny = Math.min(0.84, Math.max(0.22, nyRaw));

      if (dragState.kind === 'pulley') {
        const p = customSpec.pulleys.find((item) => item.id === dragState.id);
        if (p) {
          p.x = Number(nx.toFixed(3));
          if (p.mountMode !== 'ceiling') p.y = Number(ny.toFixed(3));
        }
      } else if (dragState.kind === 'mass') {
        const m = customSpec.masses.find((item) => item.id === dragState.id);
        if (m) {
          m.x = Number(nx.toFixed(3));
          m.y = Number(ny.toFixed(3));
        }
      }
      applyCustomSpecUpdate(false);
      return;
    }

    const nextHover = hitTestCustomElement(x, y, customModel, customState, metrics, { isDrawingString: false });
    if (nextHover?.kind !== hoverTarget?.kind || nextHover?.id !== hoverTarget?.id) {
      hoverTarget = nextHover;
      canvas.style.cursor =
        hoverTarget && (hoverTarget.kind === 'pulley' || hoverTarget.kind === 'mass')
          ? 'grab'
          : hoverTarget && hoverTarget.kind === 'string'
            ? 'pointer'
            : 'default';
      renderFrame();
    }
  });

  canvas.addEventListener('pointerleave', () => {
    const chMain = !isCustomMode && mainLabeler.clearPointer();
    const chCustom = isCustomMode && customLabeler.clearPointer();
    if (chMain || chCustom) renderFrame();
  });

  function endPointerAction(e) {
    if (e && e.pointerId !== undefined) {
      try { canvas.releasePointerCapture(e.pointerId); } catch {}
    }

    if (drawStringDraft && drawStringDraft.isHolding) {
      drawStringDraft.isHolding = false;
      drawStringDraft.cursor = null;

      if (drawStringDraft.dragMoved && e) {
        const { x, y } = getCanvasCoords(e);
        const metrics = getWorkbenchMetrics(canvasLayout.width, canvasLayout.height);
        const dropHit = hitTestCustomElement(x, y, customModel, customState, metrics, { isDrawingString: true });
        const prev = drawStringDraft.nodes[drawStringDraft.nodes.length - 1];
        const sameAsPrev = prev && dropHit && prev.kind === dropHit.kind && prev.id === dropHit.id && dropHit.kind !== 'ceiling';

        if (!dropHit) {
          // Released in open air after dragging -> cancel cleanly, never stick to mouse!
          cancelDrawString();
          return;
        }
        if (!sameAsPrev) {
          if (dropHit.kind === 'mass' || dropHit.kind === 'ceiling') {
            const endNode = dropHit.kind === 'mass' ? { kind: 'mass', id: dropHit.id } : { kind: 'ceiling', x: dropHit.xNorm };
            finishNewString([...drawStringDraft.nodes, endNode]);
            return;
          }
          if (dropHit.kind === 'pulley' && dropHit.role === 'axle' && drawStringDraft.nodes.length >= 1) {
            finishNewString([...drawStringDraft.nodes, { kind: 'pulley', id: dropHit.id, role: 'axle' }]);
            return;
          }
        } else if (dropHit.kind === 'pulley' && dropHit.role === 'axle' && drawStringDraft.nodes.length >= 2) {
          // Released directly on pulley center hub after threading it -> tie to its axle!
          const nodes = drawStringDraft.nodes.map((nd, idx) =>
            idx === drawStringDraft.nodes.length - 1 ? { kind: 'pulley', id: nd.id, role: 'axle' } : nd
          );
          finishNewString(nodes);
          return;
        }
      }
      updateWorkbenchToolbar();
      renderFrame();
      return;
    }

    if (dragState) {
      const moved = dragState.moved;
      dragState = null;
      canvas.style.cursor = 'grab';
      if (moved) {
        renderCustomBuilderUI();
        persistURL();
      }
    }
  }

  canvas.addEventListener('pointerup', endPointerAction);
  canvas.addEventListener('pointercancel', endPointerAction);
  window.addEventListener('pointerup', endPointerAction);

  function makeNumericField({ id, label, value, min, max, step: stepVal, onValidInput }) {
    const wrap = document.createElement('div');
    wrap.className = 'custom-field';
    const lbl = document.createElement('label');
    lbl.htmlFor = id;
    lbl.textContent = label;
    const inp = document.createElement('input');
    inp.type = 'number';
    inp.id = id;
    inp.min = String(min);
    inp.max = String(max);
    inp.step = String(stepVal);
    inp.value = String(value);

    inp.addEventListener('input', () => {
      const parsed = parseFloat(inp.value);
      if (!Number.isFinite(parsed)) return;
      const clamped = Math.min(max, Math.max(min, parsed));
      onValidInput(clamped);
    });
    inp.addEventListener('blur', () => {
      const parsed = parseFloat(inp.value);
      const clamped = Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : value;
      inp.value = String(clamped);
      onValidInput(clamped);
    });

    wrap.appendChild(lbl);
    wrap.appendChild(inp);
    return wrap;
  }

  function renderCustomBuilderUI() {
    customBuilderEl.innerHTML = '';

    // 1. Single Global Gravity field
    const gRow = makeNumericField({
      id: 'custom-g',
      label: 'Gravity g (m/s²)',
      value: customSpec.g,
      min: 0.1,
      max: 50,
      step: 0.01,
      onValidInput: (val) => {
        customSpec.g = val;
        applyCustomSpecUpdate(false);
      }
    });
    customBuilderEl.appendChild(gRow);

    // 2. Quick Element Chips
    const chipsWrap = document.createElement('div');
    chipsWrap.className = 'element-chips';
    const allItems = [
      ...customSpec.pulleys.map((p) => ({ kind: 'pulley', id: p.id, text: formatElementLabel(p.id) })),
      ...customSpec.masses.map((m) => ({ kind: 'mass', id: m.id, text: formatElementLabel(m.id) })),
      ...customSpec.strings.map((s) => ({ kind: 'string', id: s.id, text: formatElementLabel(s.id) }))
    ];
    for (const item of allItems) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'element-chip';
      btn.textContent = item.text;
      const active = selectedCustom && selectedCustom.kind === item.kind && selectedCustom.id === item.id;
      btn.setAttribute('aria-pressed', String(Boolean(active)));
      btn.addEventListener('click', () => {
        selectedCustom = { kind: item.kind, id: item.id };
        renderCustomBuilderUI();
        updateWorkbenchToolbar();
        renderFrame();
      });
      chipsWrap.appendChild(btn);
    }
    customBuilderEl.appendChild(chipsWrap);

    // 3. Contextual Inspector — ONLY shows properties for clicked Pulley, Mass, or String
    if (!selectedCustom) {
      const emptyBox = document.createElement('div');
      emptyBox.className = 'inspector-empty';
      emptyBox.textContent = 'Click any pulley circle, mass block, or string on the canvas to edit its mass or arrangement.';
      customBuilderEl.appendChild(emptyBox);
      return;
    }

    const card = document.createElement('div');
    card.className = 'custom-item-card';
    card.id = 'custom-selected-inspector';

    const head = document.createElement('div');
    head.className = 'custom-item-card__head';
    const title = document.createElement('span');
    title.className = 'custom-item-card__title';

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn--ghost custom-remove-btn';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', deleteSelectedCustomElement);

    if (selectedCustom.kind === 'pulley') {
      const pid = selectedCustom.id;
      const p = customSpec.pulleys.find((item) => item.id === pid);
      if (!p) return;
      const updatePulleyField = (fn) => {
        const cur = customSpec.pulleys.find((item) => item.id === pid);
        if (!cur) return;
        fn(cur);
      };
      title.textContent = `Pulley ${formatElementLabel(p.id)}`;
      head.appendChild(title);
      head.appendChild(delBtn);
      card.appendChild(head);

      const pinField = document.createElement('div');
      pinField.className = 'custom-field';
      const pLbl = document.createElement('label');
      pLbl.htmlFor = `insp-pin-${p.id}`;
      pLbl.textContent = 'Independent Arrangement';
      const pSel = document.createElement('select');
      pSel.id = `insp-pin-${p.id}`;
      [
        { value: 'fixed-xy', label: 'Fixed in Place (Rotates Only, drag X/Y)' },
        { value: 'ceiling', label: 'Fixed to Ceiling Bar (Rotates Only)' },
        { value: 'movable', label: 'Movable Pulley (Moves Up/Down + Rotates)' }
      ].forEach((optDef) => {
        const o = document.createElement('option');
        o.value = optDef.value;
        o.textContent = optDef.label;
        if (p.mountMode === optDef.value) o.selected = true;
        pSel.appendChild(o);
      });
      pSel.addEventListener('change', () => {
        updatePulleyField((cur) => {
          cur.mountMode = pSel.value;
          cur.pinned = cur.mountMode !== 'movable';
          if (cur.mountMode === 'ceiling') cur.y = 0.16;
          else if (cur.y < 0.24) cur.y = 0.40;
        });
        applyCustomSpecUpdate(true);
      });
      pinField.appendChild(pLbl);
      pinField.appendChild(pSel);
      card.appendChild(pinField);

      const grid = document.createElement('div');
      grid.className = 'custom-fields-grid';
      grid.appendChild(
        makeNumericField({
          id: 'insp-pulley-M',
          label: 'Pulley Mass M (kg)',
          value: p.M,
          min: 0,
          max: 30,
          step: 0.1,
          onValidInput: (val) => {
            updatePulleyField((cur) => { cur.M = val; });
            applyCustomSpecUpdate(false);
          }
        })
      );
      grid.appendChild(
        makeNumericField({
          id: 'insp-pulley-R',
          label: 'Radius R (m)',
          value: p.R,
          min: 0.03,
          max: 0.5,
          step: 0.01,
          onValidInput: (val) => {
            updatePulleyField((cur) => { cur.R = val; });
            applyCustomSpecUpdate(false);
          }
        })
      );
      grid.appendChild(
        makeNumericField({
          id: 'insp-pulley-fric',
          label: 'Friction τ (N·m)',
          value: p.friction,
          min: 0,
          max: 5,
          step: 0.01,
          onValidInput: (val) => {
            updatePulleyField((cur) => { cur.friction = val; });
            applyCustomSpecUpdate(false);
          }
        })
      );
      grid.appendChild(
        makeNumericField({
          id: 'insp-pulley-x',
          label: 'Horizontal X (0.15–0.9)',
          value: p.x,
          min: 0.15,
          max: 0.90,
          step: 0.02,
          onValidInput: (val) => {
            updatePulleyField((cur) => { cur.x = val; });
            applyCustomSpecUpdate(false);
          }
        })
      );
      if (p.mountMode !== 'ceiling') {
        grid.appendChild(
          makeNumericField({
            id: 'insp-pulley-y',
            label: 'Depth Y (0.24–0.78)',
            value: p.y,
            min: 0.24,
            max: 0.78,
            step: 0.02,
            onValidInput: (val) => {
              updatePulleyField((cur) => { cur.y = val; });
              applyCustomSpecUpdate(false);
            }
          })
        );
      }
      card.appendChild(grid);

      // Physics Teacher Helper: if no string wraps over this pulley yet, offer 1-click "Hang 2 Masses"
      const hasWheelString = customSpec.strings.some((s) =>
        s.nodes.some((nd, idx) => idx > 0 && idx < s.nodes.length - 1 && nd.kind === 'pulley' && nd.id === pid)
      );
      if (!hasWheelString && customSpec.masses.length <= 6 && customSpec.strings.length < 8) {
        const quickBtn = document.createElement('button');
        quickBtn.type = 'button';
        quickBtn.id = 'insp-quick-hang';
        quickBtn.className = 'btn btn--ghost custom-add-btn';
        quickBtn.textContent = `+ Hang 2 Aligned Masses Over ${formatElementLabel(p.id)}`;
        quickBtn.addEventListener('click', () => {
          const curP = customSpec.pulleys.find((item) => item.id === pid);
          if (!curP) return;
          const metrics = getWorkbenchMetrics(canvasLayout.width, canvasLayout.height);
          const rNorm = visualPulleyPx(curP, metrics.compact) / Math.max(200, metrics.width);
          const idL = nextElementId(customSpec.masses, 'm');
          const xL = Number(Math.max(0.14, curP.x - rNorm).toFixed(3));
          const yDrop = Math.min(0.80, curP.y + 0.30);
          customSpec.masses.push({ id: idL, x: xL, y: yDrop, mass: 3.0 });

          const idR = nextElementId(customSpec.masses, 'm');
          const xR = Number(Math.min(0.90, curP.x + rNorm).toFixed(3));
          customSpec.masses.push({ id: idR, x: xR, y: yDrop, mass: 2.0 });

          const sId = nextElementId(customSpec.strings, 'S');
          customSpec.strings.push({
            id: sId,
            stringMass: 0,
            nodes: [
              { kind: 'mass', id: idL },
              { kind: 'pulley', id: curP.id, role: 'wheel' },
              { kind: 'mass', id: idR }
            ]
          });
          applyCustomSpecUpdate(true);
          showToast(`Hung ${formatElementLabel(idL)} & ${formatElementLabel(idR)} over ${formatElementLabel(curP.id)}`);
        });
        card.appendChild(quickBtn);
      }
    } else if (selectedCustom.kind === 'mass') {
      const mid = selectedCustom.id;
      const m = customSpec.masses.find((item) => item.id === mid);
      if (!m) return;
      title.textContent = `Mass Block ${formatElementLabel(m.id)}`;
      head.appendChild(title);
      head.appendChild(delBtn);
      card.appendChild(head);

      const grid = document.createElement('div');
      grid.className = 'custom-fields-grid';
      grid.appendChild(
        makeNumericField({
          id: 'insp-mass-val',
          label: 'Mass (kg)',
          value: m.mass,
          min: 0.1,
          max: 100,
          step: 0.1,
          onValidInput: (val) => {
            const cur = customSpec.masses.find((item) => item.id === mid);
            if (cur) cur.mass = val;
            applyCustomSpecUpdate(false);
          }
        })
      );
      card.appendChild(grid);
    } else if (selectedCustom.kind === 'string') {
      const sid = selectedCustom.id;
      const s = customSpec.strings.find((item) => item.id === sid);
      if (!s) return;
      const pathText = s.nodes
        .map((nd) => (nd.kind === 'ceiling' ? 'Ceiling' : `${formatElementLabel(nd.id)}${nd.role === 'axle' ? '(axle)' : ''}`))
        .join(' → ');
      title.textContent = `String ${formatElementLabel(s.id)} (${pathText})`;
      head.appendChild(title);
      head.appendChild(delBtn);
      card.appendChild(head);

      // Show live segment tensions for this string
      const si = customModel.stringInfos.find((info) => info.id === s.id);
      if (si) {
        const segVals = [];
        for (let k = 0; k < si.segCount; k++) {
          segVals.push(formatWithUnit(customState.tensions[si.segStartIdx + k] ?? 0, 'N', 2));
        }
        const tInfo = document.createElement('div');
        tInfo.style.fontSize = 'var(--font-size-xs)';
        tInfo.style.color = 'var(--text-secondary)';
        tInfo.innerHTML = `Live Tension: <strong class="mono">${[...new Set(segVals)].join(' / ')}</strong>`;
        card.appendChild(tInfo);
      }

      const grid = document.createElement('div');
      grid.className = 'custom-fields-grid';
      grid.appendChild(
        makeNumericField({
          id: 'insp-string-mass',
          label: 'String Mass m_s (kg)',
          value: s.stringMass,
          min: 0,
          max: 20,
          step: 0.05,
          onValidInput: (val) => {
            const cur = customSpec.strings.find((item) => item.id === sid);
            if (cur) cur.stringMass = val;
            applyCustomSpecUpdate(false);
          }
        })
      );
      card.appendChild(grid);
    }

    customBuilderEl.appendChild(card);
  }

  // Build Parameter Controls (Standard Mode)
  let presetSelect;
  let gravitySelect;

  function detectPresetId() {
    for (const p of presets) {
      const pp = p.params;
      if (
        Math.abs(pp.m1 - simParams.m1) < 1e-3 &&
        Math.abs(pp.m2 - simParams.m2) < 1e-3 &&
        Math.abs(pp.M - simParams.M) < 1e-3 &&
        Math.abs(pp.g - simParams.g) < 1e-3 &&
        Math.abs(pp.friction - simParams.friction) < 1e-3
      ) {
        return p.id;
      }
    }
    return 'custom';
  }

  function detectGravityPreset(gVal) {
    for (const gp of GRAVITY_PRESETS) {
      if (gp.g !== null && Math.abs(gp.g - gVal) < 0.005) {
        return gp.value;
      }
    }
    return 'custom';
  }

  presetSelect = createSelect({
    id: 'preset-select',
    label: 'Presets',
    options: [
      ...presets.map((p) => ({ value: p.id, label: p.label })),
      { value: 'custom', label: 'Custom parameters' }
    ],
    value: detectPresetId(),
    onChange: (val) => {
      const found = presets.find((p) => p.id === val);
      if (!found) return;
      applyParamsAndReset(found.params);
    }
  });
  paramsContainer.appendChild(presetSelect.element);

  function onParamChanged() {
    presetSelect.setValue(detectPresetId());
    gravitySelect.setValue(detectGravityPreset(simParams.g));
    simLoop.reset();
    persistURL();
  }

  const ctrlM1 = createSliderInput({
    id: 'ctrl-m1',
    label: 'Mass 1 (m₁, left)',
    unit: 'kg',
    min: 0.1,
    max: 10,
    step: 0.1,
    value: simParams.m1,
    precision: 1,
    onChange: (v) => {
      simParams.m1 = v;
      onParamChanged();
    }
  });

  const ctrlM2 = createSliderInput({
    id: 'ctrl-m2',
    label: 'Mass 2 (m₂, right)',
    unit: 'kg',
    min: 0.1,
    max: 10,
    step: 0.1,
    value: simParams.m2,
    precision: 1,
    onChange: (v) => {
      simParams.m2 = v;
      onParamChanged();
    }
  });

  const ctrlM = createSliderInput({
    id: 'ctrl-M',
    label: 'Pulley Mass (M, disc)',
    unit: 'kg',
    min: 0,
    max: 5,
    step: 0.1,
    value: simParams.M,
    precision: 1,
    onChange: (v) => {
      simParams.M = v;
      onParamChanged();
    }
  });

  gravitySelect = createSelect({
    id: 'gravity-preset',
    label: 'Gravity Preset (g)',
    options: GRAVITY_PRESETS.map((gp) => ({ value: gp.value, label: gp.label })),
    value: detectGravityPreset(simParams.g),
    onChange: (val) => {
      const gp = GRAVITY_PRESETS.find((item) => item.value === val);
      if (gp && gp.g !== null) {
        simParams.g = gp.g;
        ctrlG.setValue(gp.g, false);
        onParamChanged();
      }
    }
  });

  const ctrlG = createSliderInput({
    id: 'ctrl-g',
    label: 'Gravity (g)',
    unit: 'm/s²',
    min: 0.1,
    max: 30,
    step: 0.01,
    value: simParams.g,
    precision: 2,
    onChange: (v) => {
      simParams.g = v;
      onParamChanged();
    }
  });

  const ctrlFriction = createSliderInput({
    id: 'ctrl-friction',
    label: 'Pulley Axle Friction (τ_f)',
    unit: 'N·m',
    min: 0,
    max: 0.5,
    step: 0.01,
    value: simParams.friction,
    precision: 2,
    onChange: (v) => {
      simParams.friction = v;
      onParamChanged();
    }
  });

  paramsContainer.appendChild(ctrlM1.element);
  paramsContainer.appendChild(ctrlM2.element);
  paramsContainer.appendChild(ctrlM.element);
  paramsContainer.appendChild(gravitySelect.element);
  paramsContainer.appendChild(ctrlG.element);
  paramsContainer.appendChild(ctrlFriction.element);

  function applyParamsAndReset(next) {
    simParams.m1 = next.m1;
    simParams.m2 = next.m2;
    simParams.M = next.M;
    simParams.g = next.g;
    simParams.friction = next.friction;

    ctrlM1.setValue(simParams.m1, false);
    ctrlM2.setValue(simParams.m2, false);
    ctrlM.setValue(simParams.M, false);
    ctrlG.setValue(simParams.g, false);
    ctrlFriction.setValue(simParams.friction, false);

    presetSelect.setValue(detectPresetId());
    gravitySelect.setValue(detectGravityPreset(simParams.g));

    simLoop.reset();
    persistURL();
  }

  // Vector & Display Toggles
  const vecContainer = document.getElementById('vector-toggles');
  const dispContainer = document.getElementById('display-toggles');

  const vectorDefs = [
    { key: 'showWeight', label: 'Weight (mg)', dot: vc.weight },
    { key: 'showTension', label: 'Tension (T)', dot: vc.tension },
    { key: 'showNetForce', label: 'Net Force', dot: vc.netForce },
    { key: 'showVelocity', label: 'Velocity (v)', dot: vc.velocity },
    { key: 'showAccel', label: 'Acceleration (a)', dot: vc.acceleration }
  ];

  for (const vd of vectorDefs) {
    const tgl = createToggle({
      id: `tgl-${vd.key}`,
      label: vd.label,
      checked: toggles[vd.key],
      colorDot: vd.dot,
      onChange: (checked) => {
        toggles[vd.key] = checked;
        persistURL();
        renderFrame();
      }
    });
    vecContainer.appendChild(tgl.element);
  }

  function applyPanelVisibility() {
    graphsCard.classList.toggle('hidden', !toggles.showGraphs);
    formulaCard.classList.toggle('hidden', !toggles.showFormula);
    energyCard.classList.toggle('hidden', !toggles.showEnergyBars);
    if (toggles.showGraphs) {
      allGraphs.forEach((g) => g.resize());
    }
  }

  const displayDefs = [
    { key: 'showLabels', label: 'Labels & values' },
    { key: 'showGraphs', label: 'Graphs' },
    { key: 'showFormula', label: 'Formula panel' },
    { key: 'showEnergyBars', label: 'Energy bars' }
  ];

  const displayToggleWidgets = {};
  for (const dd of displayDefs) {
    const tgl = createToggle({
      id: `tgl-${dd.key}`,
      label: dd.label,
      checked: toggles[dd.key],
      onChange: (checked) => {
        toggles[dd.key] = checked;
        applyPanelVisibility();
        persistURL();
        renderFrame();
      }
    });
    displayToggleWidgets[dd.key] = tgl;
    dispContainer.appendChild(tgl.element);
  }

  // Compare Mode (Ghost Overlay)
  const compareToggleWrap = document.getElementById('compare-toggle-wrap');
  const compareOptions = document.getElementById('compare-options');
  const ghostControlsEl = document.getElementById('ghost-controls');
  const ghostSummaryBadge = document.getElementById('ghost-summary-badge');
  const btnSnapshotGhost = document.getElementById('btn-snapshot-ghost');

  function updateGhostBadge() {
    ghostSummaryBadge.textContent = `Ghost: m₁=${formatNumber(ghostParams.m1, 1)}, m₂=${formatNumber(ghostParams.m2, 1)}, M=${formatNumber(ghostParams.M, 1)}, τ=${formatNumber(ghostParams.friction, 2)}`;
  }

  const compareToggle = createToggle({
    id: 'tgl-compareMode',
    label: 'Enable Ghost Comparison Run',
    checked: toggles.compareMode,
    onChange: (checked) => {
      toggles.compareMode = checked;
      compareOptions.classList.toggle('hidden', !checked);
      simLoop.reset();
      persistURL();
    }
  });
  compareToggleWrap.appendChild(compareToggle.element);
  compareOptions.classList.toggle('hidden', !toggles.compareMode);

  const gCtrlM1 = createSliderInput({
    id: 'ghost-m1',
    label: 'Ghost m₁',
    unit: 'kg',
    min: 0.1,
    max: 10,
    step: 0.1,
    value: ghostParams.m1,
    precision: 1,
    onChange: (v) => {
      ghostParams.m1 = v;
      updateGhostBadge();
      simLoop.reset();
      persistURL();
    }
  });
  const gCtrlM2 = createSliderInput({
    id: 'ghost-m2',
    label: 'Ghost m₂',
    unit: 'kg',
    min: 0.1,
    max: 10,
    step: 0.1,
    value: ghostParams.m2,
    precision: 1,
    onChange: (v) => {
      ghostParams.m2 = v;
      updateGhostBadge();
      simLoop.reset();
      persistURL();
    }
  });
  const gCtrlM = createSliderInput({
    id: 'ghost-M',
    label: 'Ghost Pulley M',
    unit: 'kg',
    min: 0,
    max: 5,
    step: 0.1,
    value: ghostParams.M,
    precision: 1,
    onChange: (v) => {
      ghostParams.M = v;
      updateGhostBadge();
      simLoop.reset();
      persistURL();
    }
  });
  const gCtrlFriction = createSliderInput({
    id: 'ghost-friction',
    label: 'Ghost Axle Friction',
    unit: 'N·m',
    min: 0,
    max: 0.5,
    step: 0.01,
    value: ghostParams.friction,
    precision: 2,
    onChange: (v) => {
      ghostParams.friction = v;
      updateGhostBadge();
      simLoop.reset();
      persistURL();
    }
  });

  ghostControlsEl.appendChild(gCtrlM1.element);
  ghostControlsEl.appendChild(gCtrlM2.element);
  ghostControlsEl.appendChild(gCtrlM.element);
  ghostControlsEl.appendChild(gCtrlFriction.element);
  updateGhostBadge();

  btnSnapshotGhost.addEventListener('click', () => {
    ghostParams.m1 = simParams.m1;
    ghostParams.m2 = simParams.m2;
    ghostParams.M = simParams.M;
    ghostParams.g = simParams.g;
    ghostParams.friction = simParams.friction;
    gCtrlM1.setValue(ghostParams.m1, false);
    gCtrlM2.setValue(ghostParams.m2, false);
    gCtrlM.setValue(ghostParams.M, false);
    gCtrlFriction.setValue(ghostParams.friction, false);
    updateGhostBadge();
    simLoop.reset();
    persistURL();
    showToast('Current parameters saved as Ghost run');
  });

  // Transport Events
  function handlePlayPause() {
    if (!simLoop.isPlaying()) {
      if (isActiveStopped()) {
        simLoop.reset();
      }
      evaluatePrediction();
      simLoop.play();
    } else {
      simLoop.pause();
    }
  }

  btnPlay.addEventListener('click', handlePlayPause);
  btnReset.addEventListener('click', () => {
    simLoop.reset();
    showToast('Simulation reset');
  });
  document.getElementById('btn-clear-canvas').addEventListener('click', () => {
    if (isCustomMode) {
      cancelDrawString();
      customSpec = { g: customSpec.g, pulleys: [], masses: [], strings: [] };
      selectedCustom = null;
      applyCustomSpecUpdate(true);
      showToast('Cleared custom canvas — add pulleys, masses & strings');
    } else {
      simLoop.pause();
      resetState(mainState, simParams);
      resetState(ghostState, ghostParams);
      clearAndSeedGraphs();
      renderFrame();
      showToast('Cleared graphs & simulation trails');
    }
  });
  btnStep.addEventListener('click', () => {
    if (isActiveStopped()) return;
    evaluatePrediction();
    simLoop.stepFrame();
  });

  speedRange.addEventListener('input', () => {
    currentSpeed = parseFloat(speedRange.value) || 1;
    simLoop.setSpeed(currentSpeed);
    persistURL();
  });

  // Graphs Collapse Toggle
  btnCollapseGraphs.addEventListener('click', () => {
    const expanded = btnCollapseGraphs.getAttribute('aria-expanded') === 'true';
    btnCollapseGraphs.setAttribute('aria-expanded', String(!expanded));
    btnCollapseGraphs.textContent = expanded ? 'Expand' : 'Collapse';
    graphsBody.classList.toggle('hidden', expanded);
    if (!expanded) {
      allGraphs.forEach((g) => g.resize());
    }
  });

  // Header Actions: Share, Projector, Screenshot, Record, Theme
  document.getElementById('btn-share').addEventListener('click', async () => {
    const res = await copyShareURL(getURLPayload(), schema);
    showToast(res.copied ? 'Share link copied to clipboard!' : 'Share URL updated in address bar');
  });

  let formulaStateBeforeProjector = toggles.showFormula;
  const projectorCtrl = initProjectorMode({
    toggleBtns: [
      document.getElementById('btn-projector'),
      document.getElementById('btn-projector-exit')
    ],
    onToggle: (active) => {
      if (active) {
        formulaStateBeforeProjector = toggles.showFormula;
        toggles.showFormula = false;
      } else {
        toggles.showFormula = formulaStateBeforeProjector;
      }
      displayToggleWidgets.showFormula.setChecked(toggles.showFormula);
      applyPanelVisibility();
      refreshDrawThemeCache();
      requestAnimationFrame(() => {
        resizeMainCanvas();
        renderFrame();
      });
    }
  });

  initSmartboardInk({
    stageEl: canvas.parentElement,
    toggleBtns: [document.getElementById('btn-annotate')].filter(Boolean)
  });

  document.getElementById('btn-screenshot').addEventListener('click', () => {
    const ok = captureCanvasPNG(canvas, 'atwood-machine.png', { backgroundColor: drawThemeCache.bg });
    showToast(ok ? 'Saved PNG screenshot' : 'Screenshot failed');
  });

  const btnRecord = document.getElementById('btn-record');
  const recorder = createCanvasRecorder(canvas, {
    filename: 'atwood-machine.webm',
    onStateChange: (recording) => {
      btnRecord.textContent = recording ? 'Stop Rec' : 'Record';
      btnRecord.classList.toggle('btn--recording', recording);
      if (!recording) showToast('Saved WebM clip');
    },
    onError: (msg) => showToast(msg)
  });
  btnRecord.addEventListener('click', () => recorder.toggle());

  document.getElementById('btn-theme').addEventListener('click', () => {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const current = document.documentElement.getAttribute('data-theme') || (prefersDark ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('physics-sim-theme', next);
    refreshDrawThemeCache();
    renderFrame();
    renderAllGraphs();
  });

  // Tabs & Practice Problems Tab
  const tabSim = document.getElementById('tab-sim');
  const tabProblems = document.getElementById('tab-problems');
  const panelSim = document.getElementById('panel-sim');
  const panelProblems = document.getElementById('panel-problems');
  const problemBanner = document.getElementById('problem-active-banner');
  const problemBannerText = document.getElementById('problem-active-text');
  const problemsListEl = document.getElementById('problems-list');

  function switchTab(which) {
    const isSim = which === 'sim';
    tabSim.setAttribute('aria-selected', String(isSim));
    tabProblems.setAttribute('aria-selected', String(!isSim));
    panelSim.classList.toggle('hidden', !isSim);
    panelProblems.classList.toggle('hidden', isSim);
    if (isSim) {
      requestAnimationFrame(() => {
        resizeMainCanvas();
        allGraphs.forEach((g) => g.resize());
        renderFrame();
      });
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

      // Numerical answer inputs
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

        grp.appendChild(lbl);
        grp.appendChild(inp);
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
          parts.push(
            `${inpDef.label}: ${ok ? '✓ Correct' : `✗ Expected ≈ ${inpDef.answer} ${inpDef.unit}`}`
          );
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
        applyParamsAndReset(prob.setupParams);
        problemBannerText.textContent = `Loaded ${prob.title} — Press Play to observe and verify!`;
        problemBanner.classList.remove('hidden');
        switchTab('sim');
        window.scrollTo({ top: 0, behavior: 'auto' });
        showToast(`Loaded ${prob.title}`);
      });

      actions.appendChild(btnCheck);
      actions.appendChild(btnHint);
      actions.appendChild(btnSol);
      actions.appendChild(btnSetup);

      card.appendChild(actions);
      card.appendChild(feedbackEl);
      card.appendChild(hintEl);
      card.appendChild(solEl);
      problemsListEl.appendChild(card);
    }
  }
  renderProblemsTab();

  // Keyboard Shortcuts: Space = Play/Pause, R = Reset, ArrowRight = Step, P = Projector
  document.addEventListener('keydown', (e) => {
    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;

    if (e.code === 'Space') {
      if (tag === 'BUTTON') return; // Native button handles Space
      e.preventDefault();
      handlePlayPause();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      simLoop.reset();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (!isActiveStopped()) {
        evaluatePrediction();
        simLoop.stepFrame();
      }
    } else if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      projectorCtrl.toggle();
    } else if (e.key === 'Escape') {
      if (videoDemoPlayer && videoDemoPlayer.isActive()) {
        e.preventDefault();
        videoDemoPlayer.stop(true);
      } else if (drawStringDraft) {
        e.preventDefault();
        cancelDrawString();
      }
    }
  });

  // Canvas ResizeObserver for crisp DPR rendering
  function resizeMainCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    const dpr = window.devicePixelRatio || 1;
    canvasLayout.width = rect.width;
    canvasLayout.height = rect.height;
    canvasLayout.dpr = dpr;
    const targetW = Math.round(rect.width * dpr);
    const targetH = Math.round(rect.height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    renderFrame();
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => resizeMainCanvas());
    ro.observe(canvas);
  }
  window.addEventListener('resize', resizeMainCanvas);
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      refreshDrawThemeCache();
      renderFrame();
      renderAllGraphs();
    });
  }

  // Initial Paint
  setSimulationMode(isCustomMode);
  applyPanelVisibility();
  clearAndSeedGraphs();
  resizeMainCanvas();

  // Register Service Worker for offline capability
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('../../../../sw.js').catch(() => {});
  }
}

if (typeof document !== 'undefined' && document.getElementById('sim-canvas')) {
  initAtwoodUI();
}
