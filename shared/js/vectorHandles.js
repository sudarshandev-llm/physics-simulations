/**
 * vectorHandles.js — Reusable 2D Cartesian coordinate grid, auto-fit zoom/pan,
 * and touch/mouse draggable vector tip & tail handle controller (>= 44px touch targets).
 *
 * API:
 *   createGridViewport({ basePxPerUnit, minPxPerUnit, maxPxPerUnit })
 *   drawCoordinateGrid(ctx, view, opts)
 *   drawVectorHandle(ctx, px, py, opts)
 *   createVectorHandleController({ canvas, view, labeler, getHandles, onDragStart, onDrag, onDragEnd, onViewChange })
 */

export function snapValue(val, step) {
  if (!Number.isFinite(step) || step <= 0) return val;
  return Math.round(val / step) * step;
}

export function createGridViewport({
  basePxPerUnit = 26,
  minPxPerUnit = 6,
  maxPxPerUnit = 140
} = {}) {
  const view = {
    cssW: 600,
    cssH: 420,
    dpr: 1,
    centerX: 0,
    centerY: 0,
    pxPerUnit: basePxPerUnit,
    minPxPerUnit,
    maxPxPerUnit,
    autoFit: true,

    setSize(cssW, cssH, dpr = 1) {
      this.cssW = Math.max(10, cssW);
      this.cssH = Math.max(10, cssH);
      this.dpr = dpr || 1;
    },

    worldToPx(wx, wy) {
      return {
        x: this.cssW * 0.5 + (wx - this.centerX) * this.pxPerUnit,
        y: this.cssH * 0.5 - (wy - this.centerY) * this.pxPerUnit
      };
    },

    pxToWorld(px, py) {
      return {
        x: this.centerX + (px - this.cssW * 0.5) / this.pxPerUnit,
        y: this.centerY - (py - this.cssH * 0.5) / this.pxPerUnit
      };
    },

    fitPoints(points, padPx = 56) {
      if (!points || points.length === 0) {
        this.centerX = 0;
        this.centerY = 0;
        this.pxPerUnit = basePxPerUnit;
        return;
      }
      let minX = 0;
      let maxX = 0;
      let minY = 0;
      let maxY = 0;
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (!p) continue;
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const spanX = Math.max(4, maxX - minX);
      const spanY = Math.max(4, maxY - minY);
      const availW = Math.max(80, this.cssW - padPx * 2);
      const availH = Math.max(80, this.cssH - padPx * 2);
      const fitScale = Math.min(availW / spanX, availH / spanY);
      this.pxPerUnit = Math.max(this.minPxPerUnit, Math.min(this.maxPxPerUnit, fitScale));
      this.centerX = (minX + maxX) * 0.5;
      this.centerY = (minY + maxY) * 0.5;
    },

    zoomAt(factor, anchorPxX, anchorPxY) {
      const before = this.pxToWorld(anchorPxX, anchorPxY);
      const next = Math.max(this.minPxPerUnit, Math.min(this.maxPxPerUnit, this.pxPerUnit * factor));
      this.pxPerUnit = next;
      const after = this.pxToWorld(anchorPxX, anchorPxY);
      this.centerX += before.x - after.x;
      this.centerY += before.y - after.y;
      this.autoFit = false;
    },

    panByPx(dxPx, dyPx) {
      this.centerX -= dxPx / this.pxPerUnit;
      this.centerY += dyPx / this.pxPerUnit;
      this.autoFit = false;
    }
  };

  return view;
}

/**
 * Draws a crisp Cartesian grid, axes, tick numbers, and optional rotated axes (phiDeg).
 */
