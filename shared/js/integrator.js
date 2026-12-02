/**
 * integrator.js — 4th-order Runge-Kutta (RK4) ODE integrator and fixed-timestep runner.
 *
 * Designed for zero per-step object/array allocations in the physics hot loop.
 *
 * API:
 *   DEFAULT_FIXED_DT = 1 / 240
 *   createRK4Workspace(dim) -> { k1, k2, k3, k4, tmp }
 *   rk4Step(y, t, dt, derivFn, workspace, params) -> void (mutates y in place)
 *   createFixedStepper({ fixedDt, maxFrameDt, onStep }) -> stepper controller
 */

export const DEFAULT_FIXED_DT = 1 / 240;

/**
 * Pre-allocates scratch buffers for an n-dimensional state vector.
 * @param {number} dim Number of state variables
 */
export function createRK4Workspace(dim) {
  return {
    k1: new Float64Array(dim),
    k2: new Float64Array(dim),
    k3: new Float64Array(dim),
    k4: new Float64Array(dim),
    tmp: new Float64Array(dim)
  };
}

/**
 * Advances state array `y` in place by one RK4 step of size `dt`.
 *
 * @param {Float64Array|number[]} y State vector (mutated in place)
 * @param {number} t Current simulation time
 * @param {number} dt Fixed timestep
 * @param {(y: Float64Array|number[], t: number, out: Float64Array, params: any) => void} derivFn
 * @param {{ k1: Float64Array, k2: Float64Array, k3: Float64Array, k4: Float64Array, tmp: Float64Array }} ws
 * @param {any} params Simulation parameters passed straight to derivFn
 */
export function rk4Step(y, t, dt, derivFn, ws, params) {
  const n = y.length;
  const { k1, k2, k3, k4, tmp } = ws;
  const halfDt = 0.5 * dt;

  // k1 = f(t, y)
  derivFn(y, t, k1, params);

  // k2 = f(t + dt/2, y + (dt/2)*k1)
  for (let i = 0; i < n; i++) {
    tmp[i] = y[i] + halfDt * k1[i];
  }
  derivFn(tmp, t + halfDt, k2, params);

  // k3 = f(t + dt/2, y + (dt/2)*k2)
  for (let i = 0; i < n; i++) {
    tmp[i] = y[i] + halfDt * k2[i];
  }
  derivFn(tmp, t + halfDt, k3, params);

  // k4 = f(t + dt, y + dt*k3)
  for (let i = 0; i < n; i++) {
    tmp[i] = y[i] + dt * k3[i];
  }
  derivFn(tmp, t + dt, k4, params);

  // y_next = y + (dt/6) * (k1 + 2*k2 + 2*k3 + k4)
  const dtSixth = dt / 6;
  for (let i = 0; i < n; i++) {
    y[i] += dtSixth * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
  }
}

/**
 * Creates a fixed-timestep accumulator loop decoupled from display frame rate.
 *
 * @param {object} opts
 * @param {number} [opts.fixedDt=1/240] Physics integration step in seconds
 * @param {number} [opts.maxFrameDt=0.1] Clamp to prevent spiral-of-death after tab switches
 * @param {(dt: number, simTime: number) => boolean|void} opts.onStep
 *        Called for each fixed substep; return false to halt further steps in this frame.
 */
export function createFixedStepper({ fixedDt = DEFAULT_FIXED_DT, maxFrameDt = 0.1, onStep }) {
  let accumulator = 0;
  let simTime = 0;

  function advance(frameDt) {
    const clamped = frameDt > maxFrameDt ? maxFrameDt : (frameDt < 0 ? 0 : frameDt);
    accumulator += clamped;
    let steps = 0;

    while (accumulator >= fixedDt) {
      const keepGoing = onStep(fixedDt, simTime);
      simTime += fixedDt;
      accumulator -= fixedDt;
      steps += 1;
      if (keepGoing === false) {
        accumulator = 0;
        break;
      }
    }
    return steps;
  }

  /**
   * Advances an exact deterministic number of substeps covering `duration` (e.g., 1/60 s).
   * @param {number} duration
   */
  function stepExact(duration) {
    const count = Math.max(1, Math.round(duration / fixedDt));
    for (let i = 0; i < count; i++) {
      const keepGoing = onStep(fixedDt, simTime);
      simTime += fixedDt;
      if (keepGoing === false) break;
    }
    accumulator = 0;
    return count;
  }

  function reset() {
    accumulator = 0;
    simTime = 0;
  }

  return {
    fixedDt,
    advance,
    stepExact,
    reset,
    getSimTime: () => simTime
  };
}

