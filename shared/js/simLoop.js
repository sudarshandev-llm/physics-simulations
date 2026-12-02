/**
 * simLoop.js — Playback loop manager with play, pause, reset, single-frame step, and speed.
 *
 * API:
 *   createSimLoop({ onPhysicsFrame, onRender, onReset, onStateChange, stepDuration = 1/60 })
 *     .play(), .pause(), .toggle(), .reset(), .stepFrame(), .setSpeed(speed)
 *     .isPlaying(), .getSpeed(), .destroy()
 */

export function createSimLoop({
  onPhysicsFrame,
  onRender,
  onReset,
  onStateChange,
  stepDuration = 1 / 60
}) {
  let playing = false;
  let speed = 1;
  let rafId = 0;
  let lastTimestamp = 0;

  // Pre-allocated state payload to avoid frame allocation on notify
  const statusPayload = { playing: false, speed: 1 };

  function notify() {
    if (!onStateChange) return;
    statusPayload.playing = playing;
    statusPayload.speed = speed;
    onStateChange(statusPayload);
  }

  function tick(timestamp) {
    if (!playing) {
      rafId = 0;
      return;
    }

    if (lastTimestamp === 0) {
      lastTimestamp = timestamp;
    }
    // Clamp wall delta to avoid giant leaps on tab switches
    let rawDt = (timestamp - lastTimestamp) * 0.001;
    lastTimestamp = timestamp;
    if (rawDt > 0.1) rawDt = 0.1;
    if (rawDt < 0) rawDt = 0;

    const simDt = rawDt * speed;
    if (simDt > 0 && onPhysicsFrame) {
      const shouldContinue = onPhysicsFrame(simDt);
      if (shouldContinue === false) {
        playing = false;
        notify();
      }
    }

    if (onRender) {
      onRender();
    }

    if (playing) {
      rafId = requestAnimationFrame(tick);
    } else {
      rafId = 0;
    }
  }

  function play() {
    if (playing) return;
    playing = true;
    lastTimestamp = 0;
    notify();
    if (!rafId) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function pause() {
    if (!playing) return;
    playing = false;
    lastTimestamp = 0;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    notify();
    if (onRender) onRender();
  }

  function toggle() {
    if (playing) pause();
    else play();
  }

  function reset() {
    pause();
    if (onReset) onReset();
    if (onRender) onRender();
  }

  function stepFrame() {
    if (playing) pause();
    if (onPhysicsFrame) {
      onPhysicsFrame(stepDuration, true);
    }
    if (onRender) onRender();
  }

  function setSpeed(nextSpeed) {
    const clamped = Math.max(0.05, Math.min(4, Number(nextSpeed) || 1));
    speed = clamped;
    notify();
  }

  function destroy() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    playing = false;
  }

  return {
    play,
    pause,
    toggle,
    reset,
    stepFrame,
    setSpeed,
    isPlaying: () => playing,
    getSpeed: () => speed,
    destroy
  };
}
