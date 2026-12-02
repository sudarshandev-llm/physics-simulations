/**
 * projector.js — Classroom Projector Mode controller.
 *
 * Scales typography, increases contrast, hides secondary controls except Play/Pause/Reset,
 * hides formula panel by default, and manages Fullscreen API safely.
 *
 * API:
 *   initProjectorMode({ toggleBtns, targetRoot, onToggle }) -> { toggle, setEnabled, isEnabled }
 */

export function initProjectorMode({
  toggleBtns = [],
  targetRoot = document.documentElement,
  onToggle
} = {}) {
  let active = false;
  let hasFullscreen = false;

  function apply(next, manageFullscreen = true) {
    active = Boolean(next);
    if (active) {
      targetRoot.setAttribute('data-projector', 'true');
      if (manageFullscreen && targetRoot.requestFullscreen && !document.fullscreenElement) {
        targetRoot.requestFullscreen()
          .then(() => {
            if (!active) {
              // Exited projector before fullscreen finished entering
              hasFullscreen = false;
              if (document.fullscreenElement && document.exitFullscreen) {
                document.exitFullscreen().catch(() => {});
              }
              return;
            }
            hasFullscreen = true;
          })
          .catch(() => {
            hasFullscreen = false;
          });
      }
    } else {
      targetRoot.removeAttribute('data-projector');
      hasFullscreen = false;
      if (manageFullscreen && document.fullscreenElement && document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }

    for (const btn of toggleBtns) {
      if (!btn) continue;
      btn.setAttribute('aria-pressed', String(active));
    }

    if (onToggle) onToggle(active);
  }

  function toggle() {
    apply(!active, true);
  }

  for (const btn of toggleBtns) {
    if (btn) {
      btn.addEventListener('click', toggle);
    }
  }

  // Sync projector state on native Esc exit or late fullscreen entry after rapid toggle
  document.addEventListener('fullscreenchange', () => {
    if (!active && document.fullscreenElement && document.exitFullscreen) {
      hasFullscreen = false;
      document.exitFullscreen().catch(() => {});
      return;
    }
    if (hasFullscreen && !document.fullscreenElement && active) {
      hasFullscreen = false;
      apply(false, false);
    }
  });

  return {
    toggle,
    setEnabled: (val) => apply(val, true),
    isEnabled: () => active
  };
}
