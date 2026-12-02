/**
 * orbits.js — Gravitation & Orbits Physics Engine, 2D Renderer, 3D Bridge & Controller
 *
 * Modes:
 *   1. sandbox — Free orbit launcher (altitude, speed, angle, drag position & velocity tip)
 *   2. kepler  — Kepler's 3 laws (foci, perihelion/aphelion, equal-area wedges, T^2 vs a^3)
 *   3. escape  — Radial launch from surface, energy well diagram, auto-zoom, fallback vs escape
 *   4. hohmann — Two-burn Hohmann transfer (auto & manual burns, thrust flame, Δv₁/Δv₂/t_transfer)
 *
 * Integrator: Adaptive Dormand-Prince RK5(4) (dopri54Step, rtol = 1e-10) in shared/js/integrator.js.
 */

import { createDOPRI54Workspace, dopri54Step } from '../../../../shared/js/integrator.js';
import { createSimLoop } from '../../../../shared/js/simLoop.js';
import { createLiveGraph } from '../../../../shared/js/graph.js';
import { scaleVectorLength, drawVector, createVectorLabeler, isDebugLabels } from '../../../../shared/js/vectors.js';
import { createSliderInput, createToggle, createSelect } from '../../../../shared/js/controls.js';
import { decodeStateFromURL, syncURLState, copyShareURL } from '../../../../shared/js/urlState.js';
import { initProjectorMode } from '../../../../shared/js/projector.js';
import { captureCanvasPNG, createCanvasRecorder } from '../../../../shared/js/recorder.js';
import { initSmartboardInk } from '../../../../shared/js/smartboard.js';
import { formatNumber } from '../../../../shared/js/format.js';
import { createOrbits3D } from './orbits3d.js';

export const G_SI = 6.674e-11;

export const ORBIT_COLORS = {
  velocity: '#0d9488', // Teal
  force: '#dc2626',    // Red
  accel: '#ea580c',    // Orange
  radius: '#64748b',   // Slate
  trail: '#38bdf8',
  predicted: 'rgba(148, 163, 184, 0.55)',
  ghost: '#a855f7',
  flame: '#f97316'
};

export const BODY_PRESETS = {
  earth:   { id: 'earth',   name: 'Earth',   M: 5.972e24, R: 6.371e6,  color: '#3b82f6', atmo: 'rgba(96, 165, 250, 0.35)',  defaultWarpExp: 3.0 },
  moon:    { id: 'moon',    name: 'Moon',    M: 7.342e22, R: 1.737e6,  color: '#94a3b8', atmo: 'rgba(148, 163, 184, 0.15)', defaultWarpExp: 3.0 },
  mars:    { id: 'mars',    name: 'Mars',    M: 6.417e23, R: 3.390e6,  color: '#ea580c', atmo: 'rgba(251, 146, 60, 0.25)',  defaultWarpExp: 3.0 },
  jupiter: { id: 'jupiter', name: 'Jupiter', M: 1.898e27, R: 6.9911e7, color: '#d97706', atmo: 'rgba(251, 191, 36, 0.30)',  defaultWarpExp: 3.5 },
  sun:     { id: 'sun',     name: 'Sun',     M: 1.989e30, R: 6.957e8,  color: '#f59e0b', atmo: 'rgba(253, 224, 71, 0.45)',  defaultWarpExp: 6.0 },
  custom:  { id: 'custom',  name: 'Custom',  M: 5.972e24, R: 6.371e6,  color: '#8b5cf6', atmo: 'rgba(167, 139, 250, 0.30)', defaultWarpExp: 3.0 }
};

export const SOLAR_PLANETS = [
  { id: 'mercury', name: 'Mercury', aAU: 0.387, e: 0.2056, T_yr: 0.2408, color: '#a8a29e' },
  { id: 'venus',   name: 'Venus',   aAU: 0.723, e: 0.0068, T_yr: 0.6152, color: '#eab308' },
  { id: 'earth',   name: 'Earth',   aAU: 1.000, e: 0.0167, T_yr: 1.0000, color: '#3b82f6' },
  { id: 'mars',    name: 'Mars',    aAU: 1.524, e: 0.0934, T_yr: 1.8808, color: '#ea580c' },
  { id: 'jupiter', name: 'Jupiter', aAU: 5.203, e: 0.0489, T_yr: 11.862, color: '#d97706' },
  { id: 'saturn',  name: 'Saturn',  aAU: 9.537, e: 0.0565, T_yr: 29.457, color: '#fcd34d' },
  { id: 'uranus',  name: 'Uranus',  aAU: 19.191, e: 0.0457, T_yr: 84.02, color: '#38bdf8' },
  { id: 'neptune', name: 'Neptune', aAU: 30.069, e: 0.0113, T_yr: 164.8, color: '#2563eb' }
];

const AU_METERS = 1.495978707e11;
const YEAR_SECONDS = 365.25636 * 86400;

export const EARTH_SATELLITES = [
  { id: 'iss',     name: 'ISS (LEO)',      aKm: 6780,   e: 0.0005, warpExp: 3.0 },
  { id: 'gps',     name: 'GPS (MEO)',      aKm: 26560,  e: 0.01,   warpExp: 3.8 },
  { id: 'geo',     name: 'Geostationary',  aKm: 42164,  e: 0.0002, warpExp: 4.1 },
  { id: 'molniya', name: 'Molniya',        aKm: 26554,  e: 0.74,   warpExp: 3.8 },
  { id: 'moon',    name: 'Moon',           aKm: 384400, e: 0.0549, warpExp: 5.2 }
];

export function defineParams() {
  return {
    mode: { type: 'string', default: 'sandbox' }, // 'sandbox' | 'kepler' | 'escape' | 'hohmann'
    bodyPreset: { type: 'string', default: 'earth' },
    classroomUnits: { type: 'boolean', default: false },
    massMult: { type: 'number', default: 1.0, min: 0.2, max: 5.0 },
    customMassExp: { type: 'number', default: 24.776, min: 20, max: 31 },
    customRadExp: { type: 'number', default: 6.804, min: 5, max: 9 },
    satMass: { type: 'number', default: 500, min: 1, max: 10000 },
    // Sandbox params
    altR: { type: 'number', default: 0.0628, min: 0.02, max: 20 }, // 400 km on Earth
    speedRatio: { type: 'number', default: 0.70710678, min: 0.0, max: 2.0 }, // relative to v_esc (1/sqrt(2) = circular!)
    launchAngleDeg: { type: 'number', default: 0, min: -90, max: 90 },
    // Kepler params
    keplerPlanet: { type: 'string', default: 'custom' },
    keplerA: { type: 'number', default: 2.5, min: 1.2, max: 65 }, // in R or AU (Sun)
    keplerE: { type: 'number', default: 0.5, min: 0.0, max: 0.95 },
    sweepAreas: { type: 'boolean', default: true },
    keplerWedgesN: { type: 'number', default: 12, min: 4, max: 24 },
    // Escape params
    escapeRatio: { type: 'number', default: 0.9, min: 0.1, max: 2.0 }, // multiple of v_esc
    // Hohmann params
    hohmannR1: { type: 'number', default: 1.5, min: 1.2, max: 10 },
    hohmannR2: { type: 'number', default: 4.5, min: 1.5, max: 20 },
    autoHohmann: { type: 'boolean', default: true },
    // View & Display
    warpExp: { type: 'number', default: 3.0, min: 0, max: 6 },
    followSat: { type: 'boolean', default: false },
    show3D: { type: 'boolean', default: false },
    showSunArrow: { type: 'boolean', default: false },
    tiltDeg: { type: 'number', default: 25, min: 0, max: 85 },
    showTrail: { type: 'boolean', default: true },
    showPredicted: { type: 'boolean', default: true },
    // Vectors
    showVecVel: { type: 'boolean', default: true },
    showVecForce: { type: 'boolean', default: true },
    showVecRadius: { type: 'boolean', default: true },
    showVecAccel: { type: 'boolean', default: false }
  };
}

/**
 * Resolve effective central body { mu, R, M, name, color, atmo, isClassroom }.
 */
export function getBodyConfig(params) {
  const preset = BODY_PRESETS[params.bodyPreset] || BODY_PRESETS.earth;
  if (params.classroomUnits) {
    return {
      mu: 1.0 * params.massMult,
      R: 1.0,
      M: 1.0 * params.massMult,
      name: `${preset.name} (Classroom)`,
      color: preset.color,
      atmo: preset.atmo,
      isClassroom: true
    };
  }
  const baseM = params.bodyPreset === 'custom' ? Math.pow(10, params.customMassExp) : preset.M;
  const baseR = params.bodyPreset === 'custom' ? Math.pow(10, params.customRadExp) : preset.R;
  const M = baseM * params.massMult;
  return {
    mu: G_SI * M,
    R: baseR,
    M,
    name: preset.name,
    color: preset.color,
    atmo: preset.atmo,
    isClassroom: false
  };
}

/**
 * Equations of motion for 2-body central gravity:
 *   y = [x, y, vx, vy]
 */
export function gravityDeriv(y, _t, out, params) {
  const rx = y[0];
  const ry = y[1];
  const r2 = rx * rx + ry * ry;
  const r = Math.sqrt(r2);
  const r3 = r2 * r || 1e-30;
  const inv = -params.mu / r3;
  out[0] = y[2];
  out[1] = y[3];
  out[2] = inv * rx;
  out[3] = inv * ry;
}

/**
 * Analytic orbital elements from instantaneous state (x, y, vx, vy).
 */
export function computeAnalytic(x, y, vx, vy, mu, R) {
  const r = Math.hypot(x, y);
  const v2 = vx * vx + vy * vy;
  const v = Math.sqrt(v2);
  const rDotV = x * vx + y * vy;
  const h = x * vy - y * vx; // signed angular momentum per unit mass
  const E = 0.5 * v2 - mu / r;

  // Eccentricity vector: e_vec = ((v^2 - mu/r) r_vec - (r·v) v_vec) / mu
  const c1 = (v2 - mu / r) / mu;
  const c2 = rDotV / mu;
  const ex = c1 * x - c2 * vx;
  const ey = c1 * y - c2 * vy;
  const e = Math.hypot(ex, ey);
  const argPeriapsis = Math.atan2(ey, ex);

  // Semi-latus rectum p = h^2 / mu (valid for all conics)
  const p = (h * h) / mu;
  const a = Math.abs(E) > 1e-18 * (mu / R) ? -mu / (2 * E) : Infinity;

  let rp, ra;
  if (Math.abs(h) < 1e-12 * R * Math.sqrt(mu / R)) {
    // Purely radial trajectory
    rp = 0;
    ra = E < 0 ? mu / Math.abs(E) : Infinity;
  } else {
    rp = p / (1 + e);
    ra = e < 1 - 1e-7 && Number.isFinite(a) ? a * (1 + e) : Infinity;
  }

  const T = e < 1 - 1e-7 && a > 0 && Number.isFinite(a)
    ? 2 * Math.PI * Math.sqrt((a * a * a) / mu)
    : Infinity;

  const vCirc = Math.sqrt(mu / r);
  const vEsc = Math.sqrt((2 * mu) / r);
  const vVisViva = Number.isFinite(a)
    ? Math.sqrt(Math.max(0, mu * (2 / r - 1 / a)))
    : Math.sqrt((2 * mu) / r);

  // Classification
  let classification = 'Elliptical';
  let classKind = 'elliptical';
  if (rp <= R && (rDotV < 0 || e < 1)) {
    classification = 'Crashes (periapsis below surface)';
    classKind = 'crash';
  } else if (Math.abs(e - 1) <= 1e-3) {
    classification = 'Parabolic (escape, critical)';
    classKind = 'parabolic';
  } else if (e > 1 + 1e-3) {
    classification = 'Hyperbolic (escapes)';
    classKind = 'hyperbolic';
  } else if (e < 1e-3) {
    classification = 'Circular';
    classKind = 'circular';
  }

  return {
    r,
    v,
    h,
    E,
    ex,
    ey,
    e,
    p,
    a,
    rp,
    ra,
    T,
    vCirc,
    vEsc,
    vVisViva,
    argPeriapsis,
    classification,
    classKind
  };
}

export function formatSI(val, unit, decimals = 3) {
  if (!Number.isFinite(val)) return '∞';
  const abs = Math.abs(val);
  if (abs === 0) return `0 ${unit}`.trim();
  if (abs >= 1e9 || abs < 1e-3) {
    return `${val.toExponential(decimals)} ${unit}`.trim();
  }
  if (abs >= 1e6) return `${(val / 1e6).toFixed(decimals)} M${unit}`.trim();
  if (abs >= 1e3) return `${(val / 1e3).toFixed(decimals)} k${unit}`.trim();
  return `${val.toFixed(decimals)} ${unit}`.trim();
}

export function formatOrbitTime(seconds, isClassroom) {
  if (!Number.isFinite(seconds)) return '∞';
  if (isClassroom) return `${seconds.toFixed(2)} τ`;
  const abs = Math.abs(seconds);
  if (abs < 120) return `${seconds.toFixed(1)} s`;
  if (abs < 7200) return `${(seconds / 60).toFixed(2)} min`;
  if (abs < 172800) return `${(seconds / 3600).toFixed(2)} h`;
  if (abs < 3.156e7) return `${(seconds / 86400).toFixed(2)} d`;
  return `${(seconds / YEAR_SECONDS).toFixed(2)} yr`;
}

const MAX_TRAIL = 1600;

export function createState(params) {
  const s = {
    y: new Float64Array(4), // [x, y, vx, vy]
    ws: createDOPRI54Workspace(4),
    t: 0,
    dt: 0.01,
    mu: 1,
    R: 1,
    isClassroom: false,
    crashed: false,
    impactSpeed: 0,
    impactPos: null,
    escaped: false,
    maxRReached: 0,
    // Energy & orbit tracking
    E0: 0,
    h0: 0,
    maxRelEnergyErr: 0,
    orbitsCompleted: 0,
    sweptAngle: 0,
    lastTheta: 0,
    lastOrbitCrossT: 0,
    measuredPeriod: NaN,
    // Trail ring buffer (typed arrays for zero GC)
    trailX: new Float64Array(MAX_TRAIL),
    trailY: new Float64Array(MAX_TRAIL),
    trailV: new Float64Array(MAX_TRAIL),
    trailHead: 0,
    trailCount: 0,
    lastTrailDist: 0,
    // Kepler equal-area wedges
    wedges: [], // { points: [{x,y}], area, dt }
    currentWedgePts: [],
    currentWedgeArea: 0,
    currentWedgeDt: 0,
    wedgeTargetDt: 0,
    // Hohmann state
    hohmannPhase: 'initial', // 'initial' | 'transfer' | 'final'
    hohmannBurn1Done: false,
    hohmannBurn2Done: false,
    hohmannDv1: 0,
    hohmannDv2: 0,
    hohmannTransferT: 0,
    hohmannFlameTimer: 0,
    hohmannR1: 1.5,
    hohmannR2: 4.5,
    // Analytic initial snapshot
    analytic0: null,
    // Camera
    camX: 0,
    camY: 0,
    zoomMultiplier: 1.0
  };
  resetState(s, params);
  return s;
}

