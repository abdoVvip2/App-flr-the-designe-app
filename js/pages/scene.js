import { icon } from '../icons.js';
import { createActor, createScene, INTERPOLATION_TYPES } from '../model.js';
import { getActiveProject, saveProject } from '../db.js';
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
  escapeHtml,
  fitCanvasToStage,
  initShell,
  renderNoProjectState,
  setHeaderSubtitle,
  toast
} from '../ui.js';

const main = document.getElementById('main-content');
let project = null;
let scene = null;
let selectedActorId = null;
let currentFrame = 0;
let playing = false;
let rafId = null;
let lastTick = 0;
let canvas = null;
let ctx = null;
let stageW = 300;
let stageH = 300;
let audioEl = null;
let saveTimer = null;
let showGuides = false;

async function boot() {
  await initShell({
    activePage: 'scene',
    title: 'المشهد'
  });

  project = await getActiveProject();
  if (!project) {
    renderNoProjectState(main);
    return;
  }
  setHeaderSubtitle(project.name);
  scene = project.scenes[0];
  selectedActorId = scene.actors[0]?.id || null;

  buildUI();
  setupAudioElement();
  renderDock();
  drawWaveform();
  draw();
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveProject(project), 350);
}

function setupAudioElement() {
  if (audioEl) { audioEl.pause(); audioEl = null; }
  if (scene.audio && scene.audio.dataUrl) {
    audioEl = new Audio(scene.audio.dataUrl);
  }
}

