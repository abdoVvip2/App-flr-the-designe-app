import { icon } from '../icons.js';
import { createAnimation, INTERPOLATION_TYPES } from '../model.js';
import { getActiveProject, saveProject } from '../db.js';
import { dist } from '../math.js';
import {
  computeWorldBones,
  drawBonesOverlay,
  evaluateAnimationPose,
  renderCharacter,
  skinPartVertices, preloadImages, autoBind, pickBone, solveIKPose, fitView
} from '../rig-engine.js';
import {
  confirmDialog,
  escapeHtml,
  fitCanvasToStage,
  initShell,
  promptDialog,
  renderNoProjectState,
  setHeaderSubtitle,
  toast,
  Viewport
} from '../ui.js';

const main = document.getElementById('main-content');
const PX_PER_FRAME = 18;

let project = null;
let activeAnimId = null;
let currentFrame = 0;
let playing = false;
let loop = true;
let onionSkin = false;
let autoKey = true;
let frameStep = 1; // إيقاع الأنمي: 1 (على 1)، 2 (على 2)، 3 (على 3)
let mode = 'bone'; // bone | mesh
let selectedBoneId = null;
let selectedKey = null; // { boneId, frame }
let clipboardKey = null;
let viewport = new Viewport();
let canvas = null;
let ctx = null;
let stageW = 300;
let stageH = 300;
let rafId = null;
let lastTick = 0;
let dragState = null;
let preview = null; // وضعية مؤقتة عند إيقاف المفتاح التلقائي
const touches = new Map();
let pinch = null;
let saveTimer = null;

async function boot() {
  await initShell({
    activePage: 'animate',
    title: 'التحريك'
  });

  project = await getActiveProject();
  if (!project) {
    renderNoProjectState(main);
    return;
  }
  setHeaderSubtitle(project.name);

  if (project.animations.length === 0) {
    const first = createAnimation({ name: 'حركة 1', durationFrames: project.fps * 2, fps: project.fps });
    project.animations.push(first);
    await saveProject(project);
  }

  activeAnimId = project.animations[0].id;
  selectedBoneId = project.bones[0]?.id || null;

  await autoBind(project);
  await saveProject(project);
  buildUI();
  fitView(viewport, project, stageW, stageH);
  bindEvents();
  renderTimeline();
  draw();
}

function getAnim() {
  return project.animations.find((a) => a.id === activeAnimId) || null;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveProject(project), 300);
}

