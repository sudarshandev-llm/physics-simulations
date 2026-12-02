/**
 * customVectors.js — Interactive Custom Vector Workbench Engine & Renderer
 *
 * Lets teachers and students freely build custom 2D vector scenes:
 *   - Spawn up to 8 custom vectors with editable name, color, tail (x, y), magnitude, and angle
 *   - Spawn anchor nodes (e.g. knot / free-body particle) and snap vector tails to nodes
 *   - One-click "+ Equilibrant (-R)" button to add the exact balancing vector so ΣF = 0
 *   - Optional head-to-tail polygon overlay, resultant R, and rectangular components
 *   - Built-in classroom templates (Knot Equilibrium, River Boat Crossing, Truss Node, Dot/Projection)
 */

import { drawVector } from '../../../../shared/js/vectors.js';
import { drawVectorHandle, snapValue } from '../../../../shared/js/vectorHandles.js';
import { formatNumber, formatSigned } from '../../../../shared/js/format.js';

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
export const MAX_CUSTOM_VECTORS = 8;
export const MAX_CUSTOM_NODES = 4;

export const CUSTOM_COLORS = [
  { id: 'blue', label: 'Blue', hex: '#2563eb' },
  { id: 'orange', label: 'Orange', hex: '#ea580c' },
  { id: 'teal', label: 'Teal', hex: '#0d9488' },
  { id: 'violet', label: 'Violet', hex: '#7c3aed' },
  { id: 'amber', label: 'Amber', hex: '#b45309' },
  { id: 'emerald', label: 'Green', hex: '#16a34a' }
];

