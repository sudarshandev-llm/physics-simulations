/**
 * customIncline.js — Interactive Visual Custom Workbench & Multi-Shape Rolling/Sliding Physics
 *
 * Features:
 *   - Multi-shape incline mechanics (RK4 dt = 1/240 s):
 *       * Rectangular Block (Box) & Wide Crate — pure Coulomb sliding + static hold
 *       * Circle (Solid Disk, I = 1/2 mR²) & Solid Sphere (I = 2/5 mR²) — pure rolling + slip-to-roll
 *       * Hollow Ring / Hoop (I = mR²) — slower rolling due to rotational inertia
 *       * Hexagon Roller — flat-face static lock below 30°, tumbles cleanly above 30°
 *   - 2-Segment Configurable Ramp (Upper Slope + Lower Run-out) with draggable top & hinge handles
 *   - Draggable Ice & Sandpaper friction patches along the track + optional elastic end bumper
 *   - Multi-touch smartboard support: 1-finger body/patch/hinge drag + 2-finger pinch to resize shape or tilt ramp
 *   - Shared collision-free vector labeling via vectors.js
 */

import { DEFAULT_FIXED_DT, createRK4Workspace, rk4Step } from '../../../../shared/js/integrator.js';
import { drawVector } from '../../../../shared/js/vectors.js';
import { formatNumber } from '../../../../shared/js/format.js';
import { drawLabBackdrop, drawBrushedMetalRect, drawWoodBlock, drawSphere3D } from '../../../../shared/js/labStudio.js';

export const INCLINE_SHAPES = [
  { id: 'circle', label: 'Circle (Disk ½mR²)', short: 'Circle', cFactor: 0.5, rolls: true, flatTipDeg: null, color: '#16a34a' },
  { id: 'box', label: 'Block (Slides)', short: 'Block', cFactor: 0, rolls: false, flatTipDeg: null, color: '#2563eb' },
  { id: 'sphere', label: 'Solid Sphere (⅖mR²)', short: 'Sphere', cFactor: 0.4, rolls: true, flatTipDeg: null, color: '#ea580c' },
  { id: 'ring', label: 'Hollow Ring (mR²)', short: 'Ring', cFactor: 1.0, rolls: true, flatTipDeg: null, color: '#7c3aed' },
  { id: 'hex', label: 'Hexagon Roller', short: 'Hex', cFactor: 0.52, rolls: true, flatTipDeg: 30, color: '#0284c7' },
  { id: 'crate', label: 'Wide Crate (Slides)', short: 'Crate', cFactor: 0, rolls: false, flatTipDeg: null, color: '#b45309' }
];

export const CUSTOM_TEMPLATES = [
  {
    id: 'ice-vs-sandpaper',
    label: 'Block + Ice & Sandpaper Patches',
    build: () => ({
      angle1: 34,
      len1: 5.2,
      angle2: 8,
      len2: 4.0,
      g: 9.8,
      muS: 0.35,
      muK: 0.26,
      bumperEnabled: false,
      bumperRestitution: 0.75,
      patches: [
        { id: 'p-ice', kind: 'ice', label: 'Ice', sStart: 1.5, sEnd: 4.0, muS: 0.04, muK: 0.03 },
        { id: 'p-sand', kind: 'rough', label: 'Sandpaper', sStart: 5.8, sEnd: 8.6, muS: 0.85, muK: 0.72 }
      ],
      bodies: [
        { id: 'b1', name: 'Block', shape: 'box', mass: 4.0, radius: 0.34, color: '#2563eb' }
      ]
    })
  },
  {
    id: 'sphere-roll',
    label: 'Solid Sphere (⅖mR²) on Two-Slope Ramp',
    build: () => ({
      angle1: 30,
      len1: 5.5,
      angle2: 6,
      len2: 3.5,
      g: 9.8,
      muS: 0.4,
      muK: 0.28,
      bumperEnabled: false,
      bumperRestitution: 0.72,
      patches: [],
      bodies: [
        { id: 'b1', name: 'Sphere', shape: 'sphere', mass: 3.0, radius: 0.34, color: '#ea580c' }
      ]
    })
  },
  {
    id: 'hex-threshold',
    label: 'Hexagon Roller on 32° vs 20° Ramp',
    build: () => ({
      angle1: 32,
      len1: 6.0,
      angle2: 0,
      len2: 3.0,
      g: 9.8,
      muS: 0.45,
      muK: 0.35,
      bumperEnabled: false,
      bumperRestitution: 0.7,
      patches: [],
      bodies: [
        { id: 'b1', name: 'Hex', shape: 'hex', mass: 4.0, radius: 0.36, color: '#0284c7' }
      ]
    })
  },
  {
    id: 'bumper-bounce',
    label: 'Crate + Two-Slope Ramp & Elastic Bumper',
    build: () => ({
      angle1: 38,
      len1: 5.4,
      angle2: 4,
      len2: 3.4,
      g: 9.8,
      muS: 0.25,
      muK: 0.14,
      bumperEnabled: true,
      bumperRestitution: 0.85,
      patches: [],
      bodies: [
        { id: 'b1', name: 'Crate', shape: 'crate', mass: 5.0, radius: 0.35, color: '#b45309' }
      ]
    })
  }
];

export function getShapeMeta(shapeId) {
  return INCLINE_SHAPES.find((s) => s.id === shapeId) || INCLINE_SHAPES[0];
}

export function defaultCustomSpec() {
  return {
    angle1: 32,
    len1: 5.5,
    angle2: 8,
    len2: 3.5,
    g: 9.8,
    muS: 0.38,
    muK: 0.26,
    hingeLoss: 0,
    bumperEnabled: false,
    bumperRestitution: 0.75,
    patches: [
      { id: 'p1', kind: 'rough', label: 'Sandpaper', sStart: 6.0, sEnd: 8.2, muS: 0.82, muK: 0.68 }
    ],
    bodies: [
      { id: 'b1', name: 'Block', shape: 'box', mass: 4.0, radius: 0.34, s0: 0.96, color: '#2563eb' }
    ]
  };
}

export function cloneCustomSpec(spec) {
  return JSON.parse(JSON.stringify(spec));
}