function buildUI() {
  main.innerHTML = `
    <div class="toolbar">
      <select id="sel-anim" class="select" style="width:auto;min-width:120px"></select>
      <button type="button" class="btn btn-icon" id="btn-new-anim" title="حركة جديدة">${icon('plus', 18)}</button>
      <button type="button" class="btn btn-icon" id="btn-ren-anim" title="إعادة تسمية الحركة">${icon('edit', 18)}</button>
      <button type="button" class="btn btn-icon" id="btn-del-anim" title="حذف الحركة" style="color:var(--danger)">${icon('trash', 18)}</button>
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-sm btn-active" data-mode="bone">${icon('bone', 16)} عظام</button>
      <button type="button" class="btn btn-sm" data-mode="mesh">${icon('mesh', 16)} نقاط</button>
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-sm btn-active" id="btn-autokey" aria-pressed="true">مفتاح تلقائي</button>
      <button type="button" class="btn btn-sm" id="btn-onion" aria-pressed="false">${icon('onion', 16)} قشر البصل</button>
    </div>

    <div class="canvas-stage checker" id="canvas-stage">
      <canvas id="stage-canvas"></canvas>
      <div class="canvas-badge tabular" id="frame-badge">إطار 0</div>
    </div>

    <div class="timeline-wrap">
      <div class="timeline-controls">
        <button type="button" class="btn btn-icon" id="btn-prev-f" title="الإطار السابق">${icon('chevronRight', 18)}</button>
        <button type="button" class="btn btn-icon" id="btn-play" title="تشغيل/إيقاف">${icon('play', 18)}</button>
        <button type="button" class="btn btn-icon" id="btn-next-f" title="الإطار التالي" style="transform:rotate(180deg)">${icon('chevronRight', 18)}</button>
        <button type="button" class="btn btn-icon" id="btn-stop" title="إيقاف والعودة للبداية">${icon('stop', 18)}</button>
        <button type="button" class="btn btn-icon btn-active" id="btn-loop" title="تكرار">${icon('repeat', 18)}</button>
        <select id="sel-step" class="select" style="width:auto;min-width:74px" title="إيقاع الأنمي">
          <option value="1">على 1</option>
          <option value="2">على 2</option>
          <option value="3">على 3</option>
        </select>
        <div class="toolbar-sep"></div>
        <button type="button" class="btn btn-sm" id="btn-add-key">${icon('key', 16)} مفتاح</button>
        <button type="button" class="btn btn-icon" id="btn-copy-key" title="نسخ المفتاح">${icon('copy', 16)}</button>
        <button type="button" class="btn btn-icon" id="btn-paste-key" title="لصق المفتاح">${icon('plus', 16)}</button>
        <button type="button" class="btn btn-icon" id="btn-del-key" title="حذف المفتاح" style="color:var(--danger)">${icon('trash', 16)}</button>
        <div class="toolbar-sep"></div>
        <select id="sel-interp" class="select" style="width:auto;min-width:90px" title="نوع الاستيفاء">
          ${Object.entries(INTERPOLATION_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}
        </select>
        <div class="toolbar-sep"></div>
        <label class="text-xs text-muted" style="white-space:nowrap">المدة:</label>
        <input id="inp-duration" class="input tabular" type="number" min="2" max="600" style="width:70px;min-height:36px">
      </div>
      <div class="timeline-body">
        <div class="timeline-labels" id="tl-labels"></div>
        <div class="timeline-tracks" id="tl-tracks"></div>
      </div>
    </div>
  `;

  canvas = document.getElementById('stage-canvas');
  ctx = canvas.getContext('2d');
  fitCanvasToStage(canvas, (w, h) => {
    stageW = w;
    stageH = h;
    draw();
  });

  refreshAnimSelect();
}

