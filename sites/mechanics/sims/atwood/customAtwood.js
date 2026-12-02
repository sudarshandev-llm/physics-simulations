/**
 * customAtwood.js — Interactive Visual Custom Workbench Engine & Renderer
 *
 * Designed from a physics teacher's perspective:
 *   - Pulleys have 3 independent arrangements:
 *       1) 'ceiling'  — Fixed to the ceiling bar (slides horizontally)
 *       2) 'fixed-xy' — Fixed pin anywhere independently on the canvas (X, Y)
 *       3) 'movable'  — Hanging movable pulley (free vertical motion + rotation)
 *   - Explicit Pulley Rim vs Center Axle snap handles in Draw String mode so
 *     connecting over wheels or tying to pulley axles works reliably every time.
 *   - Exact external circle-tangent rope geometry + smart vertical auto-alignment.
 *   - Regularized KKT Lagrangian solver [M, J^T; J, -eps] integrated with RK4 (1/240 s).
 */

import { createRK4Workspace, rk4Step } from '../../../../shared/js/integrator.js';
import { drawVector, scaleVectorLength } from '../../../../shared/js/vectors.js';
import { formatNumber, formatWithUnit, formatSigned } from '../../../../shared/js/format.js';

export const CUSTOM_MAX_HEIGHT_M = 5.0;
const CEILING_DEFAULT_Y = 0.16;
const MIN_FLOOR_CLEARANCE_M = 0.05;
const KKT_REG = 1e-10;
const EFFECTIVE_ROPE_LENGTH = 6.0;

/**
 * Clean starting workbench (1 ceiling pulley, 2 aligned masses, 1 vertical string).
 */
export function defaultCustomSpec() {
  return {
    g: 9.8,
    pulleys: [
      { id: 'P1', x: 0.52, y: CEILING_DEFAULT_Y, mountMode: 'ceiling', pinned: true, M: 0, R: 0.1, friction: 0 }
    ],
    masses: [
      { id: 'm1', x: 0.47, y: 0.56, mass: 3.0 },
      { id: 'm2', x: 0.57, y: 0.56, mass: 2.0 }
    ],
    strings: [
      {
        id: 'S1',
        stringMass: 0,
        nodes: [
          { kind: 'mass', id: 'm1' },
          { kind: 'pulley', id: 'P1', role: 'wheel' },
          { kind: 'mass', id: 'm2' }
        ]
      }
    ]
  };
}

export function cloneSpec(spec) {
  return JSON.parse(JSON.stringify(spec));
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function subDigit(n) {
  const subs = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];
  return String(n)
    .split('')
    .map((ch) => subs[Number(ch)] ?? ch)
    .join('');
}

export function formatElementLabel(id) {
  const m = /^([a-zA-Z]+)(\d+)$/.exec(id || '');
  if (!m) return id || '';
  return `${m[1]}${subDigit(m[2])}`;
}

/**
 * Sanitizes and normalizes a workbench spec (supports both mountMode and legacy pinned flag).
 */
export function sanitizeCustomSpec(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.pulleys) || !Array.isArray(raw.masses)) {
    return defaultCustomSpec();
  }

  const g = clampNum(raw.g, 0.1, 50, 9.8);
  const pulleys = [];
  const pulleyIds = new Set();

  for (const p of raw.pulleys.slice(0, 6)) {
    if (!p || typeof p.id !== 'string' || pulleyIds.has(p.id)) continue;
    pulleyIds.add(p.id);
    let mountMode = p.mountMode;
    if (mountMode !== 'ceiling' && mountMode !== 'fixed-xy' && mountMode !== 'movable') {
      mountMode = p.pinned === false ? 'movable' : 'ceiling';
    }
    const isFixed = mountMode !== 'movable';
    pulleys.push({
      id: p.id,
      x: clampNum(p.x, 0.14, 0.92, 0.52),
      y: mountMode === 'ceiling' ? CEILING_DEFAULT_Y : clampNum(p.y, 0.22, 0.80, 0.42),
      mountMode,
      pinned: isFixed,
      M: clampNum(p.M, 0, 30, 0),
      R: clampNum(p.R, 0.03, 0.5, 0.1),
      friction: clampNum(p.friction, 0, 5, 0)
    });
  }

  const masses = [];
  const massIds = new Set();
  for (const m of raw.masses.slice(0, 8)) {
    if (!m || typeof m.id !== 'string' || massIds.has(m.id)) continue;
    massIds.add(m.id);
    masses.push({
      id: m.id,
      x: clampNum(m.x, 0.12, 0.92, 0.5),
      y: clampNum(m.y, 0.22, 0.88, 0.56),
      mass: clampNum(m.mass, 0.1, 100, 2.0)
    });
  }

  const strings = [];
  const stringIds = new Set();
  const rawStrings = Array.isArray(raw.strings) ? raw.strings : [];
  for (const s of rawStrings.slice(0, 8)) {
    if (!s || typeof s.id !== 'string' || stringIds.has(s.id) || !Array.isArray(s.nodes)) continue;
    const validNodes = [];
    for (const nd of s.nodes) {
      if (!nd || typeof nd !== 'object') continue;
      if (nd.kind === 'mass' && massIds.has(nd.id)) {
        validNodes.push({ kind: 'mass', id: nd.id });
      } else if (nd.kind === 'pulley' && pulleyIds.has(nd.id)) {
        validNodes.push({
          kind: 'pulley',
          id: nd.id,
          role: nd.role === 'axle' ? 'axle' : 'wheel'
        });
      } else if (nd.kind === 'ceiling') {
        validNodes.push({ kind: 'ceiling', x: clampNum(nd.x, 0.14, 0.92, 0.5) });
      }
    }
    if (validNodes.length >= 2) {
      stringIds.add(s.id);
      strings.push({
        id: s.id,
        stringMass: clampNum(s.stringMass, 0, 20, 0),
        nodes: validNodes
      });
    }
  }

  return { g, pulleys, masses, strings };
}

export function nextElementId(list, prefix) {
  let n = 1;
  const used = new Set(list.map((item) => item.id));
  while (used.has(`${prefix}${n}`)) n++;
  return `${prefix}${n}`;
}

export function getWorkbenchMetrics(width, height) {
  const compact = width < 480;
  const yCeilingPx = compact ? 48 : 54;
  const yFloorPx = height - 40;
  const rulerX = compact ? 38 : 52;
  const topTravelPx = yCeilingPx + 24;
  const pxPerMeter = Math.max(20, (yFloorPx - topTravelPx) / CUSTOM_MAX_HEIGHT_M);
  return {
    compact,
    width,
    height,
    yCeilingPx,
    yFloorPx,
    rulerX,
    pxPerMeter
  };
}

export function metersToCanvasY(hMeters, metrics) {
  return metrics.yFloorPx - hMeters * metrics.pxPerMeter;
}

export function visualPulleyPx(p, compact) {
  const base = compact ? 28 : 36;
  const ratio = Math.min(1.5, Math.max(0.65, p.R / 0.1));
  return Math.round(base * ratio);
}

export function blockSizeFromMass(mass, compact) {
  const scale = Math.cbrt(Math.max(0.1, mass));
  const w = (compact ? 26 : 32) + scale * (compact ? 7 : 8.5);
  const h = (compact ? 24 : 29) + scale * (compact ? 6.5 : 8);
  return { w, h };
}

function specNormYToMeters(normY) {
  const h = ((0.90 - normY) / (0.90 - 0.08)) * CUSTOM_MAX_HEIGHT_M;
  return Math.max(0.25, Math.min(CUSTOM_MAX_HEIGHT_M + 0.35, h));
}

