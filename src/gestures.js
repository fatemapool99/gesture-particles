// Pure gesture logic. This file has no DOM and no Three.js code, so every
// function can be tested in Node with plain landmark objects.

// The 21 landmark numbers that MediaPipe Hand Landmarker returns for one hand.
export const LM = {
  WRIST: 0,
  THUMB_CMC: 1, THUMB_MCP: 2, THUMB_IP: 3, THUMB_TIP: 4,
  INDEX_MCP: 5, INDEX_PIP: 6, INDEX_DIP: 7, INDEX_TIP: 8,
  MIDDLE_MCP: 9, MIDDLE_PIP: 10, MIDDLE_DIP: 11, MIDDLE_TIP: 12,
  RING_MCP: 13, RING_PIP: 14, RING_DIP: 15, RING_TIP: 16,
  PINKY_MCP: 17, PINKY_PIP: 18, PINKY_DIP: 19, PINKY_TIP: 20,
};

// A finger counts as extended when its tip is this many palm sizes farther
// from the wrist than its middle joint (PIP). This works at any hand distance.
export const EXTENDED_MARGIN = 0.15;

// Pinch uses two thresholds on the thumb-tip to index-tip distance, measured
// in palm sizes. A pinch starts below PINCH_ON and ends only above PINCH_OFF.
// The gap between the two values is the "hysteresis" that stops flickering.
export const PINCH_ON = 0.35;
export const PINCH_OFF = 0.6;

// How far the particles spread for an open hand and for a fist (1 = normal).
export const SPREAD = { open: 1.5, fist: 0.45, default: 1 };

// Largest scene rotation, in radians.
export const MAX_ROT_X = 0.7;
export const MAX_ROT_Y = 1.2;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

// Straight-line distance between two landmarks in the image plane.
// z is ignored because MediaPipe's z value is noisy.
export function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Palm size = mean distance from the wrist to the index, middle and pinky
// knuckles. It shrinks and grows with the hand, so it is our unit of length.
export function palmSize(landmarks) {
  const wrist = landmarks[LM.WRIST];
  const toIndex = distance(wrist, landmarks[LM.INDEX_MCP]);
  const toMiddle = distance(wrist, landmarks[LM.MIDDLE_MCP]);
  const toPinky = distance(wrist, landmarks[LM.PINKY_MCP]);
  return Math.max((toIndex + toMiddle + toPinky) / 3, 1e-6);
}

// Thumb-tip to index-tip distance in palm sizes. A small value means a pinch.
export function pinchRatio(landmarks) {
  return distance(landmarks[LM.THUMB_TIP], landmarks[LM.INDEX_TIP]) / palmSize(landmarks);
}

// Which fingers are open (true) or curled (false).
export function fingerStates(landmarks) {
  const palm = palmSize(landmarks);
  const wrist = landmarks[LM.WRIST];
  const margin = EXTENDED_MARGIN * palm;

  const extended = (pip, tip) =>
    distance(landmarks[tip], wrist) - distance(landmarks[pip], wrist) > margin;

  const thumb =
    distance(landmarks[LM.THUMB_TIP], landmarks[LM.INDEX_MCP]) -
      distance(landmarks[LM.THUMB_IP], landmarks[LM.INDEX_MCP]) >
    margin;

  return {
    thumb,
    index: extended(LM.INDEX_PIP, LM.INDEX_TIP),
    middle: extended(LM.MIDDLE_PIP, LM.MIDDLE_TIP),
    ring: extended(LM.RING_PIP, LM.RING_TIP),
    pinky: extended(LM.PINKY_PIP, LM.PINKY_TIP),
  };
}

// Centre of the palm: the mean of the wrist and the four finger knuckles.
export function handCenter(landmarks) {
  const ids = [LM.WRIST, LM.INDEX_MCP, LM.MIDDLE_MCP, LM.RING_MCP, LM.PINKY_MCP];
  let x = 0;
  let y = 0;
  for (const id of ids) {
    x += landmarks[id].x;
    y += landmarks[id].y;
  }
  return { x: x / ids.length, y: y / ids.length };
}

// Convert a centre point (0..1 image coordinates) into scene rotation.
export function rotationFromCenter(center) {
  // The camera image is not mirrored, so we flip x to make it feel like a mirror:
  // move your hand to your right and the scene turns that way.
  const mirroredX = 1 - clamp(center.x, 0, 1);
  const y = clamp(center.y, 0, 1);
  return {
    rotY: clamp((mirroredX - 0.5) * 2 * MAX_ROT_Y, -MAX_ROT_Y, MAX_ROT_Y),
    rotX: clamp((y - 0.5) * 2 * MAX_ROT_X, -MAX_ROT_X, MAX_ROT_X),
  };
}

// State for the first frame: no pinch yet, normal spread, no rotation.
export function createGestureState() {
  return { pinching: false, spread: SPREAD.default, gesture: 'none', rotX: 0, rotY: 0 };
}

// Read one frame of landmarks. Pass the previous result as `prev` so that the
// pinch memory and the held spread carry over. The returned object also works
// as the next `prev`, because it has `pinching`, `spread`, `rotX` and `rotY`.
//
// Returned `gesture` is one of: 'open', 'fist', 'pinch', 'move', 'none'.
// `pinchStarted` is true only on the single frame where a pinch begins.
export function detectGestures(landmarks, prev = createGestureState()) {
  // No hand: let go of the pinch, but keep the last spread and rotation.
  if (!landmarks || landmarks.length < 21) {
    return {
      gesture: 'none',
      pinching: false,
      pinchStarted: false,
      fingers: null,
      pinch: null,
      palm: null,
      spread: prev.spread,
      rotX: prev.rotX,
      rotY: prev.rotY,
    };
  }

  const fingers = fingerStates(landmarks);
  const ratio = pinchRatio(landmarks);
  const palm = palmSize(landmarks);

  // Two thresholds: start below PINCH_ON, release only above PINCH_OFF.
  let pinching = prev.pinching;
  if (!pinching && ratio < PINCH_ON) pinching = true;
  else if (pinching && ratio > PINCH_OFF) pinching = false;

  const fourExtended = fingers.index && fingers.middle && fingers.ring && fingers.pinky;
  const fourCurled = !fingers.index && !fingers.middle && !fingers.ring && !fingers.pinky;

  let gesture;
  if (fourCurled) {
    // Priority 1: a closed fist always gathers, even if the thumb touches the index tip.
    gesture = 'fist';
    pinching = false;
  } else if (pinching) {
    // Priority 2: pinch switches the shape.
    gesture = 'pinch';
  } else if (fourExtended) {
    // Priority 3: an open hand spreads. The thumb may stay relaxed.
    gesture = 'open';
  } else {
    gesture = 'move';
  }

  const pinchStarted = pinching && !prev.pinching;
  const spread =
    gesture === 'open' ? SPREAD.open : gesture === 'fist' ? SPREAD.fist : prev.spread;
  const rotation = rotationFromCenter(handCenter(landmarks));

  return {
    gesture,
    pinching,
    pinchStarted,
    fingers,
    pinch: ratio,
    palm,
    spread,
    rotX: rotation.rotX,
    rotY: rotation.rotY,
  };
}
