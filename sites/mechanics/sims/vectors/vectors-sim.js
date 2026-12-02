/**
 * vectors-sim.js — Vector Addition, Subtraction, Resolution & Polygon Method Simulation
 *
 * Interactive, animated 2D vector workbench reusing shared modules:
 *   - /shared/js/vectors.js (drawVector, createVectorLabeler, isDebugLabels)
 *   - /shared/js/vectorHandles.js (createGridViewport, drawCoordinateGrid, drawVectorHandle, createVectorHandleController)
 *   - /shared/js/graph.js (createLiveGraph with angle curve + moving marker)
 *   - /shared/js/controls.js, urlState.js, projector.js, recorder.js, smartboard.js, format.js
 */

import { drawVector, createVectorLabeler, isDebugLabels } from '../../../../shared/js/vectors.js';
import {
  snapValue,
  createGridViewport,
  drawCoordinateGrid,
  drawVectorHandle,
  createVectorHandleController
} from '../../../../shared/js/vectorHandles.js';
import { createLiveGraph } from '../../../../shared/js/graph.js';
import { createSliderInput, createToggle, createSelect } from '../../../../shared/js/controls.js';
import { decodeStateFromURL, syncURLState, copyShareURL } from '../../../../shared/js/urlState.js';
import { initProjectorMode } from '../../../../shared/js/projector.js';
import { captureCanvasPNG, createCanvasRecorder } from '../../../../shared/js/recorder.js';
import { initSmartboardInk } from '../../../../shared/js/smartboard.js';
import { formatNumber, formatSigned } from '../../../../shared/js/format.js';
import { drawLabBackdrop } from '../../../../shared/js/labStudio.js';
import { createVideoDemoPlayer } from './demoPlayer.js';
import {
  CUSTOM_COLORS,
  CUSTOM_TEMPLATES,
  MAX_CUSTOM_VECTORS,
  MAX_CUSTOM_NODES,
  defaultCustomSpec,
  cloneCustomSpec,
  sanitizeCustomSpec,
  computeCustomMetrics,
  getCustomFitPoints,
  getCustomHandles,
  applyCustomDrag,
  hitTestCustomVectorShaft,
  drawCustomScene,
  getCustomFormulaHTML
} from './customVectors.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const ANIM_DURATION_MS = 600;
const EQUILIBRIUM_TOL = 0.05;
const MAX_MULTI_VECTORS = 5;
const MIN_MULTI_VECTORS = 2;

function defaultMultiVecs() {
  return [
    { mag: 6, ang: 20 },
    { mag: 5, ang: 105 },
    { mag: 4, ang: 215 }
  ];
}

function sanitizeMultiVecs(raw) {
  if (!Array.isArray(raw) || raw.length < MIN_MULTI_VECTORS) {
    return defaultMultiVecs();
  }
  return raw.slice(0, MAX_MULTI_VECTORS).map((v) => ({
    mag: Math.max(0, Math.min(20, Number.isFinite(Number(v?.mag)) ? Number(v.mag) : 5)),
    ang: normalizeDeg(Number.isFinite(Number(v?.ang)) ? Number(v.ang) : 0)
  }));
}

function sanitizeMultiOrder(raw, len) {
  if (!Array.isArray(raw) || raw.length !== len) {
    return Array.from({ length: len }, (_, i) => i);
  }
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const idx = Math.trunc(Number(item));
    if (idx >= 0 && idx < len && !seen.has(idx)) {
      seen.add(idx);
      out.push(idx);
    }
  }
  for (let i = 0; i < len; i++) {
    if (!seen.has(i)) out.push(i);
  }
  return out;
}

export function normalizeDeg(deg) {
  if (!Number.isFinite(deg)) return 0;
  let d = deg % 360;
  if (d < 0) d += 360;
  if (Math.abs(d - 360) < 1e-6) d = 0;
  return d;
}

export function polarToCart(mag, angDeg) {
  const rad = angDeg * DEG_TO_RAD;
  return {
    x: mag * Math.cos(rad),
    y: mag * Math.sin(rad)
  };
}

export function cartToPolar(dx, dy) {
  const mag = Math.hypot(dx, dy);
  const ang = mag < 1e-9 ? 0 : normalizeDeg(Math.atan2(dy, dx) * RAD_TO_DEG);
  return { mag, ang };
}

export function angleBetweenDeg(angA, angB) {
  let diff = Math.abs(normalizeDeg(angA) - normalizeDeg(angB));
  if (diff > 180) diff = 360 - diff;
  return diff;
}

function easeOutCubic(t) {
  const c = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - c, 3);
}

export function defineParams() {
  return {
    mode: { type: 'string', default: 'addition', allowed: ['addition', 'subtraction', 'resolution', 'multiple'] },
    addMethod: { type: 'string', default: 'triangle', allowed: ['triangle', 'parallelogram', 'components'] },
    subMethod: { type: 'string', default: 'plus-neg', allowed: ['plus-neg', 'tip-to-tip'] },
    showBMinusA: { type: 'boolean', default: false },
    magA: { type: 'number', min: 0, max: 20, step: 0.1, default: 6, precision: 2 },
    angA: { type: 'number', min: 0, max: 360, step: 1, default: 15, precision: 1 },
    tailAx: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    tailAy: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    magB: { type: 'number', min: 0, max: 20, step: 0.1, default: 5, precision: 2 },
    angB: { type: 'number', min: 0, max: 360, step: 1, default: 80, precision: 1 },
    tailBx: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    tailBy: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    magV: { type: 'number', min: 0, max: 20, step: 0.1, default: 10, precision: 2 },
    angV: { type: 'number', min: 0, max: 360, step: 1, default: 35, precision: 1 },
    tailVx: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    tailVy: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    axisPhi: { type: 'number', min: -180, max: 180, step: 1, default: 0, precision: 1 },
    showRotatedAxes: { type: 'boolean', default: true },
    multiVecs: { type: 'json', default: defaultMultiVecs() },
    multiOrder: { type: 'json', default: [0, 1, 2] },
    multiOriginX: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    multiOriginY: { type: 'number', min: -20, max: 20, step: 0.5, default: 0, precision: 2 },
    gridUnit: { type: 'number', min: 0.5, max: 5, step: 0.5, default: 1, precision: 1 },
    snapToGrid: { type: 'boolean', default: false },
    autoFit: { type: 'boolean', default: true },
    showLabels: { type: 'boolean', default: true },
    showAngleArc: { type: 'boolean', default: true },
    showComponents: { type: 'boolean', default: true },
    predictHideR: { type: 'boolean', default: false },
    customMode: { type: 'boolean', default: false },
    customSpec: { type: 'json', default: defaultCustomSpec() }
  };
}

export const presets = [
  {
    id: 'perp-3-4',
    label: '3 N and 4 N perpendicular',
    params: {
      mode: 'addition',
      addMethod: 'triangle',
      magA: 3,
      angA: 0,
      tailAx: 0,
      tailAy: 0,
      magB: 4,
      angB: 90,
      tailBx: 0,
      tailBy: 0
    }
  },
  {
    id: 'equal-60',
    label: 'Equal vectors at 60°',
    params: {
      mode: 'addition',
      addMethod: 'parallelogram',
      magA: 8,
      angA: 0,
      tailAx: 0,
      tailAy: 0,
      magB: 8,
      angB: 60,
      tailBx: 0,
      tailBy: 0
    }
  },
  {
    id: 'opposite',
    label: 'Opposite vectors',
    params: {
      mode: 'addition',
      addMethod: 'triangle',
      magA: 10,
      angA: 25,
      tailAx: 0,
      tailAy: 0,
      magB: 6,
      angB: 205,
      tailBx: 0,
      tailBy: 0
    }
  },
  {
    id: 'equilibrium-3',
    label: 'Force equilibrium of three vectors',
    params: {
      mode: 'multiple',
      multiVecs: [
        { mag: 8, ang: 0 },
        { mag: 8, ang: 120 },
        { mag: 8, ang: 240 }
      ],
      multiOrder: [0, 1, 2],
      multiOriginX: 0,
      multiOriginY: 0
    }
  },
  {
    id: 'resolution-20-30',
    label: 'Resolution: 20 at 30°',
    params: {
      mode: 'resolution',
      magV: 20,
      angV: 30,
      tailVx: 0,
      tailVy: 0,
      axisPhi: 0
    }
  },
  {
    id: 'subtraction-demo',
    label: 'Subtraction: A − B (60°)',
    params: {
      mode: 'subtraction',
      subMethod: 'plus-neg',
      magA: 8,
      angA: 20,
      tailAx: 0,
      tailAy: 0,
      magB: 6,
      angB: 80,
      tailBx: 0,
      tailBy: 0,
      showBMinusA: true
    }
  }
];

export const problems = [
  {
    id: 'vec-prob-1',
    level: 'Foundation',
    title: 'Problem 1: Perpendicular Forces',
    question:
      'Two forces of 6 N and 8 N act at right angles (90°) to each other. Find the magnitude of the resultant force R and its direction angle relative to the 6 N force.',
    setupParams: {
      mode: 'addition',
      addMethod: 'parallelogram',
      magA: 6,
      angA: 0,
      tailAx: 0,
      tailAy: 0,
      magB: 8,
      angB: 90,
      tailBx: 0,
      tailBy: 0,
      predictHideR: false
    },
    inputs: [
      { key: 'R', label: 'Resultant Magnitude |R|', unit: 'N', answer: 10.0, tolerance: 0.1 },
      { key: 'alpha', label: 'Direction from 6 N force', unit: 'deg', answer: 53.13, tolerance: 0.5 }
    ],
    hint:
      'Because θ = 90°, cos(90°) = 0, so |R| = √(A² + B²) and tan(α) = B / A.',
    solutionHtml: `
      <p><strong>1. Magnitude:</strong></p>
      <p class="mono">|R| = √(6² + 8² + 2·6·8·cos 90°) = √(36 + 64) = √100 = <strong>10.00 N</strong></p>
      <p><strong>2. Direction from the 6 N force:</strong></p>
      <p class="mono">α = arctan(8 / 6) = arctan(1.333) ≈ <strong>53.13°</strong></p>
    `
  },
  {
    id: 'vec-prob-2',
    level: 'Core',
    title: 'Problem 2: Equal Vectors with Equal Resultant',
    question:
      'Two vectors of equal magnitude 10 have a resultant of magnitude 10. Find the angle θ between the two vectors.',
    setupParams: {
      mode: 'addition',
      addMethod: 'parallelogram',
      magA: 10,
      angA: 0,
      tailAx: 0,
      tailAy: 0,
      magB: 10,
      angB: 120,
      tailBx: 0,
      tailBy: 0,
      predictHideR: false
    },
    inputs: [
      { key: 'theta', label: 'Angle between vectors (θ)', unit: 'deg', answer: 120, tolerance: 0.5 }
    ],
    hint:
      'Substitute A = 10, B = 10, and |R| = 10 into R² = A² + B² + 2AB cos(θ) and solve for cos(θ).',
    solutionHtml: `
      <p><strong>Apply the Law of Cosines for vector addition:</strong></p>
      <p class="mono">R² = A² + B² + 2AB cos(θ)</p>
      <p class="mono">10² = 10² + 10² + 2(10)(10) cos(θ)</p>
      <p class="mono">100 = 200 + 200 cos(θ) &rArr; cos(θ) = &minus;100 / 200 = &minus;0.5</p>
      <p class="mono">θ = arccos(&minus;0.5) = <strong>120°</strong></p>
    `
  },
  {
    id: 'vec-prob-3',
    level: 'Advanced',
    title: 'Problem 3: Components, Rotated Axes & Dot Product',
    question:
      'A vector V of magnitude 20 makes 30° with the +x-axis. (a) Find Vx and Vy. (b) Find the axis rotation angle φ (in deg, +CCW, or equivalent 0–360°) so that its x′-component equals its y′-component after rotating the axes. (c) Also find the angle between A = 3i + 4j and B = 4i − 3j.',
    setupParams: {
      mode: 'resolution',
      magV: 20,
      angV: 30,
      tailVx: 0,
      tailVy: 0,
      axisPhi: 0,
      showRotatedAxes: true
    },
    inputs: [
      { key: 'vx', label: 'Component Vx', unit: 'units', answer: 17.32, tolerance: 0.15 },
      { key: 'vy', label: 'Component Vy', unit: 'units', answer: 10.0, tolerance: 0.1 },
      { key: 'phi', label: 'Axis rotation φ (e.g. -15 or 345)', unit: 'deg', answer: -15, acceptedValues: [-15, 345], tolerance: 0.5 },
      { key: 'dotAng', label: 'Angle between 3i+4j and 4i−3j', unit: 'deg', answer: 90, tolerance: 0.5 }
    ],
    hint:
      'For Vx′ = Vy′, we need cos(θ − φ) = sin(θ − φ), so θ − φ = 45° (hence φ = 30° − 45° = −15°, or 345°). For A and B, compute A·B = AxBx + AyBy.',
    solutionHtml: `
      <p><strong>(a) Standard components (V = 20, θ = 30°):</strong></p>
      <p class="mono">Vx = 20 cos(30°) = 20 × 0.8660 = <strong>17.32</strong></p>
      <p class="mono">Vy = 20 sin(30°) = 20 × 0.5000 = <strong>10.00</strong></p>
      <p><strong>(b) Equal components after rotating axes by φ:</strong></p>
      <p class="mono">Vx′ = Vy′ &rArr; cos(30° − φ) = sin(30° − φ) &rArr; 30° − φ = 45° &rArr; φ = <strong>&minus;15°</strong> (or <strong>345°</strong>; 15° clockwise)</p>
      <p class="muted">Note: Rotating the vector itself by +15° to 45° also yields equal components.</p>
      <p><strong>(c) Angle between A = 3i + 4j and B = 4i &minus; 3j:</strong></p>
      <p class="mono">A·B = (3)(4) + (4)(&minus;3) = 12 &minus; 12 = 0 &rArr; vectors are perpendicular, angle = <strong>90°</strong></p>
    `
  }
];