function solveLinearSystem(n, A, b, xOut) {
  for (let col = 0; col < n; col++) {
    let pivRow = col;
    let pivVal = Math.abs(A[col * n + col]);
    for (let row = col + 1; row < n; row++) {
      const v = Math.abs(A[row * n + col]);
      if (v > pivVal) {
        pivVal = v;
        pivRow = row;
      }
    }
    if (pivRow !== col) {
      for (let k = col; k < n; k++) {
        const tmp = A[col * n + k];
        A[col * n + k] = A[pivRow * n + k];
        A[pivRow * n + k] = tmp;
      }
      const tb = b[col];
      b[col] = b[pivRow];
      b[pivRow] = tb;
    }
    const diag = A[col * n + col];
    if (Math.abs(diag) < 1e-13) {
      xOut[col] = 0;
      continue;
    }
    for (let row = col + 1; row < n; row++) {
      const factor = A[row * n + col] / diag;
      for (let k = col; k < n; k++) {
        A[row * n + k] -= factor * A[col * n + k];
      }
      b[row] -= factor * b[col];
    }
  }
  for (let row = n - 1; row >= 0; row--) {
    let sum = b[row];
    for (let k = row + 1; k < n; k++) {
      sum -= A[row * n + k] * xOut[k];
    }
    const diag = A[row * n + row];
    xOut[row] = Math.abs(diag) > 1e-13 ? sum / diag : 0;
  }
}

/**
 * Compiles the workbench graph into an exact constrained KKT system.
 */
export function compileCustomSpec(rawSpec) {
  const spec = sanitizeCustomSpec(rawSpec);
  const g = spec.g;

  const bodies = spec.masses.map((m, i) => ({
    id: m.id,
    displayLabel: formatElementLabel(m.id),
    kind: 'mass',
    mass: m.mass,
    xNorm: m.x,
    yNorm: m.y,
    h0: specNormYToMeters(m.y),
    dofIndex: i
  }));

  let dofCount = bodies.length;
  const massIndexById = Object.fromEntries(bodies.map((b, i) => [b.id, i]));

  const wrappedPulleyIds = new Set();
  const connectedPulleyIds = new Set();
  for (const s of spec.strings) {
    s.nodes.forEach((nd, idx) => {
      if (nd.kind === 'pulley') {
        connectedPulleyIds.add(nd.id);
        if (idx > 0 && idx < s.nodes.length - 1 && nd.role !== 'axle') {
          wrappedPulleyIds.add(nd.id);
        }
      }
    });
  }

  const pulleys = spec.pulleys.map((p) => {
    const isConnected = connectedPulleyIds.has(p.id);
    // Any movable pulley stays calmly floating in place until the user joins at least one string to it
    const isFixed = p.mountMode !== 'movable' || !isConnected;
    const yDof = isFixed ? -1 : dofCount++;
    const phiDof = wrappedPulleyIds.has(p.id) ? dofCount++ : -1;
    return {
      id: p.id,
      displayLabel: formatElementLabel(p.id),
      mountMode: p.mountMode,
      pinned: isFixed,
      isFloatingUnconnected: p.mountMode === 'movable' && !isConnected,
      M: p.M,
      R: p.R,
      friction: p.friction,
      xNorm: p.x,
      yNorm: p.y,
      h0: specNormYToMeters(p.y),
      yDof,
      phiDof,
      spinSign: 1
    };
  });
  const pulleyById = Object.fromEntries(pulleys.map((p) => [p.id, p]));

  const getNodeY = (nd) => {
    if (nd.kind === 'mass') return massIndexById[nd.id] !== undefined ? bodies[massIndexById[nd.id]].yNorm : 0.5;
    if (nd.kind === 'pulley') return pulleyById[nd.id] ? pulleyById[nd.id].yNorm : 0.2;
    return CEILING_DEFAULT_Y * 0.65;
  };
  const getNodeX = (nd) => {
    if (nd.kind === 'mass') return massIndexById[nd.id] !== undefined ? bodies[massIndexById[nd.id]].xNorm : 0.5;
    if (nd.kind === 'pulley') return pulleyById[nd.id] ? pulleyById[nd.id].xNorm : 0.5;
    return nd.x ?? 0.5;
  };
  const getNodeYDof = (nd) => {
    if (nd.kind === 'mass') return massIndexById[nd.id] ?? -1;
    if (nd.kind === 'pulley') return pulleyById[nd.id]?.yDof ?? -1;
    return -1;
  };

  // Visual spoke rotation sign per wrapped pulley
  const assignedSpin = new Set();
  for (const s of spec.strings) {
    for (let i = 1; i < s.nodes.length - 1; i++) {
      const nd = s.nodes[i];
      if (nd.kind !== 'pulley' || nd.role === 'axle' || assignedSpin.has(nd.id)) continue;
      const prev = s.nodes[i - 1];
      const next = s.nodes[i + 1];
      const pNode = pulleyById[nd.id];
      const isUnder = getNodeY(prev) < pNode.yNorm - 0.03 && getNodeY(next) < pNode.yNorm - 0.03;
      const leftToRight = getNodeX(prev) <= getNodeX(next);
      pNode.spinSign = isUnder ? (leftToRight ? -1 : 1) : (leftToRight ? 1 : -1);
      assignedSpin.add(nd.id);
    }
  }

  const segments = [];
  const stringInfos = [];
  const heavyRopes = [];

  for (const s of spec.strings) {
    const segStartIdx = segments.length;
    const nodes = s.nodes;
    let firstWrappedPhi = -1;

    for (let i = 0; i < nodes.length - 1; i++) {
      const u = nodes[i];
      const v = nodes[i + 1];
      const yu = getNodeY(u);
      const yv = getNodeY(v);
      const uIsWheel = u.kind === 'pulley' && i > 0 && u.role !== 'axle';
      const vIsWheel = v.kind === 'pulley' && i + 1 < nodes.length - 1 && v.role !== 'axle';
      const uPhi = uIsWheel ? pulleyById[u.id].phiDof : -1;
      const vPhi = vIsWheel ? pulleyById[v.id].phiDof : -1;
      if (firstWrappedPhi < 0 && vPhi >= 0) firstWrappedPhi = vPhi;

      const row = new Float64Array(dofCount);
      const dyNorm = Math.abs(yv - yu);
      const isHorizontalGuide = dyNorm < 0.06 && uIsWheel && vIsWheel;
      if (!isHorizontalGuide) {
        const sgn = yv >= yu ? 1 : -1;
        const dofU = getNodeYDof(u);
        const dofV = getNodeYDof(v);
        if (dofU >= 0) row[dofU] -= sgn;
        if (dofV >= 0) row[dofV] += sgn;
      }
      if (uPhi >= 0) row[uPhi] -= 1;
      if (vPhi >= 0) row[vPhi] += 1;

      segments.push({
        stringId: s.id,
        segIndexInString: i,
        u,
        v,
        row
      });
    }

    stringInfos.push({
      id: s.id,
      displayLabel: formatElementLabel(s.id),
      stringMass: s.stringMass,
      segStartIdx,
      segCount: Math.max(1, nodes.length - 1),
      nodes
    });

    if (s.stringMass > 0) {
      heavyRopes.push({
        stringId: s.id,
        mass: s.stringMass,
        length: EFFECTIVE_ROPE_LENGTH,
        phiDof: firstWrappedPhi,
        nodes
      });
    }
  }

  const numConstraints = segments.length;
  const kktDim = dofCount + numConstraints;

  const M_diag = new Float64Array(dofCount);
  const Qg0 = new Float64Array(dofCount);

  for (const b of bodies) {
    M_diag[b.dofIndex] += b.mass;
    Qg0[b.dofIndex] += b.mass * g;
  }
  for (const p of pulleys) {
    if (p.yDof >= 0) {
      M_diag[p.yDof] += p.M;
      Qg0[p.yDof] += p.M * g;
    }
    if (p.phiDof >= 0) {
      M_diag[p.phiDof] += 0.5 * p.M;
    }
  }

  for (const hr of heavyRopes) {
    const share = hr.mass / 2;
    const end0 = getNodeYDof(hr.nodes[0]);
    const endLast = getNodeYDof(hr.nodes[hr.nodes.length - 1]);
    if (hr.phiDof >= 0) {
      M_diag[hr.phiDof] += hr.mass;
    } else {
      if (end0 >= 0) M_diag[end0] += share;
      if (endLast >= 0) M_diag[endLast] += share;
    }
    if (end0 >= 0) Qg0[end0] += share * g;
    if (endLast >= 0) Qg0[endLast] += share * g;
  }

  const kktA = new Float64Array(kktDim * kktDim);
  const kktB = new Float64Array(kktDim);
  const kktX = new Float64Array(kktDim);
  const freeAccScratch = new Float64Array(dofCount);

  return {
    spec,
    g,
    dofCount,
    numConstraints,
    kktDim,
    bodies,
    pulleys,
    pulleyById,
    massIndexById,
    segments,
    stringInfos,
    heavyRopes,
    M_diag,
    Qg0,
    kktA,
    kktB,
    kktX,
    freeAccScratch
  };
}

