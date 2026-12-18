# 3D Gesture Particle Motion

A browser app where your hand, seen through a webcam, controls 8,000 3D particles.
Open your hand to spread the particles, make a fist to gather them, pinch to change
the shape, and move your hand to rotate the scene. No camera? The mouse does the
same job.

Built with Vite, plain JavaScript, Three.js, MediaPipe Hand Landmarker
(`@mediapipe/tasks-vision`) and Vitest.

## Features

- 8,000 particles that morph smoothly between four shapes: **Sphere, Torus, Heart, Galaxy**
- Open hand spreads the particles, fist gathers them
- Pinch switches the shape, once per pinch (two thresholds stop flicker)
- Hand position rotates the scene
- Mouse fallback: move to rotate, click to change shape
- Clear status messages for loading, camera denied, camera missing, no hand and model errors
- Frame rate (FPS) and detection time (ms) shown live in the top-right panel
- All video processing happens in the browser. No frame leaves the machine.

## Quick start (Windows)

Requirements: Node.js 20.19+ or 22.12+ (tested with Node 24.22 and npm 11.19),
a webcam, and a current Chrome or Edge.

```powershell
cd "C:\path\to\gesture-particles"
npm install
npm run dev
```

Open the printed address (normally `http://localhost:5173`) in Chrome or Edge.
Click **Start camera** and allow camera access. The browser asks for permission only
after the click.

Other commands:

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the development server with hot reload |
| `npm test` | Run the Vitest unit tests once |
| `npm run test:watch` | Run the tests again on every file change |
| `npm run build` | Build the production site into `dist/` |
| `npm run preview` | Serve the built site at `http://localhost:4173` |

If port 5173 is busy: `npm run dev -- --port 5174`.

## Controls

| Input | Action |
| --- | --- |
| Mouse move (camera off) | Rotate the scene |
| Mouse click on the scene (camera off) | Next shape: Sphere → Torus → Heart → Galaxy → Sphere |
| Open hand (four fingers up) | Spread the particles (1.5×) |
| Fist (four fingers curled) | Gather the particles (0.45×) |
| Pinch (thumb tip near index tip) | Next shape, once per pinch |
| Move your hand | Rotate the scene (left/right and up/down) |
| No hand in frame | Particles keep their spread and rotation. A pinch ends. |

While the camera is active, mouse clicks on the scene do not change the shape.
The button also ignores clicks once the camera is active.

## How the gestures work

`src/gestures.js` holds all gesture logic as pure functions. It has no DOM and no
Three.js code, so the unit tests can run it in Node.

1. **Landmarks.** MediaPipe returns 21 points per hand: wrist (0), thumb (1–4),
   index (5–8), middle (9–12), ring (13–16), pinky (17–20). `x` and `y` are
   fractions of the image (0 to 1).
2. **Palm size as the unit.** `palmSize()` averages the distance from the wrist
   to the index, middle and pinky knuckles. Every distance is divided by this
   value, so the gestures work at any hand size or distance from the camera.
3. **Fingers.** A finger is extended when its tip is more than 0.15 palm sizes
   farther from the wrist than its middle joint (PIP). This is the
   `EXTENDED_MARGIN` constant.
4. **Pinch with two thresholds.** `pinchRatio` is the thumb-tip to index-tip
   distance in palm sizes. A pinch **starts** when the ratio drops below
   `PINCH_ON = 0.35` and **ends** only when it rises above `PINCH_OFF = 0.60`.
   Between those values the state does not change, so a shaky hand does not
   flicker between pinch and no pinch. `pinchStarted` is true only on the first
   frame of a pinch, so a held pinch changes the shape once.
5. **Priority.** A closed fist wins over a pinch (closing your hand after a pinch
   still gathers the particles and cancels the pinch). Otherwise pinch wins over
   open hand. A hand that is neither open nor a fist keeps the last spread.
6. **Rotation.** The palm centre is the mean of the wrist and the four finger
   knuckles. Moving it left/right sets `rotY` (±1.2 rad); up/down sets `rotX`
   (±0.7 rad). X is mirrored so the scene follows your hand as in a mirror.

Tune the constants at the top of `src/gestures.js` (`PINCH_ON`, `PINCH_OFF`,
`EXTENDED_MARGIN`, `SPREAD`, `MAX_ROT_X`, `MAX_ROT_Y`) for your camera, lighting
and hand. Change them together with the tests in `tests/gestures.test.js`.

### Frame-rate independence

Particles move toward their target with:

```js
const morph = 1 - Math.exp(-MORPH_SPEED * dt);
positions[i] += (target - positions[i]) * morph;
```

`dt` is the real time since the last frame in seconds. The fraction covered per
frame changes with the frame rate, but the distance covered per second stays the
same at 30, 60 or 144 FPS. `dt` is capped at 0.05 s so the scene does not jump
after a hidden tab. The same formula smooths the rotation (`ROTATE_SPEED`).

## Code map

