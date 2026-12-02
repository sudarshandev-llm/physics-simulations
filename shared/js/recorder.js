/**
 * recorder.js — Canvas PNG screenshot export and WebM video recording via MediaRecorder.
 *
 * API:
 *   captureCanvasPNG(canvas, filename, { backgroundColor }) -> boolean
 *   createCanvasRecorder(canvas, { fps, filename, onStateChange, onError }) -> {
 *     start(), stop(), toggle(), isRecording(), isSupported()
 *   }
 */

export function captureCanvasPNG(
  canvas,
  filename = 'physics-sim.png',
  { backgroundColor, overlayCanvas = null } = {}
) {
  try {
    const outCanvas = document.createElement('canvas');
    outCanvas.width = canvas.width;
    outCanvas.height = canvas.height;
    const outCtx = outCanvas.getContext('2d');

    const bg =
      backgroundColor ||
      getComputedStyle(document.documentElement).getPropertyValue('--bg-canvas').trim() ||
      '#ffffff';
    outCtx.fillStyle = bg;
    outCtx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    outCtx.drawImage(canvas, 0, 0);
    if (overlayCanvas && overlayCanvas.width > 0 && overlayCanvas.height > 0) {
      outCtx.drawImage(overlayCanvas, 0, 0, outCanvas.width, outCanvas.height);
    }

    const dataUrl = outCanvas.toDataURL('image/png');
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  }
}

export function createCanvasRecorder(
  canvas,
  { fps = 30, filename = 'simulation.webm', onStateChange, onError } = {}
) {
  let mediaRecorder = null;
  let chunks = [];
  let recording = false;

  function pickMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    for (const type of candidates) {
      if (MediaRecorder.isTypeSupported(type)) return type;
    }
    return '';
  }

  function isSupported() {
    return (
      typeof canvas.captureStream === 'function' &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  function setRecording(val) {
    recording = val;
    if (onStateChange) onStateChange(recording);
  }

  function start() {
    if (recording) return;
    if (!isSupported()) {
      if (onError) onError('Video recording is not supported in this browser.');
      return;
    }

    try {
      const stream = canvas.captureStream(fps);
      const mimeType = pickMimeType();
      mediaRecorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      chunks = [];
      mediaRecorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) {
          chunks.push(e.data);
        }
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(chunks, { type: mimeType || 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        chunks = [];
        setRecording(false);
      };

      mediaRecorder.start(250);
      setRecording(true);
    } catch (err) {
      setRecording(false);
      if (onError) onError(err?.message || 'Unable to start canvas recording.');
    }
  }

  function stop() {
    if (!recording || !mediaRecorder) return;
    try {
      mediaRecorder.stop();
    } catch {
      setRecording(false);
    }
  }

  function toggle() {
    if (recording) stop();
    else start();
  }

  return {
    start,
    stop,
    toggle,
    isRecording: () => recording,
    isSupported
  };
}