export function drawCoordinateGrid(ctx, view, opts = {}) {
  const {
    gridUnit = 1,
    gridColor = 'rgba(15, 23, 42, 0.08)',
    subGridColor = 'rgba(15, 23, 42, 0.04)',
    axisColor = '#64748b',
    labelColor = '#64748b',
    rotatedAxisDeg = 0,
    showRotatedAxes = false,
    rotatedAxisColor = '#0d9488',
    projector = false
  } = opts;

  const { cssW, cssH, pxPerUnit } = view;
  const topLeft = view.pxToWorld(0, 0);
  const botRight = view.pxToWorld(cssW, cssH);

  let step = Math.max(0.25, gridUnit);
  // Prevent ultra-dense grid lines when zoomed far out
  while (step * pxPerUnit < 18) {
    step *= 2;
  }

  const startX = Math.floor(topLeft.x / step) * step;
  const endX = Math.ceil(botRight.x / step) * step;
  const startY = Math.floor(botRight.y / step) * step;
  const endY = Math.ceil(topLeft.y / step) * step;

  ctx.save();

  // Optional half-step subgrid when plenty of pixel room
  if (step * pxPerUnit >= 44) {
    const sub = step * 0.5;
    ctx.strokeStyle = subGridColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = Math.floor(topLeft.x / sub) * sub; x <= endX + 1e-6; x += sub) {
      const px = view.worldToPx(x, 0).x;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, cssH);
    }
    for (let y = Math.floor(botRight.y / sub) * sub; y <= endY + 1e-6; y += sub) {
      const py = view.worldToPx(0, y).y;
      ctx.moveTo(0, py);
      ctx.lineTo(cssW, py);
    }
    ctx.stroke();
  }

  // Major gridlines
  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = startX; x <= endX + 1e-6; x += step) {
    const px = view.worldToPx(x, 0).x;
    ctx.moveTo(px, 0);
    ctx.lineTo(px, cssH);
  }
  for (let y = startY; y <= endY + 1e-6; y += step) {
    const py = view.worldToPx(0, y).y;
    ctx.moveTo(0, py);
    ctx.lineTo(cssW, py);
  }
  ctx.stroke();

  // Primary X / Y axes
  const originPx = view.worldToPx(0, 0);
  ctx.strokeStyle = axisColor;
  ctx.lineWidth = projector ? 2 : 1.5;
  ctx.beginPath();
  if (originPx.y >= -20 && originPx.y <= cssH + 20) {
    ctx.moveTo(0, originPx.y);
    ctx.lineTo(cssW, originPx.y);
  }
  if (originPx.x >= -20 && originPx.x <= cssW + 20) {
    ctx.moveTo(originPx.x, 0);
    ctx.lineTo(originPx.x, cssH);
  }
  ctx.stroke();

  // Tick labels (skip crowded ticks)
  let labelEvery = 1;
  while (step * labelEvery * pxPerUnit < (projector ? 46 : 34)) {
    labelEvery *= 2;
  }

  const fontSize = projector ? 12 : 10.5;
  ctx.font = `600 ${fontSize}px ui-monospace, SFMono-Regular, Menlo, monospace`;
  ctx.fillStyle = labelColor;

  const axisYClamped = Math.max(14, Math.min(cssH - 18, originPx.y));
  const axisXClamped = Math.max(24, Math.min(cssW - 14, originPx.x));

  // X ticks
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  for (let x = startX; x <= endX + 1e-6; x += step) {
    const idx = Math.round(x / step);
    if (idx === 0 || idx % labelEvery !== 0) continue;
    const px = view.worldToPx(x, 0).x;
    if (px < 18 || px > cssW - 18) continue;
    const txt = Number.isInteger(x) ? String(x) : Number(x.toFixed(2)).toString();
    ctx.fillText(txt, px, axisYClamped + 4);
  }

  // Y ticks
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let y = startY; y <= endY + 1e-6; y += step) {
    const idx = Math.round(y / step);
    if (idx === 0 || idx % labelEvery !== 0) continue;
    const py = view.worldToPx(0, y).y;
    if (py < 14 || py > cssH - 14) continue;
    const txt = Number.isInteger(y) ? String(y) : Number(y.toFixed(2)).toString();
    ctx.fillText(txt, axisXClamped - 5, py);
  }

  // Axis end captions (+x, +y)
  ctx.font = `700 ${projector ? 13 : 11}px Inter, sans-serif`;
  ctx.fillStyle = axisColor;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'bottom';
  ctx.fillText('+x', cssW - 8, axisYClamped - 4);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.fillText('+y', axisXClamped + 6, 8);

  // Optional Rotated Coordinate Axes (Resolution Mode)
  if (showRotatedAxes && Math.abs(rotatedAxisDeg) > 0.05) {
    const phi = (rotatedAxisDeg * Math.PI) / 180;
    const diag = Math.hypot(cssW, cssH) * 1.1;
    // World +x' is (cos phi, sin phi), which in canvas px is (cos phi, -sin phi)
    const uxPx = Math.cos(phi);
    const uyPx = -Math.sin(phi);
    const vxPx = -Math.sin(phi);
    const vyPx = -Math.cos(phi);

    ctx.save();
    ctx.strokeStyle = rotatedAxisColor;
    ctx.lineWidth = projector ? 2.2 : 1.7;
    ctx.setLineDash([7, 5]);
    ctx.beginPath();
    ctx.moveTo(originPx.x - uxPx * diag, originPx.y - uyPx * diag);
    ctx.lineTo(originPx.x + uxPx * diag, originPx.y + uyPx * diag);
    ctx.moveTo(originPx.x - vxPx * diag, originPx.y - vyPx * diag);
    ctx.lineTo(originPx.x + vxPx * diag, originPx.y + vyPx * diag);
    ctx.stroke();
    ctx.setLineDash([]);

    // Rotation arc phi from +x to +x'
    const arcR = Math.min(54, Math.max(30, pxPerUnit * 1.35));
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(originPx.x, originPx.y, arcR, 0, -phi, phi > 0);
    ctx.stroke();

    const midPhi = phi * 0.5;
    const lblX = originPx.x + Math.cos(midPhi) * (arcR + 15);
    const lblY = originPx.y - Math.sin(midPhi) * (arcR + 15);
    ctx.fillStyle = rotatedAxisColor;
    ctx.font = `700 ${projector ? 13 : 11}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`φ=${rotatedAxisDeg.toFixed(0)}°`, lblX, lblY);

    // Axis labels x', y' near screen edge
    const edgeDist = Math.min(cssW, cssH) * 0.36;
    ctx.fillText("+x'", originPx.x + uxPx * edgeDist + 10, originPx.y + uyPx * edgeDist);
    ctx.fillText("+y'", originPx.x + vxPx * edgeDist + 10, originPx.y + vyPx * edgeDist);
    ctx.restore();
  }

  ctx.restore();
}

/**
 * Draws a clear grab handle at a vector tip (or tail) with visual hover/active feedback.
 */
export function drawVectorHandle(ctx, px, py, {
  color = '#2563eb',
  kind = 'tip',
  hovered = false,
  active = false,
  radius = 9
} = {}) {
  ctx.save();
  const r = kind === 'tail' ? Math.max(6, radius - 2.5) : radius;
  const ringR = active ? r + 6 : hovered ? r + 4 : r + 1.5;

  // Soft outer halo so handle is clearly visible and invites dragging
  ctx.fillStyle = color;
  ctx.globalAlpha = active ? 0.28 : hovered ? 0.22 : 0.14;
  ctx.beginPath();
  ctx.arc(px, py, ringR, 0, Math.PI * 2);
  ctx.fill();

  // Crisp handle ring
  ctx.globalAlpha = active ? 1 : hovered ? 0.95 : 0.82;
  ctx.strokeStyle = color;
  ctx.lineWidth = active ? 2.4 : 1.8;
  ctx.beginPath();
  ctx.arc(px, py, r, 0, Math.PI * 2);
  ctx.stroke();

  if (kind === 'tail') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(px, py, Math.max(2.5, r - 3), 0, Math.PI * 2);
    ctx.fill();
  } else {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(px, py, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Attaches mouse + touch dragging for vector tips & tails, wheel zoom,
 * 2-finger pinch-to-zoom / pan, and background panning.
 * Guarantees minimum 44px touch targets (hitRadius >= 22px).
 */
export function createVectorHandleController({
  canvas,
  view,
  labeler = null,
  getHandles,
  onDragStart,
  onDrag,
  onDragEnd,
  onBackgroundTap,
  onPinch,
  onViewChange
}) {
  const pointers = new Map();
  let dragState = null; // { mode: 'handle'|'pan', handle, offsetX, offsetY, lastPxX, lastPxY }
  let pinchState = null; // { dist, midX, midY }
  let hoveredId = null;

  function getCanvasPos(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top
    };
  }

  function findHitHandle(px, py) {
    const handles = getHandles ? getHandles() : [];
    let best = null;
    let bestScore = Infinity;

    for (let i = 0; i < handles.length; i++) {
      const h = handles[i];
      if (!h) continue;
      const hp = view.worldToPx(h.wx, h.wy);
      const dist = Math.hypot(px - hp.x, py - hp.y);
      const hitR = Math.max(22, h.hitRadius || 24); // >= 44px touch diameter
      if (dist <= hitR) {
        // Prefer tip handles over tail handles when overlapping closely
        const priorityBias = h.kind === 'tail' ? 6 : 0;
        const score = dist + priorityBias;
        if (score < bestScore) {
          bestScore = score;
          best = h;
        }
      }
    }
    return best;
  }

  function updateCursor() {
    if (dragState) {
      canvas.style.cursor = 'grabbing';
    } else if (hoveredId) {
      canvas.style.cursor = 'grab';
    } else {
      canvas.style.cursor = 'default';
    }
  }

  function onPointerDown(e) {
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const pos = getCanvasPos(e.clientX, e.clientY);
    pointers.set(e.pointerId, pos);

    if (canvas.setPointerCapture) {
      try { canvas.setPointerCapture(e.pointerId); } catch {}
    }

    if (pointers.size === 2) {
      // Begin 2-finger pinch-zoom / pan
      dragState = null;
      const pts = Array.from(pointers.values());
      const dist = Math.max(8, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      pinchState = {
        dist,
        midX: (pts[0].x + pts[1].x) * 0.5,
        midY: (pts[0].y + pts[1].y) * 0.5
      };
      if (onViewChange) onViewChange();
      return;
    }

    if (pointers.size === 1) {
      const hit = findHitHandle(pos.x, pos.y);
      if (hit) {
        const hp = view.worldToPx(hit.wx, hit.wy);
        dragState = {
          mode: 'handle',
          handle: hit,
          offsetPxX: pos.x - hp.x,
          offsetPxY: pos.y - hp.y
        };
        hoveredId = hit.id;
        updateCursor();
        if (onDragStart) onDragStart(hit);
      } else {
        dragState = {
          mode: 'pan',
          startPxX: pos.x,
          startPxY: pos.y,
          lastPxX: pos.x,
          lastPxY: pos.y,
          moved: false
        };
        updateCursor();
      }
      if (labeler) labeler.setPointer(pos.x, pos.y);
    }
  }

  function onPointerMove(e) {
    const pos = getCanvasPos(e.clientX, e.clientY);
    if (pointers.has(e.pointerId)) {
      pointers.set(e.pointerId, pos);
    }

    if (pointers.size === 2 && pinchState) {
      const pts = Array.from(pointers.values());
      const nextDist = Math.max(8, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const nextMidX = (pts[0].x + pts[1].x) * 0.5;
      const nextMidY = (pts[0].y + pts[1].y) * 0.5;

      const factor = nextDist / pinchState.dist;
      const handled = onPinch ? onPinch({ factor, midX: nextMidX, midY: nextMidY }) === true : false;
      if (!handled) {
        view.zoomAt(factor, nextMidX, nextMidY);
        view.panByPx(nextMidX - pinchState.midX, nextMidY - pinchState.midY);
      }

      pinchState.dist = nextDist;
      pinchState.midX = nextMidX;
      pinchState.midY = nextMidY;
      if (onViewChange) onViewChange();
      return;
    }

    if (dragState && pointers.size === 1) {
      if (dragState.mode === 'handle') {
        const targetPxX = pos.x - dragState.offsetPxX;
        const targetPxY = pos.y - dragState.offsetPxY;
        const worldPt = view.pxToWorld(targetPxX, targetPxY);
        if (onDrag) onDrag(dragState.handle, worldPt, e);
      } else if (dragState.mode === 'pan') {
        const dx = pos.x - dragState.lastPxX;
        const dy = pos.y - dragState.lastPxY;
        if (Math.hypot(pos.x - dragState.startPxX, pos.y - dragState.startPxY) > 4) {
          dragState.moved = true;
        }
        if (dragState.moved && Math.hypot(dx, dy) > 1) {
          view.panByPx(dx, dy);
          dragState.lastPxX = pos.x;
          dragState.lastPxY = pos.y;
          if (onViewChange) onViewChange();
        }
      }
      if (labeler) labeler.setPointer(pos.x, pos.y);
      return;
    }

    // Hover tracking
    const hit = findHitHandle(pos.x, pos.y);
    const nextHoverId = hit ? hit.id : null;
    const labelChanged = labeler ? labeler.setPointer(pos.x, pos.y) : false;
    if (nextHoverId !== hoveredId || labelChanged) {
      hoveredId = nextHoverId;
      updateCursor();
      if (onViewChange) onViewChange();
    }
  }

  function endPointer(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) {
      pinchState = null;
    }
    if (pointers.size === 0 && dragState) {
      const ended = dragState;
      dragState = null;
      updateCursor();
      if (ended.mode === 'handle' && onDragEnd) {
        onDragEnd(ended.handle);
      } else if (ended.mode === 'pan' && !ended.moved && onBackgroundTap) {
        onBackgroundTap({ x: ended.startPxX, y: ended.startPxY });
      }
    }
  }

  function onPointerLeave() {
    if (labeler && labeler.clearPointer()) {
      if (onViewChange) onViewChange();
    }
    if (!dragState && hoveredId) {
      hoveredId = null;
      updateCursor();
      if (onViewChange) onViewChange();
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const pos = getCanvasPos(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    view.zoomAt(factor, pos.x, pos.y);
    if (onViewChange) onViewChange();
  }

  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', onPointerLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  return {
    getHoveredId: () => hoveredId,
    getActiveId: () => (dragState && dragState.mode === 'handle' ? dragState.handle.id : null),
    isDragging: () => Boolean(dragState && dragState.mode === 'handle'),
    destroy: () => {
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', endPointer);
      canvas.removeEventListener('pointercancel', endPointer);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
    }
  };
}
