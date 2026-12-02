/**
 * vertical-circle.js — Vertical Circular Motion Physics Engine, Visual Renderer & Controller
 *
 * Modes:
 *   1. string — Mass on an inextensible string (u_min = sqrt(5gR), goes slack if T -> 0)
 *   2. rod    — Mass on a rigid massless rod (u_min = sqrt(4gR), pushes & pulls, never leaves)
 *   3. track  — Bead/block inside a smooth circular loop track (N -> 0 leaves into projectile)
 *   4. bucket — Swinging Bucket of Water (with Car-on-Convex-Bridge variant/preset)
 *
 * Angle convention (String/Rod/Track/Bucket):
 *   theta = 0 at the bottom (0, -R), increasing counterclockwise:
 *     x = R sin(theta), y = -R cos(theta)
 *     T / N = m R omega^2 + m g cos(theta)
 *   Exact RK4 (dt = 1/240 s) + bisection interpolation at T = 0 -> smooth projectile transition.
 */

import { DEFAULT_FIXED_DT, createRK4Workspace, rk4Step, createFixedStepper } from '../../../../shared/js/integrator.js';
import { createSimLoop } from '../../../../shared/js/simLoop.js';
import { createLiveGraph } from '../../../../shared/js/graph.js';
import { scaleVectorLength, drawVector, createVectorLabeler, isDebugLabels } from '../../../../shared/js/vectors.js';
import { createSliderInput, createToggle, createSelect } from '../../../../shared/js/controls.js';
import { decodeStateFromURL, syncURLState, copyShareURL } from '../../../../shared/js/urlState.js';
import { initProjectorMode } from '../../../../shared/js/projector.js';
import { captureCanvasPNG, createCanvasRecorder } from '../../../../shared/js/recorder.js';
import { initSmartboardInk } from '../../../../shared/js/smartboard.js';
import { formatNumber, formatWithUnit, formatSigned, formatTime } from '../../../../shared/js/format.js';
import {
  drawLabBackdrop,
  drawBrushedMetalRect,
  drawBraidedRope,
  drawSphere3D,
  createParticleSystem
} from '../../../../shared/js/labStudio.js';

export const VC_COLORS = {
  weight: '#dc2626',   // Red
  tension: '#2563eb',  // Blue
  velocity: '#0d9488', // Teal
  accel: '#ea580c',    // Orange
  net: '#7c3aed',      // Purple
  comp: '#64748b',     // Slate component
  projTrail: '#ea580c' // Projectile phase trail
};

export const GRAVITY_PRESETS = [
  { id: 'earth', label: 'Earth (9.80 m/s²)', g: 9.8 },
  { id: 'moon', label: 'Moon (1.62 m/s²)', g: 1.62 },
  { id: 'mars', label: 'Mars (3.72 m/s²)', g: 3.72 },
  { id: 'jupiter', label: 'Jupiter (24.79 m/s²)', g: 24.79 },
  { id: 'custom', label: 'Custom g', g: null }
];

export function defineParams() {
  return {
    mode: { type: 'string', default: 'string' }, // 'string' | 'rod' | 'track' | 'bucket'
    bucketStyle: { type: 'string', default: 'bucket' }, // 'bucket' | 'bridge'
    m: { type: 'number', min: 0.1, max: 10, step: 0.1, default: 1.0, precision: 2 },
    R: { type: 'number', min: 0.2, max: 3.0, step: 0.05, default: 1.2, precision: 2 },
    g: { type: 'number', min: 0.5, max: 30, step: 0.01, default: 9.8, precision: 2 },
    u: { type: 'number', min: 0, max: 30, step: 0.1, default: 7.8, precision: 2 },
    theta0: { type: 'number', min: -180, max: 180, step: 1, default: 0, precision: 1 },
    dragEnabled: { type: 'boolean', default: false },
    dragC: { type: 'number', min: 0, max: 1.5, step: 0.02, default: 0.12, precision: 2 },
    showWeight: { type: 'boolean', default: true },
    showTension: { type: 'boolean', default: true },
    showVelocity: { type: 'boolean', default: true },
    showWeightComps: { type: 'boolean', default: false },
    showNetForce: { type: 'boolean', default: false },
    showAccel: { type: 'boolean', default: false },
    showLabels: { type: 'boolean', default: true }
  };
}

export const presets = [
  {
    id: 'just-complete',
    label: 'Just completes the circle (u = √(5gR))',
    params: { mode: 'string', bucketStyle: 'bucket', m: 1.0, R: 1.0, g: 9.8, u: 7.0, theta0: 0, dragEnabled: false }
  },
  {
    id: 'pendulum-osc',
    label: 'Oscillates like a pendulum',
    params: { mode: 'string', bucketStyle: 'bucket', m: 1.0, R: 1.2, g: 9.8, u: 3.8, theta0: 0, dragEnabled: false }
  },
  {
    id: 'leaves-angle',
    label: 'Leaves the circle at an angle',
    params: { mode: 'string', bucketStyle: 'bucket', m: 1.0, R: 1.0, g: 9.8, u: 5.8, theta0: 0, dragEnabled: false }
  },
  {
    id: 'rod-top',
    label: 'Rod just reaches the top (u = √(4gR))',
    params: { mode: 'rod', bucketStyle: 'bucket', m: 1.0, R: 1.0, g: 9.8, u: 6.26, theta0: 0, dragEnabled: false }
  },
  {
    id: 'moon-vs-earth',
    label: 'Moon gravity loop (g = 1.62 m/s²)',
    params: { mode: 'string', bucketStyle: 'bucket', m: 1.0, R: 1.2, g: 1.62, u: 3.2, theta0: 0, dragEnabled: false }
  },
  {
    id: 'fast-loop',
    label: 'Fast loop, large bottom tension',
    params: { mode: 'track', bucketStyle: 'bucket', m: 2.0, R: 1.0, g: 9.8, u: 11.0, theta0: 0, dragEnabled: false }
  },
  {
    id: 'bucket-safe',
    label: 'Bucket of water (safe spin)',
    params: { mode: 'bucket', bucketStyle: 'bucket', m: 1.5, R: 1.0, g: 9.8, u: 7.8, theta0: 0, dragEnabled: false }
  },
  {
    id: 'car-bridge',
    label: 'Car on a convex bridge (lifts off)',
    params: { mode: 'bucket', bucketStyle: 'bridge', m: 1.5, R: 1.8, g: 9.8, u: 4.5, theta0: -45, dragEnabled: false }
  }
];

function isBridge(params) {
  return params.mode === 'bucket' && params.bucketStyle === 'bridge';
}

function isRod(params) {
  return params.mode === 'rod';
}

export function normDeg360(deg) {
  const x = deg % 360;
  return x < 0 ? x + 360 : x;
}

/**
 * Analytic closed-form values from energy conservation (zero drag).
 */
export function computeAnalytic(params) {
  const { m, R, g, u } = params;

  if (isBridge(params)) {
    // Convex bridge: crest at phi = 0 (angle measured from vertical top)
    // Lift-off occurs if v^2 >= g R cos(phi), where energy gives v^2 = u_crest^2 + 2gR(1 - cos(phi))
    // Since starting at crest with speed u (or at theta0): N_crest = m g - m u^2 / R
    const vCrit = Math.sqrt(g * R);
    const nCrest = m * g - (m * u * u) / R;
    const leaves = u >= vCrit;
    const cosPhiLeave = leaves
      ? Math.min(1, Math.max(0, (2 * g * R + (u * u - 2 * g * R * (1 - Math.cos((params.theta0 * Math.PI) / 180)))) / (3 * g * R)))
      : 1;
    const leaveDeg = leaves ? (Math.acos(cosPhiLeave) * 180) / Math.PI : null;
    return {
      isBridge: true,
      uMin: vCrit,
      regime: leaves ? 'leave' : 'complete',
      regimeText: leaves ? 'Lifts off bridge (N = 0)' : 'Stays on bridge',
      vTop: u,
      tBottom: nCrest,
      tSide: 0,
      tTop: nCrest,
      willLeave: leaves,
      leaveDeg,
      vLeave: leaves ? Math.sqrt(g * R * cosPhiLeave) : null,
      cosThetaLeave: cosPhiLeave
    };
  }

  const rod = isRod(params);
  const uMin = Math.sqrt((rod ? 4 : 5) * g * R);
  const uHoriz = Math.sqrt(2 * g * R);
  const eps = 0.04;

  // Compute effective bottom speed taking theta0 into account
  const th0Rad = (params.theta0 * Math.PI) / 180;
  const minUBotForPos = Math.sqrt(Math.max(0, 2 * g * R * (1 - Math.cos(th0Rad))));
  const uEff = Math.max(u, minUBotForPos);

  const vTopSq = uEff * uEff - 4 * g * R;
  const vTop = vTopSq > 0 ? Math.sqrt(vTopSq) : 0;
  const tBottom = (m * uEff * uEff) / R + m * g;
  const vSideSq = uEff * uEff - 2 * g * R;
  const tSide = vSideSq > 0 ? (m * vSideSq) / R : 0;
  const tTop = vTopSq >= 0 ? (m * vTopSq) / R - m * g : -m * g;

  let regime = 'complete';
  let regimeText = 'Completes the circle';
  let willLeave = false;
  let leaveDeg = null;
  let cosThetaLeave = null;
  let vLeave = null;

  if (rod) {
    if (Math.abs(uEff - uMin) <= eps) {
      regime = 'critical';
      regimeText = 'Just reaches top (critical)';
    } else if (uEff < uMin) {
      regime = 'oscillate';
      regimeText = uEff <= uHoriz + 1e-6 ? 'Oscillates (stays below horizontal)' : 'Oscillates as rigid pendulum';
    }
  } else {
    if (Math.abs(uEff - uMin) <= eps && uEff >= uMin - 0.01) {
      regime = 'critical';
      regimeText = 'Just completes (critical)';
    } else if (uEff > uMin) {
      regime = 'complete';
      regimeText = 'Completes the circle';
    } else if (uEff <= uHoriz + 1e-6) {
      regime = 'oscillate';
      regimeText = 'Oscillates (stays below horizontal)';
    } else {
      regime = 'leave';
      willLeave = true;
      regimeText = 'Leaves the circle (string slack)';
      cosThetaLeave = Math.max(-1, Math.min(1, (2 * g * R - uEff * uEff) / (3 * g * R)));
      leaveDeg = (Math.acos(cosThetaLeave) * 180) / Math.PI;
      vLeave = Math.sqrt(Math.max(0, -g * R * cosThetaLeave));
    }
  }

  return {
    isBridge: false,
    uEff,
    uMin,
    uHoriz,
    regime,
    regimeText,
    vTop,
    tBottom,
    tSide,
    tTop,
    willLeave,
    leaveDeg,
    cosThetaLeave,
    vLeave
  };
}

const MAX_TRAIL = 1600;

export function createState(params) {
  const state = {
    t: 0,
    flightMode: 'circle', // 'circle' | 'projectile'
    theta: 0,
    omega: 0,
    x: 0,
    posY: 0,
    vx: 0,
    vy: 0,
    speed: 0,
    tension: 0,
    ac: 0,
    at: 0,
    fNet: 0,
    ke: 0,
    pe: 0,
    eTot: 0,
    e0: 0,
    workGravity: 0,
    stopped: false,
    stopReason: '',
    leaveInfo: null, // { thetaDeg, speed, cosTheta, x, y, t }
    recaptureInfo: null, // { thetaDeg, x, y, t }
    trailX: new Float64Array(MAX_TRAIL),
    trailY: new Float64Array(MAX_TRAIL),
    trailMode: new Uint8Array(MAX_TRAIL), // 0 = circle, 1 = projectile
    trailCount: 0,
    trailSampleAcc: 0,
    y: new Float64Array(4),
    yTemp: new Float64Array(4),
    rk4ws: createRK4Workspace(4),
    rk4wsTemp: createRK4Workspace(4),
    graphBuf: new Float64Array(3),
    lastGeom: { cx: 0, cy: 0, scale: 100 }
  };
  return resetState(state, params);
}

