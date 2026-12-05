// Classic worker: MediaPipe's WASM loader uses importScripts internally.
let pose = null,
  core = null,
  canvas = null,
  ctx = null,
  previous = null,
  lastT = -1;
onmessage = async ({ data: d }) => {
  try {
    if (d.type === 'init') {
      core = await import('./analysis.js');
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
        const ballStart = performance.now();
        if (d.t - lastT > 0.35 || d.t < lastT) previous = null;
        let ball =
          d.serverBall !== undefined
            ? d.serverBall
            : core.findBall(ctx.getImageData(0, 0, d.width, d.height).data, d.width, d.height, {
                hue: d.hue,
                tolerance: d.tolerance,
                previous,
              });
        if (
          d.serverBall !== undefined &&
          ball &&
          previous &&
          Math.hypot(((ball.x - previous.x) * d.width) / d.height, ball.y - previous.y) > 0.28
        )
          ball = null;
        previous = ball;
        lastT = d.t;
        const ballMs = d.serverMs ?? performance.now() - ballStart,
          poseStart = performance.now();
        const result = pose.detectForVideo(img, d.timestamp);
        postMessage({
          type: 'result',
          generation: d.generation,
          t: d.t,
          landmarks: result.landmarks[0] ?? [],
          ball,
          ballMs,
          poseMs: performance.now() - poseStart,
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