function normDeg(deg) {
  if (!Number.isFinite(deg)) return 0;
  let d = deg % 360;
  if (d < 0) d += 360;
  if (Math.abs(d - 360) < 1e-6) d = 0;
  return d;
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function defaultCustomSpec() {
  return {
    vectors: [
      { id: 'cv-1', label: 'F1', color: '#2563eb', tailX: 0, tailY: 0, mag: 7, ang: 25 },
      { id: 'cv-2', label: 'F2', color: '#ea580c', tailX: 0, tailY: 0, mag: 6, ang: 120 }
    ],
    nodes: [
      { id: 'cn-1', label: 'O', x: 0, y: 0 }
    ],
    showResultant: true,
    showPolygonOverlay: true,
    showComponents: false
  };
}

export const CUSTOM_TEMPLATES = [
  {
    id: 'knot-eq',
    label: '3-Force Knot Equilibrium',
    spec: {
      vectors: [
        { id: 'cv-1', label: 'T1', color: '#2563eb', tailX: 0, tailY: 0, mag: 8, ang: 30 },
        { id: 'cv-2', label: 'T2', color: '#ea580c', tailX: 0, tailY: 0, mag: 8, ang: 150 },
        { id: 'cv-3', label: 'W', color: '#0d9488', tailX: 0, tailY: 0, mag: 8, ang: 270 }
      ],
      nodes: [{ id: 'cn-1', label: 'Knot', x: 0, y: 0 }],
      showResultant: true,
      showPolygonOverlay: true,
      showComponents: false
    }
  },
  {
    id: 'river-boat',
    label: 'River Boat Crossing',
    spec: {
      vectors: [
        { id: 'cv-1', label: 'v_boat', color: '#2563eb', tailX: 0, tailY: 0, mag: 6, ang: 90 },
        { id: 'cv-2', label: 'v_river', color: '#0d9488', tailX: 0, tailY: 6, mag: 4, ang: 0 }
      ],
      nodes: [{ id: 'cn-1', label: 'Start', x: 0, y: 0 }],
      showResultant: true,
      showPolygonOverlay: false,
      showComponents: true
    }
  },
  {
    id: 'truss-node',
    label: 'Bridge Truss Joint',
    spec: {
      vectors: [
        { id: 'cv-1', label: 'F1', color: '#2563eb', tailX: 0, tailY: 0, mag: 9, ang: 45 },
        { id: 'cv-2', label: 'F2', color: '#ea580c', tailX: 0, tailY: 0, mag: 7, ang: 135 },
        { id: 'cv-3', label: 'F3', color: '#7c3aed', tailX: 0, tailY: 0, mag: 5, ang: 210 }
      ],
      nodes: [{ id: 'cn-1', label: 'Pin', x: 0, y: 0 }],
      showResultant: true,
      showPolygonOverlay: true,
      showComponents: false
    }
  },
  {
    id: 'basis-ij',
    label: '3i + 4j & 4i - 3j',
    spec: {
      vectors: [
        { id: 'cv-1', label: 'A', color: '#2563eb', tailX: 0, tailY: 0, mag: 5, ang: 53.1 },
        { id: 'cv-2', label: 'B', color: '#ea580c', tailX: 0, tailY: 0, mag: 5, ang: 323.1 }
      ],
      nodes: [{ id: 'cn-1', label: 'O', x: 0, y: 0 }],
      showResultant: true,
      showPolygonOverlay: false,
      showComponents: true
    }
  }
];

export function cloneCustomSpec(spec) {
  return JSON.parse(JSON.stringify(spec));
}

export function sanitizeCustomSpec(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.vectors)) {
    return defaultCustomSpec();
  }

  const vectors = [];
  const usedIds = new Set();
  for (let i = 0; i < Math.min(MAX_CUSTOM_VECTORS, raw.vectors.length); i++) {
    const v = raw.vectors[i];
    if (!v || typeof v !== 'object') continue;
    const id = typeof v.id === 'string' && v.id && !usedIds.has(v.id) ? v.id : `cv-${i + 1}`;
    usedIds.add(id);
    const label = typeof v.label === 'string' && v.label.trim() ? v.label.trim().slice(0, 12) : `V${i + 1}`;
    const color = typeof v.color === 'string' && v.color.startsWith('#')
      ? v.color
      : CUSTOM_COLORS[i % CUSTOM_COLORS.length].hex;
    vectors.push({
      id,
      label,
      color,
      tailX: clampNum(v.tailX, -20, 20, 0),
      tailY: clampNum(v.tailY, -20, 20, 0),
      mag: clampNum(v.mag, 0, 20, 5),
      ang: normDeg(Number.isFinite(Number(v.ang)) ? Number(v.ang) : 0)
    });
  }

  const nodes = [];
  if (Array.isArray(raw.nodes)) {
    const nodeIds = new Set();
    for (let i = 0; i < Math.min(MAX_CUSTOM_NODES, raw.nodes.length); i++) {
      const n = raw.nodes[i];
      if (!n || typeof n !== 'object') continue;
      const id = typeof n.id === 'string' && n.id && !nodeIds.has(n.id) ? n.id : `cn-${i + 1}`;
      nodeIds.add(id);
      nodes.push({
        id,
        label: typeof n.label === 'string' && n.label.trim() ? n.label.trim().slice(0, 10) : `N${i + 1}`,
        x: clampNum(n.x, -20, 20, 0),
        y: clampNum(n.y, -20, 20, 0)
      });
    }
  }

  return {
    vectors,
    nodes,
    showResultant: raw.showResultant !== false,
    showPolygonOverlay: Boolean(raw.showPolygonOverlay),
    showComponents: Boolean(raw.showComponents)
  };
}

export function computeCustomMetrics(spec) {
  let sumX = 0;
  let sumY = 0;
  const items = [];
  for (const v of spec.vectors) {
    const rad = v.ang * DEG_TO_RAD;
    const dx = v.mag * Math.cos(rad);
    const dy = v.mag * Math.sin(rad);
    sumX += dx;
    sumY += dy;
    items.push({
      ...v,
      dx,
      dy,
      tipX: v.tailX + dx,
      tipY: v.tailY + dy
    });
  }
  const rMag = Math.hypot(sumX, sumY);
  const rAng = rMag < 1e-6 ? 0 : normDeg(Math.atan2(sumY, sumX) * RAD_TO_DEG);
  return {
    items,
    net: { x: sumX, y: sumY, mag: rMag, ang: rAng },
    isEquilibrium: rMag <= 0.05
  };
}