function buildUI() {
  const sceneOpts = project.scenes
    .map((s) => `<option value="${escapeHtml(s.id)}" ${s.id === scene.id ? 'selected' : ''}>${escapeHtml(s.name)}</option>`)
    .join('');

  main.innerHTML = `
    <div class="toolbar">
      <select id="sel-scene" class="select" style="width:auto;min-width:100px" title="اللقطة / المشهد">${sceneOpts}</select>
      <button type="button" class="btn btn-icon" id="btn-new-scene" title="لقطة جديدة">${icon('plus', 18)}</button>
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-primary btn-sm" id="btn-add-actor">${icon('plus', 16)} شخصية</button>
      <label class="btn btn-sm" for="inp-bg-img" style="cursor:pointer">${icon('image', 16)} خلفية</label>
      <input type="file" id="inp-bg-img" accept="image/*" class="hidden">
      <input type="color" id="inp-bg-color" value="${escapeHtml(scene.background.color || '#e4e4e7')}" style="width:44px;height:44px;padding:2px;border:1px solid var(--border);border-radius:6px;background:var(--bg-elevated)" title="لون الخلفية">
      <label class="btn btn-sm" for="inp-audio" style="cursor:pointer">${icon('audio', 16)} صوت</label>
      <input type="file" id="inp-audio" accept="audio/*" class="hidden">
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-sm" id="btn-guides" title="خطوط الأمان والأثلاث">شبكة الكادر</button>
      <button type="button" class="btn btn-sm" id="btn-cam-key">${icon('camera', 16)} مفتاح كاميرا</button>
      <button type="button" class="btn btn-icon" id="btn-play" title="تشغيل/إيقاف">${icon('play', 18)}</button>
    </div>

    <div class="workspace workspace-split" style="flex:1;min-height:0">
      <div style="flex:1;display:flex;flex-direction:column;min-height:0">
        <div class="canvas-stage" id="canvas-stage">
          <canvas id="stage-canvas"></canvas>
          <div class="canvas-badge tabular" id="frame-badge">إطار 0 / ${scene.durationFrames}</div>
        </div>
        <div class="panel" style="border-radius:0;border-left:none;border-right:none;border-bottom:none;padding:8px">
          <div class="range-row">
            <span class="text-xs text-muted" style="min-width:48px">الإطار</span>
            <input type="range" id="inp-frame" min="0" max="${scene.durationFrames - 1}" value="0">
            <span class="range-value" id="val-frame">0</span>
          </div>
          <div style="position:relative;height:44px;background:var(--bg);border:1px solid var(--border);border-radius:4px;overflow:hidden">
            <canvas id="wave-canvas" style="width:100%;height:100%;display:block"></canvas>
            <div id="wave-hint" class="text-xs text-muted" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;pointer-events:none">
              ${scene.audio ? escapeHtml(scene.audio.name) : 'لا يوجد مسار صوتي مضاف'}
            </div>
          </div>
        </div>
      </div>

      <aside class="dock" id="scene-dock"></aside>
    </div>
  `;

  canvas = document.getElementById('stage-canvas');
  ctx = canvas.getContext('2d');
  fitCanvasToStage(canvas, (w, h) => {
    stageW = w;
    stageH = h;
    draw();
  });

  document.getElementById('sel-scene').addEventListener('change', (e) => {
    const next = project.scenes.find((s) => s.id === e.target.value);
    if (!next) return;
    scene = next;
    currentFrame = 0;
    selectedActorId = scene.actors[0]?.id || null;
    setupAudioElement();
    buildUI();
    renderDock();
    drawWaveform();
    draw();
  });

  document.getElementById('btn-new-scene').addEventListener('click', () => {
    const s = createScene({ name: `المشهد ${project.scenes.length + 1}`, durationFrames: (project.fps || 24) * 3 });
    project.scenes.push(s);
    scene = s;
    currentFrame = 0;
    selectedActorId = null;
    scheduleSave();
    buildUI();
    renderDock();
    drawWaveform();
    draw();
    toast(`تم إنشاء ${s.name}`);
  });

  document.getElementById('btn-guides').addEventListener('click', (e) => {
    showGuides = !showGuides;
    e.currentTarget.classList.toggle('btn-active', showGuides);
    draw();
  });

  document.getElementById('btn-add-actor').addEventListener('click', () => {
    const actor = createActor({
      name: `شخصية ${scene.actors.length + 1}`,
      animationId: project.animations[0]?.id || null,
      startFrame: 0,
      x: 0,
      y: 0
    });
    scene.actors.push(actor);
    selectedActorId = actor.id;
    renderDock();
    scheduleSave();
    draw();
  });

  document.getElementById('inp-bg-color').addEventListener('input', (e) => {
    scene.background.color = e.target.value;
    scheduleSave();
    draw();
  });

  document.getElementById('inp-bg-img').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      scene.background.imageData = reader.result;
      scheduleSave();
      draw();
      toast('تم تعيين صورة الخلفية');
    };
    reader.readAsDataURL(file);
  });

  document.getElementById('inp-audio').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const buf = await file.arrayBuffer();
    const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    let peaks = [];
    let durationSec = 0;
    try {
      const decoded = await audioCtx.decodeAudioData(buf.slice(0));
      durationSec = decoded.duration;
      const ch = decoded.getChannelData(0);
      const samples = 200;
      const block = Math.max(1, Math.floor(ch.length / samples));
      for (let i = 0; i < samples; i++) {
        let sum = 0;
        for (let j = 0; j < block; j++) {
          sum = Math.max(sum, Math.abs(ch[i * block + j] || 0));
        }
        peaks.push(sum);
      }
      if (durationSec > 0) {
        scene.durationFrames = Math.max(scene.durationFrames, Math.ceil(durationSec * (project.fps || 24)));
        document.getElementById('inp-frame').max = scene.durationFrames - 1;
      }
    } catch {
      toast('تم حفظ الصوت لكن تعذّر رسم الموجة');
    } finally {
      audioCtx.close().catch(() => {});
    }
    const b64 = await new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(r.result);
      r.readAsDataURL(file);
    });
    scene.audio = { name: file.name, mimeType: file.type, dataUrl: b64, peaks, durationSec, startFrame: 0 };
    document.getElementById('wave-hint').textContent = file.name;
    setupAudioElement();
    drawWaveform();
    scheduleSave();
    toast('تم إضافة المسار الصوتي');
  });

  document.getElementById('inp-frame').addEventListener('input', (e) => {
    currentFrame = Number(e.target.value) || 0;
    document.getElementById('val-frame').textContent = currentFrame;
    document.getElementById('frame-badge').textContent = `إطار ${currentFrame} / ${scene.durationFrames}`;
    renderDock();
    draw();
  });

  document.getElementById('btn-cam-key').addEventListener('click', () => {
    const cam = evaluateKeyframeObjects(scene.cameraKeys, currentFrame, { x: 0, y: 0, zoom: 1 });
    const existing = scene.cameraKeys.find((k) => k.frame === currentFrame);
    if (!existing) {
      scene.cameraKeys.push({ frame: currentFrame, x: cam.x, y: cam.y, zoom: cam.zoom, interpolation: 'linear' });
      scene.cameraKeys.sort((a, b) => a.frame - b.frame);
    }
    renderDock();
    scheduleSave();
    toast(`تم إضافة مفتاح كاميرا عند الإطار ${currentFrame}`);
  });

  document.getElementById('btn-play').addEventListener('click', togglePlay);
}

