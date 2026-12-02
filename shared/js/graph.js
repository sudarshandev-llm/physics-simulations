/**
 * graph.js — Reusable live HTML Canvas 2D time-series graph component.
 *
 * Features:
 *   - Multiple series + optional Ghost (Compare mode) series
 *   - Auto-scaling Y-axis with clean ticks and flat-line guard
 *   - Automatic DPR scaling and ResizeObserver support
 *   - Interactive hover & touch crosshair with value tooltip
 *   - Typed-array sample buffers to avoid per-frame allocations
 *
 * API:
 *   createLiveGraph(canvas, options) -> {
 *     pushSample(time, valuesArray),
 *     pushGhostSample(time, valuesArray),
 *     clear(),
 *     clearGhost(),
 *     render(),
 *     destroy()
 *   }
 */

function niceStep(range, targetTicks = 5) {
  if (range <= 0 || !Number.isFinite(range)) return 1;
  const rough = range / targetTicks;
  const mag = Math.pow(10, Math.floor(Math.log10(rough)));
  const norm = rough / mag;
  let nice;
  if (norm < 1.5) nice = 1;
  else if (norm < 3) nice = 2;
  else if (norm < 7) nice = 5;
  else nice = 10;
  return nice * mag;
}

function createBufferSet(seriesCount, initialCap = 2048) {
  const values = [];
  for (let i = 0; i < seriesCount; i++) {
    values.push(new Float64Array(initialCap));
  }
  return {
    capacity: initialCap,
    count: 0,
    times: new Float64Array(initialCap),
    values
  };
}

function appendToBuffer(buf, time, vals) {
  if (buf.count >= buf.capacity) {
    const nextCap = buf.capacity * 2;
    const nextTimes = new Float64Array(nextCap);
    nextTimes.set(buf.times);
    buf.times = nextTimes;
    for (let s = 0; s < buf.values.length; s++) {
      const nextArr = new Float64Array(nextCap);
      nextArr.set(buf.values[s]);
      buf.values[s] = nextArr;
    }
    buf.capacity = nextCap;
  }
  const idx = buf.count;
  buf.times[idx] = time;
  for (let s = 0; s < buf.values.length; s++) {
    buf.values[s][idx] = vals[s];
  }
  buf.count = idx + 1;
}

function binarySearchNearest(arr, len, target) {
  if (len <= 0) return -1;
  if (target <= arr[0]) return 0;
  if (target >= arr[len - 1]) return len - 1;
  let lo = 0;
  let hi = len - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const v = arr[mid];
    if (v === target) return mid;
    if (v < target) lo = mid + 1;
    else hi = mid - 1;
  }
  if (lo >= len) return len - 1;
  if (hi < 0) return 0;
  return Math.abs(arr[lo] - target) < Math.abs(arr[hi] - target) ? lo : hi;
}