function updateDerivedKinematics(state, params) {
  const { m, R, g } = params;
  const bridge = isBridge(params);

  if (state.flightMode === 'circle') {
    const th = state.theta;
    const om = state.omega;
    if (bridge) {
      // phi measured from top crest (0 = crest): x = R sin(phi), y = R cos(phi)
      state.x = R * Math.sin(th);
      state.posY = R * Math.cos(th);
      state.vx = R * om * Math.cos(th);
      state.vy = -R * om * Math.sin(th);
      state.speed = Math.abs(R * om);
      state.tension = m * g * Math.cos(th) - m * R * om * om;
      state.ac = R * om * om;
      const dragF = params.dragEnabled ? -params.dragC * (R * om) : 0;
      state.at = g * Math.sin(th) + dragF / m;
      state.pe = m * g * (state.posY + R);
    } else {
      state.x = R * Math.sin(th);
      state.posY = -R * Math.cos(th);
      state.vx = R * om * Math.cos(th);
      state.vy = R * om * Math.sin(th);
      state.speed = Math.abs(R * om);
      state.tension = m * R * om * om + m * g * Math.cos(th);
      state.ac = R * om * om;
      const dragF = params.dragEnabled ? -params.dragC * (R * om) : 0;
      state.at = -g * Math.sin(th) + dragF / m;
      state.pe = m * g * (state.posY + R);
    }
    state.ke = 0.5 * m * state.speed * state.speed;
  } else {
    state.speed = Math.hypot(state.vx, state.vy);
    state.tension = 0;
    state.ac = 0;
    state.at = g;
    state.ke = 0.5 * m * state.speed * state.speed;
    state.pe = m * g * (state.posY + R);
    state.theta = bridge
      ? Math.atan2(state.x, state.posY)
      : Math.atan2(state.x, -state.posY);
    state.omega = state.speed / R;
  }

  state.eTot = state.ke + state.pe;
  const fRad = bridge
    ? m * g * Math.cos(state.theta) - state.tension
    : state.tension - m * g * Math.cos(state.theta);
  const fTan = m * state.at;
  state.fNet = state.flightMode === 'projectile' ? m * g : Math.hypot(fRad, fTan);
  state.workGravity = -(state.pe - state.pe0);
}

export function resetState(state, params) {
  const { R, g, u } = params;
  const bridge = isBridge(params);
  const th0 = (params.theta0 * Math.PI) / 180;

  state.t = 0;
  state.flightMode = 'circle';
  state.theta = th0;
  state.stopped = false;
  state.stopReason = '';
  state.leaveInfo = null;
  state.recaptureInfo = null;
  state.trailCount = 0;
  state.trailSampleAcc = 0;

  if (bridge) {
    // Energy match relative to bottom (y_crest = +R -> height 2R) or start speed u at theta0
    const v0 = Math.max(0, u);
    state.omega = v0 / R;
    state.x = R * Math.sin(th0);
    state.posY = R * Math.cos(th0);
    state.vx = v0 * Math.cos(th0);
    state.vy = -v0 * Math.sin(th0);
  } else {
    const reqVSq = 2 * g * R * (1 - Math.cos(th0));
    const vSq = u * u - reqVSq;
    const v0 = vSq > 0 ? Math.sqrt(vSq) : 0;
    state.omega = v0 / R;
    state.x = R * Math.sin(th0);
    state.posY = -R * Math.cos(th0);
    state.vx = v0 * Math.cos(th0);
    state.vy = v0 * Math.sin(th0);
  }

  state.y[0] = state.theta;
  state.y[1] = state.omega;
  state.y[2] = 0;
  state.y[3] = 0;

  updateDerivedKinematics(state, params);
  state.pe0 = state.pe;
  state.e0 = state.eTot;
  state.workGravity = 0;

  state.trailX[0] = state.x;
  state.trailY[0] = state.posY;
  state.trailMode[0] = 0;
  state.trailCount = 1;
  return state;
}

function derivCircle(yVec, _t, out, params) {
  const th = yVec[0];
  const om = yVec[1];
  const R = params.R;
  const g = params.g;
  const damp = params.dragEnabled ? params.dragC / params.m : 0;
  const gravTerm = isBridge(params) ? (g / R) * Math.sin(th) : -(g / R) * Math.sin(th);
  out[0] = om;
  out[1] = gravTerm - damp * om;
  out[2] = 0;
  out[3] = 0;
}

function derivProjectile(yVec, _t, out, params) {
  const vx = yVec[2];
  const vy = yVec[3];
  const damp = params.dragEnabled ? params.dragC / params.m : 0;
  out[0] = vx;
  out[1] = vy;
  out[2] = -damp * vx;
  out[3] = -params.g - damp * vy;
}

function evalConstraintForce(th, om, params) {
  if (isBridge(params)) {
    return params.m * params.g * Math.cos(th) - params.m * params.R * om * om;
  }
  return params.m * params.R * om * om + params.m * params.g * Math.cos(th);
}

/**
 * Advances the simulation by one fixed step dt (1/240 s) with exact T=0 event interpolation.
 */
export function step(state, dt, params, options = {}) {
  const { checkStops = true, onLeave = null, onRecapture = null } = options;
  if (state.stopped) return false;

  const { R } = params;
  const bridge = isBridge(params);
  const canLeave = !isRod(params);

  if (state.flightMode === 'circle') {
    const tBefore = evalConstraintForce(state.y[0], state.y[1], params);

    // Check immediate start in slack / lift-off state
    if (canLeave && tBefore <= 0 && Math.abs(state.y[1]) >= 0) {
      const thHit = state.y[0];
      const omHit = state.y[1];
      const thDeg = bridge ? (thHit * 180) / Math.PI : normDeg360((thHit * 180) / Math.PI);
      state.flightMode = 'projectile';
      state.x = bridge ? R * Math.sin(thHit) : R * Math.sin(thHit);
      state.posY = bridge ? R * Math.cos(thHit) : -R * Math.cos(thHit);
      state.vx = R * omHit * Math.cos(thHit);
      state.vy = bridge ? -R * omHit * Math.sin(thHit) : R * omHit * Math.sin(thHit);
      state.y[0] = state.x;
      state.y[1] = state.posY;
      state.y[2] = state.vx;
      state.y[3] = state.vy;
      state.leaveInfo = {
        thetaDeg: thDeg,
        speed: Math.abs(R * omHit),
        cosTheta: Math.cos(thHit),
        x: state.x,
        y: state.posY,
        t: state.t
      };
      if (onLeave) onLeave(state.leaveInfo);
      rk4Step(state.y, state.t, dt, derivProjectile, state.rk4ws, params);
      state.t += dt;
      state.x = state.y[0];
      state.posY = state.y[1];
      state.vx = state.y[2];
      state.vy = state.y[3];
    } else {
      state.yTemp.set(state.y);
      rk4Step(state.yTemp, state.t, dt, derivCircle, state.rk4wsTemp, params);
      const tAfter = evalConstraintForce(state.yTemp[0], state.yTemp[1], params);

      if (canLeave && tBefore > 0 && tAfter <= 0) {
        // Exact sub-step bisection within [0, dt] to pinpoint T = 0
        let lo = 0;
        let hi = dt;
        for (let iter = 0; iter < 12; iter++) {
          const mid = 0.5 * (lo + hi);
          state.yTemp.set(state.y);
          rk4Step(state.yTemp, state.t, mid, derivCircle, state.rk4wsTemp, params);
          const tm = evalConstraintForce(state.yTemp[0], state.yTemp[1], params);
          if (tm > 0) lo = mid;
          else hi = mid;
        }
        const tHit = 0.5 * (lo + hi);
        rk4Step(state.y, state.t, tHit, derivCircle, state.rk4ws, params);
        state.t += tHit;

        const thHit = state.y[0];
        const omHit = state.y[1];
        const thDeg = bridge ? (thHit * 180) / Math.PI : normDeg360((thHit * 180) / Math.PI);

        state.flightMode = 'projectile';
        state.x = bridge ? R * Math.sin(thHit) : R * Math.sin(thHit);
        state.posY = bridge ? R * Math.cos(thHit) : -R * Math.cos(thHit);
        state.vx = R * omHit * Math.cos(thHit);
        state.vy = bridge ? -R * omHit * Math.sin(thHit) : R * omHit * Math.sin(thHit);
        state.y[0] = state.x;
        state.y[1] = state.posY;
        state.y[2] = state.vx;
        state.y[3] = state.vy;

        state.leaveInfo = {
          thetaDeg: thDeg,
          speed: Math.abs(R * omHit),
          cosTheta: Math.cos(thHit),
          x: state.x,
          y: state.posY,
          t: state.t
        };
        if (onLeave) onLeave(state.leaveInfo);

        const remDt = Math.max(0, dt - tHit);
        if (remDt > 1e-13) {
          rk4Step(state.y, state.t, remDt, derivProjectile, state.rk4ws, params);
          state.t += remDt;
          state.x = state.y[0];
          state.posY = state.y[1];
          state.vx = state.y[2];
          state.vy = state.y[3];
        }
      } else {
        state.y.set(state.yTemp);
        state.t += dt;
        state.theta = state.y[0];
        state.omega = state.y[1];
      }
    }
  } else {
    rk4Step(state.y, state.t, dt, derivProjectile, state.rk4ws, params);
    state.t += dt;
    state.x = state.y[0];
    state.posY = state.y[1];
    state.vx = state.y[2];
    state.vy = state.y[3];

    if (!bridge && !state.recaptureInfo && state.t - (state.leaveInfo?.t ?? 0) > 0.025) {
      const r = Math.hypot(state.x, state.posY);
      const rDot = (state.x * state.vx + state.posY * state.vy) / Math.max(1e-9, r);
      if (r >= R && rDot > 0) {
        const hitDeg = normDeg360((Math.atan2(state.x, -state.posY) * 180) / Math.PI);
        state.recaptureInfo = { thetaDeg: hitDeg, x: state.x, y: state.posY, t: state.t };
        if (onRecapture) onRecapture(state.recaptureInfo);
        if (checkStops) {
          state.stopped = true;
          state.stopReason =
            params.mode === 'string'
              ? `String went taut again at θ = ${hitDeg.toFixed(1)}°`
              : `Landed back on circular track at θ = ${hitDeg.toFixed(1)}°`;
        }
      }
    } else if (bridge && checkStops && state.posY <= 0 && state.vy < 0) {
      state.stopped = true;
      state.stopReason = 'Car landed on ground beyond the convex bridge';
    }
  }

  updateDerivedKinematics(state, params);

  if (checkStops && bridge && state.flightMode === 'circle' && Math.abs(state.theta) >= Math.PI * 0.48) {
    state.stopped = true;
    state.stopReason = 'Reached end of convex bridge';
  }

  // Record trail cleanly
  state.trailSampleAcc += dt;
  if (state.trailSampleAcc >= 0.014 && state.trailCount < MAX_TRAIL) {
    state.trailSampleAcc = 0;
    const idx = state.trailCount;
    state.trailX[idx] = state.x;
    state.trailY[idx] = state.posY;
    state.trailMode[idx] = state.flightMode === 'projectile' ? 1 : 0;
    state.trailCount = idx + 1;
  }

  return !state.stopped;
}

export function getGraphData(state) {
  return {
    thetaDeg: normDeg360((state.theta * 180) / Math.PI),
    tension: state.tension,
    speed: state.speed,
    ke: state.ke,
    pe: state.pe
  };
}

/**
 * Draws the main Vertical Circle laboratory scene + vectors onto Canvas 2D.
 */
