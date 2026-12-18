import { describe, expect, it } from 'vitest';
import {
  MAX_ROT_X,
  MAX_ROT_Y,
  PINCH_OFF,
  PINCH_ON,
  SPREAD,
  createGestureState,
  detectGestures,
  distance,
  fingerStates,
  handCenter,
  palmSize,
  pinchRatio,
  rotationFromCenter,
} from '../src/gestures.js';

// ---------------------------------------------------------------------------
// Test hands. The wrist sits at (0, 0); fingers point "up" (negative y) like
// in a camera image. Coordinates are fractions of the image (0..1).
// Each finger lists 4 points from base to tip (MCP, PIP, DIP, TIP).
// ---------------------------------------------------------------------------

const OPEN = {
  thumb: [[-0.06, -0.08], [-0.14, -0.17], [-0.2, -0.24], [-0.27, -0.3]],
  index: [[-0.09, -0.275], [-0.105, -0.455], [-0.115, -0.565], [-0.125, -0.68]],
  middle: [[0, -0.3], [0, -0.49], [0, -0.6], [0, -0.72]],
  ring: [[0.055, -0.28], [0.07, -0.465], [0.08, -0.575], [0.09, -0.695]],
  pinky: [[0.1, -0.265], [0.13, -0.42], [0.15, -0.51], [0.17, -0.6]],
};

const CURLED = {
  thumb: [[-0.06, -0.08], [-0.11, -0.16], [-0.13, -0.21], [-0.02, -0.22]],
  index: [[-0.09, -0.275], [-0.105, -0.455], [-0.095, -0.36], [-0.075, -0.27]],
  middle: [[0, -0.3], [0, -0.49], [0.015, -0.38], [0.02, -0.29]],
  ring: [[0.055, -0.28], [0.07, -0.465], [0.08, -0.36], [0.085, -0.28]],
  pinky: [[0.1, -0.265], [0.13, -0.42], [0.13, -0.33], [0.12, -0.26]],
};

// Build 21 landmarks: wrist, then thumb, index, middle, ring, pinky (4 each).
function assemble({ thumb, index, middle, ring, pinky }) {
  const points = [[0, 0], ...thumb, ...index, ...middle, ...ring, ...pinky];
  return points.map(([x, y]) => ({ x, y, z: 0 }));
}

const openHand = () => assemble(OPEN);
const fist = () => assemble(CURLED);

// A pinching hand: index curled to meet the thumb, other three fingers open.
// The thumb tip is placed exactly `ratio` palm sizes away from the index tip.
function pinchHand(ratio) {
  const hand = assemble({
    thumb: CURLED.thumb,
    index: CURLED.index,
    middle: OPEN.middle,
    ring: OPEN.ring,
    pinky: OPEN.pinky,
  });
  hand[4] = { x: hand[8].x - ratio * palmSize(hand), y: hand[8].y, z: 0 };
  return hand;
}

function translate(hand, dx, dy) {
  return hand.map((p) => ({ x: p.x + dx, y: p.y + dy, z: 0 }));
}

// Move a hand so that its palm centre is exactly at (x, y).
function centred(hand, x = 0.5, y = 0.5) {
  const c = handCenter(hand);
  return translate(hand, x - c.x, y - c.y);
}

// ---------------------------------------------------------------------------

describe('palm-size normalisation', () => {
  it('measures pinch distance in palm sizes', () => {
    const hand = pinchHand(0.25);
    const palm = palmSize(hand);
    expect(palm).toBeGreaterThan(0.2);
    expect(pinchRatio(hand)).toBeCloseTo(distance(hand[4], hand[8]) / palm, 6);
    expect(pinchRatio(hand)).toBeCloseTo(0.25, 5);
  });

  it('gives the same result when the hand is nearer, farther or elsewhere', () => {
    const base = pinchHand(0.5);
    const small = base.map((p) => ({ x: p.x * 0.5 + 0.2, y: p.y * 0.5 + 0.6, z: 0 }));
    const large = base.map((p) => ({ x: p.x * 2.0 + 0.1, y: p.y * 2.0 - 0.1, z: 0 }));

    expect(pinchRatio(small)).toBeCloseTo(pinchRatio(base), 5);
    expect(pinchRatio(large)).toBeCloseTo(pinchRatio(base), 5);
    expect(fingerStates(small)).toEqual(fingerStates(base));
    expect(fingerStates(large)).toEqual(fingerStates(base));
  });

  it('keeps a pinch a pinch and a fist a fist at half size', () => {
    const shrink = (hand) => hand.map((p) => ({ x: p.x * 0.5 + 0.3, y: p.y * 0.5 + 0.7, z: 0 }));
    expect(detectGestures(shrink(pinchHand(0.2))).gesture).toBe('pinch');
    expect(detectGestures(shrink(openHand())).gesture).toBe('open');
    expect(detectGestures(shrink(fist())).gesture).toBe('fist');
  });
});

