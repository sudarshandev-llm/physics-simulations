# Physics Interactive Lab (Monorepo)

A zero-build, offline-capable physics simulation suite built with vanilla HTML, CSS, and ES modules for students and mentors across **Foundation**, **Core**, and **Advanced** levels.

## Folder Structure

```text
/
├── index.html                      # Monorepo portal across physics sites
├── sw.js                           # Offline-first Service Worker
├── README.md
├── /docs
│   └── NEW_SIMULATION.md           # Template guide for adding simulations
├── /tests
│   └── energy.test.html            # 60-second RK4 energy conservation test suite
├── /shared
│   ├── /css
│   │   ├── theme.css               # Design tokens, light/dark, projector theme
│   │   └── layout.css              # Mobile-first responsive simulation layout
│   └── /js
│       ├── integrator.js           # Zero-allocation RK4 & fixed-timestep (1/240 s) loop
│       ├── simLoop.js              # Play, pause, reset, step (1/60 s), speed (0.1x–4x)
│       ├── graph.js                # Live Canvas 2D graphs with hover/touch crosshair
│       ├── vectors.js              # Scaled vector arrows & consistent semantic colors
│       ├── controls.js             # Accessible 44px slider+number pairs, toggles, selects
│       ├── urlState.js             # Encode/decode simulation parameters in URL query string
│       ├── projector.js            # Classroom projector mode + fullscreen
│       ├── recorder.js             # PNG screenshot & WebM MediaRecorder export
│       ├── smartboard.js           # Smartboard freehand pen annotation overlay
│       └── format.js               # Number & unit formatting helpers
└── /sites
    └── /mechanics
        ├── index.html              # Mechanics chapters homepage
        └── /sims
            ├── /atwood
            │   ├── index.html
            │   ├── atwood.js       # Atwood Machine physics, canvas, graphs, problems
            │   ├── customAtwood.js # Custom Mode compiler, KKT solver & workbench
            │   ├── demoPlayer.js   # Video-style visual auto-demo overlay
            │   └── atwood.css
            └── /projectile
                ├── index.html
                ├── projectile.js   # Projectile physics, canvas, graphs, problems
                ├── customProjectile.js # Custom Workbench (walls, hoops, wind, 2D sprites)
                ├── demoPlayer.js   # Video-style visual auto-demo overlay
                └── projectile.css
            └── /incline
                ├── index.html
                ├── incline.js      # Incline RK4 solver, static/kinetic friction, FBD, problems
                └── incline.css
```

## Running Locally

Because the site uses native ES modules (`<script type="module">`) and a Service Worker, serve the monorepo root over HTTP (do not open `index.html` via `file://`):

```bash
npx serve .
```

Then open:
- Portal: `http://localhost:3000/`
- Mechanics Home: `http://localhost:3000/sites/mechanics/`
- Atwood Machine Sim: `http://localhost:3000/sites/mechanics/sims/atwood/`
- Energy Conservation Test: `http://localhost:3000/tests/energy.test.html`

> Note: [`serve.json`](./serve.json) enables `"trailingSlash": true` so `npx serve .` preserves directory trailing slashes for relative ES module imports. Always run `npx serve .` inside the project root (`physics-sims`).

Alternatively, you can use Python's built-in static server:

```bash
python -m http.server 8080
```

## Verifying Physics Accuracy

1. Open `/tests/energy.test.html` in any browser to verify that the RK4 integrator (`dt = 1/240 s`) conserves total mechanical energy well within **0.01%** over **60 simulated seconds** (`14,400` substeps).
2. Or open DevTools Console on the Atwood Machine page and run:
   ```js
   runEnergyConservationTest()
   ```

## Deploying as a Static Site

Deploy the **monorepo root** (`/`) so `/shared` and `/sites` are served together. All asset and Service Worker paths are relative, so root domains and subpath hosting (like GitHub Pages) both work without configuration.

### Netlify
- **Build command:** *(leave empty)*
- **Publish directory:** `.`
- Or drag and drop the repository folder into Netlify Drop, or run `npx netlify-cli deploy --prod --dir=.`.

### Vercel
- **Framework Preset:** `Other`
- **Build Command:** *(leave empty)*
- **Output Directory:** `.`
- Or deploy via CLI from the monorepo root: `npx vercel --prod`.

### GitHub Pages
1. Push this repository to GitHub.
2. Go to **Settings → Pages → Build and deployment**.
3. Set **Source** to **Deploy from a branch**, select `main` and `/ (root)`, and click **Save**.
4. Your Mechanics site will be live at `https://<username>.github.io/<repo-name>/sites/mechanics/`.
