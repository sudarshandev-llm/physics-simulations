# Adding a New Simulation

Every simulation in this monorepo uses the shared modules in `/shared` and follows the pattern established by `/sites/mechanics/sims/atwood`.

## 1. Folder Layout

To create a new simulation (for example, `projectile` under `mechanics`):

```text
/sites/<site-name>/sims/<sim-slug>/
  index.html
  <sim-slug>.js
  <sim-slug>.css
```

And add a link card inside `/sites/<site-name>/index.html` under the matching chapter card.

> **Difficulty & Naming Rule:** Only label content using the three difficulty levels: **Foundation**, **Core**, and **Advanced**. Do not reference exam names anywhere in UI copy or problems.

---

## 2. Simulation Module Contract (`<sim-slug>.js`)

Export these standard symbols so physics tests, presets, and UI remain modular and decoupled:

### `defineParams()`
Returns a schema object compatible with `decodeStateFromURL` and `syncURLState`:
```js
export function defineParams() {
  return {
    m1: { type: 'number', min: 0.1, max: 10, step: 0.1, default: 3, precision: 2 },
    showWeight: { type: 'boolean', default: true }
    // ...
  };
}
```

### `createState(params)` & `resetState(state, params)`
Pre-allocate all typed arrays (`Float64Array`), RK4 workspaces (`createRK4Workspace(dim)`), and reusable graph tuple arrays inside `createState` so the hot physics/render loop performs **zero per-frame heap allocations**.

### `step(state, dt, params, options)`
Advances the simulation state by one fixed timestep (`dt = 1 / 240` s) using `rk4Step` from `/shared/js/integrator.js`:
- Mutate `state.y` in place via `rk4Step(state.y, state.t, dt, derivFn, state.rk4ws, params)`.
- Respect `options.checkStops` so unit/energy tests can disable boundary stops and run 60-second conservation checks.
- Return `false` if a boundary/stop is reached and the loop should auto-pause.

### `draw(ctx, state, layout, opts)`
Renders onto HTML Canvas 2D:
- Set transform with `ctx.setTransform(layout.dpr, 0, 0, layout.dpr, 0, 0)` for crisp HiDPI rendering.
- Read cached CSS theme colors (do not call `getComputedStyle` inside the frame loop).
- Support `opts.toggles` (vector overlays, labels, compare ghost overlay) and `opts.projector` font scaling.
- Use semantic vector colors from `/shared/js/vectors.js`:
  - **Weight / Gravity:** Red (`--vec-weight`)
  - **Tension / Normal:** Blue (`--vec-tension`)
  - **Velocity:** Green (`--vec-velocity`)
  - **Acceleration:** Orange (`--vec-accel`)
  - **Net Force:** Violet (`--vec-netforce`)

### `getGraphData(state)`
Returns pre-allocated numeric arrays for `createLiveGraph` instances without creating new objects per frame.

### `presets`
Array of `{ id, label, params }` objects populating the Presets dropdown.

### `problems`
JSON-compatible array of practice problems with `{ id, level, title, question, setupParams, inputs, hint, solutionHtml }`. Use only `'Foundation'`, `'Core'`, or `'Advanced'` for `level`.

---

## 3. Shared Library Reference

| Module | Purpose |
| :--- | :--- |
| `/shared/js/integrator.js` | `createRK4Workspace`, `rk4Step`, and `createFixedStepper` (`dt = 1/240` s) |
| `/shared/js/simLoop.js` | `requestAnimationFrame` transport loop (`play`, `pause`, `reset`, `stepFrame`, `setSpeed`) |
| `/shared/js/graph.js` | Canvas 2D multi-series live graph with auto-scale, ghost compare traces, and hover/touch crosshair |
| `/shared/js/vectors.js` | Scaled arrow renderer (`drawVector`, `scaleVectorLength`), collision-avoiding labeler (`createVectorLabeler`), semantic colors (`getVectorColors`) |
| `/shared/js/controls.js` | 44px touch-friendly slider+number pairs, toggles, and dropdowns |
| `/shared/js/urlState.js` | Shareable URL query encoding/decoding (`decodeStateFromURL`, `copyShareURL`) |
| `/shared/js/projector.js` | Classroom projector mode (large fonts, high contrast, fullscreen, simplified controls) |
| `/shared/js/recorder.js` | PNG screenshot (`captureCanvasPNG`) and WebM clip capture (`createCanvasRecorder`) |
| `/shared/js/format.js` | Consistent unit & fixed-decimal formatting |
| `/shared/css/theme.css` | Light/dark/projector design tokens and semantic color variables |
| `/shared/css/layout.css` | Responsive mobile-first simulation page grid, cards, tabs, and buttons |

---

## 4. Label and Vector Rules

1. **Batch Collision Avoidance (`createVectorLabeler`)**: Every simulation canvas with vectors must instantiate a `createVectorLabeler(name)`, call `labeler.beginFrame({ bounds, obstacles, labelBg, projector })` before drawing vectors, pass `labeler` into every `drawVector(...)` call, and call `labeler.endFrame(ctx)` afterward so labels never overlap each other, objects, or canvas edges.
2. **Short Labels on Canvas, Full Values in Readouts / FBD / Hover**: Pass concise `shortLabel` strings (`"N"`, `"mg"`, `"f"`, `"a"`, `"v"`) and full numeric `fullLabel` strings (`"N = 42.4 N"`) to `drawVector`. Full values appear on pointer hover/tap (`labeler.setPointer(x, y)`), in Projector mode, or in dedicated Free-Body Diagram panels (`forceFullLabel: true`), while live numeric readouts live in DOM panels with matching color swatches.
3. **Distinct Vector Anchors**: Start forces at physically meaningful points so arrows do not stack on one pixel (e.g., weight at center of mass, normal at contact center, friction at contact edge, velocity/acceleration offset clear of the body).
4. **Obstacles & Global Vector Scale**: Register scene geometry (`obb`, `circle`, `aabb`) in `obstacles` during `beginFrame`. Use `scaleVectorLength(mag, pxPerUnit, minPx, maxPx)` with a single global scale per sim and hide near-zero vectors (`scaleVectorLength` returns `0`).
5. **Debug Flag**: Test every parameter preset and mobile/projector viewport with `?debug=labels` appended to the URL and verify zero overlaps in `window.__labelDebugReports`.

---

## 5. Checklist Before Shipping a New Sim

1. Verify `dt = 1/240` s RK4 integration conserves energy within `< 0.01%` over 60 simulated seconds with dissipation set to zero.
2. Check mobile layout (`~360–375 px` width) and desktop layout (`~1280 px` width); verify all interactive targets are at least `44px`.
3. Add the new simulation's HTML/JS/CSS relative paths to `RELATIVE_ASSETS` in `/sw.js` so it works offline.
4. Test `Space` (Play/Pause), `R` (Reset), `ArrowRight` (Step), and `P` (Projector) keyboard shortcuts and Share URL restoration.
5. Run `?debug=labels` across presets and boundary configurations and verify zero label overlaps.