export function getCustomFitPoints(spec) {
  const m = computeCustomMetrics(spec);
  const pts = [{ x: 0, y: 0 }];
  for (const it of m.items) {
    pts.push({ x: it.tailX, y: it.tailY });
    pts.push({ x: it.tipX, y: it.tipY });
  }
  for (const n of spec.nodes || []) {
    pts.push({ x: n.x, y: n.y });
  }
  if (spec.showResultant) {
    const anchor = spec.nodes?.[0] || { x: 0, y: 0 };
    pts.push({ x: anchor.x + m.net.x, y: anchor.y + m.net.y });
  }
  if (spec.showPolygonOverlay && m.items.length > 1) {
    const anchor = spec.nodes?.[0] || { x: 0, y: 0 };
    let cx = anchor.x;
    let cy = anchor.y;
    for (const it of m.items) {
      cx += it.dx;
      cy += it.dy;
      pts.push({ x: cx, y: cy });
    }
  }
  return pts;
}

export function getCustomHandles(spec) {
  const m = computeCustomMetrics(spec);
  const handles = [];

  for (const n of spec.nodes || []) {
    handles.push({
      id: `node:${n.id}`,
      kind: 'tail',
      customType: 'node',
      nodeId: n.id,
      wx: n.x,
      wy: n.y,
      color: '#0f172a'
    });
  }

  for (const it of m.items) {
    handles.push({
      id: `tip:${it.id}`,
      kind: 'tip',
      customType: 'tip',
      vecId: it.id,
      wx: it.tipX,
      wy: it.tipY,
      color: it.color
    });
    handles.push({
      id: `tail:${it.id}`,
      kind: 'tail',
      customType: 'tail',
      vecId: it.id,
      wx: it.tailX,
      wy: it.tailY,
      color: it.color
    });
  }

  return handles;
}

export function applyCustomDrag(spec, handle, worldPt, { snapToGrid = false, gridUnit = 1 } = {}) {
  const step = snapToGrid ? gridUnit : 0;

  if (handle.customType === 'node') {
    const node = spec.nodes.find((n) => n.id === handle.nodeId);
    if (!node) return;
    const oldX = node.x;
    const oldY = node.y;
    const nx = clampNum(step ? snapValue(worldPt.x, step) : Number(worldPt.x.toFixed(2)), -20, 20, oldX);
    const ny = clampNum(step ? snapValue(worldPt.y, step) : Number(worldPt.y.toFixed(2)), -20, 20, oldY);
    const dx = nx - oldX;
    const dy = ny - oldY;
    node.x = nx;
    node.y = ny;
    // Move any vector tails attached to that node
    for (const v of spec.vectors) {
      if (Math.hypot(v.tailX - oldX, v.tailY - oldY) < 0.15) {
        v.tailX = clampNum(v.tailX + dx, -20, 20, v.tailX);
        v.tailY = clampNum(v.tailY + dy, -20, 20, v.tailY);
      }
    }
    return;
  }

  const vec = spec.vectors.find((v) => v.id === handle.vecId);
  if (!vec) return;

  if (handle.customType === 'tail') {
    let nx = clampNum(step ? snapValue(worldPt.x, step) : Number(worldPt.x.toFixed(2)), -20, 20, vec.tailX);
    let ny = clampNum(step ? snapValue(worldPt.y, step) : Number(worldPt.y.toFixed(2)), -20, 20, vec.tailY);
    // Magnetic snap to nearby node or another vector's tip!
    for (const n of spec.nodes || []) {
      if (Math.hypot(worldPt.x - n.x, worldPt.y - n.y) < 0.45) {
        nx = n.x;
        ny = n.y;
        break;
      }
    }
    vec.tailX = nx;
    vec.tailY = ny;
  } else if (handle.customType === 'tip') {
    let dx = worldPt.x - vec.tailX;
    let dy = worldPt.y - vec.tailY;
    if (step) {
      dx = snapValue(dx, step);
      dy = snapValue(dy, step);
    }
    const mag = Math.min(20, Math.max(0, Number(Math.hypot(dx, dy).toFixed(2))));
    const ang = mag < 1e-6 ? vec.ang : Number(normDeg(Math.atan2(dy, dx) * RAD_TO_DEG).toFixed(1));
    vec.mag = mag;
    vec.ang = ang;
  }
}