function pushTrail(s, x, y, v) {
  const idx = s.trailHead;
  s.trailX[idx] = x;
  s.trailY[idx] = y;
  s.trailV[idx] = v;
  s.trailHead = (idx + 1) % MAX_TRAIL;
  if (s.trailCount < MAX_TRAIL) s.trailCount++;
}

export function resetState(s, params) {
  const body = getBodyConfig(params);
  s.mu = body.mu;
  s.R = body.R;
  s.isClassroom = body.isClassroom;
  s.t = 0;
  s.crashed = false;
  s.impactSpeed = 0;
  s.impactPos = null;
  s.escaped = false;
  s.orbitsCompleted = 0;
  s.sweptAngle = 0;
  s.lastOrbitCrossT = 0;
  s.measuredPeriod = NaN;
  s.maxRelEnergyErr = 0;
  s.trailHead = 0;
  s.trailCount = 0;
  s.wedges = [];
  s.currentWedgePts = [];
  s.currentWedgeArea = 0;
  s.currentWedgeDt = 0;
  s.hohmannFlameTimer = 0;
  s.hohmannBurn1Done = false;
  s.hohmannBurn2Done = false;
  s.hohmannPhase = 'initial';

  let x0 = 0, y0 = 0, vx0 = 0, vy0 = 0;

  if (params.mode === 'sandbox') {
    const r0 = body.R * (1 + params.altR);
    const vEsc = Math.sqrt((2 * body.mu) / r0);
    const v0 = params.speedRatio * vEsc;
    const ang = (params.launchAngleDeg * Math.PI) / 180;
    // Start on +X axis at (r0, 0). Horizontal (tangential) is +Y; radial outward is +X.
    x0 = r0;
    y0 = 0;
    vx0 = v0 * Math.sin(ang);
    vy0 = v0 * Math.cos(ang);
  } else if (params.mode === 'kepler') {
    let a = params.keplerA * body.R;
    let e = params.keplerE;
    if (!body.isClassroom && params.bodyPreset === 'sun') {
      // In Sun mode, keplerA is in AU
      a = params.keplerA * AU_METERS;
    }
    const rp = a * (1 - e);
    const safeRp = Math.max(rp, body.R * 1.05);
    const vp = Math.sqrt(body.mu * (2 / safeRp - 1 / a));
    x0 = safeRp;
    y0 = 0;
    vx0 = 0;
    vy0 = vp;
  } else if (params.mode === 'escape') {
    const r0 = body.R * 1.001;
    const vEsc = Math.sqrt((2 * body.mu) / r0);
    const v0 = params.escapeRatio * vEsc;
    x0 = 0;
    y0 = r0;
    vx0 = 0;
    vy0 = v0;
  } else if (params.mode === 'hohmann') {
    const r1 = params.hohmannR1 * body.R;
    const r2 = Math.max(r1 * 1.15, params.hohmannR2 * body.R);
    s.hohmannR1 = r1;
    s.hohmannR2 = r2;
    const v1 = Math.sqrt(body.mu / r1);
    const at = 0.5 * (r1 + r2);
    const vTrans1 = Math.sqrt(body.mu * (2 / r1 - 1 / at));
    const vTrans2 = Math.sqrt(body.mu * (2 / r2 - 1 / at));
    const v2 = Math.sqrt(body.mu / r2);
    s.hohmannDv1 = vTrans1 - v1;
    s.hohmannDv2 = v2 - vTrans2;
    s.hohmannTransferT = Math.PI * Math.sqrt((at * at * at) / body.mu);

    x0 = r1;
    y0 = 0;
    vx0 = 0;
    vy0 = v1;

    if (params.autoHohmann) {
      // Immediately execute Burn 1 at periapsis
      vy0 = vTrans1;
      s.hohmannBurn1Done = true;
      s.hohmannPhase = 'transfer';
      s.hohmannFlameTimer = 1.2;
    }
  }

  s.y[0] = x0;
  s.y[1] = y0;
  s.y[2] = vx0;
  s.y[3] = vy0;

  const a0 = computeAnalytic(x0, y0, vx0, vy0, s.mu, s.R);
  s.analytic0 = a0;
  s.E0 = a0.E;
  s.h0 = a0.h;
  s.maxRReached = a0.r;
  s.lastTheta = Math.atan2(y0, x0);

  // Characteristic initial step size
  const tChar = a0.r / Math.max(a0.v, Math.sqrt(s.mu / a0.r));
  s.dt = Math.max(1e-5, tChar * 0.01);

  if (params.mode === 'kepler' && Number.isFinite(a0.T)) {
    s.wedgeTargetDt = a0.T / params.keplerWedgesN;
    s.currentWedgePts = [{ x: x0, y: y0 }];
  }

  pushTrail(s, x0, y0, a0.v);
}

/**
 * Trigger manual Hohmann burn (burnIndex: 1 or 2).
 */
export function fireHohmannBurn(s, burnIndex) {
  if (s.crashed) return false;
  const r = Math.hypot(s.y[0], s.y[1]);
  const v = Math.hypot(s.y[2], s.y[3]);
  if (v < 1e-12) return false;
  const tx = s.y[2] / v;
  const ty = s.y[3] / v;

  if (burnIndex === 1 && !s.hohmannBurn1Done) {
    const at = 0.5 * (r + s.hohmannR2);
    const vTrans1 = Math.sqrt(Math.max(0, s.mu * (2 / r - 1 / at)));
    s.y[2] = tx * vTrans1;
    s.y[3] = ty * vTrans1;
    s.hohmannBurn1Done = true;
    s.hohmannPhase = 'transfer';
    s.hohmannFlameTimer = 1.2;
    s.analytic0 = computeAnalytic(s.y[0], s.y[1], s.y[2], s.y[3], s.mu, s.R);
    s.E0 = s.analytic0.E;
    s.h0 = s.analytic0.h;
    return true;
  }
  if (burnIndex === 2 && s.hohmannBurn1Done && !s.hohmannBurn2Done) {
    const vCirc2 = Math.sqrt(s.mu / r);
    s.y[2] = tx * vCirc2;
    s.y[3] = ty * vCirc2;
    s.hohmannBurn2Done = true;
    s.hohmannPhase = 'final';
    s.hohmannFlameTimer = 1.2;
    s.analytic0 = computeAnalytic(s.y[0], s.y[1], s.y[2], s.y[3], s.mu, s.R);
    s.E0 = s.analytic0.E;
    s.h0 = s.analytic0.h;
    return true;
  }
  return false;
}

/**
 * Advance simulation by `simDuration` seconds using adaptive DOPRI5(4).
 * Uses sub-stepping so time warp never degrades integrator accuracy!
 */
