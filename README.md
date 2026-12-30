# Physics Interactive Lab

Zero-build, offline-capable physics simulations (mechanics and 3D orbits) with `RK4`/`DOPRI5(4)` integrators and inbuilt smartboard annotation tools for students and teachers.

**Live Demo:** [https://physicssimulation-sand.vercel.app/](https://physicssimulation-sand.vercel.app/) · **GitHub Pages:** [https://sudarshandev-llm.github.io/physics-simulations/](https://sudarshandev-llm.github.io/physics-simulations/)

---

## Screenshots

| Home | Mechanics Hub | Gravitation & 3D Orbits |
| :---: | :---: | :---: |
| ![Physics Interactive Lab Home](images/home.png) | ![Mechanics Lab](images/mechanics.png) | ![3D Orbits](images/orbits.png) |

---

## Features

- **Mechanics Lab (`/sites/mechanics/`)**:
  - **Vector Addition & Resolution**: 2D components, head-to-tail and parallelogram addition, dot product.
  - **Projectile Motion**: Parabolic trajectories, range, cliff launches, quadratic air drag.
  - **Block on an Incline**: Two-segment track, static/kinetic friction, live free-body diagram.
  - **Atwood Machine**: Coupled pulley dynamics, rope tension, pulley inertia, energy conservation.
  - **1D Collisions**: Elastic and inelastic collisions, coefficient of restitution, momentum.
  - **Vertical Circle**: String, rigid rod, loop track, water bucket, slack-string release.
- **Gravitation & Orbits (`/sites/gravity/`)**: Adaptive `DOPRI5(4)` orbits, Kepler's laws, escape velocity, Hohmann transfers, satellite presets (ISS, GPS, GEO, Molniya, Moon), and a Three.js 3D Earth view with day/night, specular, normal, cloud, and atmosphere layers.
- **Classroom Tools**: Inbuilt Smartboard Writing Board (pen, eraser, swatches, stroke sizes, undo/clear) and Projector Mode.
- **Offline Support**: Service Worker caching (`sw.js`).
- **Verification Tests**: Browser tests at `/tests/energy.test.html` and `/tests/orbits.test.html`.

## Tech Stack

- **Core:** Vanilla HTML5, CSS3, ES6 Modules (zero build step)
- **Rendering:** HTML5 Canvas 2D and local Three.js (`r170`)
- **Offline:** Service Worker (`sw.js`)
- **Hosting:** Vercel (`physicssimulation-sand.vercel.app`)

## System Architecture

```mermaid
flowchart TB
    ROOT[index.html + Service Worker] --> MECH[/sites/mechanics/sims/*/]
    ROOT --> GRAV[/sites/gravity/sims/orbits/]
    MECH --> RK4[RK4 Integrator + Canvas 2D + Smartboard Overlay]
    GRAV --> DOPRI[Adaptive DOPRI5(4) Integrator + Three.js r170 3D Earth]
    TESTS[/tests/energy & orbits/] --> MECH & GRAV
```

## Getting Started

Serve the repository root over HTTP (required for ES modules and the Service Worker):

```bash
npx serve .
# or
python -m http.server 4173 --bind 127.0.0.1
```

Open `http://127.0.0.1:4173/`.

To regenerate `sitemap.xml` after adding a simulation (see [`docs/NEW_SIMULATION.md`](docs/NEW_SIMULATION.md)):

```bash
node scripts/generate-sitemap.js
```

## What I Learned

_To be added by Sudarshan Hadmode._

## Credits

Created by Sudarshan Hadmode.

## License

License choice pending confirmation (default proposal: MIT — see Phase 3 review).