export function hitTestCustomVectorShaft(spec, view, pxX, pxY) {
  const m = computeCustomMetrics(spec);
  let best = null;
  let bestDist = 18;
  for (const it of m.items) {
    const p1 = view.worldToPx(it.tailX, it.tailY);
    const p2 = view.worldToPx(it.tipX, it.tipY);
    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const l2 = vx * vx + vy * vy;
    if (l2 < 1) continue;
    const t = Math.max(0, Math.min(1, ((pxX - p1.x) * vx + (pxY - p1.y) * vy) / l2));
    const d = Math.hypot(pxX - (p1.x + t * vx), pxY - (p1.y + t * vy));
    if (d < bestDist) {
      bestDist = d;
      best = it.id;
    }
  }
  return best;
}

function addShaftObs(obstacles, x1, y1, x2, y2, key) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (len < 20) return;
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

export function drawCustomScene(ctx, spec, view, layout, opts = {}) {
  const {
    labeler,
    selectedId = null,
    activeHandleId = null,
    hoveredHandleId = null,
    showLabels = true,
    projector = false,
    bgCanvas = '#ffffff',
    resultantColor = '#dc2626',
    compColor = '#4d7c6f',
    debugLabels = false
  } = opts;

  const m = computeCustomMetrics(spec);
  const fontSize = projector ? 14 : 12;
  const anchor = spec.nodes?.[0] || { x: 0, y: 0 };
  const obstacles = [];
  const vecSpecs = [];

  const pushVec = (vSpec) => {
    const p1 = view.worldToPx(vSpec.x1, vSpec.y1);
    const p2 = view.worldToPx(vSpec.x2, vSpec.y2);
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    if (Math.hypot(dx, dy) < 1) return;
    vecSpecs.push({ ...vSpec, p1, p2, dx, dy });
    if (vSpec.blockLabels !== false) {
      addShaftObs(obstacles, p1.x, p1.y, p2.x, p2.y, vSpec.key || vSpec.shortLabel);
    }
  };

  // Optional Head-to-Tail Polygon ghost chain starting at anchor
  if (spec.showPolygonOverlay && m.items.length > 1) {
    let cx = anchor.x;
    let cy = anchor.y;
    for (let i = 0; i < m.items.length; i++) {
      const it = m.items[i];
      const nextX = cx + it.dx;
      const nextY = cy + it.dy;
      // Only draw ghost if the vector isn't already sitting at (cx, cy)
      if (Math.hypot(it.tailX - cx, it.tailY - cy) > 0.12) {
        pushVec({
          key: `poly-${it.id}`,
          x1: cx,
          y1: cy,
          x2: nextX,
          y2: nextY,
          color: it.color,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.36,
          lineWidth: 2,
          headLength: 7,
          headWidth: 5,
          blockLabels: false
        });
      }
      cx = nextX;
      cy = nextY;
    }
  }

  // Optional dashed components for each custom vector
  if (spec.showComponents) {
    for (const it of m.items) {
      if (Math.abs(it.dx) * view.pxPerUnit > 6) {
        pushVec({
          key: `cx-${it.id}`,
          x1: it.tailX,
          y1: it.tailY,
          x2: it.tipX,
          y2: it.tailY,
          color: compColor,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.6,
          lineWidth: 1.7,
          headLength: 6,
          headWidth: 4,
          blockLabels: false
        });
      }
      if (Math.abs(it.dy) * view.pxPerUnit > 6) {
        pushVec({
          key: `cy-${it.id}`,
          x1: it.tipX,
          y1: it.tailY,
          x2: it.tipX,
          y2: it.tipY,
          color: compColor,
          shortLabel: '',
          showLabel: false,
          dashed: true,
          alpha: 0.6,
          lineWidth: 1.7,
          headLength: 6,
          headWidth: 4,
          blockLabels: false
        });
      }
    }
  }

  // Main custom vectors
  for (const it of m.items) {
    const isSel = selectedId === it.id;
    pushVec({
      key: it.id,
      x1: it.tailX,
      y1: it.tailY,
      x2: it.tipX,
      y2: it.tipY,
      color: it.color,
      shortLabel: it.label,
      fullLabel: `${it.label} = ${formatNumber(it.mag)} @ ${formatNumber(it.ang, 1)}°`,
      lineWidth: isSel ? (projector ? 5 : 4.2) : (projector ? 3.8 : 3.1),
      showLabel: showLabels,
      selected: isSel
    });
  }

  // Net Resultant R from anchor
  if (spec.showResultant && !m.isEquilibrium) {
    pushVec({
      key: 'custom-R',
      x1: anchor.x,
      y1: anchor.y,
      x2: anchor.x + m.net.x,
      y2: anchor.y + m.net.y,
      color: resultantColor,
      shortLabel: 'R',
      fullLabel: `R = ${formatNumber(m.net.mag)} @ ${formatNumber(m.net.ang, 1)}°`,
      lineWidth: projector ? 5 : 4.2,
      headLength: 13,
      headWidth: 9,
      showLabel: showLabels
    });
  }

  // Draw Anchor Nodes
  for (const n of spec.nodes || []) {
    const np = view.worldToPx(n.x, n.y);
    ctx.save();
    ctx.fillStyle = bgCanvas;
    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(np.x, np.y, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.arc(np.x, np.y, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    obstacles.push({ kind: 'circle', cx: np.x, cy: np.y, r: 12, margin: 3, label: `node:${n.label}` });
  }

  if (labeler) {
    labeler.beginFrame({
      bounds: { width: layout.width, height: layout.height, pad: 8 },
      obstacles,
      labelBg: bgCanvas,
      projector,
      debug: debugLabels
    });
  }

  // Selection glow behind selected vector
  for (const v of vecSpecs) {
    if (!v.selected) continue;
    ctx.save();
    ctx.strokeStyle = v.color;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(v.p1.x, v.p1.y);
    ctx.lineTo(v.p2.x, v.p2.y);
    ctx.stroke();
    ctx.restore();
  }

  for (const v of vecSpecs) {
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
      lineWidth: v.lineWidth,
      headLength: v.headLength || 10,
      headWidth: v.headWidth || 7,
      dashed: Boolean(v.dashed),
      alpha: v.alpha ?? 1,
      labeler,
      labelBg: bgCanvas,
      projector,
      fontSize
    });
  }

  // Grab handles
  const handles = getCustomHandles(spec);
  for (const h of handles) {
    if (h.kind !== 'tail') continue;
    const hp = view.worldToPx(h.wx, h.wy);
    drawVectorHandle(ctx, hp.x, hp.y, {
      color: h.color,
      kind: 'tail',
      hovered: hoveredHandleId === h.id,
      active: activeHandleId === h.id
    });
  }
  for (const h of handles) {
    if (h.kind !== 'tip') continue;
    const hp = view.worldToPx(h.wx, h.wy);
    drawVectorHandle(ctx, hp.x, hp.y, {
      color: h.color,
      kind: 'tip',
      hovered: hoveredHandleId === h.id,
      active: activeHandleId === h.id
    });
  }

  if (labeler) {
    labeler.endFrame(ctx);
  }
}

