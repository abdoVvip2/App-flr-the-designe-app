import { icon } from '../icons.js';
import { GifEncoder } from '../lib/gif-encoder.js';
import { getActiveProject } from '../db.js';
import {
  computeWorldBones,
  drawSpeedLines,
  evaluateAnimationPose,
  evaluateKeyframeObjects,
  getCameraShakeOffset,
  loadImage,
  renderCharacter, preloadImages, getImage
} from '../rig-engine.js';
import {
  downloadBlob,
  downloadDataUrl,
  escapeHtml,
  initShell,
  renderNoProjectState,
  setHeaderSubtitle,
  toast
} from '../ui.js';

const main = document.getElementById('main-content');
let project = null;
let scene = null;
let previewCanvas = null;
let pctx = null;
let cancelRequested = false;
let isExporting = false;
let previewPlaying = false;
let previewFrame = 0;
let previewRaf = null;
let lastTick = 0;

function detectSupportedVideoFormats() {
  const candidates = [
    { label: 'MP4 (H.264 + AAC)', mime: 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', ext: 'mp4', isMp4: true },
    { label: 'MP4 (افتراضي)', mime: 'video/mp4', ext: 'mp4', isMp4: true },
    { label: 'WebM (VP9)', mime: 'video/webm;codecs=vp9,opus', ext: 'webm', isMp4: false },
    { label: 'WebM (VP8)', mime: 'video/webm;codecs=vp8,opus', ext: 'webm', isMp4: false },
    { label: 'WebM (افتراضي)', mime: 'video/webm', ext: 'webm', isMp4: false }
  ];
  const supported = [];
  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    for (const c of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(c.mime)) supported.push(c);
      } catch {
        // تجاهل
      }
    }
  }
  const hasMp4 = supported.some((s) => s.isMp4);
  return { supported, hasMp4 };
}