function getPalette() {
  const root = document.documentElement;
  const isDark =
    root.getAttribute('data-theme') === 'dark' ||
    root.getAttribute('data-projector') === 'true' ||
    (root.getAttribute('data-theme') !== 'light' &&
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  const styles = typeof getComputedStyle === 'function' ? getComputedStyle(root) : null;
  const readVar = (name, fb) => (styles ? styles.getPropertyValue(name).trim() || fb : fb);

  return {
    bgCanvas: readVar('--bg-canvas', isDark ? '#0f172a' : '#ffffff'),
    gridColor: readVar('--canvas-grid', isDark ? 'rgba(241,245,249,0.09)' : 'rgba(15,23,42,0.08)'),
    subGridColor: isDark ? 'rgba(241,245,249,0.04)' : 'rgba(15,23,42,0.035)',
    axisColor: readVar('--canvas-axis', isDark ? '#94a3b8' : '#64748b'),
    textPrimary: readVar('--text-primary', isDark ? '#f1f5f9' : '#0f172a'),
    textMuted: readVar('--text-muted', isDark ? '#94a3b8' : '#64748b'),
    vecA: isDark ? '#60a5fa' : '#2563eb',        // Blue
    vecB: isDark ? '#fb923c' : '#ea580c',        // Orange
    vecR: isDark ? '#f87171' : '#dc2626',        // Red
    vecComp: isDark ? '#6ee7b7' : '#4d7c6f',     // Grey-green dashed
    vecGhost: isDark ? '#94a3b8' : '#64748b',    // Light dashed construction
    vecRotAxis: isDark ? '#2dd4bf' : '#0d9488',
    vecAlt: isDark ? '#a78bfa' : '#7c3aed',
    multiColors: isDark
      ? ['#60a5fa', '#fb923c', '#2dd4bf', '#a78bfa', '#fbbf24']
      : ['#2563eb', '#ea580c', '#0d9488', '#7c3aed', '#b45309']
  };
}

export function computeVectorMetrics(params) {
  const A = polarToCart(params.magA, params.angA);
  const B = polarToCart(params.magB, params.angB);
  const thetaAB = angleBetweenDeg(params.angA, params.angB);

  const addR = { x: A.x + B.x, y: A.y + B.y };
  const addRPolar = cartToPolar(addR.x, addR.y);
  // Signed angle alpha from A to R in (-180, 180]
  let alphaFromA = addRPolar.ang - params.angA;
  while (alphaFromA > 180) alphaFromA -= 360;
  while (alphaFromA <= -180) alphaFromA += 360;

  const subR = { x: A.x - B.x, y: A.y - B.y };
  const subRPolar = cartToPolar(subR.x, subR.y);
  const subRev = { x: B.x - A.x, y: B.y - A.y };
  const subRevPolar = cartToPolar(subRev.x, subRev.y);

  const V = polarToCart(params.magV, params.angV);
  const relAngDeg = normalizeDeg(params.angV - params.axisPhi);
  const Vrot = polarToCart(params.magV, params.angV - params.axisPhi);

  const multiList = sanitizeMultiVecs(params.multiVecs);
  const order = sanitizeMultiOrder(params.multiOrder, multiList.length);
  let sumX = 0;
  let sumY = 0;
  const chainSegments = [];
  let curX = params.multiOriginX || 0;
  let curY = params.multiOriginY || 0;
  for (let k = 0; k < order.length; k++) {
    const idx = order[k];
    const mv = multiList[idx];
    const c = polarToCart(mv.mag, mv.ang);
    chainSegments.push({
      idx,
      name: `V${idx + 1}`,
      mag: mv.mag,
      ang: mv.ang,
      dx: c.x,
      dy: c.y,
      tailX: curX,
      tailY: curY,
      tipX: curX + c.x,
      tipY: curY + c.y
    });
    curX += c.x;
    curY += c.y;
    sumX += c.x;
    sumY += c.y;
  }
  const multiRPolar = cartToPolar(sumX, sumY);
  const isPolygonClosed = multiRPolar.mag <= EQUILIBRIUM_TOL;

  return {
    A,
    B,
    thetaAB,
    addR,
    addRPolar,
    alphaFromA,
    subR,
    subRPolar,
    subRev,
    subRevPolar,
    V,
    relAngDeg,
    Vrot,
    multiList,
    order,
    chainSegments,
    multiR: { x: sumX, y: sumY },
    multiRPolar,
    isPolygonClosed
  };
}

export function createState(params) {
  return {
    params: {
      ...params,
      multiVecs: sanitizeMultiVecs(params.multiVecs),
      multiOrder: sanitizeMultiOrder(params.multiOrder, sanitizeMultiVecs(params.multiVecs).length),
      customSpec: sanitizeCustomSpec(params.customSpec)
    },
    anim: {
      active: false,
      startMs: 0,
      durationMs: ANIM_DURATION_MS,
      progress: 1,
      kind: 'construction',
      prevStarts: null
    },
    predictionRevealed: false,
    predictedMag: null,
    selectedCustomId: params.customSpec?.vectors?.[0]?.id || 'cv-1',
    activeHandleId: null,
    hoveredHandleId: null
  };
}

export function resetState(state, params) {
  const multiVecs = sanitizeMultiVecs(params.multiVecs);
  const multiOrder = sanitizeMultiOrder(params.multiOrder, multiVecs.length);
  const customSpec = sanitizeCustomSpec(params.customSpec);
  Object.assign(state.params, params, { multiVecs, multiOrder, customSpec });
  state.anim.active = false;
  state.anim.progress = 1;
  state.anim.prevStarts = null;
  state.predictionRevealed = false;
}

function isResultantHidden(state) {
  return Boolean(state.params.predictHideR && !state.predictionRevealed);
}

/**
 * Collects world-space points so Auto-Fit Zoom keeps every vector inside the viewport.
 */
export function getFitWorldPoints(state) {
  const p = state.params;
  if (p.customMode) {
    return getCustomFitPoints(p.customSpec);
  }
  const m = computeVectorMetrics(p);
  const pts = [{ x: 0, y: 0 }];

  if (p.mode === 'addition') {
    pts.push({ x: p.tailAx, y: p.tailAy });
    pts.push({ x: p.tailAx + m.A.x, y: p.tailAy + m.A.y });
    if (p.addMethod === 'triangle') {
      pts.push({ x: p.tailBx, y: p.tailBy });
      pts.push({ x: p.tailBx + m.B.x, y: p.tailBy + m.B.y });
      pts.push({ x: p.tailAx + m.A.x + m.B.x, y: p.tailAy + m.A.y + m.B.y });
    } else if (p.addMethod === 'parallelogram') {
      pts.push({ x: p.tailAx + m.B.x, y: p.tailAy + m.B.y });
      pts.push({ x: p.tailAx + m.A.x + m.B.x, y: p.tailAy + m.A.y + m.B.y });
    } else {
      pts.push({ x: p.tailAx + m.A.x + m.B.x, y: p.tailAy + m.A.y + m.B.y });
      pts.push({ x: p.tailAx + m.addR.x, y: p.tailAy });
      pts.push({ x: p.tailAx, y: p.tailAy + m.addR.y });
    }
  } else if (p.mode === 'subtraction') {
    pts.push({ x: p.tailAx, y: p.tailAy });
    pts.push({ x: p.tailAx + m.A.x, y: p.tailAy + m.A.y });
    pts.push({ x: p.tailBx, y: p.tailBy });
    pts.push({ x: p.tailBx + m.B.x, y: p.tailBy + m.B.y });
    if (p.subMethod === 'plus-neg') {
      pts.push({ x: p.tailAx - m.B.x, y: p.tailAy - m.B.y });
      pts.push({ x: p.tailAx + m.A.x - m.B.x, y: p.tailAy + m.A.y - m.B.y });
    }
    if (p.showBMinusA) {
      pts.push({ x: p.tailAx + m.subRev.x, y: p.tailAy + m.subRev.y });
    }
  } else if (p.mode === 'resolution') {
    pts.push({ x: p.tailVx, y: p.tailVy });
    pts.push({ x: p.tailVx + m.V.x, y: p.tailVy + m.V.y });
    const phi = p.axisPhi * DEG_TO_RAD;
    const ux = Math.cos(phi);
    const uy = Math.sin(phi);
    pts.push({ x: p.tailVx + m.Vrot.x * ux, y: p.tailVy + m.Vrot.x * uy });
  } else if (p.mode === 'multiple') {
    const ox = p.multiOriginX || 0;
    const oy = p.multiOriginY || 0;
    pts.push({ x: ox, y: oy });
    for (const seg of m.chainSegments) {
      pts.push({ x: seg.tipX, y: seg.tipY });
    }
  }
  return pts;
}

/**
 * Returns interactive drag handles in world coordinates for the current mode.
 */
export function getInteractiveHandles(state) {
  const p = state.params;
  if (p.customMode) {
    return getCustomHandles(p.customSpec);
  }
  const m = computeVectorMetrics(p);
  const pal = getPalette();
  const handles = [];

  if (p.mode === 'addition') {
    handles.push({
      id: 'A-tip',
      kind: 'tip',
      vector: 'A',
      wx: p.tailAx + m.A.x,
      wy: p.tailAy + m.A.y,
      color: pal.vecA
    });
    handles.push({
      id: 'A-tail',
      kind: 'tail',
      vector: 'A',
      wx: p.tailAx,
      wy: p.tailAy,
      color: pal.vecA
    });

    if (p.addMethod === 'triangle') {
      handles.push({
        id: 'B-tip-chained',
        kind: 'tip',
        vector: 'B',
        wx: p.tailAx + m.A.x + m.B.x,
        wy: p.tailAy + m.A.y + m.B.y,
        color: pal.vecB
      });
      handles.push({
        id: 'B-tail',
        kind: 'tail',
        vector: 'B',
        wx: p.tailBx,
        wy: p.tailBy,
        color: pal.vecB
      });
    } else {
      handles.push({
        id: 'B-tip',
        kind: 'tip',
        vector: 'B',
        wx: p.tailBx + m.B.x,
        wy: p.tailBy + m.B.y,
        color: pal.vecB
      });
      handles.push({
        id: 'B-tail',
        kind: 'tail',
        vector: 'B',
        wx: p.tailBx,
        wy: p.tailBy,
        color: pal.vecB
      });
    }
  } else if (p.mode === 'subtraction') {
    handles.push({
      id: 'A-tip',
      kind: 'tip',
      vector: 'A',
      wx: p.tailAx + m.A.x,
      wy: p.tailAy + m.A.y,
      color: pal.vecA
    });
    handles.push({
      id: 'A-tail',
      kind: 'tail',
      vector: 'A',
      wx: p.tailAx,
      wy: p.tailAy,
      color: pal.vecA
    });
    handles.push({
      id: 'B-tip',
      kind: 'tip',
      vector: 'B',
      wx: p.tailBx + m.B.x,
      wy: p.tailBy + m.B.y,
      color: pal.vecB
    });
    handles.push({
      id: 'B-tail',
      kind: 'tail',
      vector: 'B',
      wx: p.tailBx,
      wy: p.tailBy,
      color: pal.vecB
    });
  } else if (p.mode === 'resolution') {
    handles.push({
      id: 'V-tip',
      kind: 'tip',
      vector: 'V',
      wx: p.tailVx + m.V.x,
      wy: p.tailVy + m.V.y,
      color: pal.vecA
    });
    handles.push({
      id: 'V-tail',
      kind: 'tail',
      vector: 'V',
      wx: p.tailVx,
      wy: p.tailVy,
      color: pal.vecA
    });
  } else if (p.mode === 'multiple') {
    handles.push({
      id: 'multi-origin',
      kind: 'tail',
      vector: 'origin',
      wx: p.multiOriginX || 0,
      wy: p.multiOriginY || 0,
      color: pal.textPrimary
    });
    for (let k = 0; k < m.chainSegments.length; k++) {
      const seg = m.chainSegments[k];
      handles.push({
        id: `multi-tip-${seg.idx}`,
        kind: 'tip',
        vectorIndex: seg.idx,
        tailX: seg.tailX,
        tailY: seg.tailY,
        wx: seg.tipX,
        wy: seg.tipY,
        color: pal.multiColors[seg.idx % pal.multiColors.length]
      });
    }
  }

  return handles;
}

function addShaftObstacle(obstacles, x1, y1, x2, y2, key) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 20) return;
  // Leave ~16 px clearance at the arrowhead so tip labels can sit just beyond the tip
  const shaftLen = Math.max(4, len - 16);
  const ux = dx / len;
  const uy = dy / len;
  obstacles.push({
    kind: 'obb',
    cx: x1 + ux * (shaftLen * 0.5),
    cy: y1 + uy * (shaftLen * 0.5),
    w: shaftLen,
    h: 10,
    angleRad: Math.atan2(dy, dx),
    margin: 3,
    label: `shaft:${key}`
  });
}

function drawAngleArc(ctx, cx, cy, startWorldDeg, endWorldDeg, radiusPx, labelText, color, obstacles, fontSize = 11) {
  // Canvas Y is flipped relative to world Y, so world angle theta -> canvas angle -theta
  let a1 = normalizeDeg(startWorldDeg);
  let a2 = normalizeDeg(endWorldDeg);
  let delta = a2 - a1;
  while (delta > 180) delta -= 360;
  while (delta <= -180) delta += 360;
  if (Math.abs(delta) < 1) return;

  const startRad = -a1 * DEG_TO_RAD;
  const endRad = -(a1 + delta) * DEG_TO_RAD;
  const anticlockwise = delta > 0;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.arc(cx, cy, radiusPx, startRad, endRad, anticlockwise);
  ctx.stroke();

  if (labelText) {
    const midWorldRad = (a1 + delta * 0.5) * DEG_TO_RAD;
    const lx = cx + Math.cos(midWorldRad) * (radiusPx + 14);
    const ly = cy - Math.sin(midWorldRad) * (radiusPx + 14);
    ctx.font = `700 ${fontSize}px Inter, sans-serif`;
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, lx, ly);
    if (obstacles) {
      obstacles.push({ kind: 'circle', cx: lx, cy: ly, r: 16, margin: 2, label: 'angle-arc' });
    }
  }
  ctx.restore();
}

function drawRightAngleMarker(ctx, cornerPx, u1Px, u2Px, size = 10, color = '#4d7c6f') {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(cornerPx.x + u1Px.x * size, cornerPx.y + u1Px.y * size);
  ctx.lineTo(
    cornerPx.x + (u1Px.x + u2Px.x) * size,
    cornerPx.y + (u1Px.y + u2Px.y) * size
  );
  ctx.lineTo(cornerPx.x + u2Px.x * size, cornerPx.y + u2Px.y * size);
  ctx.stroke();
  ctx.restore();
}

/**
 * Main Canvas 2D renderer.
 */