export function sanitizeCustomSpec(raw) {
  const base = defaultCustomSpec();
  if (!raw || typeof raw !== 'object') raw = base;

  const clampNum = (v, min, max, fallback) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };

  const angle1 = clampNum(raw.angle1, 2, 82, base.angle1);
  const len1 = clampNum(raw.len1, 2, 10, base.len1);
  const angle2 = clampNum(raw.angle2, 0, 55, base.angle2);
  const len2 = clampNum(raw.len2, 1.5, 8, base.len2);
  const g = clampNum(raw.g, 1, 30, base.g);
  const muS = clampNum(raw.muS, 0, 1.2, base.muS);
  const muK = Math.min(muS, clampNum(raw.muK, 0, 1.2, base.muK));
  const hingeLoss = clampNum(raw.hingeLoss, 0, 0.5, 0);
  const totalL = len1 + len2;

  const patches = Array.isArray(raw.patches)
    ? raw.patches.slice(0, 6).map((p, idx) => {
        const kind = p?.kind === 'ice' ? 'ice' : 'rough';
        const sStart = clampNum(p?.sStart, 0, Math.max(0.2, totalL - 0.6), 1.5);
        const width = clampNum((p?.sEnd ?? sStart + 1.8) - sStart, 0.8, totalL - sStart, 1.8);
        const pMuS = clampNum(p?.muS, 0, 1.2, kind === 'ice' ? 0.04 : 0.82);
        const pMuK = Math.min(pMuS, clampNum(p?.muK, 0, 1.2, kind === 'ice' ? 0.03 : 0.68));
        return {
          id: String(p?.id || `p${idx + 1}`),
          kind,
          label: String(p?.label || (kind === 'ice' ? 'Ice' : 'Sandpaper')),
          sStart: Number(sStart.toFixed(2)),
          sEnd: Number(Math.min(totalL, sStart + width).toFixed(2)),
          muS: Number(pMuS.toFixed(2)),
          muK: Number(pMuK.toFixed(2))
        };
      })
    : base.patches;

  const bodies = Array.isArray(raw.bodies) && raw.bodies.length > 0
    ? raw.bodies.slice(0, 1).map((b, idx) => {
        const meta = getShapeMeta(b?.shape);
        const radius = Number(clampNum(b?.radius, 0.18, 0.65, 0.34).toFixed(2));
        // The block starts 15-20% of the upper segment below the apex and is
        // clamped so its footprint never overhangs the top end or the hinge.
        const halfSpan = meta.id === 'box' || meta.id === 'crate' ? radius * 1.1 : radius;
        const startMax = Math.max(0.15, len1 - halfSpan - 0.03);
        const autoStart = Math.min(startMax, Math.max(0.1, len1 * 0.175));
        const rawS0 = b?.s0;
        const s0 = rawS0 === undefined || rawS0 === null || !Number.isFinite(Number(rawS0))
          ? autoStart
          : clampNum(rawS0, 0, startMax, autoStart);
        return {
          id: String(b?.id || `b${idx + 1}`),
          name: String(b?.name || meta.short),
          shape: meta.id,
          mass: Number(clampNum(b?.mass, 0.2, 20, 4.0).toFixed(2)),
          radius,
          s0: Number(s0.toFixed(2)),
          color: String(b?.color || meta.color)
        };
      })
    : base.bodies;

  return {
    angle1: Number(angle1.toFixed(1)),
    len1: Number(len1.toFixed(2)),
    angle2: Number(angle2.toFixed(1)),
    len2: Number(len2.toFixed(2)),
    g: Number(g.toFixed(2)),
    muS: Number(muS.toFixed(2)),
    muK: Number(muK.toFixed(2)),
    hingeLoss: Number(hingeLoss.toFixed(3)),
    bumperEnabled: Boolean(raw.bumperEnabled),
    bumperRestitution: Number(clampNum(raw.bumperRestitution, 0.2, 1.0, base.bumperRestitution).toFixed(2)),
    patches,
    bodies
  };
}

/**
 * Exact 2-segment track geometry in world meters:
 *   - Bottom end (`s = L1 + L2`) sits `endClearM` above the ground line so the
 *     plank never scrapes the floor; the bumper/foot drops to the ground.
 *   - Hinge (`s = L1`) joins Segment 1 and Segment 2 cleanly
 *   - Visual top apex extends `topLeadM` above `s = 0` so bodies never start at a sharp tip
 */
export function getTrackGeom(spec) {
  const rad1 = (spec.angle1 * Math.PI) / 180;
  const rad2 = (spec.angle2 * Math.PI) / 180;
  const topLeadM = 0.72;
  const botLeadM = 0.52;
  const endClearM = 0.3;
  const totalL = spec.len1 + spec.len2;

  const endX = botLeadM * Math.cos(rad2);
  const endY = Math.max(endClearM, botLeadM * Math.sin(rad2));
  const hingeX = endX + spec.len2 * Math.cos(rad2);
  const hingeY = endY + spec.len2 * Math.sin(rad2);
  const startX = hingeX + spec.len1 * Math.cos(rad1);
  const startY = hingeY + spec.len1 * Math.sin(rad1);
  const topX = startX + topLeadM * Math.cos(rad1);
  const topY = startY + topLeadM * Math.sin(rad1);

  return {
    rad1,
    rad2,
    topLeadM,
    botLeadM,
    endClearM,
    totalL,
    pivotX: 0,
    pivotY: 0,
    endX,
    endY,
    hingeX,
    hingeY,
    startX,
    startY,
    topX,
    topY
  };
}

export function pointAlongTrack(geom, spec, s) {
  const clamped = Math.max(-geom.topLeadM, Math.min(geom.totalL + geom.botLeadM, s));
  if (clamped <= spec.len1) {
    const u = spec.len1 - clamped;
    return {
      x: geom.hingeX + u * Math.cos(geom.rad1),
      y: geom.hingeY + u * Math.sin(geom.rad1),
      rad: geom.rad1,
      angleDeg: spec.angle1,
      seg: 1
    };
  }
  const u = geom.totalL - clamped;
  return {
    x: geom.endX + u * Math.cos(geom.rad2),
    y: geom.endY + u * Math.sin(geom.rad2),
    rad: geom.rad2,
    angleDeg: spec.angle2,
    seg: 2
  };
}

function getLocalSurface(spec, s) {
  const isSeg1 = s <= spec.len1;
  const angleDeg = isSeg1 ? spec.angle1 : spec.angle2;
  let muS = spec.muS;
  let muK = spec.muK;
  let patchKind = null;
  for (const p of spec.patches) {
    if (s >= p.sStart && s <= p.sEnd) {
      muS = p.muS;
      muK = p.muK;
      patchKind = p.kind;
      break;
    }
  }
  return { angleDeg, rad: (angleDeg * Math.PI) / 180, muS, muK, patchKind };
}

function evalBodyDynamics(spec, b, s, v, omega) {
  const meta = getShapeMeta(b.shape);
  const surf = getLocalSurface(spec, s);
  const m = b.mass;
  const R = b.radius;
  const g = spec.g;
  const sinT = Math.sin(surf.rad);
  const cosT = Math.cos(surf.rad);
  const N = Math.max(0, m * g * cosT);
  const driving = m * g * sinT;

  if (!meta.rolls) {
    let friction = 0;
    let regime = 'none';
    if (surf.muS <= 1e-9 && surf.muK <= 1e-9) {
      friction = 0;
      regime = 'frictionless';
    } else if (Math.abs(v) < 1e-6) {
      if (Math.abs(driving) <= surf.muS * N + 1e-9) {
        friction = -driving;
        regime = 'static';
      } else {
        friction = -Math.sign(driving) * surf.muK * N;
        regime = 'sliding';
      }
    } else {
      friction = -Math.sign(v) * surf.muK * N;
      regime = 'sliding';
    }
    const fNet = driving + friction;
    return {
      N,
      driving,
      friction,
      fNet,
      a: fNet / m,
      alpha: 0,
      heatPower: Math.abs(friction * v),
      regime,
      angleDeg: surf.angleDeg
    };
  }

  // Hexagon / faceted polygon rests statically on flat face up to flatTipDeg (30 deg) when stationary
  if (meta.flatTipDeg && surf.angleDeg <= meta.flatTipDeg + 1e-6 && Math.abs(v) < 0.04 && Math.abs(omega * R) < 0.04) {
    return {
      N,
      driving,
      friction: -driving,
      fNet: 0,
      a: 0,
      alpha: 0,
      heatPower: 0,
      regime: 'flat-lock',
      angleDeg: surf.angleDeg
    };
  }

  const c = meta.cFactor;
  const I = c * m * R * R;
  const fReq = (-driving * c) / (1 + c);
  const vSlip = v - omega * R;

  let friction = 0;
  let a = 0;
  let alpha = 0;
  let heatPower = 0;
  let regime = 'rolling';

  if (Math.abs(vSlip) <= 1e-4 && Math.abs(fReq) <= surf.muS * N + 1e-9) {
    // Pure rolling without slipping -> zero heat dissipation
    friction = fReq;
    a = driving / (m * (1 + c));
    alpha = a / R;
    heatPower = 0;
    regime = 'rolling';
  } else {
    const sgnSlip = Math.abs(vSlip) > 1e-6 ? Math.sign(vSlip) : Math.sign(driving);
    friction = -sgnSlip * surf.muK * N;
    a = (driving + friction) / m;
    alpha = (-friction * R) / Math.max(1e-9, I);
    heatPower = Math.abs(friction * vSlip);
    regime = surf.muK > 1e-6 ? 'slipping' : 'frictionless';
  }

  return {
    N,
    driving,
    friction,
    fNet: driving + friction,
    a,
    alpha,
    heatPower,
    regime,
    angleDeg: surf.angleDeg
  };
}