async function boot() {
  await initShell({
    activePage: 'export',
    title: 'التصدير'
  });

  project = await getActiveProject();
  if (!project) {
    renderNoProjectState(main);
    return;
  }
  setHeaderSubtitle(project.name);
  scene = project.scenes[0];

  const { supported, hasMp4 } = detectSupportedVideoFormats();

  const videoOptions = supported
    .map((s) => `<option value="video:${escapeHtml(s.mime)}:${s.ext}">فيديو ${escapeHtml(s.label)}</option>`)
    .join('');

  main.innerHTML = `
    <div class="container">
      <div class="panel">
        <div class="panel-header">
          <h2 class="panel-title">معاينة المشهد</h2>
          <button type="button" class="btn btn-sm" id="btn-preview-play">${icon('play', 16)} تشغيل</button>
        </div>
        <div style="display:flex;justify-content:center;background:var(--bg-canvas);border:1px solid var(--border);border-radius:4px;padding:8px">
          <canvas id="preview-canvas" style="max-width:100%;max-height:320px;background:#e4e4e7"></canvas>
        </div>
        <div class="text-xs text-muted tabular" style="margin-top:6px;text-align:center" id="preview-meta">
          إطار 0 / ${scene.durationFrames} · ${project.width}×${project.height} · ${project.fps} إطار/ث
        </div>
      </div>

      ${!hasMp4 ? `
        <div class="notice notice-warning">
          <strong>ملاحظة حول MP4:</strong> هذا المتصفح أو الجهاز لا يدعم تسجيل صيغة MP4 مباشرة عبر <code>MediaRecorder</code>.
          عند التغليف بـ <strong>Capacitor</strong> يُنصح بإضافة ملحق أصلي (Native Plugin) للترميز مثل
          <code>FFmpeg</code> أو <code>MediaCodec</code> (Android) و<code>AVAssetWriter</code> (iOS) لتحويل تسلسل PNG والصوت إلى MP4.
        </div>
      ` : ''}

      <div class="panel stack">
        <h2 class="panel-title">إعدادات التصدير</h2>

        ${project.scenes.length > 1 ? `
          <div class="field">
            <label for="sel-scene">المشهد / اللقطة</label>
            <select id="sel-scene" class="select">
              ${project.scenes.map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === scene.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
            </select>
          </div>
        ` : ''}

        <div class="grid-2">
          <div class="field">
            <label for="sel-format">الصيغة</label>
            <select id="sel-format" class="select">
              <option value="png">تسلسل صور PNG</option>
              <option value="gif">صورة متحركة GIF</option>
              ${videoOptions}
            </select>
          </div>
          <div class="field">
            <label for="sel-scale">الدقة</label>
            <select id="sel-scale" class="select">
              <option value="1">كاملة (${project.width}×${project.height})</option>
              <option value="0.75">متوسطة (${Math.round(project.width * 0.75)}×${Math.round(project.height * 0.75)})</option>
              <option value="0.5" selected>مناسبة للهاتف (${Math.round(project.width * 0.5)}×${Math.round(project.height * 0.5)})</option>
            </select>
          </div>
        </div>

        <div class="field">
          <label for="inp-fps">معدل الإطارات (FPS)</label>
          <input id="inp-fps" class="input tabular" type="number" min="1" max="60" value="${project.fps}">
        </div>

        <div class="progress hidden" id="export-progress-wrap">
          <div class="progress-bar" id="export-progress-bar"></div>
        </div>
        <div class="text-sm text-muted tabular hidden" id="export-status"></div>

        <div class="row">
          <button type="button" class="btn btn-primary grow" id="btn-export">${icon('download', 18)} بدء التصدير</button>
          <button type="button" class="btn btn-danger hidden" id="btn-cancel">${icon('x', 18)} إلغاء</button>
        </div>
      </div>
    </div>
  `;

  previewCanvas = document.getElementById('preview-canvas');
  previewCanvas.width = Math.round(project.width * 0.5);
  previewCanvas.height = Math.round(project.height * 0.5);
  pctx = previewCanvas.getContext('2d');

  document.getElementById('btn-preview-play').addEventListener('click', togglePreview);
  document.getElementById('btn-export').addEventListener('click', startExport);
  document.getElementById('btn-cancel').addEventListener('click', () => {
    cancelRequested = true;
  });

  document.getElementById('sel-scene')?.addEventListener('change', async (e) => {
    const next = project.scenes.find((s) => s.id === e.target.value);
    if (!next) return;
    scene = next;
    previewFrame = 0;
    document.getElementById('preview-meta').textContent = `إطار 0 / ${scene.durationFrames} · ${project.width}×${project.height} · ${project.fps} إطار/ث`;
    await renderSceneFrame(pctx, previewCanvas.width, previewCanvas.height, 0);
  });

  await renderSceneFrame(pctx, previewCanvas.width, previewCanvas.height, 0);
}

function togglePreview() {
  const btn = document.getElementById('btn-preview-play');
  if (previewPlaying) {
    previewPlaying = false;
    if (previewRaf) cancelAnimationFrame(previewRaf);
    btn.innerHTML = `${icon('play', 16)} تشغيل`;
  } else {
    previewPlaying = true;
    btn.innerHTML = `${icon('pause', 16)} إيقاف`;
    lastTick = performance.now();
    previewRaf = requestAnimationFrame(tickPreview);
  }
}

async function tickPreview(now) {
  if (!previewPlaying) return;
  const fps = project.fps || 24;
  if (now - lastTick >= 1000 / fps) {
    lastTick = now;
    previewFrame = (previewFrame + 1) % scene.durationFrames;
    await renderSceneFrame(pctx, previewCanvas.width, previewCanvas.height, previewFrame);
    document.getElementById('preview-meta').textContent = `إطار ${previewFrame} / ${scene.durationFrames} · ${project.width}×${project.height} · ${fps} إطار/ث`;
  }
  previewRaf = requestAnimationFrame(tickPreview);
}

async function renderSceneFrame(ctx, outW, outH, frame) {
  await preloadImages(project);
  ctx.clearRect(0, 0, outW, outH);
  const scaleX = outW / project.width;
  const scaleY = outH / project.height;
  const cam = evaluateKeyframeObjects(scene.cameraKeys, frame, { x: 0, y: 0, zoom: 1 });
  const shake = getCameraShakeOffset(frame, scene.effects?.shake || 0);

  ctx.save();
  ctx.scale(scaleX, scaleY);

  // الخلفية
  ctx.fillStyle = scene.background.color || '#e4e4e7';
  ctx.fillRect(0, 0, project.width, project.height);
  if (scene.background.imageData) {
    const bg = getImage(scene.background.imageData);
    if (bg) ctx.drawImage(bg, 0, 0, project.width, project.height);
  }

  ctx.translate(project.width / 2, project.height / 2);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x + shake.dx, -cam.y + shake.dy);

  const rest = computeWorldBones(project.bones);
  for (const actor of scene.actors) {
    const pos = actor.path && actor.path.length > 0
      ? evaluateKeyframeObjects(actor.path, frame, { x: actor.x || 0, y: actor.y || 0 })
      : { x: actor.x || 0, y: actor.y || 0 };

    const anim = project.animations.find((a) => a.id === actor.animationId) || null;
    let pose = {};
    let meshOffsets = {};
    if (anim) {
      let localF = frame - (actor.startFrame || 0);
      if (localF < 0) continue;
      if (actor.loop) localF = localF % anim.durationFrames;
      else localF = Math.min(localF, anim.durationFrames - 1);
      const ev = evaluateAnimationPose(anim, localF);
      pose = ev.pose;
      meshOffsets = ev.meshOffsets;
    }

    const active = computeWorldBones(project.bones, pose, project.ikConstraints);
    ctx.save();
    ctx.translate(pos.x, pos.y);
    ctx.scale((actor.flipX ? -1 : 1) * (actor.scale ?? 1), actor.scale ?? 1);
    renderCharacter(ctx, project, { restWorldBones: rest, poseWorldBones: active, meshOffsetsMap: meshOffsets });
    ctx.restore();
  }

  ctx.restore();

  if (scene.effects?.speedLines) {
    ctx.save();
    ctx.scale(scaleX, scaleY);
    drawSpeedLines(ctx, project.width, project.height, frame, 0.55);
    ctx.restore();
  }
}