function togglePlay() {
  if (playing) {
    playing = false;
    if (rafId) cancelAnimationFrame(rafId);
    if (audioEl) audioEl.pause();
    document.getElementById('btn-play').innerHTML = icon('play', 18);
  } else {
    playing = true;
    document.getElementById('btn-play').innerHTML = icon('pause', 18);
    if (audioEl) {
      audioEl.currentTime = currentFrame / (project.fps || 24);
      audioEl.play().catch(() => {});
    }
    lastTick = performance.now();
    rafId = requestAnimationFrame(tick);
  }
}

function tick(now) {
  if (!playing) return;
  const frameMs = 1000 / (project.fps || 24);
  if (now - lastTick >= frameMs) {
    lastTick = now;
    currentFrame++;
    if (currentFrame >= scene.durationFrames) {
      currentFrame = 0;
      if (audioEl) { audioEl.currentTime = 0; audioEl.play().catch(() => {}); }
    }
    document.getElementById('inp-frame').value = currentFrame;
    document.getElementById('val-frame').textContent = currentFrame;
    document.getElementById('frame-badge').textContent = `إطار ${currentFrame} / ${scene.durationFrames}`;
    draw();
  }
  rafId = requestAnimationFrame(tick);
}

function renderDock() {
  const dock = document.getElementById('scene-dock');
  if (!dock) return;
  const actor = scene.actors.find((a) => a.id === selectedActorId) || null;
  const cam = evaluateKeyframeObjects(scene.cameraKeys, currentFrame, { x: 0, y: 0, zoom: 1 });
  const animOptions = `<option value="">— بدون حركة —</option>` +
    project.animations.map((a) => `<option value="${escapeHtml(a.id)}" ${actor?.animationId === a.id ? 'selected' : ''}>${escapeHtml(a.name)}</option>`).join('');

  dock.innerHTML = `
    <div class="stack">
      <div class="field">
        <label>مدة المشهد (إطارات)</label>
        <input id="inp-scene-dur" class="input tabular" type="number" min="2" max="3600" value="${scene.durationFrames}">
      </div>

      <div class="divider"></div>
      <strong class="text-sm">الشخصيات في المشهد (${scene.actors.length})</strong>
      <div class="list">
        ${scene.actors.map((a) => `
          <div class="list-item ${a.id === selectedActorId ? 'selected' : ''}" data-actor-id="${escapeHtml(a.id)}">
            <div class="item-title">${escapeHtml(a.name)}</div>
            <button type="button" class="btn btn-icon btn-ghost" data-del="${escapeHtml(a.id)}" style="color:var(--danger)">${icon('trash', 16)}</button>
          </div>
        `).join('') || `<div class="text-xs text-muted">اضغط «+ شخصية» لإضافة شخصية من المشروع.</div>`}
      </div>

      ${actor ? `
        <div class="stack" style="padding:8px;background:var(--bg);border:1px solid var(--border);border-radius:4px">
          <div class="field">
            <label>الحركة</label>
            <select id="sel-actor-anim" class="select">${animOptions}</select>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>إطار البداية</label>
              <input id="inp-a-start" class="input tabular" type="number" min="0" value="${actor.startFrame || 0}">
            </div>
            <div class="field">
              <label>الحجم</label>
              <input id="inp-a-scale" class="input tabular" type="number" step="0.1" min="0.1" max="5" value="${actor.scale ?? 1}">
            </div>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>موضع X (مسار)</label>
              <input id="inp-a-x" class="input tabular" type="number" value="${Math.round(actor.x || 0)}">
            </div>
            <div class="field">
              <label>موضع Y (مسار)</label>
              <input id="inp-a-y" class="input tabular" type="number" value="${Math.round(actor.y || 0)}">
            </div>
          </div>
          <div class="row">
            <button type="button" class="btn btn-sm" id="btn-add-path-key">${icon('key', 16)} حفظ نقطة مسار هنا</button>
            <label class="checkbox-row"><input type="checkbox" id="chk-a-flip" ${actor.flipX ? 'checked' : ''}><span class="text-sm">عكس</span></label>
          </div>
          <div class="text-xs text-muted">نقاط المسار: ${(actor.path || []).length}</div>
        </div>
      ` : ''}

      <div class="divider"></div>
      <strong class="text-sm">الكاميرا (عند إطار ${currentFrame})</strong>
      <div class="grid-3">
        <div class="field">
          <label>X</label>
          <input id="inp-cam-x" class="input tabular" type="number" value="${Math.round(cam.x)}">
        </div>
        <div class="field">
          <label>Y</label>
          <input id="inp-cam-y" class="input tabular" type="number" value="${Math.round(cam.y)}">
        </div>
        <div class="field">
          <label>تكبير</label>
          <input id="inp-cam-z" class="input tabular" type="number" step="0.1" min="0.2" max="5" value="${Number(cam.zoom).toFixed(1)}">
        </div>
      </div>
      <div class="text-xs text-muted">مفاتيح الكاميرا: ${scene.cameraKeys.length}</div>

      <div class="divider"></div>
      <strong class="text-sm">مؤثرات الأنمي</strong>
      <label class="checkbox-row">
        <input type="checkbox" id="chk-speed-lines" ${scene.effects?.speedLines ? 'checked' : ''}>
        <span class="text-sm">خطوط السرعة (Speed Lines)</span>
      </label>
      <div class="field">
        <label>اهتزاز الكاميرا (Shake)</label>
        <div class="range-row">
          <input type="range" id="inp-shake" min="0" max="24" value="${scene.effects?.shake || 0}">
          <span class="range-value" id="val-shake">${scene.effects?.shake || 0}</span>
        </div>
      </div>
    </div>
  `;

  dock.querySelector('#inp-scene-dur').addEventListener('change', (e) => {
    scene.durationFrames = Math.max(2, Number(e.target.value) || 72);
    document.getElementById('inp-frame').max = scene.durationFrames - 1;
    scheduleSave();
  });

  dock.querySelectorAll('[data-actor-id]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-del]')) return;
      selectedActorId = el.dataset.actorId;
      renderDock();
      draw();
    });
  });

  dock.querySelectorAll('[data-del]').forEach((btn) => {
    btn.addEventListener('click', () => {
      scene.actors = scene.actors.filter((a) => a.id !== btn.dataset.del);
      selectedActorId = scene.actors[0]?.id || null;
      renderDock();
      scheduleSave();
      draw();
    });
  });

  if (actor) {
    dock.querySelector('#sel-actor-anim').addEventListener('change', (e) => {
      actor.animationId = e.target.value || null;
      scheduleSave();
      draw();
    });
    dock.querySelector('#inp-a-start').addEventListener('change', (e) => {
      actor.startFrame = Math.max(0, Number(e.target.value) || 0);
      scheduleSave();
      draw();
    });
    dock.querySelector('#inp-a-scale').addEventListener('change', (e) => {
      actor.scale = Math.max(0.1, Number(e.target.value) || 1);
      scheduleSave();
      draw();
    });
    dock.querySelector('#inp-a-x').addEventListener('change', (e) => {
      actor.x = Number(e.target.value) || 0;
      scheduleSave();
      draw();
    });
    dock.querySelector('#inp-a-y').addEventListener('change', (e) => {
      actor.y = Number(e.target.value) || 0;
      scheduleSave();
      draw();
    });
    dock.querySelector('#chk-a-flip').addEventListener('change', (e) => {
      actor.flipX = e.target.checked;
      scheduleSave();
      draw();
    });
    dock.querySelector('#btn-add-path-key').addEventListener('click', () => {
      if (!actor.path) actor.path = [];
      const ex = actor.path.find((k) => k.frame === currentFrame);
      if (ex) { ex.x = actor.x; ex.y = actor.y; }
      else {
        actor.path.push({ frame: currentFrame, x: actor.x, y: actor.y, interpolation: 'linear' });
        actor.path.sort((a, b) => a.frame - b.frame);
      }
      renderDock();
      scheduleSave();
      toast('تم حفظ نقطة في مسار الشخصية');
    });
  }

  const updateCam = () => {
    const x = Number(dock.querySelector('#inp-cam-x').value) || 0;
    const y = Number(dock.querySelector('#inp-cam-y').value) || 0;
    const zoom = Math.max(0.2, Number(dock.querySelector('#inp-cam-z').value) || 1);
    const k = scene.cameraKeys.find((c) => c.frame === currentFrame);
    if (k) { k.x = x; k.y = y; k.zoom = zoom; }
    else {
      scene.cameraKeys.push({ frame: currentFrame, x, y, zoom, interpolation: 'linear' });
      scene.cameraKeys.sort((a, b) => a.frame - b.frame);
    }
    scheduleSave();
    draw();
  };
  dock.querySelector('#inp-cam-x').addEventListener('change', updateCam);
  dock.querySelector('#inp-cam-y').addEventListener('change', updateCam);
  dock.querySelector('#inp-cam-z').addEventListener('change', updateCam);

  dock.querySelector('#chk-speed-lines').addEventListener('change', (e) => {
    if (!scene.effects) scene.effects = { speedLines: false, shake: 0 };
    scene.effects.speedLines = e.target.checked;
    scheduleSave();
    draw();
  });
  dock.querySelector('#inp-shake').addEventListener('input', (e) => {
    if (!scene.effects) scene.effects = { speedLines: false, shake: 0 };
    scene.effects.shake = Number(e.target.value) || 0;
    dock.querySelector('#val-shake').textContent = scene.effects.shake;
    scheduleSave();
    draw();
  });
}