export function createCustomState(spec) {
  const geom = getTrackGeom(spec);
  const bs = spec.bodies.map((b) => {
    const pt = pointAlongTrack(geom, spec, b.s0);
    const meta = getShapeMeta(b.shape);
    const dyn = evalBodyDynamics(spec, b, b.s0, 0, 0);
    const pe = b.mass * spec.g * pt.y;
    return {
      id: b.id,
      shape: b.shape,
      name: b.name,
      mass: b.mass,
      radius: b.radius,
      color: b.color,
      s: b.s0,
      v: 0,
      omega: 0,
      phi: 0,
      a: dyn.a,
      alpha: dyn.alpha,
      normal: dyn.N,
      friction: dyn.friction,
      fNet: dyn.fNet,
      regime: dyn.regime,
      angleDeg: pt.angleDeg,
      rolls: meta.rolls,
      cFactor: meta.cFactor,
      ke: 0,
      keRot: 0,
      pe,
      heat: 0,
      hingeLossTotal: 0,
      totalE: pe,
      initialE: pe,
      finished: false,
      finishTime: null,
      finishRank: null,
      y: new Float64Array(5),
      rk4: createRK4Workspace(5)
    };
  });

  return {
    t: 0,
    stopped: false,
    stopMsg: '',
    finishCounter: 0,
    bodies: bs,
    lastTransform: {
      scale: 60,
      originPx: 100,
      groundPx: 380,
      topPxX: 400,
      topPxY: 120,
      hingePxX: 240,
      hingePxY: 320
    }
  };
}

export function resetCustomState(state, spec) {
  const fresh = createCustomState(spec);
  const keepTransform = state.lastTransform;
  Object.assign(state, fresh);
  if (keepTransform) state.lastTransform = keepTransform;
  return state;
}

export function stepCustom(state, dt, spec, { checkStops = true } = {}) {
  if (state.stopped || !spec.bodies.length) return state;

  const geom = getTrackGeom(spec);
  const totalL = geom.totalL;
  let allStopped = true;

  for (let i = 0; i < spec.bodies.length; i++) {
    const bSpec = spec.bodies[i];
    const bs = state.bodies[i];
    if (!bs || bs.finished) continue;

    allStopped = false;
    const prevS = bs.s;
    const prevV = bs.v;
    const prevOmega = bs.omega;
    const prevPhi = bs.phi;
    const prevHeat = bs.heat;
    const prevSlip = bs.v - bs.omega * bSpec.radius;

    // RK4 on [s, v, omega, phi, heat]
    const deriv = (y, _t, out) => {
      const curS = Math.max(0, Math.min(totalL, y[0]));
      const curV = y[1];
      const curW = y[2];
      const d = evalBodyDynamics(spec, bSpec, curS, curV, curW);
      out[0] = curV;
      out[1] = d.a;
      out[2] = d.alpha;
      out[3] = curW;
      out[4] = d.heatPower;
    };

    const copyYToBody = () => {
      bs.s = bs.y[0];
      bs.v = bs.y[1];
      bs.omega = bs.y[2];
      bs.phi = bs.y[3];
      bs.heat = bs.y[4];
    };
    const integrate = (h, fn = deriv) => {
      rk4Step(bs.y, state.t, h, fn, bs.rk4, null);
      copyYToBody();
    };

    bs.y[0] = prevS;
    bs.y[1] = bs.v;
    bs.y[2] = bs.omega;
    bs.y[3] = bs.phi;
    bs.y[4] = bs.heat;
    integrate(dt);

    // Hinge crossing: split the step at the exact interpolated crossing time,
    // keep the tangential speed (the track rotates the velocity direction), and
    // apply the optional hinge energy loss exactly at the joint.
    const crossedHinge =
      (prevS < spec.len1 && bs.s >= spec.len1 && bs.s > prevS) ||
      (prevS > spec.len1 && bs.s <= spec.len1 && bs.s < prevS);
    if (crossedHinge && dt > 0) {
      // Root-find the exact instant the body reaches the hinge, instead of
      // linearly interpolating s over the step. The slope change makes a
      // linear estimate noticeably wrong at high speed.
      const movingUp = bs.s > prevS;
      // Freeze the dynamics on the incoming segment so RK4 stages straddling
      // the joint never sample the other slope's force.
      const derivIncoming = (y, _t, out) => {
        const rawS = Math.max(0, Math.min(totalL, y[0]));
        const curS = movingUp
          ? Math.min(rawS, spec.len1)
          : Math.max(rawS, spec.len1 + 1e-9);
        const d = evalBodyDynamics(spec, bSpec, curS, y[1], y[2]);
        out[0] = y[1];
        out[1] = d.a;
        out[2] = d.alpha;
        out[3] = y[2];
        out[4] = d.heatPower;
      };
      const probeAt = (h) => {
        const yProbe = [prevS, prevV, prevOmega, prevPhi, prevHeat];
        rk4Step(yProbe, state.t, h, derivIncoming, bs.rk4, null);
        return yProbe[0];
      };
      let lo = 0;
      let hi = dt;
      for (let k = 0; k < 30; k++) {
        const mid = (lo + hi) * 0.5;
        const sMid = probeAt(mid);
        if ((movingUp && sMid < spec.len1) || (!movingUp && sMid > spec.len1)) lo = mid;
        else hi = mid;
      }
      const dt1 = (lo + hi) * 0.5;
      const dt2 = Math.max(0, dt - dt1);

      bs.y[0] = prevS;
      bs.y[1] = prevV;
      bs.y[2] = prevOmega;
      bs.y[3] = prevPhi;
      bs.y[4] = prevHeat;
      if (dt1 > 0) integrate(dt1, derivIncoming);
      // Step just past the joint into the new segment so RK4 picks the new
      // slope angle immediately (the joint itself is shared by both).
      const sideEps = 1e-9;
      bs.s = spec.len1 + (movingUp ? sideEps : -sideEps);
      bs.y[0] = bs.s;

      const loss = Math.max(0, Math.min(0.5, Number(spec.hingeLoss) || 0));
      if (loss > 0) {
        const rotInertia = bs.rolls
          ? bs.cFactor * bSpec.mass * bSpec.radius * bSpec.radius
          : 0;
        const keBefore = 0.5 * bSpec.mass * bs.v * bs.v + 0.5 * rotInertia * bs.omega * bs.omega;
        const factor = Math.sqrt(1 - loss);
        bs.v *= factor;
        if (bs.rolls) bs.omega *= factor;
        const keAfter = 0.5 * bSpec.mass * bs.v * bs.v + 0.5 * rotInertia * bs.omega * bs.omega;
        const lost = Math.max(0, keBefore - keAfter);
        bs.heat += lost;
        bs.hingeLossTotal = (bs.hingeLossTotal || 0) + lost;
      }

      if (dt2 > 0) {
        bs.y[1] = bs.v;
        bs.y[2] = bs.omega;
        bs.y[3] = bs.phi;
        bs.y[4] = bs.heat;
        integrate(dt2);
      }
    }

    // Zero-jitter static snapping for sliding bodies when velocity crosses zero
    if (!bs.rolls) {
      if ((prevV > 0 && bs.v <= 0) || (prevV < 0 && bs.v >= 0) || Math.abs(bs.v) < 1e-6) {
        const d0 = evalBodyDynamics(spec, bSpec, bs.s, 0, 0);
        if (d0.regime === 'static') {
          bs.v = 0;
        }
      }
    } else {
      // Smooth slip-to-roll lock when v - omega*R crosses zero cleanly
      const nextSlip = bs.v - bs.omega * bSpec.radius;
      if ((prevSlip > 0 && nextSlip <= 0) || (prevSlip < 0 && nextSlip >= 0)) {
        const dynCheck = evalBodyDynamics(spec, bSpec, bs.s, bs.v, bs.v / bSpec.radius);
        if (dynCheck.regime === 'rolling') {
          bs.omega = bs.v / bSpec.radius;
        }
      }
      if (bs.flatTipDeg && Math.abs(bs.v) < 0.04) {
        const dFlat = evalBodyDynamics(spec, bSpec, bs.s, 0, 0);
        if (dFlat.regime === 'flat-lock') {
          bs.v = 0;
          bs.omega = 0;
        }
      }
    }

    // Track ends (top or bottom + optional bumper bounce)
    if (bs.s < 0) {
      bs.s = 0;
      bs.v = 0;
      bs.omega = 0;
    } else if (checkStops && bs.s >= totalL) {
      bs.s = totalL;
      if (spec.bumperEnabled && bs.v > 0.18) {
        const e = spec.bumperRestitution;
        const rotFactor = 1 + (bs.rolls ? bs.cFactor : 0);
        const keBefore = 0.5 * rotFactor * bSpec.mass * bs.v * bs.v;
        bs.v = -bs.v * e;
        if (bs.rolls) bs.omega = bs.v / bSpec.radius;
        const keAfter = 0.5 * rotFactor * bSpec.mass * bs.v * bs.v;
        bs.heat += Math.max(0, keBefore - keAfter);
      } else {
        bs.v = 0;
        bs.omega = 0;
        bs.finished = true;
        bs.finishTime = state.t + dt;
        state.finishCounter += 1;
        bs.finishRank = state.finishCounter;
      }
    }

    const pt = pointAlongTrack(geom, spec, bs.s);
    const dyn = evalBodyDynamics(spec, bSpec, bs.s, bs.v, bs.omega);
    const keTrans = 0.5 * bSpec.mass * bs.v * bs.v;
    const keRot = bs.rolls ? 0.5 * (bs.cFactor * bSpec.mass * bSpec.radius * bSpec.radius) * bs.omega * bs.omega : 0;
    const pe = bSpec.mass * spec.g * pt.y;

    bs.a = dyn.a;
    bs.alpha = dyn.alpha;
    bs.normal = dyn.N;
    bs.friction = dyn.friction;
    bs.fNet = dyn.fNet;
    bs.regime = dyn.regime;
    bs.angleDeg = pt.angleDeg;
    bs.ke = keTrans + keRot;
    bs.keRot = keRot;
    bs.pe = pe;
    bs.totalE = bs.ke + bs.pe + bs.heat;
  }

  state.t += dt;

  // Check if all objects either finished or are statically locked at rest
  const allStationary = state.bodies.every((bs) => {
    if (bs.finished) return true;
    const idleRegime = bs.regime === 'static' || bs.regime === 'flat-lock';
    return idleRegime && Math.abs(bs.v) < 1e-6 && Math.abs(bs.a) < 1e-6;
  });

  if (checkStops && (allStopped || (allStationary && state.t > 0.15))) {
    state.stopped = true;
    const leaders = state.bodies
      .filter((b) => b.finishRank !== null)
      .sort((a, b) => a.finishRank - b.finishRank)
      .map((b) => `${b.finishRank}. ${b.name} (${b.finishTime.toFixed(2)}s)`);
    state.stopMsg = leaders.length > 0 ? `Finished: ${leaders.join('  •  ')}` : 'All objects held at rest on slope';
  }

  return state;
}

