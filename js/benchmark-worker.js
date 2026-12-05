import { findBall } from './analysis.js';
onmessage = () => {
  const width = 320,
    height = 180,
    data = new Uint8ClampedArray(width * height * 4),
    durations = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4,
        b = (x - 160) ** 2 + (y - 90) ** 2 < 100;
      data.set(b ? [230, 110, 25, 255] : [24, 32, 48, 255], i);
    }
  for (let i = 0; i < 10; i++) findBall(data, width, height);
  let detected = 0;
  for (let i = 0; i < 60; i++) {
    const t = performance.now();
    if (findBall(data, width, height)) detected++;
    durations.push(performance.now() - t);
  }
  durations.sort((a, b) => a - b);
  postMessage({
    kind: 'Synthetic color-tracker microbenchmark (not real shot accuracy)',
    frames: 60,
    width,
    height,
    medianMs: durations[30],
    p95Ms: durations[57],
    detectedFrames: detected,
    userAgent: navigator.userAgent,
    at: new Date().toISOString(),
  });
};