```
gesture-particles/
├── index.html              Page, HUD (status, button, metrics) and hidden video
├── vite.config.js          base: './' so the built site works on any sub-path
├── public/
│   ├── hand_landmarker.task   MediaPipe hand model (8 MB)
│   └── wasm/                  MediaPipe WASM runtime (15 MB per variant)
├── src/
│   ├── gestures.js         Pure gesture logic: palm size, fingers, pinch, rotation
│   ├── particles.js        Three.js scene, four shapes, morphing, rendering
│   ├── tracker.js          Camera, Hand Landmarker, per-frame detection
│   └── main.js             Connects UI, tracker, gestures and particles
└── tests/
    └── gestures.test.js    18 Vitest tests for the gesture logic
```

Data flow for one frame:

```
video frame → tracker.detect() → 21 landmarks
            → detectGestures(landmarks, previous) → { spread, rotX, rotY, pinchStarted, gesture }
            → particles.update({ spread, rotX, rotY }, dt)
            → if pinchStarted: particles.nextShape()
```

### Important lines

**`src/tracker.js`**

- `FilesetResolver.forVisionTasks(asset('wasm'))` finds the MediaPipe loader
  script and `.wasm` binary in `public/wasm`. `import.meta.env.BASE_URL` makes
  the path `/wasm` in development and `./wasm` in the built site.
- `HandLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath, delegate: 'GPU' }, runningMode: 'VIDEO', numHands: 1 })`
  loads the model and sets video mode with one hand. If the GPU delegate fails,
  the code retries once with `delegate: 'CPU'`.
- `if (video.currentTime === lastVideoTime) return undefined;` skips frames that
  have not changed, so the model runs once per new camera frame, not once per
  screen refresh.
- `landmarker.detectForVideo(video, timestamp)` must get a timestamp that always
  increases. `performance.now()` gives that. The returned value separates
  "no new frame" (`undefined`) from "new frame, no hand" (`null`).

**`src/main.js`**

- `if (previous.pinchStarted) particles.nextShape()` is the one place a pinch
  changes the shape. Because `pinchStarted` is only true on the first frame, a
  held pinch cannot trigger more than once.
- `if (now - lastHandFrame > HAND_MISSING_MS) previous = detectGestures(null, previous)`
  waits 600 ms before releasing a lost hand. Short detection gaps do not end a
  pinch or reset the spread.
- The FPS number is frames per real 0.5 s window. The detection number is the
  median of the last 20 `tracker.detect()` calls; the median ignores one slow
  warm-up frame. `performance.now()` measures around the synchronous call, so
  it includes MediaPipe inference.
- `startCameraMode()` catches errors and shows a message chosen by
  `error.code` (`NotAllowedError`, `NotFoundError`, `NotReadableError`, ...) or by
  `error.stage === 'model'`. After any failure the button is enabled again and
  mouse controls stay active.

**`src/particles.js`**

- `seededRandom(i)` makes shapes repeatable: particle `i` always lands on the
  same spot, so switching shapes never rearranges a shape randomly.
- Heart: points are kept only when they satisfy the 3D heart formula
  `(x² + 9/4 y² + z² − 1)³ − x² z³ − 9/80 y² z³ ≤ 0`. Rejection sampling fills
  the volume. In the formula z points up, so z maps to Three.js Y and y to Z.
- Galaxy: three spiral arms (`i % 3`), radius grows along each arm, and the
  disk is tilted 0.9 rad so the spiral is visible.
- `targets[i] * spread` scales every target around the origin. The fist value
  (0.45) gathers particles toward the centre; the open hand value (1.5) expands
  them.

## Tests

```powershell
npm test
```

Current result: **18 tests passed** in `tests/gestures.test.js` (about 1 s).
The tests build fake 21-point hands and cover:

- pinch distance and finger state do not change with hand size or position
- open hand spreads, fist gathers, an in-between hand keeps the spread
- pinch starts only below `PINCH_ON` and ends only above `PINCH_OFF`
- a pinch held for 30 frames triggers once
- a shaky pinch that crosses `PINCH_ON` twelve times triggers once
- a fist with thumb touching the index tip is a fist, not a pinch
- a missing hand releases the pinch and holds spread and rotation
- rotation is centred, mirrored in x, and clamped at the limits

The DOM, Three.js rendering and MediaPipe calls are not unit tested. They were
checked in a browser (see below).

## Performance and baseline

The top-right panel shows live numbers:

- **FPS**: rendered frames per second.
- **Detect**: median time of `tracker.detect()` in milliseconds (camera mode only).
- **Shape** and **Gesture**: current shape and detected hand pose.

### Baseline measured during development

Environment: production preview build (`npm run preview`), headless Chrome on
Windows, **software WebGL**, Chrome's fake 640×480 camera stream, **no hand in
frame**. These numbers are a starting point, not a result from a real camera.