/**
 * Automated 60s RK4 energy conservation test on a rolling Solid Disk + two-segment ramp.
 */
export function runCustomEnergyConservationTest() {
  const testSpec = sanitizeCustomSpec({
    angle1: 30,
    len1: 6,
    angle2: 10,
    len2: 6,
    g: 9.8,
    muS: 0.6,
    muK: 0.4,
    bumperEnabled: false,
    patches: [],
    bodies: [{ id: 't1', name: 'Disk', shape: 'circle', mass: 4, radius: 0.35, s0: 0 }]
  });
  const st = createCustomState(testSpec);
  const e0 = st.bodies[0].initialE;
  let maxRelDrift = 0;
  const steps = Math.round(1.6 / DEFAULT_FIXED_DT);
  for (let i = 0; i < steps; i++) {
    stepCustom(st, DEFAULT_FIXED_DT, testSpec, { checkStops: false });
    const b = st.bodies[0];
    const drift = Math.abs(b.totalE - e0) / Math.max(1e-9, e0);
    if (drift > maxRelDrift) maxRelDrift = drift;
  }
  return { maxRelativeDrift: maxRelDrift, passed: maxRelDrift < 1e-4 };
}

/**
 * Frictionless block released from the top of the two-segment track.
 * Checks RK4 total-energy conservation across the hinge (< 0.01%) and that the
 * final speed matches sqrt(2gh) for the actual height drop.
 */
export function runInclineHingeTest(overrides = {}) {
  const spec = sanitizeCustomSpec({
    angle1: 30,
    len1: 4,
    angle2: 10,
    len2: 4,
    g: 9.8,
    muS: 0,
    muK: 0,
    hingeLoss: 0,
    bumperEnabled: false,
    patches: [],
    bodies: [{ id: 'hinge-test', name: 'Block', shape: 'box', mass: 2, radius: 0.3, s0: 0 }],
    ...overrides
  });
  const geom = getTrackGeom(spec);
  const state = createCustomState(spec);
  const body = state.bodies[0];
  const startPt = pointAlongTrack(geom, spec, body.s);
  const endPt = pointAlongTrack(geom, spec, geom.totalL);
  const e0 = body.totalE;
  let maxRelDrift = 0;
  let vEnd = null;
  let crossedHinge = false;
  const maxSteps = Math.ceil(30 / DEFAULT_FIXED_DT);

  for (let i = 0; i < maxSteps; i++) {
    const prevS = body.s;
    const prevV = body.v;
    const wasUpper = prevS < spec.len1;
    stepCustom(state, DEFAULT_FIXED_DT, spec, { checkStops: false });
    if (wasUpper !== (body.s < spec.len1)) crossedHinge = true;

    if (body.s >= geom.totalL - 1e-12) {
      const ds = body.s - prevS;
      const frac = Math.abs(ds) > 1e-12
        ? Math.max(0, Math.min(1, (geom.totalL - prevS) / ds))
        : 1;
      vEnd = prevV + frac * (body.v - prevV);
      const eEnd = 0.5 * body.mass * vEnd * vEnd + body.mass * spec.g * endPt.y + body.heat;
      maxRelDrift = Math.max(maxRelDrift, Math.abs(eEnd - e0) / Math.max(1e-9, Math.abs(e0)));
      break;
    }
    maxRelDrift = Math.max(maxRelDrift, Math.abs(body.totalE - e0) / Math.max(1e-9, Math.abs(e0)));
  }

  const h = startPt.y - endPt.y;
  const vExpected = Math.sqrt(Math.max(0, 2 * spec.g * h));
  const speedErr = vEnd === null ? Infinity : Math.abs(vEnd - vExpected) / Math.max(1e-9, vExpected);

  return {
    name: `${spec.angle1.toFixed(0)}° → ${spec.angle2.toFixed(0)}°`,
    h,
    maxRelDriftPct: maxRelDrift * 100,
    vEnd: vEnd ?? NaN,
    vExpected,
    speedErrPct: speedErr * 100,
    crossedHinge,
    passed: crossedHinge && vEnd !== null && maxRelDrift < 1e-4 && speedErr < 1e-4
  };
}