function solveCustomKKT(model, q, dq, outAcc, outTensions, includeFriction = true) {
  const { dofCount, numConstraints, kktDim, M_diag, Qg0, segments, pulleys, heavyRopes, kktA, kktB, kktX, g } = model;
  if (dofCount === 0) return;

  kktA.fill(0);
  kktB.fill(0);

  for (let i = 0; i < dofCount; i++) {
    kktA[i * kktDim + i] = M_diag[i];
    kktB[i] = Qg0[i];
  }

  for (const hr of heavyRopes) {
    if (hr.phiDof >= 0) {
      const ds = q[hr.phiDof];
      const lambda = hr.mass / hr.length;
      kktB[hr.phiDof] += 2 * lambda * g * ds;
    }
  }

  if (includeFriction) {
    for (const p of pulleys) {
      if (p.phiDof < 0 || p.friction <= 0) continue;
      const vSlip = dq[p.phiDof];
      const fFric = p.friction / p.R;
      const dir = Math.abs(vSlip) < 1e-6 ? 0 : Math.tanh(vSlip / 0.0025);
      kktB[p.phiDof] -= dir * fFric;
    }
  }

  for (let c = 0; c < numConstraints; c++) {
    const row = segments[c].row;
    const cIdx = dofCount + c;
    for (let i = 0; i < dofCount; i++) {
      const val = row[i];
      if (val !== 0) {
        kktA[i * kktDim + cIdx] = val;
        kktA[cIdx * kktDim + i] = val;
      }
    }
    kktA[cIdx * kktDim + cIdx] = -KKT_REG;
  }

  solveLinearSystem(kktDim, kktA, kktB, kktX);

  for (let i = 0; i < dofCount; i++) outAcc[i] = kktX[i];
  if (outTensions) {
    for (let c = 0; c < numConstraints; c++) {
      outTensions[c] = kktX[dofCount + c];
    }
  }
}

export function createCustomState(model) {
  const nState = Math.max(2, model.dofCount * 2);
  const state = {
    y: new Float64Array(nState),
    rk4ws: createRK4Workspace(nState),
    t: 0,
    q: new Float64Array(model.dofCount),
    dq: new Float64Array(model.dofCount),
    ddq: new Float64Array(model.dofCount),
    tensions: new Float64Array(model.numConstraints),
    bodyPos: new Float64Array(model.bodies.length),
    bodyVel: new Float64Array(model.bodies.length),
    bodyAcc: new Float64Array(model.bodies.length),
    pulleyHeights: new Float64Array(model.pulleys.length),
    pulleyVel: new Float64Array(model.pulleys.length),
    pulleyAcc: new Float64Array(model.pulleys.length),
    pulleyAngles: new Float64Array(model.pulleys.length),
    keMasses: 0,
    kePulleys: 0,
    keStrings: 0,
    ke: 0,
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
    graphPos: [0, 0],
    graphVel: [0, 0],
    graphAcc: [0, 0],
    graphEng: [0, 0, 0]
  };
  resetCustomState(state, model);
  return state;
}

function updateCustomDerived(state, model) {
  const { dofCount, bodies, pulleys, heavyRopes, g } = model;
  for (let i = 0; i < dofCount; i++) {
    state.q[i] = state.y[i];
    state.dq[i] = state.y[dofCount + i];
  }

  if (dofCount > 0) {
    solveCustomKKT(model, state.q, state.dq, state.ddq, state.tensions, !state.stopped);
    if (state.stopped) state.ddq.fill(0);
  }

  let maxV = 0;
  let maxA = 0;
  for (let i = 0; i < dofCount; i++) {
    maxV = Math.max(maxV, Math.abs(state.dq[i]));
    maxA = Math.max(maxA, Math.abs(state.ddq[i]));
  }
  state.equilibrium = !state.stopped && dofCount > 0 && maxV < 1e-5 && maxA < 1e-5;

  let keMass = 0;
  let peSum = 0;
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const disp = state.q[b.dofIndex];
    const vel = state.dq[b.dofIndex];
    const acc = state.ddq[b.dofIndex];
    const h = b.h0 - disp;
    state.bodyPos[i] = h;
    state.bodyVel[i] = vel;
    state.bodyAcc[i] = acc;
    keMass += 0.5 * b.mass * vel * vel;
    peSum += b.mass * g * h;
  }

  let kePul = 0;
  for (let i = 0; i < pulleys.length; i++) {
    const p = pulleys[i];
    const disp = p.yDof >= 0 ? state.q[p.yDof] : 0;
    const vel = p.yDof >= 0 ? state.dq[p.yDof] : 0;
    const acc = p.yDof >= 0 ? state.ddq[p.yDof] : 0;
    const phi = p.phiDof >= 0 ? state.q[p.phiDof] : 0;
    const vPhi = p.phiDof >= 0 ? state.dq[p.phiDof] : 0;
    const h = p.h0 - disp;

    state.pulleyHeights[i] = h;
    state.pulleyVel[i] = vel;
    state.pulleyAcc[i] = acc;
    state.pulleyAngles[i] = (p.spinSign * phi) / p.R;

    const I = 0.5 * p.M * p.R * p.R;
    const omega = vPhi / p.R;
    kePul += 0.5 * I * omega * omega;
    if (!p.pinned) {
      kePul += 0.5 * p.M * vel * vel;
      peSum += p.M * g * h;
    }
  }

  let keStr = 0;
  for (const hr of heavyRopes) {
    const share = hr.mass * 0.5;
    if (hr.phiDof >= 0) {
      const v = state.dq[hr.phiDof];
      const ds = state.q[hr.phiDof];
      const lambda = hr.mass / hr.length;
      keStr += 0.5 * hr.mass * v * v;
      peSum -= lambda * g * ds * ds;
    } else {
      const d0 = hr.nodes[0].kind === 'mass' ? bodies[model.massIndexById[hr.nodes[0].id]].dofIndex : -1;
      const d1 =
        hr.nodes[hr.nodes.length - 1].kind === 'mass'
          ? bodies[model.massIndexById[hr.nodes[hr.nodes.length - 1].id]].dofIndex
          : -1;
      if (d0 >= 0) {
        keStr += 0.5 * share * state.dq[d0] ** 2;
        peSum -= share * g * state.q[d0];
      }
      if (d1 >= 0) {
        keStr += 0.5 * share * state.dq[d1] ** 2;
        peSum -= share * g * state.q[d1];
      }
    }
  }

  state.keMasses = keMass;
  state.kePulleys = kePul;
  state.keStrings = keStr;
  state.ke = keMass + kePul + keStr;
  state.pe = peSum;
  state.totalE = state.ke + state.pe;

  const dissipated = Math.max(0, state.initialE - state.totalE);
  state.frictionLoss = state.stopped ? Math.max(0, dissipated - state.impactLoss) : dissipated;

  state.graphPos[0] = state.bodyPos[0] ?? 0;
  state.graphPos[1] = state.bodyPos[Math.min(1, bodies.length - 1)] ?? 0;
  state.graphVel[0] = state.bodyVel[0] ?? 0;
  state.graphVel[1] = state.bodyVel[Math.min(1, bodies.length - 1)] ?? 0;
  state.graphAcc[0] = state.bodyAcc[0] ?? 0;
  state.graphAcc[1] = state.bodyAcc[Math.min(1, bodies.length - 1)] ?? 0;
  state.graphEng[0] = state.ke;
  state.graphEng[1] = state.pe;
  state.graphEng[2] = state.totalE;
}