/**
 * Pre-allocates scratch buffers for Dormand-Prince 5(4) adaptive ODE integration.
 */
export function createDOPRI54Workspace(dim) {
  return {
    k1: new Float64Array(dim),
    k2: new Float64Array(dim),
    k3: new Float64Array(dim),
    k4: new Float64Array(dim),
    k5: new Float64Array(dim),
    k6: new Float64Array(dim),
    k7: new Float64Array(dim),
    y5: new Float64Array(dim),
    tmp: new Float64Array(dim)
  };
}

/**
 * Attempts one Dormand-Prince 5(4) adaptive step of size `dt`.
 * Returns { accepted: boolean, nextDt: number, error: number }.
 * Mutates `y` in place ONLY when accepted.
 */
export function dopri54Step(y, t, dt, derivFn, ws, params, rtol = 1e-10, atol = 1e-12) {
  const n = y.length;
  const { k1, k2, k3, k4, k5, k6, k7, y5, tmp } = ws;

  derivFn(y, t, k1, params);

  for (let i = 0; i < n; i++) tmp[i] = y[i] + dt * (0.2 * k1[i]);
  derivFn(tmp, t + 0.2 * dt, k2, params);

  for (let i = 0; i < n; i++) tmp[i] = y[i] + dt * (0.075 * k1[i] + 0.225 * k2[i]);
  derivFn(tmp, t + 0.3 * dt, k3, params);

  for (let i = 0; i < n; i++) {
    tmp[i] = y[i] + dt * ((44 / 45) * k1[i] - (56 / 15) * k2[i] + (32 / 9) * k3[i]);
  }
  derivFn(tmp, t + 0.8 * dt, k4, params);

  for (let i = 0; i < n; i++) {
    tmp[i] =
      y[i] +
      dt * ((19372 / 6561) * k1[i] - (25360 / 2187) * k2[i] + (64448 / 6561) * k3[i] - (212 / 729) * k4[i]);
  }
  derivFn(tmp, t + (8 / 9) * dt, k5, params);

  for (let i = 0; i < n; i++) {
    tmp[i] =
      y[i] +
      dt *
        ((9017 / 3168) * k1[i] -
          (355 / 33) * k2[i] +
          (46732 / 5247) * k3[i] +
          (49 / 176) * k4[i] -
          (5103 / 18656) * k5[i]);
  }
  derivFn(tmp, t + dt, k6, params);

  for (let i = 0; i < n; i++) {
    y5[i] =
      y[i] +
      dt *
        ((35 / 384) * k1[i] +
          (500 / 1113) * k3[i] +
          (125 / 192) * k4[i] -
          (2187 / 6784) * k5[i] +
          (11 / 84) * k6[i]);
  }
  derivFn(y5, t + dt, k7, params);

  let errSq = 0;
  for (let i = 0; i < n; i++) {
    const e =
      dt *
      ((71 / 57600) * k1[i] -
        (71 / 16695) * k3[i] +
        (71 / 1920) * k4[i] -
        (17253 / 339200) * k5[i] +
        (22 / 525) * k6[i] -
        (1 / 40) * k7[i]);
    const scale = atol + rtol * Math.max(Math.abs(y[i]), Math.abs(y5[i]));
    const ratio = e / scale;
    errSq += ratio * ratio;
  }

  const err = Math.sqrt(errSq / n);
  if (err <= 1 || !Number.isFinite(err)) {
    if (err <= 1) {
      for (let i = 0; i < n; i++) y[i] = y5[i];
      const fac = err < 1e-16 ? 5.0 : Math.min(5.0, Math.max(0.2, 0.9 * Math.pow(err, -0.2)));
      return { accepted: true, nextDt: dt * fac, error: err };
    }
    return { accepted: false, nextDt: dt * 0.5, error: err };
  }

  const fac = Math.max(0.1, 0.9 * Math.pow(err, -0.25));
  return { accepted: false, nextDt: dt * fac, error: err };
}

