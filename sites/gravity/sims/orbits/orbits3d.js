/**
 * orbits3d.js — Realistic 3D Earth & Keplerian Orbital Renderer (Three.js r170)
 *
 * Uses local /shared/vendor/three.module.min.js + OrbitControls.js and
 * local textures in /shared/assets/earth/ (8k day on desktop, 4k fallback on mobile).
 */

import * as THREE from '../../../../shared/vendor/three.module.min.js';
import { OrbitControls } from '../../../../shared/vendor/OrbitControls.js';

const EARTH_ASSETS = '../../../../shared/assets/earth/';
const TAU = Math.PI * 2;
const SIDEREAL_DAY_S = 86164;

function keplerEFromM(M, e) {
  let m = ((M % TAU) + TAU) % TAU;
  let E = e > 0.8 ? Math.PI : m;
  for (let i = 0; i < 12; i++) {
    E -= (E - e * Math.sin(E) - m) / (1 - e * Math.cos(E));
  }
  return E;
}

export function createOrbits3D(containerEl) {
  const isMobile =
    /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ||
    Math.min(window.screen?.width || 1280, window.screen?.height || 800) < 768;

  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: !isMobile, alpha: false, powerPreference: 'high-performance' });
  } catch {
    return { isSupported: false, setActive: () => {}, resize: () => {}, resetView: () => {}, update: () => {}, dispose: () => {} };
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 1.5 : 2));
  containerEl.innerHTML = '';
  containerEl.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x02050b);

  const camera = new THREE.PerspectiveCamera(45, 1.5, 0.1, 1000);
  camera.position.set(0, 4.8, 8.2);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 2.2;
  controls.maxDistance = 60;

  // Fixed Sun direction & lighting
  const SUN = new THREE.Vector3(1, 0.25, 0.6).normalize();
  const sunLight = new THREE.DirectionalLight(0xffffff, 1.25);
  sunLight.position.copy(SUN).multiplyScalar(50);
  scene.add(sunLight, new THREE.AmbientLight(0x223344, 0.55));

  const sunArrow = new THREE.ArrowHelper(SUN, new THREE.Vector3(0, 0, 0), 2.6, 0xfacc15, 0.24, 0.13);
  sunArrow.visible = false;
  scene.add(sunArrow);

  // Starfield
  {
    const n = isMobile ? 1200 : 2400;
    const p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const u = Math.random() * 2 - 1;
      const th = Math.random() * TAU;
      const r = Math.sqrt(1 - u * u);
      p[i * 3] = r * Math.cos(th) * 380;
      p[i * 3 + 1] = u * 380;
      p[i * 3 + 2] = r * Math.sin(th) * 380;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    scene.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.35, sizeAttenuation: false })));
  }

  // ---- Earth Group (tilted 23.44°, spinning at sidereal rate, clouds r=1.01, Fresnel atm) ----
  const tiltGroup = new THREE.Group();
  tiltGroup.rotation.z = (23.44 * Math.PI) / 180;
  scene.add(tiltGroup);

  const maxAniso = Math.min(isMobile ? 2 : 8, renderer.capabilities.getMaxAnisotropy() || 1);
  const texLoader = new THREE.TextureLoader();
  function loadTex(file, srgb = false) {
    const t = texLoader.load(EARTH_ASSETS + file);
    t.anisotropy = maxAniso;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  const dayTex = loadTex(isMobile ? 'earth_day_4k.jpg' : 'earth_day_8k.jpg', true);
  const nightTex = loadTex('earth_night.png', true);
  const specTex = loadTex('earth_specular.jpg', false);
  const normTex = loadTex('earth_normal.jpg', false);
  const cloudTex = loadTex('earth_clouds.png', true);

  const earthGeo = new THREE.SphereGeometry(1, isMobile ? 64 : 96, isMobile ? 48 : 64);
  const earthShaderMat = new THREE.ShaderMaterial({
    uniforms: {
      dayMap: { value: dayTex },
      nightMap: { value: nightTex },
      specMap: { value: specTex },
      normalMap: { value: normTex },
      sunDir: { value: SUN }
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        vUv = uv;
        vN = normalize(mat3(modelMatrix) * normal);
        vW = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.0);
      }
    `,
    fragmentShader: `
      uniform sampler2D dayMap, nightMap, specMap, normalMap;
      uniform vec3 sunDir;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        vec3 baseN = normalize(vN);
        vec3 upRef = abs(baseN.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(upRef, baseN));
        vec3 B = cross(baseN, T);
        vec3 mapN = texture2D(normalMap, vUv).xyz * 2.0 - 1.0;
        vec3 n = normalize(baseN + (T * mapN.x + B * mapN.y) * 0.35);

        float nl = dot(n, sunDir);
        vec3 dc = texture2D(dayMap, vUv).rgb;
        vec3 nc = texture2D(nightMap, vUv).rgb;
        float sp = texture2D(specMap, vUv).r;

        float lit = smoothstep(-0.10, 0.22, nl);
        vec3 V = normalize(cameraPosition - vW);
        vec3 H = normalize(sunDir + V);
        float spec = pow(max(dot(n, H), 0.0), 70.0) * sp * lit * 0.7;
        float tw = smoothstep(-0.14, 0.0, nl) * (1.0 - smoothstep(0.0, 0.25, nl));

        vec3 col = mix(nc * 1.45 + dc * 0.025, dc * (0.06 + max(nl, 0.0) * 1.15), lit);
        col += spec + vec3(1.0, 0.45, 0.2) * tw * 0.14;

        float rim = pow(1.0 - max(dot(baseN, V), 0.0), 3.0);
        col += vec3(0.22, 0.50, 0.95) * rim * 0.48 * clamp(nl + 0.35, 0.0, 1.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });

  const nonEarthMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.55, metalness: 0.08 });
  const earthMesh = new THREE.Mesh(earthGeo, earthShaderMat);
  tiltGroup.add(earthMesh);

  const cloudsGeo = new THREE.SphereGeometry(1.01, isMobile ? 48 : 72, isMobile ? 36 : 54);
  const cloudsMat = new THREE.MeshLambertMaterial({ map: cloudTex, transparent: true, depthWrite: false, opacity: 0.85 });
  const cloudsMesh = new THREE.Mesh(cloudsGeo, cloudsMat);
  tiltGroup.add(cloudsMesh);

  const atmGeo = new THREE.SphereGeometry(1.09, 48, 36);
  const atmMat = new THREE.ShaderMaterial({
    transparent: true,
    side: THREE.BackSide,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: 'varying vec3 n; void main(){ n = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec3 n; void main(){ float i = pow(max(0.0, 0.72 - dot(n, vec3(0.0, 0.0, 1.0))), 3.0); gl_FragColor = vec4(0.25, 0.55, 1.0, 1.0) * i * 1.55; }'
  });
  const atmMesh = new THREE.Mesh(atmGeo, atmMat);
  scene.add(atmMesh);

  // ---- Orbit Objects ----
  const orbitGroup = new THREE.Group();
  scene.add(orbitGroup);

  const predGeo = new THREE.BufferGeometry();
  const predMat = new THREE.LineBasicMaterial({ vertexColors: true });
  const predLine = new THREE.Line(predGeo, predMat);
  orbitGroup.add(predLine);

  const wedgesGeo = new THREE.BufferGeometry();
  const wedgesMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.36,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const wedgesMesh = new THREE.Mesh(wedgesGeo, wedgesMat);
  wedgesMesh.visible = false;
  orbitGroup.add(wedgesMesh);

  const mkMarker = (color) => new THREE.Mesh(new THREE.SphereGeometry(0.055, 12, 8), new THREE.MeshBasicMaterial({ color }));
  const periMarker = mkMarker(0xffd24a);
  const apoMarker = mkMarker(0x9a7bff);
  const focus2Marker = mkMarker(0x888888);
  orbitGroup.add(periMarker, apoMarker, focus2Marker);

  const trailGeo = new THREE.BufferGeometry();
  const trailMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 });
  const trailLine = new THREE.Line(trailGeo, trailMat);
  orbitGroup.add(trailLine);

  // Satellite model with solar panels
  const satMesh = new THREE.Group();
  satMesh.add(new THREE.Mesh(
    new THREE.BoxGeometry(0.075, 0.075, 0.11),
    new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 0.8, roughness: 0.3 })
  ));
  for (const sx of [-1, 1]) {
    const panel = new THREE.Mesh(
      new THREE.BoxGeometry(0.17, 0.006, 0.075),
      new THREE.MeshStandardMaterial({ color: 0x1b3a8a, metalness: 0.5, roughness: 0.35 })
    );
    panel.position.x = sx * 0.135;
    satMesh.add(panel);
  }
  orbitGroup.add(satMesh);

  const velArrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 1, 0x2ad4c4, 0.14, 0.08);
  const forceArrow = new THREE.ArrowHelper(new THREE.Vector3(-1, 0, 0), new THREE.Vector3(), 1, 0xff5a4d, 0.14, 0.08);
  orbitGroup.add(velArrow, forceArrow);

  let rafId = 0;
  let active = false;
  let lastWedgeSig = '';
  let lastOrbitSig = '';

  function renderLoop() {
    if (!active) return;
    controls.update();
    renderer.render(scene, camera);
    rafId = requestAnimationFrame(renderLoop);
  }

  function resize() {
    const rect = containerEl.getBoundingClientRect();
    if (rect.width < 10 || rect.height < 10) return;
    camera.aspect = rect.width / rect.height;
    camera.updateProjectionMatrix();
    renderer.setSize(rect.width, rect.height, false);
  }

  function setActive(on) {
    active = Boolean(on);
    if (active) {
      resize();
      if (!rafId) rafId = requestAnimationFrame(renderLoop);
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function resetView() {
    camera.position.set(0, 4.8, 8.2);
    controls.target.set(0, 0, 0);
    controls.update();
  }

  function update({
    R,
    bodyId,
    bodyColor,
    simTime = 0,
    isClassroom = false,
    x,
    y,
    vx,
    vy,
    speed,
    tiltDeg,
    trailX,
    trailY,
    trailHead = 0,
    trailCount,
    analytic,
    predPts,
    showVel,
    showForce,
    showWedges = false,
    showSunArrow = false
  }) {
    if (!active) return;
    const unitScale = 1 / Math.max(1e-9, R);
    const isEarth = bodyId === 'earth';

    earthMesh.material = isEarth ? earthShaderMat : nonEarthMat;
    if (!isEarth) nonEarthMat.color.set(bodyColor || '#94a3b8');
    cloudsMesh.visible = isEarth;
    atmMesh.visible = isEarth;
    sunArrow.visible = Boolean(showSunArrow);

    // Sidereal spin (86164 s in SI; smooth rotation in classroom units)
    const spin = isClassroom ? simTime * 0.25 : (simTime / SIDEREAL_DAY_S) * TAU;
    earthMesh.rotation.y = spin;
    cloudsMesh.rotation.y = spin * 1.04;

    orbitGroup.rotation.x = (tiltDeg * Math.PI) / 180;

    // Satellite position & orientation on XZ plane
    const sx = x * unitScale;
    const sz = -y * unitScale;
    satMesh.position.set(sx, 0, sz);
    if (speed > 1e-6) {
      satMesh.rotation.y = Math.atan2(vy, vx);
    }

    // Fading trail (oldest -> dim, newest -> bright)
    if (trailCount > 1) {
      const step = Math.max(1, Math.floor(trailCount / 200));
      const maxLen = trailX.length;
      const start = (trailHead - trailCount + maxLen) % maxLen;
      const pts = [];
      const cols = [];
      for (let i = 0; i < trailCount; i += step) {
        const idx = (start + i) % maxLen;
        pts.push(trailX[idx] * unitScale, 0, -trailY[idx] * unitScale);
        const f = 0.15 + 0.85 * (i / trailCount);
        cols.push(0.25 * f, 0.78 * f, 1.0 * f);
      }
      pts.push(sx, 0, sz);
      cols.push(0.95, 0.98, 1.0);
      trailGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      trailGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    } else {
      trailGeo.setAttribute('position', new THREE.Float32BufferAttribute([], 3));
    }

    // Speed-coloured orbit line + perigee/apogee/focus2 markers + 12 equal-time wedges
    if (analytic && Number.isFinite(analytic.a) && analytic.e < 0.999) {
      const aR = analytic.a * unitScale;
      const e = analytic.e;
      const wArg = analytic.argPeriapsis || 0;
      const cosW = Math.cos(wArg);
      const sinW = Math.sin(wArg);
      const toOrbXZ = (ox, oy) => [ox * cosW - oy * sinW, 0, -(ox * sinW + oy * cosW)];

      const rpR = analytic.rp * unitScale;
      const raR = analytic.ra * unitScale;
      periMarker.visible = true;
      apoMarker.visible = true;
      periMarker.position.set(...toOrbXZ(rpR, 0));
      apoMarker.position.set(...toOrbXZ(-raR, 0));
      focus2Marker.visible = e > 0.01;
      focus2Marker.position.set(...toOrbXZ(-2 * aR * e, 0));

      const sig = `${aR.toFixed(3)}_${e.toFixed(3)}_${wArg.toFixed(3)}`;
      if (sig !== lastOrbitSig) {
        lastOrbitSig = sig;
        const N = 200;
        const P = new Float32Array((N + 1) * 3);
        const C = new Float32Array((N + 1) * 3);
        const col = new THREE.Color();
        const b = aR * Math.sqrt(Math.max(1e-6, 1 - e * e));
        const vpInv = 1 / rpR;
        const vaInv = 1 / raR;
        for (let i = 0; i <= N; i++) {
          const E = (i / N) * TAU;
          const ox = aR * (Math.cos(E) - e);
          const oy = b * Math.sin(E);
          const [px, py, pz] = toOrbXZ(ox, oy);
          P[i * 3] = px; P[i * 3 + 1] = py; P[i * 3 + 2] = pz;
          const rNow = aR * (1 - e * Math.cos(E));
          const speedRatio = e < 1e-4 ? 0.5 : (1 / rNow - vaInv) / (vpInv - vaInv);
          col.setHSL(0.62 - 0.62 * Math.max(0, Math.min(1, speedRatio)), 1, 0.55);
          C[i * 3] = col.r; C[i * 3 + 1] = col.g; C[i * 3 + 2] = col.b;
        }
        predGeo.setAttribute('position', new THREE.BufferAttribute(P, 3));
        predGeo.setAttribute('color', new THREE.BufferAttribute(C, 3));
      }

      wedgesMesh.visible = Boolean(showWedges);
      if (showWedges && sig !== lastWedgeSig) {
        lastWedgeSig = sig;
        const W = 12;
        const S = 12;
        const pts = [];
        const cols = [];
        const b = aR * Math.sqrt(Math.max(1e-6, 1 - e * e));
        for (let k = 0; k < W; k++) {
          const c = k % 2 ? [0.2, 0.8, 0.9] : [1.0, 0.75, 0.2];
          let prev = null;
          for (let s = 0; s <= S; s++) {
            const Mk = ((k + s / S) / W) * TAU;
            const E = keplerEFromM(Mk, e);
            const p = toOrbXZ(aR * (Math.cos(E) - e), b * Math.sin(E));
            if (prev) {
              pts.push(0, 0, 0, ...prev, ...p);
              for (let q = 0; q < 3; q++) cols.push(...c);
            }
            prev = p;
          }
        }
        wedgesGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
        wedgesGeo.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
      }
    } else {
      periMarker.visible = false;
      apoMarker.visible = false;
      focus2Marker.visible = false;
      wedgesMesh.visible = false;
      if (predPts && predPts.length > 2) {
        const P = new Float32Array(predPts.length * 3);
        const C = new Float32Array(predPts.length * 3);
        predPts.forEach((pt, i) => {
          P[i * 3] = pt.x * unitScale; P[i * 3 + 1] = 0; P[i * 3 + 2] = -pt.y * unitScale;
          C[i * 3] = 0.38; C[i * 3 + 1] = 0.65; C[i * 3 + 2] = 0.98;
        });
        predGeo.setAttribute('position', new THREE.BufferAttribute(P, 3));
        predGeo.setAttribute('color', new THREE.BufferAttribute(C, 3));
      }
    }

    // Clamped Velocity & Gravity Arrows
    velArrow.visible = Boolean(showVel && speed > 1e-6);
    if (velArrow.visible) {
      velArrow.position.set(sx, 0, sz);
      velArrow.setDirection(new THREE.Vector3(vx / speed, 0, -vy / speed).normalize());
      const vRef = analytic?.vCirc || speed || 1;
      const vLen = Math.min(1.45, Math.max(0.45, 0.45 + 0.65 * (speed / vRef)));
      velArrow.setLength(vLen, 0.16, 0.09);
    }

    const rDist = Math.hypot(x, y);
    forceArrow.visible = Boolean(showForce && rDist > 1e-6);
    if (forceArrow.visible) {
      forceArrow.position.set(sx, 0, sz);
      forceArrow.setDirection(new THREE.Vector3(-x / rDist, 0, y / rDist).normalize());
      const rNorm = rDist * unitScale;
      const gLen = Math.min(1.35, Math.max(0.35, 0.35 + 1.0 / Math.max(0.5, rNorm * rNorm)));
      forceArrow.setLength(gLen, 0.16, 0.09);
    }
  }

  return {
    isSupported: true,
    setActive,
    resize,
    resetView,
    update,
    dispose: () => {
      setActive(false);
      controls.dispose();
      renderer.dispose();
    }
  };
}