export function draw(ctx, state, layout, opts = {}) {
  const { width, height, dpr } = layout;
  const {
    params,
    toggles,
    ghostState = null,
    ghostParams = null,
    projector = false,
    reducedMotion = false,
    particles = null,
    labeler = null
  } = opts;

  const root = document.documentElement;
  const isDark =
    projector ||
    root.getAttribute('data-theme') === 'dark' ||
    (root.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const labelBg = projector ? 'rgba(7, 13, 28, 0.94)' : isDark ? '#0f172a' : '#ffffff';
  const structCol = projector ? '#ffffff' : isDark ? '#94a3b8' : '#334155';
  const mutedCol = projector ? '#cbd5e1' : isDark ? '#94a3b8' : '#64748b';
  const bridge = isBridge(params);

  const yFloor = Math.round(height * 0.87);
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  drawLabBackdrop(ctx, width, height, {
    style: bridge ? 'outdoor' : 'studio',
    isDark,
    projector,
    groundY: yFloor
  });

  const R = params.R;
  const availH = Math.max(120, yFloor - (projector ? 72 : 58));
  const availW = Math.max(140, width - (width < 460 ? 64 : 110));
  const scale = Math.min(availH / (2.32 * R), availW / (2.55 * R));
  const cx = Math.round(width * 0.54);
  const cy = bridge ? Math.round(yFloor - R * scale * 0.1) : Math.round(yFloor - R * scale * 1.15);

  const toPxX = (wx) => cx + wx * scale;
  const toPxY = (wy) => cy - wy * scale;
  state.lastGeom = { cx, cy, scale, bridge };

  const obstacles = [];

  if (!bridge) {
    // Vertical Height Ruler (0 to 2R) on left side
    const rulerX = Math.max(40, cx - R * scale - (width < 460 ? 28 : 48));
    const yBot = toPxY(-R);
    const yTop = toPxY(R);
    ctx.strokeStyle = mutedCol;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(rulerX, yBot);
    ctx.lineTo(rulerX, yTop);
    ctx.stroke();

    ctx.font = `600 ${projector ? 11.5 : 10}px ui-monospace, monospace`;
    ctx.fillStyle = mutedCol;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const hVal = (2 * R * i) / steps;
      const py = yBot - (hVal / (2 * R)) * (yBot - yTop);
      ctx.beginPath();
      ctx.moveTo(rulerX - 6, py);
      ctx.lineTo(rulerX, py);
      ctx.stroke();
      ctx.fillText(`${hVal.toFixed(1)}m`, rulerX - 9, py);
    }

    // Lab Gantry Stand (left steel post + horizontal arm clamping central brass pivot)
    const postX = Math.max(14, rulerX - 42);
    if (!projector && postX >= 14) {
      drawBrushedMetalRect(ctx, postX - 16, yFloor - 9, 36, 9, { radius: 3, tint: 'darkIron', isDark, bolts: true });
      drawBrushedMetalRect(ctx, postX - 5, cy - 16, 10, yFloor - (cy - 16) - 8, { vertical: true, tint: 'steel', isDark });
      drawBrushedMetalRect(ctx, postX - 6, cy - 15, cx - postX + 18, 8, { radius: 2, tint: 'darkIron', isDark });
    }
  } else {
    // Arched Steel & Stone Convex Bridge Structure
    const bridgeR = R * scale;
    ctx.save();
    ctx.strokeStyle = projector ? '#ffffff' : '#64748b';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.arc(cx, cy, bridgeR, -Math.PI * 0.85, -Math.PI * 0.15, false);
    ctx.stroke();
    ctx.strokeStyle = projector ? '#cbd5e1' : '#334155';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, bridgeR + 7, -Math.PI * 0.85, -Math.PI * 0.15, false);
    ctx.stroke();
    ctx.restore();
  }

  // Reference Circle Path / Loop Track Ring
  if (!bridge) {
    const rPx = R * scale;
    if (params.mode === 'track') {
      // Machined steel outer circular loop track + bolted floor stand
      if (!projector) {
        drawBrushedMetalRect(ctx, cx - rPx * 0.45, yFloor - 11, rPx * 0.9, 11, { radius: 3, tint: 'darkIron', isDark, bolts: true });
      }
      ctx.save();
      ctx.strokeStyle = projector ? '#ffffff' : isDark ? '#64748b' : '#475569';
      ctx.lineWidth = projector ? 6 : 8;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = projector ? '#38bdf8' : isDark ? '#94a3b8' : '#cbd5e1';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(cx, cy, rPx + 7, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.32)' : 'rgba(100,116,139,0.36)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([6, 5]);
      ctx.beginPath();
      ctx.arc(cx, cy, rPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Subtle 4 Key Point Markers on Circle (Bottom, Side, Top)
    for (const kpAng of [0, Math.PI * 0.5, Math.PI]) {
      const kx = cx + Math.sin(kpAng) * rPx;
      const ky = cy + Math.cos(kpAng) * rPx;
      ctx.fillStyle = kpAng === 0 ? VC_COLORS.tension : kpAng === Math.PI ? VC_COLORS.net : VC_COLORS.velocity;
      ctx.beginPath();
      ctx.arc(kx, ky, 4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Fading Trail (Circular Phase in Blue, Projectile Phase in Orange)
  if (state.trailCount > 1) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = projector ? 3.5 : 2.6;
    const stepDraw = Math.max(1, Math.floor(state.trailCount / 220));
    for (let i = stepDraw; i < state.trailCount; i += stepDraw) {
      const prev = i - stepDraw;
      const alpha = 0.15 + 0.78 * (i / state.trailCount);
      ctx.strokeStyle = state.trailMode[i] === 1
        ? `rgba(234, 88, 12, ${alpha})`
        : `rgba(37, 99, 235, ${alpha})`;
      ctx.beginPath();
      ctx.moveTo(toPxX(state.trailX[prev]), toPxY(state.trailY[prev]));
      ctx.lineTo(toPxX(state.trailX[i]), toPxY(state.trailY[i]));
      ctx.stroke();
    }
    ctx.restore();
  }

  // Exact Leaving Point & Recapture Point Markers
  if (state.leaveInfo) {
    const lx = toPxX(state.leaveInfo.x);
    const ly = toPxY(state.leaveInfo.y);
    ctx.save();
    ctx.fillStyle = VC_COLORS.accel;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(lx, ly, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }
  if (state.recaptureInfo) {
    const rx = toPxX(state.recaptureInfo.x);
    const ry = toPxY(state.recaptureInfo.y);
    ctx.save();
    ctx.strokeStyle = '#16a34a';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(rx, ry, 8, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Ghost Mass (Compare Mode)
  if (ghostState && ghostParams) {
    const gScale = (ghostParams.R / R) * scale;
    const gx = cx + ghostState.x * (gScale / Math.max(1e-6, ghostParams.R)) * ghostParams.R;
    const gy = cy - ghostState.posY * (gScale / Math.max(1e-6, ghostParams.R)) * ghostParams.R;
    // Actually use global scale for accurate size comparison!
    const gPxX = toPxX(ghostState.x);
    const gPxY = toPxY(ghostState.posY);
    ctx.save();
    ctx.strokeStyle = mutedCol;
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 4]);
    if (!bridge && params.mode !== 'track') {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(gPxX, gPxY);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(gPxX, gPxY, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Main Ball Screen Position
  const bx = toPxX(state.x);
  const by = toPxY(state.posY);
  const ballR = Math.max(16, Math.min(23, 12.5 + 4.2 * Math.cbrt(params.m)));

  // Connector (Braided String, Rigid Rod, or Slack Dashed Cord)
  if (!bridge && (params.mode === 'string' || params.mode === 'rod' || params.mode === 'bucket')) {
    if (state.flightMode === 'projectile') {
      // Slack curved cord between pivot and ball
      ctx.save();
      ctx.strokeStyle = mutedCol;
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      const midX = (cx + bx) * 0.5;
      const midY = (cy + by) * 0.5 + 22;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.quadraticCurveTo(midX, midY, bx, by);
      ctx.stroke();
      ctx.restore();
    } else if (params.mode === 'rod') {
      const ang = Math.atan2(by - cy, bx - cx);
      const len = Math.hypot(bx - cx, by - cy);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      drawBrushedMetalRect(ctx, 0, -4, len, 8, { radius: 2, tint: 'steel', isDark, projector });
      ctx.restore();
    } else {
      drawBraidedRope(ctx, cx, cy, bx, by, { offsetPx: 0, width: 2.8, isDark, projector });
    }
  }

  // Central Brass Pivot Hub
  if (!bridge && params.mode !== 'track') {
    ctx.save();
    ctx.fillStyle = projector ? '#ffffff' : '#eab308';
    ctx.strokeStyle = structCol;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    obstacles.push({ kind: 'circle', cx, cy, r: 12, label: 'pivot' });
  }

  // Mass Visual: Water Bucket, Car on Bridge, or 3D Sphere
  if (params.mode === 'bucket' && params.bucketStyle === 'bucket') {
    const outAng = Math.atan2(by - cy, bx - cx);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(outAng - Math.PI * 0.5);
    // Bucket trapezoid facing outward away from pivot
    ctx.fillStyle = projector ? '#2563eb' : '#64748b';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-13, -12);
    ctx.lineTo(13, -12);
    ctx.lineTo(10, 12);
    ctx.lineTo(-10, 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // Water fill at bottom of bucket if constraint holds
    if (state.flightMode === 'circle' && state.tension > 0.05) {
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(-9, 2, 18, 9);
    }
    ctx.restore();
    obstacles.push({ kind: 'circle', cx: bx, cy, r: 18, label: 'bucket' });
  } else if (bridge) {
    const ang = state.flightMode === 'circle' ? state.theta : 0;
    ctx.save();
    ctx.translate(bx, by - 10);
    ctx.rotate(ang);
    drawBrushedMetalRect(ctx, -18, -10, 36, 14, { radius: 4, tint: 'brass', isDark, projector });
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(-11, 6, 4.5, 0, Math.PI * 2);
    ctx.arc(11, 6, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    obstacles.push({ kind: 'circle', cx: bx, cy: by - 8, r: 22, label: 'car' });
  } else {
    drawSphere3D(ctx, bx, by, ballR, {
      color: state.flightMode === 'projectile' ? '#ea580c' : '#2563eb',
      angle: state.theta,
      label: toggles.showLabels ? `${params.m.toFixed(1)}kg` : '',
      projector
    });
    obstacles.push({ kind: 'circle', cx: bx, cy, r: ballR + 5, label: 'ball' });
  }

  if (particles && !projector && !reducedMotion) {
    particles.draw(ctx);
  }

  // Vectors (at most 3-4 by default, short labels on canvas!)
  const fPxPerN = Math.max(1.2, Math.min(3.5, 72 / Math.max(10, params.m * params.g * 2.5)));
  const vPxPerMs = Math.max(3.5, Math.min(9.5, 82 / Math.max(6, params.u)));
  const fontSize = projector ? 13 : 11.5;
  const bounds = { width, height, pad: 8 };
  const vecList = [];

  const queueVec = (spec) => {
    const len = Math.hypot(spec.dx, spec.dy);
    if (len < 1) return;
    vecList.push(spec);
    if (len > 20) {
      const sl = Math.max(4, len - 14);
      const frac = sl / len;
      obstacles.push({
        kind: 'obb',
        cx: spec.x + spec.dx * frac * 0.5,
        cy: spec.y + spec.dy * frac * 0.5,
        w: sl,
        h: 9,
        angleRad: Math.atan2(spec.dy, spec.dx),
        margin: 3,
        label: `shaft:${spec.key}`
      });
    }
  };

  // Unit radial inward & tangential ccw directions in canvas px (+y is down!)
  const rxIn = -state.x / Math.max(1e-6, R);
  const ryIn = state.posY / Math.max(1e-6, R);
  const txCcw = bridge ? Math.cos(state.theta) : Math.cos(state.theta);
  const tyCcw = bridge ? Math.sin(state.theta) : -Math.sin(state.theta);

  if (toggles.showWeight) {
    const mg = params.m * params.g;
    const len = scaleVectorLength(mg, fPxPerN, 20, 105);
    queueVec({
      key: 'mg',
      x: bx,
      y: by,
      dx: 0,
      dy: len,
      color: VC_COLORS.weight,
      shortLabel: 'mg',
      fullLabel: `mg = ${mg.toFixed(2)} N`,
      labelSide: 'bottom'
    });
  }

  if (toggles.showTension && state.flightMode === 'circle' && Math.abs(state.tension) > 0.05) {
    const dir = bridge ? -1 : 1; // Normal force on convex bridge pushes outward!
    const signedDir = Math.sign(state.tension) * dir;
    const len = scaleVectorLength(Math.abs(state.tension), fPxPerN, 20, 115);
    const tLabel = params.mode === 'track' || params.mode === 'bucket' ? 'N' : 'T';
    queueVec({
      key: 'T',
      x: bx,
      y: by,
      dx: rxIn * signedDir * len,
      dy: ryIn * signedDir * len,
      color: VC_COLORS.tension,
      shortLabel: tLabel,
      fullLabel: `${tLabel} = ${state.tension.toFixed(2)} N`,
      labelSide: 'top'
    });
  }

  if (toggles.showVelocity && state.speed > 0.08) {
    const len = scaleVectorLength(state.speed, vPxPerMs, 20, 105);
    const ux = state.vx / state.speed;
    const uy = -state.vy / state.speed;
    queueVec({
      key: 'v',
      x: bx,
      y: by,
      dx: ux * len,
      dy: uy * len,
      color: VC_COLORS.velocity,
      shortLabel: 'v',
      fullLabel: `v = ${state.speed.toFixed(2)} m/s`,
      labelSide: 'right'
    });
  }

  if (toggles.showWeightComps) {
    const offX = -txCcw * 18;
    const offY = -tyCcw * 18;
    const mgRad = params.m * params.g * Math.cos(state.theta);
    const mgTan = params.m * params.g * Math.sin(state.theta);
    const lRad = scaleVectorLength(Math.abs(mgRad), fPxPerN, 14, 90);
    const lTan = scaleVectorLength(Math.abs(mgTan), fPxPerN, 14, 90);
    if (lRad > 0) {
      queueVec({
        key: 'mg-rad',
        x: bx + offX,
        y: by + offY,
        dx: -rxIn * Math.sign(mgRad) * lRad,
        dy: -ryIn * Math.sign(mgRad) * lRad,
        color: VC_COLORS.comp,
        shortLabel: 'mg cosθ',
        fullLabel: `mg cosθ = ${mgRad.toFixed(2)} N`,
        dashed: true,
        lineWidth: 2
      });
    }
    if (lTan > 0) {
      queueVec({
        key: 'mg-tan',
        x: bx + offX,
        y: by + offY,
        dx: -txCcw * Math.sign(mgTan) * lTan,
        dy: -tyCcw * Math.sign(mgTan) * lTan,
        color: VC_COLORS.comp,
        shortLabel: 'mg sinθ',
        fullLabel: `mg sinθ = ${Math.abs(mgTan).toFixed(2)} N`,
        dashed: true,
        lineWidth: 2
      });
    }
  }

  if (toggles.showNetForce && state.fNet > 0.05) {
    const fx = state.flightMode === 'projectile' ? 0 : (state.tension * rxIn + params.m * state.at * txCcw * (state.omega >= 0 ? 1 : 1));
    const fy = state.flightMode === 'projectile' ? params.m * params.g : (state.tension * ryIn + params.m * state.at * tyCcw);
    const fMag = Math.hypot(fx, fy);
    if (fMag > 0.05) {
      const len = scaleVectorLength(fMag, fPxPerN, 18, 105);
      queueVec({
        key: 'Fnet',
        x: bx,
        y: by,
        dx: (fx / fMag) * len,
        dy: (fy / fMag) * len,
        color: VC_COLORS.net,
        shortLabel: 'F_net',
        fullLabel: `F_net = ${fMag.toFixed(2)} N`,
        lineWidth: 2.6
      });
    }
  }

  if (toggles.showAccel) {
    const lAc = scaleVectorLength(state.ac, 2.2, 14, 85);
    if (lAc > 0) {
      queueVec({
        key: 'ac',
        x: bx + 8,
        y: by + 8,
        dx: rxIn * lAc,
        dy: ryIn * lAc,
        color: VC_COLORS.accel,
        shortLabel: 'a_c',
        fullLabel: `a_c = ${state.ac.toFixed(2)} m/s²`,
        lineWidth: 2.4
      });
    }
    const lAt = scaleVectorLength(Math.abs(state.at), 2.2, 14, 85);
    if (lAt > 0) {
      queueVec({
        key: 'at',
        x: bx + 8,
        y: by + 8,
        dx: txCcw * Math.sign(state.at) * lAt,
        dy: tyCcw * Math.sign(state.at) * lAt,
        color: VC_COLORS.accel,
        shortLabel: 'a_t',
        fullLabel: `a_t = ${state.at.toFixed(2)} m/s²`,
        lineWidth: 2.4
      });
    }
  }

  if (labeler) {
    labeler.beginFrame({
      bounds,
      obstacles,
      labelBg,
      projector,
      debug: isDebugLabels()
    });
  }

  for (const v of vecList) {
    drawVector(ctx, {
      x: v.x,
      y: v.y,
      dx: v.dx,
      dy: v.dy,
      color: v.color,
      shortLabel: v.shortLabel,
      fullLabel: v.fullLabel,
      labelKey: v.key,
      showLabel: Boolean(toggles.showLabels),
      labelSide: v.labelSide,
      dashed: Boolean(v.dashed),
      lineWidth: v.lineWidth || (projector ? 3.5 : 2.8),
      labeler,
      labelBg,
      projector,
      fontSize
    });
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

/**
 * Draws the separate live Free-Body Diagram panel with full-value vector labels.
 */
export function drawFBD(ctx, state, params, layout, projector, fbdLabeler) {
  const { width, height, dpr } = layout;
  if (width < 20 || height < 20) return;

  const isDark =
    projector ||
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (document.documentElement.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);
  const bg = projector ? '#070d1c' : isDark ? '#0f172a' : '#ffffff';
  const labelBg = projector ? 'rgba(7, 13, 28, 0.94)' : bg;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  const cx = width * 0.5;
  const cy = height * 0.5;
  const rxIn = -state.x / Math.max(1e-6, params.R);
  const ryIn = state.posY / Math.max(1e-6, params.R);
  const fPx = Math.max(1.0, Math.min(2.6, 56 / Math.max(8, params.m * params.g * 2.2)));

  // Faint radial & tangential axes
  ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.2)' : 'rgba(100,116,139,0.22)';
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(cx - rxIn * 75, cy - ryIn * 75);
  ctx.lineTo(cx + rxIn * 75, cy + ryIn * 75);
  ctx.stroke();
  ctx.setLineDash([]);

  drawSphere3D(ctx, cx, cy, 13, { color: '#2563eb', projector });

  const bounds = { width, height, pad: 8 };
  if (fbdLabeler) {
    fbdLabeler.beginFrame({
      bounds,
      obstacles: [{ kind: 'circle', cx, cy, r: 16, label: 'fbd-ball' }],
      labelBg,
      projector,
      debug: isDebugLabels()
    });
  }

  const mg = params.m * params.g;
  const lenMg = scaleVectorLength(mg, fPx, 18, 72);
  drawVector(ctx, {
    x: cx,
    y: cy,
    dx: 0,
    dy: lenMg,
    color: VC_COLORS.weight,
    shortLabel: 'mg',
    fullLabel: `mg = ${mg.toFixed(1)} N`,
    forceFullLabel: true,
    labelKey: 'fbd-mg',
    showLabel: true,
    lineWidth: 2.6,
    labeler: fbdLabeler,
    labelBg,
    projector,
    fontSize: 11
  });

  if (state.flightMode === 'circle' && Math.abs(state.tension) > 0.05) {
    const dir = isBridge(params) ? -1 : 1;
    const lenT = scaleVectorLength(Math.abs(state.tension), fPx, 18, 76);
    const tName = params.mode === 'track' || params.mode === 'bucket' ? 'N' : 'T';
    drawVector(ctx, {
      x: cx,
      y: cy,
      dx: rxIn * Math.sign(state.tension) * dir * lenT,
      dy: ryIn * Math.sign(state.tension) * dir * lenT,
      color: VC_COLORS.tension,
      shortLabel: tName,
      fullLabel: `${tName} = ${state.tension.toFixed(1)} N`,
      forceFullLabel: true,
      labelKey: 'fbd-T',
      showLabel: true,
      lineWidth: 2.6,
      labeler: fbdLabeler,
      labelBg,
      projector,
      fontSize: 11
    });
  }

  if (fbdLabeler) {
    fbdLabeler.endFrame(ctx);
  }
  ctx.restore();
}

/**
 * Runs 20 verification tests for /tests/vertical-circle.test.html.
 * Checks circular phase energy conservation (< 0.01%), projectile phase energy conservation (< 0.01%),
 * and analytic leaving angle / tensions just below and just above u_min.
 */
export function runVerticalCircleTests() {
  const cases = [
    { name: 'Just below u_min (string 0.96x)', mode: 'string', m: 1.0, R: 1.0, g: 9.8, uFrac: 0.96, dragEnabled: false },
    { name: 'Just above u_min (string 1.03x)', mode: 'string', m: 1.0, R: 1.0, g: 9.8, uFrac: 1.03, dragEnabled: false },
    { name: 'Problem 1 (0.5kg, 1m, u=6)', mode: 'string', m: 0.5, R: 1.0, g: 9.8, uExact: 6.0, dragEnabled: false },
    { name: 'Problem 2 (2kg, 0.8m, critical)', mode: 'string', m: 2.0, R: 0.8, g: 9.8, uFrac: 1.005, dragEnabled: false },
    { name: 'Problem 3 (leaves at u=5m/s)', mode: 'string', m: 1.0, R: 1.0, g: 9.8, uExact: 5.0, dragEnabled: false },
    { name: 'Pendulum below horizontal', mode: 'string', m: 1.5, R: 1.2, g: 9.8, uExact: 3.5, dragEnabled: false },
    { name: 'Rod sub-critical 0.92x sqrt(4gR)', mode: 'rod', m: 2.0, R: 1.0, g: 9.8, uFrac: 0.92, dragEnabled: false },
    { name: 'Rod super-critical 1.08x sqrt(4gR)', mode: 'rod', m: 2.0, R: 1.0, g: 9.8, uFrac: 1.08, dragEnabled: false },
    { name: 'Track leaving u = 0.85 u_min', mode: 'track', m: 3.0, R: 1.5, g: 9.8, uFrac: 0.85, dragEnabled: false },
    { name: 'Track fast loop u = 1.6 u_min', mode: 'track', m: 0.8, R: 0.6, g: 9.8, uFrac: 1.6, dragEnabled: false },
    { name: 'Moon gravity critical+ (g=1.62)', mode: 'string', m: 1.2, R: 1.4, g: 1.62, uFrac: 1.02, dragEnabled: false },
    { name: 'Moon leaves 0.90 u_min', mode: 'string', m: 1.2, R: 1.4, g: 1.62, uFrac: 0.90, dragEnabled: false },
    { name: 'Mars gravity loop (g=3.72)', mode: 'track', m: 4.0, R: 2.0, g: 3.72, uFrac: 1.25, dragEnabled: false },
    { name: 'Jupiter gravity (g=24.79)', mode: 'string', m: 0.5, R: 0.5, g: 24.79, uFrac: 1.15, dragEnabled: false },
    { name: 'Tiny radius R=0.25m', mode: 'string', m: 0.3, R: 0.25, g: 9.8, uFrac: 1.12, dragEnabled: false },
    { name: 'Large radius R=3.0m', mode: 'rod', m: 8.5, R: 3.0, g: 9.8, uFrac: 1.18, dragEnabled: false },
    { name: 'Bucket of water critical+', mode: 'bucket', m: 2.2, R: 1.0, g: 9.8, uFrac: 1.04, dragEnabled: false },
    { name: 'Bucket leaves at 0.88 u_min', mode: 'bucket', m: 2.2, R: 1.0, g: 9.8, uFrac: 0.88, dragEnabled: false },
    { name: 'Start from side (theta0=90)', mode: 'rod', m: 1.0, R: 1.0, g: 9.8, uExact: 6.5, theta0: 90, dragEnabled: false },
    { name: 'Extreme speed u=28m/s', mode: 'string', m: 10.0, R: 1.2, g: 9.8, uExact: 28.0, dragEnabled: false }
  ];

  const base = decodeStateFromURL(defineParams(), '');
  const results = [];

  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const mult = c.mode === 'rod' ? 4 : 5;
    const uCrit = Math.sqrt(mult * c.g * c.R);
    const uVal = c.uExact !== undefined ? c.uExact : uCrit * c.uFrac;
    const p = {
      ...base,
      mode: c.mode,
      bucketStyle: 'bucket',
      m: c.m,
      R: c.R,
      g: c.g,
      u: uVal,
      theta0: c.theta0 ?? 0,
      dragEnabled: false
    };

    const st = createState(p);
    const eInit = st.e0;
    const ana = computeAnalytic(p);
    let maxCircErrPct = 0;
    let maxProjErrPct = 0;
    let projChecked = false;

    const totalSteps = Math.round(12 / DEFAULT_FIXED_DT); // 12 seconds
    for (let s = 0; s < totalSteps; s++) {
      step(st, DEFAULT_FIXED_DT, p, { checkStops: false });
      const errPct = (Math.abs(st.eTot - eInit) / Math.max(1e-6, eInit)) * 100;
      if (st.flightMode === 'circle') {
        if (errPct > maxCircErrPct) maxCircErrPct = errPct;
      } else {
        projChecked = true;
        if (errPct > maxProjErrPct) maxProjErrPct = errPct;
      }
    }

    let leaveErrDeg = 0;
    if (ana.willLeave && st.leaveInfo) {
      leaveErrDeg = Math.abs(st.leaveInfo.thetaDeg - ana.leaveDeg);
    }
    const regimeOk = !ana.willLeave || Boolean(st.leaveInfo);
    const pass =
      maxCircErrPct < 0.01 &&
      maxProjErrPct < 0.01 &&
      leaveErrDeg < 0.08 &&
      regimeOk;

    results.push({
      index: i + 1,
      name: c.name,
      mode: c.mode,
      u: uVal,
      uCrit,
      maxCircErrPct,
      maxProjErrPct,
      projChecked,
      leaveAna: ana.leaveDeg,
      leaveSim: st.leaveInfo ? st.leaveInfo.thetaDeg : null,
      leaveErrDeg,
      pass
    });
  }

  return {
    allPass: results.every((r) => r.pass),
    results
  };
}

// ============================================================================
// Practice Problems (Foundation, Core, Advanced)
// ============================================================================
export const problems = [
  {
    id: 'vc-prob-1',
    level: 'Foundation',
    title: 'Problem 1: Bottom Tension on a String',
    question:
      'A 0.5 kg ball on a 1.0 m string moves in a vertical circle with a speed of 6.0 m/s at the bottom (g = 9.8 m/s²). Find the tension T at the bottom.',
    setupParams: { mode: 'string', bucketStyle: 'bucket', m: 0.5, R: 1.0, g: 9.8, u: 6.0, theta0: 0, dragEnabled: false },
    inputs: [{ key: 'tbot', label: 'Tension at bottom T (N)', answer: 22.9, tolerance: 0.3 }],
    hint: 'At the bottom, T − mg = m u² / R, so T = m u² / R + m g.',
    solutionHtml:
      '<strong>Worked Solution:</strong><br>' +
      'Centripetal term: m u² / R = (0.5)(6²) / 1 = 18.0 N.<br>' +
      'Weight: m g = (0.5)(9.8) = 4.9 N.<br>' +
      'Total tension: T = 18.0 + 4.9 = <strong>22.9 N</strong>.'
  },
  {
    id: 'vc-prob-2',
    level: 'Core',
    title: 'Problem 2: Minimum Speed & Tension for Full Loop',
    question:
      'A 2.0 kg mass swings on a 0.80 m string (g = 9.8 m/s²). Find the minimum speed u_min at the bottom to just complete the vertical circle, and the tension at the bottom in that critical case.',
    setupParams: { mode: 'string', bucketStyle: 'bucket', m: 2.0, R: 0.8, g: 9.8, u: 6.26, theta0: 0, dragEnabled: false },
    inputs: [
      { key: 'umin', label: 'Minimum bottom speed u_min (m/s)', answer: 6.26, tolerance: 0.1 },
      { key: 'tbot', label: 'Bottom tension T_bot (N)', answer: 117.6, tolerance: 1.5 }
    ],
    hint: 'Critical condition at top: T_top = 0 => u_min = √(5 g R). At the bottom, T_bot = 6 mg.',
    solutionHtml:
      '<strong>Worked Solution:</strong><br>' +
      'u_min = √(5 × 9.8 × 0.8) = √39.2 = <strong>6.26 m/s</strong>.<br>' +
      'T_bot = m(5gR)/R + mg = 6 m g = 6 × 2.0 × 9.8 = <strong>117.6 N</strong>.'
  },
  {
    id: 'vc-prob-3',
    level: 'Advanced',
    title: 'Problem 3: Where Does the String Go Slack?',
    question:
      'A ball on a 1.0 m string starts at the bottom with speed u = 5.0 m/s (g = 9.8 m/s²). Find the exact angle θ from the bottom where the string goes slack (T = 0) and the speed of the ball at that instant.',
    setupParams: { mode: 'string', bucketStyle: 'bucket', m: 1.0, R: 1.0, g: 9.8, u: 5.0, theta0: 0, dragEnabled: false },
    inputs: [
      { key: 'thetaL', label: 'Leaving angle θ from bottom (°)', answer: 100.58, tolerance: 0.8 },
      { key: 'vL', label: 'Speed at leaving point (m/s)', answer: 1.34, tolerance: 0.08 }
    ],
    hint: 'Set T = mv²/R + mg cos θ = 0 and substitute v² = u² − 2gR(1 − cos θ) to get cos θ = (2gR − u²)/(3gR).',
    solutionHtml:
      '<strong>Worked Solution:</strong><br>' +
      'cos θ = (2×9.8×1 − 25) / (3×9.8×1) = −5.4 / 29.4 = −0.1837.<br>' +
      'θ = arccos(−0.1837) = <strong>100.58°</strong> from bottom (10.58° above horizontal).<br>' +
      'v = √(−g R cos θ) = √(9.8 × 5.4 / 29.4) = √1.8 = <strong>1.34 m/s</strong>.'
  }
];

// ============================================================================
// DOM & Interactive Controller
// ============================================================================

if (typeof document !== 'undefined' && document.getElementById('sim-canvas')) {
  initVerticalCircleApp();
}

function initVerticalCircleApp() {
  const schema = defineParams();
  const params = decodeStateFromURL(schema);
  const state = createState(params);

  let ghostParams = { ...params, u: Math.max(0.5, Math.round((params.u - 1.5) * 10) / 10) };
  const ghostState = createState(ghostParams);
  let compareEnabled = false;

  const canvas = document.getElementById('sim-canvas');
  const ctx = canvas.getContext('2d');
  const fbdCanvas = document.getElementById('fbd-canvas');
  const fbdCtx = fbdCanvas.getContext('2d');
  const uMapCanvas = document.getElementById('graph-umap');
  const uMapCtx = uMapCanvas.getContext('2d');
  const stageEl = canvas.closest('.canvas-stage');

  const labeler = createVectorLabeler('vertical-circle');
  const fbdLabeler = createVectorLabeler('vertical-circle-fbd');
  const particles = createParticleSystem(72);
  const reducedMotionQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  let canvasLayout = { width: 700, height: 480, dpr: window.devicePixelRatio || 1 };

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

  const modeTabs = [...document.querySelectorAll('.vc-mode-tab')];
  const btnPlay = document.getElementById('btn-play');
  const btnReset = document.getElementById('btn-reset');
  const btnClearCanvas = document.getElementById('btn-clear-canvas');
  const btnStep = document.getElementById('btn-step');
  const speedRange = document.getElementById('speed-range');
  const speedValue = document.getElementById('speed-value');

  const barKE = document.getElementById('bar-ke');
  const barPE = document.getElementById('bar-pe');
  const barEtot = document.getElementById('bar-etot');
  const valKEBar = document.getElementById('val-ke-bar');
  const valPEBar = document.getElementById('val-pe-bar');
  const valEtotBar = document.getElementById('val-etot-bar');
  const energyLossBadge = document.getElementById('energy-loss-badge');

  const kpUminBadge = document.getElementById('kp-umin-badge');
  const kpBottom = document.getElementById('kp-bottom');
  const kpSide = document.getElementById('kp-side');
  const kpTop = document.getElementById('kp-top');
  const kpLeave = document.getElementById('kp-leave');

  const regimeBadge = document.getElementById('regime-badge');
  const numVsFormulaPill = document.getElementById('num-vs-formula-pill');
  const modeTypeBadge = document.getElementById('mode-type-badge');
  const formulaRegimeBadge = document.getElementById('formula-regime-badge');
  const formulaContent = document.getElementById('formula-content');

  const outTime = document.getElementById('out-time');
  const outTheta = document.getElementById('out-theta');
  const outSpeed = document.getElementById('out-speed');
  const outOmega = document.getElementById('out-omega');
  const outTension = document.getElementById('out-tension');
  const outAc = document.getElementById('out-ac');
  const outAt = document.getElementById('out-at');
  const outFnet = document.getElementById('out-fnet');
  const outEnergy = document.getElementById('out-energy');
  const outWg = document.getElementById('out-wg');
  const outTopEq = document.getElementById('out-top-eq');
  const outLeaveEq = document.getElementById('out-leave-eq');

  const paramsControls = document.getElementById('params-controls');
  const vectorsBody = document.getElementById('vectors-body');
  const predictRegimeSelect = document.getElementById('predict-regime');
  const predictTtopInput = document.getElementById('predict-ttop');
  const predictFeedback = document.getElementById('predict-feedback');
  const compareToggleWrap = document.getElementById('compare-toggle-wrap');
  const compareOptions = document.getElementById('compare-options');
  const ghostSummaryBadge = document.getElementById('ghost-summary-badge');
  const ghostControls = document.getElementById('ghost-controls');

  // 4 Live Graphs via shared createLiveGraph + 5th Regime Strip
  const gTvsTheta = createLiveGraph(document.getElementById('graph-tvstheta'), {
    yLabel: 'Tension / Normal',
    yUnit: 'N',
    xLabel: 'Angle θ (°)',
    tooltipXLabel: 'θ',
    tooltipXUnit: '°',
    includeZero: true,
    minSpan: 10,
    fixedXMax: 360,
    fixedXStep: 60,
    series: [{ label: 'T / N (θ)', color: VC_COLORS.tension, lineWidth: 2.4 }]
  });

  const gVvsTheta = createLiveGraph(document.getElementById('graph-vvstheta'), {
    yLabel: 'Speed v',
    yUnit: 'm/s',
    xLabel: 'Angle θ (°)',
    tooltipXLabel: 'θ',
    tooltipXUnit: '°',
    includeZero: true,
    minSpan: 2,
    fixedXMax: 360,
    fixedXStep: 60,
    series: [{ label: 'v(θ)', color: VC_COLORS.velocity, lineWidth: 2.4 }]
  });

  const gEvsTheta = createLiveGraph(document.getElementById('graph-evstheta'), {
    yLabel: 'Energy',
    yUnit: 'J',
    xLabel: 'Angle θ (°)',
    tooltipXLabel: 'θ',
    tooltipXUnit: '°',
    includeZero: true,
    minSpan: 5,
    fixedXMax: 360,
    fixedXStep: 60,
    series: [
      { label: 'KE', color: VC_COLORS.velocity },
      { label: 'PE', color: VC_COLORS.net }
    ]
  });

  const gTvsTime = createLiveGraph(document.getElementById('graph-tvst'), {
    yLabel: 'Tension / N',
    yUnit: 'N',
    includeZero: true,
    minSpan: 10,
    series: [{ label: 'T(t)', color: VC_COLORS.tension, lineWidth: 2.2 }]
  });

  const curveGraphs = [gTvsTheta, gVvsTheta, gEvsTheta];
  const allGraphs = [gTvsTheta, gVvsTheta, gEvsTheta, gTvsTime];

  function populateThetaCurves() {
    for (const g of curveGraphs) {
      g.clear(true);
      g.clearGhost(true);
    }
    const rod = isRod(params);
    for (let deg = 0; deg <= 360; deg += 4) {
      const th = (deg * Math.PI) / 180;
      const vSq = params.u * params.u - 2 * params.g * params.R * (1 - Math.cos(th));
      const v = vSq > 0 ? Math.sqrt(vSq) : 0;
      const tRaw = (params.m * vSq) / params.R + params.m * params.g * Math.cos(th);
      const tVal = rod ? tRaw : Math.max(0, tRaw);
      const pe = params.m * params.g * params.R * (1 - Math.cos(th));
      const ke = 0.5 * params.m * Math.max(0, vSq);
      gTvsTheta.pushSample(deg, [vSq >= 0 ? tVal : 0]);
      gVvsTheta.pushSample(deg, [v]);
      gEvsTheta.pushSample(deg, [ke, pe]);

      if (compareEnabled) {
        const gvSq = ghostParams.u * ghostParams.u - 2 * ghostParams.g * ghostParams.R * (1 - Math.cos(th));
        const gv = gvSq > 0 ? Math.sqrt(gvSq) : 0;
        const gtRaw = (ghostParams.m * gvSq) / ghostParams.R + ghostParams.m * ghostParams.g * Math.cos(th);
        gTvsTheta.pushGhostSample(deg, [gvSq >= 0 ? (rod ? gtRaw : Math.max(0, gtRaw)) : 0]);
        gVvsTheta.pushGhostSample(deg, [gv]);
        gEvsTheta.pushGhostSample(deg, [0.5 * ghostParams.m * Math.max(0, gvSq), ghostParams.m * ghostParams.g * ghostParams.R * (1 - Math.cos(th))]);
      }
    }
    updateThetaMarkers();
    for (const g of curveGraphs) g.render();
  }

  function updateThetaMarkers() {
    const thDeg = normDeg360((state.theta * 180) / Math.PI);
    gTvsTheta.setMarker(thDeg, [state.tension]);
    gVvsTheta.setMarker(thDeg, [state.speed]);
    gEvsTheta.setMarker(thDeg, [state.ke, state.pe]);
  }

  function renderUMapCanvas() {
    const rect = uMapCanvas.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;
    const dpr = window.devicePixelRatio || 1;
    const W = rect.width;
    const H = rect.height;
    if (uMapCanvas.width !== Math.round(W * dpr) || uMapCanvas.height !== Math.round(H * dpr)) {
      uMapCanvas.width = Math.round(W * dpr);
      uMapCanvas.height = Math.round(H * dpr);
    }
    const isDark =
      root.getAttribute('data-theme') === 'dark' ||
      (root.getAttribute('data-theme') !== 'light' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);

    uMapCtx.save();
    uMapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    uMapCtx.fillStyle = isDark ? '#0f172a' : '#ffffff';
    uMapCtx.fillRect(0, 0, W, H);

    const rod = isRod(params);
    const uHoriz = Math.sqrt(2 * params.g * params.R);
    const uRodMin = Math.sqrt(4 * params.g * params.R);
    const uLoopMin = Math.sqrt(5 * params.g * params.R);
    const uMax = Math.max(params.u * 1.15, Math.sqrt(7.2 * params.g * params.R), 10);

    const padL = 24;
    const padR = 24;
    const stripY = 40;
    const stripH = 44;
    const stripW = W - padL - padR;
    const toX = (u) => padL + (Math.min(uMax, Math.max(0, u)) / uMax) * stripW;

    if (rod) {
      const xCrit = toX(uRodMin);
      uMapCtx.fillStyle = 'rgba(234, 179, 8, 0.28)';
      uMapCtx.fillRect(padL, stripY, xCrit - padL, stripH);
      uMapCtx.fillStyle = 'rgba(22, 163, 74, 0.28)';
      uMapCtx.fillRect(xCrit, stripY, padL + stripW - xCrit, stripH);
    } else {
      const xH = toX(uHoriz);
      const xC = toX(uLoopMin);
      uMapCtx.fillStyle = 'rgba(234, 179, 8, 0.28)';
      uMapCtx.fillRect(padL, stripY, xH - padL, stripH);
      uMapCtx.fillStyle = 'rgba(234, 88, 12, 0.30)';
      uMapCtx.fillRect(xH, stripY, xC - xH, stripH);
      uMapCtx.fillStyle = 'rgba(22, 163, 74, 0.28)';
      uMapCtx.fillRect(xC, stripY, padL + stripW - xC, stripH);
    }

    uMapCtx.strokeStyle = isDark ? '#475569' : '#cbd5e1';
    uMapCtx.lineWidth = 1.4;
    uMapCtx.strokeRect(padL, stripY, stripW, stripH);

    // Zone text labels
    uMapCtx.font = '700 10.5px Inter, sans-serif';
    uMapCtx.textAlign = 'center';
    uMapCtx.textBaseline = 'middle';
    uMapCtx.fillStyle = isDark ? '#e2e8f0' : '#0f172a';
    if (rod) {
      uMapCtx.fillText('Pendulum', (padL + toX(uRodMin)) * 0.5, stripY + stripH * 0.5);
      uMapCtx.fillText('Full Circle', (toX(uRodMin) + padL + stripW) * 0.5, stripY + stripH * 0.5);
    } else {
      uMapCtx.fillText('Oscillate', (padL + toX(uHoriz)) * 0.5, stripY + stripH * 0.5);
      uMapCtx.fillText('Leaves (Slack)', (toX(uHoriz) + toX(uLoopMin)) * 0.5, stripY + stripH * 0.5);
      uMapCtx.fillText('Completes Loop', (toX(uLoopMin) + padL + stripW) * 0.5, stripY + stripH * 0.5);
    }

    // Threshold markers
    uMapCtx.font = '600 10px ui-monospace, monospace';
    uMapCtx.fillStyle = isDark ? '#94a3b8' : '#475569';
    uMapCtx.textBaseline = 'top';
    const marks = rod
      ? [{ u: uRodMin, lbl: `√4gR=${uRodMin.toFixed(1)}` }]
      : [
          { u: uHoriz, lbl: `√2gR=${uHoriz.toFixed(1)}` },
          { u: uLoopMin, lbl: `√5gR=${uLoopMin.toFixed(1)}` }
        ];
    for (const mk of marks) {
      const mx = toX(mk.u);
      uMapCtx.beginPath();
      uMapCtx.moveTo(mx, stripY);
      uMapCtx.lineTo(mx, stripY + stripH + 6);
      uMapCtx.stroke();
      uMapCtx.fillText(mk.lbl, mx, stripY + stripH + 8);
    }

    // Current u pin marker
    const curX = toX(params.u);
    uMapCtx.strokeStyle = '#2563eb';
    uMapCtx.fillStyle = '#2563eb';
    uMapCtx.lineWidth = 2.6;
    uMapCtx.beginPath();
    uMapCtx.moveTo(curX, stripY - 12);
    uMapCtx.lineTo(curX, stripY + stripH + 4);
    uMapCtx.stroke();
    uMapCtx.beginPath();
    uMapCtx.arc(curX, stripY - 14, 5, 0, Math.PI * 2);
    uMapCtx.fill();
    uMapCtx.textBaseline = 'bottom';
    uMapCtx.font = '700 11px ui-monospace, monospace';
    uMapCtx.fillText(`u = ${params.u.toFixed(1)} m/s`, Math.max(padL + 36, Math.min(W - padR - 36, curX)), stripY - 20);

    uMapCtx.restore();
  }

  function pushTimeSample() {
    gTvsTime.pushSample(state.t, [state.tension]);
    if (compareEnabled) {
      gTvsTime.pushGhostSample(ghostState.t, [ghostState.tension]);
    }
  }

  function clearTimeGraphs() {
    gTvsTime.clear(true);
    gTvsTime.clearGhost(true);
    pushTimeSample();
    gTvsTime.render();
  }

  // Projector, Smartboard, Recorder
  const projectorCtrl = initProjectorMode({
    toggleBtns: [document.getElementById('btn-projector'), document.getElementById('btn-projector-exit')],
    targetRoot: root,
    onToggle: () => {
      resizeCanvas();
      allGraphs.forEach((g) => g.resize());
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
    filename: 'vertical-circle.webm',
    onStateChange: (isRec) => {
      const btn = document.getElementById('btn-record');
      btn.textContent = isRec ? 'Stop Rec' : 'Record';
      btn.classList.toggle('btn--recording', isRec);
    },
    onError: (msg) => showToast(msg)
  });

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width >= 10 && rect.height >= 10) {
      canvasLayout = { width: rect.width, height: rect.height, dpr: window.devicePixelRatio || 1 };
      const tw = Math.round(canvasLayout.width * canvasLayout.dpr);
      const th = Math.round(canvasLayout.height * canvasLayout.dpr);
      if (canvas.width !== tw || canvas.height !== th) {
        canvas.width = tw;
        canvas.height = th;
      }
    }
    const fRect = fbdCanvas.getBoundingClientRect();
    if (fRect.width >= 10 && fRect.height >= 10) {
      const dpr = window.devicePixelRatio || 1;
      fbdCanvas.width = Math.round(fRect.width * dpr);
      fbdCanvas.height = Math.round(fRect.height * dpr);
    }
    renderUMapCanvas();
    renderAll();
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resizeCanvas).observe(stageEl);
    new ResizeObserver(resizeCanvas).observe(fbdCanvas);
  }
  window.addEventListener('resize', resizeCanvas);

  // Predict evaluation
  let predictionEvaluated = false;
  function evaluatePrediction() {
    if (predictionEvaluated) return;
    const pReg = predictRegimeSelect.value;
    const pTtop = parseFloat(predictTtopInput.value);
    if (!pReg && !Number.isFinite(pTtop)) return;

    predictionEvaluated = true;
    const ana = computeAnalytic(params);
    const actualReg = ana.regime === 'critical' ? 'complete' : ana.regime;
    const regOk = !pReg || pReg === actualReg;
    const tOk = !Number.isFinite(pTtop) || Math.abs(pTtop - ana.tTop) <= Math.max(0.5, Math.abs(ana.tTop) * 0.08);
    const allOk = regOk && tOk;
    predictFeedback.className = `predict-result ${allOk ? 'predict-result--ok' : 'predict-result--miss'}`;
    predictFeedback.innerHTML = allOk
      ? `<strong>Spot on!</strong> Outcome: <strong>${ana.regimeText}</strong> &bull; Theoretical T_top = <strong>${ana.tTop.toFixed(2)} N</strong>.`
      : `<strong>Actual:</strong> ${ana.regimeText}, theoretical T_top = <strong>${ana.tTop.toFixed(2)} N</strong>.`;
    predictFeedback.classList.remove('hidden');
  }

  function updateReadoutsAndUI() {
    const ana = computeAnalytic(params);
    const deg360 = normDeg360((state.theta * 180) / Math.PI);

    outTime.textContent = formatTime(state.t);
    outTheta.textContent = `${deg360.toFixed(1)}°`;
    outSpeed.textContent = formatWithUnit(state.speed, 'm/s');
    outOmega.textContent = formatWithUnit(state.omega, 'rad/s');
    outTension.textContent = `${formatNumber(state.tension, 2)} N`;
    outAc.textContent = `${formatNumber(state.ac, 2)} m/s²`;
    outAt.textContent = `${formatSigned(state.at, 'm/s²')}`;
    outFnet.textContent = `${formatNumber(state.fNet, 2)} N`;
    outEnergy.textContent = `${formatNumber(state.ke, 1)} / ${formatNumber(state.pe, 1)} / ${formatNumber(state.eTot, 2)} J`;
    outWg.textContent = `${formatSigned(state.workGravity, 'J')}`;
    outTopEq.textContent = `${formatNumber(ana.vTop, 2)} m/s, ${formatNumber(ana.tTop, 2)} N`;
    outLeaveEq.textContent = ana.willLeave ? `${ana.leaveDeg.toFixed(1)}° (v=${ana.vLeave.toFixed(2)} m/s)` : 'Does not leave';

    // Energy Bars
    const eRef = Math.max(1e-4, state.e0, 2 * params.m * params.g * params.R);
    barKE.style.width = `${Math.min(100, (state.ke / eRef) * 100).toFixed(1)}%`;
    barPE.style.width = `${Math.min(100, (state.pe / eRef) * 100).toFixed(1)}%`;
    barEtot.style.width = `${Math.min(100, (state.eTot / eRef) * 100).toFixed(1)}%`;
    valKEBar.textContent = `${formatNumber(state.ke, 1)} J`;
    valPEBar.textContent = `${formatNumber(state.pe, 1)} J`;
    valEtotBar.textContent = `${formatNumber(state.eTot, 1)} J`;
    const eErrPct = (Math.abs(state.eTot - state.e0) / Math.max(1e-6, state.e0)) * 100;
    energyLossBadge.className = `badge ${params.dragEnabled ? 'badge--core' : 'badge--foundation'}`;
    energyLossBadge.textContent = params.dragEnabled ? 'Air Drag ON' : `ΔE = ${eErrPct.toFixed(4)}%`;

    // 4 Key Points Summary
    kpUminBadge.textContent = `u_min = ${ana.uMin.toFixed(2)} m/s`;
    kpBottom.textContent = `${ana.tBottom.toFixed(1)} N`;
    kpSide.textContent = ana.tSide > 0 || isRod(params) ? `${ana.tSide.toFixed(1)} N` : 'Doesn’t reach';
    kpTop.textContent =
      ana.regime === 'complete' || ana.regime === 'critical' || isRod(params)
        ? `${ana.tTop.toFixed(1)} N`
        : 'Doesn’t reach';
    kpLeave.textContent = ana.willLeave ? `${ana.leaveDeg.toFixed(1)}° (T=0)` : 'None';

    // 4 Regimes Status Badge
    regimeBadge.className = `badge ${
      ana.regime === 'complete'
        ? 'badge--foundation'
        : ana.regime === 'critical'
          ? 'badge--core'
          : ana.regime === 'leave'
            ? 'badge--advanced'
            : 'badge--neutral'
    }`;
    regimeBadge.textContent = ana.regimeText;

    // Numerical vs Formula Indicator
    if (!params.dragEnabled) {
      const thRad = state.theta;
      const vSqAna = Math.max(0, state.e0 / (0.5 * params.m) - 2 * params.g * params.R * (1 - Math.cos(thRad)));
      const errV = state.flightMode === 'circle' ? Math.abs(state.speed - Math.sqrt(vSqAna)) : eErrPct;
      const exact = errV < 0.02;
      numVsFormulaPill.className = `check-pill ${exact ? '' : 'check-pill--warn'}`;
      numVsFormulaPill.textContent = exact ? 'RK4 vs Formula: Exact' : `Δ=${errV.toFixed(3)}`;
    } else {
      numVsFormulaPill.className = 'check-pill';
      numVsFormulaPill.textContent = 'RK4 + Linear Drag';
    }

    // Stage Banner
    if (state.stopped) {
      stageBanner.className = 'stage-banner stage-banner--stop';
      stageBanner.textContent = state.stopReason;
    } else if (state.flightMode === 'projectile' && state.leaveInfo) {
      stageBanner.className = 'stage-banner stage-banner--eq';
      stageBanner.textContent = `Projectile flight! Left circle at θ_L = ${state.leaveInfo.thetaDeg.toFixed(1)}° (v = ${state.leaveInfo.speed.toFixed(2)} m/s)`;
    } else {
      stageBanner.className = 'stage-banner hidden';
      stageBanner.textContent = '';
    }

    // Formula Panel
    const modeTitle = params.mode === 'rod' ? 'Rigid Rod' : params.mode === 'track' ? 'Loop Track' : params.mode === 'bucket' ? (ana.isBridge ? 'Convex Bridge' : 'Water Bucket') : 'String';
    modeTypeBadge.textContent = modeTitle;
    formulaRegimeBadge.textContent = modeTitle;

    const uMinExpr = isRod(params) ? '√(4 g R)' : '√(5 g R)';
    formulaContent.innerHTML = `
      <div class="formula-step">
        <div class="formula-step__title">1. Critical Bottom Speed (${modeTitle})</div>
        <div class="formula-step__eq">
          u_min = ${uMinExpr} = <strong>${ana.uMin.toFixed(2)} m/s</strong><br>
          Current u = ${params.u.toFixed(2)} m/s &rarr; <strong>${ana.regimeText}</strong>
        </div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">2. Energy &amp; Tension at Angle θ</div>
        <div class="formula-step__eq">
          v² = u² − 2gR(1 − cos θ) = <strong>${(state.speed * state.speed).toFixed(2)} m²/s²</strong><br>
          T = mv²/R + mg cos θ = <strong>${state.tension.toFixed(2)} N</strong>
        </div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">3. Leaving Angle Check (T = 0)</div>
        <div class="formula-step__eq">
          cos θ_leave = (2gR − u²) / (3gR) = <strong>${
            ana.cosThetaLeave !== null ? `${ana.cosThetaLeave.toFixed(4)} (${ana.leaveDeg.toFixed(1)}°)` : 'N/A (stays on circle)'
          }</strong>
        </div>
      </div>
    `;
  }

  function renderAll() {
    draw(ctx, state, canvasLayout, {
      params,
      toggles: params,
      ghostState: compareEnabled ? ghostState : null,
      ghostParams: compareEnabled ? ghostParams : null,
      projector: projectorCtrl.isEnabled(),
      reducedMotion: Boolean(reducedMotionQuery && reducedMotionQuery.matches),
      particles,
      labeler
    });

    const fRect = fbdCanvas.getBoundingClientRect();
    if (fRect.width >= 10 && fRect.height >= 10) {
      drawFBD(fbdCtx, state, params, { width: fRect.width, height: fRect.height, dpr: window.devicePixelRatio || 1 }, projectorCtrl.isEnabled(), fbdLabeler);
    }
    updateReadoutsAndUI();
  }

  // Steppers & Simulation Loop
  const handleLeave = (info) => {
    if (!projectorCtrl.isEnabled() && !(reducedMotionQuery && reducedMotionQuery.matches)) {
      const gx = state.lastGeom.cx + info.x * state.lastGeom.scale;
      const gy = state.lastGeom.cy - info.y * state.lastGeom.scale;
      particles.spawnSparks(gx, gy, 10, VC_COLORS.accel, 0.9);
      if (params.mode === 'bucket' && params.bucketStyle === 'bucket') {
        particles.spawnDust(gx, gy, 14);
      }
    }
  };

  const mainStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (dt) => step(state, dt, params, { checkStops: true, onLeave: handleLeave })
  });
  const ghostStepper = createFixedStepper({
    fixedDt: DEFAULT_FIXED_DT,
    onStep: (dt) => step(ghostState, dt, ghostParams, { checkStops: true })
  });

  const simLoop = createSimLoop({
    onPhysicsFrame: (simDt, isSingle) => {
      if (isSingle) {
        mainStepper.stepExact(simDt);
        if (compareEnabled) ghostStepper.stepExact(simDt);
      } else {
        mainStepper.advance(simDt);
        if (compareEnabled) ghostStepper.advance(simDt);
      }
      particles.step(simDt);
      pushTimeSample();
      updateThetaMarkers();
      gTvsTime.render();
      gTvsTheta.render();
      gVvsTheta.render();
      gEvsTheta.render();
      return !state.stopped;
    },
    onRender: renderAll,
    onReset: () => {
      particles.clear();
      mainStepper.reset();
      ghostStepper.reset();
      resetState(state, params);
      resetState(ghostState, ghostParams);
      predictionEvaluated = false;
      predictFeedback.classList.add('hidden');
      populateThetaCurves();
      clearTimeGraphs();
      renderUMapCanvas();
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
  // Controls & Mode Switching
  // ========================================================================
  const sliderRefs = {};
  const toggleRefs = {};
  let presetSelect = null;
  let gravSelect = null;
  let startPosSelect = null;

  function onParamChanged() {
    ghostParams = { ...ghostParams, mode: params.mode, bucketStyle: params.bucketStyle, m: params.m, g: params.g, theta0: params.theta0, dragEnabled: params.dragEnabled, dragC: params.dragC };
    syncURLState(params, schema);
    simLoop.reset();
  }

  function setMode(nextMode) {
    params.mode = nextMode;
    for (const tb of modeTabs) {
      tb.setAttribute('aria-selected', String(tb.dataset.mode === nextMode));
    }
    buildParameterControls();
    onParamChanged();
  }

  for (const tb of modeTabs) {
    tb.addEventListener('click', () => setMode(tb.dataset.mode));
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

    if (params.mode === 'bucket') {
      const bVariant = createSelect({
        id: 'bucket-style-select',
        label: 'Mode 4 Apparatus',
        options: [
          { value: 'bucket', label: 'Bucket of Water (Full Vertical Loop)' },
          { value: 'bridge', label: 'Car on a Convex Bridge (Hill Crest)' }
        ],
        value: params.bucketStyle,
        onChange: (val) => {
          params.bucketStyle = val;
          params.theta0 = val === 'bridge' ? -45 : 0;
          sliderRefs.theta0?.setValue(params.theta0, false);
          onParamChanged();
        }
      });
      paramsControls.appendChild(bVariant.element);
    }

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
          onParamChanged();
        }
      });
      sliderRefs[key] = s;
      paramsControls.appendChild(s.element);
    };

    addSlider('m', 'Mass (m)', 'kg', 0.1, 10, 0.1, 2);
    addSlider('R', 'Radius (R)', 'm', 0.2, 3.0, 0.05, 2);
    addSlider('u', 'Speed at Bottom (u)', 'm/s', 0, 30, 0.1, 2);

    const gMatch = GRAVITY_PRESETS.find((gp) => gp.g !== null && Math.abs(gp.g - params.g) < 0.02);
    gravSelect = createSelect({
      id: 'grav-select',
      label: 'Gravity Preset (g)',
      options: GRAVITY_PRESETS.map((gp) => ({ value: gp.id, label: gp.label })),
      value: gMatch ? gMatch.id : 'custom',
      onChange: (val) => {
        const gp = GRAVITY_PRESETS.find((item) => item.id === val);
        if (gp && gp.g !== null) {
          params.g = gp.g;
          sliderRefs.g?.setValue(gp.g, false);
          onParamChanged();
        }
      }
    });
    paramsControls.appendChild(gravSelect.element);
    addSlider('g', 'Gravity (g)', 'm/s²', 0.5, 30, 0.01, 2);

    startPosSelect = createSelect({
      id: 'start-pos-select',
      label: 'Starting Angle Preset (or Drag Ball)',
      options: [
        { value: '0', label: 'Bottom (θ₀ = 0°)' },
        { value: '90', label: 'Side Horizontal (θ₀ = 90°)' },
        { value: '180', label: 'Top (θ₀ = 180°)' },
        { value: 'custom', label: 'Custom Angle' }
      ],
      value: [0, 90, 180].includes(Math.round(params.theta0)) ? String(Math.round(params.theta0)) : 'custom',
      onChange: (val) => {
        if (val === 'custom') return;
        params.theta0 = parseFloat(val);
        sliderRefs.theta0?.setValue(params.theta0, false);
        onParamChanged();
      }
    });
    paramsControls.appendChild(startPosSelect.element);
    addSlider('theta0', 'Start Angle (θ₀)', '°', -180, 180, 1, 1);

    const sub = document.createElement('div');
    sub.className = 'sub-group';
    const dragTog = createToggle({
      id: 'tog-drag',
      label: 'Air Drag (Linear)',
      checked: params.dragEnabled,
      onChange: (c) => {
        params.dragEnabled = c;
        dragCSlider.setDisabled(!c);
        onParamChanged();
      }
    });
    toggleRefs.dragEnabled = dragTog;
    const dragCSlider = createSliderInput({
      id: 'param-dragC',
      label: 'Drag Coefficient (c)',
      unit: 'N·s/m',
      min: 0,
      max: 1.5,
      step: 0.02,
      value: params.dragC,
      precision: 2,
      onChange: (v) => {
        params.dragC = v;
        onParamChanged();
      }
    });
    dragCSlider.setDisabled(!params.dragEnabled);
    sliderRefs.dragC = dragCSlider;
    sub.appendChild(dragTog.element);
    sub.appendChild(dragCSlider.element);
    paramsControls.appendChild(sub);
  }

  function buildVectorToggles() {
    vectorsBody.innerHTML = '';
    const items = [
      { key: 'showWeight', label: 'Weight (mg)', dot: VC_COLORS.weight },
      { key: 'showTension', label: 'Tension / Normal (T/N)', dot: VC_COLORS.tension },
      { key: 'showVelocity', label: 'Velocity (v)', dot: VC_COLORS.velocity },
      { key: 'showWeightComps', label: 'Weight components', dot: VC_COLORS.comp },
      { key: 'showNetForce', label: 'Net Force (F_net)', dot: VC_COLORS.net },
      { key: 'showAccel', label: 'Accel (a_c, a_t)', dot: VC_COLORS.accel },
      { key: 'showLabels', label: 'Vector labels', dot: '' }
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
      label: 'Overlay Ghost Mass Run',
      checked: compareEnabled,
      onChange: (c) => {
        compareEnabled = c;
        compareOptions.classList.toggle('hidden', !c);
        simLoop.reset();
      }
    });
    compareToggleWrap.appendChild(cmpTog.element);

    const gu = createSliderInput({
      id: 'ghost-u',
      label: 'Ghost Speed u',
      unit: 'm/s',
      min: 0,
      max: 30,
      step: 0.1,
      value: ghostParams.u,
      precision: 1,
      onChange: (v) => {
        ghostParams.u = v;
        ghostSummaryBadge.textContent = `Ghost: u=${ghostParams.u.toFixed(1)}, R=${ghostParams.R.toFixed(2)}`;
        simLoop.reset();
      }
    });
    const gr = createSliderInput({
      id: 'ghost-r',
      label: 'Ghost Radius R',
      unit: 'm',
      min: 0.2,
      max: 3.0,
      step: 0.05,
      value: ghostParams.R,
      precision: 2,
      onChange: (v) => {
        ghostParams.R = v;
        ghostSummaryBadge.textContent = `Ghost: u=${ghostParams.u.toFixed(1)}, R=${ghostParams.R.toFixed(2)}`;
        simLoop.reset();
      }
    });
    ghostControls.appendChild(gu.element);
    ghostControls.appendChild(gr.element);

    document.getElementById('btn-snapshot-ghost').addEventListener('click', () => {
      ghostParams = { ...params };
      gu.setValue(ghostParams.u, false);
      gr.setValue(ghostParams.R, false);
      ghostSummaryBadge.textContent = `Ghost: u=${ghostParams.u.toFixed(1)}, R=${ghostParams.R.toFixed(2)}`;
      simLoop.reset();
      showToast('Copied current parameters to Ghost');
    });
  }

  function applyParams(patch) {
    const prevMode = params.mode;
    Object.assign(params, patch);
    for (const tb of modeTabs) {
      tb.setAttribute('aria-selected', String(tb.dataset.mode === params.mode));
    }
    if (prevMode !== params.mode || patch.bucketStyle !== undefined) {
      buildParameterControls();
    } else {
      for (const [k, ctrl] of Object.entries(sliderRefs)) {
        if (params[k] !== undefined) ctrl.setValue(params[k], false);
      }
      for (const [k, ctrl] of Object.entries(toggleRefs)) {
        if (params[k] !== undefined) ctrl.setChecked(params[k]);
      }
      sliderRefs.dragC?.setDisabled(!params.dragEnabled);
    }
    onParamChanged();
  }

  function resetToDefaults() {
    applyParams(decodeStateFromURL(schema, ''));
    predictRegimeSelect.value = '';
    predictTtopInput.value = '';
    predictFeedback.classList.add('hidden');
    showToast('Simulation reset to defaults');
  }

  // Draggable Mass Around the Circle (Touch & Mouse)
  let draggingBall = false;
  canvas.addEventListener('pointerdown', (e) => {
    if (smartboard.isEnabled()) return;
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const gm = state.lastGeom;
    const bx = gm.cx + state.x * gm.scale;
    const by = gm.cy - state.posY * gm.scale;
    if (Math.hypot(px - bx, py - by) <= 44) {
      simLoop.pause();
      draggingBall = true;
      canvas.setPointerCapture(e.pointerId);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    labeler.setPointer(px, py);
    if (!draggingBall) return;
    const gm = state.lastGeom;
    const dx = px - gm.cx;
    const dy = py - gm.cy;
    const angRad = gm.bridge ? Math.atan2(dx, -dy) : Math.atan2(dx, dy);
    const deg = Math.round((angRad * 180) / Math.PI);
    params.theta0 = Math.max(-180, Math.min(180, deg));
    sliderRefs.theta0?.setValue(params.theta0, false);
    if (startPosSelect) startPosSelect.setValue('custom');
    onParamChanged();
  });

  const endBallDrag = () => {
    draggingBall = false;
  };
  canvas.addEventListener('pointerup', endBallDrag);
  canvas.addEventListener('pointercancel', endBallDrag);

  // Problems Tab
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
        <p class="problem-card__question">${prob.question}</p>
      `;

      const inputsWrap = document.createElement('div');
      inputsWrap.className = 'problem-inputs';
      const inputEls = {};
      for (const inp of prob.inputs) {
        const fld = document.createElement('div');
        fld.className = 'field';
        const id = `${prob.id}-${inp.key}`;
        fld.innerHTML = `<label for="${id}">${inp.label}</label><input id="${id}" type="number" step="0.01" placeholder="Enter value">`;
        inputEls[inp.key] = fld.querySelector('input');
        inputsWrap.appendChild(fld);
      }

      const actions = document.createElement('div');
      actions.className = 'problem-actions';
      const checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      checkBtn.className = 'btn btn--primary';
      checkBtn.textContent = 'Check Answer';

      const hintBtn = document.createElement('button');
      hintBtn.type = 'button';
      hintBtn.className = 'btn btn--ghost';
      hintBtn.textContent = 'Hint';

      const solBtn = document.createElement('button');
      solBtn.type = 'button';
      solBtn.className = 'btn btn--ghost';
      solBtn.textContent = 'Worked Solution';

      const setupBtn = document.createElement('button');
      setupBtn.type = 'button';
      setupBtn.className = 'btn';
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
        feedbackEl.textContent = allOk ? `All correct! (${msgs.join(' • ')})` : `Not quite yet (${msgs.join(' • ')})`;
      });

      hintBtn.addEventListener('click', () => hintEl.classList.toggle('hidden'));
      solBtn.addEventListener('click', () => solEl.classList.toggle('hidden'));
      setupBtn.addEventListener('click', () => {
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

  function switchView(view) {
    const isSim = view === 'sim';
    tabSim.setAttribute('aria-selected', String(isSim));
    tabProblems.setAttribute('aria-selected', String(!isSim));
    panelSim.classList.toggle('hidden', !isSim);
    panelProblems.classList.toggle('hidden', isSim);
    if (isSim) {
      resizeCanvas();
      allGraphs.forEach((g) => g.resize());
      renderUMapCanvas();
    }
  }

  tabSim.addEventListener('click', () => switchView('sim'));
  tabProblems.addEventListener('click', () => switchView('problems'));
  document.getElementById('btn-back-to-problems').addEventListener('click', () => {
    problemBanner.classList.add('hidden');
    switchView('problems');
  });

  btnPlay.addEventListener('click', () => {
    if (state.stopped) simLoop.reset();
    evaluatePrediction();
    simLoop.toggle();
  });
  btnReset.addEventListener('click', () => simLoop.reset());
  btnClearCanvas.addEventListener('click', () => {
    smartboard.clear();
    particles.clear();
    simLoop.pause();
    resetState(state, params);
    resetState(ghostState, ghostParams);
    predictRegimeSelect.value = '';
    predictTtopInput.value = '';
    predictFeedback.classList.add('hidden');
    predictionEvaluated = false;
    populateThetaCurves();
    clearTimeGraphs();
    renderAll();
    showToast('Cleared ink, trails & projectile path');
  });
  btnStep.addEventListener('click', () => {
    evaluatePrediction();
    simLoop.stepFrame();
  });
  speedRange.addEventListener('input', () => {
    const s = parseFloat(speedRange.value) || 1;
    speedValue.textContent = `${s.toFixed(2)}×`;
    simLoop.setSpeed(s);
  });

  document.getElementById('btn-predict-clear').addEventListener('click', () => {
    predictRegimeSelect.value = '';
    predictTtopInput.value = '';
    predictionEvaluated = false;
    predictFeedback.classList.add('hidden');
  });

  document.getElementById('btn-share').addEventListener('click', async () => {
    const { copied } = await copyShareURL(params, schema);
    showToast(copied ? 'Share URL copied to clipboard!' : 'URL updated in address bar');
  });
  document.getElementById('btn-screenshot').addEventListener('click', () => {
    const ok = captureCanvasPNG(canvas, 'vertical-circle.png', {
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
    allGraphs.forEach((g) => g.render());
    renderUMapCanvas();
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
        renderUMapCanvas();
      }
      if (!hidden && bodyId === 'fbd-body') resizeCanvas();
    });
  }
  wireCollapse('btn-collapse-graphs', 'graphs-body');
  wireCollapse('btn-collapse-fbd', 'fbd-body');
  wireCollapse('btn-collapse-vectors', 'vectors-body');
  wireCollapse('btn-collapse-predict', 'predict-body');

  window.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.code === 'Space') {
      e.preventDefault();
      if (state.stopped) simLoop.reset();
      evaluatePrediction();
      simLoop.toggle();
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      resetToDefaults();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      evaluatePrediction();
      simLoop.stepFrame();
    } else if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      projectorCtrl.toggle();
    } else if (e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      smartboard.toggle();
    } else if (e.key === '1') {
      setMode('string');
    } else if (e.key === '2') {
      setMode('rod');
    } else if (e.key === '3') {
      setMode('track');
    } else if (e.key === '4') {
      setMode('bucket');
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('../../../../sw.js').catch(() => {});
  }

  // Boot
  for (const tb of modeTabs) {
    tb.setAttribute('aria-selected', String(tb.dataset.mode === params.mode));
  }
  buildParameterControls();
  buildVectorToggles();
  buildCompareControls();
  buildProblemsTab();
  resizeCanvas();
  populateThetaCurves();
  clearTimeGraphs();
  renderUMapCanvas();
  renderAll();
}