export function stepOrbit(s, params, simDuration, realDt = 1 / 60) {
  if (s.crashed || simDuration <= 0) return;

  if (s.hohmannFlameTimer > 0) {
    s.hohmannFlameTimer = Math.max(0, s.hohmannFlameTimer - realDt);
  }

  const derivParams = { mu: s.mu };
  const charScale = Math.max(s.R, 1);
  const vScale = Math.sqrt(s.mu / charScale);
  const atol = Math.min(1e-12, 1e-12 * Math.min(charScale, vScale));

  let remaining = simDuration;
  let steps = 0;
  const maxSteps = 6000;
  const startWall = typeof performance !== 'undefined' ? performance.now() : 0;

  while (remaining > 1e-15 && steps < maxSteps) {
    if (steps > 0 && (steps & 255) === 0 && typeof performance !== 'undefined') {
      if (performance.now() - startWall > 12) break; // Keep 60fps
    }

    let stepDt = Math.min(s.dt, remaining);
    // For Kepler equal-area wedges, land cleanly on wedge boundary
    if (params.mode === 'kepler' && s.wedgeTargetDt > 0) {
      const remWedge = s.wedgeTargetDt - s.currentWedgeDt;
      if (remWedge > 1e-15 && stepDt > remWedge) {
        stepDt = remWedge;
      }
    }

    const prevX = s.y[0];
    const prevY = s.y[1];
    const prevVx = s.y[2];
    const prevVy = s.y[3];
    const prevR = Math.hypot(prevX, prevY);

    const res = dopri54Step(s.y, s.t, stepDt, gravityDeriv, s.ws, derivParams, 1e-10, atol);
    steps++;

    if (!res.accepted) {
      s.dt = Math.max(1e-12, res.nextDt);
      continue;
    }

    s.t += stepDt;
    remaining -= stepDt;
    s.dt = res.nextDt;

    const nx = s.y[0];
    const ny = s.y[1];
    const nvx = s.y[2];
    const nvy = s.y[3];
    const nr = Math.hypot(nx, ny);
    const nv = Math.hypot(nvx, nvy);
    if (nr > s.maxRReached) s.maxRReached = nr;

    // Surface crash check with linear/secant interpolation
    if (nr <= s.R && prevR > s.R) {
      const frac = Math.max(0, Math.min(1, (prevR - s.R) / (prevR - nr)));
      const ix = prevX + frac * (nx - prevX);
      const iy = prevY + frac * (ny - prevY);
      const ivx = prevVx + frac * (nvx - prevVx);
      const ivy = prevVy + frac * (nvy - prevVy);
      const scaleR = s.R / (Math.hypot(ix, iy) || 1);
      s.y[0] = ix * scaleR;
      s.y[1] = iy * scaleR;
      s.y[2] = ivx;
      s.y[3] = ivy;
      s.crashed = true;
      s.impactSpeed = Math.hypot(ivx, ivy);
      s.impactPos = { x: s.y[0], y: s.y[1] };
      pushTrail(s, s.y[0], s.y[1], s.impactSpeed);
      break;
    }

    // Energy error tracking
    const E = 0.5 * nv * nv - s.mu / nr;
    const refScale = Math.max(Math.abs(s.E0), s.mu / nr, 1e-12);
    const relErr = Math.abs(E - s.E0) / refScale;
    if (relErr > s.maxRelEnergyErr) s.maxRelEnergyErr = relErr;

    // Orbit counting & period measurement
    const theta = Math.atan2(ny, nx);
    let dTheta = theta - s.lastTheta;
    if (dTheta > Math.PI) dTheta -= 2 * Math.PI;
    if (dTheta < -Math.PI) dTheta += 2 * Math.PI;
    s.sweptAngle += dTheta;
    s.lastTheta = theta;

    if (Math.abs(s.sweptAngle) >= 2 * Math.PI) {
      const overshoot = Math.abs(s.sweptAngle) - 2 * Math.PI;
      const sgn = Math.sign(s.sweptAngle);
      const targetDTheta = dTheta - sgn * overshoot;
      let u = Math.abs(dTheta) > 1e-12 ? Math.min(1, Math.max(0, targetDTheta / dTheta)) : 1;
      if (Math.abs(dTheta) > 1e-12) {
        const w0 = (prevX * prevVy - prevY * prevVx) / Math.max(1e-18, prevX * prevX + prevY * prevY);
        const w1 = (nx * nvy - ny * nvx) / Math.max(1e-18, nx * nx + ny * ny);
        const m0 = stepDt * w0;
        const m1 = stepDt * w1;
        for (let k = 0; k < 4; k++) {
          const u2 = u * u, u3 = u2 * u;
          const val = (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * dTheta + (u3 - u2) * m1 - targetDTheta;
          const der = (3 * u2 - 4 * u + 1) * m0 + (-6 * u2 + 6 * u) * dTheta + (3 * u2 - 2 * u) * m1;
          if (Math.abs(der) > 1e-15) u = Math.min(1, Math.max(0, u - val / der));
        }
      }
      const tCross = (s.t - stepDt) + u * stepDt;
      s.orbitsCompleted++;
      s.sweptAngle -= sgn * 2 * Math.PI;
      s.measuredPeriod = tCross - s.lastOrbitCrossT;
      s.lastOrbitCrossT = tCross;
    }

    // Auto Hohmann Burn 2 at apoapsis (rDotV crosses from + to - near r2)
    if (params.mode === 'hohmann' && params.autoHohmann && s.hohmannBurn1Done && !s.hohmannBurn2Done) {
      const prevRDotV = prevX * prevVx + prevY * prevVy;
      const curRDotV = nx * nvx + ny * nvy;
      if (prevRDotV > 0 && curRDotV <= 0 && nr > 0.85 * s.hohmannR2) {
        fireHohmannBurn(s, 2);
      }
    }

    // Kepler equal-area wedge accumulation
    if (params.mode === 'kepler' && s.wedgeTargetDt > 0) {
      // Exact triangle area: 0.5 * |x1*y2 - y1*x2|
      const dArea = 0.5 * Math.abs(prevX * ny - prevY * nx);
      s.currentWedgeArea += dArea;
      s.currentWedgeDt += stepDt;
      if (s.currentWedgePts.length === 0 ||
          Math.hypot(nx - s.currentWedgePts[s.currentWedgePts.length - 1].x,
                     ny - s.currentWedgePts[s.currentWedgePts.length - 1].y) > 0.02 * s.R) {
        s.currentWedgePts.push({ x: nx, y: ny });
      }
      if (s.currentWedgeDt >= s.wedgeTargetDt - 1e-12) {
        s.currentWedgePts.push({ x: nx, y: ny });
        s.wedges.push({
          points: s.currentWedgePts,
          area: s.currentWedgeArea,
          dt: s.currentWedgeDt
        });
        if (s.wedges.length > params.keplerWedgesN) {
          s.wedges.shift();
        }
        s.currentWedgePts = [{ x: nx, y: ny }];
        s.currentWedgeArea = 0;
        s.currentWedgeDt = 0;
      }
    }

    // Trail point spacing
    const lastIdx = (s.trailHead - 1 + MAX_TRAIL) % MAX_TRAIL;
    const lx = s.trailCount > 0 ? s.trailX[lastIdx] : nx;
    const ly = s.trailCount > 0 ? s.trailY[lastIdx] : ny;
    if (s.trailCount === 0 || Math.hypot(nx - lx, ny - ly) > Math.max(0.03 * s.R, 0.015 * nr)) {
      pushTrail(s, nx, ny, nv);
    }
  }
}

/**
 * Sample analytical conic section points for predicted orbit overlay.
 */
export function sampleConicPoints(a0, numPts = 180) {
  const pts = [];
  if (!a0 || a0.h === 0) return pts;
  const p = a0.p;
  const e = a0.e;
  const w = a0.argPeriapsis;
  const cosW = Math.cos(w);
  const sinW = Math.sin(w);

  let nuMin = -Math.PI;
  let nuMax = Math.PI;
  if (e >= 1 - 1e-4) {
    const maxNu = Math.acos(-1 / Math.max(e, 1.0001)) * 0.92;
    nuMin = -maxNu;
    nuMax = maxNu;
  }

  for (let i = 0; i <= numPts; i++) {
    const nu = nuMin + (i / numPts) * (nuMax - nuMin);
    const denom = 1 + e * Math.cos(nu);
    if (denom <= 1e-4) continue;
    const r = p / denom;
    if (r > 200 * Math.max(p, 1)) continue;
    const xOrb = r * Math.cos(nu);
    const yOrb = r * Math.sin(nu);
    pts.push({
      x: xOrb * cosW - yOrb * sinW,
      y: xOrb * sinW + yOrb * cosW
    });
  }
  return pts;
}

/**
 * 20+ automated physics verification tests for /tests/orbits.test.html.
 */
export function runOrbitTests() {
  const results = [];
  const pushTest = (name, category, expected, actual, tolPct, passed) => {
    results.push({ name, category, expected, actual, tolPct, passed });
  };

  // 1..5: Circular orbits across all 5 planet presets (10 orbits energy & h conservation)
  const presetKeys = ['earth', 'moon', 'mars', 'jupiter', 'sun'];
  presetKeys.forEach((key) => {
    const params = { ...Object.fromEntries(Object.entries(defineParams()).map(([k, v]) => [k, v.default])), bodyPreset: key, altR: 0.5, speedRatio: Math.SQRT1_2 };
    const s = createState(params);
    const T = s.analytic0.T;
    // Integrate 10 full orbits
    const totalT = 10 * T;
    const chunks = 400;
    for (let i = 0; i < chunks; i++) {
      stepOrbit(s, params, totalT / chunks, 1 / 60);
    }
    const rFinal = Math.hypot(s.y[0], s.y[1]);
    const vFinal = Math.hypot(s.y[2], s.y[3]);
    const EFinal = 0.5 * vFinal * vFinal - s.mu / rFinal;
    const hFinal = s.y[0] * s.y[3] - s.y[1] * s.y[2];
    const relEErr = Math.abs(EFinal - s.E0) / Math.abs(s.E0);
    const relHErr = Math.abs(hFinal - s.h0) / Math.abs(s.h0);
    pushTest(
      `${BODY_PRESETS[key].name} Circular (10 orbits) Energy`,
      'Conservation',
      'ΔE/E < 0.01%',
      `${(relEErr * 100).toExponential(2)}%`,
      0.01,
      relEErr < 1e-4 && relHErr < 1e-8
    );
  });

  // 6..10: Eccentric orbits (e = 0.2, 0.5, 0.75, 0.85, 0.92) — rp, ra, T, E, h
  [0.2, 0.5, 0.75, 0.85, 0.92].forEach((ecc) => {
    const params = { ...Object.fromEntries(Object.entries(defineParams()).map(([k, v]) => [k, v.default])), mode: 'kepler', classroomUnits: true, keplerA: 3.0, keplerE: ecc };
    const s = createState(params);
    const a0 = s.analytic0;
    let minR = Infinity, maxR = 0;
    const chunks = 300;
    for (let i = 0; i < chunks; i++) {
      stepOrbit(s, params, (2 * a0.T) / chunks, 1 / 60);
      const r = Math.hypot(s.y[0], s.y[1]);
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
    }
    const errRp = Math.abs(minR - a0.rp) / a0.rp;
    const errRa = Math.abs(maxR - a0.ra) / a0.ra;
    const errT = Number.isFinite(s.measuredPeriod) ? Math.abs(s.measuredPeriod - a0.T) / a0.T : 1;
    pushTest(
      `Eccentric e=${ecc} (rp, ra, T, ΔE)`,
      'Kepler/DOPRI54',
      `rp=${a0.rp.toFixed(3)}, ra=${a0.ra.toFixed(3)}`,
      `errRp=${(errRp * 100).toFixed(4)}%, errT=${(errT * 100).toFixed(4)}%`,
      0.1,
      errRp < 1e-3 && errRa < 1e-3 && errT < 1e-3 && s.maxRelEnergyErr < 1e-4
    );
  });

  // 11..13: Kepler's 2nd Law equal-area wedges (e = 0.4, 0.7, 0.85)
  [0.4, 0.7, 0.85].forEach((ecc) => {
    const params = { ...Object.fromEntries(Object.entries(defineParams()).map(([k, v]) => [k, v.default])), mode: 'kepler', classroomUnits: true, keplerA: 2.5, keplerE: ecc, keplerWedgesN: 12 };
    const s = createState(params);
    const T = s.analytic0.T;
    for (let i = 0; i < 120; i++) stepOrbit(s, params, T / 120, 1 / 60);
    const areas = s.wedges.map((w) => w.area);
    const meanA = areas.reduce((acc, v) => acc + v, 0) / Math.max(1, areas.length);
    const maxSpread = areas.reduce((acc, v) => Math.max(acc, Math.abs(v - meanA) / meanA), 0);
    pushTest(
      `Kepler 2nd Law Equal Areas (e=${ecc})`,
      'Kepler Law 2',
      'All 12 wedges equal (< 0.5%)',
      `spread=${(maxSpread * 100).toFixed(3)}% (${areas.length} wedges)`,
      0.5,
      areas.length >= 11 && maxSpread < 0.005
    );
  });

  // 14..16: Escape velocity (0.99 v_esc falls back, 1.00 v_esc & 1.25 v_esc escape)
  [0.95, 1.0, 1.25].forEach((ratio) => {
    const params = { ...Object.fromEntries(Object.entries(defineParams()).map(([k, v]) => [k, v.default])), mode: 'escape', classroomUnits: true, escapeRatio: ratio };
    const s = createState(params);
    for (let i = 0; i < 200; i++) stepOrbit(s, params, 0.5, 1 / 60);
    const r = Math.hypot(s.y[0], s.y[1]);
    const vy = s.y[3];
    const ok = ratio < 1 ? (s.crashed || vy < 0) : (r > 15 && vy > 0 && !s.crashed);
    pushTest(
      `Escape Launch v0 = ${ratio.toFixed(2)} v_esc`,
      'Escape',
      ratio < 1 ? 'Falls back' : 'Escapes monotonically',
      `r=${r.toFixed(2)} R, vy=${vy.toFixed(3)}`,
      0.1,
      ok
    );
  });

  // 17..19: Hohmann Transfer (r1->r2): Δv₁, Δv₂, transfer time & final circularity
  [
    [1.5, 4.0],
    [1.2, 6.61],
    [2.0, 5.0]
  ].forEach(([r1R, r2R]) => {
    const params = { ...Object.fromEntries(Object.entries(defineParams()).map(([k, v]) => [k, v.default])), mode: 'hohmann', classroomUnits: true, hohmannR1: r1R, hohmannR2: r2R, autoHohmann: true };
    const s = createState(params);
    const expectedT = Math.PI * Math.sqrt(Math.pow(0.5 * (r1R + r2R), 3));
    const stepCount = 240;
    for (let i = 0; i < stepCount; i++) {
      stepOrbit(s, params, (expectedT * 1.3) / stepCount, 1 / 60);
    }
    const rNow = Math.hypot(s.y[0], s.y[1]);
    const rErr = Math.abs(rNow - r2R) / r2R;
    const tErr = Math.abs(s.hohmannTransferT - expectedT) / expectedT;
    pushTest(
      `Hohmann ${r1R}R -> ${r2R}R`,
      'Hohmann',
      `r=${r2R.toFixed(2)} R, burn2=true`,
      `r=${rNow.toFixed(4)} R, burn2=${s.hohmannBurn2Done}`,
      0.2,
      s.hohmannBurn2Done && rErr < 0.002 && tErr < 1e-6
    );
  });

  // 20: Surface crash detection & interpolation
  {
    const params = { ...Object.fromEntries(Object.entries(defineParams()).map(([k, v]) => [k, v.default])), mode: 'sandbox', classroomUnits: true, altR: 0.5, speedRatio: 0.25, launchAngleDeg: 0 };
    const s = createState(params);
    for (let i = 0; i < 200; i++) stepOrbit(s, params, 0.05, 1 / 60);
    const r = Math.hypot(s.y[0], s.y[1]);
    pushTest(
      'Surface Crash Detection (r <= R)',
      'Impact',
      'crashed=true, r=1.000 R',
      `crashed=${s.crashed}, r=${r.toFixed(4)} R`,
      0.1,
      s.crashed && Math.abs(r - 1.0) < 1e-3
    );
  }

  // 21: Satellite mass invariance check
  {
    const p1 = { ...Object.fromEntries(Object.entries(defineParams()).map(([k, v]) => [k, v.default])), classroomUnits: true, satMass: 10, altR: 1.0, speedRatio: 0.7 };
    const p2 = { ...p1, satMass: 9000 };
    const s1 = createState(p1);
    const s2 = createState(p2);
    for (let i = 0; i < 60; i++) {
      stepOrbit(s1, p1, 0.1, 1 / 60);
      stepOrbit(s2, p2, 0.1, 1 / 60);
    }
    const diff = Math.hypot(s1.y[0] - s2.y[0], s1.y[1] - s2.y[1]);
    pushTest(
      'Satellite Mass Invariance (10 kg vs 9000 kg)',
      'Equivalence',
      'Δr = 0',
      `Δr = ${diff.toExponential(2)}`,
      0.001,
      diff < 1e-12
    );
  }

  return results;
}

// ==================== PRESETS ====================
export const PRESETS = [
  { id: 'leo', name: 'ISS / LEO (400 km)', mode: 'sandbox', bodyPreset: 'earth', classroomUnits: false, altR: 0.0628, speedRatio: Math.SQRT1_2, launchAngleDeg: 0, warpExp: 3.0 },
  { id: 'geo', name: 'Geostationary (Earth)', mode: 'sandbox', bodyPreset: 'earth', classroomUnits: false, altR: 5.616, speedRatio: Math.SQRT1_2, launchAngleDeg: 0, warpExp: 4.5 },
  { id: 'molniya', name: 'Eccentric Elliptical (e≈0.7)', mode: 'sandbox', bodyPreset: 'earth', classroomUnits: true, altR: 0.3, speedRatio: 0.91, launchAngleDeg: 0, warpExp: 0.2 },
  { id: 'hyperbolic', name: 'Hyperbolic Flyby', mode: 'sandbox', bodyPreset: 'earth', classroomUnits: true, altR: 1.0, speedRatio: 1.25, launchAngleDeg: -15, warpExp: 0.3 },
  { id: 'kepler-halley', name: 'Kepler e=0.85 Comet', mode: 'kepler', bodyPreset: 'sun', classroomUnits: true, keplerA: 3.5, keplerE: 0.85, sweepAreas: true, warpExp: 0.4 },
  { id: 'escape-crit', name: 'Escape Critical (v = v_esc)', mode: 'escape', bodyPreset: 'earth', classroomUnits: true, escapeRatio: 1.0, warpExp: 0.5 },
  { id: 'hohmann-leo-geo', name: 'Hohmann LEO → GEO', mode: 'hohmann', bodyPreset: 'earth', classroomUnits: true, hohmannR1: 1.3, hohmannR2: 5.0, autoHohmann: true, warpExp: 0.5 },
  { id: 'moon-orbit', name: 'Lunar Low Orbit', mode: 'sandbox', bodyPreset: 'moon', classroomUnits: false, altR: 0.1, speedRatio: Math.SQRT1_2, launchAngleDeg: 0, warpExp: 3.0 }
];

// ==================== PROBLEMS ====================
export const PROBLEMS = [
  {
    id: 'prob-leo',
    level: 'Foundation',
    title: 'Low Earth Orbit Speed & Period',
    statement: 'Place a satellite 400 km above Earth (altitude = 0.0628 R, circular speed). Measure its orbital speed and period.',
    setup: { mode: 'sandbox', bodyPreset: 'earth', classroomUnits: false, massMult: 1.0, altR: 0.0628, speedRatio: Math.SQRT1_2, launchAngleDeg: 0, warpExp: 3.0 },
    targetDesc: 'Speed ≈ 7.67 km/s, Period ≈ 5545 s (92.4 min)',
    check(s) {
      const v = Math.hypot(s.y[2], s.y[3]);
      const T = s.analytic0?.T;
      const vOk = Math.abs(v - 7672) / 7672 < 0.02;
      const tOk = Number.isFinite(T) && Math.abs(T - 5545) / 5545 < 0.02;
      return {
        passed: vOk && tOk && !s.crashed,
        detail: `v = ${(v / 1000).toFixed(2)} km/s, T = ${Math.round(T)} s`
      };
    }
  },
  {
    id: 'prob-elliptical',
    level: 'Core',
    title: 'Vis-Viva Apoapsis Prediction',
    statement: 'In Earth SI units, launch from r_p = 7.00×10⁶ m (alt = 0.0987 R) tangentially at v_p = 9000 m/s (speedRatio ≈ 0.8435). Verify r_a, v_a, and eccentricity e.',
    setup: { mode: 'sandbox', bodyPreset: 'earth', classroomUnits: false, massMult: 1.0, altR: 0.09873, speedRatio: 0.8435, launchAngleDeg: 0, warpExp: 3.5 },
    targetDesc: 'r_a ≈ 1.72×10⁷ m, v_a ≈ 3660 m/s, e ≈ 0.42',
    check(s) {
      const a0 = s.analytic0;
      const eOk = Math.abs(a0.e - 0.422) < 0.03;
      const raOk = Number.isFinite(a0.ra) && Math.abs(a0.ra - 1.72e7) / 1.72e7 < 0.04;
      const va = a0.h / a0.ra;
      const vaOk = Math.abs(va - 3660) / 3660 < 0.04;
      return {
        passed: eOk && raOk && vaOk,
        detail: `e = ${a0.e.toFixed(3)}, r_a = ${(a0.ra / 1e6).toFixed(2)} Mm, v_a = ${Math.round(va)} m/s`
      };
    }
  },
  {
    id: 'prob-geo',
    level: 'Advanced',
    title: 'Geostationary Orbit Radius',
    statement: 'Find the circular orbit altitude around Earth whose period equals one sidereal day (T = 86,164 s).',
    setup: { mode: 'sandbox', bodyPreset: 'earth', classroomUnits: false, massMult: 1.0, altR: 5.618, speedRatio: Math.SQRT1_2, launchAngleDeg: 0, warpExp: 4.5 },
    targetDesc: 'r ≈ 4.216×10⁷ m (alt ≈ 5.618 R), T ≈ 86,164 s',
    check(s) {
      const a0 = s.analytic0;
      const tOk = Number.isFinite(a0.T) && Math.abs(a0.T - 86164) / 86164 < 0.02;
      const eOk = a0.e < 0.02;
      return {
        passed: tOk && eOk,
        detail: `r = ${(a0.r / 1e6).toFixed(2)} Mm, T = ${Math.round(a0.T)} s, e = ${a0.e.toFixed(3)}`
      };
    }
  }
];

// ==================== CONTROLLER & RENDERER ====================
export function initOrbitsApp() {
  const canvas = document.getElementById('sim-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const webglContainer = document.getElementById('webgl-container');

  const paramSchema = defineParams();
  const params = decodeStateFromURL(paramSchema);

  const state = createState(params);
  let playing = false;
  let ghostSnapshot = null;
  let ghostTrail = [];
  let activeProblem = null;
  let orbits3D = null;
  let dragMode = null; // 'sat' | 'vel' | 'pan' | null
  let dragLastClient = { x: 0, y: 0 };
  let lastViewScale = 1; // px per meter (or classroom unit)
  let lastViewCenter = { x: 0, y: 0 };
  let controlHandles = {};
  const labeler = createVectorLabeler('orbits');

  // ---- Starfield (deterministic) ----
  const stars = Array.from({ length: 140 }, (_, i) => ({
    x: ((i * 7919) % 1000) / 1000,
    y: ((i * 6271) % 1000) / 1000,
    r: 0.6 + ((i * 31) % 14) / 10,
    a: 0.25 + ((i * 17) % 60) / 100
  }));

  // ---- DOM References ----
  const btnPlay = document.getElementById('btn-play');
  const btnReset = document.getElementById('btn-reset');
  const btnClearCanvas = document.getElementById('btn-clear-canvas');
  const btnStep = document.getElementById('btn-step');
  const btnShare = document.getElementById('btn-share');
  const btnTheme = document.getElementById('btn-theme');
  const btnScreenshot = document.getElementById('btn-screenshot');
  const btnRecord = document.getElementById('btn-record');
  const btn3D = document.getElementById('btn-toggle-3d');
  const btnFollow = document.getElementById('btn-follow-sat');
  const btnAutofit = document.getElementById('btn-autofit');
  const toolbar3D = document.getElementById('toolbar-3d-controls');
  const tilt3DRange = document.getElementById('tilt-3d-range');
  const tilt3DVal = document.getElementById('tilt-3d-val');
  const btnReset3D = document.getElementById('btn-reset-3d');
  const warpRange = document.getElementById('warp-range');
  const warpValue = document.getElementById('warp-value');
  const stageBanner = document.getElementById('stage-banner');
  const toastEl = document.getElementById('toast');

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('is-visible');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.remove('is-visible'), 2200);
  }

  // ---- Theme & Projector & Ink & Recorder ----
  const storedTheme = localStorage.getItem('physics-lab-theme') || 'light';
  document.documentElement.setAttribute('data-theme', storedTheme);
  btnTheme?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('physics-lab-theme', next);
  });

  initProjectorMode({
    toggleBtns: [document.getElementById('btn-projector'), document.getElementById('btn-projector-exit')].filter(Boolean)
  });
  initSmartboardInk({
    stageEl: canvas.parentElement,
    toggleBtns: [document.getElementById('btn-annotate')].filter(Boolean),
    colorBtn: document.getElementById('btn-ink-color'),
    clearBtns: [document.getElementById('btn-ink-clear')].filter(Boolean)
  });
  const recorder = createCanvasRecorder(canvas, { filename: 'orbits-simulation.webm' });
  btnRecord?.addEventListener('click', () => recorder.toggle());
  btnScreenshot?.addEventListener('click', () => captureCanvasPNG(canvas, 'orbits-simulation.png'));
  btnShare?.addEventListener('click', () => {
    syncURLState(params, paramSchema);
    copyShareURL(params, paramSchema);
    showToast('Shareable URL copied!');
  });

  // ---- Graphs ----
  const graphR = createLiveGraph(document.getElementById('graph-r'), {
    title: 'Distance r(t)',
    xLabel: 't',
    yLabel: 'r',
    color: '#38bdf8',
    maxPoints: 240
  });
  const graphV = createLiveGraph(document.getElementById('graph-v'), {
    title: 'Speed v(t)',
    xLabel: 't',
    yLabel: 'v',
    color: '#0d9488',
    maxPoints: 240
  });
  const graphEnergy = createLiveGraph(document.getElementById('graph-energy'), {
    title: 'Specific Total Energy E(t)',
    xLabel: 't',
    yLabel: 'E',
    color: '#a855f7',
    maxPoints: 240
  });
  const graphVvsR = createLiveGraph(document.getElementById('graph-vvsr'), {
    title: 'Speed vs Distance v(r)',
    xLabel: 'r',
    yLabel: 'v',
    color: '#f59e0b',
    maxPoints: 240
  });
  const graphAreal = createLiveGraph(document.getElementById('graph-areal'), {
    title: 'Areal Speed |h|/2',
    xLabel: 't',
    yLabel: 'dA/dt',
    color: '#10b981',
    maxPoints: 240
  });
  const specialCanvas = document.getElementById('graph-special');
  const specialTitle = document.getElementById('graph-special-title');

  function clearGraphs() {
    [graphR, graphV, graphEnergy, graphVvsR, graphAreal].forEach((g) => g?.clear());
  }

  // ---- Mode Tabs & Top Nav ----
  const tabSim = document.getElementById('tab-sim');
  const tabProblems = document.getElementById('tab-problems');
  const panelSim = document.getElementById('panel-sim');
  const panelProblems = document.getElementById('panel-problems');
  const modeTabs = document.querySelectorAll('.orb-mode-tab');

  function switchTopTab(tab) {
    const isProb = tab === 'problems';
    tabSim?.classList.toggle('is-active', !isProb);
    tabProblems?.classList.toggle('is-active', isProb);
    tabSim?.setAttribute('aria-selected', String(!isProb));
    tabProblems?.setAttribute('aria-selected', String(isProb));
    if (panelSim) {
      panelSim.hidden = isProb;
      panelSim.classList.toggle('hidden', isProb);
    }
    if (panelProblems) {
      panelProblems.hidden = !isProb;
      panelProblems.classList.toggle('hidden', !isProb);
    }
  }
  tabSim?.addEventListener('click', () => switchTopTab('sim'));
  tabProblems?.addEventListener('click', () => switchTopTab('problems'));
  document.getElementById('btn-back-to-problems')?.addEventListener('click', () => switchTopTab('problems'));

  function setMode(mode) {
    params.mode = mode;
    modeTabs.forEach((b) => {
      const active = b.dataset.mode === mode;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    });
    const keplerCard = document.getElementById('kepler-extra-card');
    if (keplerCard) {
      keplerCard.hidden = mode !== 'kepler';
      keplerCard.classList.toggle('hidden', mode !== 'kepler');
    }
    if (mode === 'kepler' && !params.classroomUnits && params.bodyPreset !== 'sun') {
      params.classroomUnits = true;
      params.warpExp = 0.3;
    }
    if (mode === 'escape') {
      params.zoomMultiplier = 1.0;
    }
    playing = false;
    updatePlayBtn();
    resetAndSync();
    buildControls();
  }
  modeTabs.forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode));
  });

  // ---- Transport & Warp ----
  function updatePlayBtn() {
    if (!btnPlay) return;
    btnPlay.textContent = playing ? '⏸ Pause' : '▶ Play';
    btnPlay.setAttribute('aria-pressed', String(playing));
  }
  function updateWarpUI() {
    const warp = Math.pow(10, params.warpExp);
    if (warpRange) warpRange.value = String(params.warpExp);
    if (warpValue) {
      warpValue.textContent = warp >= 1000 ? `${Math.round(warp).toLocaleString()}×` : `${warp.toFixed(warp < 10 ? 1 : 0)}×`;
    }
  }
  warpRange?.addEventListener('input', () => {
    params.warpExp = parseFloat(warpRange.value);
    updateWarpUI();
  });

  btnPlay?.addEventListener('click', () => {
    if (state.crashed) {
      resetAndSync();
    }
    playing = !playing;
    updatePlayBtn();
  });
  btnReset?.addEventListener('click', () => {
    playing = false;
    updatePlayBtn();
    resetAndSync();
  });
  btnClearCanvas?.addEventListener('click', () => {
    state.trailHead = 0;
    state.trailCount = 0;
    state.wedges = [];
    clearGraphs();
  });
  btnStep?.addEventListener('click', () => {
    playing = false;
    updatePlayBtn();
    const warp = Math.pow(10, params.warpExp);
    stepOrbit(state, params, (1 / 60) * warp, 1 / 60);
    sampleGraphs();
    updateUI();
  });

  function updateFollowBtn() {
    if (!btnFollow) return;
    btnFollow.setAttribute('aria-pressed', String(params.followSat));
    btnFollow.textContent = params.followSat ? 'Follow Sat: On' : 'Follow Sat';
  }
  btnFollow?.addEventListener('click', () => {
    params.followSat = !params.followSat;
    updateFollowBtn();
  });
  btnAutofit?.addEventListener('click', () => {
    state.camX = 0;
    state.camY = 0;
    state.zoomMultiplier = 1.0;
    params.followSat = false;
    updateFollowBtn();
  });

  // ---- 3D View ----
  function sync3DToggle() {
    if (!webglContainer) return;
    if (params.show3D) {
      if (!orbits3D) {
        orbits3D = createOrbits3D(webglContainer);
      }
      if (!orbits3D.isSupported) {
        params.show3D = false;
        showToast('WebGL not available in this browser');
        return;
      }
      webglContainer.hidden = false;
      webglContainer.classList.remove('hidden');
      orbits3D.setActive(true);
      orbits3D.resize();
      if (toolbar3D) {
        toolbar3D.hidden = false;
        toolbar3D.classList.remove('hidden');
      }
    } else {
      webglContainer.hidden = true;
      webglContainer.classList.add('hidden');
      orbits3D?.setActive(false);
      if (toolbar3D) {
        toolbar3D.hidden = true;
        toolbar3D.classList.add('hidden');
      }
    }
    if (btn3D) {
      btn3D.setAttribute('aria-pressed', String(params.show3D));
      btn3D.textContent = params.show3D ? '3D View: On' : '3D View: Off';
    }
  }
  btn3D?.addEventListener('click', () => {
    params.show3D = !params.show3D;
    sync3DToggle();
  });
  tilt3DRange?.addEventListener('input', () => {
    params.tiltDeg = parseFloat(tilt3DRange.value);
    if (tilt3DVal) tilt3DVal.textContent = `${Math.round(params.tiltDeg)}°`;
  });
  btnReset3D?.addEventListener('click', () => orbits3D?.resetView());
  const btnSunArrow = document.getElementById('btn-sun-arrow');
  btnSunArrow?.addEventListener('click', () => {
    params.showSunArrow = !params.showSunArrow;
    btnSunArrow.setAttribute('aria-pressed', String(params.showSunArrow));
    btnSunArrow.textContent = params.showSunArrow ? 'Sun Arrow: On' : 'Sun Arrow: Off';
  });

  // ---- Build Parameter & Vector Controls ----
  function buildControls() {
    const container = document.getElementById('params-controls');
    if (!container) return;
    container.innerHTML = '';
    controlHandles = {};

    // Presets quick-select
    const presetSel = createSelect({
      id: 'orb-preset-sel',
      label: 'Quick Preset',
      value: '',
      options: [
        { value: '', label: '— Choose a preset —' },
        ...PRESETS.map((p) => ({ value: p.id, label: p.name }))
      ],
      onChange: (val) => {
        const p = PRESETS.find((x) => x.id === val);
        if (!p) return;
        Object.assign(params, p);
        delete params.id;
        delete params.name;
        setMode(p.mode);
      }
    });
    container.appendChild(presetSel.element);

    // Central Body & Units
    const bodySel = createSelect({
      id: 'orb-body-sel',
      label: 'Central Body',
      value: params.bodyPreset,
      options: Object.values(BODY_PRESETS).map((b) => ({ value: b.id, label: b.name })),
      onChange: (val) => {
        params.bodyPreset = val;
        if (!params.classroomUnits) {
          params.warpExp = BODY_PRESETS[val]?.defaultWarpExp ?? 3.0;
          updateWarpUI();
        }
        resetAndSync();
        buildControls();
      }
    });
    container.appendChild(bodySel.element);

    const classTog = createToggle({
      id: 'orb-classroom-tog',
      label: 'Classroom Units (GM = 1, R = 1)',
      checked: params.classroomUnits,
      onChange: (checked) => {
        params.classroomUnits = checked;
        params.warpExp = checked ? 0.3 : (BODY_PRESETS[params.bodyPreset]?.defaultWarpExp ?? 3.0);
        updateWarpUI();
        resetAndSync();
        buildControls();
      }
    });
    container.appendChild(classTog.element);

    if (params.bodyPreset === 'custom' && !params.classroomUnits) {
      const mExp = createSliderInput({
        id: 'orb-custom-m',
        label: 'Body Mass (10^x kg)',
        unit: 'exp',
        min: 20, max: 31, step: 0.1, precision: 1,
        value: params.customMassExp,
        onChange: (v) => { params.customMassExp = v; resetAndSync(); }
      });
      const rExp = createSliderInput({
        id: 'orb-custom-r',
        label: 'Body Radius (10^x m)',
        unit: 'exp',
        min: 5, max: 9, step: 0.1, precision: 1,
        value: params.customRadExp,
        onChange: (v) => { params.customRadExp = v; resetAndSync(); }
      });
      container.appendChild(mExp.element);
      container.appendChild(rExp.element);
    }

    const multSlider = createSliderInput({
      id: 'orb-mass-mult',
      label: 'Body Mass Multiplier',
      unit: '×',
      min: 0.2, max: 5.0, step: 0.1, precision: 1,
      value: params.massMult,
      onChange: (v) => { params.massMult = v; resetAndSync(); }
    });
    container.appendChild(multSlider.element);

    // Mode-specific controls
    if (params.mode === 'sandbox') {
      const altSlider = createSliderInput({
        id: 'orb-alt',
        label: 'Launch Altitude',
        unit: 'R',
        min: 0.02, max: 20, step: 0.01, precision: 3,
        value: params.altR,
        onChange: (v) => { params.altR = v; resetAndSync(); }
      });
      const spdSlider = createSliderInput({
        id: 'orb-speed-ratio',
        label: 'Launch Speed (× v_esc)',
        unit: 'v_esc',
        min: 0.0, max: 2.0, step: 0.01, precision: 3,
        value: params.speedRatio,
        onChange: (v) => { params.speedRatio = v; resetAndSync(); }
      });
      const angSlider = createSliderInput({
        id: 'orb-angle',
        label: 'Launch Angle',
        unit: '°',
        min: -90, max: 90, step: 1, precision: 0,
        value: params.launchAngleDeg,
        onChange: (v) => { params.launchAngleDeg = v; resetAndSync(); }
      });
      controlHandles.alt = altSlider;
      controlHandles.speedRatio = spdSlider;
      controlHandles.angle = angSlider;
      container.appendChild(altSlider.element);
      container.appendChild(spdSlider.element);

      // Quick speed buttons
      const qRow = document.createElement('div');
      qRow.className = 'orb-quick-row';
      const btnCirc = document.createElement('button');
      btnCirc.type = 'button';
      btnCirc.className = 'btn btn-ghost';
      btnCirc.textContent = 'Circular (v_c)';
      btnCirc.addEventListener('click', () => {
        params.speedRatio = Math.SQRT1_2;
        params.launchAngleDeg = 0;
        spdSlider.setValue(params.speedRatio, false);
        angSlider.setValue(0, false);
        resetAndSync();
      });
      const btnEsc = document.createElement('button');
      btnEsc.type = 'button';
      btnEsc.className = 'btn btn-ghost';
      btnEsc.textContent = 'Escape (v_esc)';
      btnEsc.addEventListener('click', () => {
        params.speedRatio = 1.0;
        spdSlider.setValue(1.0, false);
        resetAndSync();
      });
      qRow.appendChild(btnCirc);
      qRow.appendChild(btnEsc);
      container.appendChild(qRow);
      container.appendChild(angSlider.element);
    } else if (params.mode === 'kepler') {
      const pSel = createSelect({
        id: 'orb-kepler-planet',
        label: 'Planet Preset',
        value: params.keplerPlanet,
        options: [
          { value: 'custom', label: 'Custom Ellipse' },
          ...SOLAR_PLANETS.map((p) => ({ value: p.id, label: `${p.name} (a=${p.aAU} AU, e=${p.e})` }))
        ],
        onChange: (val) => {
          params.keplerPlanet = val;
          const pl = SOLAR_PLANETS.find((x) => x.id === val);
          if (pl) {
            params.keplerA = pl.aAU;
            params.keplerE = pl.e;
            if (!params.classroomUnits && params.bodyPreset === 'sun') {
              params.warpExp = 6.0;
              updateWarpUI();
            }
          }
          resetAndSync();
          buildControls();
        }
      });
      const aSlider = createSliderInput({
        id: 'orb-kepler-a',
        label: 'Semi-Major Axis a',
        unit: params.bodyPreset === 'sun' && !params.classroomUnits ? 'AU' : 'R',
        min: 1.2, max: 35, step: 0.1, precision: 2,
        value: params.keplerA,
        onChange: (v) => { params.keplerA = v; params.keplerPlanet = 'custom'; resetAndSync(); }
      });
      const eSlider = createSliderInput({
        id: 'orb-kepler-e',
        label: 'Eccentricity e',
        unit: '',
        min: 0.0, max: 0.95, step: 0.01, precision: 2,
        value: params.keplerE,
        onChange: (v) => { params.keplerE = v; params.keplerPlanet = 'custom'; resetAndSync(); }
      });
      const sweepTog = createToggle({
        id: 'orb-sweep-tog',
        label: 'Sweep Equal Areas',
        checked: params.sweepAreas,
        onChange: (c) => { params.sweepAreas = c; }
      });
      const wedgeSlider = createSliderInput({
        id: 'orb-wedges-n',
        label: 'Wedges per Orbit',
        unit: '',
        min: 4, max: 24, step: 1, precision: 0,
        value: params.keplerWedgesN,
        onChange: (v) => { params.keplerWedgesN = v; resetAndSync(); }
      });
      container.appendChild(pSel.element);
      container.appendChild(aSlider.element);
      container.appendChild(eSlider.element);
      container.appendChild(sweepTog.element);
      container.appendChild(wedgeSlider.element);
    } else if (params.mode === 'escape') {
      const escSlider = createSliderInput({
        id: 'orb-esc-ratio',
        label: 'Launch Speed (× v_esc)',
        unit: 'v_esc',
        min: 0.1, max: 2.0, step: 0.01, precision: 2,
        value: params.escapeRatio,
        onChange: (v) => { params.escapeRatio = v; resetAndSync(); }
      });
      container.appendChild(escSlider.element);
      const qRow = document.createElement('div');
      qRow.className = 'orb-quick-row';
      [0.5, 0.9, 1.0, 1.25].forEach((rVal) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost';
        b.textContent = `${rVal} v_esc`;
        b.addEventListener('click', () => {
          params.escapeRatio = rVal;
          escSlider.setValue(rVal, false);
          resetAndSync();
        });
        qRow.appendChild(b);
      });
      container.appendChild(qRow);
    } else if (params.mode === 'hohmann') {
      const r1S = createSliderInput({
        id: 'orb-hoh-r1',
        label: 'Initial Orbit r₁',
        unit: 'R',
        min: 1.2, max: 10, step: 0.1, precision: 1,
        value: params.hohmannR1,
        onChange: (v) => { params.hohmannR1 = v; resetAndSync(); }
      });
      const r2S = createSliderInput({
        id: 'orb-hoh-r2',
        label: 'Target Orbit r₂',
        unit: 'R',
        min: 1.5, max: 20, step: 0.1, precision: 1,
        value: params.hohmannR2,
        onChange: (v) => { params.hohmannR2 = v; resetAndSync(); }
      });
      const autoTog = createToggle({
        id: 'orb-hoh-auto',
        label: 'Auto-Fire Burns 1 & 2',
        checked: params.autoHohmann,
        onChange: (c) => { params.autoHohmann = c; resetAndSync(); buildControls(); }
      });
      container.appendChild(r1S.element);
      container.appendChild(r2S.element);
      container.appendChild(autoTog.element);
      if (!params.autoHohmann) {
        const burnRow = document.createElement('div');
        burnRow.className = 'orb-quick-row';
        const b1 = document.createElement('button');
        b1.type = 'button';
        b1.className = 'btn btn-primary';
        b1.textContent = '🔥 Burn 1 (Δv₁)';
        b1.addEventListener('click', () => {
          if (fireHohmannBurn(state, 1)) showToast('Burn 1 executed!');
        });
        const b2 = document.createElement('button');
        b2.type = 'button';
        b2.className = 'btn btn-primary';
        b2.textContent = '🔥 Burn 2 (Δv₂)';
        b2.addEventListener('click', () => {
          if (fireHohmannBurn(state, 2)) showToast('Burn 2 executed — orbit circularized!');
        });
        burnRow.appendChild(b1);
        burnRow.appendChild(b2);
        container.appendChild(burnRow);
      }
    }

    // Satellite Mass slider + equivalence note
    const satMassS = createSliderInput({
      id: 'orb-sat-mass',
      label: 'Satellite Mass m',
      unit: 'kg',
      min: 1, max: 10000, step: 50, precision: 0,
      value: params.satMass,
      onChange: (v) => { params.satMass = v; updateUI(); }
    });
    container.appendChild(satMassS.element);
    const note = document.createElement('p');
    note.className = 'orb-note';
    note.textContent = 'Note: Changing satellite mass m scales force F = GMm/r² and energy, but cancels out of acceleration a = −GM r̂/r², leaving the orbit path identical.';
    container.appendChild(note);

    // Vector toggles
    const vecBody = document.getElementById('vectors-body');
    if (vecBody) {
      vecBody.innerHTML = '';
      vecBody.appendChild(createToggle({
        id: 'vec-v', label: 'Velocity (v)', checked: params.showVecVel, colorDot: ORBIT_COLORS.velocity,
        onChange: (c) => { params.showVecVel = c; }
      }).element);
      vecBody.appendChild(createToggle({
        id: 'vec-f', label: 'Gravity Force (F)', checked: params.showVecForce, colorDot: ORBIT_COLORS.force,
        onChange: (c) => { params.showVecForce = c; }
      }).element);
      vecBody.appendChild(createToggle({
        id: 'vec-r', label: 'Position Vector (r)', checked: params.showVecRadius, colorDot: ORBIT_COLORS.radius,
        onChange: (c) => { params.showVecRadius = c; }
      }).element);
      vecBody.appendChild(createToggle({
        id: 'vec-a', label: 'Acceleration (a)', checked: params.showVecAccel, colorDot: ORBIT_COLORS.accel,
        onChange: (c) => { params.showVecAccel = c; }
      }).element);
      vecBody.appendChild(createToggle({
        id: 'vec-pred', label: 'Predicted Analytic Path', checked: params.showPredicted,
        onChange: (c) => { params.showPredicted = c; }
      }).element);
      vecBody.appendChild(createToggle({
        id: 'vec-trail', label: 'Orbit Trail', checked: params.showTrail,
        onChange: (c) => { params.showTrail = c; }
      }).element);
    }
  }

  // ---- Collapsible sections ----
  function wireCollapse(btnId, bodyId) {
    const btn = document.getElementById(btnId);
    const body = document.getElementById(bodyId);
    btn?.addEventListener('click', () => {
      const exp = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!exp));
      btn.textContent = exp ? 'Expand' : 'Collapse';
      if (body) body.hidden = exp;
    });
  }
  wireCollapse('btn-collapse-vectors', 'vectors-body');
  wireCollapse('btn-collapse-graphs', 'graphs-body');
  wireCollapse('btn-collapse-predict', 'predict-options');

  // ---- Predict Mode ----
  const predictOut = document.getElementById('predict-outcome');
  const predictPer = document.getElementById('predict-period');
  const predictFb = document.getElementById('predict-feedback');
  function evalPrediction() {
    if (!predictFb) return;
    const pOut = predictOut?.value || '';
    const pPer = parseFloat(predictPer?.value || '');
    if (!pOut && !Number.isFinite(pPer)) {
      predictFb.textContent = 'Select a prediction before or during launch.';
      return;
    }
    const a0 = state.analytic0;
    const actualOut = a0.classKind === 'crash' ? 'crash'
      : (a0.classKind === 'parabolic' || a0.classKind === 'hyperbolic') ? 'escape'
      : 'orbit';
    let msg = '';
    if (pOut) {
      msg += pOut === actualOut ? `✓ Outcome correct (${a0.classification}). ` : `✗ Predicted ${pOut}, actual: ${a0.classification}. `;
    }
    if (Number.isFinite(pPer) && Number.isFinite(a0.T)) {
      const err = Math.abs(pPer - a0.T) / a0.T;
      msg += err < 0.1 ? `✓ Period within 10% (${formatOrbitTime(a0.T, state.isClassroom)}).` : `✗ Analytic T = ${formatOrbitTime(a0.T, state.isClassroom)}.`;
    }
    predictFb.textContent = msg;
  }
  predictOut?.addEventListener('change', evalPrediction);
  predictPer?.addEventListener('change', evalPrediction);
  document.getElementById('btn-predict-clear')?.addEventListener('click', () => {
    if (predictOut) predictOut.value = '';
    if (predictPer) predictPer.value = '';
    if (predictFb) predictFb.textContent = '';
  });

  // ---- Compare (Ghost) Mode ----
  const cmpWrap = document.getElementById('compare-toggle-wrap');
  const cmpOpts = document.getElementById('compare-options');
  const ghostCtrl = document.getElementById('ghost-controls');
  const ghostBadge = document.getElementById('ghost-summary-badge');
  let compareEnabled = false;
  if (cmpWrap) {
    cmpWrap.appendChild(createToggle({
      id: 'orb-compare-tog',
      label: 'Enable Compare Ghost',
      checked: false,
      onChange: (c) => {
        compareEnabled = c;
        if (cmpOpts) {
          cmpOpts.hidden = !c;
          cmpOpts.classList.toggle('hidden', !c);
        }
        if (ghostCtrl) ghostCtrl.hidden = !c;
      }
    }).element);
  }
  document.getElementById('btn-snapshot-ghost')?.addEventListener('click', () => {
    ghostSnapshot = { ...state.analytic0, r0: Math.hypot(state.y[0], state.y[1]) };
    ghostTrail = sampleConicPoints(state.analytic0, 180);
    if (ghostBadge) {
      ghostBadge.textContent = `Ghost: e=${ghostSnapshot.e.toFixed(2)}, ${ghostSnapshot.classification}`;
    }
    showToast('Ghost orbit captured!');
  });

  // ---- Planet Table (Kepler Law 3) ----
  function populatePlanetTable() {
    const tbody = document.getElementById('planet-table-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    SOLAR_PLANETS.forEach((p) => {
      const tr = document.createElement('tr');
      const ratio = (p.T_yr * p.T_yr) / (p.aAU * p.aAU * p.aAU);
      tr.innerHTML = `<td>${p.name}</td><td>${p.aAU.toFixed(3)}</td><td>${p.T_yr.toFixed(3)}</td><td>${ratio.toFixed(4)}</td>`;
      tbody.appendChild(tr);
    });
  }
  populatePlanetTable();

  // ---- Earth Satellites & Moon Table (Kepler Law 3) ----
  function populateSatTable() {
    const tbody = document.getElementById('sat-table-body');
    if (!tbody) return;
    tbody.innerHTML = '';
    const muEarthKm = (G_SI * BODY_PRESETS.earth.M) / 1e9;
    const kEarth = (4 * Math.PI * Math.PI) / muEarthKm;
    EARTH_SATELLITES.forEach((sat) => {
      const Tsec = 2 * Math.PI * Math.sqrt((sat.aKm ** 3) / muEarthKm);
      const ratio = (Tsec * Tsec) / (sat.aKm ** 3);
      const tr = document.createElement('tr');
      tr.innerHTML = `
        <td>${sat.name}</td>
        <td class="mono">${sat.aKm.toLocaleString()}</td>
        <td class="mono">${sat.e.toFixed(sat.e < 0.01 ? 4 : 2)}</td>
        <td class="mono">${formatOrbitTime(Tsec, false)}</td>
        <td class="mono">${ratio.toExponential(2)}</td>
        <td><button type="button" class="btn btn-ghost" style="min-height:32px;padding:0.2rem 0.6rem;">Load</button></td>
      `;
      tr.querySelector('button')?.addEventListener('click', () => {
        params.bodyPreset = 'earth';
        params.classroomUnits = false;
        params.massMult = 1.0;
        params.keplerPlanet = 'custom';
        params.keplerA = sat.aKm / (BODY_PRESETS.earth.R / 1000);
        params.keplerE = sat.e;
        params.warpExp = sat.warpExp;
        updateWarpUI();
        resetAndSync();
        buildControls();
        showToast(`Loaded ${sat.name} orbit`);
      });
      tbody.appendChild(tr);
    });
  }
  populateSatTable();

  // ---- Problems List ----
  function renderProblems() {
    const list = document.getElementById('problems-list');
    if (!list) return;
    list.innerHTML = '';
    PROBLEMS.forEach((prob) => {
      const card = document.createElement('div');
      card.className = 'problem-card';
      const badgeCls = prob.level === 'Foundation' ? 'badge--foundation' : prob.level === 'Core' ? 'badge--core' : 'badge--advanced';
      card.innerHTML = `
        <div class="problem-card__head">
          <span class="badge ${badgeCls}">${prob.level}</span>
          <strong>${prob.title}</strong>
        </div>
        <p>${prob.statement}</p>
        <div class="problem-card__target">Target: ${prob.targetDesc}</div>
        <div class="problem-card__actions">
          <button type="button" class="btn btn-primary btn-load-prob">Load &amp; Test</button>
          <button type="button" class="btn btn-ghost btn-check-prob">Check Answer</button>
          <span class="problem-status"></span>
        </div>
      `;
      card.querySelector('.btn-load-prob')?.addEventListener('click', () => {
        activeProblem = prob;
        Object.assign(params, prob.setup);
        setMode(prob.setup.mode);
        const banner = document.getElementById('problem-active-banner');
        const bText = document.getElementById('problem-active-text');
        if (banner) {
          banner.hidden = false;
          banner.classList.remove('hidden');
        }
        if (bText) bText.textContent = `${prob.level}: ${prob.title} — ${prob.targetDesc}`;
        switchTopTab('sim');
      });
      card.querySelector('.btn-check-prob')?.addEventListener('click', () => {
        const res = prob.check(state);
        const stEl = card.querySelector('.problem-status');
        if (stEl) {
          stEl.textContent = `${res.passed ? '✓ PASS' : '✗ Not yet'} — ${res.detail}`;
          stEl.style.color = res.passed ? 'var(--success)' : 'var(--warning)';
        }
      });
      list.appendChild(card);
    });
  }
  renderProblems();

  // ---- Formula Panel ----
  function renderFormulas(aNow) {
    const badge = document.getElementById('formula-mode-badge');
    const el = document.getElementById('formula-content');
    if (!el) return;
    const modeNames = { sandbox: 'Conic Orbit', kepler: 'Kepler 1-3', escape: 'Escape Well', hohmann: 'Hohmann Δv' };
    if (badge) badge.textContent = modeNames[params.mode] || 'Orbit';

    const unitV = state.isClassroom ? '' : ' m/s';
    const unitR = state.isClassroom ? ' R' : ' m';
    let html = `
      <div class="formula-row"><span>Circular Speed:</span> <code>v_c = √(GM/r) = ${formatSI(aNow.vCirc, unitV.trim(), 3)}</code></div>
      <div class="formula-row"><span>Escape Speed:</span> <code>v_esc = √(2GM/r) = ${formatSI(aNow.vEsc, unitV.trim(), 3)}</code></div>
      <div class="formula-row"><span>Vis-Viva:</span> <code>v = √(GM(2/r - 1/a)) = ${formatSI(aNow.vVisViva, unitV.trim(), 3)}</code></div>
      <div class="formula-row"><span>Specific Energy:</span> <code>E = v²/2 - GM/r = ${formatSI(aNow.E, state.isClassroom ? '' : 'J/kg', 3)}</code></div>
    `;
    if (params.mode === 'kepler') {
      html += `<div class="formula-row"><span>Kepler 3rd Law:</span> <code>T = 2π √(a³/GM) = ${formatOrbitTime(aNow.T, state.isClassroom)}</code></div>`;
    } else if (params.mode === 'hohmann') {
      html += `
        <div class="formula-row"><span>Burn 1 (Δv₁):</span> <code>${formatSI(state.hohmannDv1, unitV.trim(), 3)}</code></div>
        <div class="formula-row"><span>Burn 2 (Δv₂):</span> <code>${formatSI(state.hohmannDv2, unitV.trim(), 3)}</code></div>
        <div class="formula-row"><span>Transfer Time:</span> <code>t_trans = ${formatOrbitTime(state.hohmannTransferT, state.isClassroom)}</code></div>
      `;
    }
    if (aNow.rp && Number.isFinite(aNow.rp)) {
      html += `<div class="formula-row"><span>Periapsis:</span> <code>r_p = p/(1+e) = ${formatSI(aNow.rp, unitR.trim(), 3)}</code></div>`;
    }
    el.innerHTML = html;
  }

  // ---- Special Graph Renderer (Kepler Log-Log OR Escape Energy Well) ----
  function drawSpecialGraph(aNow) {
    if (!specialCanvas) return;
    const sCtx = specialCanvas.getContext('2d');
    const w = specialCanvas.width;
    const h = specialCanvas.height;
    sCtx.clearRect(0, 0, w, h);

    if (params.mode === 'escape') {
      if (specialTitle) specialTitle.textContent = 'Gravitational Potential Well (−GMm / r)';
      // Plot U(r)/m = -mu / r vs r/R from 1 to 10
      const padL = 42, padR = 14, padT = 16, padB = 26;
      const pw = w - padL - padR;
      const ph = h - padT - padB;
      const uSurf = -state.mu / state.R;
      const yMin = uSurf * 1.1;
      const yMax = Math.max(Math.abs(uSurf) * 0.5, aNow.E * 1.25);
      const toX = (rR) => padL + ((rR - 1) / 9) * pw;
      const toY = (val) => padT + ph * (1 - (val - yMin) / (yMax - yMin));

      // E=0 axis
      const y0 = toY(0);
      sCtx.strokeStyle = 'rgba(148,163,184,0.45)';
      sCtx.lineWidth = 1;
      sCtx.beginPath();
      sCtx.moveTo(padL, y0);
      sCtx.lineTo(w - padR, y0);
      sCtx.stroke();

      // Well curve
      sCtx.strokeStyle = '#3b82f6';
      sCtx.lineWidth = 2;
      sCtx.beginPath();
      for (let i = 0; i <= 80; i++) {
        const rR = 1 + (i / 80) * 9;
        const uVal = -state.mu / (rR * state.R);
        const px = toX(rR), py = toY(uVal);
        if (i === 0) sCtx.moveTo(px, py); else sCtx.lineTo(px, py);
      }
      sCtx.stroke();

      // Total energy horizontal line
      const yE = Math.max(padT, Math.min(h - padB, toY(aNow.E)));
      sCtx.strokeStyle = aNow.E >= 0 ? '#10b981' : '#f59e0b';
      sCtx.setLineDash([5, 4]);
      sCtx.beginPath();
      sCtx.moveTo(padL, yE);
      sCtx.lineTo(w - padR, yE);
      sCtx.stroke();
      sCtx.setLineDash([]);

      // Current particle dot on potential curve
      const curRR = Math.min(10, Math.max(1, aNow.r / state.R));
      const curU = -state.mu / (curRR * state.R);
      sCtx.fillStyle = '#f97316';
      sCtx.beginPath();
      sCtx.arc(toX(curRR), toY(curU), 5, 0, Math.PI * 2);
      sCtx.fill();

      sCtx.fillStyle = '#94a3b8';
      sCtx.font = '10px system-ui, sans-serif';
      sCtx.fillText('E=0', 4, y0 + 3);
      sCtx.fillText('r/R: 1 → 10', padL + pw * 0.35, h - 6);
      return;
    }

    // Default / Kepler: Log10(T) vs Log10(a) for Solar System planets
    if (specialTitle) specialTitle.textContent = 'Kepler 3rd Law: log₁₀(T) vs log₁₀(a)';
    const padL = 38, padR = 14, padT = 16, padB = 26;
    const pw = w - padL - padR;
    const ph = h - padT - padB;
    const minLogA = -0.6, maxLogA = 1.7;
    const minLogT = -0.9, maxLogT = 2.55;
    const toX = (la) => padL + ((la - minLogA) / (maxLogA - minLogA)) * pw;
    const toY = (lt) => padT + ph * (1 - (lt - minLogT) / (maxLogT - minLogT));

    // Slope 1.5 reference line
    sCtx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
    sCtx.lineWidth = 1.5;
    sCtx.beginPath();
    sCtx.moveTo(toX(minLogA), toY(1.5 * minLogA));
    sCtx.lineTo(toX(maxLogA), toY(1.5 * maxLogA));
    sCtx.stroke();

    SOLAR_PLANETS.forEach((p) => {
      const px = toX(Math.log10(p.aAU));
      const py = toY(Math.log10(p.T_yr));
      sCtx.fillStyle = p.color;
      sCtx.beginPath();
      sCtx.arc(px, py, 3.5, 0, Math.PI * 2);
      sCtx.fill();
    });

    // Live point if Sun mode
    if (params.mode === 'kepler' && Number.isFinite(aNow.a) && Number.isFinite(aNow.T)) {
      const aPlot = (!state.isClassroom && params.bodyPreset === 'sun') ? (aNow.a / AU_METERS) : (aNow.a / state.R);
      const tPlot = (!state.isClassroom && params.bodyPreset === 'sun') ? (aNow.T / YEAR_SECONDS) : (aNow.T / (2 * Math.PI));
      if (aPlot > 0 && tPlot > 0) {
        const lx = Math.max(padL, Math.min(w - padR, toX(Math.log10(aPlot))));
        const ly = Math.max(padT, Math.min(h - padB, toY(Math.log10(tPlot))));
        sCtx.strokeStyle = '#ffffff';
        sCtx.lineWidth = 1.5;
        sCtx.beginPath();
        sCtx.arc(lx, ly, 5.5, 0, Math.PI * 2);
        sCtx.stroke();
      }
    }

    sCtx.fillStyle = '#94a3b8';
    sCtx.font = '10px system-ui, sans-serif';
    sCtx.fillText('slope = 3/2', padL + 6, padT + 12);
    sCtx.fillText('log₁₀(a)', padL + pw * 0.42, h - 6);
  }

  // ---- Telemetry & Energy Bar Updates ----
  function sampleGraphs() {
    const r = Math.hypot(state.y[0], state.y[1]);
    const v = Math.hypot(state.y[2], state.y[3]);
    const E = 0.5 * v * v - state.mu / r;
    const h = Math.abs(state.y[0] * state.y[3] - state.y[1] * state.y[2]);
    graphR?.pushSample(state.t, r / state.R);
    graphV?.pushSample(state.t, v);
    graphEnergy?.pushSample(state.t, E);
    graphVvsR?.pushSample(r / state.R, v);
    graphAreal?.pushSample(state.t, 0.5 * h);
  }

  function updateUI() {
    const aNow = computeAnalytic(state.y[0], state.y[1], state.y[2], state.y[3], state.mu, state.R);
    const body = getBodyConfig(params);

    const badgeBody = document.getElementById('body-name-badge');
    if (badgeBody) badgeBody.textContent = body.name;

    const classBadge = document.getElementById('orbit-class-badge');
    if (classBadge) {
      if (state.crashed) {
        classBadge.textContent = `Crashed (v = ${formatSI(state.impactSpeed, state.isClassroom ? '' : 'm/s', 2)})`;
        classBadge.className = 'badge badge--danger';
      } else {
        classBadge.textContent = aNow.classification;
        classBadge.className = `badge ${aNow.classKind === 'crash' ? 'badge--danger' : aNow.classKind === 'circular' ? 'badge--success' : 'badge--core'}`;
      }
    }

    const numPill = document.getElementById('num-vs-formula-pill');
    if (numPill) {
      const pct = (state.maxRelEnergyErr * 100).toExponential(2);
      numPill.textContent = `DOPRI54 ΔE/E: ${pct}%`;
    }

    const driftBadge = document.getElementById('energy-drift-badge');
    if (driftBadge) {
      driftBadge.textContent = `ΔE/E: ${(state.maxRelEnergyErr * 100).toExponential(1)}%`;
    }

    // Energy bars
    const ke = 0.5 * params.satMass * aNow.v * aNow.v;
    const pe = -(state.mu * params.satMass) / aNow.r;
    const etot = ke + pe;
    const refE = Math.max(ke, Math.abs(pe), 1e-12);
    const setBar = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.style.width = `${Math.min(100, Math.max(2, (Math.abs(val) / refE) * 100))}%`;
    };
    setBar('bar-ke', ke);
    setBar('bar-pe', pe);
    setBar('bar-etot', etot);

    const unitE = state.isClassroom ? '' : 'J';
    const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
    setTxt('val-ke-bar', formatSI(ke, unitE, 2));
    setTxt('val-pe-bar', formatSI(pe, unitE, 2));
    setTxt('val-etot-bar', formatSI(etot, unitE, 2));

    // Readouts
    const unitR = state.isClassroom ? 'R' : 'm';
    const unitV = state.isClassroom ? '' : 'm/s';
    setTxt('out-time', `${formatOrbitTime(state.t, state.isClassroom)} | Orbit #${state.orbitsCompleted}`);
    setTxt('out-radius', `${formatSI(aNow.r, unitR, 3)} (alt ${formatSI(aNow.r - state.R, unitR, 3)})`);
    setTxt('out-speed', `${formatSI(aNow.v, unitV, 3)} (vis-viva ${formatSI(aNow.vVisViva, unitV, 3)})`);
    setTxt('out-h', formatSI(aNow.h, state.isClassroom ? '' : 'm²/s', 3));
    setTxt('out-energy', `${formatSI(aNow.E, state.isClassroom ? '' : 'J/kg', 3)} (init ${formatSI(state.E0, state.isClassroom ? '' : 'J/kg', 3)})`);
    setTxt('out-ae', `${Number.isFinite(aNow.a) ? formatSI(aNow.a, unitR, 3) : '∞'} / e = ${aNow.e.toFixed(4)}`);
    setTxt('out-rpra', `${formatSI(aNow.rp, unitR, 3)} / ${Number.isFinite(aNow.ra) ? formatSI(aNow.ra, unitR, 3) : '∞'}`);
    setTxt('out-period', `${formatOrbitTime(aNow.T, state.isClassroom)} / num: ${Number.isFinite(state.measuredPeriod) ? formatOrbitTime(state.measuredPeriod, state.isClassroom) : '—'}`);
    setTxt('out-vcvEsc', `${formatSI(aNow.vCirc, unitV, 3)} / ${formatSI(aNow.vEsc, unitV, 3)}`);

    const eps = Math.abs(state.E0) > 1e-12 ? (Math.abs(aNow.E - state.E0) / Math.abs(state.E0)) : 0;
    setTxt('out-eps', `${(eps * 100).toExponential(2)}%`);

    if (params.mode === 'kepler') {
      const wReadout = document.getElementById('kepler-wedges-readout');
      if (wReadout) {
        if (state.wedges.length === 0) {
          wReadout.textContent = 'Press Play to sweep equal-time wedges.';
        } else {
          const avg = state.wedges.reduce((acc, w) => acc + w.area, 0) / state.wedges.length;
          wReadout.textContent = `Swept ${state.wedges.length} equal-time wedges (Δt = ${formatOrbitTime(state.wedgeTargetDt, state.isClassroom)}) — Area each ≈ ${formatSI(avg, state.isClassroom ? 'R²' : 'm²', 3)}`;
        }
      }
    }

    if (stageBanner) {
      if (state.crashed) {
        stageBanner.textContent = `💥 Impact at v = ${formatSI(state.impactSpeed, unitV, 2)} — Press Reset or drag satellite`;
        stageBanner.hidden = false;
      } else if (params.mode === 'escape' && aNow.E >= 0 && aNow.r > 4 * state.R) {
        stageBanner.textContent = `🚀 Escaped! (v ≥ v_esc, total energy E ≥ 0)`;
        stageBanner.hidden = false;
      } else if (params.mode === 'hohmann' && state.hohmannBurn2Done) {
        stageBanner.textContent = `🛰 Hohmann Transfer Complete! (Δv₁ + Δv₂ = ${formatSI(Math.abs(state.hohmannDv1) + Math.abs(state.hohmannDv2), unitV, 2)})`;
        stageBanner.hidden = false;
      } else {
        stageBanner.hidden = true;
      }
    }

    renderFormulas(aNow);
    drawSpecialGraph(aNow);
  }

  function resetAndSync() {
    resetState(state, params);
    clearGraphs();
    sampleGraphs();
    updateUI();
    evalPrediction();
    syncURLState(params, paramSchema);
  }

  // ---- 2D Canvas Rendering ----
  function computeViewport(width, height) {
    const a0 = state.analytic0;
    let maxExtent = 3.5 * state.R;
    if (params.mode === 'escape') {
      maxExtent = Math.max(4 * state.R, Math.hypot(state.y[0], state.y[1]) * 1.35, state.maxRReached * 1.2);
    } else if (params.mode === 'hohmann') {
      maxExtent = Math.max(state.hohmannR1, state.hohmannR2) * 1.28;
    } else if (a0 && Number.isFinite(a0.ra) && a0.ra < 80 * state.R) {
      maxExtent = Math.max(2.5 * state.R, a0.ra * 1.25);
    } else {
      maxExtent = Math.max(4 * state.R, Math.hypot(state.y[0], state.y[1]) * 1.6);
    }

    const halfMin = Math.min(width, height) * 0.44;
    const scale = (halfMin / maxExtent) * state.zoomMultiplier;
    const cx = width * 0.5 - (params.followSat ? state.y[0] * scale : state.camX * scale);
    const cy = height * 0.5 + (params.followSat ? state.y[1] * scale : state.camY * scale);
    lastViewScale = scale;
    lastViewCenter = { x: cx, y: cy };
    return { scale, cx, cy };
  }

  function worldToScreen(wx, wy, vp) {
    return { x: vp.cx + wx * vp.scale, y: vp.cy - wy * vp.scale };
  }

  function screenToWorld(sx, sy) {
    return {
      x: (sx - lastViewCenter.x) / (lastViewScale || 1),
      y: -(sy - lastViewCenter.y) / (lastViewScale || 1)
    };
  }

  function draw() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Deep space background
    const bgGrad = ctx.createRadialGradient(w * 0.5, h * 0.5, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.75);
    bgGrad.addColorStop(0, '#0f172a');
    bgGrad.addColorStop(1, '#020617');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Starfield
    stars.forEach((st) => {
      ctx.fillStyle = `rgba(226, 232, 240, ${st.a})`;
      ctx.beginPath();
      ctx.arc(st.x * w, st.y * h, st.r, 0, Math.PI * 2);
      ctx.fill();
    });

    const vp = computeViewport(w, h);
    const body = getBodyConfig(params);
    const origin = worldToScreen(0, 0, vp);
    const satPos = worldToScreen(state.y[0], state.y[1], vp);
    const aNow = computeAnalytic(state.y[0], state.y[1], state.y[2], state.y[3], state.mu, state.R);
    const planetPxR = Math.max(10, state.R * vp.scale);
    const bounds = { width: w, height: h, pad: 8 };
    labeler.beginFrame({
      bounds,
      obstacles: [{ kind: 'circle', cx: origin.x, cy: origin.y, r: planetPxR, margin: 6 }],
      projector: document.documentElement.getAttribute('data-projector') === 'true',
      debug: isDebugLabels()
    });

    // Hohmann reference orbits
    if (params.mode === 'hohmann') {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, state.hohmannR1 * vp.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.55)';
      ctx.beginPath();
      ctx.arc(origin.x, origin.y, state.hohmannR2 * vp.scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Escape height markers
    if (params.mode === 'escape') {
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.fillStyle = 'rgba(148, 163, 184, 0.75)';
      ctx.font = '11px system-ui, sans-serif';
      [2, 5, 10, 20].forEach((mult) => {
        const py = vp.cy - mult * state.R * vp.scale;
        if (py > 24 && py < origin.y - planetPxR - 10) {
          ctx.beginPath();
          ctx.moveTo(origin.x - 16, py);
          ctx.lineTo(origin.x + 16, py);
          ctx.stroke();
          ctx.fillText(`${mult} R`, origin.x + 20, py + 4);
        }
      });
      ctx.restore();
    }

    // Kepler equal-area wedges
    if (params.mode === 'kepler' && params.sweepAreas) {
      const wedgeColors = ['rgba(56, 189, 248, 0.18)', 'rgba(16, 185, 129, 0.18)'];
      state.wedges.forEach((wd, idx) => {
        if (wd.points.length < 2) return;
        ctx.fillStyle = wedgeColors[idx % 2];
        ctx.beginPath();
        ctx.moveTo(origin.x, origin.y);
        wd.points.forEach((pt) => {
          const sp = worldToScreen(pt.x, pt.y, vp);
          ctx.lineTo(sp.x, sp.y);
        });
        ctx.closePath();
        ctx.fill();
      });
    }

    // Compare Ghost orbit
    if (compareEnabled && ghostTrail.length > 1) {
      ctx.save();
      ctx.strokeStyle = ORBIT_COLORS.ghost;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ghostTrail.forEach((pt, i) => {
        const sp = worldToScreen(pt.x, pt.y, vp);
        if (i === 0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y);
      });
      ctx.stroke();
      ctx.restore();
    }

    // Predicted conic overlay
    if (params.showPredicted && params.mode !== 'escape') {
      const predPts = sampleConicPoints(aNow, 180);
      if (predPts.length > 1) {
        ctx.save();
        ctx.strokeStyle = ORBIT_COLORS.predicted;
        ctx.setLineDash([5, 5]);
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        predPts.forEach((pt, i) => {
          const sp = worldToScreen(pt.x, pt.y, vp);
          if (i === 0) ctx.moveTo(sp.x, sp.y); else ctx.lineTo(sp.x, sp.y);
        });
        ctx.stroke();
        ctx.restore();
      }
    }

    // Kepler Foci, Perihelion, Aphelion markers
    if (params.mode === 'kepler' && Number.isFinite(aNow.a) && aNow.e > 0.01) {
      const wArg = aNow.argPeriapsis;
      const cDist = aNow.a * aNow.e;
      const f2World = { x: -2 * cDist * Math.cos(wArg), y: -2 * cDist * Math.sin(wArg) };
      const f2 = worldToScreen(f2World.x, f2World.y, vp);
      ctx.save();
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(f2.x, f2.y, 4, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '11px system-ui, sans-serif';
      ctx.fillText('F₂', f2.x + 7, f2.y + 4);

      const pWorld = { x: aNow.rp * Math.cos(wArg), y: aNow.rp * Math.sin(wArg) };
      const aWorld = { x: -aNow.ra * Math.cos(wArg), y: -aNow.ra * Math.sin(wArg) };
      const pScr = worldToScreen(pWorld.x, pWorld.y, vp);
      const aScr = worldToScreen(aWorld.x, aWorld.y, vp);
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath(); ctx.arc(pScr.x, pScr.y, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillText('P', pScr.x + 6, pScr.y - 4);
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath(); ctx.arc(aScr.x, aScr.y, 3.5, 0, Math.PI * 2); ctx.fill();
      ctx.fillText('A', aScr.x + 6, aScr.y - 4);
      ctx.restore();
    }

    // Trail (speed-colored in Kepler mode)
    if (params.showTrail && state.trailCount > 1) {
      const start = (state.trailHead - state.trailCount + MAX_TRAIL) % MAX_TRAIL;
      ctx.lineWidth = 2.2;
      for (let i = 1; i < state.trailCount; i++) {
        const i0 = (start + i - 1) % MAX_TRAIL;
        const i1 = (start + i) % MAX_TRAIL;
        const p0 = worldToScreen(state.trailX[i0], state.trailY[i0], vp);
        const p1 = worldToScreen(state.trailX[i1], state.trailY[i1], vp);
        const alpha = 0.15 + 0.85 * (i / state.trailCount);
        if (params.mode === 'kepler') {
          const vNorm = Math.min(1, state.trailV[i1] / (aNow.vEsc || 1));
          const hue = Math.round(210 - vNorm * 185);
          ctx.strokeStyle = `hsla(${hue}, 90%, 60%, ${alpha.toFixed(2)})`;
        } else {
          ctx.strokeStyle = `rgba(56, 189, 248, ${alpha.toFixed(2)})`;
        }
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.stroke();
      }
    }

    // Central Body (realistic shaded sphere + atmosphere + surface detail)
    drawRealisticBody(ctx, origin.x, origin.y, planetPxR, params.bodyPreset, body);

    // Position vector r
    if (params.showVecRadius) {
      drawVector(ctx, {
        x: origin.x, y: origin.y, dx: satPos.x - origin.x, dy: satPos.y - origin.y,
        color: ORBIT_COLORS.radius, shortLabel: 'r', labelKey: 'r', dashed: true, labeler, bounds, lineWidth: 1.6
      });
    }

    // Gravity Force F and Acceleration a (inward toward origin)
    const rLen = Math.hypot(origin.x - satPos.x, origin.y - satPos.y) || 1;
    const ux = (origin.x - satPos.x) / rLen;
    const uy = (origin.y - satPos.y) / rLen;
    const aMag = state.mu / (aNow.r * aNow.r);
    const fMag = params.satMass * aMag;
    const fRef = params.satMass * (state.mu / (state.R * state.R));
    const fPx = scaleVectorLength(fMag, 72 / (fRef || 1), 22, 110);

    if (params.showVecForce) {
      drawVector(ctx, {
        x: satPos.x, y: satPos.y,
        dx: ux * fPx, dy: uy * fPx,
        color: ORBIT_COLORS.force, shortLabel: 'F', labelKey: 'F', labeler, bounds
      });
    }
    if (params.showVecAccel) {
      const aPx = scaleVectorLength(aMag, 64 / ((state.mu / (state.R * state.R)) || 1), 20, 96);
      drawVector(ctx, {
        x: satPos.x, y: satPos.y,
        dx: ux * aPx, dy: uy * aPx,
        color: ORBIT_COLORS.accel, shortLabel: 'a', labelKey: 'a', labeler, bounds
      });
    }

    // Velocity vector v (and draggable tip handle)
    const vRef = Math.sqrt(state.mu / state.R);
    const vPx = scaleVectorLength(aNow.v, 72 / (vRef || 1), 22, 120);
    const vScreenDx = aNow.v > 1e-12 ? (state.y[2] / aNow.v) * vPx : 0;
    const vScreenDy = aNow.v > 1e-12 ? -(state.y[3] / aNow.v) * vPx : 0;
    if (params.showVecVel && aNow.v > 1e-12) {
      drawVector(ctx, {
        x: satPos.x, y: satPos.y,
        dx: vScreenDx, dy: vScreenDy,
        color: ORBIT_COLORS.velocity, shortLabel: 'v', labelKey: 'v', labeler, bounds
      });
      if (params.mode === 'sandbox' && !playing) {
        ctx.fillStyle = ORBIT_COLORS.velocity;
        ctx.beginPath();
        ctx.arc(satPos.x + vScreenDx, satPos.y + vScreenDy, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Orbiting Object (Rocket / Spacecraft / Comet / Crash marker)
    const flameOn = state.hohmannFlameTimer > 0 || (params.mode === 'escape' && playing && aNow.v > 1e-6 && (state.y[0] * state.y[2] + state.y[1] * state.y[3]) > 0);
    drawOrbitingObject(ctx, satPos.x, satPos.y, origin.x, origin.y, state.y[2], state.y[3], params.mode, params.bodyPreset, params.keplerE, state.crashed, flameOn);

    // Scale Bar (bottom-left)
    const barPx = 80;
    const barWorld = barPx / (vp.scale || 1);
    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.7)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(16, h - 18); ctx.lineTo(16 + barPx, h - 18);
    ctx.moveTo(16, h - 22); ctx.lineTo(16, h - 14);
    ctx.moveTo(16 + barPx, h - 22); ctx.lineTo(16 + barPx, h - 14);
    ctx.stroke();
    ctx.fillStyle = 'rgba(226, 232, 240, 0.85)';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(formatSI(barWorld, state.isClassroom ? 'R' : 'm', 2), 16, h - 26);
    ctx.restore();

    labeler.endFrame(ctx);

    // Sync 3D view if active
    if (params.show3D && orbits3D) {
      const predPts3 = params.showPredicted ? sampleConicPoints(aNow, 160) : [];
      orbits3D.update({
        R: state.R,
        bodyId: params.bodyPreset,
        bodyColor: body.color,
        mode: params.mode,
        simTime: state.t,
        isClassroom: state.isClassroom,
        x: state.y[0],
        y: state.y[1],
        vx: state.y[2],
        vy: state.y[3],
        speed: aNow.v,
        tiltDeg: params.tiltDeg,
        trailX: state.trailX,
        trailY: state.trailY,
        trailHead: state.trailHead,
        trailCount: state.trailCount,
        analytic: aNow,
        predPts: predPts3,
        showVel: params.showVecVel,
        showForce: params.showVecForce,
        showWedges: params.sweepAreas && params.mode === 'kepler',
        showSunArrow: params.showSunArrow
      });
    }
  }

  // ---- Interactive Canvas Dragging & Zoom ----
  function getCanvasPos(ev) {
    const rect = canvas.getBoundingClientRect();
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    const pos = getCanvasPos(ev);
    dragLastClient = { x: ev.clientX, y: ev.clientY };
    const satScr = worldToScreen(state.y[0], state.y[1], { scale: lastViewScale, cx: lastViewCenter.x, cy: lastViewCenter.y });
    const aNow = computeAnalytic(state.y[0], state.y[1], state.y[2], state.y[3], state.mu, state.R);
    const vRef = Math.sqrt(state.mu / state.R);
    const vPx = scaleVectorLength(aNow.v, vRef, 72, 22, 120);
    const tipX = satScr.x + (aNow.v > 1e-12 ? (state.y[2] / aNow.v) * vPx : 0);
    const tipY = satScr.y - (aNow.v > 1e-12 ? (state.y[3] / aNow.v) * vPx : 0);

    if (params.mode === 'sandbox' && !playing && Math.hypot(pos.x - tipX, pos.y - tipY) < 20) {
      dragMode = 'vel';
      canvas.setPointerCapture(ev.pointerId);
    } else if (params.mode === 'sandbox' && !playing && Math.hypot(pos.x - satScr.x, pos.y - satScr.y) < 22) {
      dragMode = 'sat';
      canvas.setPointerCapture(ev.pointerId);
    } else {
      dragMode = 'pan';
      canvas.setPointerCapture(ev.pointerId);
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!dragMode) return;
    const pos = getCanvasPos(ev);
    if (dragMode === 'pan') {
      const dx = ev.clientX - dragLastClient.x;
      const dy = ev.clientY - dragLastClient.y;
      dragLastClient = { x: ev.clientX, y: ev.clientY };
      state.camX -= dx / (lastViewScale || 1);
      state.camY += dy / (lastViewScale || 1);
      return;
    }

    if (dragMode === 'sat') {
      const wPt = screenToWorld(pos.x, pos.y);
      const r = Math.max(1.02 * state.R, Math.hypot(wPt.x, wPt.y));
      const th = Math.atan2(wPt.y, wPt.x);
      state.y[0] = r * Math.cos(th);
      state.y[1] = r * Math.sin(th);
      // Preserve speed ratio & launch angle relative to new radial direction
      const vEsc = Math.sqrt((2 * state.mu) / r);
      const vMag = params.speedRatio * vEsc;
      const ang = (params.launchAngleDeg * Math.PI) / 180;
      const radX = Math.cos(th), radY = Math.sin(th);
      const tanX = -Math.sin(th), tanY = Math.cos(th);
      state.y[2] = vMag * (Math.sin(ang) * radX + Math.cos(ang) * tanX);
      state.y[3] = vMag * (Math.sin(ang) * radY + Math.cos(ang) * tanY);
      params.altR = Math.max(0.02, Math.min(20, r / state.R - 1));
      controlHandles.alt?.setValue(params.altR, false);
      state.analytic0 = computeAnalytic(state.y[0], state.y[1], state.y[2], state.y[3], state.mu, state.R);
      state.E0 = state.analytic0.E;
      state.h0 = state.analytic0.h;
      updateUI();
    } else if (dragMode === 'vel') {
      const satScr = worldToScreen(state.y[0], state.y[1], { scale: lastViewScale, cx: lastViewCenter.x, cy: lastViewCenter.y });
      const dx = pos.x - satScr.x;
      const dy = -(pos.y - satScr.y); // world +Y is up
      const pxDist = Math.hypot(dx, dy);
      const r = Math.hypot(state.y[0], state.y[1]);
      const vEsc = Math.sqrt((2 * state.mu) / r);
      const newRatio = Math.max(0, Math.min(2.0, (pxDist / 100) * 1.2));
      const vMag = newRatio * vEsc;
      const vTheta = Math.atan2(dy, dx);
      state.y[2] = vMag * Math.cos(vTheta);
      state.y[3] = vMag * Math.sin(vTheta);
      // Angle relative to tangential
      const posTheta = Math.atan2(state.y[1], state.y[0]);
      const radX = Math.cos(posTheta), radY = Math.sin(posTheta);
      const tanX = -Math.sin(posTheta), tanY = Math.cos(posTheta);
      const vRad = state.y[2] * radX + state.y[3] * radY;
      const vTan = state.y[2] * tanX + state.y[3] * tanY;
      params.speedRatio = newRatio;
      params.launchAngleDeg = Math.max(-90, Math.min(90, (Math.atan2(vRad, Math.max(1e-9, vTan)) * 180) / Math.PI));
      controlHandles.speedRatio?.setValue(params.speedRatio, false);
      controlHandles.angle?.setValue(params.launchAngleDeg, false);
      state.analytic0 = computeAnalytic(state.y[0], state.y[1], state.y[2], state.y[3], state.mu, state.R);
      state.E0 = state.analytic0.E;
      state.h0 = state.analytic0.h;
      updateUI();
    }
  });

  canvas.addEventListener('pointerup', () => { dragMode = null; });
  canvas.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const factor = ev.deltaY < 0 ? 1.12 : 0.89;
    state.zoomMultiplier = Math.max(0.1, Math.min(20, state.zoomMultiplier * factor));
  }, { passive: false });

  // ---- Main Loop ----
  modeTabs.forEach((b) => {
    const active = b.dataset.mode === params.mode;
    b.classList.toggle('is-active', active);
    b.setAttribute('aria-selected', String(active));
  });
  const initKeplerCard = document.getElementById('kepler-extra-card');
  if (initKeplerCard) {
    initKeplerCard.hidden = params.mode !== 'kepler';
    initKeplerCard.classList.toggle('hidden', params.mode !== 'kepler');
  }
  updateFollowBtn();
  if (btnSunArrow) {
    btnSunArrow.setAttribute('aria-pressed', String(params.showSunArrow));
    btnSunArrow.textContent = params.showSunArrow ? 'Sun Arrow: On' : 'Sun Arrow: Off';
  }
  buildControls();
  updateWarpUI();
  updatePlayBtn();
  resetAndSync();
  sync3DToggle();

  let graphAccum = 0;
  let lastFrameTs = 0;
  function rafLoop(ts) {
    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastFrameTs) * 0.001));
    lastFrameTs = ts;
    if (playing && !state.crashed) {
      const warp = Math.pow(10, params.warpExp);
      stepOrbit(state, params, dt * warp, dt);
      graphAccum += dt;
      if (graphAccum >= 0.05) {
        graphAccum = 0;
        sampleGraphs();
      }
      if (state.crashed) {
        playing = false;
        updatePlayBtn();
      }
      updateUI();
    }
    draw();
    requestAnimationFrame(rafLoop);
  }
  requestAnimationFrame(rafLoop);
}