export function draw(ctx, state, layout, opts = {}) {
  const { view, labeler } = opts;
  const pal = getPalette();
  const p = state.params;
  const m = computeVectorMetrics(p);
  const projector = Boolean(opts.projector);
  const fontSize = projector ? 14 : 12;
  const showLabels = Boolean(p.showLabels);
  const hideR = isResultantHidden(state);

  view.setSize(layout.width, layout.height, layout.dpr);
  if (p.autoFit && !opts.isDragging) {
    view.fitPoints(getFitWorldPoints(state), projector ? 74 : 58);
  }

  ctx.save();
  ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0);

  const isDarkVec =
    projector ||
    document.documentElement.getAttribute('data-theme') === 'dark' ||
    (document.documentElement.getAttribute('data-theme') !== 'light' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)').matches);

  // Engineering Drafting Mat Backdrop
  drawLabBackdrop(ctx, layout.width, layout.height, { style: 'drafting', isDark: isDarkVec, projector });

  // Coordinate grid & axes
  drawCoordinateGrid(ctx, view, {
    gridUnit: p.gridUnit,
    gridColor: pal.gridColor,
    subGridColor: pal.subGridColor,
    axisColor: pal.axisColor,
    labelColor: pal.textMuted,
    rotatedAxisDeg: p.axisPhi,
    showRotatedAxes: !p.customMode && p.mode === 'resolution' && p.showRotatedAxes,
    rotatedAxisColor: pal.vecRotAxis,
    projector
  });

  if (p.customMode) {
    drawCustomScene(ctx, p.customSpec, view, layout, {
      labeler,
      selectedId: state.selectedCustomId,
      activeHandleId: state.activeHandleId,
      hoveredHandleId: state.hoveredHandleId,
      showLabels,
      projector,
      bgCanvas: pal.bgCanvas,
      resultantColor: pal.vecR,
      compColor: pal.vecComp,
      debugLabels: isDebugLabels()
    });
    ctx.restore();
    return;
  }

  const prog = state.anim.active ? easeOutCubic(state.anim.progress) : 1;
  const vecSpecs = []; // Collect vectors so we can register shaft obstacles first!
  const obstacles = [];

  const pushVec = (spec) => {
    const p1 = view.worldToPx(spec.x1, spec.y1);
    const p2 = view.worldToPx(spec.x2, spec.y2);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    if (Math.hypot(dx, dy) < 1) return;
    vecSpecs.push({ ...spec, p1, p2, dx, dy });
    if (spec.blockLabels !== false) {
      addShaftObstacle(obstacles, p1.x, p1.y, p2.x, p2.y, spec.key || spec.shortLabel);
    }
  };

  // Build scene geometry per mode
  if (p.mode === 'addition') {
    const ax1 = p.tailAx;
    const ay1 = p.tailAy;
    const ax2 = ax1 + m.A.x;
    const ay2 = ay1 + m.A.y;

    // Angle theta arc between A and B at A's tail
    if (p.showAngleArc && p.magA > 0.1 && p.magB > 0.1) {
      const originPx = view.worldToPx(ax1, ay1);
      drawAngleArc(
        ctx,
        originPx.x,
        originPx.y,
        p.angA,
        p.angB,
        Math.min(44, Math.max(24, view.pxPerUnit * 1.15)),
        `θ=${m.thetaAB.toFixed(1)}°`,
        pal.textMuted,
        obstacles,
        projector ? 13 : 11
      );
    }

    // Vector A
    pushVec({
      key: 'A',
      x1: ax1,
      y1: ay1,
      x2: ax2,
      y2: ay2,
      color: pal.vecA,
      shortLabel: 'A',
      fullLabel: `A = ${formatNumber(p.magA)} @ ${formatNumber(p.angA, 1)}°`,
      lineWidth: projector ? 3.8 : 3.2,
      showLabel: showLabels
    });

    if (p.addMethod === 'triangle') {
      const slideT = Math.min(1, prog / 0.55);
      const rT = prog <= 0.55 ? 0 : (prog - 0.55) / 0.45;

      // Faint ghost of B at its base tail while showing head-to-tail slide
      pushVec({
        key: 'B-ghost',
        x1: p.tailBx,
        y1: p.tailBy,
        x2: p.tailBx + m.B.x,
        y2: p.tailBy + m.B.y,
        color: pal.vecGhost,
        shortLabel: '',
        showLabel: false,
        dashed: true,
        alpha: 0.42,
        lineWidth: 2,
        blockLabels: false
      });

      const curTailBx = p.tailBx + (ax2 - p.tailBx) * slideT;
      const curTailBy = p.tailBy + (ay2 - p.tailBy) * slideT;
      pushVec({
        key: 'B',
        x1: curTailBx,
        y1: curTailBy,
        x2: curTailBx + m.B.x,
        y2: curTailBy + m.B.y,
        color: pal.vecB,
        shortLabel: 'B',
        fullLabel: `B = ${formatNumber(p.magB)} @ ${formatNumber(p.angB, 1)}°`,
        lineWidth: projector ? 3.8 : 3.2,
        showLabel: showLabels
      });

      if (!hideR && rT > 0.02) {
        pushVec({
          key: 'R',
          x1: ax1,
          y1: ay1,
          x2: ax1 + m.addR.x * rT,
          y2: ay1 + m.addR.y * rT,
          color: pal.vecR,
          shortLabel: 'R',
          fullLabel: `R = ${formatNumber(m.addRPolar.mag)} @ ${formatNumber(m.addRPolar.ang, 1)}°`,
          lineWidth: projector ? 5 : 4.2,
          headLength: 13,
          headWidth: 9,
          showLabel: showLabels && rT > 0.4
        });
      }
    } else if (p.addMethod === 'parallelogram') {
      const sideT = Math.min(1, prog / 0.55);
      const rT = prog <= 0.55 ? 0 : (prog - 0.55) / 0.45;

      // Anchor B at tailB (and if tailB != tailA, draw dashed B from tailA for parallelogram clarity)
      pushVec({
        key: 'B',
        x1: p.tailBx,
        y1: p.tailBy,
        x2: p.tailBx + m.B.x,
        y2: p.tailBy + m.B.y,
        color: pal.vecB,
        shortLabel: 'B',
        fullLabel: `B = ${formatNumber(p.magB)} @ ${formatNumber(p.angB, 1)}°`,
        lineWidth: projector ? 3.8 : 3.2,
        showLabel: showLabels
      });

      if (sideT > 0.02) {
        // Dashed parallel sides from tips of A and B (anchored at tailA)
        pushVec({
          key: 'para-B',
          x1: ax2,
          y1: ay2,
          x2: ax2 + m.B.x * sideT,
          y2: ay2 + m.B.y * sideT,
          color: pal.vecB,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.5,
          lineWidth: 2,
          headLength: 7,
          headWidth: 5,
          blockLabels: false
        });
        pushVec({
          key: 'para-A',
          x1: ax1 + m.B.x,
          y1: ay1 + m.B.y,
          x2: ax1 + m.B.x + m.A.x * sideT,
          y2: ay1 + m.B.y + m.A.y * sideT,
          color: pal.vecA,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.5,
          lineWidth: 2,
          headLength: 7,
          headWidth: 5,
          blockLabels: false
        });
      }

      if (!hideR && rT > 0.02) {
        pushVec({
          key: 'R',
          x1: ax1,
          y1: ay1,
          x2: ax1 + m.addR.x * rT,
          y2: ay1 + m.addR.y * rT,
          color: pal.vecR,
          shortLabel: 'R',
          fullLabel: `R = ${formatNumber(m.addRPolar.mag)} @ ${formatNumber(m.addRPolar.ang, 1)}°`,
          lineWidth: projector ? 5 : 4.2,
          headLength: 13,
          headWidth: 9,
          showLabel: showLabels && rT > 0.4
        });
      }
    } else {
      // Components method
      const cT = Math.min(1, prog / 0.45);
      const legT = prog <= 0.45 ? 0 : Math.min(1, (prog - 0.45) / 0.3);
      const rT = prog <= 0.75 ? 0 : (prog - 0.75) / 0.25;

      pushVec({
        key: 'B',
        x1: p.tailBx,
        y1: p.tailBy,
        x2: p.tailBx + m.B.x,
        y2: p.tailBy + m.B.y,
        color: pal.vecB,
        shortLabel: 'B',
        fullLabel: `B = ${formatNumber(p.magB)} @ ${formatNumber(p.angB, 1)}°`,
        lineWidth: projector ? 3.8 : 3.2,
        showLabel: showLabels
      });

      if (p.showComponents && cT > 0.02) {
        // Dashed components of A and B
        pushVec({
          key: 'Ax',
          x1: ax1,
          y1: ay1,
          x2: ax1 + m.A.x * cT,
          y2: ay1,
          color: pal.vecComp,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.65,
          lineWidth: 1.8,
          headLength: 6,
          headWidth: 4,
          blockLabels: false
        });
        pushVec({
          key: 'Ay',
          x1: ax1 + m.A.x,
          y1: ay1,
          x2: ax1 + m.A.x,
          y2: ay1 + m.A.y * cT,
          color: pal.vecComp,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.65,
          lineWidth: 1.8,
          headLength: 6,
          headWidth: 4,
          blockLabels: false
        });
        pushVec({
          key: 'Bx',
          x1: p.tailBx,
          y1: p.tailBy,
          x2: p.tailBx + m.B.x * cT,
          y2: p.tailBy,
          color: pal.vecComp,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.65,
          lineWidth: 1.8,
          headLength: 6,
          headWidth: 4,
          blockLabels: false
        });
        pushVec({
          key: 'By',
          x1: p.tailBx + m.B.x,
          y1: p.tailBy,
          x2: p.tailBx + m.B.x,
          y2: p.tailBy + m.B.y * cT,
          color: pal.vecComp,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.65,
          lineWidth: 1.8,
          headLength: 6,
          headWidth: 4,
          blockLabels: false
        });
      }

      if (!hideR && legT > 0.02) {
        pushVec({
          key: 'Rx',
          x1: ax1,
          y1: ay1,
          x2: ax1 + m.addR.x * legT,
          y2: ay1,
          color: pal.vecComp,
          shortLabel: 'Rx',
          fullLabel: `Rx = ${formatSigned(m.addR.x)}`,
          dashed: true,
          alpha: 0.9,
          lineWidth: 2.2,
          showLabel: showLabels && legT > 0.7 && Math.abs(m.addR.x) * view.pxPerUnit > 20
        });
        pushVec({
          key: 'Ry',
          x1: ax1 + m.addR.x,
          y1: ay1,
          x2: ax1 + m.addR.x,
          y2: ay1 + m.addR.y * legT,
          color: pal.vecComp,
          shortLabel: 'Ry',
          fullLabel: `Ry = ${formatSigned(m.addR.y)}`,
          dashed: true,
          alpha: 0.9,
          lineWidth: 2.2,
          showLabel: showLabels && legT > 0.7 && Math.abs(m.addR.y) * view.pxPerUnit > 20
        });
      }

      if (!hideR && rT > 0.02) {
        pushVec({
          key: 'R',
          x1: ax1,
          y1: ay1,
          x2: ax1 + m.addR.x * rT,
          y2: ay1 + m.addR.y * rT,
          color: pal.vecR,
          shortLabel: 'R',
          fullLabel: `R = ${formatNumber(m.addRPolar.mag)} @ ${formatNumber(m.addRPolar.ang, 1)}°`,
          lineWidth: projector ? 5 : 4.2,
          headLength: 13,
          headWidth: 9,
          showLabel: showLabels && rT > 0.4
        });
      }
    }
  } else if (p.mode === 'subtraction') {
    const ax1 = p.tailAx;
    const ay1 = p.tailAy;
    const ax2 = ax1 + m.A.x;
    const ay2 = ay1 + m.A.y;
    const bx1 = p.tailBx;
    const by1 = p.tailBy;
    const bx2 = bx1 + m.B.x;
    const by2 = by1 + m.B.y;

    pushVec({
      key: 'A',
      x1: ax1,
      y1: ay1,
      x2: ax2,
      y2: ay2,
      color: pal.vecA,
      shortLabel: 'A',
      fullLabel: `A = ${formatNumber(p.magA)} @ ${formatNumber(p.angA, 1)}°`,
      lineWidth: projector ? 3.8 : 3.2,
      showLabel: showLabels
    });

    pushVec({
      key: 'B',
      x1: bx1,
      y1: by1,
      x2: bx2,
      y2: by2,
      color: pal.vecB,
      shortLabel: 'B',
      fullLabel: `B = ${formatNumber(p.magB)} @ ${formatNumber(p.angB, 1)}°`,
      lineWidth: projector ? 3.8 : 3.2,
      showLabel: showLabels
    });

    if (p.subMethod === 'plus-neg') {
      const slideT = prog <= 0.2 ? 0 : Math.min(1, (prog - 0.2) / 0.45);
      const rT = prog <= 0.65 ? 0 : (prog - 0.65) / 0.35;

      // Ghost -B at tailB
      pushVec({
        key: 'negB-origin',
        x1: bx1,
        y1: by1,
        x2: bx1 - m.B.x,
        y2: by1 - m.B.y,
        color: pal.vecGhost,
        shortLabel: '-B',
        fullLabel: `-B = ${formatNumber(p.magB)} @ ${formatNumber(normalizeDeg(p.angB + 180), 1)}°`,
        dashed: true,
        alpha: 0.55,
        lineWidth: 2,
        showLabel: showLabels && slideT < 0.25
      });

      // Sliding -B to tip of A
      if (slideT > 0.02) {
        const curX = bx1 + (ax2 - bx1) * slideT;
        const curY = by1 + (ay2 - by1) * slideT;
        pushVec({
          key: 'negB-slide',
          x1: curX,
          y1: curY,
          x2: curX - m.B.x,
          y2: curY - m.B.y,
          color: pal.vecGhost,
          shortLabel: '-B',
          fullLabel: `-B = ${formatNumber(p.magB)} @ ${formatNumber(normalizeDeg(p.angB + 180), 1)}°`,
          dashed: true,
          alpha: 0.72,
          lineWidth: 2.2,
          showLabel: showLabels
        });
      }

      if (!hideR && rT > 0.02) {
        pushVec({
          key: 'R',
          x1: ax1,
          y1: ay1,
          x2: ax1 + m.subR.x * rT,
          y2: ay1 + m.subR.y * rT,
          color: pal.vecR,
          shortLabel: 'A-B',
          fullLabel: `A-B = ${formatNumber(m.subRPolar.mag)} @ ${formatNumber(m.subRPolar.ang, 1)}°`,
          lineWidth: projector ? 5 : 4.2,
          headLength: 13,
          headWidth: 9,
          showLabel: showLabels && rT > 0.4
        });
      }
    } else {
      // Tip of B to Tip of A method
      const rT = Math.min(1, prog / 0.85);
      // Anchor at common origin visually if B was moved, otherwise direct tipB -> tipA
      const startX = bx2;
      const startY = by2;
      const endX = startX + m.subR.x;
      const endY = startY + m.subR.y;
      if (!hideR && rT > 0.02) {
        pushVec({
          key: 'R',
          x1: startX,
          y1: startY,
          x2: startX + (endX - startX) * rT,
          y2: startY + (endY - startY) * rT,
          color: pal.vecR,
          shortLabel: 'A-B',
          fullLabel: `A-B = ${formatNumber(m.subRPolar.mag)} @ ${formatNumber(m.subRPolar.ang, 1)}°`,
          lineWidth: projector ? 5 : 4.2,
          headLength: 13,
          headWidth: 9,
          showLabel: showLabels && rT > 0.4
        });
      }
    }

    if (!hideR && p.showBMinusA && prog > 0.7) {
      pushVec({
        key: 'B-A',
        x1: ax1,
        y1: ay1,
        x2: ax1 + m.subRev.x,
        y2: ay1 + m.subRev.y,
        color: pal.vecAlt,
        shortLabel: 'B-A',
        fullLabel: `B-A = ${formatNumber(m.subRevPolar.mag)} @ ${formatNumber(m.subRevPolar.ang, 1)}°`,
        dashed: true,
        alpha: 0.82,
        lineWidth: 2.6,
        showLabel: showLabels
      });
    }
  } else if (p.mode === 'resolution') {
    const vx1 = p.tailVx;
    const vy1 = p.tailVy;
    const vx2 = vx1 + m.V.x;
    const vy2 = vy1 + m.V.y;

    const phi = p.axisPhi * DEG_TO_RAD;
    const ux = Math.cos(phi);
    const uy = Math.sin(phi);
    const px = -uy;
    const py = ux;

    const compX = m.Vrot.x;
    const compY = m.Vrot.y;

    // Slight perpendicular offset ONLY when V is nearly collinear with an axis so component doesn't overlap V
    const nearAxis = Math.abs(compX) < 0.08 || Math.abs(compY) < 0.08;
    const offWorld = nearAxis ? (10 / view.pxPerUnit) : 0;
    const baseOffX = nearAxis ? (Math.abs(compY) < 0.08 ? -px * offWorld : -ux * offWorld) : 0;
    const baseOffY = nearAxis ? (Math.abs(compY) < 0.08 ? -py * offWorld : -uy * offWorld) : 0;

    const c1T = Math.min(1, prog / 0.45);
    const c2T = prog <= 0.45 ? 0 : Math.min(1, (prog - 0.45) / 0.4);

    const cornerX = vx1 + baseOffX + compX * ux;
    const cornerY = vy1 + baseOffY + compX * uy;

    if (p.showComponents) {
      const lenXPx = Math.abs(compX) * view.pxPerUnit;
      const lenYPx = Math.abs(compY) * view.pxPerUnit;

      if (lenXPx > 3 && c1T > 0.02) {
        pushVec({
          key: 'Vx',
          x1: vx1 + baseOffX,
          y1: vy1 + baseOffY,
          x2: vx1 + baseOffX + compX * ux * c1T,
          y2: vy1 + baseOffY + compX * uy * c1T,
          color: pal.vecComp,
          shortLabel: Math.abs(p.axisPhi) > 0.1 ? "Vx'" : 'Vx',
          fullLabel: `${Math.abs(p.axisPhi) > 0.1 ? "Vx'" : 'Vx'} = ${formatSigned(compX)}`,
          dashed: true,
          lineWidth: 2.5,
          showLabel: showLabels && lenXPx > 14 && c1T > 0.65
        });
      }

      if (lenYPx > 3 && c2T > 0.02) {
        pushVec({
          key: 'Vy',
          x1: cornerX,
          y1: cornerY,
          x2: cornerX + compY * px * c2T,
          y2: cornerY + compY * py * c2T,
          color: pal.vecComp,
          shortLabel: Math.abs(p.axisPhi) > 0.1 ? "Vy'" : 'Vy',
          fullLabel: `${Math.abs(p.axisPhi) > 0.1 ? "Vy'" : 'Vy'} = ${formatSigned(compY)}`,
          dashed: true,
          lineWidth: 2.5,
          showLabel: showLabels && lenYPx > 14 && c2T > 0.65
        });
      }

      // Crisp right-angle square at the corner of Vx and Vy
      if (!nearAxis && lenXPx > 16 && lenYPx > 16 && c2T > 0.6) {
        const cPx = view.worldToPx(cornerX, cornerY);
        const sX = Math.sign(compX);
        const sY = Math.sign(compY);
        // Unit screen directions back toward tail and toward tip
        drawRightAngleMarker(
          ctx,
          cPx,
          { x: -sX * ux, y: sX * uy },
          { x: sY * px, y: -sY * py },
          10,
          pal.vecComp
        );
      }
    }

    if (p.showAngleArc && p.magV > 0.1) {
      const originPx = view.worldToPx(vx1, vy1);
      const rel = normalizeDeg(p.angV - p.axisPhi);
      drawAngleArc(
        ctx,
        originPx.x,
        originPx.y,
        p.axisPhi,
        p.angV,
        Math.min(44, Math.max(24, view.pxPerUnit * 1.15)),
        `${Math.abs(p.axisPhi) > 0.1 ? "θ'" : 'θ'}=${rel.toFixed(1)}°`,
        pal.textMuted,
        obstacles,
        projector ? 13 : 11
      );
    }

    pushVec({
      key: 'V',
      x1: vx1,
      y1: vy1,
      x2: vx2,
      y2: vy2,
      color: pal.vecA,
      shortLabel: 'V',
      fullLabel: `V = ${formatNumber(p.magV)} @ ${formatNumber(p.angV, 1)}°`,
      lineWidth: projector ? 4.2 : 3.4,
      showLabel: showLabels
    });
  } else if (p.mode === 'multiple') {
    const ox = p.multiOriginX || 0;
    const oy = p.multiOriginY || 0;
    const prevStarts = state.anim.prevStarts;

    for (let k = 0; k < m.chainSegments.length; k++) {
      const seg = m.chainSegments[k];
      let tailX = seg.tailX;
      let tailY = seg.tailY;
      if (state.anim.active && state.anim.kind === 'shuffle' && prevStarts && prevStarts.has(seg.idx)) {
        const prev = prevStarts.get(seg.idx);
        tailX = prev.x + (seg.tailX - prev.x) * prog;
        tailY = prev.y + (seg.tailY - prev.y) * prog;
      }
      const c = pal.multiColors[seg.idx % pal.multiColors.length];
      pushVec({
        key: seg.name,
        x1: tailX,
        y1: tailY,
        x2: tailX + seg.dx,
        y2: tailY + seg.dy,
        color: c,
        shortLabel: seg.name,
        fullLabel: `${seg.name} = ${formatNumber(seg.mag)} @ ${formatNumber(seg.ang, 1)}°`,
        lineWidth: projector ? 3.6 : 3.0,
        showLabel: showLabels
      });
    }

    const rT = state.anim.active && state.anim.kind === 'construction'
      ? Math.max(0, (prog - 0.35) / 0.65)
      : 1;

    if (!hideR && !m.isPolygonClosed && rT > 0.02) {
      pushVec({
        key: 'R',
        x1: ox,
        y1: oy,
        x2: ox + m.multiR.x * rT,
        y2: oy + m.multiR.y * rT,
        color: pal.vecR,
        shortLabel: 'R',
        fullLabel: `R = ${formatNumber(m.multiRPolar.mag)} @ ${formatNumber(m.multiRPolar.ang, 1)}°`,
        lineWidth: projector ? 5 : 4.2,
        headLength: 13,
        headWidth: 9,
        showLabel: showLabels && rT > 0.4
      });
    }
  }

  // Begin batched collision-avoiding labeler with all shaft + arc obstacles
  if (labeler) {
    labeler.beginFrame({
      bounds: { width: layout.width, height: layout.height, pad: 8 },
      obstacles,
      labelBg: pal.bgCanvas,
      projector,
      debug: isDebugLabels()
    });
  }

  // Draw vectors (each queues its label onto `labeler`, with soft drafting elevation shadow)
  for (let i = 0; i < vecSpecs.length; i++) {
    const v = vecSpecs[i];
    if (!projector && !v.dashed) {
      ctx.save();
      ctx.shadowColor = 'rgba(15, 23, 42, 0.14)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 2;
    }
    drawVector(ctx, {
      x: v.p1.x,
      y: v.p1.y,
      dx: v.dx,
      dy: v.dy,
      color: v.color,
      shortLabel: v.shortLabel,
      fullLabel: v.fullLabel,
      labelKey: v.key,
      showLabel: v.showLabel,
      lineWidth: v.lineWidth || 3,
      headLength: v.headLength || 10,
      headWidth: v.headWidth || 7,
      dashed: Boolean(v.dashed),
      alpha: v.alpha ?? 1,
      labeler,
      labelBg: pal.bgCanvas,
      projector,
      fontSize
    });
    if (!projector && !v.dashed) {
      ctx.restore();
    }
  }

  // Draw visible interactive grab handles (tails first, tips on top)
  const handles = getInteractiveHandles(state);
  for (const h of handles) {
    if (h.kind !== 'tail') continue;
    const hp = view.worldToPx(h.wx, h.wy);
    drawVectorHandle(ctx, hp.x, hp.y, {
      color: h.color,
      kind: 'tail',
      hovered: state.hoveredHandleId === h.id,
      active: state.activeHandleId === h.id
    });
  }
  for (const h of handles) {
    if (h.kind !== 'tip') continue;
    const hp = view.worldToPx(h.wx, h.wy);
    drawVectorHandle(ctx, hp.x, hp.y, {
      color: h.color,
      kind: 'tip',
      hovered: state.hoveredHandleId === h.id,
      active: state.activeHandleId === h.id
    });
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }

  ctx.restore();
}

