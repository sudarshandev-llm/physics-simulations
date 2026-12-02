# Physics Interactive Lab

> *"What if our mentors used live physics simulations instead of static drawings — complete with an inbuilt writing board right on top of the canvas?"*

A zero-build, offline-capable interactive physics simulation suite built with vanilla HTML, CSS, ES modules, Canvas 2D, and local Three.js (`r170`) for students, teachers, and mentors across **Foundation**, **Core**, and **Advanced** levels (**Human Coded:** 56% • **AI Used:** 44% — Gemini CLI 4 Hydrogen).

- **Live Site (Vercel):** https://physicssimulation-sand.vercel.app/
- **GitHub Pages:** https://sudarshandev-llm.github.io/physics-simulations/

## Why I Built This

I imagined a classroom where mentors don't just draw static diagrams on a board — instead, they run accurate real-time simulations (`RK4` and adaptive `DOPRI5(4)`) and annotate directly on top of them using an **inbuilt Smartboard Writing Board** (Pen, Eraser, Color Swatches, Custom Color Picker, Stroke Sizes, Undo/Clear) and **Projector Mode**.

## Interactive Simulations (Live)

### Mechanics (`/sites/mechanics/`)
- **Vector Addition & Resolution** (`/sites/mechanics/sims/vectors/`) — 2D components, head-to-tail & parallelogram addition, dot product
- **Projectile Motion** (`/sites/mechanics/sims/projectile/`) — Parabolic trajectories, range, cliff launches, quadratic air drag
- **Block on an Incline** (`/sites/mechanics/sims/incline/`) — Two-segment track, static/kinetic friction, live free-body diagram
- **Atwood Machine** (`/sites/mechanics/sims/atwood/`) — Coupled pulley dynamics, rope tension, pulley inertia, energy conservation
- **1D Collisions** (`/sites/mechanics/sims/collisions-1d/`) — Elastic & inelastic collisions, coefficient of restitution, momentum
- **Vertical Circle** (`/sites/mechanics/sims/vertical-circle/`) — String, rigid rod, loop track, water bucket, slack-string release

### Gravitation & Orbits (`/sites/gravity/`)
- **Gravitation & Orbits** (`/sites/gravity/sims/orbits/`) — Adaptive `DOPRI5(4)` orbits, Kepler's 3 laws, escape velocity, Hohmann transfers, real satellite presets (ISS, GPS, GEO, Molniya, Moon), and a **3D Earth view** built with Three.js and NASA-derived Earth textures (day, night city lights, ocean specular mask, normal map, clouds, and atmosphere Fresnel shader).

## Planning & Coming Soon

- **Waves & Oscillations** — Simple harmonic motion, damped & driven oscillators, standing waves, Doppler effect
- **Thermodynamics** — Ideal gas kinetics, PV indicator diagrams, isothermal & adiabatic cycles, heat engines
- **Electromagnetism** — Electric fields, Gauss & Kirchhoff circuits, RC/RLC transients, magnetic induction
- **Optics & Modern Physics** — Ray tracing, interference & diffraction, photoelectric effect, atomic transitions

## Running Locally

Because the site uses native ES modules (`<script type="module">`) and a Service Worker, serve the monorepo root over HTTP:

```bash
npx serve .
# or
python -m http.server 4173 --bind 127.0.0.1
```

Then open `http://127.0.0.1:4173/`.

## Verifying Physics Accuracy

Open `/tests/energy.test.html` or `/tests/orbits.test.html` in a browser to run automated energy conservation (`< 0.01%`), angular momentum, and analytic formula checks.

## Adding a New Simulation & Regenerating the Sitemap

1. Follow [`docs/NEW_SIMULATION.md`](./docs/NEW_SIMULATION.md) to create `/sites/<category>/sims/<sim-name>/index.html` with SEO `<head>` tags, JSON-LD, and educational content.
2. Add the new assets to [`sw.js`](./sw.js) and bump `CACHE_NAME`.
3. Regenerate [`sitemap.xml`](./sitemap.xml) automatically:
   ```bash
   node scripts/generate-sitemap.js
   ```

## Suggested GitHub Topics

`physics`, `simulation`, `javascript`, `education`, `interactive`, `physics-simulations`, `threejs`

---

**Production by Sudarshan Hadmode**