export function getCustomFormulaHTML(spec) {
  const m = computeCustomMetrics(spec);
  if (m.items.length === 0) {
    return `
      <div class="formula-step">
        <div class="formula-step__title">Empty Grid</div>
        <div class="formula-step__eq">Canvas cleared — click <strong>+ Vector</strong> or load a template to build a vector system.</div>
      </div>
    `;
  }
  const sumXTerms = m.items.map((v) => `${v.label}x(${formatSigned(v.dx)})`).join(' + ');
  const sumYTerms = m.items.map((v) => `${v.label}y(${formatSigned(v.dy)})`).join(' + ');
  return `
    <div class="formula-step">
      <div class="formula-step__title">Custom System Component Sum</div>
      <div class="formula-step__eq">
        Rx = ${sumXTerms} = <strong>${formatSigned(m.net.x)}</strong><br>
        Ry = ${sumYTerms} = <strong>${formatSigned(m.net.y)}</strong>
      </div>
    </div>
    <div class="formula-step">
      <div class="formula-step__title">Net Resultant &amp; Equilibrant</div>
      <div class="formula-step__eq">
        |R| = &radic;(Rx&sup2; + Ry&sup2;) = <strong>${formatNumber(m.net.mag)}</strong> &nbsp;|&nbsp; &theta;_R = <strong>${formatNumber(m.net.ang, 1)}°</strong><br>
        Equilibrant (&minus;R) = <strong>${formatNumber(m.net.mag)} @ ${formatNumber(normDeg(m.net.ang + 180), 1)}°</strong>
      </div>
    </div>
  `;
}