export function resetCustomState(state, model) {
  state.y.fill(0);
  state.t = 0;
  state.stopped = false;
  state.stopReason = '';
  state.impactSpeed = 0;
  state.impactTime = 0;
  state.impactLoss = 0;
  state.frictionLoss = 0;
  updateCustomDerived(state, model);
  state.initialE = state.totalE;
}

export function stepCustom(state, dt, model, options = { checkStops: true }) {
  if (state.stopped || model.dofCount === 0) return false;
  const { dofCount, bodies, pulleys } = model;
  const checkStops = options?.checkStops !== false;

  const deriv = (yVec, _t, out, m) => {
    const qSub = yVec.subarray(0, dofCount);
    const dqSub = yVec.subarray(dofCount, dofCount * 2);
    for (let i = 0; i < dofCount; i++) out[i] = dqSub[i];
    solveCustomKKT(m, qSub, dqSub, out.subarray(dofCount, dofCount * 2), null, true);
  };

  const activeFricPulleys = pulleys.filter((p) => p.phiDof >= 0 && p.friction > 0);
  if (activeFricPulleys.length > 0) {
    let anyMoving = false;
    for (let i = 0; i < dofCount; i++) {
      if (Math.abs(state.y[dofCount + i]) > 1e-6) {
        anyMoving = true;
        break;
      }
    }
    if (!anyMoving && model.numConstraints <= 2 && activeFricPulleys.length === 1) {
      const freeAcc = model.freeAccScratch;
      solveCustomKKT(model, state.y.subarray(0, dofCount), state.y.subarray(dofCount, dofCount * 2), freeAcc, null, false);
      const p = activeFricPulleys[0];
      const fCap = p.friction / p.R;
      const mTotal = model.M_diag.reduce((a, b) => a + b, 0);
      if (Math.abs(freeAcc[p.phiDof]) * mTotal <= fCap) {
        state.t += dt;
        updateCustomDerived(state, model);
        return true;
      }
    }
  }

  const prevKE = state.ke;
  rk4Step(state.y, state.t, dt, deriv, state.rk4ws, model);
  state.t += dt;

  if (checkStops) {
    let hitMsg = '';
    for (let i = 0; i < bodies.length; i++) {
      const b = bodies[i];
      const h = b.h0 - state.y[b.dofIndex];
      if (h <= MIN_FLOOR_CLEARANCE_M) {
        hitMsg = `${b.displayLabel} reached the floor`;
        break;
      }
      if (h >= CUSTOM_MAX_HEIGHT_M + 0.05) {
        hitMsg = `${b.displayLabel} reached ceiling limit`;
        break;
      }
    }
    if (!hitMsg) {
      for (const p of pulleys) {
        if (p.pinned) continue;
        const hP = p.h0 - state.y[p.yDof];
        if (hP <= 0.35) {
          hitMsg = `${p.displayLabel} reached the floor`;
          break;
        }
        if (hP >= CUSTOM_MAX_HEIGHT_M + 0.05) {
          hitMsg = `${p.displayLabel} reached ceiling limit`;
          break;
        }
      }
    }
    if (hitMsg) {
      let maxV = 0;
      for (const b of bodies) {
        maxV = Math.max(maxV, Math.abs(state.y[dofCount + b.dofIndex]));
      }
      updateCustomDerived(state, model);
      state.impactSpeed = maxV;
      state.impactTime = state.t;
      state.impactLoss = prevKE || state.ke;
      for (let i = 0; i < dofCount; i++) state.y[dofCount + i] = 0;
      state.stopped = true;
      state.stopReason = hitMsg;
      updateCustomDerived(state, model);
      return false;
    }
  }

  updateCustomDerived(state, model);
  return true;
}

/**
 * Smart alignment helper (Physics Teacher sense):
 * Straightens hanging masses / axle-tied pulleys vertically beneath their pulley tangent drops.
 */
export function alignConnectedElements(spec, width = 760, height = 460) {
  const metrics = getWorkbenchMetrics(width, height);
  const pulleyMap = Object.fromEntries(spec.pulleys.map((p) => [p.id, p]));
  const massMap = Object.fromEntries(spec.masses.map((m) => [m.id, m]));

  for (const s of spec.strings) {
    for (let i = 1; i < s.nodes.length - 1; i++) {
      const nd = s.nodes[i];
      if (nd.kind !== 'pulley' || nd.role === 'axle') continue;
      const p = pulleyMap[nd.id];
      if (!p) continue;
      const rNorm = visualPulleyPx(p, metrics.compact) / Math.max(200, metrics.width);

      const prev = s.nodes[i - 1];
      const next = s.nodes[i + 1];

      const getX = (node) =>
        node.kind === 'mass'
          ? (massMap[node.id]?.x ?? p.x)
          : node.kind === 'pulley'
            ? (pulleyMap[node.id]?.x ?? p.x)
            : (node.x ?? p.x);

      const pxPrev = getX(prev);
      const pxNext = getX(next);
      const prevLeft = pxPrev <= pxNext;

      if (prev.kind === 'mass' && massMap[prev.id]) {
        massMap[prev.id].x = Number(Math.min(0.92, Math.max(0.12, p.x + (prevLeft ? -rNorm : rNorm))).toFixed(3));
      } else if (prev.kind === 'pulley' && prev.role === 'axle' && pulleyMap[prev.id] && pulleyMap[prev.id].mountMode === 'movable') {
        pulleyMap[prev.id].x = Number(Math.min(0.90, Math.max(0.14, p.x + (prevLeft ? -rNorm : rNorm))).toFixed(3));
      }
      if (next.kind === 'mass' && massMap[next.id]) {
        massMap[next.id].x = Number(Math.min(0.92, Math.max(0.12, p.x + (prevLeft ? rNorm : -rNorm))).toFixed(3));
      } else if (next.kind === 'pulley' && next.role === 'axle' && pulleyMap[next.id] && pulleyMap[next.id].mountMode === 'movable') {
        pulleyMap[next.id].x = Number(Math.min(0.90, Math.max(0.14, p.x + (prevLeft ? rNorm : -rNorm))).toFixed(3));
      }
      if (prev.kind === 'ceiling') {
        prev.x = Number(Math.min(0.92, Math.max(0.14, p.x + (prevLeft ? -rNorm : rNorm))).toFixed(3));
      }
      if (next.kind === 'ceiling') {
        next.x = Number(Math.min(0.92, Math.max(0.14, p.x + (prevLeft ? rNorm : -rNorm))).toFixed(3));
      }
    }

    // Align lower mass directly beneath upper mass for 2-node vertical series strings
    if (s.nodes.length === 2) {
      const a = s.nodes[0];
      const b = s.nodes[1];
      if (a.kind === 'mass' && b.kind === 'mass' && massMap[a.id] && massMap[b.id]) {
        const upper = massMap[a.id].y <= massMap[b.id].y ? massMap[a.id] : massMap[b.id];
        const lower = upper === massMap[a.id] ? massMap[b.id] : massMap[a.id];
        lower.x = upper.x;
      } else if (a.kind === 'pulley' && a.role === 'axle' && b.kind === 'mass' && pulleyMap[a.id] && massMap[b.id]) {
        massMap[b.id].x = pulleyMap[a.id].x;
      } else if (b.kind === 'pulley' && b.role === 'axle' && a.kind === 'mass' && pulleyMap[b.id] && massMap[a.id]) {
        massMap[a.id].x = pulleyMap[b.id].x;
      }
    }
  }
}