export function runInclineHingeTests() {
  const cases = [
    { angle1: 30, len1: 4, angle2: 10, len2: 4 },
    { angle1: 25, len1: 5, angle2: 0, len2: 3.5 },
    { angle1: 40, len1: 3.5, angle2: 20, len2: 3 }
  ];
  const results = cases.map((c, idx) => ({ index: idx + 1, ...runInclineHingeTest(c) }));
  return { allPass: results.every((r) => r.passed), results };
}

export function getCustomSummary(state, spec, selected) {
  const selBodyIdx =
    selected?.type === 'body' ? state.bodies.findIndex((b) => b.id === selected.id) : 0;
  const b = state.bodies[selBodyIdx >= 0 ? selBodyIdx : 0] || state.bodies[0];
  if (!b) return null;
  const bSpec = spec.bodies.find((x) => x.id === b.id) || spec.bodies[0];
  return { b, bSpec };
}

export function hitTestCustomElement(spec, state, px, py) {
  const geom = getTrackGeom(spec);
  const { scale, originPx, groundPx, topPxX, topPxY, hingePxX, hingePxY } = state.lastTransform;
  const toPxX = (mx) => originPx + mx * scale;
  const toPxY = (my) => groundPx - my * scale;

  // 1. Check shape bodies (frontmost first)
  for (let i = state.bodies.length - 1; i >= 0; i--) {
    const bs = state.bodies[i];
    const bSpec = spec.bodies[i];
    const pt = pointAlongTrack(geom, spec, bs.s);
    const laneOffsetPx = i * 3;
    const rPx = Math.max(16, bSpec.radius * scale);
    const bx = toPxX(pt.x) - Math.sin(pt.rad) * (rPx + laneOffsetPx);
    const by = toPxY(pt.y) - Math.cos(pt.rad) * (rPx + laneOffsetPx);
    if (Math.hypot(px - bx, py - by) <= Math.max(26, rPx + 10)) {
      return { type: 'body', id: bs.id };
    }
  }

  // 2. Top corner drag handle
  if (Math.hypot(px - topPxX, py - topPxY) <= 28) {
    return { type: 'top-handle', id: 'top' };
  }

  // 3. Hinge handle between segment 1 and segment 2
  if (Math.hypot(px - hingePxX, py - hingePxY) <= 26) {
    return { type: 'hinge-handle', id: 'hinge' };
  }

  // 4. Surface patches along track
  for (const patch of spec.patches) {
    const midS = 0.5 * (patch.sStart + patch.sEnd);
    const pt = pointAlongTrack(geom, spec, midS);
    const ppx = toPxX(pt.x);
    const ppy = toPxY(pt.y);
    if (Math.hypot(px - ppx, py - ppy) <= Math.max(28, (patch.sEnd - patch.sStart) * 0.45 * scale)) {
      return { type: 'patch', id: patch.id };
    }
  }

  return null;
}

