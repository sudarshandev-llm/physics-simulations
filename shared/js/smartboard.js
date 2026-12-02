/**
 * smartboard.js — Reusable Smartboard Freehand Pen, Eraser & Color Menu Layer
 *
 * Adds a transparent HiDPI ink canvas + floating Pen/Eraser/Color/Size/Undo/Clear menu
 * over any `.canvas-stage` so teachers and students across all simulations can annotate
 * trajectories, erase cleanly, and choose preset or custom colors.
 *
 * API:
 *   initSmartboardInk({ stageEl, toggleBtns, clearBtns, colorBtn, onStateChange }) -> controller
 */

const INK_COLORS = [
  { id: 'red', label: 'Red', css: '#dc2626' },
  { id: 'blue', label: 'Blue', css: '#2563eb' },
  { id: 'amber', label: 'Gold', css: '#f59e0b' },
  { id: 'green', label: 'Green', css: '#16a34a' },
  { id: 'white', label: 'White', css: '#f8fafc' },
  { id: 'cyan', label: 'Cyan', css: '#06b6d4' },
  { id: 'purple', label: 'Purple', css: '#a855f7' }
];

const PEN_SIZES = [
  { id: 's', label: 'S', width: 2.0 },
  { id: 'm', label: 'M', width: 3.5 },
  { id: 'l', label: 'L', width: 6.5 }
];

