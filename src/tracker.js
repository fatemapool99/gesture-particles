import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

// BASE_URL is '/' in development and './' in the built site, so the model and
// wasm files load from the right folder on localhost and on any static host.
const asset = (path) => `${import.meta.env.BASE_URL}${path}`;

async function loadLandmarker() {
  // FilesetResolver picks the loader script and .wasm files from public/wasm.
  const fileset = await FilesetResolver.forVisionTasks(asset('wasm'));
  const options = {
    baseOptions: { modelAssetPath: asset('hand_landmarker.task'), delegate: 'GPU' },
    runningMode: 'VIDEO',
    numHands: 1,
  };

  try {
    return await HandLandmarker.createFromOptions(fileset, options);
  } catch (error) {
    // Some GPUs or drivers cannot use the GPU delegate. CPU is slower but works.
    console.warn('[tracker] GPU delegate failed. Retrying with CPU.', error);
    return await HandLandmarker.createFromOptions(fileset, {
      ...options,
      baseOptions: { ...options.baseOptions, delegate: 'CPU' },
    });
  }
}

// Ask for the camera, load the model, and return a small tracking object.
// onProgress(text) receives status messages while starting.
// Errors have `stage: 'camera' | 'model'` and, for camera errors, `code`.
export async function createTracker(video, { onProgress = () => {} } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    const error = new Error('Camera API is not available in this browser.');
    error.stage = 'camera';
    error.code = 'unsupported';
    throw error;
  }

  onProgress('Waiting for camera permission…');
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
    });
  } catch (cause) {
    const error = new Error(cause?.message || 'Could not open the camera.');
    error.stage = 'camera';
    error.code = cause?.name || 'Error';
    throw error;
  }

  try {
    video.srcObject = stream;
    await video.play();
  } catch (cause) {
    stream.getTracks().forEach((track) => track.stop());
    const error = new Error(cause?.message || 'Could not play the camera video.');
    error.stage = 'camera';
    error.code = cause?.name || 'Error';
    throw error;
  }

  onProgress('Loading hand-tracking model…');
  let landmarker;
  try {
    landmarker = await loadLandmarker();
  } catch (cause) {
    // Release the camera if the model could not be loaded.
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    const error = new Error(cause?.message || 'Could not load the hand model.');
    error.stage = 'model';
    throw error;
  }

  let lastVideoTime = -1;
  let lastTimestamp = -1;

  return {
    // Returns:
    //   undefined -> the video has no new frame yet, keep the old state
    //   null      -> a new frame was processed, but no hand is in it
    //   array     -> 21 landmarks of the hand
    detect() {
      if (video.readyState < 2 || video.videoWidth === 0) return undefined;
      if (video.currentTime === lastVideoTime) return undefined; // same frame
      lastVideoTime = video.currentTime;

      // The timestamp must always increase. performance.now() is a monotonic
      // clock in milliseconds, which is what detectForVideo expects.
      const timestamp = performance.now();
      if (timestamp <= lastTimestamp) return undefined;
      lastTimestamp = timestamp;

      const result = landmarker.detectForVideo(video, timestamp);
      return result.landmarks[0] ?? null;
    },

    stop() {
      stream.getTracks().forEach((track) => track.stop());
      video.srcObject = null;
      landmarker.close();
    },
  };
}
