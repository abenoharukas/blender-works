// Scripted cinematic observation-deck tour & deterministic frame/canvas recorder for The Stack.
// Drives camera motion + time-of-day (morning -> sunset -> night) smoothly
// along The Stack's 40 m Mall Sky-Garden observation deck.
import * as THREE from 'three/webgpu';

function clamp01(t) {
  return t < 0 ? 0 : (t > 1 ? 1 : t);
}

function smootherstep(t) {
  const x = clamp01(t);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Evaluates a piecewise-smooth keyframe timeline.
 * Each keyframe: { t: seconds, pos: [x,y,z], yawDeg, pitchDeg, hour }
 * - yawDeg: compass-like heading where 0 = -Z (North), 180 = +Z (South),
 *   270 = -X (West / sunset), 90 = +X (East).
 *   Matches Three.js camera Euler('YXZ') with euler.y = -degToRad(yawDeg).
 */
function sampleTimeline(keyframes, timeSec) {
  if (timeSec <= keyframes[0].t) return { ...keyframes[0], walking: false, moveWeight: 0 };
  const last = keyframes[keyframes.length - 1];
  if (timeSec >= last.t) return { ...last, walking: false, moveWeight: 0 };

  let i = 0;
  while (i < keyframes.length - 2 && timeSec > keyframes[i + 1].t) i++;
  const a = keyframes[i];
  const b = keyframes[i + 1];
  const rawU = clamp01((timeSec - a.t) / Math.max(1e-4, b.t - a.t));
  const u = smootherstep(rawU);

  const pos = [
    lerp(a.pos[0], b.pos[0], u),
    lerp(a.pos[1], b.pos[1], u),
    lerp(a.pos[2], b.pos[2], u),
  ];

  // Shortest-angle yaw interpolation
  let dYaw = ((b.yawDeg - a.yawDeg + 540) % 360) - 180;
  const yawDeg = a.yawDeg + dYaw * u;
  const pitchDeg = lerp(a.pitchDeg, b.pitchDeg, u);
  const hour = lerp(a.hour, b.hour, u);

  const moveDist = Math.hypot(b.pos[0] - a.pos[0], b.pos[2] - a.pos[2]);
  const walking = moveDist > 1.0 && rawU > 0.02 && rawU < 0.98;
  return { pos, yawDeg, pitchDeg, hour, walking, moveWeight: walking ? Math.sin(rawU * Math.PI) : 0 };
}

// The Stack sits at Plot A1 (0, 0.14, 60), footprint X: [-57.5, +57.5], Z: [40, 80].
// 1st Sky-Garden observation deck (REFUGE_MALL) floor is at y = 40.14 m -> eye y = 41.84 m.
// Walks from North (Z = 48.0) to South (Z = 77.2) along the solid East side wing
// (X = +51.75, clear of the east core [+20, +43.5] and centered in the easternmost
// open chevron bay [+46.0, +57.5]), facing our main street (+Z) and panning West (-X)
// toward the sunset from morning to night, finishing at --dir -0.035,0.020,0.999.
const STACK_SUNSET_KEYFRAMES = [
  // 0.0s: North end of the solid East side-wing gallery (morning 09:30), facing south-southwest
  { t: 0.0,  pos: [51.50, 41.84, 48.0], yawDeg: 188.0, pitchDeg: 2.00, hour: 9.5 },
  // 2.8s: Slowly walking south along the east wing toward the open south edge & main street
  { t: 2.8,  pos: [51.60, 41.84, 53.5], yawDeg: 194.0, pitchDeg: 1.50, hour: 10.6 },
  // 7.8s: Arrive at the south edge in the centered open bay, facing southwest across the main street
  { t: 7.8,  pos: [51.75, 41.84, 76.8], yawDeg: 212.0, pitchDeg: 1.00, hour: 14.2 },
  // 11.8s: Gaze west-southwest across the main street toward the golden sunset (17:34)
  { t: 11.8, pos: [51.75, 41.84, 77.2], yawDeg: 234.0, pitchDeg: 3.00, hour: 17.56 },
  // 13.8s: Hold through twilight as warm streetlamps & hillside town lights awaken
  { t: 13.8, pos: [51.75, 41.84, 77.2], yawDeg: 232.0, pitchDeg: 2.20, hour: 19.25 },
  // 15.8s: Deepen into starry night (22:51) overlooking the illuminated main street
  { t: 15.8, pos: [51.75, 41.84, 77.2], yawDeg: 212.0, pitchDeg: 1.40, hour: 22.85 },
  // 18.0s: Smoothly pan back to straight ahead (--dir -0.035,0.020,0.999)
  { t: 18.0, pos: [51.75, 41.84, 77.2], yawDeg: 182.0, pitchDeg: 1.15, hour: 23.15 },
];

export function createCinematicTour({
  camera,
  controls,
  walk,
  atmosphere,
  placed,
  renderer,
  canvas,
  renderNow,
  syncEnvUI,
  markDirty,
}) {
  const _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const _aim = new THREE.Vector3();

  let active = false;
  let stepping = false;
  let startedAt = 0;
  let durationSec = 18.0;
  let lastEnvRebuildAt = 0;
  let recorder = null;
  let recordedChunks = [];
  let savedUiDisplay = [];
  let resolveRun = null;
  let uploadUrl = null;
  let autoDownload = false;

  const UI_SELECTORS = [
    '.topbar',
    '#main-panel',
    '#env-panel',
    '#walk-hud',
    '#toast',
    '#loading',
  ];

  function hideUi() {
    savedUiDisplay = [];
    for (const sel of UI_SELECTORS) {
      const el = document.querySelector(sel);
      if (!el) continue;
      savedUiDisplay.push([el, el.style.display]);
      el.style.display = 'none';
    }
  }

  function restoreUi() {
    for (const [el, prev] of savedUiDisplay) {
      el.style.display = prev;
    }
    savedUiDisplay = [];
  }

  function applyPoseAt(elapsedSec, forceEnv = false, { skipPeriodicEnv = false } = {}) {
    const sample = sampleTimeline(STACK_SUNSET_KEYFRAMES, elapsedSec);
    // Subtle natural walking head-bob only while walking toward the edge
    const bob = sample.walking ? Math.sin(elapsedSec * 7.2) * 0.032 * sample.moveWeight : 0;

    camera.position.set(sample.pos[0], sample.pos[1] + bob, sample.pos[2]);
    _euler.set(
      THREE.MathUtils.degToRad(sample.pitchDeg),
      THREE.MathUtils.degToRad(-sample.yawDeg),
      0,
      'YXZ',
    );
    camera.quaternion.setFromEuler(_euler);
    camera.getWorldDirection(_aim);
    controls.target.copy(camera.position).addScaledVector(_aim, 24);

    atmosphere.setPlaying(false);
    atmosphere.state.weather = 'clear';
    atmosphere.state.hour = sample.hour;
    const now = performance.now();
    const doForceEnv = forceEnv || (!skipPeriodicEnv && (now - lastEnvRebuildAt >= 450));
    if (doForceEnv) lastEnvRebuildAt = now;
    atmosphere.applyAtmosphere({ forceEnv: doForceEnv, interactive: !doForceEnv });
    syncEnvUI?.();
    markDirty?.(2);
  }

  async function waitForStackLoaded(timeoutMs = 25000) {
    const deadline = performance.now() + timeoutMs;
    while (performance.now() < deadline) {
      if (placed.some((e) => e && e.id === 'stack' && !e.hidden)) {
        for (let f = 0; f < 4; f++) {
          await new Promise((r) => requestAnimationFrame(r));
        }
        return true;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    return false;
  }

  function pickRecorderMime() {
    const candidates = [
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
    ];
    for (const m of candidates) {
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) {
        return m;
      }
    }
    return '';
  }

  function finish() {
    if (!active) return;
    active = false;
    const rec = recorder;
    recorder = null;
    const doneResolve = resolveRun;
    resolveRun = null;

    const finalize = async (blob) => {
      restoreUi();
      controls.update();
      walk.enter({ lock: false, preserveHeight: true });
      if (blob && blob.size > 0) {
        if (uploadUrl) {
          try {
            await fetch(uploadUrl, {
              method: 'POST',
              headers: { 'Content-Type': blob.type || 'video/webm' },
              body: blob,
            });
          } catch (err) {
            console.error('[tour] upload failed:', err);
          }
        } else if (autoDownload) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = 'stack_sunset_tour.webm';
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 5000);
        }
      }
      doneResolve?.({ ok: true, bytes: blob ? blob.size : 0 });
    };

    if (rec && rec.state !== 'inactive') {
      rec.onstop = () => {
        const blob = new Blob(recordedChunks, { type: rec.mimeType || 'video/webm' });
        recordedChunks = [];
        finalize(blob);
      };
      rec.stop();
    } else {
      finalize(null);
    }
  }

  function canvasToJpegBlob(quality = 0.94) {
    return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  }

  async function runDeterministicFrames({ fps = 60 } = {}) {
    stepping = true;
    const prevDpr = renderer?.getPixelRatio?.() ?? 1;
    // Render crisp 1080p-class frames at 1x pixel ratio for fast, zero-drop 60fps capture
    if (renderer?.setPixelRatio) {
      renderer.setPixelRatio(1);
      const w = canvas.clientWidth || window.innerWidth;
      const h = canvas.clientHeight || window.innerHeight;
      renderer.setSize(w, h, false);
    }

    const totalFrames = Math.round(durationSec * fps);
    const inFlight = new Set();

    try {
      for (let i = 0; i <= totalFrames; i += 1) {
        const elapsedSec = Math.min(durationSec, i / fps);
        const doEnv = i === 0 || i === totalFrames || (i % Math.max(1, Math.round(fps * 0.4)) === 0);
        applyPoseAt(elapsedSec, doEnv, { skipPeriodicEnv: true });
        renderNow?.(elapsedSec * 1000);
        await new Promise((r) => requestAnimationFrame(r));
        const blob = await canvasToJpegBlob(0.94);
        if (blob && blob.size > 0) {
          const url = `/__save_frame?i=${i}${i === 0 ? '&reset=1' : ''}`;
          const p = fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'image/jpeg' },
            body: blob,
          }).finally(() => inFlight.delete(p));
          inFlight.add(p);
          if (inFlight.size >= 8) {
            await Promise.race(inFlight);
          }
        }
      }
      await Promise.all(inFlight);
    } finally {
      if (renderer?.setPixelRatio) {
        renderer.setPixelRatio(prevDpr);
        const w = canvas.clientWidth || window.innerWidth;
        const h = canvas.clientHeight || window.innerHeight;
        renderer.setSize(w, h, false);
      }
      stepping = false;
      active = false;
      restoreUi();
      controls.update();
      walk.enter({ lock: false, preserveHeight: true });
      markDirty?.(3);
    }
    return { ok: true, frames: totalFrames + 1, fps };
  }

  async function playStackSunsetTour({
    record = false,
    frames = false,
    fps = 60,
    upload = null,
    download = false,
    hideHud = true,
  } = {}) {
    if (active) finish();
    await waitForStackLoaded();

    walk.exit();
    controls.enabled = false;
    camera.near = 0.5;
    camera.updateProjectionMatrix();

    if (hideHud || record || frames) hideUi();
    uploadUrl = upload;
    autoDownload = download;
    durationSec = STACK_SUNSET_KEYFRAMES[STACK_SUNSET_KEYFRAMES.length - 1].t;
    lastEnvRebuildAt = 0;

    applyPoseAt(0, true, { skipPeriodicEnv: true });
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));

    if (frames) {
      active = true;
      return runDeterministicFrames({ fps });
    }

    recordedChunks = [];
    if (record && canvas && typeof canvas.captureStream === 'function') {
      const stream = canvas.captureStream(30);
      const mimeType = pickRecorderMime();
      recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: 14_000_000,
      });
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      };
      recorder.start(250);
    }

    startedAt = performance.now();
    active = true;
    markDirty?.(3);

    return new Promise((resolve) => {
      resolveRun = resolve;
    });
  }

  function update(now) {
    if (!active || stepping) return;
    const elapsedSec = (now - startedAt) / 1000;
    if (elapsedSec >= durationSec) {
      applyPoseAt(durationSec, true);
      finish();
      return;
    }
    applyPoseAt(elapsedSec, false);
  }

  return {
    get active() {
      return active;
    },
    get stepping() {
      return stepping;
    },
    playStackSunsetTour,
    stop: finish,
    update,
  };
}
