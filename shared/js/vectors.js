/**
 * vectors.js — Shared Canvas 2D physics vector renderer, global scaling,
 * smart collision-free label placement, leader lines, hover expansion, & debug checks.
 *
 * Semantic color convention across all simulations:
 *   weight       -> Red    (--vec-weight)
 *   tension      -> Blue   (--vec-tension)
 *   velocity     -> Green  (--vec-velocity)
 *   acceleration -> Orange (--vec-accel)
 *   netForce     -> Violet (--vec-netforce)
 *
 * API:
 *   getVectorColors(rootEl)
 *   scaleVectorLength(magnitude, scalePxPerUnit, minPx, maxPx)
 *   isDebugLabels()
 *   createVectorLabeler(name) -> { beginFrame, setPointer, clearPointer, isHovered, queueLabel, endFrame }
 *   drawVector(ctx, opts)
 */

const DEFAULT_VECTOR_COLORS = {
  weight: '#dc2626',
  tension: '#2563eb',
  velocity: '#16a34a',
  acceleration: '#ea580c',
  netForce: '#7c3aed'
};

export function getVectorColors(rootEl = document.documentElement) {
  if (typeof getComputedStyle !== 'function' || !rootEl) {
    return { ...DEFAULT_VECTOR_COLORS };
  }
  const styles = getComputedStyle(rootEl);
  return {
    weight: styles.getPropertyValue('--vec-weight').trim() || DEFAULT_VECTOR_COLORS.weight,
    tension: styles.getPropertyValue('--vec-tension').trim() || DEFAULT_VECTOR_COLORS.tension,
    velocity: styles.getPropertyValue('--vec-velocity').trim() || DEFAULT_VECTOR_COLORS.velocity,
    acceleration: styles.getPropertyValue('--vec-accel').trim() || DEFAULT_VECTOR_COLORS.acceleration,
    netForce: styles.getPropertyValue('--vec-netforce').trim() || DEFAULT_VECTOR_COLORS.netForce
  };
}

/**
 * Scales a physical magnitude into pixel length using a single global scale with [minPx, maxPx] bounds.
 * Returns 0 if magnitude is effectively zero.
 */
export function scaleVectorLength(magnitude, pxPerUnit, minPx = 18, maxPx = 115) {
  const abs = Math.abs(magnitude);
  if (!Number.isFinite(abs) || abs < 1e-6) return 0;
  const raw = abs * pxPerUnit;
  if (raw < minPx) return minPx;
  if (raw > maxPx) return maxPx;
  return raw;
}

const DEBUG_LABELS_ON_LOAD = (() => {
  if (typeof window === 'undefined' || typeof window.location === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('debug') === 'labels';
  } catch {
    return false;
  }
})();

export function isDebugLabels() {
  if (DEBUG_LABELS_ON_LOAD) return true;
  if (typeof window === 'undefined' || typeof window.location === 'undefined') return false;
  try {
    return new URLSearchParams(window.location.search).get('debug') === 'labels';
  } catch {
    return false;
  }
}

function drawRoundedRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.arcTo(x + w, y, x + w, y + radius, radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.arcTo(x + w, y + h, x + w - radius, y + h, radius);
  ctx.lineTo(x + radius, y + h);
  ctx.arcTo(x, y + h, x, y + h - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

function rectsIntersect(ax, ay, aw, ah, bx, by, bw, bh, margin = 3) {
  return (
    ax < bx + bw + margin &&
    ax + aw + margin > bx &&
    ay < by + bh + margin &&
    ay + ah + margin > by
  );
}

function rectIntersectsCircle(rx, ry, rw, rh, cx, cy, r, margin = 3) {
  const nearX = Math.max(rx, Math.min(cx, rx + rw));
  const nearY = Math.max(ry, Math.min(cy, ry + rh));
  const dx = cx - nearX;
  const dy = cy - nearY;
  const lim = r + margin;
  return dx * dx + dy * dy < lim * lim;
}

/**
 * Separating Axis Theorem (SAT) test between an axis-aligned rectangle (rx, ry, rw, rh)
 * and an oriented rectangle centered at (cx, cy) with size (w, h) rotated by `angleRad`.
 */
function rectIntersectsOBB(rx, ry, rw, rh, obb, margin = 4) {
  const rcx = rx + rw * 0.5;
  const rcy = ry + rh * 0.5;
  const rHalfW = rw * 0.5 + margin;
  const rHalfH = rh * 0.5 + margin;

  const cos = Math.cos(obb.angleRad || 0);
  const sin = Math.sin(obb.angleRad || 0);
  const oHalfW = obb.w * 0.5;
  const oHalfH = obb.h * 0.5;

  const dx = rcx - obb.cx;
  const dy = rcy - obb.cy;

  // Test 4 axes: (1,0), (0,1), OBB-local X (cos, sin), OBB-local Y (-sin, cos)
  const axes = [
    [1, 0],
    [0, 1],
    [cos, sin],
    [-sin, cos]
  ];

  for (let i = 0; i < 4; i++) {
    const ax = axes[i][0];
    const ay = axes[i][1];
    const centerDist = Math.abs(dx * ax + dy * ay);
    const projR = rHalfW * Math.abs(ax) + rHalfH * Math.abs(ay);
    const projO =
      oHalfW * Math.abs(cos * ax + sin * ay) +
      oHalfH * Math.abs(-sin * ax + cos * ay);
    if (centerDist >= projR + projO) {
      return false; // Separated on this axis
    }
  }
  return true;
}

function rectHitsObstacle(rx, ry, rw, rh, obs) {
  if (!obs) return false;
  if (obs.kind === 'circle') {
    return rectIntersectsCircle(rx, ry, rw, rh, obs.cx, obs.cy, obs.r, obs.margin ?? 4);
  }
  if (obs.kind === 'obb') {
    return rectIntersectsOBB(rx, ry, rw, rh, obs, obs.margin ?? 5);
  }
  const m = obs.margin ?? 4;
  return rectsIntersect(rx, ry, rw, rh, obs.x, obs.y, obs.w, obs.h, m);
}

function distPointToSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distPointToRect(px, py, rx, ry, rw, rh) {
  const nx = Math.max(rx, Math.min(px, rx + rw));
  const ny = Math.max(ry, Math.min(py, ry + rh));
  return { nx, ny, dist: Math.hypot(px - nx, py - ny) };
}

function solidDefaultBg() {
  if (typeof document !== 'undefined') {
    const root = document.documentElement;
    if (root.getAttribute('data-projector') === 'true') return '#070d1c';
    if (root.getAttribute('data-theme') === 'dark') return '#0f172a';
  }
  return '#ffffff';
}

function drawPill(ctx, lx, ly, boxW, boxH, text, color, labelBg, fontSize, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = `600 ${fontSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const padX = 5;

  ctx.fillStyle = labelBg;
  drawRoundedRectPath(ctx, lx, ly, boxW, boxH, 4);
  ctx.fill();

  ctx.strokeStyle = color;
  ctx.lineWidth = 1.1;
  ctx.stroke();

  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, lx + padX, ly + boxH * 0.5 + 0.5);
  ctx.restore();
}

/**
 * Creates a batched frame label placer that:
 *   - Avoids overlaps with obstacles (blocks, pulleys, cannon) and other labels
 *   - Draws thin leader lines when a label shifts away from its arrow tip
 *   - Smoothly lerps positions across frames (never lerping into an overlap)
 *   - Expands short labels to full values on pointer hover/tap or projector mode
 *   - Supports ?debug=labels overlap visualization & diagnostics
 */
export function createVectorLabeler(name = 'main') {
  const queue = [];
  const smoothed = new Map();
  let frameOpts = {
    bounds: { width: 600, height: 400, pad: 6 },
    obstacles: [],
    labelBg: '',
    projector: false,
    debug: false
  };
  let pointer = null; // { x, y }
  let prevHitTargets = []; // [{ key, x1, y1, x2, y2, pill }]
  let hoveredKey = null;

  function updateHoveredKey() {
    if (!pointer) {
      hoveredKey = null;
      return;
    }
    let best = null;
    let bestDist = 24;
    for (const item of prevHitTargets) {
      if (item.pill) {
        const dPill = distPointToRect(pointer.x, pointer.y, item.pill.x, item.pill.y, item.pill.w, item.pill.h).dist;
        if (dPill < 10) {
          best = item.key;
          break;
        }
      }
      const dSeg = distPointToSeg(pointer.x, pointer.y, item.x1, item.y1, item.x2, item.y2);
      if (dSeg < bestDist) {
        bestDist = dSeg;
        best = item.key;
      }
    }
    hoveredKey = best;
  }

  function setPointer(x, y) {
    const prevKey = hoveredKey;
    pointer = { x, y };
    updateHoveredKey();
    return prevKey !== hoveredKey;
  }

  function clearPointer() {
    const had = Boolean(pointer || hoveredKey);
    pointer = null;
    hoveredKey = null;
    return had;
  }

  function isHovered(key) {
    return Boolean(key && hoveredKey === key);
  }

  function beginFrame(opts = {}) {
    queue.length = 0;
    frameOpts = {
      bounds: opts.bounds || { width: 600, height: 400, pad: 6 },
      obstacles: opts.obstacles || [],
      labelBg: opts.labelBg || solidDefaultBg(),
      projector: Boolean(opts.projector),
      debug: opts.debug !== undefined ? Boolean(opts.debug) : isDebugLabels()
    };
  }

  function queueLabel(entry) {
    if (!entry.text) return;
    queue.push(entry);
  }

  function endFrame(ctx) {
    const { bounds, obstacles, labelBg, debug } = frameOpts;
    const pad = bounds.pad ?? 6;
    const minX = pad;
    const minY = pad;
    const maxW = bounds.width;
    const maxH = bounds.height;

    const placedRects = [];
    const nextHitTargets = [];

    const isFree = (rx, ry, rw, rh) => {
      if (rx < minX || ry < minY || rx + rw > maxW - pad || ry + rh > maxH - pad) {
        return false;
      }
      for (let i = 0; i < obstacles.length; i++) {
        if (rectHitsObstacle(rx, ry, rw, rh, obstacles[i])) return false;
      }
      for (let i = 0; i < placedRects.length; i++) {
        const p = placedRects[i];
        if (rectsIntersect(rx, ry, rw, rh, p.x, p.y, p.w, p.h, 4)) return false;
      }
      return true;
    };

    const penaltyFor = (rx, ry, rw, rh, tipX, tipY) => {
      let score = 0;
      const cx = Math.max(minX, Math.min(maxW - pad - rw, rx));
      const cy = Math.max(minY, Math.min(maxH - pad - rh, ry));
      if (cx !== rx || cy !== ry) score += 10000;
      for (let i = 0; i < obstacles.length; i++) {
        if (rectHitsObstacle(cx, cy, rw, rh, obstacles[i])) score += 2000;
      }
      for (let i = 0; i < placedRects.length; i++) {
        const p = placedRects[i];
        if (rectsIntersect(cx, cy, rw, rh, p.x, p.y, p.w, p.h, 3)) score += 1500;
      }
      const n = distPointToRect(tipX, tipY, cx, cy, rw, rh);
      return score + n.dist * 0.5;
    };

    for (let qIdx = 0; qIdx < queue.length; qIdx++) {
      const item = queue[qIdx];
      const { key, origX, origY, tipX, tipY, ux, uy, color, text, fontSize, alpha, labelSide } = item;

      ctx.save();
      ctx.font = `600 ${fontSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      const tw = ctx.measureText(text).width;
      ctx.restore();

      const padX = 5;
      const padY = 3;
      const boxW = Math.ceil(tw + padX * 2);
      const boxH = Math.ceil(fontSize + padY * 2);

      // Build ordered candidate positions around arrow tip -> sideways -> expanded rings
      const candidates = [];
      const baseGapX = boxW * 0.5 + 10;
      const baseGapY = boxH * 0.5 + 10;

      const pushCentered = (cx, cy) => {
        const lx = Math.max(minX, Math.min(maxW - pad - boxW, cx - boxW * 0.5));
        const ly = Math.max(minY, Math.min(maxH - pad - boxH, cy - boxH * 0.5));
        candidates.push([lx, ly]);
      };

      // Optional preferred side if arrow aligns cleanly
      if (labelSide === 'left') pushCentered(tipX - baseGapX, tipY);
      else if (labelSide === 'right') pushCentered(tipX + baseGapX, tipY);
      else if (labelSide === 'top') pushCentered(tipX, tipY - baseGapY);
      else if (labelSide === 'bottom') pushCentered(tipX, tipY + baseGapY);

      // 0: Directly outward beyond the arrow tip
      pushCentered(tipX + ux * baseGapX, tipY + uy * baseGapY);

      // 1..2: Slight fans around tip direction
      const baseAng = Math.atan2(uy, ux);
      for (const deg of [32, -32, 65, -65]) {
        const a = baseAng + (deg * Math.PI) / 180;
        pushCentered(tipX + Math.cos(a) * (baseGapX + 4), tipY + Math.sin(a) * (baseGapY + 4));
      }

      // 3..4: Sideways perpendicular at tip & mid-shaft
      const px = -uy;
      const py = ux;
      pushCentered(tipX + px * baseGapX, tipY + py * baseGapY);
      pushCentered(tipX - px * baseGapX, tipY - py * baseGapY);
      const midX = (origX + tipX) * 0.5;
      const midY = (origY + tipY) * 0.5;
      pushCentered(midX + px * (boxW * 0.5 + 12), midY + py * (boxH * 0.5 + 10));
      pushCentered(midX - px * (boxW * 0.5 + 12), midY - py * (boxH * 0.5 + 10));

      // Expanded rings if immediate spots are crowded
      for (const mul of [1.65, 2.45, 3.4, 4.5, 5.8]) {
        for (let k = 0; k < 8; k++) {
          const a = baseAng + (k * Math.PI) / 4;
          pushCentered(
            tipX + Math.cos(a) * (baseGapX * mul + 4),
            tipY + Math.sin(a) * (baseGapY * mul + 4)
          );
        }
      }

      let chosen = null;
      for (let i = 0; i < candidates.length; i++) {
        const [cx, cy] = candidates[i];
        if (isFree(cx, cy, boxW, boxH)) {
          chosen = [cx, cy];
          break;
        }
      }
      if (!chosen) {
        let bestScore = Infinity;
        for (let i = 0; i < candidates.length; i++) {
          const [cx, cy] = candidates[i];
          const sc = penaltyFor(cx, cy, boxW, boxH, tipX, tipY);
          if (sc < bestScore) {
            bestScore = sc;
            chosen = [cx, cy];
          }
        }
      }

      let [lx, ly] = chosen || [minX, minY];

      // Smooth lerp movement across frames (only if lerped spot remains collision-free)
      if (key) {
        const prev = smoothed.get(key);
        if (prev && Math.hypot(lx - prev.lx, ly - prev.ly) < 110) {
          const tx = Math.max(minX, Math.min(maxW - pad - boxW, prev.lx + (lx - prev.lx) * 0.32));
          const ty = Math.max(minY, Math.min(maxH - pad - boxH, prev.ly + (ly - prev.ly) * 0.32));
          if (isFree(tx, ty, boxW, boxH)) {
            lx = tx;
            ly = ty;
          }
        }
        smoothed.set(key, { lx, ly });
      }

      // Draw thin leader line if pill shifted away from the arrow tip
      const nearest = distPointToRect(tipX, tipY, lx, ly, boxW, boxH);
      if (nearest.dist > 14) {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.65 * (alpha ?? 1);
        ctx.lineWidth = 1.1;
        ctx.setLineDash([3, 2]);
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.lineTo(nearest.nx, nearest.ny);
        ctx.stroke();
        ctx.restore();
      }

      drawPill(ctx, lx, ly, boxW, boxH, text, color, labelBg, fontSize, alpha ?? 1);

      const pillRect = { key: key || text, text, x: lx, y: ly, w: boxW, h: boxH, tipX, tipY };
      placedRects.push(pillRect);
      nextHitTargets.push({ key: key || text, x1: origX, y1: origY, x2: tipX, y2: tipY, pill: pillRect });
    }

    prevHitTargets = nextHitTargets;

    // Debug overlap check & visual boxes when ?debug=labels is set
    if (debug || isDebugLabels()) {
      const overlaps = [];
      const edgeClips = [];
      for (let i = 0; i < placedRects.length; i++) {
        const a = placedRects[i];
        if (a.x < minX - 1 || a.y < minY - 1 || a.x + a.w > maxW - pad + 1 || a.y + a.h > maxH - pad + 1) {
          edgeClips.push({ label: a.key, x: a.x, y: a.y, w: a.w, h: a.h });
        }
        for (let j = i + 1; j < placedRects.length; j++) {
          const b = placedRects[j];
          if (rectsIntersect(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h, 0)) {
            overlaps.push({ type: 'label-label', a: a.key, b: b.key });
          }
        }
        for (let k = 0; k < obstacles.length; k++) {
          const ob = obstacles[k];
          const obCopy = { ...ob, margin: 0 };
          if (rectHitsObstacle(a.x, a.y, a.w, a.h, obCopy)) {
            overlaps.push({ type: 'label-obstacle', label: a.key, obstacle: ob.label || k });
          }
        }
      }

      if (overlaps.length > 0 || edgeClips.length > 0) {
        console.warn(`[debug=labels:${name}] Overlaps/clips detected:`, { overlaps, edgeClips });
      }

      if (debug) {
        ctx.save();
        ctx.strokeStyle = '#db2777';
        ctx.lineWidth = 1.2;
        for (const r of placedRects) {
          ctx.strokeRect(r.x, r.y, r.w, r.h);
        }
        ctx.strokeStyle = '#0284c7';
        ctx.setLineDash([4, 3]);
        for (const ob of obstacles) {
          if (ob.kind === 'circle') {
            ctx.beginPath();
            ctx.arc(ob.cx, ob.cy, ob.r, 0, Math.PI * 2);
            ctx.stroke();
          } else if (ob.kind === 'obb') {
            ctx.save();
            ctx.translate(ob.cx, ob.cy);
            ctx.rotate(ob.angleRad || 0);
            ctx.strokeRect(-ob.w * 0.5, -ob.h * 0.5, ob.w, ob.h);
            ctx.restore();
          } else {
            ctx.strokeRect(ob.x, ob.y, ob.w, ob.h);
          }
        }
        ctx.restore();
      }

      if (typeof window !== 'undefined') {
        window.__labelDebugReports = window.__labelDebugReports || {};
        const report = { name, labelCount: placedRects.length, overlaps, edgeClips, boxes: placedRects };
        window.__labelDebugReports[name] = report;
        window.__labelDebugReport = report;
      }
    }
  }

  return {
    beginFrame,
    queueLabel,
    endFrame,
    setPointer,
    clearPointer,
    isHovered
  };
}

/**
 * Draws a vector arrow and either queues its collision-free label onto `opts.labeler`
 * or draws the label pill directly outward from the tip when called standalone.
 */
export function drawVector(ctx, opts) {
  const {
    x,
    y,
    dx,
    dy,
    color,
    label = '',
    shortLabel = '',
    fullLabel = '',
    labelKey = '',
    showLabel = true,
    forceFullLabel = false,
    lineWidth = 3,
    headLength = 10,
    headWidth = 7,
    labelSide = '',
    bounds = null,
    labelBg = '',
    labeler = null,
    projector = false,
    alpha = 1,
    dashed = false,
    fontSize = 12
  } = opts;

  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < 1) return;

  const ux = dx / len;
  const uy = dy / len;
  const tipX = x + dx;
  const tipY = y + dy;
  const effectiveHead = Math.min(headLength, len * 0.45);
  const shaftEndX = tipX - ux * effectiveHead;
  const shaftEndY = tipY - uy * effectiveHead;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (dashed) ctx.setLineDash([5, 4]);
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();
  if (dashed) ctx.setLineDash([]);

  const perpX = -uy;
  const perpY = ux;
  const halfW = headWidth * 0.5;
  ctx.beginPath();
  ctx.moveTo(tipX, tipY);
  ctx.lineTo(shaftEndX + perpX * halfW, shaftEndY + perpY * halfW);
  ctx.lineTo(shaftEndX - perpX * halfW, shaftEndY - perpY * halfW);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.arc(x, y, Math.max(2.3, lineWidth * 0.8), 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  if (!showLabel) return;
  const key = labelKey || shortLabel || label;
  const hovered = Boolean(labeler && key && labeler.isHovered(key));
  const useFull = Boolean(forceFullLabel || projector || hovered);
  const displayText = useFull
    ? (fullLabel || label || shortLabel)
    : (shortLabel || label || fullLabel);
  if (!displayText) return;

  const resolvedBg = labelBg || solidDefaultBg();

  if (labeler) {
    labeler.queueLabel({
      key,
      origX: x,
      origY: y,
      tipX,
      tipY,
      ux,
      uy,
      color,
      text: displayText,
      fontSize,
      alpha,
      labelSide
    });
    return;
  }

  // Standalone fallback: place cleanly outward beyond arrow tip inside bounds
  ctx.save();
  ctx.font = `600 ${fontSize}px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
  const boxW = Math.ceil(ctx.measureText(displayText).width + 10);
  const boxH = Math.ceil(fontSize + 6);
  ctx.restore();

  let lx = tipX + ux * (boxW * 0.5 + 8) - boxW * 0.5;
  let ly = tipY + uy * (boxH * 0.5 + 8) - boxH * 0.5;
  if (bounds) {
    const pad = bounds.pad ?? 6;
    lx = Math.max(pad, Math.min(bounds.width - boxW - pad, lx));
    ly = Math.max(pad, Math.min(bounds.height - boxH - pad, ly));
  }
  drawPill(ctx, lx, ly, boxW, boxH, displayText, color, resolvedBg, fontSize, alpha);
}
