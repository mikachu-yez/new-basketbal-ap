import { scanGuide } from './shooter-lock.js';
import {
  ShotEngine,
  poseMetrics,
  summary,
  distribution,
  coaching,
  CONNECTIONS,
  hsv,
} from './analysis.js';
import { readHistory, writeSession, clearHistory, download } from './storage.js';
const $ = (id) => document.getElementById(id),
  video = $('video'),
  overlay = $('overlay'),
  ctx = overlay.getContext('2d'),
  engine = new ShotEngine();
const PROFILES = {
  battery: { width: 256, fps: 8 },
  balanced: { width: 320, fps: 12 },
  detail: { width: 480, fps: 20 },
};
const state = {
  source: null,
  stream: null,
  url: null,
  worker: null,
  ready: false,
  busy: false,
  running: false,
  generation: 0,
  lastMedia: -1,
  lastSend: 0,
  hoop: null,
  calibrating: null,
  points: [],
  hue: 25,
  frame: null,
  samples: [],
  session: newSession(),
  recording: null,
  recorder: null,
  chunks: [],
  recordTimer: null,
  recordUrl: null,
  server: false,
  benchmark: null,
  analysisEnd: 0,
  editId: null,
  videoPassDone: false,
};
let frameRequest = 0,
  workerPromise = null,
  requestWatchdog = null;
state.overlays = [];
state.replayOffset = 0;
try {
  const settings = JSON.parse(localStorage.getItem('arclab.settings.v1') || '{}');
  for (const id of ['hand', 'profile', 'facing', 'tolerance'])
    if (settings[id] !== undefined) $(id).value = settings[id];
  if (Number.isFinite(settings.hue)) state.hue = settings.hue;
} catch {}
function saveSettings() {
  try {
    localStorage.setItem(
      'arclab.settings.v1',
      JSON.stringify(
        Object.fromEntries([
          ...['hand', 'profile', 'facing', 'tolerance'].map((id) => [id, $(id).value]),
          ['hue', state.hue],
        ]),
      ),
    );
  } catch {}
}
for (const id of ['hand', 'profile', 'facing', 'tolerance'])
  $(id).addEventListener('change', saveSettings);
