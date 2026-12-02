/**
 * barChart.js — Reusable Before/After Momentum & Energy Comparison Bar Chart (Canvas 2D).
 *
 * Designed for collision, work-energy, and conservation simulations:
 *   - Two grouped panels: "Momentum (kg·m/s)" (signed zero-baseline) & "Kinetic Energy (J)"
 *   - "Before" vs "After" groups for m1, m2, Total, plus a diagonal-hatched "Lost" bar
 *   - HiDPI DPR scaling, ResizeObserver, light/dark/projector theme support
 *
 * API:
 *   createComparisonBarChart(canvas) -> { update(data), resize(), destroy() }
 */

function createHatchedPattern(ctx, color, bg) {
  const patCanvas = document.createElement('canvas');
  patCanvas.width = 10;
  patCanvas.height = 10;
  const pctx = patCanvas.getContext('2d');
  pctx.fillStyle = bg;
  pctx.fillRect(0, 0, 10, 10);
  pctx.strokeStyle = color;
  pctx.lineWidth = 2.2;
  pctx.beginPath();
  pctx.moveTo(-2, 10);
  pctx.lineTo(10, -2);
  pctx.moveTo(0, 12);
  pctx.lineTo(12, 0);
  pctx.stroke();
  return ctx.createPattern(patCanvas, 'repeat');
}

function niceAbsMax(val, minVal = 1) {
  const a = Math.max(minVal, Math.abs(val));
  const pow = Math.pow(10, Math.floor(Math.log10(a)));
  const norm = a / pow;
  let nice = 10;
  if (norm <= 1.2) nice = 1.2;
  else if (norm <= 1.5) nice = 1.5;
  else if (norm <= 2) nice = 2;
  else if (norm <= 2.5) nice = 2.5;
  else if (norm <= 3) nice = 3;
  else if (norm <= 5) nice = 5;
  else if (norm <= 7.5) nice = 7.5;
  return nice * pow;
}

