// A short-lived track for this camera view. All distances are measured in image-height units.
export const scanGuide = { left: 0.27, right: 0.73, top: 0.12, bottom: 0.88 };

function candidate(points, aspect, image, width, height) {
  const torso = [11, 12, 23, 24].map(index => points[index]);
  if (!torso.every(p => p && p.visibility >= 0.6)) return null;
  const x = torso.reduce((sum, p) => sum + p.x, 0) / 4;
  const y = torso.reduce((sum, p) => sum + p.y, 0) / 4;
  const size = Math.hypot((torso[0].x + torso[1].x - torso[2].x - torso[3].x) * aspect,
                          torso[0].y + torso[1].y - torso[2].y - torso[3].y) / 2;
  if (size < 0.055 || x < 0 || y < 0 || x >= 1 || y >= 1) return null;
  // Five pixels inside the torso help distinguish nearby jerseys. Never persist the samples.
  const samples = [ { x, y }, ...torso.map(p => ({ x: (p.x+x)/2, y: (p.y+y)/2 })) ];
  const color = [0, 1, 2].map(channel => samples.map(p => {
    const col = Math.max(0, Math.min(width-1, Math.floor(p.x*width)));
    const row = Math.max(0, Math.min(height-1, Math.floor(p.y*height)));
    return image[4*(row*width+col)+channel] / 255;
  }).sort((a,b) => a-b)[2]);
  return { x, y, size, color, points };
}

function matches(a, b, aspect) {
  const distance = Math.hypot((a.x-b.x)*aspect, a.y-b.y);
  return distance < a.size*0.8 && Math.abs(Math.log(a.size/b.size)) < 0.42 &&
    a.color.every((v, i) => Math.abs(v-b.color[i]) < 0.30);
}

export class ShooterLock {
  constructor() {
    this.last = null;
    this.locked = false;
    this.frames = 0;
    this.lastSeen = -Infinity;
  }
  observe(poses, time, image, width, height) {
    const aspect = width/height;
    const people = poses.map(p => candidate(p, aspect, image, width, height)).filter(Boolean);
    if (!this.locked) {
      const centered = people.filter(p => p.x >= scanGuide.left && p.x <= scanGuide.right &&
        p.y >= scanGuide.top && p.y <= scanGuide.bottom);
      const person = centered.length === 1 ? centered[0] : null;
      if (!person || !this.last || time-this.lastSeen > 0.6 || !matches(this.last, person, aspect)) {
        this.started = time;
        this.frames = 0;
      }
      this.last = person;
      if (!person) return { status: 'scanning', progress: 0 };
      this.frames++;
      this.lastSeen = time;
      const progress = Math.min(1, (time-this.started)/1.2, this.frames/5);
      if (progress < 1) return { status: 'scanning', progress, points: person.points };
      this.locked = true;
      this.initialColor = person.color;
      return { status: 'locked', points: person.points };
    }
    const nearby = people.filter(p => Math.hypot((p.x-this.last.x)*aspect, p.y-this.last.y) < this.last.size*0.8);
    if (nearby.length > 1 || time-this.lastSeen > 0.75) return { status: 'lost' };
    const person = nearby[0];
    if (!person || !matches(this.last, person, aspect) ||
        !this.initialColor.every((v,i) => Math.abs(v-person.color[i]) < 0.33)) return { status: 'waiting' };
    this.last = person;
    this.lastSeen = time;
    return { status: 'locked', points: person.points };
  }
}