export function createLiveGraph(canvas, options) {
  const {
    yLabel = '',
    yUnit = '',
    xLabel = 'Time (s)',
    tooltipXLabel = 't',
    tooltipXUnit = 's',
    allowDuplicateX = false,
    series = [],
    includeZero = true,
    minSpan = 0.5,
    minWindowSec = 4,
    stackedArea = false,
    decimals = 2,
    fixedXMax = null,
    fixedXStep = null,
    fixedYRange = null
  } = options;

  const ctx = canvas.getContext('2d');
  const mainBuf = createBufferSet(series.length);
  const ghostBuf = createBufferSet(series.length);

  let cssW = 300;
  let cssH = 200;
  let dpr = window.devicePixelRatio || 1;
  let dirty = true;

  // Hover / touch state (no per-frame allocation)
  const hoverState = {
    active: false,
    cssX: 0,
    cssY: 0
  };

  // Optional active parameter marker (e.g. current angle on static curve)
  const markerState = {
    active: false,
    x: 0,
    values: []
  };

  // Cached plot bounds for pointer mapping
  const plotBox = { left: 48, right: 12, top: 24, bottom: 28, width: 240, height: 148 };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    dpr = window.devicePixelRatio || 1;
    cssW = rect.width;
    cssH = rect.height;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    dirty = true;
    render();
  }

  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => resize());
    resizeObserver.observe(canvas);
  }

  function updateHoverFromClient(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    if (
      x >= plotBox.left &&
      x <= plotBox.left + plotBox.width &&
      y >= plotBox.top &&
      y <= plotBox.top + plotBox.height
    ) {
      hoverState.active = true;
      hoverState.cssX = x;
      hoverState.cssY = y;
    } else {
      hoverState.active = false;
    }
    render();
  }

  function onPointerMove(e) {
    updateHoverFromClient(e.clientX, e.clientY);
  }

  function onPointerDown(e) {
    updateHoverFromClient(e.clientX, e.clientY);
  }

  function onPointerLeave() {
    if (!hoverState.active) return;
    hoverState.active = false;
    render();
  }

  canvas.addEventListener('pointermove', onPointerMove);
  canvas.addEventListener('pointerdown', onPointerDown);
  canvas.addEventListener('pointerleave', onPointerLeave);

  function pushSample(time, vals) {
    // Avoid duplicate X samples unless allowDuplicateX is enabled (e.g. vertical y vs x)
    if (!allowDuplicateX && mainBuf.count > 0 && time <= mainBuf.times[mainBuf.count - 1] + 1e-6) {
      return;
    }
    if (allowDuplicateX && mainBuf.count > 0) {
      const last = mainBuf.count - 1;
      if (Math.abs(time - mainBuf.times[last]) < 1e-6 && Math.abs(vals[0] - mainBuf.values[0][last]) < 1e-6) {
        return;
      }
    }
    appendToBuffer(mainBuf, time, vals);
    dirty = true;
  }

  function pushGhostSample(time, vals) {
    if (!allowDuplicateX && ghostBuf.count > 0 && time <= ghostBuf.times[ghostBuf.count - 1] + 1e-6) {
      return;
    }
    if (allowDuplicateX && ghostBuf.count > 0) {
      const last = ghostBuf.count - 1;
      if (Math.abs(time - ghostBuf.times[last]) < 1e-6 && Math.abs(vals[0] - ghostBuf.values[0][last]) < 1e-6) {
        return;
      }
    }
    appendToBuffer(ghostBuf, time, vals);
    dirty = true;
  }

  function clear(skipRender = false) {
    mainBuf.count = 0;
    dirty = true;
    if (!skipRender) render();
  }

  function clearGhost(skipRender = false) {
    ghostBuf.count = 0;
    dirty = true;
    if (!skipRender) render();
  }

  function setMarker(x, values = []) {
    markerState.active = Number.isFinite(x);
    markerState.x = x;
    markerState.values = values;
    dirty = true;
  }

  function clearMarker() {
    markerState.active = false;
    dirty = true;
  }

  function computeRanges() {
    let tStep;
    let tMaxNice;
    if (Number.isFinite(fixedXMax) && fixedXMax > 0) {
      tMaxNice = fixedXMax;
      tStep = Number.isFinite(fixedXStep) && fixedXStep > 0 ? fixedXStep : niceStep(tMaxNice, 4);
    } else {
      let maxT = minWindowSec;
      if (mainBuf.count > 0) {
        const last = mainBuf.times[mainBuf.count - 1];
        if (last > maxT) maxT = last;
      }
      if (ghostBuf.count > 0) {
        const lastG = ghostBuf.times[ghostBuf.count - 1];
        if (lastG > maxT) maxT = lastG;
      }
      // Round maxT slightly upward for steady ticks
      tStep = Number.isFinite(fixedXStep) && fixedXStep > 0 ? fixedXStep : niceStep(maxT, 4);
      tMaxNice = Math.max(minWindowSec, Math.ceil(maxT / tStep) * tStep);
    }

    if (Array.isArray(fixedYRange) && fixedYRange.length === 2) {
      const lo = fixedYRange[0];
      const hi = fixedYRange[1];
      const yStep = niceStep(hi - lo, 4);
      return { tMin: 0, tMax: tMaxNice, tStep, yMin: lo, yMax: hi, yStep };
    }

    let yMin = includeZero ? 0 : Infinity;
    let yMax = includeZero ? 0 : -Infinity;

    const scanBuf = (buf) => {
      for (let s = 0; s < series.length; s++) {
        const arr = buf.values[s];
        for (let i = 0; i < buf.count; i++) {
          const v = arr[i];
          if (v < yMin) yMin = v;
          if (v > yMax) yMax = v;
        }
      }
    };
    scanBuf(mainBuf);
    scanBuf(ghostBuf);

    if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
      yMin = includeZero ? 0 : -1;
      yMax = 1;
    }

    let span = yMax - yMin;
    if (span < minSpan) {
      const mid = (yMax + yMin) * 0.5;
      if (includeZero && yMin >= 0) {
        yMin = 0;
        yMax = Math.max(minSpan, yMax * 1.15);
      } else {
        yMin = mid - minSpan * 0.5;
        yMax = mid + minSpan * 0.5;
      }
      span = yMax - yMin;
    }

    const pad = span * 0.1;
    let lo = includeZero && yMin >= 0 ? 0 : yMin - pad;
    let hi = includeZero && yMax <= 0 ? 0 : yMax + pad;

    const yStep = niceStep(hi - lo, 4);
    lo = Math.floor(lo / yStep) * yStep;
    hi = Math.ceil(hi / yStep) * yStep;
    if (hi <= lo) hi = lo + yStep;

    return { tMin: 0, tMax: tMaxNice, tStep, yMin: lo, yMax: hi, yStep };
  }

  function render() {
    if (cssW < 10 || cssH < 10) return;

    const styles = getComputedStyle(document.documentElement);
    const bgColor = styles.getPropertyValue('--bg-canvas').trim() || '#ffffff';
    const gridColor = styles.getPropertyValue('--canvas-grid').trim() || 'rgba(15,23,42,0.08)';
    const axisColor = styles.getPropertyValue('--canvas-axis').trim() || '#64748b';
    const textColor = styles.getPropertyValue('--text-primary').trim() || '#0f172a';
    const mutedColor = styles.getPropertyValue('--text-muted').trim() || '#64748b';
    const surfaceColor = styles.getPropertyValue('--bg-surface').trim() || '#ffffff';
    const borderColor = styles.getPropertyValue('--border-strong').trim() || '#cbd5e1';

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, cssW, cssH);

    // Legend top row + padding
    const padL = 52;
    const padR = 14;
    const padT = 24;
    const padB = 30;
    plotBox.left = padL;
    plotBox.top = padT;
    plotBox.width = Math.max(40, cssW - padL - padR);
    plotBox.height = Math.max(40, cssH - padT - padB);

    const { tMin, tMax, tStep, yMin, yMax, yStep } = computeRanges();
    const xScale = plotBox.width / (tMax - tMin);
    const yScale = plotBox.height / (yMax - yMin);

    const toX = (t) => plotBox.left + (t - tMin) * xScale;
    const toY = (v) => plotBox.top + plotBox.height - (v - yMin) * yScale;

    // Legend at top
    ctx.font = '600 11px Inter, sans-serif';
    ctx.textBaseline = 'middle';
    let legX = padL;
    for (let s = 0; s < series.length; s++) {
      const ser = series[s];
      ctx.fillStyle = ser.color;
      ctx.fillRect(legX, 9, 10, 3);
      ctx.fillStyle = textColor;
      ctx.textAlign = 'left';
      ctx.fillText(ser.label, legX + 14, 10);
      legX += 14 + ctx.measureText(ser.label).width + 12;
    }

    // Horizontal gridlines + Y labels
    ctx.font = '500 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const maxYTicks = 10;
    let yTickCount = 0;
    for (let yv = yMin; yv <= yMax + yStep * 0.001 && yTickCount < maxYTicks; yv += yStep, yTickCount++) {
      const py = toY(yv);
      ctx.strokeStyle = Math.abs(yv) < 1e-9 ? axisColor : gridColor;
      ctx.lineWidth = Math.abs(yv) < 1e-9 ? 1.1 : 1;
      ctx.beginPath();
      ctx.moveTo(plotBox.left, py);
      ctx.lineTo(plotBox.left + plotBox.width, py);
      ctx.stroke();

      const labelVal = Math.abs(yv) < 1e-9 ? 0 : yv;
      const tickText = Math.abs(yStep) < 0.1 ? labelVal.toFixed(2) : (Math.abs(yStep) < 1 ? labelVal.toFixed(1) : labelVal.toFixed(0));
      ctx.fillStyle = mutedColor;
      ctx.fillText(tickText, plotBox.left - 6, py);
    }

    // Vertical gridlines + X labels
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let tv = tMin; tv <= tMax + tStep * 0.001; tv += tStep) {
      const px = toX(tv);
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px, plotBox.top);
      ctx.lineTo(px, plotBox.top + plotBox.height);
      ctx.stroke();

      ctx.fillStyle = mutedColor;
      const tStr = tStep < 1 ? tv.toFixed(1) : tv.toFixed(0);
      ctx.fillText(tStr, px, plotBox.top + plotBox.height + 4);
    }

    // Axis titles
    ctx.fillStyle = mutedColor;
    ctx.font = '600 10.5px Inter, sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'bottom';
    ctx.fillText(xLabel, plotBox.left + plotBox.width, cssH - 2);

    if (yLabel) {
      ctx.save();
      ctx.translate(12, plotBox.top + plotBox.height * 0.5);
      ctx.rotate(-Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(yUnit ? `${yLabel} (${yUnit})` : yLabel, 0, 0);
      ctx.restore();
    }

    // Plot border
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 1;
    ctx.strokeRect(plotBox.left, plotBox.top, plotBox.width, plotBox.height);

    // Clip to plot area before drawing data curves
    ctx.save();
    ctx.beginPath();
    ctx.rect(plotBox.left, plotBox.top, plotBox.width, plotBox.height);
    ctx.clip();

    // Optional soft stacked fill for energy graph (first 2 series: KE & PE)
    if (stackedArea && mainBuf.count > 1 && series.length >= 2) {
      const n = mainBuf.count;
      const baseY = toY(Math.max(yMin, 0));
      // Fill series 0 (KE)
      ctx.fillStyle = series[0].fillColor || 'rgba(22, 163, 74, 0.14)';
      ctx.beginPath();
      ctx.moveTo(toX(mainBuf.times[0]), baseY);
      for (let i = 0; i < n; i++) {
        ctx.lineTo(toX(mainBuf.times[i]), toY(mainBuf.values[0][i]));
      }
      ctx.lineTo(toX(mainBuf.times[n - 1]), baseY);
      ctx.closePath();
      ctx.fill();

      // Fill series 1 (PE)
      ctx.fillStyle = series[1].fillColor || 'rgba(37, 99, 235, 0.12)';
      ctx.beginPath();
      ctx.moveTo(toX(mainBuf.times[0]), baseY);
      for (let i = 0; i < n; i++) {
        ctx.lineTo(toX(mainBuf.times[i]), toY(mainBuf.values[1][i]));
      }
      ctx.lineTo(toX(mainBuf.times[n - 1]), baseY);
      ctx.closePath();
      ctx.fill();
    }

    // Draw Ghost series (Compare mode) underneath main series
    if (ghostBuf.count > 1) {
      const stepStride = Math.max(1, Math.floor(ghostBuf.count / 900));
      for (let s = 0; s < series.length; s++) {
        const ser = series[s];
        ctx.save();
        ctx.strokeStyle = ser.color;
        ctx.globalAlpha = 0.42;
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        for (let i = 0; i < ghostBuf.count; i += stepStride) {
          const px = toX(ghostBuf.times[i]);
          const py = toY(ghostBuf.values[s][i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        // Always include very last point
        const lastIdx = ghostBuf.count - 1;
        ctx.lineTo(toX(ghostBuf.times[lastIdx]), toY(ghostBuf.values[s][lastIdx]));
        ctx.stroke();
        ctx.restore();
      }
    }

    // Draw Main series
    if (mainBuf.count > 1) {
      const stepStride = Math.max(1, Math.floor(mainBuf.count / 900));
      for (let s = 0; s < series.length; s++) {
        const ser = series[s];
        ctx.save();
        ctx.strokeStyle = ser.color;
        ctx.lineWidth = ser.lineWidth || 2.1;
        if (ser.dashed) ctx.setLineDash([6, 4]);
        ctx.beginPath();
        for (let i = 0; i < mainBuf.count; i += stepStride) {
          const px = toX(mainBuf.times[i]);
          const py = toY(mainBuf.values[s][i]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        const lastIdx = mainBuf.count - 1;
        ctx.lineTo(toX(mainBuf.times[lastIdx]), toY(mainBuf.values[s][lastIdx]));
        ctx.stroke();
        ctx.restore();
      }
    }

    const findHoverIndex = () => {
      if (mainBuf.count <= 0) return -1;
      if (!allowDuplicateX) {
        const targetT = tMin + (hoverState.cssX - plotBox.left) / xScale;
        return binarySearchNearest(mainBuf.times, mainBuf.count, targetT);
      }
      let bestIdx = 0;
      let bestDist = Infinity;
      const stride = Math.max(1, Math.floor(mainBuf.count / 900));
      for (let i = 0; i < mainBuf.count; i += stride) {
        const d = Math.hypot(toX(mainBuf.times[i]) - hoverState.cssX, toY(mainBuf.values[0][i]) - hoverState.cssY);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      return bestIdx;
    };

    // Active parameter marker (e.g. current angle on curve)
    if (markerState.active) {
      const mx = toX(markerState.x);
      ctx.save();
      ctx.strokeStyle = textColor;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(mx, plotBox.top);
      ctx.lineTo(mx, plotBox.top + plotBox.height);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      for (let s = 0; s < series.length; s++) {
        const mv = markerState.values[s];
        if (!Number.isFinite(mv)) continue;
        const my = toY(mv);
        ctx.fillStyle = series[s].color;
        ctx.beginPath();
        ctx.arc(mx, my, 5.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = surfaceColor;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }

    const hoverIdx = hoverState.active ? findHoverIndex() : -1;

    // Hover crosshair & dots
    if (hoverIdx >= 0) {
      const snapT = mainBuf.times[hoverIdx];
      const snapX = toX(snapT);

      ctx.strokeStyle = axisColor;
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(snapX, plotBox.top);
      ctx.lineTo(snapX, plotBox.top + plotBox.height);
      ctx.stroke();
      ctx.setLineDash([]);

      for (let s = 0; s < series.length; s++) {
        const val = mainBuf.values[s][hoverIdx];
        const py = toY(val);
        ctx.fillStyle = series[s].color;
        ctx.beginPath();
        ctx.arc(snapX, py, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = surfaceColor;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    ctx.restore(); // end clip

    // Draw tooltip outside clip so it isn't cut off
    if (hoverIdx >= 0) {
      const snapT = mainBuf.times[hoverIdx];
      const snapX = toX(snapT);

      ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
      const lines = [`${tooltipXLabel} = ${snapT.toFixed(2)}${tooltipXUnit ? ' ' + tooltipXUnit : ''}`];
      let maxLineW = ctx.measureText(lines[0]).width;

      for (let s = 0; s < series.length; s++) {
        const v = mainBuf.values[s][hoverIdx];
          const line = `${series[s].label}: ${v.toFixed(decimals)}${yUnit ? ' ' + yUnit : ''}`;
          lines.push(line);
          const w = ctx.measureText(line).width;
          if (w > maxLineW) maxLineW = w;
        }

        const boxW = maxLineW + 18;
        const lineH = 15;
        const boxH = lines.length * lineH + 10;
        let tipX = snapX + 10;
        if (tipX + boxW > plotBox.left + plotBox.width) {
          tipX = snapX - boxW - 10;
        }
        const tipY = plotBox.top + 6;

        ctx.fillStyle = surfaceColor;
        ctx.strokeStyle = borderColor;
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.95;
        ctx.fillRect(tipX, tipY, boxW, boxH);
        ctx.strokeRect(tipX, tipY, boxW, boxH);
        ctx.globalAlpha = 1;

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = textColor;
        ctx.fillText(lines[0], tipX + 8, tipY + 5);
        for (let s = 0; s < series.length; s++) {
          ctx.fillStyle = series[s].color;
          ctx.fillText(lines[s + 1], tipX + 8, tipY + 5 + (s + 1) * lineH);
        }
    }

    ctx.restore();
    dirty = false;
  }

  function destroy() {
    if (resizeObserver) resizeObserver.disconnect();
    canvas.removeEventListener('pointermove', onPointerMove);
    canvas.removeEventListener('pointerdown', onPointerDown);
    canvas.removeEventListener('pointerleave', onPointerLeave);
  }

  // Initial sizing
  resize();

  return {
    pushSample,
    pushGhostSample,
    clear,
    clearGhost,
    setMarker,
    clearMarker,
    render,
    resize,
    isDirty: () => dirty,
    destroy
  };
}