describe('hand poses', () => {
  it('finds all fingers extended on an open hand', () => {
    expect(fingerStates(openHand())).toEqual({
      thumb: true,
      index: true,
      middle: true,
      ring: true,
      pinky: true,
    });
  });

  it('spreads the particles for an open hand', () => {
    const result = detectGestures(openHand());
    expect(result.gesture).toBe('open');
    expect(result.pinching).toBe(false);
    expect(result.spread).toBe(SPREAD.open);
    expect(result.spread).toBeGreaterThan(1);
  });

  it('finds all fingers curled on a fist', () => {
    expect(fingerStates(fist())).toEqual({
      thumb: false,
      index: false,
      middle: false,
      ring: false,
      pinky: false,
    });
  });

  it('gathers the particles for a fist', () => {
    const result = detectGestures(fist());
    expect(result.gesture).toBe('fist');
    expect(result.pinching).toBe(false);
    expect(result.spread).toBe(SPREAD.fist);
    expect(result.spread).toBeLessThan(1);
  });

  it('keeps the current spread for a hand that is neither open nor a fist', () => {
    const open = detectGestures(openHand());
    const twoFingers = assemble({
      thumb: OPEN.thumb,
      index: OPEN.index,
      middle: CURLED.middle,
      ring: CURLED.ring,
      pinky: CURLED.pinky,
    });
    const result = detectGestures(twoFingers, open);
    expect(result.gesture).toBe('move');
    expect(result.spread).toBe(open.spread);
  });
});

describe('pinch with two thresholds', () => {
  it('uses a lower threshold to start and a higher threshold to release', () => {
    expect(PINCH_ON).toBeLessThan(PINCH_OFF);

    expect(detectGestures(pinchHand(PINCH_ON - 0.05)).pinching).toBe(true);
    expect(detectGestures(pinchHand(PINCH_ON + 0.05)).pinching).toBe(false);
    expect(detectGestures(pinchHand(PINCH_OFF - 0.05)).pinching).toBe(false);
    expect(detectGestures(pinchHand(PINCH_OFF + 0.05)).pinching).toBe(false);
  });

  it('triggers once for a held pinch and not on the next 30 frames', () => {
    const hand = pinchHand(0.2);
    let state = detectGestures(hand);
    expect(state.gesture).toBe('pinch');
    expect(state.pinching).toBe(true);
    expect(state.pinchStarted).toBe(true);

    for (let frame = 0; frame < 30; frame++) {
      state = detectGestures(hand, state);
      expect(state.pinching).toBe(true);
      expect(state.pinchStarted).toBe(false);
    }
  });

  it('stays latched between the two thresholds, releases above PINCH_OFF, then triggers again', () => {
    const middle = (PINCH_ON + PINCH_OFF) / 2;

    let state = detectGestures(pinchHand(0.2));
    expect(state.pinchStarted).toBe(true);

    // Small opening into the middle zone: still pinching, no new trigger.
    state = detectGestures(pinchHand(middle), state);
    expect(state.pinching).toBe(true);
    expect(state.pinchStarted).toBe(false);

    state = detectGestures(pinchHand(0.3), state);
    expect(state.pinching).toBe(true);
    expect(state.pinchStarted).toBe(false);

    // Open past PINCH_OFF: the pinch ends.
    state = detectGestures(pinchHand(PINCH_OFF + 0.05), state);
    expect(state.pinching).toBe(false);
    expect(state.pinchStarted).toBe(false);
    expect(state.gesture).not.toBe('pinch');

    // A ratio in the middle zone must not start a pinch from the off state.
    state = detectGestures(pinchHand(middle), state);
    expect(state.pinching).toBe(false);
    expect(state.pinchStarted).toBe(false);

    // Close again below PINCH_ON: one new trigger, then silent again.
    state = detectGestures(pinchHand(0.2), state);
    expect(state.pinchStarted).toBe(true);
    state = detectGestures(pinchHand(0.2), state);
    expect(state.pinchStarted).toBe(false);
  });

  it('triggers only once for a shaky pinch that crosses PINCH_ON many times', () => {
    // Ratios like a real detector: some below PINCH_ON, some above, never above PINCH_OFF.
    const frames = [0.3, 0.38, 0.28, 0.4, 0.25, 0.5, 0.3, 0.33, 0.45, 0.2, 0.55, 0.3];
    let state = createGestureState();
    let triggers = 0;
    for (const ratio of frames) {
      state = detectGestures(pinchHand(ratio), state);
      if (state.pinchStarted) triggers++;
    }
    expect(triggers).toBe(1);
    expect(state.pinching).toBe(true);
  });

  it('keeps the last spread while pinching', () => {
    const open = detectGestures(openHand());
    const pinch = detectGestures(pinchHand(0.2), open);
    expect(pinch.gesture).toBe('pinch');
    expect(pinch.pinchStarted).toBe(true);
    expect(pinch.spread).toBe(SPREAD.open);
  });

  it('treats a closed hand as a fist even if the thumb touches the index tip', () => {
    const hand = fist();
    hand[4] = { ...hand[8] }; // thumb tip on the index tip
    const pinchBefore = detectGestures(pinchHand(0.2));

    const result = detectGestures(hand, pinchBefore);
    expect(result.gesture).toBe('fist');
    expect(result.pinching).toBe(false);
    expect(result.pinchStarted).toBe(false);
    expect(result.spread).toBe(SPREAD.fist);
  });
});