function refreshAnimSelect() {
  const sel = document.getElementById('sel-anim');
  if (!sel) return;
  sel.innerHTML = project.animations
    .map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === activeAnimId ? 'selected' : ''}>${escapeHtml(a.name)}</option>`)
    .join('');
  const anim = getAnim();
  const dur = document.getElementById('inp-duration');
  if (dur && anim) dur.value = anim.durationFrames;
}

function bindEvents() {
  document.getElementById('sel-anim').addEventListener('change', (e) => {
    activeAnimId = e.target.value;
    currentFrame = 0;
    selectedKey = null;
    refreshAnimSelect();
    renderTimeline();
    draw();
  });

  document.getElementById('btn-new-anim').addEventListener('click', async () => {
    const name = await promptDialog({ title: 'حركة جديدة', label: 'اسم الحركة (مثال: مشي، تلويح)', placeholder: 'مشي' });
    if (!name) return;
    const anim = createAnimation({ name, durationFrames: project.fps * 2, fps: project.fps });
    project.animations.push(anim);
    activeAnimId = anim.id;
    currentFrame = 0;
    refreshAnimSelect();
    renderTimeline();
    scheduleSave();
    draw();
  });

  document.getElementById('btn-ren-anim').addEventListener('click', async () => {
    const anim = getAnim();
    if (!anim) return;
    const name = await promptDialog({ title: 'إعادة تسمية الحركة', label: 'الاسم الجديد', value: anim.name });
    if (!name) return;
    anim.name = name;
    refreshAnimSelect();
    scheduleSave();
  });

  document.getElementById('btn-del-anim').addEventListener('click', async () => {
    const anim = getAnim();
    if (!anim || project.animations.length <= 1) {
      toast('يجب بقاء حركة واحدة على الأقل');
      return;
    }
    const ok = await confirmDialog({ title: 'حذف الحركة', message: `حذف "${anim.name}"؟`, confirmText: 'حذف', danger: true });
    if (!ok) return;
    project.animations = project.animations.filter((a) => a.id !== anim.id);
    activeAnimId = project.animations[0].id;
    currentFrame = 0;
    refreshAnimSelect();
    renderTimeline();
    scheduleSave();
    draw();
  });

  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      mode = btn.dataset.mode;
      document.querySelectorAll('[data-mode]').forEach((b) => b.classList.remove('btn-active'));
      btn.classList.add('btn-active');
      draw();
    });
  });

  document.getElementById('btn-autokey').addEventListener('click', (e) => {
    autoKey = !autoKey;
    e.currentTarget.classList.toggle('btn-active', autoKey);
    e.currentTarget.setAttribute('aria-pressed', String(autoKey));
  });

  document.getElementById('btn-onion').addEventListener('click', (e) => {
    onionSkin = !onionSkin;
    e.currentTarget.classList.toggle('btn-active', onionSkin);
    e.currentTarget.setAttribute('aria-pressed', String(onionSkin));
    draw();
  });

  document.getElementById('btn-play').addEventListener('click', togglePlay);
  document.getElementById('btn-prev-f').addEventListener('click', () => stepFrame(-frameStep));
  document.getElementById('btn-next-f').addEventListener('click', () => stepFrame(frameStep));
  document.getElementById('sel-step').addEventListener('change', (e) => {
    frameStep = Number(e.target.value) || 1;
  });
  document.getElementById('btn-stop').addEventListener('click', () => {
    stopPlay();
    currentFrame = 0;
    updatePlayhead();
    draw();
  });
  document.getElementById('btn-loop').addEventListener('click', (e) => {
    loop = !loop;
    e.currentTarget.classList.toggle('btn-active', loop);
  });
  window.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
    else if (e.code === 'ArrowLeft') stepFrame(frameStep);
    else if (e.code === 'ArrowRight') stepFrame(-frameStep);
  });

  document.getElementById('inp-duration').addEventListener('change', (e) => {
    const anim = getAnim();
    if (!anim) return;
    anim.durationFrames = Math.max(2, Math.min(600, Number(e.target.value) || 48));
    if (currentFrame >= anim.durationFrames) currentFrame = anim.durationFrames - 1;
    renderTimeline();
    scheduleSave();
    draw();
  });

  document.getElementById('btn-add-key').addEventListener('click', () => {
    if (!selectedBoneId) { toast('اختر عظمة أولًا'); return; }
    const anim = getAnim();
    const { pose } = evaluateAnimationPose(anim, currentFrame);
    const cur = preview?.[selectedBoneId] || pose[selectedBoneId] || { x: 0, y: 0, rotation: 0 };
    upsertBoneKey(selectedBoneId, currentFrame, cur);
    toast('تم إضافة مفتاح حركة');
  });

  document.getElementById('btn-copy-key').addEventListener('click', () => {
    if (!selectedKey) { toast('اختر مفتاحًا أولًا'); return; }
    const anim = getAnim();
    const k = (anim.tracks[selectedKey.boneId] || []).find((x) => x.frame === selectedKey.frame);
    if (!k) return;
    clipboardKey = { ...k };
    toast('تم نسخ المفتاح');
  });

  document.getElementById('btn-paste-key').addEventListener('click', () => {
    if (!clipboardKey || !selectedBoneId) { toast('انسخ مفتاحًا واختر عظمة'); return; }
    upsertBoneKey(selectedBoneId, currentFrame, clipboardKey);
    toast('تم لصق المفتاح');
  });

  document.getElementById('btn-del-key').addEventListener('click', () => {
    if (!selectedKey) return;
    const anim = getAnim();
    const list = anim.tracks[selectedKey.boneId] || [];
    anim.tracks[selectedKey.boneId] = list.filter((x) => x.frame !== selectedKey.frame);
    selectedKey = null;
    renderTimeline();
    scheduleSave();
    draw();
  });

  document.getElementById('sel-interp').addEventListener('change', (e) => {
    if (!selectedKey) return;
    const anim = getAnim();
    const k = (anim.tracks[selectedKey.boneId] || []).find((x) => x.frame === selectedKey.frame);
    if (!k) return;
    k.interpolation = e.target.value;
    scheduleSave();
    draw();
  });

  bindCanvasEvents();
}

function upsertBoneKey(boneId, frame, val) {
  const anim = getAnim();
  if (!anim) return;
  if (!anim.tracks[boneId]) anim.tracks[boneId] = [];
  const f = Math.max(0, Math.min(anim.durationFrames - 1, Math.round(frame)));
  const existing = anim.tracks[boneId].find((k) => k.frame === f);
  const interp = document.getElementById('sel-interp')?.value || 'linear';
  if (existing) {
    existing.x = val.x ?? existing.x;
    existing.y = val.y ?? existing.y;
    existing.rotation = val.rotation ?? existing.rotation;
  } else {
    if (f > 0 && anim.tracks[boneId].length === 0) {
      anim.tracks[boneId].push({ frame: 0, x: 0, y: 0, rotation: 0, interpolation: 'linear' });
    }
    anim.tracks[boneId].push({
      frame: f,
      x: val.x || 0,
      y: val.y || 0,
      rotation: val.rotation || 0,
      interpolation: interp
    });
    anim.tracks[boneId].sort((a, b) => a.frame - b.frame);
  }
  selectedKey = { boneId, frame: f };
  if (!dragState) renderTimeline();
  scheduleSave();
  draw();
}

function togglePlay() {
  if (playing) {
    stopPlay();
  } else {
    playing = true;
    document.getElementById('btn-play').innerHTML = icon('pause', 18);
    lastTick = performance.now();
    rafId = requestAnimationFrame(tickPlay);
  }
}

function stopPlay() {
  playing = false;
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  const bp = document.getElementById('btn-play');
  if (bp) bp.innerHTML = icon('play', 18);
}

function stepFrame(delta) {
  preview = null;
  const anim = getAnim();
  if (!anim) return;
  currentFrame = Math.max(0, Math.min(anim.durationFrames - 1, currentFrame + delta));
  updatePlayhead();
  draw();
}

function tickPlay(now) {
  if (!playing) return;
  const anim = getAnim();
  if (!anim) { stopPlay(); return; }
  const fps = anim.fps || project.fps || 24;
  const frameMs = (1000 / fps) * frameStep;
  if (now - lastTick >= frameMs) {
    lastTick = now - ((now - lastTick) % frameMs);
    currentFrame += frameStep;
    if (currentFrame >= anim.durationFrames) {
      if (loop) currentFrame = 0;
      else {
        currentFrame = anim.durationFrames - 1;
        stopPlay();
      }
    }
    updatePlayhead();
    draw();
  }
  rafId = requestAnimationFrame(tickPlay);
}

function renderTimeline() {
  const labelsEl = document.getElementById('tl-labels');
  const tracksEl = document.getElementById('tl-tracks');
  const anim = getAnim();
  if (!labelsEl || !tracksEl || !anim) return;

  const totalW = Math.max(400, anim.durationFrames * PX_PER_FRAME + 40);

  labelsEl.innerHTML = `
    <div class="timeline-label ruler-spacer">إطار ${currentFrame}</div>
    ${project.bones.map((b) => `
      <div class="timeline-label ${b.id === selectedBoneId ? 'selected' : ''}" data-bone-id="${escapeHtml(b.id)}">${escapeHtml(b.name)}</div>
    `).join('')}
  `;

  labelsEl.querySelectorAll('[data-bone-id]').forEach((el) => {
    el.addEventListener('click', () => {
      selectedBoneId = el.dataset.boneId;
      renderTimeline();
      draw();
    });
  });

  // المسطرة
  let ticks = '';
  for (let f = 0; f < anim.durationFrames; f += 5) {
    ticks += `<span style="position:absolute;right:${f * PX_PER_FRAME + 6}px;top:4px;font-size:11px;color:var(--text-muted)">${f}</span>`;
  }

  tracksEl.innerHTML = `
    <div style="position:relative;width:${totalW}px;min-height:100%">
      <div class="timeline-ruler" id="tl-ruler">${ticks}</div>
      ${project.bones.map((b) => {
        const keys = anim.tracks[b.id] || [];
        return `
          <div class="timeline-row" data-bone-id="${escapeHtml(b.id)}">
            ${keys.map((k) => {
              const sel = selectedKey && selectedKey.boneId === b.id && selectedKey.frame === k.frame;
              return `<div class="timeline-key ${sel ? 'selected' : ''}" data-bone-id="${escapeHtml(b.id)}" data-frame="${k.frame}" style="right:${k.frame * PX_PER_FRAME + 8}px" title="إطار ${k.frame}"></div>`;
            }).join('')}
          </div>
        `;
      }).join('')}
      <div class="timeline-playhead" id="tl-playhead" style="right:${currentFrame * PX_PER_FRAME + 8}px"></div>
    </div>
  `;

  // النقر على المسطرة لتحديد الإطار
  const ruler = tracksEl.querySelector('#tl-ruler');
  const scrub = (e) => {
    const r = ruler.getBoundingClientRect();
    const fromRight = r.right - e.clientX - 8;
    currentFrame = Math.max(0, Math.min(anim.durationFrames - 1, Math.round(fromRight / PX_PER_FRAME)));
    updatePlayhead();
    draw();
  };
  ruler.addEventListener('pointerdown', (e) => {
    ruler.setPointerCapture(e.pointerId);
    scrub(e);
    const onMove = (ev) => scrub(ev);
    const onUp = () => {
      ruler.removeEventListener('pointermove', onMove);
      ruler.removeEventListener('pointerup', onUp);
    };
    ruler.addEventListener('pointermove', onMove);
    ruler.addEventListener('pointerup', onUp);
  });

  // تحديد وسحب المفاتيح لنقلها
  tracksEl.querySelectorAll('.timeline-key').forEach((kEl) => {
    kEl.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      const boneId = kEl.dataset.boneId;
      const origFrame = Number(kEl.dataset.frame);
      selectedBoneId = boneId;
      selectedKey = { boneId, frame: origFrame };
      const kObj = (anim.tracks[boneId] || []).find((x) => x.frame === origFrame);
      if (kObj) document.getElementById('sel-interp').value = kObj.interpolation || 'linear';

      kEl.setPointerCapture(e.pointerId);
      const startX = e.clientX;
      const onMove = (ev) => {
        const dx = startX - ev.clientX; // RTL
        const nextF = Math.max(0, Math.min(anim.durationFrames - 1, origFrame + Math.round(dx / PX_PER_FRAME)));
        kEl.style.right = `${nextF * PX_PER_FRAME + 8}px`;
        if (kObj) {
          kObj.frame = nextF;
          selectedKey = { boneId, frame: nextF };
        }
      };
      const onUp = () => {
        kEl.removeEventListener('pointermove', onMove);
        kEl.removeEventListener('pointerup', onUp);
        if (anim.tracks[boneId]) anim.tracks[boneId].sort((a, b) => a.frame - b.frame);
        currentFrame = selectedKey.frame;
        renderTimeline();
        scheduleSave();
        draw();
      };
      kEl.addEventListener('pointermove', onMove);
      kEl.addEventListener('pointerup', onUp);
    });
  });
}

function updatePlayhead() {
  const ph = document.getElementById('tl-playhead');
  if (ph) ph.style.right = `${currentFrame * PX_PER_FRAME + 8}px`;
  const badge = document.getElementById('frame-badge');
  if (badge) badge.textContent = `إطار ${currentFrame}`;
  const spacer = document.querySelector('.timeline-label.ruler-spacer');
  if (spacer) spacer.textContent = `إطار ${currentFrame}`;
}

function bindCanvasEvents() {
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touches.size === 2) {
      const [p, q] = [...touches.values()];
      pinch = { d: Math.hypot(p.x - q.x, p.y - q.y) || 1, zoom: viewport.zoom };
      dragState = null;
      return;
    }
    if (playing) stopPlay();
    preview = null;
    const rect = canvas.getBoundingClientRect();
    const w = viewport.screenToWorld(e.clientX - rect.left, e.clientY - rect.top, stageW, stageH);
    const anim = getAnim();
    if (!anim) return;
    const { pose, meshOffsets } = evaluateAnimationPose(anim, currentFrame);
    const rest = computeWorldBones(project.bones);
    const active = computeWorldBones(project.bones, pose);

    if (mode === 'bone') {
      const hit = pickBone(project.bones, active, w.x, w.y, 30 / viewport.zoom);
      if (hit) {
        selectedBoneId = hit.bone.id;
        const ik = project.ikConstraints.find((k) => k.enabled && k.boneBId === hit.bone.id);
        const nearTip = dist(w.x, w.y, hit.wb.endX, hit.wb.endY) < 28 / viewport.zoom;
        dragState = {
          type: hit.atRoot ? 'bone-move' : ik && nearTip ? 'bone-ik' : 'bone-rot',
          ik,
          bone: hit.bone,
          wb: hit.wb,
          start: w,
          pose,
          startAngle: Math.atan2(w.y - hit.wb.startY, w.x - hit.wb.startX),
          origPose: { ...(pose[hit.bone.id] || { x: 0, y: 0, rotation: 0 }) }
        };
        renderTimeline();
        draw();
      } else {
        dragState = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: viewport.x, vy: viewport.y };
      }
    } else if (mode === 'mesh') {
      for (const p of project.parts) {
        if (!p.mesh) continue;
        const mOff = meshOffsets[p.id] || [];
        const deformed = skinPartVertices(p, rest, active, mOff);
        for (let i = 0; i < deformed.length; i++) {
          if (dist(w.x, w.y, deformed[i].x, deformed[i].y) < 18 / viewport.zoom) {
            dragState = { type: 'mesh-vert', part: p, vertIdx: i, startW: w, origOffsets: mOff.map((o) => ({ ...o })) };
            return;
          }
        }
      }
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && touches.size === 2) {
      const [p, q] = [...touches.values()];
      viewport.zoom = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, pinch.zoom * Math.hypot(p.x - q.x, p.y - q.y) / pinch.d));
      draw();
      return;
    }
    if (!dragState) return;
    const rect = canvas.getBoundingClientRect();
    const w = viewport.screenToWorld(e.clientX - rect.left, e.clientY - rect.top, stageW, stageH);
    const anim = getAnim();
    if (!anim) return;

    if (dragState.type === 'pan') {
      viewport.x = dragState.vx - (e.clientX - dragState.sx) / viewport.zoom;
      viewport.y = dragState.vy - (e.clientY - dragState.sy) / viewport.zoom;
      draw();
    } else if (dragState.type.startsWith('bone-')) {
      const { bone, origPose } = dragState;
      const changes = {};
      if (dragState.type === 'bone-ik') {
        const solved = solveIKPose(project.bones, dragState.pose, dragState.ik, w.x, w.y);
        for (const [id, rotation] of Object.entries(solved || {})) {
          changes[id] = { x: dragState.pose[id]?.x || 0, y: dragState.pose[id]?.y || 0, rotation };
        }
      } else if (dragState.type === 'bone-move') {
        changes[bone.id] = { ...origPose, x: origPose.x + w.x - dragState.start.x, y: origPose.y + w.y - dragState.start.y };
      } else {
        const a = Math.atan2(w.y - dragState.wb.startY, w.x - dragState.wb.startX);
        const turn = Math.atan2(Math.sin(a - dragState.startAngle), Math.cos(a - dragState.startAngle));
        changes[bone.id] = { ...origPose, rotation: origPose.rotation + turn };
      }
      if (autoKey) {
        for (const [id, val] of Object.entries(changes)) upsertBoneKey(id, currentFrame, val);
      } else {
        preview = { ...dragState.pose, ...changes };
        draw();
      }
    } else if (dragState.type === 'mesh-vert') {
      const p = dragState.part;
      const dx = (w.x - dragState.startW.x) / (p.scaleX || 1);
      const dy = (w.y - dragState.startW.y) / (p.scaleY || 1);
      if (!anim.meshTracks) anim.meshTracks = {};
      if (!anim.meshTracks[p.id]) anim.meshTracks[p.id] = [];
      let k = anim.meshTracks[p.id].find((x) => x.frame === currentFrame);
      if (!k) {
        k = {
          frame: currentFrame,
          offsets: p.mesh.vertices.map((_, idx) => dragState.origOffsets[idx] ? { ...dragState.origOffsets[idx] } : { dx: 0, dy: 0 }),
          interpolation: 'linear'
        };
        anim.meshTracks[p.id].push(k);
        anim.meshTracks[p.id].sort((a, b) => a.frame - b.frame);
      }
      const base = dragState.origOffsets[dragState.vertIdx] || { dx: 0, dy: 0 };
      k.offsets[dragState.vertIdx] = { dx: base.dx + dx, dy: base.dy + dy };
      scheduleSave();
      draw();
    }
  });

  const end = (e) => {
    touches.delete(e.pointerId);
    if (touches.size < 2) pinch = null;
    if (!dragState) return;
    dragState = null;
    renderTimeline();
  };
  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);
}

function draw() {
  if (!ctx || !project) return;
  ctx.clearRect(0, 0, stageW, stageH);
  const anim = getAnim();
  const rest = computeWorldBones(project.bones);

  ctx.save();
  viewport.apply(ctx, stageW, stageH);

  // قشر البصل الملوّن للأنمي (الإطار السابق أحمر، التالي أزرق)
  if (onionSkin && anim) {
    const prevF = currentFrame - frameStep;
    if (prevF >= 0) {
      const prev = evaluateAnimationPose(anim, prevF);
      const pb = computeWorldBones(project.bones, prev.pose, project.ikConstraints);
      renderCharacter(ctx, project, { restWorldBones: rest, poseWorldBones: pb, meshOffsetsMap: prev.meshOffsets, alpha: 0.35, tint: '#dc2626' });
    }
    const nextF = currentFrame + frameStep;
    if (nextF < anim.durationFrames) {
      const next = evaluateAnimationPose(anim, nextF);
      const nb = computeWorldBones(project.bones, next.pose, project.ikConstraints);
      renderCharacter(ctx, project, { restWorldBones: rest, poseWorldBones: nb, meshOffsetsMap: next.meshOffsets, alpha: 0.3, tint: '#2563eb' });
    }
  }

  const cur = evaluateAnimationPose(anim, currentFrame);
  const active = computeWorldBones(project.bones, preview || cur.pose);
  renderCharacter(ctx, project, { restWorldBones: rest, poseWorldBones: active, meshOffsetsMap: cur.meshOffsets });

  if (mode === 'bone') {
    drawBonesOverlay(ctx, project.bones, active, selectedBoneId, viewport.zoom);
  } else {
    for (const p of project.parts) {
      if (!p.mesh) continue;
      const deformed = skinPartVertices(p, rest, active, cur.meshOffsets[p.id]);
      for (const v of deformed) {
        ctx.beginPath();
        ctx.arc(v.x, v.y, 4 / viewport.zoom, 0, Math.PI * 2);
        ctx.fillStyle = '#2563eb';
        ctx.fill();
      }
    }
  }

  ctx.restore();
  updatePlayhead();
}

boot();
