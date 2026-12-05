// Original implementation. Coordinates are normalized; angles use source aspect ratio.
export const CONNECTIONS = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [24, 26],
  [26, 28],
  [27, 29],
  [29, 31],
  [28, 30],
  [30, 32],
];
export function angle(a, b, c, aspect = 1) {
  if (![a, b, c].every((p) => p && (p.visibility ?? 1) >= 0.6)) return null;
  const ux = (a.x - b.x) * aspect,
    uy = a.y - b.y,
    vx = (c.x - b.x) * aspect,
    vy = c.y - b.y;
  const den = Math.hypot(ux, uy) * Math.hypot(vx, vy);
  return den > 1e-8
    ? (Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / den))) * 180) / Math.PI
    : null;
}
export function poseMetrics(p, hand = 'right', aspect = 1) {
  if (!p?.length) return null;
  const i = hand === 'left' ? 0 : 1;
  const shoulder = p[11 + i],
    elbow = p[13 + i],
    wrist = p[15 + i];
  if (![shoulder, elbow, wrist].every((x) => x && x.visibility >= 0.6)) return null;
  return {
    elbow: angle(shoulder, elbow, wrist, aspect),
    knee: angle(p[23 + i], p[25 + i], p[27 + i], aspect),
    wrist,
    shoulder,
  };
}
export function hsv(r, g, b) {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    d = max - min;
  let h = 0;
  if (d)
    h =
      (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) *
      60;
  return [h, max === 0 ? 0 : d / max, max];
}
function motionScore(x, y, radius, previous, aspect, searchRadius) {
  if (!previous) return 1;
  const distance = Math.hypot((x - previous.x) * aspect, y - previous.y);
  const sizeRatio = previous.r && radius ? Math.max(radius / previous.r, previous.r / radius) : 1;
  if (distance > searchRadius || sizeRatio > 2.25) return 0;
  return 1 / ((1 + (3 * distance) / searchRadius) * sizeRatio);
}

export function findBall(
  rgba,
  w,
  h,
  { hue = 25, tolerance = 22, previous = null, searchRadius = 0.28, wrists = [] } = {},
) {
  const n = w * h,
    mask = new Uint8Array(n),
    queue = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const [hh, s, v] = hsv(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
    const delta = Math.abs(hh - hue);
    if (Math.min(delta, 360 - delta) <= tolerance && s > 0.38 && v > 0.2) mask[i] = 1;
  }
  let best = null,
    bestScore = 0;
  for (let i = 0; i < n; i++) {
    if (mask[i] !== 1) continue;
    let head = 0,
      tail = 1,
      count = 0,
      sx = 0,
      sy = 0,
      minX = w,
      maxX = 0,
      minY = h,
      maxY = 0;
    queue[0] = i;
    mask[i] = 2;
    while (head < tail) {
      const p = queue[head++],
        x = p % w,
        y = (p / w) | 0;
      count++;
      sx += x;
      sy += y;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minY = Math.min(minY, y);
      maxY = Math.max(maxY, y);
      if (x > 0 && mask[p - 1] === 1) {
        mask[p - 1] = 2;
        queue[tail++] = p - 1;
      }
      if (x < w - 1 && mask[p + 1] === 1) {
        mask[p + 1] = 2;
        queue[tail++] = p + 1;
      }
      if (y > 0 && mask[p - w] === 1) {
        mask[p - w] = 2;
        queue[tail++] = p - w;
      }
      if (y < h - 1 && mask[p + w] === 1) {
        mask[p + w] = 2;
        queue[tail++] = p + w;
      }
    }
    const bw = maxX - minX + 1,
      bh = maxY - minY + 1,
      ratio = bw / bh,
      fill = count / (bw * bh);
    if (count < 7 || count > n * 0.025 || ratio < 0.55 || ratio > 1.8 || fill < 0.42) continue;
    const x = sx / count / w,
      y = sy / count / h,
      r = Math.sqrt(count / Math.PI) / w;
    // A disk fills about pi/4 of its bounding box. A solid square used to score better.
    const shape = Math.min(ratio, 1 / ratio) * (1 - Math.abs(fill - Math.PI / 4));
    let score = shape * motionScore(x, y, r, previous, w / h, searchRadius);
    if (!previous && wrists.length) {
      const distance = Math.min(...wrists.map((p) => Math.hypot(((x - p.x) * w) / h, y - p.y)));
      score *= 1 + 0.5 * Math.max(0, 1 - distance / 0.25);
    }
    if (score > bestScore) {
      bestScore = score;
      best = { x, y, r, confidence: Math.min(0.95, score), pixels: count };
    }
  }
  return best;
}