describe('missing hand and rotation', () => {
  it('releases the pinch and holds spread and rotation when the hand is gone', () => {
    const open = detectGestures(centred(openHand()));
    const pinching = detectGestures(centred(pinchHand(0.2), 0.35, 0.4), open);
    expect(pinching.pinching).toBe(true);
    expect(pinching.spread).toBe(SPREAD.open);

    const lost = detectGestures(null, pinching);
    expect(lost.gesture).toBe('none');
    expect(lost.pinching).toBe(false);
    expect(lost.pinchStarted).toBe(false);
    expect(lost.fingers).toBeNull();
    expect(lost.spread).toBe(pinching.spread);
    expect(lost.rotX).toBe(pinching.rotX);
    expect(lost.rotY).toBe(pinching.rotY);

    // When the hand comes back with a pinch, it triggers once more.
    const back = detectGestures(centred(pinchHand(0.2), 0.35, 0.4), lost);
    expect(back.pinchStarted).toBe(true);
  });

  it('centres the rotation when the hand is in the middle of the image', () => {
    const result = detectGestures(centred(openHand(), 0.5, 0.5));
    expect(result.rotX).toBeCloseTo(0, 5);
    expect(result.rotY).toBeCloseTo(0, 5);
  });

  it('mirrors x and turns the scene toward the hand', () => {
    // Raw x is bigger on the right of the camera image. The image is not mirrored,
    // so that is the user's left side: rotY must be negative.
    const rightInImage = detectGestures(centred(openHand(), 0.7, 0.5));
    expect(rightInImage.rotY).toBeLessThan(0);

    const leftInImage = detectGestures(centred(openHand(), 0.3, 0.5));
    expect(leftInImage.rotY).toBeGreaterThan(0);

    // Image y grows downward: top of the frame = negative rotX, bottom = positive.
    expect(detectGestures(centred(openHand(), 0.5, 0.3)).rotX).toBeLessThan(0);
    expect(detectGestures(centred(openHand(), 0.5, 0.7)).rotX).toBeGreaterThan(0);
  });

  it('clamps rotation to the limits when the centre is outside the image', () => {
    expect(rotationFromCenter({ x: 2, y: 2 })).toEqual({ rotX: MAX_ROT_X, rotY: -MAX_ROT_Y });
    expect(rotationFromCenter({ x: -1, y: -1 })).toEqual({ rotX: -MAX_ROT_X, rotY: MAX_ROT_Y });
  });
});