/**
 * Generates physics-teacher coaching notes about the current custom arrangement.
 */
export function getWorkbenchDiagnostics(model, state) {
  const notes = [];
  const { pulleys, bodies, segments, stringInfos } = model;

  // Check unsupported movable pulleys (must connect to ceiling or a higher node via a string)
  const getNodeH0 = (nd) => {
    if (nd.kind === 'ceiling') return CUSTOM_MAX_HEIGHT_M + 1;
    if (nd.kind === 'pulley') return model.pulleyById[nd.id]?.h0 ?? 0;
    const bIdx = model.massIndexById[nd.id];
    return bIdx !== undefined ? bodies[bIdx].h0 : 0;
  };
  for (const p of pulleys) {
    if (p.isFloatingUnconnected || p.pinned) continue;
    let hasUpwardSupport = false;
    for (const s of stringInfos) {
      for (let i = 0; i < s.nodes.length; i++) {
        const nd = s.nodes[i];
        if (nd.kind !== 'pulley' || nd.id !== p.id) continue;
        const prevH = i > 0 ? getNodeH0(s.nodes[i - 1]) : -1;
        const nextH = i + 1 < s.nodes.length ? getNodeH0(s.nodes[i + 1]) : -1;
        if (prevH > p.h0 + 0.05 || nextH > p.h0 + 0.05) {
          hasUpwardSupport = true;
          break;
        }
      }
      if (hasUpwardSupport) break;
    }
    if (!hasUpwardSupport) {
      notes.push({
        type: 'warn',
        text: `Constraint alert: Movable ${p.displayLabel} has no upward rope support (free-fall if released).`
      });
    }
  }

  return notes[0] || null;
}

/**
 * Exact external circle-tangent wrap angles for incoming point -> circle(cx, cy, r) -> outgoing point.
 */
function computePulleyArc(prevPt, cx, cy, r, nextPt) {
  const d1 = Math.hypot(prevPt.x - cx, prevPt.y - cy);
  const d2 = Math.hypot(nextPt.x - cx, nextPt.y - cy);
  if (d1 <= r + 1 || d2 <= r + 1) {
    return { start: Math.PI, end: 0, ccw: false };
  }

  const base1 = Math.atan2(prevPt.y - cy, prevPt.x - cx);
  const base2 = Math.atan2(nextPt.y - cy, nextPt.x - cx);
  const del1 = Math.acos(Math.min(1, r / d1));
  const del2 = Math.acos(Math.min(1, r / d2));

  const isUnder = prevPt.y < cy - 10 && nextPt.y < cy - 10;
  const leftToRight = prevPt.x <= nextPt.x;
  // Clockwise over top when L->R; CCW under bottom when L->R
  const useCW = isUnder ? !leftToRight : leftToRight;

  if (useCW) {
    return { start: base1 + del1, end: base2 - del2, ccw: false };
  }
  return { start: base1 - del1, end: base2 + del2, ccw: true };
}

/**
 * Resolves exact canvas coordinates of all nodes & true tangent wrap geometry.
 */
export function computeCanvasElements(model, state, metrics) {
  const { pulleys, bodies, spec } = model;
  const pGeom = {};
  for (let i = 0; i < pulleys.length; i++) {
    const p = pulleys[i];
    const px = p.xNorm * metrics.width;
    const py = metersToCanvasY(state.pulleyHeights[i], metrics);
    const pr = visualPulleyPx(p, metrics.compact);
    pGeom[p.id] = { index: i, pulley: p, x: px, y: py, r: pr, angle: state.pulleyAngles[i] };
  }

  const bGeom = {};
  for (let i = 0; i < bodies.length; i++) {
    const b = bodies[i];
    const bx = b.xNorm * metrics.width;
    const bottomY = metersToCanvasY(state.bodyPos[i], metrics);
    const sz = blockSizeFromMass(b.mass, metrics.compact);
    bGeom[b.id] = {
      index: i,
      body: b,
      x: bx,
      topY: bottomY - sz.h,
      bottomY,
      w: sz.w,
      h: sz.h
    };
  }

  const getPt = (nd) => {
    if (nd.kind === 'mass' && bGeom[nd.id]) {
      return {
        x: bGeom[nd.id].x,
        y: bGeom[nd.id].topY + bGeom[nd.id].h * 0.5,
        topY: bGeom[nd.id].topY,
        bottomY: bGeom[nd.id].bottomY
      };
    }
    if (nd.kind === 'pulley' && pGeom[nd.id]) {
      return { x: pGeom[nd.id].x, y: pGeom[nd.id].y, r: pGeom[nd.id].r };
    }
    return { x: (nd.x ?? 0.5) * metrics.width, y: metrics.yCeilingPx };
  };

  const sGeom = spec.strings.map((s, sIdx) => {
    const si = model.stringInfos[sIdx];
    const segPts = [];
    const pts = s.nodes.map(getPt);
    for (let i = 0; i < s.nodes.length; i++) {
      const nd = s.nodes[i];
      const pt = pts[i];
      if (i === 0) {
        if (nd.kind === 'mass') {
          const nextPt = pts[1];
          const attachBottom = nextPt.y > pt.y + 4;
          segPts.push({ type: 'pt', x: pt.x, y: attachBottom ? pt.bottomY : pt.topY });
        } else {
          segPts.push({ type: 'pt', x: pt.x, y: pt.y });
        }
      } else if (i === s.nodes.length - 1) {
        if (nd.kind === 'mass') {
          const prevPt = pts[i - 1];
          const attachBottom = prevPt.y > pt.y + 4;
          segPts.push({ type: 'pt', x: pt.x, y: attachBottom ? pt.bottomY : pt.topY });
        } else {
          segPts.push({ type: 'pt', x: pt.x, y: pt.y });
        }
      } else if (nd.kind === 'pulley') {
        const arc = computePulleyArc(pts[i - 1], pt.x, pt.y, pt.r, pts[i + 1]);
        segPts.push({
          type: 'arc',
          cx: pt.x,
          cy: pt.y,
          r: pt.r,
          start: arc.start,
          end: arc.end,
          ccw: arc.ccw
        });
      }
    }
    return { stringDef: s, stringInfo: si, ops: segPts };
  });

  return { pGeom, bGeom, sGeom };
}

function pointToSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

/**
 * Hit-tests canvas pointer coordinates, separating Pulley Center Axle vs Outer Wheel Rim during string connect.
 */
export function hitTestCustomElement(x, y, model, state, metrics, options = {}) {
  const { pGeom, bGeom, sGeom } = computeCanvasElements(model, state, metrics);
  const isDrawingString = Boolean(options.isDrawingString);

  // 1. Check Masses
  for (const b of model.bodies) {
    const g = bGeom[b.id];
    if (x >= g.x - g.w * 0.5 - 8 && x <= g.x + g.w * 0.5 + 8 && y >= g.topY - 8 && y <= g.bottomY + 8) {
      return { kind: 'mass', id: b.id };
    }
  }

  // 2. Check Pulleys (Axle hub vs Rim when drawing a string!)
  for (const p of model.pulleys) {
    const g = pGeom[p.id];
    const dist = Math.hypot(x - g.x, y - g.y);
    if (dist <= g.r + 10) {
      if (isDrawingString) {
        const axleRadius = Math.max(10, Math.min(14, g.r * 0.42));
        return {
          kind: 'pulley',
          id: p.id,
          role: dist <= axleRadius ? 'axle' : 'wheel'
        };
      }
      return { kind: 'pulley', id: p.id };
    }
  }

  // 3. Check Strings
  if (!isDrawingString) {
    for (const sg of sGeom) {
      let prevPt = null;
      for (const op of sg.ops) {
        const enterPt =
          op.type === 'pt'
            ? { x: op.x, y: op.y }
            : { x: op.cx + Math.cos(op.start) * op.r, y: op.cy + Math.sin(op.start) * op.r };
        const exitPt =
          op.type === 'pt'
            ? { x: op.x, y: op.y }
            : { x: op.cx + Math.cos(op.end) * op.r, y: op.cy + Math.sin(op.end) * op.r };
        if (prevPt && pointToSegDist(x, y, prevPt.x, prevPt.y, enterPt.x, enterPt.y) <= 11) {
          return { kind: 'string', id: sg.stringDef.id };
        }
        prevPt = exitPt;
      }
    }
  }

  // 4. Ceiling anchor strip
  if (y <= metrics.yCeilingPx + 18 && y >= 8) {
    return { kind: 'ceiling', xNorm: Math.max(0.14, Math.min(0.92, x / metrics.width)) };
  }

  return null;
}