/**
 * Draw a realistic shaded central body (Earth with continents/clouds/atmosphere, Moon craters, Mars, Jupiter, Sun).
 */
function drawRealisticBody(ctx, cx, cy, r, bodyId, body) {
  ctx.save();

  // Outer atmosphere limb glow
  const atmoGrad = ctx.createRadialGradient(cx, cy, r * 0.88, cx, cy, r * 1.42);
  atmoGrad.addColorStop(0, body.atmo);
  atmoGrad.addColorStop(0.55, body.atmo.replace(/[\d.]+\)$/, '0.12)'));
  atmoGrad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = atmoGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, r * 1.42, 0, Math.PI * 2);
  ctx.fill();

  // Clip surface details inside planet disc
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();

  if (bodyId === 'earth') {
    // Deep ocean gradient
    const oceanGrad = ctx.createRadialGradient(cx - r * 0.35, cy - r * 0.32, r * 0.08, cx, cy, r * 1.05);
    oceanGrad.addColorStop(0, '#38bdf8');
    oceanGrad.addColorStop(0.38, '#1d4ed8');
    oceanGrad.addColorStop(0.82, '#0f296b');
    oceanGrad.addColorStop(1, '#040b1e');
    ctx.fillStyle = oceanGrad;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    // Continents (smooth organic landmasses with subtle coastal shading)
    const landClusters = [
      // North & Central America
      [[-0.48, -0.42, 0.16], [-0.34, -0.36, 0.17], [-0.38, -0.22, 0.13], [-0.28, -0.14, 0.08]],
      // South America
      [[-0.22, 0.02, 0.11], [-0.17, 0.16, 0.12], [-0.21, 0.30, 0.09], [-0.24, 0.42, 0.05]],
      // Europe & Africa
      [[0.18, -0.40, 0.13], [0.34, -0.38, 0.15], [0.24, -0.16, 0.14], [0.36, -0.05, 0.14], [0.28, 0.14, 0.13], [0.24, 0.30, 0.09]],
      // Asia & Australia
      [[0.50, -0.32, 0.18], [0.64, -0.20, 0.15], [0.56, 0.28, 0.12], [0.66, 0.32, 0.09]]
    ];
    landClusters.forEach((cluster) => {
      // Soft coastal shelf
      ctx.fillStyle = 'rgba(20, 184, 166, 0.35)';
      ctx.beginPath();
      cluster.forEach(([px, py, pr]) => {
        ctx.moveTo(cx + px * r + pr * r * 1.15, cy + py * r);
        ctx.arc(cx + px * r, cy + py * r, pr * r * 1.15, 0, Math.PI * 2);
      });
      ctx.fill();

      // Lush landmass
      ctx.fillStyle = 'rgba(34, 197, 94, 0.82)';
      ctx.beginPath();
      cluster.forEach(([px, py, pr]) => {
        ctx.moveTo(cx + px * r + pr * r, cy + py * r);
        ctx.arc(cx + px * r, cy + py * r, pr * r, 0, Math.PI * 2);
      });
      ctx.fill();
    });

    // Desert / arid interior tint (Sahara & Outback)
    ctx.fillStyle = 'rgba(234, 179, 8, 0.38)';
    ctx.beginPath();
    ctx.ellipse(cx + r * 0.28, cy - r * 0.14, r * 0.15, r * 0.08, 0.15, 0, Math.PI * 2);
    ctx.ellipse(cx + r * 0.61, cy + r * 0.30, r * 0.08, r * 0.05, 0, 0, Math.PI * 2);
    ctx.fill();

    // Polar ice caps (softly blended)
    const northCap = ctx.createLinearGradient(cx, cy - r, cx, cy - r * 0.72);
    northCap.addColorStop(0, 'rgba(248, 250, 252, 0.95)');
    northCap.addColorStop(1, 'rgba(248, 250, 252, 0)');
    ctx.fillStyle = northCap;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 0.3);

    const southCap = ctx.createLinearGradient(cx, cy + r, cx, cy + r * 0.72);
    southCap.addColorStop(0, 'rgba(248, 250, 252, 0.95)');
    southCap.addColorStop(1, 'rgba(248, 250, 252, 0)');
    ctx.fillStyle = southCap;
    ctx.fillRect(cx - r, cy + r * 0.7, r * 2, r * 0.3);

    // Soft swirling cloud bands
    [
      [-0.22, -0.28, 0.44, 0.07, -0.2],
      [0.14, 0.12, 0.48, 0.06, 0.15],
      [-0.06, 0.44, 0.36, 0.05, -0.08],
      [0.24, -0.52, 0.30, 0.045, 0.12]
    ].forEach(([dx, dy, rx, ry, rot]) => {
      const cGrad = ctx.createRadialGradient(cx + dx * r, cy + dy * r, 0, cx + dx * r, cy + dy * r, rx * r);
      cGrad.addColorStop(0, 'rgba(255, 255, 255, 0.38)');
      cGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = cGrad;
      ctx.beginPath();
      ctx.ellipse(cx + dx * r, cy + dy * r, rx * r, ry * r, rot, 0, Math.PI * 2);
      ctx.fill();
    });

    // Day/night terminator shadow + Fresnel blue rim
    const termGrad = ctx.createRadialGradient(cx - r * 0.42, cy - r * 0.38, r * 0.25, cx + r * 0.15, cy + r * 0.15, r * 1.15);
    termGrad.addColorStop(0, 'rgba(255,255,255,0.12)');
    termGrad.addColorStop(0.58, 'rgba(0,0,0,0)');
    termGrad.addColorStop(1, 'rgba(2, 6, 23, 0.72)');
    ctx.fillStyle = termGrad;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    ctx.strokeStyle = 'rgba(125, 211, 252, 0.55)';
    ctx.lineWidth = Math.max(1.5, r * 0.04);
    ctx.beginPath();
    ctx.arc(cx, cy, r - 0.5, 0, Math.PI * 2);
    ctx.stroke();
  } else {
    // Moon / Mars / Jupiter / Sun / Custom shaded sphere
    const sphereGrad = ctx.createRadialGradient(cx - r * 0.32, cy - r * 0.32, r * 0.08, cx, cy, r);
    sphereGrad.addColorStop(0, bodyId === 'sun' ? '#fef9c3' : '#f8fafc');
    sphereGrad.addColorStop(0.3, body.color);
    sphereGrad.addColorStop(1, bodyId === 'sun' ? '#b45309' : '#0f172a');
    ctx.fillStyle = sphereGrad;
    ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

    if (bodyId === 'moon') {
      ctx.fillStyle = 'rgba(71, 85, 105, 0.35)';
      [[-0.3, -0.2, 0.16], [0.25, -0.32, 0.12], [0.18, 0.28, 0.2], [-0.36, 0.3, 0.1], [0.45, 0.02, 0.11]].forEach(([dx, dy, cr]) => {
        ctx.beginPath();
        ctx.arc(cx + dx * r, cy + dy * r, cr * r, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (bodyId === 'mars') {
      ctx.fillStyle = 'rgba(124, 45, 18, 0.38)';
      ctx.beginPath();
      ctx.ellipse(cx + r * 0.15, cy - r * 0.05, r * 0.32, r * 0.18, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(248, 250, 252, 0.78)';
      ctx.beginPath();
      ctx.ellipse(cx, cy - r * 0.92, r * 0.42, r * 0.12, 0, 0, Math.PI * 2);
      ctx.fill();
    } else if (bodyId === 'jupiter') {
      [-0.55, -0.25, 0.08, 0.38].forEach((by, idx) => {
        ctx.fillStyle = idx % 2 === 0 ? 'rgba(180, 83, 9, 0.38)' : 'rgba(254, 243, 199, 0.32)';
        ctx.fillRect(cx - r, cy + by * r, r * 2, r * 0.16);
      });
      ctx.fillStyle = 'rgba(220, 38, 38, 0.55)';
      ctx.beginPath();
      ctx.ellipse(cx + r * 0.24, cy + r * 0.22, r * 0.18, r * 0.1, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Draw mode-appropriate orbiting object:
 *  - Escape mode: Launch Rocket with fins & exhaust plume
 *  - Kepler mode: Shaded Planet or Comet with anti-solar tail
 *  - Sandbox / Hohmann: Spacecraft / Rocket with solar panels & thruster flame
 */
function drawOrbitingObject(ctx, sx, sy, ox, oy, vx, vy, mode, bodyId, keplerE, isCrashed, flameOn) {
  if (isCrashed) {
    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(sx - 8, sy - 8); ctx.lineTo(sx + 8, sy + 8);
    ctx.moveTo(sx + 8, sy - 8); ctx.lineTo(sx - 8, sy + 8);
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.save();
  ctx.translate(sx, sy);

  if (mode === 'kepler') {
    // Comet with anti-solar tail for eccentric/Sun orbits, or shaded planet
    const dx = sx - ox;
    const dy = sy - oy;
    const dist = Math.hypot(dx, dy) || 1;
    if (bodyId === 'sun' || keplerE >= 0.35) {
      const tailAng = Math.atan2(dy, dx);
      ctx.save();
      ctx.rotate(tailAng);
      const tailGrad = ctx.createLinearGradient(0, 0, 34, 0);
      tailGrad.addColorStop(0, 'rgba(125, 211, 252, 0.78)');
      tailGrad.addColorStop(1, 'rgba(125, 211, 252, 0)');
      ctx.fillStyle = tailGrad;
      ctx.beginPath();
      ctx.moveTo(0, -4.5);
      ctx.lineTo(34, -10);
      ctx.lineTo(34, 10);
      ctx.lineTo(0, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    const pGrad = ctx.createRadialGradient(-2, -2, 1, 0, 0, 7);
    pGrad.addColorStop(0, '#f8fafc');
    pGrad.addColorStop(0.5, '#38bdf8');
    pGrad.addColorStop(1, '#0284c7');
    ctx.fillStyle = pGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }

  // Rocket / Spacecraft oriented along velocity vector (screen space: +vx, -vy)
  const spd = Math.hypot(vx, vy);
  const heading = spd > 1e-9 ? Math.atan2(-vy, vx) : -Math.PI * 0.5;
  ctx.rotate(heading);

  // Exhaust flame when burning or ascending in Escape mode
  if (flameOn) {
    const fGrad = ctx.createLinearGradient(-8, 0, -28, 0);
    fGrad.addColorStop(0, '#fef08a');
    fGrad.addColorStop(0.4, '#f97316');
    fGrad.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = fGrad;
    ctx.beginPath();
    ctx.moveTo(-7, -3.5);
    ctx.lineTo(-27, 0);
    ctx.lineTo(-7, 3.5);
    ctx.closePath();
    ctx.fill();
  }

  if (mode === 'escape') {
    // Sleek Launch Rocket
    // Tail fins
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(-6, -3); ctx.lineTo(-10, -7.5); ctx.lineTo(-2, -3);
    ctx.moveTo(-6, 3);  ctx.lineTo(-10, 7.5);  ctx.lineTo(-2, 3);
    ctx.fill();

    // Fuselage
    ctx.fillStyle = '#f8fafc';
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-7, -3.2, 12, 6.4, 1.5);
    ctx.fill();
    ctx.stroke();

    // Nose cone
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(5, -3.2);
    ctx.lineTo(12, 0);
    ctx.lineTo(5, 3.2);
    ctx.closePath();
    ctx.fill();

    // Porthole window
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(1, 0, 1.5, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Orbital Spacecraft / Satellite (Sandbox & Hohmann)
    // Solar panel wings
    ctx.fillStyle = '#1d4ed8';
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 0.9;
    ctx.fillRect(-2.5, -13, 5, 8.5);
    ctx.strokeRect(-2.5, -13, 5, 8.5);
    ctx.fillRect(-2.5, 4.5, 5, 8.5);
    ctx.strokeRect(-2.5, 4.5, 5, 8.5);

    // Metallic spacecraft bus + nose
    ctx.fillStyle = '#e2e8f0';
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(-6, -3.5, 10, 7, 1.5);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#f59e0b';
    ctx.beginPath();
    ctx.moveTo(4, -3);
    ctx.lineTo(9.5, 0);
    ctx.lineTo(4, 3);
    ctx.closePath();
    ctx.fill();
  }

  ctx.restore();
}

if (typeof document !== 'undefined' && document.getElementById('sim-canvas')) {
  initOrbitsApp();
}