function newSession() {
  return {
    id: crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    shots: [],
    source: 'manual',
    name: 'Shooting session',
  };
}
function notice(text, error = false) {
  $('notice').textContent = text;
  $('notice').classList.toggle('error', error);
}
function value(n, suffix = '', digits = 0) {
  return Number.isFinite(n) ? n.toFixed(digits) + suffix : '—';
}
function time(t) {
  if (!Number.isFinite(t)) return '—';
  return `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
}
function save() {
  try {
    writeSession(state.session);
    $('sessionSave').textContent = 'Metrics saved on this device';
  } catch {
    $('sessionSave').textContent = 'Storage full or blocked — export to keep your session';
  }
}
function currentTime() {
  const elapsed = Number.isFinite(video.currentTime) ? video.currentTime : 0;
  return elapsed + (state.source === 'camera' ? state.liveOffset || 0 : 0);
}
function duration() {
  return Number.isFinite(video.duration) ? video.duration : state.replayDuration || 0;
}
function view(id) {
  document.querySelectorAll('.view').forEach((v) => (v.hidden = v.id !== id));
  document
    .querySelectorAll('[data-view]')
    .forEach((b) => b.classList.toggle('active', b.dataset.view === id));
  $('viewLabel').textContent = {
    training: 'Training studio',
    history: 'Shooting history',
    performance: 'Performance',
    settings: 'Settings & privacy',
  }[id];
  if (id === 'history') renderHistory();
  if (id === 'performance') renderPerformance();
}
document.querySelectorAll('[data-view]').forEach((b) => (b.onclick = () => view(b.dataset.view)));
document.querySelector('.brand').onclick = (e) => {
  e.preventDefault();
  view('training');
};
function render() {
  const s = summary(state.session.shots);
  for (const key of ['attempts', 'makes', 'misses']) $(key).textContent = s[key];
  $('reviews').textContent = s.review;
  $('percentage').textContent = value(s.percentage, '%');
  $('fgNote').textContent =
    s.makes + s.misses
      ? `${s.makes + s.misses} classified · ${s.review} awaiting review`
      : 'No classified shots yet';
  const rows = $('shotRows');
  rows.replaceChildren();
  if (!s.attempts) {
    const tr = rows.insertRow();
    const cell = tr.insertCell();
    cell.colSpan = 5;
    cell.className = 'empty-cell';
    cell.textContent = 'No shots yet. Your session will build here.';
  }
  state.session.shots
    .slice()
    .reverse()
    .forEach((shot, index) => {
      const tr = rows.insertRow();
      const cell = tr.insertCell(),
        seek = document.createElement('button');
      seek.className = 'link-button';
      seek.textContent = `${s.attempts - index} · ${time(shot.time)}`;
      seek.onclick = () => jumpTo(shot);
      cell.append(seek);
      const result = document.createElement('span');
      result.className = `result-badge ${shot.outcome}`;
      result.textContent =
        shot.outcome === 'review' ? 'Needs review' : shot.outcome === 'make' ? 'Make' : 'Miss';
      const small = document.createElement('small');
      small.textContent = shot.corrected
        ? 'Confirmed'
        : shot.origin === 'manual'
          ? 'Manual'
          : 'Estimate';
      result.append(small);
      tr.insertCell().append(result);
      tr.insertCell().textContent = value(shot.elbow, '°');
      tr.insertCell().textContent = value(shot.releaseTime, ' s', 2);
      const edit = document.createElement('button');
      edit.className = 'link-button';
      edit.textContent = 'Edit';
      edit.onclick = () => editShot(shot);
      tr.insertCell().append(edit);
    });
  $('coachNotes').replaceChildren(
    ...coaching(state.session.shots).map((text) => {
      const p = document.createElement('p');
      p.textContent = text;
      return p;
    }),
  );
  const angles = state.session.shots
      .filter((s) => s.origin === 'auto')
      .map((s) => s.elbow)
      .filter(Number.isFinite),
    d = distribution(angles);
  $('consistencyText').textContent = d
    ? `${d.n} measured releases · mean ${d.mean.toFixed(0)}° · spread ±${d.sd.toFixed(0)}° (1 SD)`
    : 'Measured shots will reveal your own range.';
  $('consistencyChart').replaceChildren(
    ...angles.slice(-30).map((a) => {
      const bar = document.createElement('span');
      bar.style.height = `${Math.max(2, (a / 180) * 45)}px`;
      bar.title = `${a.toFixed(0)}° projected elbow`;
      return bar;
    }),
  );
}
function renderHistory() {
  const list = $('historyList');
  list.replaceChildren();
  const sessions = readHistory();
  if (!sessions.length) {
    const p = document.createElement('div');
    p.className = 'panel history-empty';
    p.textContent = 'Your first session is still ahead. Track a shot to save local history.';
    list.append(p);
    return;
  }
  sessions.forEach((s) => {
    const card = document.createElement('article');
    card.className = 'panel history-card';
    const left = document.createElement('div'),
      h = document.createElement('h2'),
      p = document.createElement('p'),
      stats = summary(s.shots);
    h.textContent = new Date(s.createdAt).toLocaleString();
    p.textContent = `${stats.attempts} shots · ${stats.makes} makes · ${stats.misses} misses · ${stats.review} to review · ${value(stats.percentage, '%')}`;
    left.append(h, p);
    const b = document.createElement('button');
    b.className = 'button secondary';
    b.textContent = 'Open session';
    b.onclick = () => {
      closeSource();
      save();
      state.session = s;
      engine.reset();
      render();
      view('training');
      notice('Saved metrics opened. Replay requires the original video to be selected again.');
    };
    card.append(left, b);
    list.append(card);
  });
}
function editShot(shot = null) {
  state.editId = shot?.id ?? null;
  $('dialogTitle').textContent = shot ? 'Review shot' : 'Add a missed detection';
  $('shotOutcome').value = shot?.outcome ?? 'review';
  $('shotEvidence').textContent =
    shot?.evidence ??
    'Manual event at the current video time. No pose measurements will be invented.';
  $('deleteShot').hidden = !shot;
  $('shotDetails').replaceChildren();
  if (shot) {
    for (const text of [
      `Projected elbow: ${value(shot.elbow, '°')} · knee: ${value(shot.knee, '°')}`,
      `Preparation to extension: ${value(shot.releaseTime, ' s', 2)}`,
      `Observed extended-arm hold: ${value(shot.followThrough, ' s', 2)} (capped at 1.2 s)`,
    ]) {
      const p = document.createElement('p');
      p.textContent = text;
      $('shotDetails').append(p);
    }
  }
  $('shotDialog').showModal();
}
function jumpTo(shot) {
  if (state.source !== 'file') {
    notice('Use recorded video or the saved live replay to inspect a release.');
    return;
  }
  pauseAnalysis();
  video.pause();
  video.currentTime = Math.max(0, shot.time - (state.replayOffset || 0) - 0.3);
  notice('Replay only. Play at 0.25× to inspect this release; replay does not add shots.');
}
$('addShot').onclick = () => editShot();
$('saveShot').onclick = () => {
  let shot = state.session.shots.find((s) => s.id === state.editId);
  if (!shot) {
    shot = {
      id: crypto.randomUUID(),
      time: currentTime(),
      origin: 'manual',
      elbow: null,
      knee: null,
      releaseTime: null,
      followThrough: null,
      path: [],
      evidence: 'Manually entered',
    };
    state.session.shots.push(shot);
  }
  shot.outcome = $('shotOutcome').value;
  shot.corrected = true;
  save();
  render();
  $('shotDialog').close();
};
$('deleteShot').onclick = () => {
  state.session.shots = state.session.shots.filter((s) => s.id !== state.editId);
  save();
  render();
  $('shotDialog').close();
};
$('newSession').onclick = () => {
  pauseAnalysis();
  save();
  state.session = newSession();
  state.session.source = state.source ?? 'manual';
  state.session.mediaKey = state.currentMediaKey;
  state.overlays = [];
  engine.reset();
  state.videoPassDone = false;
  state.analysisEnd = 0;
  render();
  notice('New session started. Previous metrics remain in Shooting history.');
};
$('exportSession').onclick = () =>
  download(
    {
      ...state.session,
      limitations: 'Prototype estimates. 2D projected angles. Human review required.',
    },
    `arclab-session-${state.session.createdAt.slice(0, 10)}.json`,
  );
$('exportAll').onclick = () => download(readHistory(), 'arclab-history.json');
$('clearData').onclick = () => {
  if (!confirm('Delete all saved shot metrics in this browser?')) return;
  pauseAnalysis();
  clearHistory();
  state.session = newSession();
  engine.reset();
  render();
  notice('All local shot history deleted.');
};
function flushPending() {
  const shot = engine.finish();
  if (shot) {
    state.session.shots.push(shot);
    save();
    render();
  }
}
function pauseAnalysis() {
  state.running = false;
  state.shooterLocked = false;
  state.worker?.postMessage({ type: 'clear-lock' });
  state.generation++;
  clearTimeout(requestWatchdog);
  requestWatchdog = null;
  state.busy = false;
  $('analyze').textContent = state.source === 'camera' ? 'Scan shooter & start' : 'Start analysis';
  $('streamStatus').classList.remove('running');
  $('streamStatus').textContent = state.source ? 'Ready' : 'Camera off';
  flushPending();
  if (state.recorder?.state === 'recording') stopRecording();
}
function closeSource() {
  state.sourceToken = (state.sourceToken || 0) + 1;
  cameraBusy(false);
  $('cameraFeedback').textContent = '';
  $('cameraControls').hidden = false;
  $('stage').classList.remove('portrait-feed');
  state.points = [];
  state.trail = [];
  pauseAnalysis();
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
  video.pause();
  video.srcObject = null;
  video.removeAttribute('src');
  video.load();
  if (state.url) URL.revokeObjectURL(state.url);
  state.url = null;
  state.source = null;
  state.frame = null;
  state.hoop = null;
  state.calibrating = null;
  engine.reset();
  $('hoopStatus').textContent = 'Tap the left and right rim edges at ball-crossing height.';
  $('emptyStage').hidden = false;
  $('stageHud').hidden = true;
  $('calibrationHint').hidden = true;
  $('stage').classList.remove('calibrating');
  $('replayControls').hidden = true;
  for (const id of ['analyze', 'stopSource', 'calibrate', 'sampleBall']) $(id).disabled = true;
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  $('sourceLabel').textContent = 'Set up your view. Find your rhythm.';
  $('streamStatus').textContent = 'Camera off';
}
const facingNames = { environment: 'Back camera', user: 'Front camera' };
function cameraBusy(busy) {
  for (const id of ['startCamera', 'cameraMode', 'facing']) $(id).disabled = busy;
}
async function acquireCamera(facing, token) {
  const videoOptions = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 24, max: 30 },
  };
  const request = (constraint) => navigator.mediaDevices.getUserMedia({
    audio: false, video: { ...videoOptions, facingMode: constraint },
  });
  try {
    return { stream: await request({ exact: facing }), fallback: false };
  } catch (error) {
    if (token !== state.sourceToken || !['OverconstrainedError', 'NotFoundError'].includes(error.name)) throw error;
    // Some single-camera phones and desktop webcams do not report a facing mode.
    return { stream: await request({ ideal: facing }), fallback: true };
  }
}
async function openCamera() {
  const switching = state.source === 'camera';
  const elapsed = switching ? currentTime() : 0;
  const facing = $('facing').value;
  closeSource(); // Mobile browsers may require releasing the current lens before opening another.
  const token = state.sourceToken;
  cameraBusy(true);
  $('cameraFeedback').textContent = 'Opening camera…';
  try {
    if (!isSecureContext || !navigator.mediaDevices?.getUserMedia)
      throw new Error('Open the HTTPS site in your phone browser to use the camera.');
    const { stream, fallback } = await acquireCamera(facing, token);
    if (token !== state.sourceToken) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    state.stream = stream;
    video.srcObject = stream;
    await video.play();
    if (token !== state.sourceToken) return;
    if (!switching && state.session.shots.length) {
      save();
      state.session = newSession();
      render();
    }
    state.liveOffset = elapsed - video.currentTime;
    state.overlays = [];
    state.replayOffset = 0;
    state.replayDuration = 0;
    state.currentMediaKey = null;
    sourceReady('camera');
    const track = stream.getVideoTracks()[0];
    const actual = track?.getSettings?.().facingMode;
    const active = facingNames[actual] || track?.label || 'Camera';
    const alternate = actual ? actual !== facing : fallback;
    $('cameraFeedback').textContent = alternate
      ? 'Requested lens unavailable. Using ' + active + '.'
      : active + ' active';
    notice(switching ? 'Camera switched. Mark the rim in this view, then restart analysis. Your shot log is preserved.'
                     : 'Camera ready. Mark the rim, then start analysis.');
  } catch (error) {
    if (token !== state.sourceToken) return;
    closeSource();
    const message = error.name === 'NotAllowedError'
      ? 'Allow camera access in your browser, or choose a recorded video.'
      : error.name === 'NotReadableError' ? 'Camera busy. Close other camera apps and try again.'
      : error.name === 'NotFoundError' ? 'No camera available. Choose a recorded video.'
      : error.message;
    $('cameraFeedback').textContent = message;
    notice(message, true);
  } finally {
    if (token === state.sourceToken) cameraBusy(false);
  }
}
$('facing').addEventListener('change', () => {
  if (state.source === 'camera') openCamera();
});
function sourceReady(source) {
  state.source = source;
  $('analyze').textContent = source === 'camera' ? 'Scan shooter & start' : 'Start analysis';
  $('liveMetrics').textContent = source === 'camera'
    ? 'Stand inside the guide, then scan the shooter.' : 'Waiting for a visible pose';
  $('cameraControls').hidden = source === 'file';
  updateFeedShape();
  state.session.source = source;
  state.lastMedia = -1;
  state.videoPassDone = false;
  state.analysisEnd = 0;
  state.hoop = null;
  engine.reset();
  $('emptyStage').hidden = true;
  $('stageHud').hidden = false;
  for (const id of ['analyze', 'stopSource', 'calibrate', 'sampleBall']) $(id).disabled = false;
  $('sourceLabel').textContent =
    source === 'camera' ? 'Live view · silent camera feed' : 'Local video · no upload';
  $('streamStatus').textContent = 'Ready';
  $('replayControls').hidden = source !== 'file';
  $('cameraMode').classList.toggle('selected', source === 'camera');
  $('videoMode').classList.toggle('selected', source === 'file');
  resize();
}
async function openFile(file, preserve = false) {
  if (!file) return;
  const key = file instanceof File ? [file.name, file.size, file.lastModified].join('|') : null;
  closeSource();
  if (!preserve) {
    state.overlays = [];
    state.replayOffset = 0;
    state.replayDuration = 0;
    if (state.session.shots.length && state.session.mediaKey !== key) {
      save();
      state.session = newSession();
      render();
    }
    state.session.mediaKey = key;
  }
  const token = state.sourceToken;
  state.currentMediaKey = key;
  state.url = URL.createObjectURL(file);
  video.src = state.url;
  try {
    await new Promise((resolve, reject) => {
      video.onloadedmetadata = resolve;
      video.onerror = () =>
        reject(new Error('Chrome could not decode this video. Try an H.264 MP4 or WebM file.'));
    });
    if (token !== state.sourceToken) return;
    sourceReady('file');
    if (state.session.shots.length && !preserve) state.videoPassDone = true;
    notice(
      'Video ready. Calibrate the rim on a visible frame. Analysis samples the whole clip; playback is separate.',
    );
  } catch (e) {
    if (token !== state.sourceToken) return;
    closeSource();
    notice(e.message, true);
  }
}
$('startCamera').onclick = openCamera;
$('cameraMode').onclick = () => {
  if (state.source !== 'camera') openCamera();
};
$('chooseVideo').onclick = () => $('fileInput').click();
$('videoMode').onclick = () => $('fileInput').click();
$('fileInput').onchange = () => {
  openFile($('fileInput').files[0]);
  $('fileInput').value = '';
};
$('stopSource').onclick = () => {
  closeSource();
  notice('Camera and video source closed. Session metrics remain local.');
};
async function ensureWorker() {
  if (state.ready) return;
  if (workerPromise) return workerPromise;
  $('engineStatus').textContent = 'Loading local Pose Lite model…';
  workerPromise = new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./worker.js', import.meta.url));
    state.worker = worker;
    const timer = setTimeout(() => {
      worker.terminate();
      state.worker = null;
      workerPromise = null;
      reject(new Error('Pose model initialization timed out. Reload and try again.'));
    }, 60000);
    worker.onerror = (e) => {
      clearTimeout(timer);
      state.ready = false;
      workerPromise = null;
      worker.terminate();
      reject(new Error(e.message || 'Analysis worker failed'));
      pauseAnalysis();
      notice('Analysis worker failed. Reload the page to retry.', true);
    };
    worker.onmessage = ({ data: d }) => {
      if (d.type === 'ready') {
        clearTimeout(timer);
        state.ready = true;
        resolve();
        $('engineStatus').textContent = 'Pose Lite · CPU WebAssembly worker · local';
      } else if (d.type === 'error') {
        clearTimeout(timer);
        if (!state.ready) {
          worker.terminate();
          state.worker = null;
          workerPromise = null;
          reject(new Error(d.message));
        } else {
          pauseAnalysis();
          notice(`Analysis stopped: ${d.message}`, true);
        }
      } else if (d.type === 'scan') handleScan(d);
      else if (d.type === 'result') handleResult(d);
    };
    worker.postMessage({ type: 'init' });
  });
  return workerPromise;
}
$('analyze').onclick = async () => {
  if (state.running) {
    pauseAnalysis();
    notice('Analysis paused. You can review and correct the shot log.');
    return;
  }
  if (!state.source) return;
  if (state.source === 'file' && state.videoPassDone) {
    notice(
      'This clip has already been analyzed. Start a new session to analyze it again without duplicate results.',
    );
    return;
  }
  const sourceToken = state.sourceToken;
  $('analyze').disabled = true;
  try {
    await ensureWorker();
    if (!state.source || sourceToken !== state.sourceToken) return;
    state.running = true;
    state.busy = false;
    state.generation++;
    state.lastSend = 0;
    state.samples = [];
    state.started = performance.now();
    engine.reset();
    $('analyze').textContent = 'Pause analysis';
    $('streamStatus').textContent = 'Analyzing';
    $('streamStatus').classList.add('running');
    if (state.source === 'file') {
      video.pause();
      if (!Number.isFinite(video.duration) || video.duration <= 0)
        throw new Error('This file has no seekable duration. Convert it to MP4 or WebM.');
      await seekVideo(state.analysisEnd || 0);
      state.lastMedia = -1;
    } else {
      await video.play();
      $('streamStatus').textContent = 'Scanning';
      notice('Stand alone in the guide with your shoulders and hips visible. Hold still until locked.');
      return;
    }
    notice(
      state.hoop
        ? 'Analysis running. Automatic results are estimates; review them in the shot log.'
        : 'Analysis running without a calibrated hoop. Outcomes will remain Needs review.',
    );
  } catch (e) {
    pauseAnalysis();
    notice(`Could not start analysis: ${e.message}`, true);
  } finally {
    $('analyze').disabled = !state.source;
  }
};
async function seekVideo(t) {
  if (Math.abs(video.currentTime - t) < 0.001 && video.readyState >= 2) return;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      video.removeEventListener('seeked', done);
      reject(new Error('Video seeking timed out'));
    }, 5000);
    function done() {
      clearTimeout(timer);
      resolve();
    }
    video.addEventListener('seeked', done, { once: true });
    video.currentTime = t;
  });
}
async function sendFrame(now) {
  if (!state.running || state.busy || video.readyState < 2 || video.seeking) return;
  const profile = PROFILES[$('profile').value],
    recent = state.samples.at(-1),
    budget = Math.max(1000 / profile.fps, (recent?.totalMs ?? 0) * 1.1);
  if (
    state.source === 'camera' &&
    (now - state.lastSend < budget || currentTime() === state.lastMedia)
  )
    return;
  state.busy = true;
  state.lastSend = now;
  state.lastMedia = currentTime();
  const generation = state.generation;
  let ownedBitmap = null;
  try {
    const width = profile.width,
      height = Math.max(1, Math.round((width * video.videoHeight) / video.videoWidth));
    const bitmap = (ownedBitmap = await createImageBitmap(video));
    let serverBall, serverMs;
    if (state.server && (state.source !== 'camera' || state.shooterLocked)) {
      const serverStart = performance.now();
      const c = new OffscreenCanvas(width, height);
      c.getContext('2d').drawImage(bitmap, 0, 0, width, height);
      const blob = await c.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      const response = await fetch(
        `./api/ball?hue=${state.hue}&tolerance=${$('tolerance').value}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'image/jpeg' },
          body: blob,
          signal: AbortSignal.timeout(5000),
        },
      );
      if (!response.ok) {
        bitmap.close();
        throw new Error(
          'Laptop processing failed. Disable laptop mode to continue in the browser.',
        );
      }
      serverBall = (await response.json()).ball;
      serverMs = performance.now() - serverStart;
    }
    if (generation !== state.generation) {
      bitmap.close();
      return;
    }
    state.worker.postMessage(
      {
        type: 'frame',
        live: state.source === 'camera',
        bitmap,
        width,
        height,
        t: state.lastMedia,
        timestamp: performance.now(),
        hue: state.hue,
        tolerance: Number($('tolerance').value),
        serverBall,
        serverMs,
        generation,
      },
      [bitmap],
    );
    ownedBitmap = null;
    requestWatchdog = setTimeout(() => {
      state.worker?.terminate();
      state.worker = null;
      state.ready = false;
      workerPromise = null;
      pauseAnalysis();
      notice('A frame took too long. Analysis stopped; choose Battery saver and restart.', true);
    }, 20000);
  } catch (e) {
    if (generation === state.generation) {
      pauseAnalysis();
      notice(e.message, true);
    }
  } finally {
    ownedBitmap?.close();
  }
}
function handleScan(d) {
  if (d.generation !== state.generation) return;
  clearTimeout(requestWatchdog);
  state.busy = false;
  state.frame = { landmarks: d.landmarks, t: d.t };
  state.trail = [];
  if (d.status === 'lost') {
    // Incomplete evidence must not resolve a shot using the next person who appears.
    pauseAnalysis();
    $('streamStatus').textContent = 'Scan needed';
    $('liveMetrics').textContent = 'Shooter lost. Scan again.';
    notice('Shooter left view or another person crossed the track. Center the shooter and scan again.');
  } else if (d.status === 'waiting') {
    $('liveMetrics').textContent = 'Looking for the locked shooter…';
  } else {
    $('liveMetrics').textContent = d.progress
      ? 'Scanning shooter · ' + Math.round(d.progress * 100) + '%'
      : 'Stand alone in the guide with shoulders and hips visible.';
  }
  draw();
}
async function handleResult(d) {
  if (d.generation !== state.generation) return;
  clearTimeout(requestWatchdog);
  requestWatchdog = null;
  if (state.source === 'camera' && !state.shooterLocked) {
    state.shooterLocked = true;
    $('streamStatus').textContent = 'Shooter locked';
    notice(state.hoop ? 'Shooter locked. Analysis started.' : 'Shooter locked. Outcomes need review until you calibrate the hoop.');
    if ($('recordLive').checked) startRecording();
  }
  state.frame = d;
  state.overlays.push({ t: d.t, landmarks: d.landmarks, ball: d.ball, generation: d.generation });
  if (state.overlays.length > 3600) state.overlays.shift();
  state.samples.push({ ...d, landmarks: undefined, ball: undefined, received: performance.now() });
  state.samples = state.samples.slice(-240);
  const metrics = poseMetrics(d.landmarks, $('hand').value, video.videoWidth / video.videoHeight),
    result = engine.update({ t: d.t, metrics, ball: d.ball, hoop: state.hoop });
  state.trail = result.trail;
  $('liveMetrics').textContent = metrics
    ? `Elbow ${value(metrics.elbow, '°')} · Knee ${value(metrics.knee, '°')} · 2D estimate`
    : 'Pose not visible — keep your full body in frame';
  for (const event of result.events) {
    if (event.type === 'shot') {
      state.session.shots.push(event.shot);
      save();
      render();
    } else notice('Possible release detected. Tracking the ball for a reviewable result…');
  }
  $('exportBenchmark').disabled = false;
  renderPerformance();
  draw();
  if (state.source === 'file' && state.running) {
    const next = d.t + 1 / PROFILES[$('profile').value].fps;
    state.analysisEnd = next;
    if (next >= video.duration - 0.025) {
      state.videoPassDone = true;
      pauseAnalysis();
      notice('Video analysis complete. All detected attempts are available for review.');
    } else {
      const gen = state.generation;
      try {
        await seekVideo(next);
      } catch (e) {
        pauseAnalysis();
        notice(e.message, true);
      }
      if (gen !== state.generation) return;
    }
  }
  state.busy = false;
}
function resize() {
  const r = $('stage').getBoundingClientRect(),
    dpr = Math.min(2, devicePixelRatio);
  overlay.width = Math.round(r.width * dpr);
  overlay.height = Math.round(r.height * dpr);
  draw();
}
function updateFeedShape() {
  $('stage').classList.toggle('portrait-feed', Boolean(state.source) && video.videoHeight > video.videoWidth);
}
video.addEventListener('resize', updateFeedShape);
new ResizeObserver(resize).observe($('stage'));
function contentRect() {
  const w = overlay.width,
    h = overlay.height,
    aspect = (video.videoWidth || 16) / (video.videoHeight || 9),
    cw = Math.min(w, h * aspect),
    ch = cw / aspect;
  return { x: (w - cw) / 2, y: (h - ch) / 2, w: cw, h: ch };
}
function draw() {
  ctx.clearRect(0, 0, overlay.width, overlay.height);
  if (!state.source) return;
  const r = contentRect(),
    px = (p) => r.x + p.x * r.w,
    py = (p) => r.y + p.y * r.h,
    scale = Math.max(1, devicePixelRatio);
  ctx.lineWidth = 2 * scale;
  if (state.source === 'camera' && !state.shooterLocked && !state.calibrating) {
    ctx.save();
    ctx.strokeStyle = '#79dfc3';
    ctx.setLineDash([8 * scale, 5 * scale]);
    ctx.strokeRect(r.x + scanGuide.left*r.w, r.y + scanGuide.top*r.h,
      (scanGuide.right-scanGuide.left)*r.w, (scanGuide.bottom-scanGuide.top)*r.h);
    ctx.restore();
  }
  if (state.hoop) {
    const h = state.hoop;
    ctx.strokeStyle = '#ffba5f';
    ctx.beginPath();
    ctx.moveTo(px({ x: h.x1 }), py(h));
    ctx.lineTo(px({ x: h.x2 }), py(h));
    ctx.stroke();
    ctx.fillStyle = '#ffce82';
    ctx.font = `${11 * scale}px Segoe UI`;
    ctx.fillText('RIM', px({ x: h.x1 }), py(h) - 8 * scale);
  }
  state.points.forEach((p) => {
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(px(p), py(p), 5 * scale, 0, Math.PI * 2);
    ctx.fill();
  });
  const targetTime = currentTime() + (state.replayOffset || 0);
  let frame = state.frame;
  let ball = frame?.ball;
  let trail = state.trail;
  if (state.source === 'file' && state.overlays.length) {
    let low = 0,
      high = state.overlays.length - 1;
    while (low < high) {
      const mid = Math.floor((low + high + 1) / 2);
      if (state.overlays[mid].t <= targetTime) low = mid;
      else high = mid - 1;
    }
    frame = state.overlays[low];
    if (frame.t > targetTime) return;
    ball = frame.ball;
    const next = state.overlays[low + 1];
    if (
      ball && next?.ball && next.generation === frame.generation &&
      next.t > frame.t && next.t - frame.t <= 0.16
    ) {
      // Interpolate the replay marker only between consecutive observed samples.
      const fraction = (targetTime - frame.t) / (next.t - frame.t);
      ball = {
        x: ball.x + fraction * (next.ball.x - ball.x),
        y: ball.y + fraction * (next.ball.y - ball.y),
        r: ball.r + fraction * (next.ball.r - ball.r),
      };
    } else if (targetTime - frame.t > 0.16) ball = null;
    trail = [];
    if ($('trajectory').checked) {
      let first = low;
      while (
        first > 0 && targetTime - state.overlays[first - 1].t < 3 &&
        state.overlays[first - 1].generation === frame.generation
      ) first--;
      for (let i = first; i <= low; i++) {
        const sample = state.overlays[i];
        trail.push(sample.ball && { ...sample.ball, t: sample.t });
      }
      if (ball && ball !== frame.ball) trail.push({ ...ball, t: targetTime });
    }
  }
  if (!frame || Math.abs(frame.t - targetTime) > 0.4) return;
  if ($('trajectory').checked && trail?.length) {
    ctx.strokeStyle = '#f99158';
    ctx.beginPath();
    let prev = null;
    for (const p of trail) {
      if (p) {
        if (!prev || p.t - prev.t > 0.3) ctx.moveTo(px(p), py(p));
        else ctx.lineTo(px(p), py(p));
      }
      prev = p;
    }
    ctx.stroke();
  }
  if (ball) {
    ctx.strokeStyle = '#ffa463';
    ctx.beginPath();
    ctx.arc(px(ball), py(ball), Math.max(5, ball.r * r.w), 0, Math.PI * 2);
    ctx.stroke();
  }
  if ($('skeleton').checked) {
    ctx.strokeStyle = '#79dfc3';
    ctx.fillStyle = '#b8f4e4';
    for (const [a, b] of CONNECTIONS) {
      const pa = frame.landmarks[a],
        pb = frame.landmarks[b];
      if (!pa || !pb || pa.visibility < 0.6 || pb.visibility < 0.6) continue;
      ctx.beginPath();
      ctx.moveTo(px(pa), py(pa));
      ctx.lineTo(px(pb), py(pb));
      ctx.stroke();
    }
    for (const p of frame.landmarks) {
      if (p.visibility < 0.6) continue;
      ctx.beginPath();
      ctx.arc(px(p), py(p), 2.6 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
function beginCalibration(kind) {
  if (!state.source) return;
  pauseAnalysis();
  if (state.source === 'file') video.pause();
  state.calibrating = kind;
  state.points = [];
  $('stage').classList.add('calibrating');
  $('calibrationHint').hidden = false;
  $('calibrationHint').textContent =
    kind === 'hoop'
      ? 'Tap the left rim edge, then the right rim edge at crossing height.'
      : 'Tap the center of the basketball to sample its color.';
  notice('Calibration uses the current video view. Keep the camera fixed afterward.');
}
$('calibrate').onclick = () => beginCalibration('hoop');
$('sampleBall').onclick = () => beginCalibration('ball');
overlay.onpointerdown = (e) => {
  if (!state.calibrating) return;
  const rect = overlay.getBoundingClientRect(),
    r = contentRect(),
    sx = overlay.width / rect.width,
    sy = overlay.height / rect.height,
    p = {
      x: ((e.clientX - rect.left) * sx - r.x) / r.w,
      y: ((e.clientY - rect.top) * sy - r.y) / r.h,
    };
  if (p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1) return;
  if (state.calibrating === 'ball') {
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    const cx = c.getContext('2d', { willReadFrequently: true });
    cx.drawImage(video, 0, 0);
    const rgb = cx.getImageData(
      Math.min(c.width - 1, Math.floor(p.x * c.width)),
      Math.min(c.height - 1, Math.floor(p.y * c.height)),
      1,
      1,
    ).data;
    const [h, s, v] = hsv(...rgb);
    if (s < 0.25 || v < 0.15) {
      notice('That point has too little color. Tap a brighter part of the ball.', true);
      return;
    }
    state.hue = h;
    saveSettings();
    finishCalibration();
    notice(`Ball color selected (hue ${Math.round(h)}°).`);
    return;
  }
  state.points.push(p);
  if (state.points.length === 2) {
    const [a, b] = state.points;
    if (Math.abs(a.x - b.x) < 0.025) {
      state.points = [];
      notice('Rim edges are too close. Choose two distinct edges.', true);
      return;
    }
    state.hoop = { x1: Math.min(a.x, b.x), x2: Math.max(a.x, b.x), y: (a.y + b.y) / 2 };
    $('hoopStatus').textContent = 'Rim calibrated. Recalibrate if the camera moves.';
    finishCalibration();
    notice('Hoop calibrated. Start analysis when ready.');
  }
  draw();
};
function finishCalibration() {
  state.calibrating = null;
  state.points = [];
  $('stage').classList.remove('calibrating');
  $('calibrationHint').hidden = true;
  draw();
}
$('playPause').onclick = () => {
  pauseAnalysis();
  if (video.paused) video.play().catch((e) => notice(e.message, true));
  else video.pause();
};
$('speed').onchange = () => {
  video.playbackRate = Number($('speed').value);
};
$('seek').oninput = () => {
  pauseAnalysis();
  video.currentTime = (Number($('seek').value) / 1000) * duration();
};
for (const [id, dir] of [
  ['frameBack', -1],
  ['frameNext', 1],
])
  $(id).onclick = () => {
    pauseAnalysis();
    video.pause();
    video.currentTime = Math.max(0, Math.min(duration(), currentTime() + dir / 30));
  };
video.ontimeupdate = () => {
  if (duration() > 0) $('seek').value = String((currentTime() / duration()) * 1000);
  $('videoTime').textContent = time(currentTime());
  draw();
};
$('hand').onchange = () => {
  pauseAnalysis();
  engine.reset();
  notice('Shooting hand updated. Restart analysis when ready.');
};
$('profile').onchange = () =>
  notice('Processing profile updated. Actual throughput is shown in Performance.');
$('skeleton').onchange = draw;
$('trajectory').onchange = draw;
function startRecording() {
  if (!window.MediaRecorder) {
    notice('Live recording is unavailable in this browser. Analysis continues.', true);
    return;
  }
  state.chunks = [];
  const types = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'],
    mimeType = types.find((t) => MediaRecorder.isTypeSupported(t));
  try {
    state.recorder = new MediaRecorder(state.stream, mimeType ? { mimeType } : {});
    state.recorder.ondataavailable = (e) => {
      if (e.data.size) state.chunks.push(e.data);
    };
    state.recordOffset = currentTime();
    const activeRecorder = state.recorder;
    state.recorder.onstop = () => {
      state.recording = new Blob(state.chunks, { type: activeRecorder.mimeType });
      state.chunks = [];
      $('recordingOutput').hidden = false;
    };
    state.recorder.start(1000);
    state.recordTimer = setTimeout(() => {
      stopRecording();
      notice('The 3-minute silent recording is ready to download. Analysis continues.');
    }, 180000);
  } catch (e) {
    notice(`Recording unavailable: ${e.message}. Analysis continues.`, true);
  }
}
function stopRecording() {
  clearTimeout(state.recordTimer);
  if (state.recorder?.state === 'recording') {
    state.recordDuration = Math.max(0, currentTime() - state.recordOffset);
    state.recordOverlays = state.overlays.filter((f) => f.t >= state.recordOffset);
    state.recorder.stop();
  }
}
$('recordLive').onchange = () => {
  if (!$('recordLive').checked) stopRecording();
};
$('downloadRecording').onclick = () => {
  if (state.recording)
    download(
      state.recording,
      `arclab-silent-replay.${state.recording.type.includes('mp4') ? 'mp4' : 'webm'}`,
    );
};
$('viewRecording').onclick = async () => {
  if (!state.recording) return;
  const offset = state.recordOffset,
    overlays = state.recordOverlays ?? [],
    length = state.recordDuration;
  await openFile(state.recording, true);
  state.overlays = overlays;
  state.replayDuration = length;
  state.videoPassDone = true;
  state.replayOffset = offset;
  notice(
    'Silent live replay opened. Shot timestamps are aligned to the recording. Download the clip before leaving.',
  );
};
function renderPerformance() {
  const samples = state.samples,
    med = (key) => {
      const a = samples.map((s) => s[key]).sort((a, b) => a - b);
      return a.length ? a[Math.floor(a.length / 2)] : null;
    };
  $('poseTiming').textContent = value(med('poseMs'), ' ms', 1);
  $('ballTiming').textContent = value(med('ballMs'), ' ms', 1);
  $('sampleCount').textContent = samples.length;
  const elapsed = samples.length > 1 ? (samples.at(-1).received - samples[0].received) / 1000 : 0,
    fps = elapsed ? (samples.length - 1) / elapsed : null;
  $('throughput').textContent = value(fps, ' fps', 1);
  $('fpsHud').textContent = value(fps, ' fps', 1);
}
$('benchmark').onclick = () => {
  const b = $('benchmark');
  b.disabled = true;
  $('benchmarkResult').textContent = 'Running generated frames locally…';
  const w = new Worker(new URL('./benchmark-worker.js', import.meta.url), { type: 'module' });
  const timer = setTimeout(() => {
    w.terminate();
    b.disabled = false;
    $('benchmarkResult').textContent = 'Benchmark timed out. Please retry.';
  }, 15000);
  w.onmessage = ({ data }) => {
    clearTimeout(timer);
    w.terminate();
    state.benchmark = data;
    $('benchmarkResult').textContent =
      `SYNTHETIC COLOR-TRACKER TEST\n${data.frames} frames at ${data.width} × ${data.height}\nMedian: ${data.medianMs.toFixed(2)} ms\n95th percentile: ${data.p95Ms.toFixed(2)} ms\nGenerated target found: ${data.detectedFrames}/${data.frames}\n\nThis is not a real-world shot accuracy benchmark.`;
    $('exportBenchmark').disabled = false;
    b.disabled = false;
  };
  w.onerror = () => {
    clearTimeout(timer);
    w.terminate();
    b.disabled = false;
    $('benchmarkResult').textContent = 'The benchmark worker could not start.';
  };
  w.postMessage({});
};
$('exportBenchmark').onclick = () =>
  download(
    {
      synthetic: state.benchmark,
      videoSamples: state.samples.map(({ poseMs, ballMs, totalMs, received, t }) => ({
        poseMs,
        ballMs,
        totalMs,
        received,
        t,
      })),
      profile: $('profile').value,
    },
    'arclab-benchmark.json',
  );
$('serverMode').onchange = async () => {
  if (!$('serverMode').checked) {
    state.server = false;
    $('serverStatus').textContent = 'Off. All analysis runs in your browser.';
    return;
  }
  try {
    const r = await fetch('./api/health', { signal: AbortSignal.timeout(3000) });
    if (!r.ok) throw new Error();
    const health = await r.json();
    if (health.service !== 'arclab-local' || !health.opencv) throw new Error();
    state.server = true;
    $('serverStatus').textContent =
      'Enabled. Sampled frames are sent only to this site’s laptop server for OpenCV ball tracking.';
  } catch {
    state.server = false;
    $('serverMode').checked = false;
    $('serverStatus').textContent =
      'Laptop service unavailable. Start the included Python server with OpenCV installed, then open its address. Browser processing remains active.';
  }
};
function loop(now) {
  frameRequest = requestAnimationFrame(loop);
  sendFrame(now);
  if (state.source === 'camera' || (state.source === 'file' && !video.paused)) draw();
}
requestAnimationFrame(loop);
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.running) {
    pauseAnalysis();
    notice('Analysis paused while this tab is hidden. Restart when ready.');
  }
});
window.addEventListener('pagehide', () => {
  pauseAnalysis();
  state.stream?.getTracks().forEach((t) => t.stop());
  state.worker?.terminate();
  cancelAnimationFrame(frameRequest);
  if (state.url) URL.revokeObjectURL(state.url);
});
render();
