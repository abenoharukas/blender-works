// Scripted cinematic observation-deck tour & deterministic frame/canvas recorder for The Stack.
// Drives camera motion + time-of-day (morning -> sunset -> night) smoothly
// along The Stack's 40 m Mall Sky-Garden observation deck.
import * as THREE from 'three/webgpu';
import { STACK_SUNSET_KEYFRAMES, sampleTourTimeline as sampleTimeline } from './town-sim.js';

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