export function createComparisonBarChart(canvas) {
  const ctx = canvas.getContext('2d');
  let cssW = 480;
  let cssH = 230;
  let dpr = window.devicePixelRatio || 1;
  let currentData = {
    p1Before: 0,
    p2Before: 0,
    pTotBefore: 0,
    p1After: 0,
    p2After: 0,
    pTotAfter: 0,
    ke1Before: 0,
    ke2Before: 0,
    keTotBefore: 0,
    ke1After: 0,
    ke2After: 0,
    keTotAfter: 0,
    keLost: 0
  };

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    dpr = window.devicePixelRatio || 1;
    cssW = rect.width;
    cssH = rect.height;
    const tw = Math.round(cssW * dpr);
    const th = Math.round(cssH * dpr);
    if (canvas.width !== tw || canvas.height !== th) {
      canvas.width = tw;
      canvas.height = th;
    }
    render();
  }

  let ro = null;
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(resize);
    ro.observe(canvas);
  }

  function update(data) {
    currentData = { ...currentData, ...data };
    render();
  }

  function render() {
    if (cssW < 10 || cssH < 10) return;
    const styles = getComputedStyle(document.documentElement);
    const bg = styles.getPropertyValue('--bg-canvas').trim() || '#ffffff';
    const altBg = styles.getPropertyValue('--bg-surface-alt').trim() || '#f8fafc';
    const gridColor = styles.getPropertyValue('--canvas-grid').trim() || 'rgba(15,23,42,0.08)';
    const axisColor = styles.getPropertyValue('--canvas-axis').trim() || '#64748b';
    const textColor = styles.getPropertyValue('--text-primary').trim() || '#0f172a';
    const mutedColor = styles.getPropertyValue('--text-muted').trim() || '#64748b';
    const borderSub = styles.getPropertyValue('--border-subtle').trim() || '#e2e8f0';

    const c1 = '#2563eb';   // Block 1 (blue)
    const c2 = '#ea580c';   // Block 2 (orange)
    const cTotP = '#7c3aed'; // Total p (purple)
    const cTotE = '#16a34a'; // Total KE (green)
    const cLost = '#dc2626'; // Lost / Heat (red hatched)

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, cssW, cssH);

    const isNarrow = cssW < 520;
    const padOuter = 10;
    const gapBetween = 12;

    const panels = isNarrow
      ? [
          { x: padOuter, y: 26, w: cssW - padOuter * 2, h: (cssH - 36 - gapBetween) * 0.5 },
          { x: padOuter, y: 26 + (cssH - 36 - gapBetween) * 0.5 + gapBetween, w: cssW - padOuter * 2, h: (cssH - 36 - gapBetween) * 0.5 }
        ]
      : [
          { x: padOuter, y: 26, w: (cssW - padOuter * 2 - gapBetween) * 0.5, h: cssH - 34 },
          { x: padOuter + (cssW - padOuter * 2 - gapBetween) * 0.5 + gapBetween, y: 26, w: (cssW - padOuter * 2 - gapBetween) * 0.5, h: cssH - 34 }
        ];

    // Legend at top
    const legendItems = [
      { label: 'm₁', color: c1, hatched: false },
      { label: 'm₂', color: c2, hatched: false },
      { label: 'Total p', color: cTotP, hatched: false },
      { label: 'Total KE', color: cTotE, hatched: false },
      { label: 'Lost/Heat', color: cLost, hatched: true }
    ];
    ctx.font = '600 10.5px Inter, sans-serif';
    ctx.textBaseline = 'middle';
    let lx = padOuter;
    for (const item of legendItems) {
      if (item.hatched) {
        ctx.fillStyle = createHatchedPattern(ctx, item.color, 'rgba(220,38,38,0.12)');
        ctx.strokeStyle = item.color;
        ctx.lineWidth = 1;
        ctx.fillRect(lx, 8, 10, 10);
        ctx.strokeRect(lx, 8, 10, 10);
      } else {
        ctx.fillStyle = item.color;
        ctx.fillRect(lx, 8, 10, 10);
      }
      ctx.fillStyle = textColor;
      ctx.textAlign = 'left';
      ctx.fillText(item.label, lx + 14, 13);
      lx += 14 + ctx.measureText(item.label).width + 10;
    }

    const d = currentData;

    // ----------------------------------------------------------------------
    // Panel 1: Momentum (signed zero baseline)
    // ----------------------------------------------------------------------
    {
      const box = panels[0];
      ctx.fillStyle = altBg;
      ctx.strokeStyle = borderSub;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(box.x, box.y, box.w, box.h, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = textColor;
      ctx.font = '700 11.5px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Momentum p (kg·m/s)', box.x + 10, box.y + 7);

      const plotX = box.x + 12;
      const plotY = box.y + 26;
      const plotW = box.w - 24;
      const plotH = Math.max(40, box.h - 48);
      const zeroY = plotY + plotH * 0.5;

      const pPeak = Math.max(
        1,
        Math.abs(d.p1Before),
        Math.abs(d.p2Before),
        Math.abs(d.pTotBefore),
        Math.abs(d.p1After),
        Math.abs(d.p2After),
        Math.abs(d.pTotAfter)
      );
      const pMax = niceAbsMax(pPeak * 1.15, 2);

      // Subtle guide lines (+max, 0, -max)
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotX, plotY);
      ctx.lineTo(plotX + plotW, plotY);
      ctx.moveTo(plotX, plotY + plotH);
      ctx.lineTo(plotX + plotW, plotY + plotH);
      ctx.stroke();

      ctx.strokeStyle = axisColor;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(plotX, zeroY);
      ctx.lineTo(plotX + plotW, zeroY);
      ctx.stroke();

      const groups = [
        {
          title: 'Before',
          cx: plotX + plotW * 0.25,
          bars: [
            { val: d.p1Before, color: c1 },
            { val: d.p2Before, color: c2 },
            { val: d.pTotBefore, color: cTotP }
          ]
        },
        {
          title: 'After (Live)',
          cx: plotX + plotW * 0.75,
          bars: [
            { val: d.p1After, color: c1 },
            { val: d.p2After, color: c2 },
            { val: d.pTotAfter, color: cTotP }
          ]
        }
      ];

      const barW = Math.min(24, Math.max(10, plotW * 0.085));
      const barGap = 4;

      for (const g of groups) {
        const totalGW = g.bars.length * barW + (g.bars.length - 1) * barGap;
        const startX = g.cx - totalGW * 0.5;

        for (let i = 0; i < g.bars.length; i++) {
          const b = g.bars[i];
          const bx = startX + i * (barW + barGap);
          const hPx = (Math.abs(b.val) / pMax) * (plotH * 0.45);
          const by = b.val >= 0 ? zeroY - hPx : zeroY;

          ctx.fillStyle = b.color;
          ctx.fillRect(bx, by, barW, Math.max(1.5, hPx));

          // Value label cleanly above or below bar
          ctx.font = '600 9.5px ui-monospace, monospace';
          ctx.fillStyle = textColor;
          ctx.textAlign = 'center';
          if (b.val >= 0) {
            ctx.textBaseline = 'bottom';
            ctx.fillText(b.val.toFixed(1), bx + barW * 0.5, by - 2);
          } else {
            ctx.textBaseline = 'top';
            ctx.fillText(b.val.toFixed(1), bx + barW * 0.5, by + Math.max(1.5, hPx) + 2);
          }
        }

        ctx.font = '700 10.5px Inter, sans-serif';
        ctx.fillStyle = mutedColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(g.title, g.cx, box.y + box.h - 4);
      }
    }

    // ----------------------------------------------------------------------
    // Panel 2: Kinetic Energy (non-negative + hatched Lost/Heat bar)
    // ----------------------------------------------------------------------
    {
      const box = panels[1];
      ctx.fillStyle = altBg;
      ctx.strokeStyle = borderSub;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(box.x, box.y, box.w, box.h, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = textColor;
      ctx.font = '700 11.5px Inter, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('Kinetic Energy KE (J)', box.x + 10, box.y + 7);

      const plotX = box.x + 12;
      const plotY = box.y + 28;
      const plotW = box.w - 24;
      const plotH = Math.max(40, box.h - 50);
      const baseY = plotY + plotH;

      const kePeak = Math.max(
        1,
        d.keTotBefore,
        d.keTotAfter,
        d.keLost
      );
      const keMax = niceAbsMax(kePeak * 1.18, 2);

      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(plotX, plotY);
      ctx.lineTo(plotX + plotW, plotY);
      ctx.moveTo(plotX, plotY + plotH * 0.5);
      ctx.lineTo(plotX + plotW, plotY + plotH * 0.5);
      ctx.stroke();

      ctx.strokeStyle = axisColor;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(plotX, baseY);
      ctx.lineTo(plotX + plotW, baseY);
      ctx.stroke();

      const lostPattern = createHatchedPattern(ctx, cLost, 'rgba(220,38,38,0.14)');

      const groups = [
        {
          title: 'Before',
          cx: plotX + plotW * 0.24,
          bars: [
            { val: d.ke1Before, color: c1, hatched: false },
            { val: d.ke2Before, color: c2, hatched: false },
            { val: d.keTotBefore, color: cTotE, hatched: false }
          ]
        },
        {
          title: 'After (Live)',
          cx: plotX + plotW * 0.71,
          bars: [
            { val: d.ke1After, color: c1, hatched: false },
            { val: d.ke2After, color: c2, hatched: false },
            { val: d.keTotAfter, color: cTotE, hatched: false },
            { val: Math.max(0, d.keLost), color: cLost, hatched: true }
          ]
        }
      ];

      const barW = Math.min(22, Math.max(9, plotW * 0.075));
      const barGap = 4;

      for (const g of groups) {
        const totalGW = g.bars.length * barW + (g.bars.length - 1) * barGap;
        const startX = g.cx - totalGW * 0.5;

        for (let i = 0; i < g.bars.length; i++) {
          const b = g.bars[i];
          const bx = startX + i * (barW + barGap);
          const hPx = (Math.max(0, b.val) / keMax) * (plotH - 14);
          const by = baseY - hPx;

          if (b.hatched) {
            ctx.fillStyle = lostPattern;
            ctx.fillRect(bx, by, barW, Math.max(1.5, hPx));
            ctx.strokeStyle = b.color;
            ctx.lineWidth = 1.3;
            ctx.strokeRect(bx, by, barW, Math.max(1.5, hPx));
          } else {
            ctx.fillStyle = b.color;
            ctx.fillRect(bx, by, barW, Math.max(1.5, hPx));
          }

          ctx.font = '600 9.5px ui-monospace, monospace';
          ctx.fillStyle = b.hatched ? cLost : textColor;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(b.val >= 100 ? b.val.toFixed(0) : b.val.toFixed(1), bx + barW * 0.5, by - 2);
        }

        ctx.font = '700 10.5px Inter, sans-serif';
        ctx.fillStyle = mutedColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillText(g.title, g.cx, box.y + box.h - 4);
      }
    }

    ctx.restore();
  }

  function destroy() {
    if (ro) ro.disconnect();
  }

  resize();

  return {
    update,
    resize,
    destroy
  };
}