/**
 * Draws the Custom Workbench canvas: fixed pins, ceiling bar, strings, pulleys with axle hubs, blocks, vectors, and snap handles.
 */
export function drawCustom(ctx, state, layout, opts) {
  const { width, height, dpr } = layout;
  if (width < 20 || height < 20) return;

  const { model, toggles, drawThemeCache, projector, selected, drawStringDraft, hoverTarget, labeler } = opts;
  const metrics = getWorkbenchMetrics(width, height);
  const { compact, yCeilingPx, yFloorPx, rulerX, pxPerMeter } = metrics;
  const baseFont = projector ? 15 : compact ? 10 : 11.5;
  const canvasBounds = { width, height, pad: 6 };

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  ctx.fillStyle = drawThemeCache.bg;
  ctx.fillRect(0, 0, width, height);

  // Subtle horizontal grid + left ruler (0 m to 5 m)
  ctx.strokeStyle = drawThemeCache.grid;
  ctx.lineWidth = 1;
  for (let h = 0; h <= CUSTOM_MAX_HEIGHT_M + 1e-6; h += 0.5) {
    const gy = yFloorPx - h * pxPerMeter;
    ctx.beginPath();
    ctx.moveTo(rulerX, gy);
    ctx.lineTo(width - 14, gy);
    ctx.stroke();
  }

  ctx.strokeStyle = drawThemeCache.muted;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(rulerX, yFloorPx);
  ctx.lineTo(rulerX, yFloorPx - CUSTOM_MAX_HEIGHT_M * pxPerMeter);
  ctx.stroke();

  ctx.fillStyle = drawThemeCache.muted;
  ctx.font = `600 ${compact ? 9.5 : 11}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let h = 0; h <= CUSTOM_MAX_HEIGHT_M + 1e-6; h += 1.0) {
    const ty = yFloorPx - h * pxPerMeter;
    ctx.beginPath();
    ctx.moveTo(rulerX - 7, ty);
    ctx.lineTo(rulerX, ty);
    ctx.stroke();
    ctx.fillText(`${h.toFixed(0)} m`, rulerX - 10, ty);
  }

  // Floor
  ctx.fillStyle = drawThemeCache.floor;
  ctx.fillRect(14, yFloorPx, width - 28, 6);
  ctx.strokeStyle = drawThemeCache.structure;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(14, yFloorPx);
  ctx.lineTo(width - 14, yFloorPx);
  ctx.stroke();

  // Ceiling Bar
  const ceilStart = rulerX + 16;
  const ceilWidth = Math.max(120, width - ceilStart - 16);
  ctx.fillStyle = drawStringDraft ? '#1d4ed8' : drawThemeCache.structure;
  ctx.fillRect(ceilStart, yCeilingPx - 9, ceilWidth, 9);
  ctx.strokeStyle = drawThemeCache.muted;
  ctx.lineWidth = 1.1;
  for (let hx = ceilStart + 6; hx <= ceilStart + ceilWidth - 8; hx += 14) {
    ctx.beginPath();
    ctx.moveTo(hx, yCeilingPx - 9);
    ctx.lineTo(hx + 6, yCeilingPx - 16);
    ctx.stroke();
  }

  const { pGeom, bGeom, sGeom } = computeCanvasElements(model, state, metrics);

  // Draw Strings
  for (const sg of sGeom) {
    const isSel = selected && selected.kind === 'string' && selected.id === sg.stringDef.id;
    const isHov = hoverTarget && hoverTarget.kind === 'string' && hoverTarget.id === sg.stringDef.id;
    const heavy = sg.stringDef.stringMass > 0;

    ctx.save();
    ctx.strokeStyle = isSel ? '#2563eb' : isHov ? '#0284c7' : drawThemeCache.rope;
    ctx.lineWidth = (heavy ? 4.2 : 2.6) + (isSel ? 2 : 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    let started = false;
    for (const op of sg.ops) {
      if (op.type === 'pt') {
        if (!started) {
          ctx.moveTo(op.x, op.y);
          started = true;
        } else {
          ctx.lineTo(op.x, op.y);
        }
      } else {
        const sx = op.cx + Math.cos(op.start) * op.r;
        const sy = op.cy + Math.sin(op.start) * op.r;
        if (!started) {
          ctx.moveTo(sx, sy);
          started = true;
        } else {
          ctx.lineTo(sx, sy);
        }
        ctx.arc(op.cx, op.cy, op.r, op.start, op.end, op.ccw);
      }
    }
    ctx.stroke();

    // Ceiling anchor bolts
    for (const nd of sg.stringDef.nodes) {
      if (nd.kind === 'ceiling') {
        const ax = (nd.x ?? 0.5) * width;
        ctx.fillStyle = drawThemeCache.structure;
        ctx.beginPath();
        ctx.arc(ax, yCeilingPx + 1, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // String preview: ONLY tracks live pointer while user is actively holding mouse/touch button OR hovering a valid snap target
  if (drawStringDraft && drawStringDraft.nodes.length > 0) {
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2.6;
    ctx.setLineDash([6, 4]);
    const previewNodes = [...drawStringDraft.nodes];
    if (hoverTarget) {
      const last = previewNodes[previewNodes.length - 1];
      const sameTarget = last.kind === hoverTarget.kind && last.id === hoverTarget.id && hoverTarget.kind !== 'ceiling';
      if (!sameTarget && hoverTarget.kind === 'pulley' && hoverTarget.role === 'wheel') {
        previewNodes.push({ kind: 'pulley', id: hoverTarget.id, role: 'wheel' });
      }
    }

    const resolvePt = (nd) => {
      if (nd.kind === 'mass' && bGeom[nd.id]) return { x: bGeom[nd.id].x, y: bGeom[nd.id].topY + bGeom[nd.id].h * 0.5 };
      if (nd.kind === 'pulley' && pGeom[nd.id]) return { x: pGeom[nd.id].x, y: pGeom[nd.id].y, r: pGeom[nd.id].r };
      return { x: (nd.x ?? 0.5) * width, y: yCeilingPx };
    };

    const snapHoverPt =
      !drawStringDraft.isHolding && hoverTarget
        ? resolvePt(
            hoverTarget.kind === 'ceiling'
              ? { kind: 'ceiling', x: hoverTarget.xNorm }
              : { kind: hoverTarget.kind, id: hoverTarget.id }
          )
        : null;
    const tailPt = drawStringDraft.isHolding ? drawStringDraft.cursor : snapHoverPt;
    const fallbackPt = resolvePt(previewNodes[previewNodes.length - 1]);
    const nextTargetPt = tailPt || fallbackPt;

    ctx.beginPath();
    previewNodes.forEach((nd, idx) => {
      const p = resolvePt(nd);
      if (idx === 0) {
        ctx.moveTo(p.x, p.y);
      } else if (nd.kind === 'pulley' && idx > 0 && nd.role !== 'axle') {
        const prev = resolvePt(previewNodes[idx - 1]);
        const next = idx + 1 < previewNodes.length ? resolvePt(previewNodes[idx + 1]) : nextTargetPt;
        const arc = computePulleyArc(prev, p.x, p.y, p.r, next);
        ctx.lineTo(p.x + Math.cos(arc.start) * p.r, p.y + Math.sin(arc.start) * p.r);
        ctx.arc(p.x, p.y, p.r, arc.start, arc.end, arc.ccw);
      } else {
        ctx.lineTo(p.x, p.y);
      }
    });
    if (tailPt) {
      ctx.lineTo(tailPt.x, tailPt.y);
    }
    ctx.stroke();

    // Highlight already-chosen start/path nodes cleanly in green so user sees string anchor without mouse chasing
    ctx.setLineDash([]);
    drawStringDraft.nodes.forEach((nd) => {
      const pt = resolvePt(nd);
      ctx.fillStyle = '#16a34a';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
    ctx.restore();
  }

  // Pulleys (with distinct visual mount style for Ceiling, Fixed-XY Wall Pin, or Movable)
  for (const p of model.pulleys) {
    const pg = pGeom[p.id];
    const isSel = selected && selected.kind === 'pulley' && selected.id === p.id;
    const isHov = hoverTarget && hoverTarget.kind === 'pulley' && hoverTarget.id === p.id;

    if (p.mountMode === 'ceiling') {
      ctx.strokeStyle = drawThemeCache.structure;
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.moveTo(pg.x, yCeilingPx);
      ctx.lineTo(pg.x, pg.y);
      ctx.stroke();
    } else if (p.mountMode === 'fixed-xy') {
      // Subtle fixed-pivot bracket behind the center hub (rotates only, stationary in space)
      ctx.fillStyle = drawThemeCache.structure;
      ctx.beginPath();
      ctx.arc(pg.x, pg.y, 10, 0, Math.PI * 2);
      ctx.fill();
    }

    if (isSel || isHov) {
      ctx.save();
      ctx.strokeStyle = isSel ? '#2563eb' : 'rgba(37,99,235,0.55)';
      ctx.lineWidth = 3;
      ctx.setLineDash(isSel ? [] : [4, 3]);
      ctx.beginPath();
      ctx.arc(pg.x, pg.y, pg.r + 6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(pg.x, pg.y);
    ctx.rotate(pg.angle);

    ctx.fillStyle = drawThemeCache.pulleyFill;
    ctx.strokeStyle = drawThemeCache.pulleyStroke;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.arc(0, 0, pg.r - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.strokeStyle = drawThemeCache.muted;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(4, pg.r - 5), 0, Math.PI * 2);
    ctx.stroke();

    for (let s = 0; s < 6; s++) {
      const ang = (s * Math.PI) / 3;
      ctx.strokeStyle = s === 0 ? drawThemeCache.vectors.acceleration : drawThemeCache.pulleyStroke;
      ctx.lineWidth = s === 0 ? 2.5 : 1.5;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(ang) * Math.max(3, pg.r - 6), Math.sin(ang) * Math.max(3, pg.r - 6));
      ctx.stroke();
    }

    ctx.fillStyle = drawThemeCache.structure;
    ctx.beginPath();
    ctx.arc(0, 0, 5.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // During Draw String mode, show bright Rim + Center Axle snap handles on every pulley!
    if (drawStringDraft) {
      const axleR = Math.max(10, Math.min(13, pg.r * 0.42));
      const hovAxle = isHov && hoverTarget.role === 'axle';
      const hovRim = isHov && hoverTarget.role === 'wheel';

      ctx.save();
      ctx.strokeStyle = hovRim ? '#16a34a' : '#2563eb';
      ctx.lineWidth = hovRim ? 3.5 : 2;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.arc(pg.x, pg.y, pg.r + 3, 0, Math.PI * 2);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = hovAxle ? '#ea580c' : '#2563eb';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(pg.x, pg.y, axleR * 0.65, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (toggles.showLabels) {
      ctx.fillStyle = drawThemeCache.muted;
      ctx.font = `600 ${Math.max(10, baseFont - 1)}px Inter, sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      const tag = p.mountMode === 'movable' ? 'Mov' : '';
      const massTxt = p.M > 0 ? ` ${formatNumber(p.M, 1)}kg` : '';
      ctx.fillText(`${p.displayLabel}${tag ? `(${tag})` : ''}${massTxt}`, pg.x + pg.r + 7, pg.y);
    }
  }

  // Hanging Mass Blocks
  const palette = [drawThemeCache.mass1, drawThemeCache.mass2, '#7c3aed', '#d97706', '#0284c7', '#db2777'];
  for (let i = 0; i < model.bodies.length; i++) {
    const b = model.bodies[i];
    const gb = bGeom[b.id];
    const color = palette[i % palette.length];
    const isSel = selected && selected.kind === 'mass' && selected.id === b.id;
    const isHov = hoverTarget && hoverTarget.kind === 'mass' && hoverTarget.id === b.id;

    if (isSel || isHov || drawStringDraft) {
      ctx.save();
      ctx.strokeStyle = isSel ? '#2563eb' : drawStringDraft ? (isHov ? '#16a34a' : '#2563eb') : 'rgba(37,99,235,0.45)';
      ctx.lineWidth = isSel || isHov ? 3 : 1.8;
      ctx.setLineDash(isSel ? [] : [4, 3]);
      ctx.strokeRect(gb.x - gb.w * 0.5 - 5, gb.topY - 5, gb.w + 10, gb.h + 10);
      ctx.restore();
    }

    ctx.fillStyle = color;
    ctx.strokeStyle = drawThemeCache.pulleyStroke;
    ctx.lineWidth = 2;
    ctx.fillRect(gb.x - gb.w * 0.5, gb.topY, gb.w, gb.h);
    ctx.strokeRect(gb.x - gb.w * 0.5, gb.topY, gb.w, gb.h);

    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${baseFont}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(b.displayLabel, gb.x, gb.topY + gb.h * 0.36);
    if (toggles.showLabels) {
      ctx.font = `600 ${Math.max(9.5, baseFont - 1)}px ui-monospace, monospace`;
      ctx.fillText(`${formatNumber(b.mass, 1)} kg`, gb.x, gb.topY + gb.h * 0.68);
    }
  }

  // Force & Motion Vectors
  let maxForceRef = 10;
  for (const b of model.bodies) maxForceRef = Math.max(maxForceRef, b.mass * model.g);
  for (let c = 0; c < state.tensions.length; c++) maxForceRef = Math.max(maxForceRef, Math.abs(state.tensions[c]));

  const maxVecPx = compact ? 62 : 84;
  const forceScale = maxVecPx / maxForceRef;
  const vc = drawThemeCache.vectors;
  const labelFont = Math.max(9.5, baseFont - 1.5);

  if (labeler) {
    const obstacles = [];
    for (const p of model.pulleys) {
      const pg = pGeom[p.id];
      if (pg) obstacles.push({ kind: 'circle', cx: pg.x, cy: pg.y, r: pg.r + 6, label: `p-${p.id}` });
    }
    for (const b of model.bodies) {
      const gb = bGeom[b.id];
      if (gb) obstacles.push({ kind: 'aabb', x: gb.x - gb.w * 0.5, y: gb.topY, w: gb.w, h: gb.h, margin: 6, label: `m-${b.id}` });
    }
    labeler.beginFrame({ bounds: canvasBounds, labelBg: drawThemeCache.labelBg, projector, obstacles });
  }

  for (let i = 0; i < model.bodies.length; i++) {
    const b = model.bodies[i];
    const gb = bGeom[b.id];
    // Put labels on the outward side relative to connected pulley so sibling blocks never collide
    let refX = width * 0.5;
    for (const seg of model.segments) {
      if (seg.u.kind === 'mass' && seg.u.id === b.id && seg.v.kind === 'pulley' && pGeom[seg.v.id]) {
        refX = pGeom[seg.v.id].x;
        break;
      }
      if (seg.v.kind === 'mass' && seg.v.id === b.id && seg.u.kind === 'pulley' && pGeom[seg.u.id]) {
        refX = pGeom[seg.u.id].x;
        break;
      }
    }
    const side = gb.x < refX ? 'left' : 'right';

    if (toggles.showWeight) {
      const w = b.mass * model.g;
      const len = scaleVectorLength(w, forceScale, 14, maxVecPx);
      drawVector(ctx, {
        x: gb.x - 5,
        y: gb.bottomY - 3,
        dx: 0,
        dy: len,
        color: vc.weight,
        shortLabel: `${b.displayLabel}g`,
        fullLabel: `${b.displayLabel}g = ${formatNumber(w, 1)} N`,
        labelKey: `ca-w-${b.id}`,
        showLabel: toggles.showLabels,
        labelSide: side,
        bounds: canvasBounds,
        labelBg: drawThemeCache.labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
    }

    if (toggles.showTension) {
      let tUp = 0;
      for (let c = 0; c < model.segments.length; c++) {
        const seg = model.segments[c];
        if ((seg.u.kind === 'mass' && seg.u.id === b.id && seg.row[b.dofIndex] > 0) ||
            (seg.v.kind === 'mass' && seg.v.id === b.id && seg.row[b.dofIndex] > 0)) {
          tUp += Math.max(0, state.tensions[c]);
        }
      }
      if (tUp > 1e-3) {
        const len = scaleVectorLength(tUp, forceScale, 14, maxVecPx);
        drawVector(ctx, {
          x: gb.x + 5,
          y: gb.topY,
          dx: 0,
          dy: -len,
          color: vc.tension,
          shortLabel: `T_${i + 1}`,
          fullLabel: `T = ${formatNumber(tUp, 1)} N`,
          labelKey: `ca-t-${b.id}`,
          showLabel: toggles.showLabels,
          labelSide: side,
          bounds: canvasBounds,
          labelBg: drawThemeCache.labelBg,
          labeler,
          projector,
          fontSize: labelFont
        });
      }
    }

    if (toggles.showVelocity && Math.abs(state.bodyVel[i]) > 1e-3) {
      const v = state.bodyVel[i];
      const len = scaleVectorLength(v, 20, 14, maxVecPx);
      const xOff = side === 'left' ? -gb.w * 0.5 - 12 : gb.w * 0.5 + 12;
      drawVector(ctx, {
        x: gb.x + xOff,
        y: gb.topY + gb.h * 0.5,
        dx: 0,
        dy: Math.sign(v) * len,
        color: vc.velocity,
        shortLabel: `v_${i + 1}`,
        fullLabel: `v = ${formatNumber(Math.abs(v), 2)} m/s`,
        labelKey: `ca-v-${b.id}`,
        showLabel: toggles.showLabels,
        labelSide: side,
        bounds: canvasBounds,
        labelBg: drawThemeCache.labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
    }

    if (toggles.showAccel && Math.abs(state.bodyAcc[i]) > 1e-3 && !state.stopped) {
      const a = state.bodyAcc[i];
      const len = scaleVectorLength(a, 11, 14, maxVecPx);
      const extra = Math.abs(state.bodyVel[i]) > 1e-3 && toggles.showVelocity ? 26 : 12;
      const xOff = side === 'left' ? -gb.w * 0.5 - extra : gb.w * 0.5 + extra;
      drawVector(ctx, {
        x: gb.x + xOff,
        y: gb.topY + gb.h * 0.5,
        dx: 0,
        dy: Math.sign(a) * len,
        color: vc.acceleration,
        shortLabel: `a_${i + 1}`,
        fullLabel: `a = ${formatNumber(Math.abs(a), 2)} m/s²`,
        labelKey: `ca-a-${b.id}`,
        showLabel: toggles.showLabels,
        labelSide: side,
        bounds: canvasBounds,
        labelBg: drawThemeCache.labelBg,
        labeler,
        projector,
        fontSize: labelFont
      });
    }
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

export function getCustomFormulaHTML(model, state) {
  const { pulleys, bodies, stringInfos, g } = model;
  const headerBadge = `${bodies.length} Mass${bodies.length !== 1 ? 'es' : ''} · ${pulleys.length} Pulley${pulleys.length !== 1 ? 's' : ''} · ${stringInfos.length} String${stringInfos.length !== 1 ? 's' : ''}`;

  const pulleyEqs = pulleys
    .map((p, idx) => {
      const I = 0.5 * p.M * p.R * p.R;
      const iEff = 0.5 * p.M;
      const roleTag = p.pinned ? 'Fixed' : 'Movable';
      const fricTxt = p.friction > 0 ? `, f_r = τ/R = ${formatNumber(p.friction / p.R, 2)} N` : '';
      const accTxt = !p.pinned ? `, a_${p.displayLabel} = ${formatSigned(state.pulleyAcc[idx], 'm/s²', 2)}` : '';
      return `${p.displayLabel} (${roleTag}): I = ½MR² = ${formatNumber(I, 4)} kg·m², I/R² = ${formatNumber(iEff, 2)} kg${fricTxt}${accTxt}`;
    })
    .join('<br>');

  const massLines = bodies
    .map((b, i) => {
      const a = state.stopped ? 0 : state.bodyAcc[i];
      const fNet = b.mass * a;
      return `${b.displayLabel} = ${formatWithUnit(b.mass, 'kg', 1)}: a = <strong>${formatSigned(a, 'm/s²', 3)}</strong> &nbsp;|&nbsp; F_net = m(${formatSigned(a, '', 2)}) = ${formatSigned(fNet, 'N', 2)}`;
    })
    .join('<br>');

  const stringLines = stringInfos
    .map((si) => {
      const segTensions = [];
      for (let k = 0; k < si.segCount; k++) {
        segTensions.push(`T_${k + 1} = ${formatWithUnit(state.tensions[si.segStartIdx + k] ?? 0, 'N', 2)}`);
      }
      const uniqueCheck = new Set();
      for (let k = 0; k < si.segCount; k++) uniqueCheck.add((state.tensions[si.segStartIdx + k] ?? 0).toFixed(2));
      const tSummary =
        uniqueCheck.size === 1
          ? `T = <strong>${formatWithUnit(state.tensions[si.segStartIdx] ?? 0, 'N', 2)}</strong> (uniform)`
          : `<strong>${segTensions.join(' , ')}</strong> <span style="color:var(--text-muted)">(ΔT = (I/R²)a + τ/R)</span>`;
      const pathStr = si.nodes.map((n) => (n.kind === 'ceiling' ? 'Ceil' : formatElementLabel(n.id))).join('–');
      return `${si.displayLabel} (${pathStr}): ${tSummary}`;
    })
    .join('<br>');

  const mEffTotal = model.M_diag.reduce((acc, v) => acc + v, 0);

  return {
    badgeText: headerBadge,
    html: `
      <div class="formula-step">
        <div class="formula-step__title">1. Pulley Inertia &amp; Effective System Mass (g = ${formatNumber(g, 2)} m/s²)</div>
        <div class="formula-step__eq">
          ${pulleyEqs || 'No pulleys added'}
          ${bodies.length > 0 ? `<br>ΣM_eff (trans + I/R²) = <strong>${formatNumber(mEffTotal, 2)} kg</strong>` : ''}
        </div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">2. Free-Body Equations (mg − T = ma)</div>
        <div class="formula-step__eq">${massLines || 'No masses added'}</div>
      </div>
      <div class="formula-step">
        <div class="formula-step__title">3. String Tensions (Constraint Segments)</div>
        <div class="formula-step__eq">${stringLines || 'No strings connected'}</div>
      </div>
    `
  };
}