export class BallTracker {
  last = null;
  velocity = null;

  update(rgba, w, h, t, { hue, tolerance, wrists, serverBall } = {}) {
    const dt = this.last ? t - this.last.t : Infinity;
    if (dt <= 0 || dt > 0.35) {
      this.last = null;
      this.velocity = null;
    }
    let previous = null;
    let searchRadius = 0.28;
    if (this.last) {
      // Limit extrapolation near a bounce or a sudden change of direction.
      const horizon = Math.min(dt, 0.18);
      previous = {
        x: this.last.x + (this.velocity?.x ?? 0) * horizon,
        y: this.last.y + (this.velocity?.y ?? 0) * horizon,
        r: this.last.r,
      };
      const radiusInFrameHeights = ((this.last.r ?? 0) * w) / h;
      searchRadius = Math.min(0.35, 2 * radiusInFrameHeights + 0.045 + dt * (this.velocity ? 0.65 : 1.5));
    }
    let ball;
    if (serverBall === undefined) {
      ball = findBall(rgba, w, h, { hue, tolerance, previous, searchRadius, wrists });
    } else {
      ball = serverBall;
      if (ball && !motionScore(ball.x, ball.y, ball.r, previous, w / h, searchRadius)) ball = null;
    }
    // Keep the search history through brief occlusions. Only measurements leave the tracker.
    if (!ball) return null;
    if (this.last) {
      const vx = (ball.x - this.last.x) / dt;
      const vy = (ball.y - this.last.y) / dt;
      this.velocity = this.velocity
        ? { x: 0.75 * vx + 0.25 * this.velocity.x, y: 0.75 * vy + 0.25 * this.velocity.y }
        : { x: vx, y: vy };
    }
    this.last = { ...ball, t };
    return ball;
  }
}
export class ShotEngine {
  constructor() {
    this.reset();
  }
  reset() {
    this.prep = null;
    this.pending = null;
    this.lastPose = null;
    this.lastBall = null;
    this.lastTime = null;
    this.cooldown = -10;
    this.trail = [];
  }
  update({ t, metrics: m, ball, hoop }) {
    const events = [];
    if (this.lastTime !== null && (t < this.lastTime || t - this.lastTime > 1)) {
      this.prep = null;
      this.lastPose = null;
      this.lastBall = null;
      if (this.pending?.followActive) {
        this.pending.followThrough = null;
        this.pending.followActive = false;
      }
    }
    this.lastTime = t;
    if (ball) {
      this.trail.push({ ...ball, t });
      this.trail = this.trail.filter((p) => t - p.t < 3).slice(-100);
    } else this.trail = this.trail.filter((p) => t - p.t < 3);
    if (m?.elbow !== null && m) {
      if (m.elbow < 120 && m.wrist.y < m.shoulder.y + 0.2 && !this.pending && t > this.cooldown) {
        if (!this.prep) this.prep = { t, knee: m.knee };
        if (m.knee !== null)
          this.prep.knee = this.prep.knee === null ? m.knee : Math.min(this.prep.knee, m.knee);
      }
      if (this.prep && t - this.prep.t > 2) this.prep = null;
      const rising =
        this.lastPose && t - this.lastPose.t < 0.35 && m.wrist.y < this.lastPose.wrist.y - 0.003;
      if (this.prep && m.elbow > 145 && m.wrist.y < m.shoulder.y && rising && !this.pending) {
        const nearBall = this.trail.some(
          (b) => t - b.t < 0.5 && Math.hypot(b.x - m.wrist.x, b.y - m.wrist.y) < 0.22,
        );
        this.pending = {
          id: globalThis.crypto?.randomUUID?.() ?? String(t),
          time: t,
          elbow: m.elbow,
          knee: this.prep.knee,
          releaseTime: t - this.prep.t,
          followThrough: 0,
          followActive: true,
          followLast: t,
          outcome: 'review',
          origin: 'auto',
          evidence: nearBall ? 'Pose + nearby ball' : 'Pose candidate',
          path: [],
          cross: null,
        };
        this.prep = null;
        events.push({ type: 'release', shot: { ...this.pending } });
      }
      if (this.pending && this.pending.followActive) {
        const s = this.pending;
        if (t - s.followLast > 0.3) {
          s.followThrough = null;
          s.followActive = false;
        } else if (m.wrist.y < m.shoulder.y && m.elbow > 140) {
          s.followThrough = Math.min(1.2, t - s.time);
          s.followLast = t;
          if (s.followThrough >= 1.2) s.followActive = false;
        } else s.followActive = false;
      }
      this.lastPose = { ...m, t };
    } else if (this.pending && t - this.pending.followLast > 0.3) {
      this.pending.followThrough = null;
      this.pending.followActive = false;
    }
    const s = this.pending;
    if (s && ball) {
      s.path.push({ ...ball, t });
      s.path = s.path.slice(-100);
      const prev = this.lastBall;
      if (hoop && prev && t - prev.t < 0.3 && prev.t >= s.time && ball.y > prev.y) {
        if (prev.y < hoop.y && ball.y >= hoop.y) {
          const x = prev.x + ((ball.x - prev.x) * (hoop.y - prev.y)) / (ball.y - prev.y);
          if (Math.abs(x - (hoop.x1 + hoop.x2) / 2) < (hoop.x2 - hoop.x1) * 2)
            s.cross = { x, t, inside: x > hoop.x1 && x < hoop.x2 };
        }
        if (
          s.cross &&
          t - s.cross.t < 1 &&
          ball.y > hoop.y + 0.055 &&
          Math.abs(ball.x - s.cross.x) < 0.12
        ) {
          s.outcome = s.cross.inside ? 'make' : 'miss';
          s.evidence = s.cross.inside
            ? 'Estimated downward rim crossing'
            : 'Estimated outside-rim crossing';
        }
      }
    }
    if (ball) this.lastBall = { ...ball, t };
    else if (this.lastBall && t - this.lastBall.t > 0.3) this.lastBall = null;
    if (s && (t - s.time >= 3.2 || (s.outcome !== 'review' && t - s.time >= 1.2))) {
      events.push({ type: 'shot', shot: this.finish() });
    }
    return { events, trail: this.trail };
  }
  finish() {
    if (!this.pending) return null;
    const s = { ...this.pending };
    delete s.followActive;
    delete s.followLast;
    delete s.cross;
    this.cooldown = s.time + 1.5;
    this.pending = null;
    return s;
  }
}
export function summary(shots) {
  const makes = shots.filter((s) => s.outcome === 'make').length,
    misses = shots.filter((s) => s.outcome === 'miss').length;
  return {
    attempts: shots.length,
    makes,
    misses,
    review: shots.length - makes - misses,
    percentage: makes + misses ? (100 * makes) / (makes + misses) : null,
  };
}
export function distribution(values) {
  const xs = values.filter(Number.isFinite);
  if (!xs.length) return null;
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return {
    n: xs.length,
    mean,
    sd: Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length),
  };
}
export function coaching(shots) {
  const measured = shots.filter((s) => s.origin === 'auto' && Number.isFinite(s.elbow));
  if (!measured.length)
    return [
      'Your feedback starts with your first measured shot. Keep your full body and the hoop in frame.',
    ];
  const tips = [],
    last = measured.at(-1),
    baseline = measured.slice(0, -1);
  if (baseline.length < 5)
    tips.push(
      `${measured.length} measured shot${measured.length === 1 ? '' : 's'} collected. Build a baseline of at least 6 shots for personal comparisons.`,
    );
  else {
    const e = distribution(baseline.map((s) => s.elbow)),
      tempo = distribution(baseline.map((s) => s.releaseTime));
    if (Math.abs(last.elbow - e.mean) > Math.max(20, 2 * e.sd))
      tips.push(
        'Your latest projected elbow angle differs from your usual range. Review the release frame and camera position before changing your motion.',
      );
    if (tempo && Math.abs(last.releaseTime - tempo.mean) > Math.max(0.2, 2 * tempo.sd))
      tips.push(
        'Your latest preparation-to-extension timing differs from your baseline. Try a few relaxed repetitions with a repeatable rhythm.',
      );
    if (!tips.length)
      tips.push(
        'Your latest measured elbow angle and rhythm are within the broad range of your previous shots. Keep building a repeatable routine.',
      );
  }
  if (last.followThrough === null)
    tips.push(
      'The arm was obscured after release. Follow-through duration is unavailable for that shot.',
    );
  tips.push(
    'Follow-through is observed arm extension, not proof of shot quality. Single-camera angles are 2D estimates.',
  );
  return tips;
}