function drawShapeSprite(ctx, x, y, rPx, rotRad, spec, opts) {
  const { isSel, finishRank, projector } = opts;
  const color = spec.color || '#2563eb';
  const meta = getShapeMeta(spec.shape);

  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotRad);

  if (isSel) {
    ctx.save();
    ctx.strokeStyle = '#0ea5e9';
    ctx.lineWidth = 3;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.arc(0, 0, rPx + 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  if (meta.id === 'box' || meta.id === 'crate') {
    const w = meta.id === 'crate' ? rPx * 2.5 : rPx * 2.1;
    const h = meta.id === 'crate' ? rPx * 1.45 : rPx * 1.85;
    drawWoodBlock(ctx, -w * 0.5, -h * 0.5, w, h, {
      radius: 4,
      accentColor: color,
      projector
    });
    if (!projector) {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
      ctx.beginPath();
      ctx.roundRect(-20, -9.5, 40, 19, 4);
      ctx.fill();
    }
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${projector ? 12 : 10.5}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${spec.mass.toFixed(1)}kg`, 0, 0.5);
  } else if (meta.id === 'circle') {
    // Solid Circle / Disk with rotating spoke cross so roll rotation is unmistakable
    ctx.fillStyle = color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, rPx, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(-rPx * 0.72, 0);
    ctx.lineTo(rPx * 0.72, 0);
    ctx.moveTo(0, -rPx * 0.72);
    ctx.lineTo(0, rPx * 0.72);
    ctx.stroke();

    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(rPx * 0.55, 0, Math.max(2.5, rPx * 0.16), 0, Math.PI * 2);
    ctx.fill();
  } else if (meta.id === 'sphere') {
    drawSphere3D(ctx, 0, 0, rPx, {
      color,
      angle: 0,
      label: `${spec.mass.toFixed(1)}kg`,
      projector
    });
  } else if (meta.id === 'ring') {
    // Hollow Ring / Hoop with thick rim and spoke marker
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(5, rPx * 0.34);
    ctx.beginPath();
    ctx.arc(0, 0, rPx * 0.82, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, rPx, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(rPx * 0.82, 0, Math.max(2.5, rPx * 0.16), 0, Math.PI * 2);
    ctx.fill();
  } else if (meta.id === 'hex') {
    ctx.fillStyle = color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3 + Math.PI / 6;
      const hx = Math.cos(a) * rPx;
      const hy = Math.sin(a) * rPx;
      if (k === 0) ctx.moveTo(hx, hy);
      else ctx.lineTo(hx, hy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(3, rPx * 0.28), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();

  // Rank badge or compact name chip cleanly outside rotation
  if (finishRank !== null) {
    ctx.save();
    ctx.fillStyle = '#16a34a';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x + rPx * 0.8, y - rPx * 0.85, projector ? 11 : 9.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${projector ? 11 : 9.5}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`#${finishRank}`, x + rPx * 0.8, y - rPx * 0.85);
    ctx.restore();
  }
}

export function drawCustom(ctx, state, spec, layout, opts) {
  const { width, height, dpr } = layout;
  const { toggles, selected, labeler, projector = false, lockedTransform = null, themeStyles } = opts;

  const bgColor = themeStyles.bgCanvas;
  const structColor = themeStyles.structure;
  const mutedColor = themeStyles.textMuted;
  const floorColor = themeStyles.floor;
  const labelBg = projector ? 'rgba(7, 13, 28, 0.94)' : themeStyles.labelBg;
  const isDark =
    projector ||
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (document.documentElement.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const geom = getTrackGeom(spec);
  const padTop = projector ? 76 : 64;
  const padBottom = projector ? 106 : 94;
  const padLeft = width < 460 ? 28 : 44;
  const availW = Math.max(120, width - padLeft * 2);
  const availH = Math.max(110, height - padTop - padBottom);

  const scale = lockedTransform
    ? lockedTransform.scale
    : Math.min(availW / Math.max(2, geom.topX), availH / Math.max(1.5, geom.topY + 0.8));
  const rampW = geom.topX * scale;
  const originPx = lockedTransform
    ? lockedTransform.originPx
    : Math.max(padLeft, Math.round((width - rampW) * 0.46));
  const groundPx = lockedTransform ? lockedTransform.groundPx : height - padBottom;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawLabBackdrop(ctx, width, height, { style: 'studio', isDark, projector, groundY: groundPx });

  const toPxX = (mx) => originPx + mx * scale;
  const toPxY = (my) => groundPx - my * scale;

  state.lastTransform.scale = scale;
  state.lastTransform.originPx = originPx;
  state.lastTransform.groundPx = groundPx;
  state.lastTransform.topPxX = toPxX(geom.topX);
  state.lastTransform.topPxY = toPxY(geom.topY);
  state.lastTransform.hingePxX = toPxX(geom.hingeX);
  state.lastTransform.hingePxY = toPxY(geom.hingeY);

  const pPivotX = toPxX(0);
  const pPivotY = toPxY(0);
  const pEndX = toPxX(geom.endX);
  const pEndY = toPxY(geom.endY);
  const pHingeX = toPxX(geom.hingeX);
  const pHingeY = toPxY(geom.hingeY);
  const pTopX = toPxX(geom.topX);
  const pTopY = toPxY(geom.topY);

  // Thin, faint support poles only beneath the hinge/joint points.
  const supportColor = isDark ? 'rgba(148, 163, 184, 0.55)' : 'rgba(71, 85, 105, 0.40)';
  const poleFeet = [[pEndX, pEndY], [pHingeX, pHingeY]];
  for (const [poleX, poleTopY] of poleFeet) {
    const poleH = groundPx - poleTopY - 3;
    if (poleH < 7) continue;
    ctx.save();
    ctx.strokeStyle = supportColor;
    ctx.lineWidth = projector ? 3 : 2;
    ctx.beginPath();
    ctx.moveTo(poleX, groundPx - 3);
    ctx.lineTo(poleX, poleTopY + 3);
    ctx.stroke();
    ctx.fillStyle = supportColor;
    ctx.beginPath();
    ctx.ellipse(poleX, groundPx - 2, projector ? 9 : 7, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const drawPlankSegment = (ax, ay, bx, by) => {
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy);
    if (len < 2) return;
    const ang = Math.atan2(dy, dx);
    ctx.save();
    ctx.translate(ax, ay);
    ctx.rotate(ang);
    drawWoodBlock(ctx, 0, 0, len, projector ? 8 : 12, { radius: 2, accentColor: '#475569', projector });
    ctx.restore();
  };
  drawPlankSegment(pEndX, pEndY, pHingeX, pHingeY);
  drawPlankSegment(pHingeX, pHingeY, pTopX, pTopY);

  if (!projector) {
    for (const [jointX, jointY] of poleFeet) {
      drawBrushedMetalRect(ctx, jointX - 6, jointY - 3, 12, 6, { radius: 2, tint: 'steel', isDark });
    }
  }

  // Angle arcs at the bottom of each segment, plus the optional hinge bend angle.
  const arcR = Math.max(20, Math.min(46, scale * 0.5));
  const drawAngleArc = (vx, vy, r, fromRad, toRad, color) => {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = projector ? 2.4 : 1.8;
    ctx.beginPath();
    ctx.arc(vx, vy, r, fromRad, toRad, false);
    ctx.stroke();
    ctx.restore();
  };
  // Screen angles are negative for a slope that rises to the right.
  drawAngleArc(pHingeX, pHingeY, arcR, -geom.rad1, 0, '#2563eb');
  drawAngleArc(pEndX, pEndY, arcR, -geom.rad2, 0, '#2563eb');
  const showBendArc = Boolean(toggles.showBend) && Math.abs(spec.angle1 - spec.angle2) > 0.5;
  if (showBendArc) {
    drawAngleArc(pHingeX, pHingeY, arcR * 1.5, -geom.rad1, -geom.rad2, '#d97706');
  }

  const makeArcAnchor = (vx, vy, r, midRad) => ({
    x: vx + Math.cos(midRad) * (r + 16),
    y: vy + Math.sin(midRad) * (r + 16),
    ux: Math.cos(midRad),
    uy: Math.sin(midRad)
  });
  const arcAnchor1 = makeArcAnchor(pHingeX, pHingeY, arcR, -geom.rad1 * 0.5);
  const arcAnchor2 = makeArcAnchor(pEndX, pEndY, arcR, -geom.rad2 * 0.5);
  const bendAnchor = showBendArc
    ? makeArcAnchor(pHingeX, pHingeY, arcR * 1.5, -(geom.rad1 + geom.rad2) * 0.5)
    : null;

  // Surface Friction Patches (Ice = icy sky blue, Rough = violet sandpaper hatch)
  for (const patch of spec.patches) {
    const isSel = selected?.type === 'patch' && selected.id === patch.id;
    const isIce = patch.kind === 'ice';
    ctx.strokeStyle = isSel ? '#2563eb' : (isIce ? '#0284c7' : '#7c3aed');
    ctx.lineWidth = isSel ? 7 : 5.5;
    ctx.beginPath();
    const steps = 16;
    for (let k = 0; k <= steps; k++) {
      const s = patch.sStart + ((patch.sEnd - patch.sStart) * k) / steps;
      const pt = pointAlongTrack(geom, spec, s);
      if (k === 0) ctx.moveTo(toPxX(pt.x), toPxY(pt.y));
      else ctx.lineTo(toPxX(pt.x), toPxY(pt.y));
    }
    ctx.stroke();

    const midPt = pointAlongTrack(geom, spec, 0.5 * (patch.sStart + patch.sEnd));
    const tx = toPxX(midPt.x) - Math.sin(midPt.rad) * 14;
    const ty = toPxY(midPt.y) - Math.cos(midPt.rad) * 14;
    ctx.save();
    ctx.font = `700 ${projector ? 12 : 10}px Inter, sans-serif`;
    const pTxt = `${patch.label} (μ=${patch.muK.toFixed(2)})`;
    const ptw = ctx.measureText(pTxt).width + 10;
    ctx.fillStyle = labelBg;
    ctx.strokeStyle = isIce ? '#0284c7' : '#7c3aed';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(tx - ptw * 0.5, ty - 16, ptw, 16, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = isIce ? '#0284c7' : '#7c3aed';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(pTxt, tx, ty - 8);
    ctx.restore();
  }

  // Optional Bumper Wall at Bottom Track End (its foot sits on the ground line)
  if (spec.bumperEnabled) {
    const bPt = pointAlongTrack(geom, spec, geom.totalL);
    const bx = toPxX(bPt.x);
    const by = toPxY(bPt.y);
    const bW = projector ? 10 : 8;
    const bTop = Math.min(by - 2, groundPx - 18);
    const bH = groundPx - bTop;
    ctx.save();
    ctx.fillStyle = '#ef4444';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(bx - bW * 0.5, bTop, bW, bH, 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Draggable Top Handle & Hinge Handle
  const drawHandle = (hx, hy, lbl, active) => {
    ctx.save();
    ctx.fillStyle = active ? '#1d4ed8' : structColor;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(hx, hy, active ? 9 : 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (lbl && toggles.showLabels) {
      ctx.font = `600 ${projector ? 11.5 : 10}px Inter, sans-serif`;
      const lx = Math.max(32, Math.min(width - 44, hx - 6));
      const ly = Math.max(16, hy - 14);
      ctx.fillStyle = mutedColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(lbl, lx, ly);
    }
    ctx.restore();
  };
  drawHandle(pTopX, pTopY, `${spec.angle1.toFixed(0)}°`, selected?.type === 'top-handle');
  drawHandle(pHingeX, pHingeY, `Lower slope ${spec.angle2.toFixed(0)}°`, selected?.type === 'hinge-handle');

  // Collect obstacles & draw all shapes
  const bounds = { width, height, pad: 8 };
  const obstacles = [
    { kind: 'circle', cx: pTopX, cy: pTopY, r: 16, label: 'top-handle' },
    { kind: 'circle', cx: pHingeX, cy: pHingeY, r: 16, label: 'hinge-handle' }
  ];

  // Track planks are obstacles so N / f / mg pills never sit on the ramp.
  const plankThickness = projector ? 8 : 12;
  const addTrackObstacle = (ax, ay, bx, by) => {
    obstacles.push({
      kind: 'obb',
      cx: (ax + bx) * 0.5,
      cy: (ay + by) * 0.5,
      w: Math.hypot(bx - ax, by - ay) + 2,
      h: plankThickness + 6,
      angleRad: Math.atan2(by - ay, bx - ax),
      margin: 3,
      label: 'track'
    });
  };
  addTrackObstacle(pEndX, pEndY, pHingeX, pHingeY);
  addTrackObstacle(pHingeX, pHingeY, pTopX, pTopY);

  // Thin support poles and the bumper foot are obstacles too.
  for (const [poleX, poleTopY] of poleFeet) {
    const poleH = groundPx - poleTopY;
    if (poleH > 7) {
      obstacles.push({ kind: 'rect', x: poleX - 4, y: poleTopY, w: 8, h: poleH, label: 'support-pole' });
    }
  }
  if (spec.bumperEnabled) {
    const bPt = pointAlongTrack(geom, spec, geom.totalL);
    const bx = toPxX(bPt.x);
    const by = toPxY(bPt.y);
    const bTop = Math.min(by - 2, groundPx - 18);
    obstacles.push({ kind: 'rect', x: bx - 6, y: bTop, w: 12, h: groundPx - bTop, label: 'bumper' });
  }
  if (toggles.showLabels) {
    obstacles.push({ kind: 'rect', x: Math.max(0, pTopX - 52), y: Math.max(0, pTopY - 30), w: 104, h: 22, label: 'top-handle-label' });
    obstacles.push({ kind: 'rect', x: Math.max(0, pHingeX - 58), y: Math.max(0, pHingeY - 30), w: 116, h: 22, label: 'hinge-handle-label' });
  }

  const bodyRenderPts = [];
  for (let i = 0; i < state.bodies.length; i++) {
    const bs = state.bodies[i];
    const bSpec = spec.bodies[i];
    const pt = pointAlongTrack(geom, spec, bs.s);
    const meta = getShapeMeta(bSpec.shape);
    const rPx = Math.max(13, bSpec.radius * scale);
    const laneShift = (i % 3) * 2;
    const normUx = -Math.sin(pt.rad);
    const normUy = -Math.cos(pt.rad);
    const halfH = meta.id === 'box' ? rPx * 0.925 : meta.id === 'crate' ? rPx * 0.725 : rPx;
    const cx = toPxX(pt.x) + normUx * (halfH + laneShift);
    const cy = toPxY(pt.y) + normUy * (halfH + laneShift);

    // For rolling shapes moving downhill (+s -> -x on screen), rotation angle decreases (-phi) so spokes spin counter-clockwise cleanly!
    const rotRad = meta.rolls ? -(bs.phi || 0) - pt.rad : -pt.rad;
    const isSel = selected?.type === 'body' && selected.id === bs.id;

    drawShapeSprite(ctx, cx, cy, rPx, rotRad, bSpec, {
      isSel,
      finishRank: bs.finishRank,
      projector
    });

    obstacles.push(
      meta.id === 'box' || meta.id === 'crate'
        ? {
            kind: 'obb',
            cx,
            cy,
            w: meta.id === 'crate' ? rPx * 2.5 : rPx * 2.1,
            h: halfH * 2,
            angleRad: -pt.rad,
            margin: 6,
            label: bs.name
          }
        : { kind: 'circle', cx, cy, r: rPx + 6, label: bs.name }
    );
    bodyRenderPts.push({ bs, bSpec, pt, cx, cy, halfH, normUx, normUy });
  }

  if (labeler) {
    labeler.beginFrame({ bounds, obstacles, labelBg, projector });
    if (toggles.showLabels) {
      const arcFont = projector ? 12 : 10.5;
      labeler.queueLabel({
        key: 'cust-angle1',
        origX: pHingeX,
        origY: pHingeY,
        tipX: arcAnchor1.x,
        tipY: arcAnchor1.y,
        ux: arcAnchor1.ux,
        uy: arcAnchor1.uy,
        color: '#2563eb',
        text: `θ₁ = ${spec.angle1.toFixed(1)}°`,
        fontSize: arcFont,
        alpha: 1
      });
      labeler.queueLabel({
        key: 'cust-angle2',
        origX: pEndX,
        origY: pEndY,
        tipX: arcAnchor2.x,
        tipY: arcAnchor2.y,
        ux: arcAnchor2.ux,
        uy: arcAnchor2.uy,
        color: '#2563eb',
        text: `θ₂ = ${spec.angle2.toFixed(1)}°`,
        fontSize: arcFont,
        alpha: 1
      });
      if (bendAnchor) {
        labeler.queueLabel({
          key: 'cust-bend',
          origX: pHingeX,
          origY: pHingeY,
          tipX: bendAnchor.x,
          tipY: bendAnchor.y,
          ux: bendAnchor.ux,
          uy: bendAnchor.uy,
          color: '#d97706',
          text: `Bend ${(spec.angle1 - spec.angle2).toFixed(1)}°`,
          fontSize: arcFont,
          alpha: 1
        });
      }
    }
  }

  // One strictly proportional force scale for mg, N and f, shared by every
  // arrow in the frame, with a single global length clamp.
  const ARROW_MIN_PX = 10;
  const ARROW_MAX_PX = 100;
  const clampState = { anyClamped: false };
  const arrowLen = (magnitude, pxPerUnit) => {
    const abs = Math.abs(magnitude);
    if (!Number.isFinite(abs) || abs < 1e-6) return 0;
    const raw = abs * pxPerUnit;
    if (raw > ARROW_MAX_PX) {
      clampState.anyClamped = true;
      return ARROW_MAX_PX;
    }
    if (raw < ARROW_MIN_PX) {
      clampState.anyClamped = true;
      return ARROW_MIN_PX;
    }
    return raw;
  };

  // Draw clean collision-free vectors on the selected body (or first body)
  const selIdx =
    selected?.type === 'body' ? state.bodies.findIndex((b) => b.id === selected.id) : 0;
  const focus = bodyRenderPts[selIdx >= 0 ? selIdx : 0];
  if (focus) {
    const { bs, pt, cx, cy, halfH, normUx, normUy } = focus;
    const surfX = toPxX(pt.x);
    const surfY = toPxY(pt.y);
    const downUx = -Math.cos(pt.rad);
    const downUy = Math.sin(pt.rad);
    const fontSize = projector ? 13 : 11;
    const wMag = bs.mass * spec.g;
    const maxForceMag = Math.max(wMag, bs.normal, Math.abs(bs.friction), 1e-6);
    const fPxPerN = (ARROW_MAX_PX * 0.94) / maxForceMag;

    if (toggles.showWeight) {
      const wLen = arrowLen(wMag, fPxPerN);
      drawVector(ctx, {
        x: cx, y: cy, dx: 0, dy: wLen,
        color: '#dc2626', shortLabel: 'mg', fullLabel: `mg = ${wMag.toFixed(1)} N`,
        labelKey: 'cust-mg', showLabel: toggles.showLabels, labelSide: 'left',
        lineWidth: 2.8, bounds, labelBg, labeler, projector, fontSize
      });
    }
    if (toggles.showNormal && bs.normal > 0.05) {
      const nLen = arrowLen(bs.normal, fPxPerN);
      drawVector(ctx, {
        x: surfX, y: surfY, dx: normUx * nLen, dy: normUy * nLen,
        color: '#16a34a', shortLabel: 'N', fullLabel: `N = ${bs.normal.toFixed(1)} N`,
        labelKey: 'cust-N', showLabel: toggles.showLabels, labelSide: 'top',
        lineWidth: 2.8, bounds, labelBg, labeler, projector, fontSize
      });
    }
    if (toggles.showFriction) {
      const fMag = Math.abs(bs.friction);
      const fLen = arrowLen(fMag, fPxPerN);
      const sgn = bs.friction >= 0 ? 1 : -1;
      if (fLen > 0) {
        // Always starts at the surface contact point and runs along the track.
        drawVector(ctx, {
          x: surfX, y: surfY, dx: sgn * downUx * fLen, dy: sgn * downUy * fLen,
          color: '#7c3aed', shortLabel: 'f', fullLabel: `f = ${fMag.toFixed(1)} N`,
          labelKey: 'cust-f', showLabel: toggles.showLabels, labelSide: sgn < 0 ? 'top' : 'bottom',
          lineWidth: 2.8, bounds, labelBg, labeler, projector, fontSize
        });
      } else {
        ctx.save();
        ctx.strokeStyle = '#7c3aed';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(surfX, surfY, 3.2, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
        if (toggles.showLabels && labeler) {
          labeler.queueLabel({
            key: 'cust-f',
            origX: surfX,
            origY: surfY,
            tipX: surfX,
            tipY: surfY,
            ux: normUx,
            uy: normUy,
            color: '#7c3aed',
            text: 'f = 0 N',
            fontSize,
            alpha: 1
          });
        }
      }
    }
    if (toggles.showVel && Math.abs(bs.v) > 0.04) {
      const vLen = arrowLen(bs.v, 11);
      const vSgn = Math.sign(bs.v);
      drawVector(ctx, {
        x: cx + normUx * (halfH + 14), y: cy + normUy * (halfH + 14),
        dx: vSgn * downUx * vLen, dy: vSgn * downUy * vLen,
        color: '#0d9488', shortLabel: 'v', fullLabel: `v = ${Math.abs(bs.v).toFixed(2)} m/s`,
        labelKey: 'cust-v', showLabel: toggles.showLabels, labelSide: 'top',
        lineWidth: 2.6, bounds, labelBg, labeler, projector, fontSize
      });
    }
    if (toggles.showAccel && Math.abs(bs.a) > 0.04) {
      const aLen = arrowLen(bs.a, 9.5);
      const aSgn = Math.sign(bs.a);
      drawVector(ctx, {
        x: cx + normUx * (halfH + 26), y: cy + normUy * (halfH + 26),
        dx: aSgn * downUx * aLen, dy: aSgn * downUy * aLen,
        color: '#ea580c', shortLabel: 'a', fullLabel: `a = ${Math.abs(bs.a).toFixed(2)} m/s²`,
        labelKey: 'cust-a', showLabel: toggles.showLabels, labelSide: 'right',
        lineWidth: 2.6, bounds, labelBg, labeler, projector, fontSize
      });
    }
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  // Small global clamp marker when any arrow hit the min/max clamp.
  if (clampState.anyClamped) {
    ctx.save();
    ctx.font = `700 ${projector ? 12 : 10.5}px Inter, sans-serif`;
    const txt = 'clamped';
    const tw = ctx.measureText(txt).width + 16;
    const mx = width - tw - 14;
    const my = 12;
    ctx.fillStyle = 'rgba(217, 119, 6, 0.16)';
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(mx, my, tw, 20, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#d97706';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(txt, mx + tw * 0.5, my + 10.5);
    ctx.restore();
  }

  // Subtle status legend when comparing multiple shapes
  if (state.bodies.length > 1) {
    ctx.save();
    let lx = 16;
    const ly = 20;
    ctx.font = `700 ${projector ? 12 : 10.5}px Inter, sans-serif`;
    ctx.textBaseline = 'middle';
    for (const b of state.bodies) {
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(lx + 5, ly, 4.5, 0, Math.PI * 2);
      ctx.fill();
      const tag = `${b.name}${b.rolls ? ' (rolls)' : ' (slides)'}`;
      ctx.fillStyle = mutedColor;
      ctx.textAlign = 'left';
      ctx.fillText(tag, lx + 13, ly);
      lx += ctx.measureText(tag).width + 24;
      if (lx > width - 120) break;
    }
    ctx.restore();
  }

  ctx.restore();
}

export function getCustomFormulaHTML(spec, state, selected) {
  const sum = getCustomSummary(state, spec, selected);
  if (!sum) {
    return `<div class="formula-step"><div class="formula-step__title">Empty Ramp</div><div class="formula-step__eq">Canvas cleared — add any shape (+ Circle, + Block, + Sphere, + Ring, + Hexagon, + Crate) above.</div></div>`;
  }
  const { b, bSpec } = sum;
  const meta = getShapeMeta(bSpec.shape);
  const surf = getLocalSurface(spec, b.s);
  const segLabel = b.s <= spec.len1 ? 'Upper slope' : 'Lower slope';
  const hingeLossPct = ((spec.hingeLoss || 0) * 100).toFixed(0);

  return `
    <div class="formula-step">
      <div class="formula-step__title">1. Selected Shape: ${b.name} (${meta.label})</div>
      <div class="formula-step__eq">Active segment: <strong>${segLabel}</strong> &bull; θ = ${surf.angleDeg.toFixed(1)}°, μ_s = ${surf.muS.toFixed(2)}, μ_k = ${surf.muK.toFixed(2)} &bull; Regime: <strong>${b.regime}</strong><br>Hinge energy loss: <strong>${hingeLossPct}%</strong> of KE at the joint</div>
    </div>
    <div class="formula-step">
      <div class="formula-step__title">2. Rolling vs Sliding Acceleration</div>
      <div class="formula-step__eq">${
        meta.rolls
          ? `I = ${meta.cFactor.toFixed(2)} mR² &bull; a_roll = g sinθ / (1 + c) &bull; a = <strong>${b.a.toFixed(2)} m/s²</strong>, ω = ${(b.omega).toFixed(2)} rad/s`
          : `Flat Slide &bull; N = ${b.normal.toFixed(1)} N, f = ${Math.abs(b.friction).toFixed(1)} N &bull; a = <strong>${b.a.toFixed(2)} m/s²</strong>`
      }</div>
    </div>
    <div class="formula-step">
      <div class="formula-step__title">3. Mechanical + Rotational Energy</div>
      <div class="formula-step__eq">KE_tot = <strong>${b.ke.toFixed(2)} J</strong> (Rot: ${b.keRot.toFixed(2)} J) &bull; PE = <strong>${b.pe.toFixed(2)} J</strong> &bull; Heat Q = ${b.heat.toFixed(2)} J</div>
    </div>
  `;
}