export function initSmartboardInk({
  stageEl,
  toggleBtns = [],
  clearBtns = [],
  colorBtn = null,
  onStateChange
} = {}) {
  if (!stageEl) {
    return {
      toggle: () => {},
      setEnabled: () => {},
      isEnabled: () => false,
      clear: () => {},
      undo: () => {},
      setTool: () => {},
      setColor: () => {},
      cycleColor: () => {},
      destroy: () => {}
    };
  }

  const inkCanvas = document.createElement('canvas');
  inkCanvas.className = 'smartboard-ink-canvas';
  inkCanvas.setAttribute('aria-hidden', 'true');
  stageEl.appendChild(inkCanvas);
  const ctx = inkCanvas.getContext('2d');

  // Floating Pen / Eraser / Color Menu
  const menuEl = document.createElement('div');
  menuEl.className = 'smartboard-ink-menu hidden';
  menuEl.setAttribute('role', 'toolbar');
  menuEl.setAttribute('aria-label', 'Annotation tools');

  menuEl.innerHTML = `
    <div class="smartboard-ink-menu__group">
      <button type="button" class="smartboard-ink-btn is-active" data-ink-tool="pen" title="Pen">✏ Pen</button>
      <button type="button" class="smartboard-ink-btn" data-ink-tool="eraser" title="Eraser">⌫ Eraser</button>
    </div>
    <span class="smartboard-ink-menu__sep" aria-hidden="true"></span>
    <div class="smartboard-ink-menu__group" data-ink-swatches></div>
    <input type="color" class="smartboard-ink-picker" value="${INK_COLORS[0].css}" title="Custom ink color" aria-label="Custom ink color">
    <span class="smartboard-ink-menu__sep" aria-hidden="true"></span>
    <div class="smartboard-ink-menu__group" data-ink-sizes></div>
    <span class="smartboard-ink-menu__sep" aria-hidden="true"></span>
    <div class="smartboard-ink-menu__group">
      <button type="button" class="smartboard-ink-btn" data-ink-undo title="Undo last stroke">Undo</button>
      <button type="button" class="smartboard-ink-btn" data-ink-clear title="Clear all ink">Clear</button>
      <button type="button" class="smartboard-ink-btn" data-ink-done title="Exit annotation mode">Done</button>
    </div>
  `;
  stageEl.appendChild(menuEl);

  let active = false;
  let drawing = false;
  let tool = 'pen'; // 'pen' | 'eraser'
  let currentColorCss = INK_COLORS[0].css;
  let currentColorLabel = INK_COLORS[0].label;
  let sizeIdx = 1; // Medium
  let strokes = []; // [{ color, width, pts: [{ nx, ny }] }]
  let curStroke = null;
  let cssW = 300;
  let cssH = 200;
  let dpr = window.devicePixelRatio || 1;
  let eraserCursor = null;

  // Build color swatches
  const swatchesWrap = menuEl.querySelector('[data-ink-swatches]');
  const customPicker = menuEl.querySelector('.smartboard-ink-picker');
  const swatchBtns = INK_COLORS.map((c, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `smartboard-ink-swatch${idx === 0 ? ' is-active' : ''}`;
    b.style.backgroundColor = c.css;
    b.title = c.label;
    b.setAttribute('aria-label', `${c.label} ink`);
    b.addEventListener('click', () => {
      setColor(c.css, c.label);
      setTool('pen');
    });
    swatchesWrap.appendChild(b);
    return { btn: b, color: c };
  });

  customPicker?.addEventListener('input', (e) => {
    setColor(e.target.value, 'Custom');
    setTool('pen');
  });

  // Build size buttons
  const sizesWrap = menuEl.querySelector('[data-ink-sizes]');
  const sizeBtns = PEN_SIZES.map((sz, idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `smartboard-ink-btn${idx === sizeIdx ? ' is-active' : ''}`;
    b.textContent = sz.label;
    b.title = `Stroke size ${sz.label}`;
    b.addEventListener('click', () => {
      sizeIdx = idx;
      syncUI();
    });
    sizesWrap.appendChild(b);
    return b;
  });

  const penBtn = menuEl.querySelector('[data-ink-tool="pen"]');
  const eraserBtn = menuEl.querySelector('[data-ink-tool="eraser"]');
  const undoBtn = menuEl.querySelector('[data-ink-undo]');
  const menuClearBtn = menuEl.querySelector('[data-ink-clear]');
  const doneBtn = menuEl.querySelector('[data-ink-done]');

  penBtn?.addEventListener('click', () => setTool('pen'));
  eraserBtn?.addEventListener('click', () => setTool('eraser'));
  undoBtn?.addEventListener('click', undo);
  menuClearBtn?.addEventListener('click', clear);
  doneBtn?.addEventListener('click', () => setEnabled(false));

  function renderStrokes() {
    if (cssW < 10 || cssH < 10) return;
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const s of strokes) {
      if (s.pts.length < 1) continue;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.width || 3.2;
      ctx.beginPath();
      const p0 = s.pts[0];
      ctx.moveTo(p0.nx * cssW, p0.ny * cssH);
      if (s.pts.length === 1) {
        ctx.lineTo(p0.nx * cssW + 0.5, p0.ny * cssH + 0.5);
      } else {
        for (let i = 1; i < s.pts.length; i++) {
          ctx.lineTo(s.pts[i].nx * cssW, s.pts[i].ny * cssH);
        }
      }
      ctx.stroke();
    }

    // Subtle eraser preview ring while erasing
    if (active && tool === 'eraser' && eraserCursor) {
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(eraserCursor.x, eraserCursor.y, 16, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function resize() {
    const rect = stageEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    dpr = window.devicePixelRatio || 1;
    cssW = rect.width;
    cssH = rect.height;
    const tw = Math.round(cssW * dpr);
    const th = Math.round(cssH * dpr);
    if (inkCanvas.width !== tw || inkCanvas.height !== th) {
      inkCanvas.width = tw;
      inkCanvas.height = th;
    }
    renderStrokes();
  }

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => resize());
    ro.observe(stageEl);
  }
  resize();

  function getClientXY(e) {
    const rect = inkCanvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
      w: Math.max(1, rect.width),
      h: Math.max(1, rect.height)
    };
  }

  function getNormPt(e) {
    const { x, y, w, h } = getClientXY(e);
    return { nx: Math.max(0, Math.min(1, x / w)), ny: Math.max(0, Math.min(1, y / h)) };
  }

  function eraseAt(px, py) {
    const radius = 16;
    const r2 = radius * radius;
    const nextStrokes = [];
    let changed = false;
    for (const s of strokes) {
      let seg = [];
      for (const pt of s.pts) {
        const dx = pt.nx * cssW - px;
        const dy = pt.ny * cssH - py;
        if (dx * dx + dy * dy <= r2) {
          changed = true;
          if (seg.length > 1) nextStrokes.push({ color: s.color, width: s.width, pts: seg });
          seg = [];
        } else {
          seg.push(pt);
        }
      }
      if (seg.length > 1 || (seg.length === 1 && !changed)) {
        nextStrokes.push({ color: s.color, width: s.width, pts: seg });
      }
    }
    if (changed) {
      strokes = nextStrokes;
      syncUI();
    }
    renderStrokes();
  }

  inkCanvas.addEventListener('pointerdown', (e) => {
    if (!active) return;
    drawing = true;
    if (inkCanvas.setPointerCapture) {
      try { inkCanvas.setPointerCapture(e.pointerId); } catch {}
    }
    if (tool === 'eraser') {
      const { x, y } = getClientXY(e);
      eraserCursor = { x, y };
      eraseAt(x, y);
      return;
    }
    curStroke = { color: currentColorCss, width: PEN_SIZES[sizeIdx].width, pts: [getNormPt(e)] };
    strokes.push(curStroke);
    renderStrokes();
  });

  inkCanvas.addEventListener('pointermove', (e) => {
    if (!active) return;
    if (tool === 'eraser') {
      const { x, y } = getClientXY(e);
      eraserCursor = { x, y };
      if (drawing) eraseAt(x, y);
      else renderStrokes();
      return;
    }
    if (!drawing || !curStroke) return;
    curStroke.pts.push(getNormPt(e));
    renderStrokes();
  });

  function stopDraw() {
    drawing = false;
    curStroke = null;
    eraserCursor = null;
    if (tool === 'eraser') renderStrokes();
  }
  inkCanvas.addEventListener('pointerup', stopDraw);
  inkCanvas.addEventListener('pointercancel', stopDraw);
  inkCanvas.addEventListener('pointerleave', () => {
    if (!drawing) {
      eraserCursor = null;
      if (tool === 'eraser') renderStrokes();
    }
  });

  function syncUI() {
    inkCanvas.toggleAttribute('data-ink-active', active);
    inkCanvas.setAttribute('data-ink-tool', tool);
    menuEl.classList.toggle('hidden', !active);

    for (const b of toggleBtns) {
      if (!b) continue;
      b.setAttribute('aria-pressed', String(active));
      b.classList.toggle('btn--primary', active);
    }
    for (const c of clearBtns) {
      if (!c) continue;
      c.classList.toggle('hidden', strokes.length === 0 && !active);
    }
    if (colorBtn) {
      colorBtn.classList.toggle('hidden', !active);
      colorBtn.style.borderBottom = `3px solid ${currentColorCss}`;
      colorBtn.textContent = `Ink: ${currentColorLabel}`;
    }

    penBtn?.classList.toggle('is-active', tool === 'pen');
    eraserBtn?.classList.toggle('is-active', tool === 'eraser');
    swatchBtns.forEach(({ btn, color }) => {
      btn.classList.toggle('is-active', color.css.toLowerCase() === currentColorCss.toLowerCase() && tool === 'pen');
    });
    sizeBtns.forEach((b, idx) => b.classList.toggle('is-active', idx === sizeIdx));
    if (customPicker && /^#[0-9a-f]{6}$/i.test(currentColorCss)) {
      customPicker.value = currentColorCss;
    }
  }

  function setEnabled(val) {
    active = Boolean(val);
    if (!active) stopDraw();
    syncUI();
    if (onStateChange) onStateChange(active);
  }

  function toggle() {
    setEnabled(!active);
  }

  function setTool(nextTool) {
    tool = nextTool === 'eraser' ? 'eraser' : 'pen';
    eraserCursor = null;
    renderStrokes();
    syncUI();
  }

  function setColor(css, label = 'Custom') {
    currentColorCss = css;
    currentColorLabel = label;
    syncUI();
  }

  function undo() {
    if (strokes.length > 0) {
      strokes.pop();
      renderStrokes();
      syncUI();
    }
  }

  function clear() {
    strokes = [];
    renderStrokes();
    syncUI();
  }

  function cycleColor() {
    const idx = INK_COLORS.findIndex((c) => c.css.toLowerCase() === currentColorCss.toLowerCase());
    const next = INK_COLORS[(idx + 1) % INK_COLORS.length];
    setColor(next.css, next.label);
    setTool('pen');
  }

  for (const b of toggleBtns) {
    if (b) b.addEventListener('click', toggle);
  }
  for (const c of clearBtns) {
    if (c) c.addEventListener('click', clear);
  }
  if (colorBtn) {
    colorBtn.addEventListener('click', cycleColor);
  }

  syncUI();

  return {
    setEnabled,
    toggle,
    isEnabled: () => active,
    setTool,
    setColor,
    undo,
    clear,
    cycleColor,
    getColor: () => ({ css: currentColorCss, label: currentColorLabel }),
    getCanvas: () => inkCanvas,
    hasInk: () => strokes.length > 0,
    destroy: () => {
      if (ro) ro.disconnect();
      menuEl.remove();
      inkCanvas.remove();
    }
  };
}