| Measurement | Result |
| --- | --- |
| Mouse mode (no camera) | 60 FPS |
| Camera mode, after warm-up (3–9 s) | 21–27 FPS |
| MediaPipe detection per new frame | 33–42 ms (median) |
| Time to camera active | ~13 s: model load ~4 s, first detection ~9 s warm-up |
| Shape switching | Sphere → Torus → Heart → Galaxy, verified by mouse click |
| Page console | No app errors in the preview build |

MediaPipe itself prints a few internal info/warning lines (for example
`Using NORM_RECT without IMAGE_DIMENSIONS ...`). They are normal and come from
the library, not from this app.

### Measure your own baseline

1. Run `npm run dev`, open the page, start the camera and show your hand.
2. Wait 5–10 s, then read **FPS** and **Detect** in the top-right panel.
3. Note the numbers while you hold an open hand, a fist, and while moving.
4. Write them in a table in your notes, for example:

| Your machine / camera | FPS (mouse) | FPS (camera) | Detect (ms) |
| --- | --- | --- | --- |
| e.g. laptop, built-in camera, Chrome | | | |

### Suggested improvements (based on these measurements)

- **Detection blocks rendering.** Each new camera frame calls
  `detectForVideo()` synchronously, which took 33–42 ms in the baseline and
  pulled FPS from 60 down to about 21–27. Options: run detection in a Web Worker
  with an `ImageBitmap` frame, or call detection every second camera frame, or
  ask for a 320×240 stream for detection while keeping the scene at full size.
- **Slow startup.** The model (8 MB) and WASM runtime (15 MB) are large, and the
  first detection spent ~9 s warming up under software rendering. Load
  `tracker.js` with a dynamic `import()` inside the click handler so the scene
  appears first. Deploy with compression (Brotli or gzip) enabled.
- **Large JS bundle.** Vite warns that the single bundle is 692 kB (180 kB
  gzip). A dynamic import of the tracker also splits MediaPipe from the initial
  Three.js bundle. Use `delegate: 'CPU'` only as a fallback; the GPU path is
  expected to be faster on a real graphics card.
- **Warm-up in the readout.** The median hides the slow first frame after about
  ten samples. You can also skip the first detection when computing statistics.
- **Smoother rotation.** Landmark positions jitter by a pixel or two. A low-pass
  filter on `rotX`/`rotY` (or a small dead zone around the centre) would make
  the rotation calmer.
- **Show the active delegate.** Print whether GPU or CPU is in use in the HUD so
  slow runs are easier to diagnose.

## Build and deployment

```powershell
npm run build
npm run preview
```

`npm run build` writes the whole site to `dist/`:

```
dist/
├── index.html
├── assets/index-*.js
├── hand_landmarker.task
└── wasm/ (4 files)
```

`vite.config.js` sets `base: './'`. All asset URLs are relative, so `dist/` works
at a domain root **and** in a sub-folder such as a GitHub Pages project path.
`src/tracker.js` builds the model and WASM paths from `import.meta.env.BASE_URL`,
which becomes `./` in the build.

Deploy steps for common free static hosts (no server code, no API keys, no
environment variables):

- **Vercel**: import the repository. Build command `npm run build`, output
  directory `dist`.
- **Netlify**: import the repository. Build command `npm run build`, publish
  directory `dist`.
- **GitHub Pages**: run `npm run build`, then publish the contents of `dist/`
  (for example with the `gh-pages` package: `npx gh-pages -d dist`), or use a
  Pages workflow that uploads `dist`.

Camera access needs a **secure page**: `http://localhost` and `https://` work;
plain `http://` on a LAN IP does not. Static hosts give HTTPS automatically.

## Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| Button says the page cannot use a camera | Open the page on `http://localhost` or `https://`, in a current Chrome or Edge |
| "Camera permission was denied" | Click the lock/camera icon in the address bar, allow the camera, click **Start camera** again |
| "The camera is busy in another app" | Close the app that uses the camera (Teams, Zoom, Camera), then try again |
| "Could not load the hand-tracking model" | Make sure `public/hand_landmarker.task` and `public/wasm/` exist, then reload |
| Status stays on "Show your hand" | Keep the whole hand in frame, palm toward the camera, 40–80 cm away, with light on your hand |
| Pinch feels too easy or too hard | Adjust `PINCH_ON` and `PINCH_OFF` in `src/gestures.js` and run `npm test` |
| Low FPS with the camera on | Expected with synchronous detection; see "Suggested improvements" |
| Only one hand is tracked | `numHands: 1` in `src/tracker.js`; raise it if you want two hands |
| Port already in use | `npm run dev -- --port 5174` |

## Limits and next steps

- One hand is tracked.
- The gesture thresholds were tuned on synthetic landmarks. Test them with your
  own camera and adjust the constants.
- The Heart shape samples its volume, so it looks like a cloud of points rather
  than a thin surface.
- Possible next steps: Web Worker detection, hand skeleton overlay on a small
  camera preview, landmark smoothing, two-hand mode, and a colour gradient per
  shape.