function setProgress(pct, text) {
  const wrap = document.getElementById('export-progress-wrap');
  const bar = document.getElementById('export-progress-bar');
  const status = document.getElementById('export-status');
  wrap.classList.remove('hidden');
  status.classList.remove('hidden');
  bar.style.width = `${Math.round(pct)}%`;
  status.textContent = text;
}

async function startExport() {
  if (isExporting) return;
  if (previewPlaying) togglePreview();

  const format = document.getElementById('sel-format').value;
  const scale = Number(document.getElementById('sel-scale').value) || 0.5;
  const fps = Math.max(1, Math.min(60, Number(document.getElementById('inp-fps').value) || project.fps));
  const outW = Math.round(project.width * scale);
  const outH = Math.round(project.height * scale);
  const totalFrames = scene.durationFrames;

  const btnExp = document.getElementById('btn-export');
  const btnCancel = document.getElementById('btn-cancel');
  isExporting = true;
  cancelRequested = false;
  btnExp.disabled = true;
  btnCancel.classList.remove('hidden');

  const off = document.createElement('canvas');
  off.width = outW;
  off.height = outH;
  const octx = off.getContext('2d');

  try {
    if (format === 'png') {
      for (let f = 0; f < totalFrames; f++) {
        if (cancelRequested) { toast('تم إلغاء التصدير'); break; }
        await renderSceneFrame(octx, outW, outH, f);
        downloadDataUrl(off.toDataURL('image/png'), `${project.name}_frame_${String(f).padStart(4, '0')}.png`);
        setProgress(((f + 1) / totalFrames) * 100, `جارٍ تصدير PNG: ${f + 1} / ${totalFrames}`);
        await new Promise((r) => setTimeout(r, 20));
      }
      if (!cancelRequested) toast('اكتمل تصدير تسلسل PNG');
    } else if (format === 'gif') {
      const encoder = new GifEncoder(outW, outH);
      encoder.setRepeat(0);
      encoder.setDelay(1000 / fps);
      encoder.start();

      for (let f = 0; f < totalFrames; f++) {
        if (cancelRequested) { toast('تم إلغاء التصدير'); break; }
        await renderSceneFrame(octx, outW, outH, f);
        encoder.addFrame(octx.getImageData(0, 0, outW, outH));
        setProgress(((f + 1) / totalFrames) * 100, `جارٍ ترميز GIF: ${f + 1} / ${totalFrames}`);
        await new Promise((r) => setTimeout(r, 0));
      }
      if (!cancelRequested) {
        const blob = encoder.finish();
        downloadBlob(blob, `${project.name}.gif`);
        toast('تم تصدير ملف GIF');
      }
    } else if (format.startsWith('video:')) {
      const parts = format.split(':');
      const mime = parts[1];
      const ext = parts[2] || 'webm';
      await exportVideo(off, octx, outW, outH, totalFrames, fps, mime, ext);
    }
  } catch (err) {
    toast(`فشل التصدير: ${err.message || err}`);
  } finally {
    isExporting = false;
    btnExp.disabled = false;
    btnCancel.classList.add('hidden');
  }
}

async function exportVideo(off, octx, outW, outH, totalFrames, fps, mime, ext) {
  const stream = off.captureStream(fps);
  let audioEl = null;

  if (scene.audio && scene.audio.dataUrl) {
    try {
      audioEl = new Audio(scene.audio.dataUrl);
      const actx = new (window.AudioContext || window.webkitAudioContext)();
      const src = actx.createMediaElementSource(audioEl);
      const dest = actx.createMediaStreamDestination();
      src.connect(dest);
      dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    } catch {
      // متابعة التصدير دون صوت إن منع المتصفح التقاط الصوت
    }
  }

  const chunks = [];
  const recorder = new MediaRecorder(stream, { mimeType: mime });
  recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

  const done = new Promise((resolve) => { recorder.onstop = resolve; });
  recorder.start();
  if (audioEl) audioEl.play().catch(() => {});

  const frameMs = 1000 / fps;
  for (let f = 0; f < totalFrames; f++) {
    if (cancelRequested) break;
    await renderSceneFrame(octx, outW, outH, f);
    setProgress(((f + 1) / totalFrames) * 100, `جارٍ تسجيل الفيديو: ${f + 1} / ${totalFrames}`);
    await new Promise((r) => setTimeout(r, frameMs));
  }

  if (audioEl) audioEl.pause();
  recorder.stop();
  await done;

  if (!cancelRequested) {
    const blob = new Blob(chunks, { type: mime });
    downloadBlob(blob, `${project.name}.${ext}`);
    toast(`تم تصدير الفيديو (.${ext})`);
  } else {
    toast('تم إلغاء التصدير');
  }
}

boot();