// ============================================================================
// DOM & Interactive Controller
// ============================================================================

if (typeof document !== 'undefined' && document.getElementById('sim-canvas')) {
  initVectorsApp();
}

function initVectorsApp() {
  const schema = defineParams();
  const initialParams = decodeStateFromURL(schema);
  const state = createState(initialParams);

  const canvas = document.getElementById('sim-canvas');
  const ctx = canvas.getContext('2d');
  const stageEl = canvas.closest('.canvas-stage');
  const labeler = createVectorLabeler('vectors');
  const view = createGridViewport({ basePxPerUnit: 26, minPxPerUnit: 6, maxPxPerUnit: 130 });

  let layout = { width: 600, height: 420, dpr: window.devicePixelRatio || 1 };
  let activeGraph = null;
  let activeGraphMode = '';
  let rafId = null;
  let renderQueued = false;
  let activeSliderRefs = {}; // Map of slider keys for fast in-place sync during dragging

  // Theme initialization
  const root = document.documentElement;
  const savedTheme = localStorage.getItem('physics-sim-theme');
  if (savedTheme === 'light' || savedTheme === 'dark') {
    root.setAttribute('data-theme', savedTheme);
  }

  // Toast helper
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
  const toolbarModeActions = document.getElementById('toolbar-mode-actions');
  const zoomReadoutPill = document.getElementById('zoom-readout-pill');
  const readoutsEl = document.getElementById('vector-readouts');
  const readoutStatusBadge = document.getElementById('readout-status-badge');
  const graphCard = document.getElementById('graph-card');
  const graphCardTitle = document.getElementById('graph-card-title');
  const graphMarkerBadge = document.getElementById('graph-marker-badge');
  const graphCanvas = document.getElementById('vec-graph-canvas');
  const presetSelectWrap = document.getElementById('preset-select-wrap');
  const modeSpecificControls = document.getElementById('mode-specific-controls');
  const vectorSlidersEl = document.getElementById('vector-sliders');
  const btnAddVector = document.getElementById('btn-add-vector');
  const gridUnitWrap = document.getElementById('grid-unit-wrap');
  const displayTogglesEl = document.getElementById('display-toggles');
  const predictToggleWrap = document.getElementById('predict-toggle-wrap');
  const predictRInput = document.getElementById('predict-r-input');
  const predictFeedback = document.getElementById('predict-feedback');
  const formulaModeBadge = document.getElementById('formula-mode-badge');
  const formulaContent = document.getElementById('formula-content');
  const vecModeTabs = document.getElementById('vec-mode-tabs');
  const workbenchBar = document.getElementById('custom-workbench-bar');
  const standardControlsWrap = document.getElementById('standard-controls-wrap');
  const customBuilderPanel = document.getElementById('custom-builder-panel');
  const btnModeStd = document.getElementById('btn-mode-standard');
  const btnModeCustom = document.getElementById('btn-mode-custom');
  const wbBtnDelete = document.getElementById('wb-delete-selected');
  const controlsCardTitle = document.getElementById('controls-card-title');
  const predictCard = document.getElementById('predict-card');

  // Projector, Smartboard Ink, Recorder
  const projectorCtrl = initProjectorMode({
    toggleBtns: [document.getElementById('btn-projector'), document.getElementById('btn-projector-exit')],
    targetRoot: root,
    onToggle: () => {
      resizeCanvas();
      requestDraw();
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
    filename: 'vector-addition-sim.webm',
    onStateChange: (isRec) => {
      const btn = document.getElementById('btn-record');
      btn.textContent = isRec ? 'Stop Rec' : 'Record';
      btn.classList.toggle('btn--recording', isRec);
    },
    onError: (msg) => showToast(msg)
  });

  // Resize observer for main canvas
  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    layout = {
      width: rect.width,
      height: rect.height,
      dpr: window.devicePixelRatio || 1
    };
    const tw = Math.round(layout.width * layout.dpr);
    const th = Math.round(layout.height * layout.dpr);
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }
    requestDraw();
  }

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(resizeCanvas).observe(stageEl);
  }
  window.addEventListener('resize', resizeCanvas);

  // ========================================================================
  // Render Loop (60 fps animation & drag throttling)
  // ========================================================================
  function renderFrame(nowMs = performance.now()) {
    renderQueued = false;
    if (state.anim.active) {
      const elapsed = nowMs - state.anim.startMs;
      state.anim.progress = Math.min(1, elapsed / state.anim.durationMs);
      if (state.anim.progress >= 1) {
        state.anim.active = false;
        state.anim.prevStarts = null;
      }
    }

    state.activeHandleId = handleCtrl ? handleCtrl.getActiveId() : null;
    state.hoveredHandleId = handleCtrl ? handleCtrl.getHoveredId() : null;

    draw(ctx, state, layout, {
      view,
      labeler,
      projector: projectorCtrl.isEnabled(),
      isDragging: handleCtrl ? handleCtrl.isDragging() : false
    });

    zoomReadoutPill.textContent = `1 unit = ${Math.round(view.pxPerUnit)} px`;

    if (state.anim.active) {
      rafId = requestAnimationFrame(renderFrame);
    } else {
      rafId = null;
    }
  }

  function requestDraw() {
    if (state.anim.active) {
      if (!rafId) rafId = requestAnimationFrame(renderFrame);
      return;
    }
    if (!renderQueued) {
      renderQueued = true;
      requestAnimationFrame(renderFrame);
    }
  }

  function triggerAnimation(kind = 'construction', prevStarts = null) {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      state.anim.active = false;
      state.anim.progress = 1;
      state.anim.prevStarts = null;
      requestDraw();
      return;
    }
    state.anim.kind = kind;
    state.anim.prevStarts = prevStarts;
    state.anim.startMs = performance.now();
    state.anim.progress = 0;
    state.anim.active = true;
    if (!rafId) rafId = requestAnimationFrame(renderFrame);
  }

  // ========================================================================
  // Dragging Controller (shared /shared/js/vectorHandles.js)
  // ========================================================================
  const handleCtrl = createVectorHandleController({
    canvas,
    view,
    labeler,
    getHandles: () => getInteractiveHandles(state),
    onDragStart: (handle) => {
      state.anim.active = false;
      state.anim.progress = 1;
      if (state.params.customMode && handle && handle.vecId) {
        if (state.selectedCustomId !== handle.vecId) {
          state.selectedCustomId = handle.vecId;
          renderCustomBuilder();
        }
      }
    },
    onDrag: (handle, worldPt) => {
      const p = state.params;
      if (p.customMode) {
        applyCustomDrag(p.customSpec, handle, worldPt, {
          snapToGrid: p.snapToGrid,
          gridUnit: p.gridUnit
        });
        syncCustomInspectorInputs();
        updateDerivedUI(false);
        requestDraw();
        return;
      }

      const step = p.snapToGrid ? p.gridUnit : 0;

      if (handle.kind === 'tail') {
        const nx = Math.max(-20, Math.min(20, step ? snapValue(worldPt.x, step) : Number(worldPt.x.toFixed(2))));
        const ny = Math.max(-20, Math.min(20, step ? snapValue(worldPt.y, step) : Number(worldPt.y.toFixed(2))));
        if (handle.vector === 'A') {
          p.tailAx = nx;
          p.tailAy = ny;
        } else if (handle.vector === 'B') {
          p.tailBx = nx;
          p.tailBy = ny;
        } else if (handle.vector === 'V') {
          p.tailVx = nx;
          p.tailVy = ny;
        } else if (handle.vector === 'origin') {
          p.multiOriginX = nx;
          p.multiOriginY = ny;
        }
      } else if (handle.kind === 'tip') {
        let baseX = 0;
        let baseY = 0;
        if (handle.id === 'A-tip') {
          baseX = p.tailAx;
          baseY = p.tailAy;
        } else if (handle.id === 'B-tip') {
          baseX = p.tailBx;
          baseY = p.tailBy;
        } else if (handle.id === 'B-tip-chained') {
          const A = polarToCart(p.magA, p.angA);
          baseX = p.tailAx + A.x;
          baseY = p.tailAy + A.y;
        } else if (handle.id === 'V-tip') {
          baseX = p.tailVx;
          baseY = p.tailVy;
        } else if (typeof handle.vectorIndex === 'number') {
          const m = computeVectorMetrics(p);
          const seg = m.chainSegments.find((s) => s.idx === handle.vectorIndex);
          baseX = seg ? seg.tailX : 0;
          baseY = seg ? seg.tailY : 0;
        }

        let dx = worldPt.x - baseX;
        let dy = worldPt.y - baseY;
        if (step) {
          dx = snapValue(dx, step);
          dy = snapValue(dy, step);
        }
        const polar = cartToPolar(dx, dy);
        const clampedMag = Math.min(20, Math.max(0, Number(polar.mag.toFixed(2))));
        const roundedAng = Number(polar.ang.toFixed(1));

        if (handle.id === 'A-tip') {
          p.magA = clampedMag;
          p.angA = roundedAng;
        } else if (handle.id === 'B-tip' || handle.id === 'B-tip-chained') {
          p.magB = clampedMag;
          p.angB = roundedAng;
        } else if (handle.id === 'V-tip') {
          p.magV = clampedMag;
          p.angV = roundedAng;
        } else if (typeof handle.vectorIndex === 'number') {
          p.multiVecs[handle.vectorIndex] = { mag: clampedMag, ang: roundedAng };
        }
      }

      syncSlidersFromParams();
      updateDerivedUI(false);
      requestDraw();
    },
    onDragEnd: () => {
      syncURLState(state.params, schema);
      requestDraw();
    },
    onBackgroundTap: (pos) => {
      if (!state.params.customMode) return;
      const hitId = hitTestCustomVectorShaft(state.params.customSpec, view, pos.x, pos.y);
      if (hitId && hitId !== state.selectedCustomId) {
        state.selectedCustomId = hitId;
        renderCustomBuilder();
        requestDraw();
      }
    },
    onPinch: ({ factor, midX, midY }) => {
      if (!state.params.customMode || !state.selectedCustomId) return false;
      const spec = state.params.customSpec;
      const vec = spec.vectors.find((v) => v.id === state.selectedCustomId);
      if (!vec) return false;
      const hitId = hitTestCustomVectorShaft(spec, view, midX, midY);
      if (hitId !== vec.id) {
        const p1 = view.worldToPx(vec.tailX, vec.tailY);
        const rad = vec.ang * DEG_TO_RAD;
        const p2 = view.worldToPx(vec.tailX + vec.mag * Math.cos(rad), vec.tailY + vec.mag * Math.sin(rad));
        const dMid = Math.hypot(midX - (p1.x + p2.x) * 0.5, midY - (p1.y + p2.y) * 0.5);
        if (dMid > 95) return false;
      }
      vec.mag = Math.max(0.5, Math.min(20, Number((vec.mag * factor).toFixed(2))));
      syncCustomInspectorInputs();
      updateDerivedUI(false);
      syncURLState(state.params, schema);
      requestDraw();
      return true;
    },
    onViewChange: () => {
      if (!view.autoFit && state.params.autoFit) {
        state.params.autoFit = false;
        if (autoFitToggleCtrl) autoFitToggleCtrl.setChecked(false);
      }
      requestDraw();
    }
  });

  // ========================================================================
  // Mode-Specific UI Builders
  // ========================================================================
  let autoFitToggleCtrl = null;
  let snapToggleCtrl = null;
  let predictHideToggleCtrl = null;
  let presetSelectCtrl = null;

  function setMode(nextMode, animate = true) {
    state.params.mode = nextMode;
    document.querySelectorAll('.vec-mode-tab').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.mode === nextMode));
    });
    buildModeControls();
    updateDerivedUI(true);
    syncURLState(state.params, schema);
    if (animate) triggerAnimation('construction');
    else requestDraw();
  }

  function buildToolbarActions() {
    toolbarModeActions.innerHTML = '';
    const p = state.params;

    if (p.mode === 'addition') {
      const wrap = document.createElement('div');
      wrap.className = 'method-pills';
      wrap.setAttribute('role', 'group');
      wrap.setAttribute('aria-label', 'Addition method');
      const methods = [
        { id: 'triangle', label: 'Triangle' },
        { id: 'parallelogram', label: 'Parallelogram' },
        { id: 'components', label: 'Components' }
      ];
      for (const m of methods) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'method-pill';
        btn.textContent = m.label;
        btn.setAttribute('aria-pressed', String(p.addMethod === m.id));
        btn.addEventListener('click', () => {
          p.addMethod = m.id;
          buildToolbarActions();
          updateDerivedUI(true);
          syncURLState(p, schema);
          triggerAnimation('construction');
        });
        wrap.appendChild(btn);
      }
      toolbarModeActions.appendChild(wrap);
    } else if (p.mode === 'subtraction') {
      const wrap = document.createElement('div');
      wrap.className = 'method-pills';
      wrap.setAttribute('role', 'group');
      wrap.setAttribute('aria-label', 'Subtraction method');
      const methods = [
        { id: 'plus-neg', label: 'A + (-B)' },
        { id: 'tip-to-tip', label: 'Tip of B \u2192 Tip of A' }
      ];
      for (const m of methods) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'method-pill';
        btn.textContent = m.label;
        btn.setAttribute('aria-pressed', String(p.subMethod === m.id));
        btn.addEventListener('click', () => {
          p.subMethod = m.id;
          buildToolbarActions();
          updateDerivedUI(true);
          syncURLState(p, schema);
          triggerAnimation('construction');
        });
        wrap.appendChild(btn);
      }
      toolbarModeActions.appendChild(wrap);
    } else if (p.mode === 'resolution') {
      const btnResetPhi = document.createElement('button');
      btnResetPhi.type = 'button';
      btnResetPhi.className = 'btn btn--ghost toolbar-fit-btn';
      btnResetPhi.textContent = 'Reset Axes (\u03c6 = 0°)';
      btnResetPhi.addEventListener('click', () => {
        p.axisPhi = 0;
        syncSlidersFromParams();
        updateDerivedUI(false);
        syncURLState(p, schema);
        requestDraw();
      });
      toolbarModeActions.appendChild(btnResetPhi);
    } else if (p.mode === 'multiple') {
      const btnShuffle = document.createElement('button');
      btnShuffle.type = 'button';
      btnShuffle.className = 'btn btn--ghost toolbar-fit-btn';
      btnShuffle.textContent = 'Shuffle order';
      btnShuffle.addEventListener('click', shuffleMultipleOrder);
      toolbarModeActions.appendChild(btnShuffle);
    }
  }

  function shuffleMultipleOrder() {
    const p = state.params;
    const prevM = computeVectorMetrics(p);
    const prevStarts = new Map();
    for (const seg of prevM.chainSegments) {
      prevStarts.set(seg.idx, { x: seg.tailX, y: seg.tailY });
    }

    const n = p.multiVecs.length;
    const cur = sanitizeMultiOrder(p.multiOrder, n);
    let next = [...cur];
    if (n >= 2) {
      // Fisher-Yates ensuring a different order
      for (let attempt = 0; attempt < 8; attempt++) {
        for (let i = next.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = next[i];
          next[i] = next[j];
          next[j] = tmp;
        }
        if (next.some((val, idx) => val !== cur[idx])) break;
      }
      if (next.every((val, idx) => val === cur[idx])) {
        next = [...cur.slice(1), cur[0]];
      }
    }
    p.multiOrder = next;
    updateDerivedUI(true);
    syncURLState(p, schema);
    triggerAnimation('shuffle', prevStarts);
    showToast('Order shuffled — notice resultant R stays identical!');
  }

  function buildModeControls() {
    const p = state.params;
    const pal = getPalette();
    buildToolbarActions();

    modeSpecificControls.innerHTML = '';
    vectorSlidersEl.innerHTML = '';
    activeSliderRefs = {};
    btnAddVector.classList.toggle('hidden', p.mode !== 'multiple');
    btnAddVector.disabled = p.multiVecs.length >= MAX_MULTI_VECTORS;

    if (p.mode === 'addition') {
      const scWrap = document.createElement('div');
      scWrap.className = 'special-cases-wrap';
      const lbl = document.createElement('div');
      lbl.className = 'special-cases-label';
      lbl.textContent = 'Special Cases (Jump & Animate)';
      const grid = document.createElement('div');
      grid.className = 'special-cases-grid';

      const cases = [
        {
          id: 'same',
          label: 'Same direction',
          apply: () => {
            p.angB = p.angA;
          }
        },
        {
          id: 'opposite',
          label: 'Opposite',
          apply: () => {
            p.angB = normalizeDeg(p.angA + 180);
          }
        },
        {
          id: 'perp',
          label: 'Perpendicular',
          apply: () => {
            p.angB = normalizeDeg(p.angA + 90);
          }
        },
        {
          id: 'eq120',
          label: 'Equal mag 120°',
          apply: () => {
            const mag = Math.max(1, p.magA || 8);
            p.magA = mag;
            p.magB = mag;
            p.angB = normalizeDeg(p.angA + 120);
          }
        }
      ];

      for (const c of cases) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn special-case-btn';
        b.textContent = c.label;
        b.addEventListener('click', () => {
          c.apply();
          syncSlidersFromParams();
          updateDerivedUI(true);
          syncURLState(p, schema);
          triggerAnimation('construction');
        });
        grid.appendChild(b);
      }

      scWrap.appendChild(lbl);
      scWrap.appendChild(grid);
      modeSpecificControls.appendChild(scWrap);

      addVectorControlCard('Vector A', pal.vecA, 'A', () => p.magA, (v) => { p.magA = v; }, () => p.angA, (v) => { p.angA = v; });
      addVectorControlCard('Vector B', pal.vecB, 'B', () => p.magB, (v) => { p.magB = v; }, () => p.angB, (v) => { p.angB = v; });
    } else if (p.mode === 'subtraction') {
      const toggleBMinusA = createToggle({
        id: 'tog-b-minus-a',
        label: 'Show B \u2212 A comparison',
        checked: p.showBMinusA,
        colorDot: pal.vecAlt,
        onChange: (checked) => {
          p.showBMinusA = checked;
          updateDerivedUI(false);
          syncURLState(p, schema);
          requestDraw();
        }
      });
      modeSpecificControls.appendChild(toggleBMinusA.element);

      addVectorControlCard('Vector A', pal.vecA, 'A', () => p.magA, (v) => { p.magA = v; }, () => p.angA, (v) => { p.angA = v; });
      addVectorControlCard('Vector B', pal.vecB, 'B', () => p.magB, (v) => { p.magB = v; }, () => p.angB, (v) => { p.angB = v; });
    } else if (p.mode === 'resolution') {
      addVectorControlCard('Vector V', pal.vecA, 'V', () => p.magV, (v) => { p.magV = v; }, () => p.angV, (v) => { p.angV = v; });

      const rotCard = document.createElement('div');
      rotCard.className = 'vec-control-card';
      const head = document.createElement('div');
      head.className = 'vec-control-card__head';
      head.innerHTML = `<div class="vec-control-card__title"><span class="swatch-dot" style="background:${pal.vecRotAxis};"></span><span>Coordinate Axes Rotation</span></div>`;
      const phiSlider = createSliderInput({
        id: 'axis-phi',
        label: 'Rotate axes (\u03c6)',
        unit: 'deg',
        min: -180,
        max: 180,
        step: 1,
        value: p.axisPhi,
        precision: 1,
        onChange: (val) => {
          p.axisPhi = val;
          updateDerivedUI(false);
          syncURLState(p, schema);
          requestDraw();
        }
      });
      activeSliderRefs.axisPhi = phiSlider;
      const rotToggle = createToggle({
        id: 'tog-rot-axes',
        label: 'Show rotated axes (x\', y\')',
        checked: p.showRotatedAxes,
        colorDot: pal.vecRotAxis,
        onChange: (checked) => {
          p.showRotatedAxes = checked;
          syncURLState(p, schema);
          requestDraw();
        }
      });
      rotCard.appendChild(head);
      rotCard.appendChild(phiSlider.element);
      rotCard.appendChild(rotToggle.element);
      modeSpecificControls.appendChild(rotCard);
    } else if (p.mode === 'multiple') {
      const btnRow = document.createElement('div');
      btnRow.style.display = 'flex';
      btnRow.style.gap = '0.5rem';
      btnRow.style.flexWrap = 'wrap';
      const shuffleBtn = document.createElement('button');
      shuffleBtn.type = 'button';
      shuffleBtn.className = 'btn';
      shuffleBtn.style.flex = '1';
      shuffleBtn.textContent = 'Shuffle order (Commutative)';
      shuffleBtn.addEventListener('click', shuffleMultipleOrder);
      btnRow.appendChild(shuffleBtn);
      modeSpecificControls.appendChild(btnRow);

      for (let idx = 0; idx < p.multiVecs.length; idx++) {
        const color = pal.multiColors[idx % pal.multiColors.length];
        addVectorControlCard(
          `Vector V${idx + 1}`,
          color,
          `M${idx}`,
          () => p.multiVecs[idx].mag,
          (v) => { p.multiVecs[idx].mag = v; },
          () => p.multiVecs[idx].ang,
          (v) => { p.multiVecs[idx].ang = v; },
          p.multiVecs.length > MIN_MULTI_VECTORS ? () => removeMultiVector(idx) : null
        );
      }
    }
  }

  function addVectorControlCard(title, color, keyPrefix, getMag, setMag, getAng, setAng, onDelete = null) {
    const card = document.createElement('div');
    card.className = 'vec-control-card';

    const head = document.createElement('div');
    head.className = 'vec-control-card__head';
    const titleEl = document.createElement('div');
    titleEl.className = 'vec-control-card__title';
    titleEl.innerHTML = `<span class="swatch-dot" style="background:${color};"></span><span>${title}</span>`;
    head.appendChild(titleEl);

    if (onDelete) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn btn--ghost vec-del-btn';
      delBtn.textContent = 'Delete';
      delBtn.setAttribute('aria-label', `Delete ${title}`);
      delBtn.addEventListener('click', onDelete);
      head.appendChild(delBtn);
    }

    const magSlider = createSliderInput({
      id: `vec-${keyPrefix}-mag`,
      label: 'Magnitude',
      unit: 'units',
      min: 0,
      max: 20,
      step: 0.1,
      value: getMag(),
      precision: 2,
      onChange: (val) => {
        setMag(val);
        updateDerivedUI(false);
        syncURLState(state.params, schema);
        requestDraw();
      }
    });

    const angSlider = createSliderInput({
      id: `vec-${keyPrefix}-ang`,
      label: 'Angle (from +x)',
      unit: 'deg',
      min: 0,
      max: 360,
      step: 1,
      value: getAng(),
      precision: 1,
      onChange: (val) => {
        setAng(normalizeDeg(val));
        updateDerivedUI(false);
        syncURLState(state.params, schema);
        requestDraw();
      }
    });

    activeSliderRefs[`${keyPrefix}-mag`] = magSlider;
    activeSliderRefs[`${keyPrefix}-ang`] = angSlider;

    card.appendChild(head);
    card.appendChild(magSlider.element);
    card.appendChild(angSlider.element);
    vectorSlidersEl.appendChild(card);
  }

  function removeMultiVector(idx) {
    const p = state.params;
    if (p.multiVecs.length <= MIN_MULTI_VECTORS) return;
    p.multiVecs.splice(idx, 1);
    p.multiOrder = Array.from({ length: p.multiVecs.length }, (_, i) => i);
    buildModeControls();
    updateDerivedUI(true);
    syncURLState(p, schema);
    requestDraw();
  }

  btnAddVector.addEventListener('click', () => {
    const p = state.params;
    if (p.multiVecs.length >= MAX_MULTI_VECTORS) return;
    const nextIdx = p.multiVecs.length;
    p.multiVecs.push({
      mag: 5,
      ang: normalizeDeg(35 + nextIdx * 65)
    });
    p.multiOrder = [...sanitizeMultiOrder(p.multiOrder, nextIdx), nextIdx];
    buildModeControls();
    updateDerivedUI(true);
    syncURLState(p, schema);
    triggerAnimation('construction');
  });

  function syncSlidersFromParams() {
    const p = state.params;
    if (p.mode === 'addition' || p.mode === 'subtraction') {
      activeSliderRefs['A-mag']?.setValue(p.magA, false);
      activeSliderRefs['A-ang']?.setValue(p.angA, false);
      activeSliderRefs['B-mag']?.setValue(p.magB, false);
      activeSliderRefs['B-ang']?.setValue(p.angB, false);
    } else if (p.mode === 'resolution') {
      activeSliderRefs['V-mag']?.setValue(p.magV, false);
      activeSliderRefs['V-ang']?.setValue(p.angV, false);
      activeSliderRefs.axisPhi?.setValue(p.axisPhi, false);
    } else if (p.mode === 'multiple') {
      for (let i = 0; i < p.multiVecs.length; i++) {
        activeSliderRefs[`M${i}-mag`]?.setValue(p.multiVecs[i].mag, false);
        activeSliderRefs[`M${i}-ang`]?.setValue(p.multiVecs[i].ang, false);
      }
    }
  }

  // ========================================================================
  // Presets, Grid & Display Toggles, Predict Mode
  // ========================================================================
  function buildStaticControls() {
    const p = state.params;

    presetSelectCtrl = createSelect({
      id: 'preset-select',
      label: 'Preset Scenarios',
      options: [
        { value: '', label: 'Select a preset...' },
        ...presets.map((pr) => ({ value: pr.id, label: pr.label }))
      ],
      value: '',
      onChange: (val) => {
        const pr = presets.find((item) => item.id === val);
        if (!pr) return;
        applyParams(pr.params, true);
        showToast(`Loaded preset: ${pr.label}`);
      }
    });
    presetSelectWrap.appendChild(presetSelectCtrl.element);

    const gridUnitSelect = createSelect({
      id: 'grid-unit-select',
      label: 'Grid Unit Size',
      options: [
        { value: '0.5', label: '0.5 units / square' },
        { value: '1', label: '1 unit / square' },
        { value: '2', label: '2 units / square' },
        { value: '5', label: '5 units / square' }
      ],
      value: String(state.params.gridUnit),
      onChange: (val) => {
        state.params.gridUnit = parseFloat(val) || 1;
        syncURLState(state.params, schema);
        requestDraw();
      }
    });
    gridUnitWrap.appendChild(gridUnitSelect.element);

    snapToggleCtrl = createToggle({
      id: 'tog-snap-grid',
      label: 'Snap to grid',
      checked: state.params.snapToGrid,
      onChange: (checked) => {
        state.params.snapToGrid = checked;
        syncURLState(state.params, schema);
      }
    });

    autoFitToggleCtrl = createToggle({
      id: 'tog-autofit',
      label: 'Auto-fit zoom',
      checked: state.params.autoFit,
      onChange: (checked) => {
        state.params.autoFit = checked;
        view.autoFit = checked;
        syncURLState(state.params, schema);
        requestDraw();
      }
    });

    const labelsToggle = createToggle({
      id: 'tog-labels',
      label: 'Vector labels',
      checked: state.params.showLabels,
      onChange: (checked) => {
        state.params.showLabels = checked;
        syncURLState(state.params, schema);
        requestDraw();
      }
    });

    const angleArcToggle = createToggle({
      id: 'tog-angle-arc',
      label: 'Angle arc (\u03b8)',
      checked: state.params.showAngleArc,
      onChange: (checked) => {
        state.params.showAngleArc = checked;
        syncURLState(state.params, schema);
        requestDraw();
      }
    });

    const compToggle = createToggle({
      id: 'tog-components',
      label: 'Dashed components',
      checked: state.params.showComponents,
      onChange: (checked) => {
        state.params.showComponents = checked;
        syncURLState(state.params, schema);
        requestDraw();
      }
    });

    displayTogglesEl.appendChild(snapToggleCtrl.element);
    displayTogglesEl.appendChild(autoFitToggleCtrl.element);
    displayTogglesEl.appendChild(labelsToggle.element);
    displayTogglesEl.appendChild(angleArcToggle.element);
    displayTogglesEl.appendChild(compToggle.element);

    predictHideToggleCtrl = createToggle({
      id: 'predict-hide-r',
      label: 'Hide R until predicted',
      checked: state.params.predictHideR,
      onChange: (checked) => {
        state.params.predictHideR = checked;
        if (!checked) {
          state.predictionRevealed = false;
          predictFeedback.classList.add('hidden');
        }
        updateDerivedUI(true);
        syncURLState(state.params, schema);
        requestDraw();
      }
    });
    predictToggleWrap.appendChild(predictHideToggleCtrl.element);
  }

  // ========================================================================
  // Readouts, Formulas & Relationship Graphs
  // ========================================================================
  function readoutRowHTML(name, color, mag, ang, xComp, yComp, isResultant = false, hiddenVal = false) {
    const valOrHidden = (str) => (hiddenVal ? '?' : str);
    return `
      <div class="vec-readout-row${isResultant ? ' vec-readout-row--resultant' : ''}">
        <div class="vec-readout-row__name">
          <span class="swatch-dot" style="background:${color};"></span>
          <span>${name}</span>
        </div>
        <div class="vec-readout-cell">
          <span class="vec-readout-cell__lbl">Magnitude</span>
          <span class="vec-readout-cell__val">${valOrHidden(formatNumber(mag))}</span>
        </div>
        <div class="vec-readout-cell">
          <span class="vec-readout-cell__lbl">Angle</span>
          <span class="vec-readout-cell__val">${valOrHidden(formatNumber(ang, 1) + '°')}</span>
        </div>
        <div class="vec-readout-cell">
          <span class="vec-readout-cell__lbl">x-comp</span>
          <span class="vec-readout-cell__val">${valOrHidden(formatSigned(xComp))}</span>
        </div>
        <div class="vec-readout-cell">
          <span class="vec-readout-cell__lbl">y-comp</span>
          <span class="vec-readout-cell__val">${valOrHidden(formatSigned(yComp))}</span>
        </div>
      </div>
    `;
  }

  function getCurrentResultantMag(stateObj) {
    const p = stateObj.params;
    if (p.customMode) {
      return computeCustomMetrics(p.customSpec).net.mag;
    }
    const m = computeVectorMetrics(p);
    if (p.mode === 'addition') return m.addRPolar.mag;
    if (p.mode === 'subtraction') return m.subRPolar.mag;
    if (p.mode === 'resolution') return p.magV;
    return m.multiRPolar.mag;
  }

  function updateDerivedUI(rebuildGraph = false) {
    const p = state.params;
    const pal = getPalette();

    // 1. Readouts + Stage Banner
    let rowsHtml = '';
    stageBanner.className = 'stage-banner hidden';
    stageBanner.textContent = '';

    if (p.customMode) {
      const cm = computeCustomMetrics(p.customSpec);
      for (const it of cm.items) {
        rowsHtml += readoutRowHTML(it.label, it.color, it.mag, it.ang, it.dx, it.dy);
      }
      if (cm.items.length === 0) {
        readoutStatusBadge.textContent = 'Canvas Cleared';
        rowsHtml = `<div class="vec-readout-note">Canvas cleared — click <strong>+ Vector</strong> above or pick a template.</div>`;
      } else {
        if (p.customSpec.showResultant) {
          rowsHtml += readoutRowHTML('Net Resultant R', pal.vecR, cm.net.mag, cm.net.ang, cm.net.x, cm.net.y, true);
        }
        if (cm.isEquilibrium) {
          readoutStatusBadge.textContent = 'Equilibrium (\u03a3F = 0)';
          rowsHtml += `<div class="vec-readout-note vec-readout-note--ok">Net vector is zero: Equilibrium / closed polygon!</div>`;
          stageBanner.className = 'stage-banner stage-banner--eq';
          stageBanner.textContent = 'Net vector is zero: Equilibrium (\u03a3F = 0)';
        } else {
          readoutStatusBadge.textContent = `Custom (${cm.items.length} vectors)`;
        }
      }
      readoutsEl.innerHTML = rowsHtml;
      formulaModeBadge.textContent = 'Custom Workbench';
      formulaContent.innerHTML = getCustomFormulaHTML(p.customSpec);
      ensureGraphForMode('custom');
      return;
    }

    const m = computeVectorMetrics(p);
    const hideR = isResultantHidden(state);

    if (p.mode === 'addition') {
      readoutStatusBadge.textContent = `\u03b8 = ${formatNumber(m.thetaAB, 1)}°`;
      rowsHtml += readoutRowHTML('Vector A', pal.vecA, p.magA, p.angA, m.A.x, m.A.y);
      rowsHtml += readoutRowHTML('Vector B', pal.vecB, p.magB, p.angB, m.B.x, m.B.y);
      rowsHtml += readoutRowHTML('Resultant R = A + B', pal.vecR, m.addRPolar.mag, m.addRPolar.ang, m.addR.x, m.addR.y, true, hideR);
    } else if (p.mode === 'subtraction') {
      readoutStatusBadge.textContent = `|A \u2212 B| = ${hideR ? '?' : formatNumber(m.subRPolar.mag)}`;
      rowsHtml += readoutRowHTML('Vector A', pal.vecA, p.magA, p.angA, m.A.x, m.A.y);
      rowsHtml += readoutRowHTML('Vector B', pal.vecB, p.magB, p.angB, m.B.x, m.B.y);
      rowsHtml += readoutRowHTML('Resultant A \u2212 B', pal.vecR, m.subRPolar.mag, m.subRPolar.ang, m.subR.x, m.subR.y, true, hideR);
      rowsHtml += readoutRowHTML('Opposite B \u2212 A', pal.vecAlt, m.subRevPolar.mag, m.subRevPolar.ang, m.subRev.x, m.subRev.y, false, hideR);
      rowsHtml += `<div class="vec-readout-note">Notice: <strong>|A &minus; B| = |B &minus; A|</strong> (${hideR ? '?' : formatNumber(m.subRPolar.mag)}), differing in direction only by <strong>180°</strong>.</div>`;
    } else if (p.mode === 'resolution') {
      const hasRot = Math.abs(p.axisPhi) > 0.1;
      readoutStatusBadge.textContent = hasRot ? `Axes rotated \u03c6 = ${formatNumber(p.axisPhi, 1)}°` : `Standard (i, j)`;
      rowsHtml += readoutRowHTML('Vector V', pal.vecA, p.magV, p.angV, m.V.x, m.V.y);
      rowsHtml += readoutRowHTML('Vx (along +x)', pal.vecComp, Math.abs(m.V.x), m.V.x >= 0 ? 0 : 180, m.V.x, 0);
      rowsHtml += readoutRowHTML('Vy (along +y)', pal.vecComp, Math.abs(m.V.y), m.V.y >= 0 ? 90 : 270, 0, m.V.y);
      if (hasRot) {
        rowsHtml += readoutRowHTML("V in (x', y')", pal.vecRotAxis, p.magV, m.relAngDeg, m.Vrot.x, m.Vrot.y);
      }
      rowsHtml += `<div class="vec-readout-note mono">Unit vector form: <strong>V = (${formatSigned(m.V.x)}) i + (${formatSigned(m.V.y)}) j</strong>${hasRot ? ` &nbsp;|&nbsp; Rotated: <strong>(${formatSigned(m.Vrot.x)}) i' + (${formatSigned(m.Vrot.y)}) j'</strong>` : ''}</div>`;
    } else if (p.mode === 'multiple') {
      for (let i = 0; i < m.multiList.length; i++) {
        const mv = m.multiList[i];
        const c = polarToCart(mv.mag, mv.ang);
        const col = pal.multiColors[i % pal.multiColors.length];
        rowsHtml += readoutRowHTML(`Vector V${i + 1}`, col, mv.mag, mv.ang, c.x, c.y);
      }
      rowsHtml += readoutRowHTML('Resultant R', pal.vecR, m.multiRPolar.mag, m.multiRPolar.ang, m.multiR.x, m.multiR.y, true, hideR);
      if (!hideR && m.isPolygonClosed) {
        readoutStatusBadge.textContent = 'Polygon Closed (R = 0)';
        rowsHtml += `<div class="vec-readout-note vec-readout-note--ok">Net vector is zero: the polygon closes (equilibrium).</div>`;
        stageBanner.className = 'stage-banner stage-banner--eq';
        stageBanner.textContent = 'Net vector is zero: the polygon closes';
      } else {
        readoutStatusBadge.textContent = `Order: ${m.order.map((i) => `V${i + 1}`).join(' \u2192 ')}`;
      }
    }

    if (hideR) {
      stageBanner.className = 'stage-banner stage-banner--stop';
      stageBanner.textContent = 'Predict mode: enter your estimate for |R| to reveal it';
    }

    readoutsEl.innerHTML = rowsHtml;

    // 2. Formula Panel
    updateFormulaPanel(m, hideR);

    // 3. Relationship Curve Graph (Addition & Resolution)
    updateRelationshipGraph(m, rebuildGraph, hideR);
  }

  function updateFormulaPanel(m, hideR) {
    const p = state.params;
    const modeNames = {
      addition: 'Addition',
      subtraction: 'Subtraction',
      resolution: 'Resolution',
      multiple: 'Polygon Sum'
    };
    formulaModeBadge.textContent = modeNames[p.mode] || 'Vectors';

    if (p.mode === 'addition') {
      const cosT = Math.cos(m.thetaAB * DEG_TO_RAD);
      const sinT = Math.sin(m.thetaAB * DEG_TO_RAD);
      const rVal = hideR ? '?' : formatNumber(m.addRPolar.mag);
      const alphaVal = hideR ? '?' : `${formatNumber(m.alphaFromA, 2)}°`;
      const dirVal = hideR ? '?' : `${formatNumber(m.addRPolar.ang, 2)}°`;

      formulaContent.innerHTML = `
        <div class="formula-step">
          <div class="formula-step__title">Law of Cosines (Magnitude)</div>
          <div class="formula-step__eq">
            R = &radic;(A&sup2; + B&sup2; + 2AB cos &theta;)<br>
            R = &radic;(${formatNumber(p.magA)}&sup2; + ${formatNumber(p.magB)}&sup2; + 2&middot;${formatNumber(p.magA)}&middot;${formatNumber(p.magB)}&middot;cos(${formatNumber(m.thetaAB, 1)}°))<br>
            cos(${formatNumber(m.thetaAB, 1)}°) = ${formatNumber(cosT, 3)} &rArr; <strong>|R| = ${rVal}</strong>
          </div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">Direction Relative to A (&alpha;) &amp; +x Axis</div>
          <div class="formula-step__eq">
            tan(&alpha;) = B sin(&theta;) / (A + B cos(&theta;))<br>
            tan(&alpha;) = (${formatNumber(p.magB)} &times; ${formatNumber(sinT, 3)}) / (${formatNumber(p.magA)} + ${formatNumber(p.magB * cosT)})<br>
            <strong>&alpha; &approx; ${alphaVal}</strong> (from A) &nbsp;|&nbsp; <strong>&theta;_R = ${dirVal}</strong> (from +x)
          </div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">Components Sum</div>
          <div class="formula-step__eq">
            Rx = ${formatSigned(m.A.x)} + (${formatSigned(m.B.x)}) = <strong>${hideR ? '?' : formatSigned(m.addR.x)}</strong><br>
            Ry = ${formatSigned(m.A.y)} + (${formatSigned(m.B.y)}) = <strong>${hideR ? '?' : formatSigned(m.addR.y)}</strong>
          </div>
        </div>
      `;
    } else if (p.mode === 'subtraction') {
      const cosT = Math.cos(m.thetaAB * DEG_TO_RAD);
      formulaContent.innerHTML = `
        <div class="formula-step">
          <div class="formula-step__title">Vector Difference A &minus; B = A + (&minus;B)</div>
          <div class="formula-step__eq">
            |A &minus; B| = &radic;(A&sup2; + B&sup2; &minus; 2AB cos &theta;)<br>
            |A &minus; B| = &radic;(${formatNumber(p.magA)}&sup2; + ${formatNumber(p.magB)}&sup2; &minus; 2&middot;${formatNumber(p.magA)}&middot;${formatNumber(p.magB)}&middot;(${formatNumber(cosT, 3)})) = <strong>${hideR ? '?' : formatNumber(m.subRPolar.mag)}</strong>
          </div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">Components &amp; Opposite Comparison</div>
          <div class="formula-step__eq">
            (A &minus; B)_x = ${formatSigned(m.A.x)} &minus; (${formatSigned(m.B.x)}) = <strong>${hideR ? '?' : formatSigned(m.subR.x)}</strong><br>
            (A &minus; B)_y = ${formatSigned(m.A.y)} &minus; (${formatSigned(m.B.y)}) = <strong>${hideR ? '?' : formatSigned(m.subR.y)}</strong><br>
            B &minus; A = &minus;(A &minus; B) &rArr; same |${hideR ? '?' : formatNumber(m.subRevPolar.mag)}|, opposite direction (${hideR ? '?' : formatNumber(m.subRevPolar.ang, 1)}° vs ${hideR ? '?' : formatNumber(m.subRPolar.ang, 1)}°)
          </div>
        </div>
      `;
    } else if (p.mode === 'resolution') {
      const hasRot = Math.abs(p.axisPhi) > 0.1;
      const relAng = p.angV - p.axisPhi;
      formulaContent.innerHTML = `
        <div class="formula-step">
          <div class="formula-step__title">Standard Axes Components</div>
          <div class="formula-step__eq">
            Vx = V cos(&theta;) = ${formatNumber(p.magV)} &times; cos(${formatNumber(p.angV, 1)}°) = <strong>${formatSigned(m.V.x)}</strong><br>
            Vy = V sin(&theta;) = ${formatNumber(p.magV)} &times; sin(${formatNumber(p.angV, 1)}°) = <strong>${formatSigned(m.V.y)}</strong><br>
            <strong>V = (${formatSigned(m.V.x)}) i + (${formatSigned(m.V.y)}) j</strong>
          </div>
        </div>
        ${hasRot ? `
        <div class="formula-step">
          <div class="formula-step__title">Rotated Axes (&phi; = ${formatNumber(p.axisPhi, 1)}°)</div>
          <div class="formula-step__eq">
            &theta;' = &theta; &minus; &phi; = ${formatNumber(p.angV, 1)}° &minus; (${formatNumber(p.axisPhi, 1)}°) = ${formatNumber(relAng, 1)}°<br>
            Vx' = V cos(&theta;') = ${formatNumber(p.magV)} cos(${formatNumber(relAng, 1)}°) = <strong>${formatSigned(m.Vrot.x)}</strong><br>
            Vy' = V sin(&theta;') = ${formatNumber(p.magV)} sin(${formatNumber(relAng, 1)}°) = <strong>${formatSigned(m.Vrot.y)}</strong>
          </div>
        </div>
        ` : ''}
      `;
    } else {
      const sumXTerms = m.chainSegments.map((s) => formatSigned(s.dx)).join(' + ');
      const sumYTerms = m.chainSegments.map((s) => formatSigned(s.dy)).join(' + ');
      formulaContent.innerHTML = `
        <div class="formula-step">
          <div class="formula-step__title">Polygon Component Sum</div>
          <div class="formula-step__eq">
            Rx = &Sigma; V_ix = ${sumXTerms} = <strong>${hideR ? '?' : formatSigned(m.multiR.x)}</strong><br>
            Ry = &Sigma; V_iy = ${sumYTerms} = <strong>${hideR ? '?' : formatSigned(m.multiR.y)}</strong>
          </div>
        </div>
        <div class="formula-step">
          <div class="formula-step__title">Resultant Magnitude &amp; Angle</div>
          <div class="formula-step__eq">
            |R| = &radic;(Rx&sup2; + Ry&sup2;) = <strong>${hideR ? '?' : formatNumber(m.multiRPolar.mag)}</strong><br>
            &theta;_R = atan2(Ry, Rx) = <strong>${hideR ? '?' : formatNumber(m.multiRPolar.ang, 1) + '°'}</strong>
          </div>
        </div>
      `;
    }
  }

  function ensureGraphForMode(mode) {
    if (mode !== 'addition' && mode !== 'resolution') {
      graphCard.classList.add('hidden');
      if (activeGraph) {
        activeGraph.destroy();
        activeGraph = null;
        activeGraphMode = '';
      }
      return;
    }

    graphCard.classList.remove('hidden');
    if (activeGraph && activeGraphMode === mode) return;

    if (activeGraph) activeGraph.destroy();
    const pal = getPalette();

    if (mode === 'addition') {
      graphCardTitle.textContent = 'Resultant |R| vs Angle \u03b8 (0° to 180°)';
      activeGraph = createLiveGraph(graphCanvas, {
        yLabel: '|R|',
        yUnit: '',
        xLabel: 'Angle \u03b8 (deg)',
        tooltipXLabel: '\u03b8',
        tooltipXUnit: '°',
        includeZero: true,
        minSpan: 2,
        fixedXMax: 180,
        fixedXStep: 30,
        series: [
          { label: '|R|(\u03b8)', color: pal.vecR, lineWidth: 2.4 }
        ]
      });
    } else {
      graphCardTitle.textContent = 'Components Vx & Vy vs Angle (0° to 360°)';
      activeGraph = createLiveGraph(graphCanvas, {
        yLabel: 'Component',
        yUnit: '',
        xLabel: 'Angle (deg)',
        tooltipXLabel: '\u03b8',
        tooltipXUnit: '°',
        includeZero: false,
        minSpan: 2,
        fixedXMax: 360,
        fixedXStep: 60,
        series: [
          { label: 'Vx (cos)', color: pal.vecComp, lineWidth: 2.2 },
          { label: 'Vy (sin)', color: pal.vecB, lineWidth: 2.2 }
        ]
      });
    }
    activeGraphMode = mode;
  }

  function updateRelationshipGraph(m, forceRebuild = false, hideR = false) {
    const p = state.params;
    ensureGraphForMode(p.mode);
    if (!activeGraph) return;

    if (p.mode === 'addition') {
      activeGraph.clear(true);
      const A = p.magA;
      const B = p.magB;
      for (let th = 0; th <= 180; th += 2) {
        const r = Math.sqrt(Math.max(0, A * A + B * B + 2 * A * B * Math.cos(th * DEG_TO_RAD)));
        activeGraph.pushSample(th, [r]);
      }
      if (hideR) {
        activeGraph.clearMarker();
        graphMarkerBadge.textContent = `Current \u03b8 = ${formatNumber(m.thetaAB, 1)}°, |R| = ?`;
      } else {
        activeGraph.setMarker(m.thetaAB, [m.addRPolar.mag]);
        graphMarkerBadge.textContent = `\u03b8 = ${formatNumber(m.thetaAB, 1)}°, |R| = ${formatNumber(m.addRPolar.mag)}`;
      }
      activeGraph.render();
    } else if (p.mode === 'resolution') {
      activeGraph.clear(true);
      const V = p.magV;
      for (let ang = 0; ang <= 360; ang += 3) {
        const rad = ang * DEG_TO_RAD;
        activeGraph.pushSample(ang, [V * Math.cos(rad), V * Math.sin(rad)]);
      }
      const effAng = m.relAngDeg;
      activeGraph.setMarker(effAng, [m.Vrot.x, m.Vrot.y]);
      graphMarkerBadge.textContent = `${Math.abs(p.axisPhi) > 0.1 ? "θ'" : 'θ'} = ${formatNumber(effAng, 1)}°, Vx = ${formatNumber(m.Vrot.x)}, Vy = ${formatNumber(m.Vrot.y)}`;
      activeGraph.render();
    } else if (forceRebuild) {
      activeGraph.render();
    }
  }

  // ========================================================================
  // Predict Mode
  // ========================================================================
  document.getElementById('btn-predict-check').addEventListener('click', () => {
    const raw = parseFloat(predictRInput.value);
    if (!Number.isFinite(raw) || raw < 0) {
      predictFeedback.className = 'predict-result predict-result--miss';
      predictFeedback.textContent = 'Enter a valid non-negative number for |R| first.';
      predictFeedback.classList.remove('hidden');
      return;
    }

    const actual = getCurrentResultantMag(state);
    const err = Math.abs(raw - actual);
    const tol = Math.max(0.2, actual * 0.04);
    const ok = err <= tol;

    state.predictionRevealed = true;
    predictFeedback.className = `predict-result ${ok ? 'predict-result--ok' : 'predict-result--miss'}`;
    predictFeedback.innerHTML = ok
      ? `<strong>Spot on!</strong> Predicted |R| = ${formatNumber(raw)}, actual |R| = <strong>${formatNumber(actual)}</strong>.`
      : `<strong>Revealed:</strong> You predicted ${formatNumber(raw)}, actual |R| = <strong>${formatNumber(actual)}</strong> (&Delta; = ${formatNumber(err)}).`;
    predictFeedback.classList.remove('hidden');

    updateDerivedUI(true);
    triggerAnimation('construction');
  });

  document.getElementById('btn-predict-clear').addEventListener('click', () => {
    predictRInput.value = '';
    state.predictionRevealed = false;
    predictFeedback.classList.add('hidden');
    updateDerivedUI(true);
    requestDraw();
  });

  // ========================================================================
  // Custom Workbench & Video Auto-Demo Player
  // ========================================================================
  let customInspectorRefs = {};

  function syncCustomInspectorInputs() {
    const spec = state.params.customSpec;
    const vec = spec.vectors.find((v) => v.id === state.selectedCustomId);
    if (!vec) return;
    customInspectorRefs.mag?.setValue(vec.mag, false);
    customInspectorRefs.ang?.setValue(vec.ang, false);
    if (customInspectorRefs.tailX) customInspectorRefs.tailX.value = String(Number(vec.tailX.toFixed(2)));
    if (customInspectorRefs.tailY) customInspectorRefs.tailY.value = String(Number(vec.tailY.toFixed(2)));
  }

  function renderCustomBuilder() {
    const spec = state.params.customSpec;
    if (!spec.vectors.some((v) => v.id === state.selectedCustomId)) {
      state.selectedCustomId = spec.vectors[0]?.id || null;
    }
    if (wbBtnDelete) {
      wbBtnDelete.disabled = !state.selectedCustomId || spec.vectors.length <= 1;
    }

    customBuilderPanel.innerHTML = '';
    customInspectorRefs = {};

    // 1. Classroom Templates
    const tplCard = document.createElement('div');
    tplCard.className = 'custom-inspector-card';
    tplCard.innerHTML = `<div class="custom-inspector-card__head"><span class="custom-inspector-card__title">Starter Templates</span></div>`;
    const tplGrid = document.createElement('div');
    tplGrid.className = 'special-cases-grid';
    for (const tpl of CUSTOM_TEMPLATES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn special-case-btn';
      btn.textContent = tpl.label;
      btn.addEventListener('click', () => {
        state.params.customSpec = sanitizeCustomSpec(cloneCustomSpec(tpl.spec));
        state.selectedCustomId = state.params.customSpec.vectors[0]?.id || null;
        renderCustomBuilder();
        updateDerivedUI(false);
        syncURLState(state.params, schema);
        requestDraw();
        showToast(`Loaded template: ${tpl.label}`);
      });
      tplGrid.appendChild(btn);
    }
    tplCard.appendChild(tplGrid);
    customBuilderPanel.appendChild(tplCard);

    // 2. Custom Display Toggles
    const optGrid = document.createElement('div');
    optGrid.className = 'toggle-grid';
    optGrid.appendChild(
      createToggle({
        id: 'custom-tog-res',
        label: 'Show net R',
        checked: spec.showResultant,
        colorDot: '#dc2626',
        onChange: (checked) => {
          spec.showResultant = checked;
          updateDerivedUI(false);
          syncURLState(state.params, schema);
          requestDraw();
        }
      }).element
    );
    optGrid.appendChild(
      createToggle({
        id: 'custom-tog-poly',
        label: 'Polygon chain',
        checked: spec.showPolygonOverlay,
        onChange: (checked) => {
          spec.showPolygonOverlay = checked;
          syncURLState(state.params, schema);
          requestDraw();
        }
      }).element
    );
    optGrid.appendChild(
      createToggle({
        id: 'custom-tog-comp',
        label: 'Vector components',
        checked: spec.showComponents,
        colorDot: '#4d7c6f',
        onChange: (checked) => {
          spec.showComponents = checked;
          syncURLState(state.params, schema);
          requestDraw();
        }
      }).element
    );
    customBuilderPanel.appendChild(optGrid);

    // 3. Vector Selector Pills
    const pillsRow = document.createElement('div');
    pillsRow.className = 'custom-vec-pills';
    for (const v of spec.vectors) {
      const pBtn = document.createElement('button');
      pBtn.type = 'button';
      pBtn.className = 'btn custom-vec-pill';
      pBtn.setAttribute('aria-pressed', String(v.id === state.selectedCustomId));
      pBtn.innerHTML = `<span class="swatch-dot" style="background:${v.color};"></span><span>${v.label}</span>`;
      pBtn.addEventListener('click', () => {
        state.selectedCustomId = v.id;
        renderCustomBuilder();
        requestDraw();
      });
      pillsRow.appendChild(pBtn);
    }
    customBuilderPanel.appendChild(pillsRow);

    // 4. Selected Vector Inspector
    const sel = spec.vectors.find((v) => v.id === state.selectedCustomId);
    if (!sel) return;

    const insp = document.createElement('div');
    insp.className = 'custom-inspector-card';
    insp.innerHTML = `
      <div class="custom-inspector-card__head">
        <span class="custom-inspector-card__title"><span class="swatch-dot" style="background:${sel.color};"></span> Inspecting ${sel.label}</span>
      </div>
    `;

    const nameField = document.createElement('div');
    nameField.className = 'custom-field';
    const nameLbl = document.createElement('label');
    nameLbl.htmlFor = 'custom-vec-label';
    nameLbl.textContent = 'Label';
    const nameInput = document.createElement('input');
    nameInput.id = 'custom-vec-label';
    nameInput.type = 'text';
    nameInput.maxLength = 12;
    nameInput.value = sel.label;
    nameInput.addEventListener('input', () => {
      sel.label = nameInput.value.trim() || sel.id;
      updateDerivedUI(false);
      syncURLState(state.params, schema);
      requestDraw();
    });
    nameInput.addEventListener('blur', () => renderCustomBuilder());
    nameField.appendChild(nameLbl);
    nameField.appendChild(nameInput);
    insp.appendChild(nameField);

    const colorRow = document.createElement('div');
    colorRow.className = 'color-chip-row';
    for (const col of CUSTOM_COLORS) {
      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'color-chip';
      chip.style.background = col.hex;
      chip.title = col.label;
      chip.setAttribute('aria-label', `${col.label} color`);
      chip.setAttribute('aria-pressed', String(sel.color.toLowerCase() === col.hex.toLowerCase()));
      chip.addEventListener('click', () => {
        sel.color = col.hex;
        renderCustomBuilder();
        updateDerivedUI(false);
        syncURLState(state.params, schema);
        requestDraw();
      });
      colorRow.appendChild(chip);
    }
    insp.appendChild(colorRow);

    const magSlider = createSliderInput({
      id: 'custom-vec-mag',
      label: 'Magnitude',
      unit: 'units',
      min: 0,
      max: 20,
      step: 0.1,
      value: sel.mag,
      precision: 2,
      onChange: (val) => {
        sel.mag = val;
        updateDerivedUI(false);
        syncURLState(state.params, schema);
        requestDraw();
      }
    });
    const angSlider = createSliderInput({
      id: 'custom-vec-ang',
      label: 'Angle (from +x)',
      unit: 'deg',
      min: 0,
      max: 360,
      step: 1,
      value: sel.ang,
      precision: 1,
      onChange: (val) => {
        sel.ang = normalizeDeg(val);
        updateDerivedUI(false);
        syncURLState(state.params, schema);
        requestDraw();
      }
    });
    customInspectorRefs.mag = magSlider;
    customInspectorRefs.ang = angSlider;
    insp.appendChild(magSlider.element);
    insp.appendChild(angSlider.element);

    const tailRow = document.createElement('div');
    tailRow.className = 'custom-field-row';
    const makeTailField = (id, lblText, getVal, setVal) => {
      const wrap = document.createElement('div');
      wrap.className = 'custom-field';
      const lbl = document.createElement('label');
      lbl.htmlFor = id;
      lbl.textContent = lblText;
      const inp = document.createElement('input');
      inp.id = id;
      inp.type = 'number';
      inp.step = '0.5';
      inp.min = '-20';
      inp.max = '20';
      inp.value = String(Number(getVal().toFixed(2)));
      inp.addEventListener('input', () => {
        const v = parseFloat(inp.value);
        if (!Number.isFinite(v)) return;
        setVal(Math.max(-20, Math.min(20, v)));
        updateDerivedUI(false);
        syncURLState(state.params, schema);
        requestDraw();
      });
      wrap.appendChild(lbl);
      wrap.appendChild(inp);
      return { wrap, inp };
    };
    const tx = makeTailField('custom-tail-x', 'Tail X', () => sel.tailX, (v) => { sel.tailX = v; });
    const ty = makeTailField('custom-tail-y', 'Tail Y', () => sel.tailY, (v) => { sel.tailY = v; });
    customInspectorRefs.tailX = tx.inp;
    customInspectorRefs.tailY = ty.inp;
    tailRow.appendChild(tx.wrap);
    tailRow.appendChild(ty.wrap);
    insp.appendChild(tailRow);

    const quickRow = document.createElement('div');
    quickRow.className = 'special-cases-grid';
    const snapBtn = document.createElement('button');
    snapBtn.type = 'button';
    snapBtn.className = 'btn special-case-btn';
    snapBtn.textContent = 'Anchor to node';
    snapBtn.addEventListener('click', () => {
      const n = spec.nodes?.[0] || { x: 0, y: 0 };
      sel.tailX = n.x;
      sel.tailY = n.y;
      syncCustomInspectorInputs();
      updateDerivedUI(false);
      syncURLState(state.params, schema);
      requestDraw();
    });
    const flipBtn = document.createElement('button');
    flipBtn.type = 'button';
    flipBtn.className = 'btn special-case-btn';
    flipBtn.textContent = 'Flip 180°';
    flipBtn.addEventListener('click', () => {
      sel.ang = normalizeDeg(sel.ang + 180);
      syncCustomInspectorInputs();
      updateDerivedUI(false);
      syncURLState(state.params, schema);
      requestDraw();
    });
    quickRow.appendChild(snapBtn);
    quickRow.appendChild(flipBtn);
    insp.appendChild(quickRow);

    customBuilderPanel.appendChild(insp);
  }

  document.getElementById('wb-add-vector').addEventListener('click', () => {
    const spec = state.params.customSpec;
    if (spec.vectors.length >= MAX_CUSTOM_VECTORS) {
      showToast(`Max ${MAX_CUSTOM_VECTORS} custom vectors allowed.`);
      return;
    }
    const idx = spec.vectors.length;
    const anchor = spec.nodes?.[0] || { x: 0, y: 0 };
    const newId = `cv-${Date.now().toString(36)}-${idx + 1}`;
    spec.vectors.push({
      id: newId,
      label: `F${idx + 1}`,
      color: CUSTOM_COLORS[idx % CUSTOM_COLORS.length].hex,
      tailX: anchor.x,
      tailY: anchor.y,
      mag: 6,
      ang: normalizeDeg(30 + idx * 55)
    });
    state.selectedCustomId = newId;
    renderCustomBuilder();
    updateDerivedUI(false);
    syncURLState(state.params, schema);
    requestDraw();
  });

  document.getElementById('wb-add-node').addEventListener('click', () => {
    const spec = state.params.customSpec;
    if (spec.nodes.length >= MAX_CUSTOM_NODES) {
      showToast(`Max ${MAX_CUSTOM_NODES} anchor nodes allowed.`);
      return;
    }
    const idx = spec.nodes.length;
    spec.nodes.push({
      id: `cn-${Date.now().toString(36)}-${idx + 1}`,
      label: `N${idx + 1}`,
      x: idx === 0 ? 0 : idx * 2,
      y: idx === 0 ? 0 : 1
    });
    syncURLState(state.params, schema);
    requestDraw();
    showToast('Added anchor node — drag any vector tail near it to snap!');
  });

  document.getElementById('wb-add-equilibrant').addEventListener('click', () => {
    const spec = state.params.customSpec;
    const m = computeCustomMetrics(spec);
    if (m.isEquilibrium) {
      showToast('System is already in equilibrium (\u03a3F = 0)!');
      return;
    }
    if (spec.vectors.length >= MAX_CUSTOM_VECTORS) {
      showToast(`Max ${MAX_CUSTOM_VECTORS} vectors reached — delete one first.`);
      return;
    }
    const anchor = spec.nodes?.[0] || { x: 0, y: 0 };
    const eqMag = Math.min(20, Number(m.net.mag.toFixed(2)));
    const eqAng = Number(normalizeDeg(m.net.ang + 180).toFixed(1));
    const newId = `cv-eq-${Date.now().toString(36)}`;
    spec.vectors.push({
      id: newId,
      label: '-R',
      color: '#0d9488',
      tailX: anchor.x,
      tailY: anchor.y,
      mag: eqMag,
      ang: eqAng
    });
    state.selectedCustomId = newId;
    renderCustomBuilder();
    updateDerivedUI(false);
    syncURLState(state.params, schema);
    requestDraw();
    showToast('Added Equilibrant (-R) to balance forces to zero!');
  });

  wbBtnDelete.addEventListener('click', () => {
    const spec = state.params.customSpec;
    if (!state.selectedCustomId || spec.vectors.length <= 1) return;
    spec.vectors = spec.vectors.filter((v) => v.id !== state.selectedCustomId);
    state.selectedCustomId = spec.vectors[0]?.id || null;
    renderCustomBuilder();
    updateDerivedUI(false);
    syncURLState(state.params, schema);
    requestDraw();
  });

  document.getElementById('wb-clear-canvas').addEventListener('click', () => {
    state.params.customSpec = defaultCustomSpec();
    state.selectedCustomId = state.params.customSpec.vectors[0]?.id || null;
    renderCustomBuilder();
    updateDerivedUI(false);
    syncURLState(state.params, schema);
    requestDraw();
    showToast('Custom vector scene reset.');
  });

  const demoSeenKey = (m) => (m === 'custom' ? 'physics-lab-vectors-demo-custom-v1' : 'physics-lab-vectors-demo-standard-v1');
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
    triggerModeVideoDemo(state.params.customMode ? 'custom' : 'standard', true);
  });

  function setSimulationMode(custom, { showDemo = false } = {}) {
    const isCustom = Boolean(custom);
    state.params.customMode = isCustom;
    btnModeStd.setAttribute('aria-pressed', String(!isCustom));
    btnModeCustom.setAttribute('aria-pressed', String(isCustom));
    workbenchBar.classList.toggle('hidden', !isCustom);
    customBuilderPanel.classList.toggle('hidden', !isCustom);
    standardControlsWrap.classList.toggle('hidden', isCustom);
    vecModeTabs.classList.toggle('hidden', isCustom);
    predictCard.classList.toggle('hidden', isCustom);
    toolbarModeActions.classList.toggle('hidden', isCustom);
    btnAddVector.classList.toggle('hidden', isCustom || state.params.mode !== 'multiple');
    controlsCardTitle.textContent = isCustom ? 'Custom Vector Workbench' : 'Vectors & Presets';

    if (isCustom) {
      state.params.customSpec = sanitizeCustomSpec(state.params.customSpec);
      renderCustomBuilder();
      if (showDemo) triggerModeVideoDemo('custom', false);
    } else {
      buildModeControls();
    }

    updateDerivedUI(true);
    syncURLState(state.params, schema);
    requestDraw();
  }

  btnModeStd.addEventListener('click', () => setSimulationMode(false));
  btnModeCustom.addEventListener('click', () => setSimulationMode(true, { showDemo: true }));

  // ========================================================================
  // Shared Helper: Apply Params & Reset
  // ========================================================================
  function applyParams(patch, animate = true) {
    const defaults = decodeStateFromURL(schema, '');
    const merged = {
      ...defaults,
      ...state.params,
      ...patch
    };
    if (patch.customMode === undefined) {
      merged.customMode = false;
    }
    resetState(state, merged);
    view.autoFit = state.params.autoFit;
    if (autoFitToggleCtrl) autoFitToggleCtrl.setChecked(state.params.autoFit);
    if (snapToggleCtrl) snapToggleCtrl.setChecked(state.params.snapToGrid);
    if (predictHideToggleCtrl) predictHideToggleCtrl.setChecked(state.params.predictHideR);
    document.querySelectorAll('.vec-mode-tab').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.mode === state.params.mode));
    });
    setSimulationMode(state.params.customMode, { showDemo: false });
    if (animate && !state.params.customMode) triggerAnimation('construction');
    else requestDraw();
  }

  function resetToDefaults() {
    const defaults = decodeStateFromURL(schema, '');
    // Preserve current mode tab / customMode when hitting Reset
    defaults.mode = state.params.mode;
    defaults.customMode = state.params.customMode;
    resetState(state, defaults);
    view.autoFit = true;
    if (presetSelectCtrl) presetSelectCtrl.setValue('');
    if (autoFitToggleCtrl) autoFitToggleCtrl.setChecked(true);
    if (snapToggleCtrl) snapToggleCtrl.setChecked(false);
    if (predictHideToggleCtrl) predictHideToggleCtrl.setChecked(false);
    predictRInput.value = '';
    predictFeedback.classList.add('hidden');
    state.selectedCustomId = state.params.customSpec.vectors[0]?.id || null;
    setSimulationMode(state.params.customMode, { showDemo: false });
    if (!state.params.customMode) triggerAnimation('construction');
    else requestDraw();
  }

  // ========================================================================
  // Problems Tab Builder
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
          const accepted = inp.acceptedValues || [inp.answer];
          const ok = accepted.some((ans) => Math.abs(val - ans) <= inp.tolerance);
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
        applyParams(prob.setupParams, true);
        problemBannerText.textContent = `Active Problem: ${prob.title}`;
        problemBanner.classList.remove('hidden');
        switchMainView('sim');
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
  // Event Listeners (Mode Tabs, View Tabs, Header, Keyboard Shortcuts)
  // ========================================================================
  function switchMainView(viewName) {
    const isSim = viewName === 'sim';
    tabSim.setAttribute('aria-selected', String(isSim));
    tabProblems.setAttribute('aria-selected', String(!isSim));
    panelSim.classList.toggle('hidden', !isSim);
    panelProblems.classList.toggle('hidden', isSim);
    if (isSim) {
      resizeCanvas();
      if (activeGraph) activeGraph.resize();
    }
  }

  tabSim.addEventListener('click', () => switchMainView('sim'));
  tabProblems.addEventListener('click', () => switchMainView('problems'));
  document.getElementById('btn-back-to-problems').addEventListener('click', () => {
    problemBanner.classList.add('hidden');
    switchMainView('problems');
  });

  document.querySelectorAll('.vec-mode-tab').forEach((btn) => {
    btn.addEventListener('click', () => setMode(btn.dataset.mode, true));
  });

  document.getElementById('btn-replay').addEventListener('click', () => triggerAnimation('construction'));
  document.getElementById('btn-reset').addEventListener('click', resetToDefaults);
  document.getElementById('btn-clear-canvas').addEventListener('click', () => {
    smartboard.clear();
    predictRInput.value = '';
    state.predictionRevealed = false;
    predictFeedback.classList.add('hidden');
    if (state.params.customMode) {
      state.params.customSpec.vectors = [];
      state.params.customSpec.nodes = [];
      state.selectedCustomId = null;
      renderCustomBuilder();
      updateDerivedUI(false);
      syncURLState(state.params, schema);
      requestDraw();
      showToast('Cleared custom vectors, nodes & ink');
    } else {
      state.params.magA = 0;
      state.params.magB = 0;
      state.params.magV = 0;
      state.params.tailAx = 0;
      state.params.tailAy = 0;
      state.params.tailBx = 0;
      state.params.tailBy = 0;
      state.params.tailVx = 0;
      state.params.tailVy = 0;
      state.params.multiOriginX = 0;
      state.params.multiOriginY = 0;
      state.params.multiVecs = state.params.multiVecs.map((v) => ({ ...v, mag: 0 }));
      syncSlidersFromParams();
      updateDerivedUI(true);
      syncURLState(state.params, schema);
      requestDraw();
      showToast('Cleared canvas vectors & ink');
    }
  });

  document.getElementById('btn-zoom-in').addEventListener('click', () => {
    view.zoomAt(1.22, layout.width * 0.5, layout.height * 0.5);
    state.params.autoFit = false;
    if (autoFitToggleCtrl) autoFitToggleCtrl.setChecked(false);
    requestDraw();
  });

  document.getElementById('btn-zoom-out').addEventListener('click', () => {
    view.zoomAt(1 / 1.22, layout.width * 0.5, layout.height * 0.5);
    state.params.autoFit = false;
    if (autoFitToggleCtrl) autoFitToggleCtrl.setChecked(false);
    requestDraw();
  });

  document.getElementById('btn-autofit').addEventListener('click', () => {
    state.params.autoFit = true;
    view.autoFit = true;
    if (autoFitToggleCtrl) autoFitToggleCtrl.setChecked(true);
    syncURLState(state.params, schema);
    requestDraw();
  });

  document.getElementById('btn-share').addEventListener('click', async () => {
    const { copied } = await copyShareURL(state.params, schema);
    showToast(copied ? 'Share URL copied to clipboard!' : 'URL updated in address bar');
  });

  document.getElementById('btn-screenshot').addEventListener('click', () => {
    const inkCanvas = smartboard.hasInk() ? smartboard.getCanvas() : null;
    const ok = captureCanvasPNG(canvas, `vectors-${state.params.mode}.png`, { overlayCanvas: inkCanvas });
    showToast(ok ? 'PNG screenshot saved!' : 'Unable to capture screenshot');
  });

  document.getElementById('btn-record').addEventListener('click', () => recorder.toggle());

  document.getElementById('btn-theme').addEventListener('click', () => {
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const current = root.getAttribute('data-theme') || (prefersDark ? 'dark' : 'light');
    const next = current === 'dark' ? 'light' : 'dark';
    root.setAttribute('data-theme', next);
    localStorage.setItem('physics-sim-theme', next);
    buildModeControls();
    updateDerivedUI(true);
    requestDraw();
  });

  // Collapsible side cards
  function wireCollapse(btnId, bodyId) {
    const btn = document.getElementById(btnId);
    const body = document.getElementById(bodyId);
    if (!btn || !body) return;
    btn.addEventListener('click', () => {
      const expanded = btn.getAttribute('aria-expanded') === 'true';
      btn.setAttribute('aria-expanded', String(!expanded));
      btn.textContent = expanded ? 'Expand' : 'Collapse';
      body.classList.toggle('hidden', expanded);
    });
  }
  wireCollapse('btn-collapse-display', 'display-body');
  wireCollapse('btn-collapse-predict', 'predict-body');

  // Keyboard shortcuts: 1-4 switch modes, R reset, P projector, D draw pen, Space replay, Esc closes demo
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && videoDemo.isActive()) {
      e.preventDefault();
      videoDemo.stop(false);
      return;
    }
    const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === '1') {
      switchMainView('sim');
      if (state.params.customMode) setSimulationMode(false);
      setMode('addition', true);
    } else if (e.key === '2') {
      switchMainView('sim');
      if (state.params.customMode) setSimulationMode(false);
      setMode('subtraction', true);
    } else if (e.key === '3') {
      switchMainView('sim');
      if (state.params.customMode) setSimulationMode(false);
      setMode('resolution', true);
    } else if (e.key === '4') {
      switchMainView('sim');
      if (state.params.customMode) setSimulationMode(false);
      setMode('multiple', true);
    } else if (e.key === 'r' || e.key === 'R') {
      e.preventDefault();
      resetToDefaults();
    } else if (e.key === 'p' || e.key === 'P') {
      e.preventDefault();
      projectorCtrl.toggle();
    } else if (e.key === 'd' || e.key === 'D') {
      e.preventDefault();
      smartboard.toggle();
    } else if (e.code === 'Space') {
      e.preventDefault();
      if (!state.params.customMode) triggerAnimation('construction');
    }
  });

  // Register Service Worker if supported
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('../../../../sw.js').catch(() => {});
  }

  // Initial boot
  buildStaticControls();
  buildProblemsTab();
  document.querySelectorAll('.vec-mode-tab').forEach((btn) => {
    btn.setAttribute('aria-selected', String(btn.dataset.mode === state.params.mode));
  });
  setSimulationMode(state.params.customMode, { showDemo: false });
  resizeCanvas();
  if (!state.params.customMode) triggerAnimation('construction');
}
