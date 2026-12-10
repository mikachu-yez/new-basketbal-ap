// Classic worker: MediaPipe's WASM loader uses importScripts internally.
let pose = null,
  core = null,
  canvas = null,
  ctx = null,
  tracker = null,
  trackingKey = '',
  lockModule, lock, lockGeneration, poseCount = 1;
onmessage = async ({ data: d }) => {
  try {
    if (d.type === 'clear-lock') {
      lock = null;
      lockGeneration = undefined;
      return;
    }
    if (d.type === 'init') {
      core = await import('./analysis.js');
      lockModule = await import('./shooter-lock.js');
      const { FilesetResolver, PoseLandmarker } = await import('../vendor/vision_bundle.mjs');
      const files = await FilesetResolver.forVisionTasks(
        new URL('../vendor/wasm/', self.location).href.replace(/\/$/, ''),
      );
      pose = await PoseLandmarker.createFromOptions(files, {
        baseOptions: {
          modelAssetPath: new URL('../models/pose_landmarker_lite.task', self.location).href,
          delegate: 'CPU',
        },
        runningMode: 'VIDEO',
        numPoses: 1,
        minPoseDetectionConfidence: 0.55,
        minPosePresenceConfidence: 0.55,
        minTrackingConfidence: 0.55,
        outputSegmentationMasks: false,
      });
      postMessage({ type: 'ready' });
      return;
    }
    if (d.type === 'frame') {
      const start = performance.now(),
        img = d.bitmap;
      try {
        if (!canvas || canvas.width !== d.width || canvas.height !== d.height) {
          canvas = new OffscreenCanvas(d.width, d.height);
          ctx = canvas.getContext('2d', { willReadFrequently: true });
        }
        ctx.drawImage(img, 0, 0, d.width, d.height);
        const requiredCount = d.live ? 2 : 1;
        if (requiredCount !== poseCount) {
          await pose.setOptions({ numPoses: requiredCount });
          poseCount = requiredCount;
        }
        const poseStart = performance.now();
        const result = pose.detectForVideo(img, d.timestamp);
        const poseMs = performance.now() - poseStart;
        const pixels = d.live || d.serverBall === undefined
          ? ctx.getImageData(0, 0, d.width, d.height).data : null;
        let landmarks = result.landmarks[0] ?? [];
        if (d.live) {
          if (lockGeneration !== d.generation) {
            lock = new lockModule.ShooterLock();
            lockGeneration = d.generation;
          }
          const track = lock.observe(result.landmarks, d.t, pixels, d.width, d.height);
          landmarks = track.points ?? [];
          if (track.status !== 'locked') {
            postMessage({ type: 'scan', generation: d.generation, status: track.status,
              progress: track.progress, landmarks, t: d.t });
            return;
          }
        }
        const ballStart = performance.now();
        const local = d.serverBall === undefined;
        const key = [d.generation, d.hue, d.tolerance, d.width, d.height, local].join('/');
        if (key !== trackingKey) {
          tracker = new core.BallTracker();
          trackingKey = key;
        }
        const wrists = [landmarks[15], landmarks[16]].filter((p) => p && p.visibility >= 0.6);
        const ball = tracker.update(pixels, d.width, d.height, d.t, {
          hue: d.hue,
          tolerance: d.tolerance,
          wrists,
          serverBall: d.serverBall,
        });
        const ballMs = d.serverMs ?? performance.now() - ballStart;
        postMessage({
          type: 'result',
          generation: d.generation,
          t: d.t,
          landmarks,
          ball,
          ballMs,
          poseMs,
          totalMs: performance.now() - start + (d.serverMs ?? 0),
        });
      } finally {
        img.close();
      }
    }
  } catch (e) {
    postMessage({ type: 'error', message: e.message, generation: d.generation });
  }
};
