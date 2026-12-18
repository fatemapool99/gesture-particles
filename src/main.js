import { createParticles } from './particles.js';
import { createTracker } from './tracker.js';
import {
  MAX_ROT_X,
  MAX_ROT_Y,
  SPREAD,
  createGestureState,
  detectGestures,
} from './gestures.js';

const startButton = document.getElementById('start');
const statusEl = document.getElementById('status');
const fpsEl = document.getElementById('fps');
const detectEl = document.getElementById('detect');
const shapeEl = document.getElementById('shape');
const gestureEl = document.getElementById('gesture');
const video = document.getElementById('video');

const INTRO_MESSAGE =
  'Move the mouse to rotate. Click to change shape. Click Start camera to use hand gestures.';
const MOUSE_FALLBACK =
  'Mouse controls are still active: move the mouse to rotate, click the scene to change shape.';

const GESTURE_LABELS = {
  open: 'open hand',
  fist: 'fist',
  pinch: 'pinch',
  move: 'moving',
  none: 'none',
};

const CAMERA_MESSAGES = {
  NotAllowedError:
    'Camera permission was denied. Allow the camera in the browser, then click Start camera again.',
  PermissionDeniedError:
    'Camera permission was denied. Allow the camera in the browser, then click Start camera again.',
  NotFoundError: 'No camera was found. Connect a camera, then click Start camera again.',
  DevicesNotFoundError: 'No camera was found. Connect a camera, then click Start camera again.',
  NotReadableError: 'The camera is busy in another app. Close that app, then click Start camera again.',
  TrackStartError: 'The camera is busy in another app. Close that app, then click Start camera again.',
  OverconstrainedError: 'The camera does not support these video settings. Try another camera.',
  unsupported: 'This browser or page cannot use a camera. Open the app on http://localhost or HTTPS.',
};

// When the hand is hidden for longer than this, show the "no hand" message and
// let go of the pinch. Shorter gaps are treated as one missing frame.
const HAND_MISSING_MS = 600;

const particles = createParticles();
shapeEl.textContent = particles.getShapeName();

// `view` holds what the particles should follow. Mouse or hand input fills it.
const view = { spread: SPREAD.default, rotX: 0, rotY: 0 };
const mouse = { rotX: 0, rotY: 0 };

let tracker = null;
let mode = 'mouse'; // 'mouse' or 'camera'
let previous = createGestureState(); // last gesture result, for pinch memory
let lastHandFrame = -Infinity;
let handLogged = false;
let handShown = false;

setStatus(INTRO_MESSAGE);

function setStatus(text) {
  statusEl.textContent = text;
}

function setButton(busy, label) {
  startButton.disabled = busy;
  startButton.textContent = label;
}

function stopTracker() {
  if (!tracker) return;
  try {
    tracker.stop();
  } catch (error) {
    console.warn('[tracker] Stop failed:', error);
  }
  tracker = null;
}

// ---------- Mouse controls (used while the camera is off) ----------

window.addEventListener('pointermove', (event) => {
  if (mode !== 'mouse') return;
  // Map the pointer position to -1..1 and then to the rotation range.
  mouse.rotY = ((event.clientX / window.innerWidth) * 2 - 1) * MAX_ROT_Y;
  mouse.rotX = ((event.clientY / window.innerHeight) * 2 - 1) * MAX_ROT_X;
});

// Listen on the canvas, not the window, so clicks on the Start button do not
// change the shape.
particles.canvas.addEventListener('click', () => {
  if (mode !== 'mouse') return;
  shapeEl.textContent = particles.nextShape();
});

// ---------- Camera and hand tracking ----------

function cameraErrorMessage(error) {
  if (error.stage === 'model') {
    return 'Could not load the hand-tracking model. Check that public/hand_landmarker.task and public/wasm exist, then reload.';
  }
  return (
    CAMERA_MESSAGES[error.code] ||
    `Could not start the camera (${error.code || 'unknown error'}). Try another browser or camera.`
  );
}