function drawWaveform() {
  const wc = document.getElementById('wave-canvas');
  if (!wc) return;
  const r = wc.getBoundingClientRect();
  wc.width = Math.max(100, Math.round(r.width));
  wc.height = Math.max(20, Math.round(r.height));
  const wctx = wc.getContext('2d');
  wctx.clearRect(0, 0, wc.width, wc.height);
  const peaks = scene.audio?.peaks;
  if (!peaks || peaks.length === 0) return;
  wctx.fillStyle = '#2563eb';
  const step = wc.width / peaks.length;
  const mid = wc.height / 2;
  for (let i = 0; i < peaks.length; i++) {
    const h = Math.max(2, peaks[i] * (wc.height - 6));
    wctx.fillRect(i * step, mid - h / 2, Math.max(1, step - 1), h);
  }
}

function draw() {
  if (project?.parts.some((p) => !getImage(p.imageData)) || (typeof scene !== 'undefined' && scene?.background.imageData && !getImage(scene.background.imageData))) preloadImages(project).then((r) => { if (r.every(Boolean)) draw(); });
  if (!ctx || !project || !scene) return;
  ctx.clearRect(0, 0, stageW, stageH);

  // ملاءمة إطار المشروع داخل الشاشة
  const fitScale = Math.min((stageW - 24) / project.width, (stageH - 24) / project.height);
  const cam = evaluateKeyframeObjects(scene.cameraKeys, currentFrame, { x: 0, y: 0, zoom: 1 });

  ctx.save();
  ctx.translate(stageW / 2, stageH / 2);
  ctx.scale(fitScale, fitScale);

  // قص داخل أبعاد المشروع
  ctx.beginPath();
  ctx.rect(-project.width / 2, -project.height / 2, project.width, project.height);
  ctx.clip();

  // الخلفية
  ctx.fillStyle = scene.background.color || '#e4e4e7';
  ctx.fillRect(-project.width / 2, -project.height / 2, project.width, project.height);
  if (scene.background.imageData) {
    const bg = getImage(scene.background.imageData);
    if (bg) ctx.drawImage(bg, -project.width / 2, -project.height / 2, project.width, project.height);
  }

  // تحويل الكاميرا + اهتزاز الصدمات
  const shake = getCameraShakeOffset(currentFrame, scene.effects?.shake || 0);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x + shake.dx, -cam.y + shake.dy);

  const rest = computeWorldBones(project.bones);
  for (const actor of scene.actors) {
    const pos = actor.path && actor.path.length > 0
      ? evaluateKeyframeObjects(actor.path, currentFrame, { x: actor.x || 0, y: actor.y || 0 })
      : { x: actor.x || 0, y: actor.y || 0 };

    const anim = project.animations.find((a) => a.id === actor.animationId) || null;
    let pose = {};
    let meshOffsets = {};
    if (anim) {
      let localF = currentFrame - (actor.startFrame || 0);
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

  // خطوط السرعة (تُطبق داخل إطار الكادر)
  if (scene.effects?.speedLines) {
    ctx.save();
    ctx.translate(stageW / 2 - (project.width * fitScale) / 2, stageH / 2 - (project.height * fitScale) / 2);
    ctx.scale(fitScale, fitScale);
    drawSpeedLines(ctx, project.width, project.height, currentFrame, 0.55);
    ctx.restore();
  }

  // إطار حدود الكادر وخطوط الأمان والأثلاث (للمعاينة فقط)
  const fx = stageW / 2 - (project.width * fitScale) / 2;
  const fy = stageH / 2 - (project.height * fitScale) / 2;
  const fw = project.width * fitScale;
  const fh = project.height * fitScale;
  ctx.save();
  ctx.strokeStyle = 'rgba(0,0,0,0.35)';
  ctx.lineWidth = 1;
  ctx.strokeRect(fx, fy, fw, fh);
  if (showGuides) {
    ctx.strokeStyle = 'rgba(37,99,235,0.45)';
    ctx.setLineDash([4, 4]);
    ctx.strokeRect(fx + fw * 0.05, fy + fh * 0.05, fw * 0.9, fh * 0.9);
    ctx.beginPath();
    ctx.moveTo(fx + fw / 3, fy); ctx.lineTo(fx + fw / 3, fy + fh);
    ctx.moveTo(fx + (fw * 2) / 3, fy); ctx.lineTo(fx + (fw * 2) / 3, fy + fh);
    ctx.moveTo(fx, fy + fh / 3); ctx.lineTo(fx + fw, fy + fh / 3);
    ctx.moveTo(fx, fy + (fh * 2) / 3); ctx.lineTo(fx + fw, fy + (fh * 2) / 3);
    ctx.stroke();
  }
  ctx.restore();
}

boot();
