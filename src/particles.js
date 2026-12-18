import * as THREE from 'three';

const COUNT = 8000;
const TAU = Math.PI * 2;
const SHAPE_NAMES = ['Sphere', 'Torus', 'Heart', 'Galaxy'];

// Time constants (per second) for the smoothing. Bigger = faster.
const MORPH_SPEED = 4; // moving between shapes and spread sizes
const ROTATE_SPEED = 7; // following the mouse or hand rotation

// Small deterministic random generator. Shape i always lands on the same spot,
// so the shapes look identical every time and never jump when you switch.
function seededRandom(seed) {
  let state = ((seed + 1) * 2654435761) % 4294967296;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

// Each shape function turns a particle number (0..COUNT-1) into [x, y, z].
const SHAPES = [
  // 0: Sphere. Points sit evenly on the surface (Fibonacci sphere).
  (i) => {
    const y = 1 - (2 * (i + 0.5)) / COUNT;
    const r = Math.sqrt(1 - y * y);
    const angle = i * 2.39996; // golden angle: keeps points apart
    return [2.5 * r * Math.cos(angle), 2.5 * y, 2.5 * r * Math.sin(angle)];
  },

  // 1: Torus. A ring lying flat around the Y axis.
  (i) => {
    const rand = seededRandom(i);
    const u = rand() * TAU; // around the big ring
    const v = rand() * TAU; // around the tube
    const tube = 0.75;
    const ring = 2.0 + tube * Math.cos(v);
    return [ring * Math.cos(u), tube * Math.sin(v), ring * Math.sin(u)];
  },

  // 2: Heart. A point is kept if it falls inside the 3D heart formula
  //    (x^2 + 9/4 y^2 + z^2 - 1)^3 - x^2 z^3 - 9/80 y^2 z^3 <= 0.
  //    In that formula z points up, so z becomes Three.js Y and y becomes Z.
  (i) => {
    const rand = seededRandom(i);
    for (let tries = 0; tries < 1000; tries++) {
      const x = (rand() * 2 - 1) * 1.3;
      const y = (rand() * 2 - 1) * 0.9;
      const z = (rand() * 2 - 1) * 1.1;
      const t = x * x + 2.25 * y * y + z * z - 1;
      if (t * t * t - x * x * z * z * z - 0.1125 * y * y * z * z * z <= 0) {
        return [x * 2.0, z * 2.0, y * 2.0];
      }
    }
    return [0, 0, 0];
  },

  // 3: Galaxy. Three spiral arms in a tilted disk, thicker near the core.
  (i) => {
    const rand = seededRandom(i);
    const arm = i % 3;
    const t = rand(); // 0 near the core, 1 at the rim
    const r = 0.2 + t * 3.0;
    const angle = arm * (TAU / 3) + t * 4.2 + (rand() - 0.5) * 0.8 * (1 - 0.5 * t);
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const thickness = (rand() - 0.5) * (0.35 * (1 - t) + 0.08);
    const tilt = 0.9; // radians: tips the disk so the spiral is visible
    return [
      x,
      thickness * Math.cos(tilt) + z * Math.sin(tilt),
      z * Math.cos(tilt) - thickness * Math.sin(tilt),
    ];
  },
];

export function createParticles() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    60,
    window.innerWidth / window.innerHeight,
    0.1,
    100,
  );
  camera.position.z = 8;

  // alpha: true lets the dark CSS background show behind the particles.
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  const canvas = renderer.domElement;
  canvas.id = 'scene';
  document.body.append(canvas);

  // positions = where particles are now, targets = where the shape wants them.
  const positions = new Float32Array(COUNT * 3);
  const targets = new Float32Array(COUNT * 3);
  let shapeIndex = 0;

  function setShape(index) {
    shapeIndex = ((index % SHAPES.length) + SHAPES.length) % SHAPES.length;
    const shape = SHAPES[shapeIndex];
    for (let i = 0; i < COUNT; i++) {
      const [x, y, z] = shape(i);
      targets[i * 3] = x;
      targets[i * 3 + 1] = y;
      targets[i * 3 + 2] = z;
    }
    return SHAPE_NAMES[shapeIndex];
  }

  setShape(0);
  positions.set(targets); // start exactly on the first shape

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.PointsMaterial({
    color: 0x6fd6ff,
    size: 0.05,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending, // bright points add up to a soft glow
    depthWrite: false, // additive points should not hide each other
  });
  const points = new THREE.Points(geometry, material);
  scene.add(points);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  return {
    canvas,

    // Move to the next shape and return its name.
    nextShape: () => setShape(shapeIndex + 1),

    getShapeName: () => SHAPE_NAMES[shapeIndex],

    // state = { spread, rotX, rotY }, dt = seconds since the last frame.
    update(state, dt) {
      // 1 - exp(-speed * dt) gives the same motion per second at any frame
      // rate: at 30 fps and at 144 fps the particles cover the same distance
      // in the same amount of real time.
      const morph = 1 - Math.exp(-MORPH_SPEED * dt);
      const rotate = 1 - Math.exp(-ROTATE_SPEED * dt);
      const spread = state.spread;

      for (let i = 0; i < COUNT * 3; i += 3) {
        positions[i] += (targets[i] * spread - positions[i]) * morph;
        positions[i + 1] += (targets[i + 1] * spread - positions[i + 1]) * morph;
        positions[i + 2] += (targets[i + 2] * spread - positions[i + 2]) * morph;
      }
      geometry.attributes.position.needsUpdate = true;

      points.rotation.y += (state.rotY - points.rotation.y) * rotate;
      points.rotation.x += (state.rotX - points.rotation.x) * rotate;

      renderer.render(scene, camera);
    },
  };
}