async function startCameraMode() {
  setButton(true, 'Starting camera…');
  gestureEl.textContent = '–';

  try {
    tracker = await createTracker(video, { onProgress: setStatus });
  } catch (error) {
    console.error('[camera]', error);
    tracker = null;
    mode = 'mouse';
    setButton(false, 'Start camera');
    setStatus(`${cameraErrorMessage(error)} ${MOUSE_FALLBACK}`);
    return;
  }

  mode = 'camera';
  previous = createGestureState();
  lastHandFrame = -Infinity;
  handLogged = false;
  handShown = false;
  view.spread = SPREAD.default;
  detectSamples.length = 0;
  setButton(true, 'Camera active');
  setStatus('Camera active. Show your hand to the camera.');
}

function handleTrackingFailure(error) {
  console.error('[tracker] Detection failed:', error);
  stopTracker();
  mode = 'mouse';
  gestureEl.textContent = '–';
  detectEl.textContent = '–';
  detectSamples.length = 0;
  setButton(false, 'Start camera');
  setStatus(`Hand tracking stopped because of an error. ${MOUSE_FALLBACK}`);
}

startButton.addEventListener('click', startCameraMode);

// ---------- Per-frame tracking ----------

function trackHand(now) {
  const t0 = performance.now();
  let landmarks;
  try {
    landmarks = tracker.detect();
  } catch (error) {
    handleTrackingFailure(error);
    return;
  }
  const detectMs = performance.now() - t0;

  if (landmarks === undefined) return; // no new video frame yet

  // Rolling median of the last 20 detections. The median ignores single slow
  // frames, such as the first frame while MediaPipe warms up.
  detectSamples.push(detectMs);
  if (detectSamples.length > 20) detectSamples.shift();
  const sorted = [...detectSamples].sort((a, b) => a - b);
  detectEl.textContent = `${sorted[sorted.length >> 1].toFixed(1)} ms`;

  if (landmarks) {
    lastHandFrame = now;
    handLogged ||= logHand(landmarks);
    handShown ||= showHandFound();

    previous = detectGestures(landmarks, previous);
    view.spread = previous.spread;
    view.rotX = previous.rotX;
    view.rotY = previous.rotY;
    gestureEl.textContent = GESTURE_LABELS[previous.gesture] ?? previous.gesture;

    // One pinch = one shape change. pinchStarted is true only on the first
    // frame of a pinch, so a held pinch does nothing more.
    if (previous.pinchStarted) {
      shapeEl.textContent = particles.nextShape();
    }
    return;
  }

  // New frame, but no hand in it.
  if (now - lastHandFrame > HAND_MISSING_MS) {
    previous = detectGestures(null, previous); // release pinch, hold spread/rotation
    if (handShown) {
      handShown = false;
      handLogged = false;
      gestureEl.textContent = 'none';
      setStatus('No hand detected. Hold your open hand in front of the camera.');
    }
  }
}

function logHand(landmarks) {
  // Stage 3 check: 21 landmarks per hand, printed once when the hand appears.
  console.log(`[tracker] Hand detected: ${landmarks.length} landmarks`, landmarks);
  return true;
}

function showHandFound() {
  setStatus('Hand detected. Open hand spreads, fist gathers, pinch switches shape.');
  return true;
}

// ---------- Render loop ----------

let lastTime = null;
let frames = 0;
let fpsStart = null;
const detectSamples = [];

function frame(now) {
  requestAnimationFrame(frame);

  // dt is in seconds. The cap stops a huge jump after a hidden tab.
  const dt = lastTime === null ? 0 : Math.min((now - lastTime) / 1000, 0.05);
  lastTime = now;

  if (mode === 'camera' && tracker) {
    trackHand(now);
  } else {
    view.rotX = mouse.rotX;
    view.rotY = mouse.rotY;
  }

  particles.update(view, dt);

  // FPS over real time windows of 0.5 s.
  frames++;
  if (fpsStart === null) fpsStart = now;
  const elapsed = now - fpsStart;
  if (elapsed >= 500) {
    fpsEl.textContent = String(Math.round((frames * 1000) / elapsed));
    frames = 0;
    fpsStart = now;
  }
}

requestAnimationFrame(frame);
