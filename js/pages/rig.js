import { icon } from '../icons.js';
import { createBone, createIKConstraint } from '../model.js';
import { getActiveProject, HistoryManager, saveProject } from '../db.js';
import { DEG2RAD, dist, RAD2DEG, worldToLocal } from '../math.js';
import { computeWorldBones, drawBonesOverlay, renderCharacter, preloadImages, autoBind, pickBone, solveIKPose, fitView } from '../rig-engine.js';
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
let project = null;
let mode = 'add'; // add | edit | test
let selectedBoneId = null;
let testPose = {}; // { [boneId]: { rotation: deltaRad } }
let viewport = new Viewport();
let history = new HistoryManager(40);
let canvas = null;
let ctx = null;
let stageW = 300;
let stageH = 300;
let pointers = new Map();
let pinchState = null;
let dragState = null;
let draftBone = null;
let saveTimer = null;

async function boot() {
  await initShell({
    activePage: 'rig',
    title: 'العظام',
    headerEndHtml: `
      <button type="button" class="btn btn-icon btn-ghost" id="btn-undo" title="تراجع" aria-label="تراجع" disabled>${icon('undo', 18)}</button>
      <button type="button" class="btn btn-icon btn-ghost" id="btn-redo" title="إعادة" aria-label="إعادة" disabled>${icon('redo', 18)}</button>
    `
  });

  project = await getActiveProject();
  if (!project) {
    renderNoProjectState(main);
    return;
  }
  setHeaderSubtitle(project.name);

  history.onChange = (canU, canR) => {
    document.getElementById('btn-undo').disabled = !canU;
    document.getElementById('btn-redo').disabled = !canR;
  };
  document.getElementById('btn-undo')?.addEventListener('click', doUndo);
  document.getElementById('btn-redo')?.addEventListener('click', doRedo);

  await preloadImages(project);
  buildUI();
  fitView(viewport, project, stageW, stageH);
  bindCanvasEvents();
  if (project.bones.length > 0) selectedBoneId = project.bones[0].id;
  renderDock();
  draw();
}

function buildUI() {
  main.innerHTML = `
    <div class="toolbar" id="rig-toolbar">
      <button type="button" class="btn btn-sm btn-active" data-mode="add">${icon('plus', 16)} إضافة عظمة</button>
      <button type="button" class="btn btn-sm" data-mode="edit">${icon('edit', 16)} تعديل</button>
      <button type="button" class="btn btn-sm" data-mode="test">${icon('rotate', 16)} اختبار</button>
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-sm" id="btn-reset-pose">إعادة الوضع</button>
      <button type="button" class="btn btn-icon" id="btn-fit" title="ملاءمة اللوحة" aria-label="ملاءمة">${icon('fit', 18)}</button>
    </div>

    <div class="workspace workspace-split" style="flex:1;min-height:0">
      <div class="canvas-stage checker" id="canvas-stage">
        <canvas id="stage-canvas"></canvas>
        <div class="canvas-badge" id="tool-hint">اسحب على اللوحة لإنشاء عظمة جديدة</div>
      </div>

      <aside class="dock" id="rig-dock"></aside>
    </div>
  `;

  canvas = document.getElementById('stage-canvas');
  ctx = canvas.getContext('2d');
  fitCanvasToStage(canvas, (w, h) => {
    stageW = w;
    stageH = h;
    draw();
  });

  const hints = {
    add: 'اسحب على اللوحة لإنشاء عظمة (ابن للمحددة إن وجدت)',
    edit: 'اختر عظمة واسحب رأسها أو نهايتها لتعديلها',
    test: 'اسحب العظمة لتدويرها أو اسحب هدف IK لاختبار الحركة'
  };

  document.querySelectorAll('#rig-toolbar [data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      mode = btn.dataset.mode;
      document.querySelectorAll('#rig-toolbar [data-mode]').forEach((b) => b.classList.remove('btn-active'));
      btn.classList.add('btn-active');
      document.getElementById('tool-hint').textContent = hints[mode];
      draw();
    });
  });

  document.getElementById('btn-reset-pose').addEventListener('click', () => {
    testPose = {};
    draw();
  });

  document.getElementById('btn-fit').addEventListener('click', () => {
    fitView(viewport, project, stageW, stageH);
    draw();
  });
}

function snapshot() {
  return { bones: project.bones, parts: project.parts, ikConstraints: project.ikConstraints };
}

function pushHistory() {
  history.push(snapshot());
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveProject(project), 300);
}

function doUndo() {
  const prev = history.undo(snapshot());
  if (!prev) return;
  project.bones = prev.bones;
  project.parts = prev.parts;
  project.ikConstraints = prev.ikConstraints;
  if (!project.bones.some((b) => b.id === selectedBoneId)) selectedBoneId = project.bones[0]?.id || null;
  renderDock();
  scheduleSave();
  draw();
}

function doRedo() {
  const next = history.redo(snapshot());
  if (!next) return;
  project.bones = next.bones;
  project.parts = next.parts;
  project.ikConstraints = next.ikConstraints;
  if (!project.bones.some((b) => b.id === selectedBoneId)) selectedBoneId = project.bones[0]?.id || null;
  renderDock();
  scheduleSave();
  draw();
}

function buildTreeRows(parentId = null, depth = 0) {
  const children = project.bones.filter((b) => (b.parentId || null) === parentId);
  let rows = [];
  for (const b of children) {
    rows.push({ bone: b, depth });
    rows = rows.concat(buildTreeRows(b.id, depth + 1));
  }
  return rows;
}

function renderDock() {
  const dock = document.getElementById('rig-dock');
  if (!dock) return;

  const tree = buildTreeRows(null, 0);
  const sel = project.bones.find((b) => b.id === selectedBoneId) || null;
  const boneOptions = (excludeId = null) =>
    `<option value="">— بدون أب (جذر) —</option>` +
    project.bones
      .filter((b) => b.id !== excludeId)
      .map((b) => `<option value="${escapeHtml(b.id)}" ${sel && sel.parentId === b.id ? 'selected' : ''}>${escapeHtml(b.name)}</option>`)
      .join('');

  dock.innerHTML = `
    <div class="stack">
      <div>
        <div class="panel-header" style="margin-bottom:6px">
          <h2 class="panel-title">شجرة العظام (${project.bones.length})</h2>
          ${sel ? `<button type="button" class="btn btn-sm btn-danger" id="btn-del-bone">${icon('trash', 16)} حذف</button>` : ''}
        </div>
        ${tree.length === 0
          ? `<div class="notice">لا توجد عظام بعد. اسحب على اللوحة لإضافة أول عظمة.</div>`
          : `<div class="list" id="bone-tree">
              ${tree.map(({ bone, depth }) => `
                <div class="list-item ${bone.id === selectedBoneId ? 'selected' : ''}" data-id="${escapeHtml(bone.id)}" style="padding-right:${8 + depth * 18}px">
                  ${icon('bone', 16)}
                  <div class="item-title">${escapeHtml(bone.name)}</div>
                  <button type="button" class="btn btn-icon btn-ghost" data-action="rename" title="تسمية">${icon('edit', 14)}</button>
                </div>
              `).join('')}
            </div>`
        }
      </div>

      ${sel ? `
        <div class="divider"></div>
        <div class="stack">
          <strong class="text-sm">خصائص العظمة: ${escapeHtml(sel.name)}</strong>
          <div class="field">
            <label for="sel-parent">العظمة الأب</label>
            <select id="sel-parent" class="select">${boneOptions(sel.id)}</select>
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="inp-min-a">أدنى زاوية (°)</label>
              <input id="inp-min-a" class="input tabular" type="number" placeholder="بلا حد" value="${sel.minAngle ?? ''}">
            </div>
            <div class="field">
              <label for="inp-max-a">أقصى زاوية (°)</label>
              <input id="inp-max-a" class="input tabular" type="number" placeholder="بلا حد" value="${sel.maxAngle ?? ''}">
            </div>
          </div>
          <div class="field">
            <label>ربط الأجزاء بهذه العظمة</label>
            <div class="list">
              ${project.parts.length === 0
                ? `<div class="text-xs text-muted">لا توجد أجزاء في المشروع.</div>`
                : project.parts.map((p) => `
                  <label class="checkbox-row" style="padding:0 6px;border:1px solid var(--border);border-radius:4px">
                    <input type="checkbox" class="chk-part-bind" data-part-id="${escapeHtml(p.id)}" ${p.boneId === sel.id ? 'checked' : ''}>
                    <span class="text-sm">${escapeHtml(p.name)}</span>
                  </label>
                `).join('')
              }
            </div>
          </div>
          ${sel.parentId ? `
            <button type="button" class="btn btn-sm" id="btn-add-ik">${icon('target', 16)} إنشاء قيد IK مع الأب</button>
          ` : ''}
        </div>
      ` : ''}

      <div class="divider"></div>
      <div>
        <h2 class="panel-title" style="margin-bottom:6px">قيود الحركية العكسية (IK)</h2>
        ${project.ikConstraints.length === 0
          ? `<div class="text-xs text-muted">اختر عظمة لها أب واضغط «إنشاء قيد IK مع الأب».</div>`
          : `<div class="list" id="ik-list">
              ${project.ikConstraints.map((ik) => `
                <div class="list-item" data-id="${escapeHtml(ik.id)}">
                  <div class="item-title text-sm">${escapeHtml(ik.name)}</div>
                  <button type="button" class="btn btn-sm" data-action="flip">${ik.bendDir >= 0 ? 'ثني +' : 'ثني -'}</button>
                  <button type="button" class="btn btn-icon btn-ghost" data-action="toggle" title="تفعيل/تعطيل">${icon(ik.enabled ? 'eye' : 'eyeOff', 16)}</button>
                  <button type="button" class="btn btn-icon btn-ghost" data-action="del" style="color:var(--danger)">${icon('trash', 16)}</button>
                </div>
              `).join('')}
            </div>`
        }
      </div>
    </div>
  `;

  dock.querySelectorAll('#bone-tree .list-item').forEach((row) => {
    const id = row.dataset.id;
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      selectedBoneId = id;
      renderDock();
      draw();
    });
    row.querySelector('[data-action="rename"]')?.addEventListener('click', async () => {
      const b = project.bones.find((x) => x.id === id);
      if (!b) return;
      const next = await promptDialog({ title: 'اسم العظمة', label: 'الاسم', value: b.name });
      if (!next) return;
      pushHistory();
      b.name = next;
      renderDock();
      scheduleSave();
    });
  });

  dock.querySelector('#btn-del-bone')?.addEventListener('click', async () => {
    if (!sel) return;
    const ok = await confirmDialog({
      title: 'حذف العظمة',
      message: `هل تريد حذف "${sel.name}"؟`,
      confirmText: 'حذف',
      danger: true
    });
    if (!ok) return;
    pushHistory();
    project.bones.forEach((b) => { if (b.parentId === sel.id) b.parentId = sel.parentId; });
    project.parts.forEach((p) => { if (p.boneId === sel.id) p.boneId = null; });
    project.ikConstraints = project.ikConstraints.filter((ik) => ik.boneAId !== sel.id && ik.boneBId !== sel.id);
    project.bones = project.bones.filter((b) => b.id !== sel.id);
    selectedBoneId = project.bones[0]?.id || null;
    renderDock();
    scheduleSave();
    draw();
  });

  dock.querySelector('#sel-parent')?.addEventListener('change', (e) => {
    if (!sel) return;
    const newParentId = e.target.value || null;
    pushHistory();
    const rest = computeWorldBones(project.bones);
    const curW = rest.get(sel.id);
    sel.parentId = newParentId;
    if (curW) {
      if (newParentId && rest.has(newParentId)) {
        const pw = rest.get(newParentId);
        const loc = worldToLocal({ x: pw.startX, y: pw.startY }, pw.worldAngle, curW.startX, curW.startY);
        sel.x = loc.x;
        sel.y = loc.y;
        sel.rotation = curW.worldAngle - pw.worldAngle;
      } else {
        sel.x = curW.startX;
        sel.y = curW.startY;
        sel.rotation = curW.worldAngle;
      }
    }
    renderDock();
    scheduleSave();
    draw();
  });

  dock.querySelector('#inp-min-a')?.addEventListener('change', (e) => {
    if (!sel) return;
    pushHistory();
    sel.minAngle = e.target.value === '' ? null : Number(e.target.value);
    scheduleSave();
    draw();
  });

  dock.querySelector('#inp-max-a')?.addEventListener('change', (e) => {
    if (!sel) return;
    pushHistory();
    sel.maxAngle = e.target.value === '' ? null : Number(e.target.value);
    scheduleSave();
    draw();
  });

  dock.querySelectorAll('.chk-part-bind').forEach((chk) => {
    chk.addEventListener('change', () => {
      if (!sel) return;
      const p = project.parts.find((x) => x.id === chk.dataset.partId);
      if (!p) return;
      pushHistory();
      p.boneId = chk.checked ? sel.id : null;
      p.autoBound = false;
      p.weights = [];
      scheduleSave();
    });
  });

  dock.querySelector('#btn-add-ik')?.addEventListener('click', () => {
    if (!sel || !sel.parentId) return;
    const wb = computeWorldBones(project.bones).get(sel.id);
    const parent = project.bones.find((b) => b.id === sel.parentId);
    if (!wb || !parent) return;
    pushHistory();
    const ik = createIKConstraint({
      name: `IK: ${parent.name} → ${sel.name}`,
      boneAId: parent.id,
      boneBId: sel.id,
      targetX: wb.endX,
      targetY: wb.endY,
      bendDir: 1
    });
    project.ikConstraints.push(ik);
    renderDock();
    scheduleSave();
    draw();
    toast('تم إنشاء قيد IK — بدّل إلى وضع «اختبار» لسحب الهدف');
  });

  dock.querySelectorAll('#ik-list .list-item').forEach((row) => {
    const id = row.dataset.id;
    const ik = project.ikConstraints.find((x) => x.id === id);
    if (!ik) return;
    row.querySelector('[data-action="flip"]')?.addEventListener('click', () => {
      pushHistory();
      ik.bendDir = ik.bendDir >= 0 ? -1 : 1;
      renderDock();
      scheduleSave();
      draw();
    });
    row.querySelector('[data-action="toggle"]')?.addEventListener('click', () => {
      pushHistory();
      ik.enabled = !ik.enabled;
      renderDock();
      scheduleSave();
      draw();
    });
    row.querySelector('[data-action="del"]')?.addEventListener('click', () => {
      pushHistory();
      project.ikConstraints = project.ikConstraints.filter((x) => x.id !== id);
      renderDock();
      scheduleSave();
      draw();
    });
  });
}

function findNearestBone(wx, wy, worldBones) {
  let best = null;
  let bestDist = 24 / viewport.zoom;
  for (const b of project.bones) {
    const wb = worldBones.get(b.id);
    if (!wb) continue;
    const dStart = dist(wx, wy, wb.startX, wb.startY);
    const dEnd = dist(wx, wy, wb.endX, wb.endY);
    const minD = Math.min(dStart, dEnd);
    if (minD < bestDist) {
      bestDist = minD;
      best = { bone: b, wb, part: dStart <= dEnd ? 'start' : 'end' };
    }
  }
  return best;
}

function findNearestIK(wx, wy) {
  let best = null;
  let bestDist = 24 / viewport.zoom;
  for (const ik of project.ikConstraints) {
    if (!ik.enabled) continue;
    const d = dist(wx, wy, ik.targetX, ik.targetY);
    if (d < bestDist) {
      bestDist = d;
      best = ik;
    }
  }
  return best;
}

function bindCanvasEvents() {
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    pointers.set(e.pointerId, { x: sx, y: sy });

    if (pointers.size === 2) {
      const pts = Array.from(pointers.values());
      pinchState = {
        dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
        zoom: viewport.zoom
      };
      dragState = null;
      draftBone = null;
      draw();
      return;
    }

    const w = viewport.screenToWorld(sx, sy, stageW, stageH);
    const activeWorld = computeWorldBones(project.bones, mode === 'test' ? testPose : null, mode === 'test' ? project.ikConstraints : []);

    if (mode === 'add') {
      let start = w;
      let parentId = selectedBoneId;
      let near = 22 / viewport.zoom;
      for (const [id, wb] of activeWorld) {
        const d = dist(w.x, w.y, wb.endX, wb.endY);
        if (d < near) { near = d; start = { x: wb.endX, y: wb.endY }; parentId = id; }
      }
      draftBone = { startX: start.x, startY: start.y, endX: w.x, endY: w.y, parentId };
      draw();
      return;
    }

    if (mode === 'test') {
      const hit = pickBone(project.bones, activeWorld, w.x, w.y, 28 / viewport.zoom);
      if (hit) {
        selectedBoneId = hit.bone.id;
        const ik = project.ikConstraints.find((k) => k.enabled && k.boneBId === hit.bone.id);
        const nearTip = dist(w.x, w.y, hit.wb.endX, hit.wb.endY) < 26 / viewport.zoom;
        const orig = testPose[hit.bone.id] || {};
        if (hit.atRoot) {
          dragState = { type: 'test-move', bone: hit.bone, start: w, ox: orig.x || 0, oy: orig.y || 0, orig };
        } else if (ik && nearTip) {
          dragState = { type: 'ik', ik };
        } else {
          dragState = {
            type: 'test-rot',
            bone: hit.bone,
            wb: hit.wb,
            startAngle: Math.atan2(w.y - hit.wb.startY, w.x - hit.wb.startX),
            origDelta: orig.rotation || 0
          };
        }
        renderDock();
        return;
      }
    }

    if (mode === 'edit') {
      const hit = findNearestBone(w.x, w.y, activeWorld);
      if (hit) {
        selectedBoneId = hit.bone.id;
        renderDock();
        pushHistory();
        dragState = { type: hit.part === 'start' ? 'edit-start' : 'edit-end', bone: hit.bone, wb: hit.wb };
        draw();
        return;
      }
    }

    dragState = { type: 'pan', startSX: sx, startSY: sy, origVX: viewport.x, origVY: viewport.y };
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!pointers.has(e.pointerId)) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    pointers.set(e.pointerId, { x: sx, y: sy });

    if (pointers.size === 2 && pinchState) {
      const pts = Array.from(pointers.values());
      const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      viewport.zoom = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, pinchState.zoom * (d / Math.max(10, pinchState.dist))));
      draw();
      return;
    }

    const w = viewport.screenToWorld(sx, sy, stageW, stageH);

    if (mode === 'add' && draftBone) {
      draftBone.endX = w.x;
      draftBone.endY = w.y;
      draw();
      return;
    }

    if (!dragState) return;
    if (dragState.type === 'pan') {
      viewport.x = dragState.origVX - (sx - dragState.startSX) / viewport.zoom;
      viewport.y = dragState.origVY - (sy - dragState.startSY) / viewport.zoom;
    } else if (dragState.type === 'ik') {
      const solved = solveIKPose(project.bones, testPose, dragState.ik, w.x, w.y);
      for (const [id, rotation] of Object.entries(solved || {})) testPose[id] = { ...testPose[id], rotation };
    } else if (dragState.type === 'test-move') {
      testPose[dragState.bone.id] = { ...dragState.orig, x: dragState.ox + w.x - dragState.start.x, y: dragState.oy + w.y - dragState.start.y };
    } else if (dragState.type === 'test-rot') {
      const a = Math.atan2(w.y - dragState.wb.startY, w.x - dragState.wb.startX);
      testPose[dragState.bone.id] = { ...testPose[dragState.bone.id], rotation: dragState.origDelta + (a - dragState.startAngle) };
    } else if (dragState.type === 'edit-start') {
      const rest = computeWorldBones(project.bones);
      const b = dragState.bone;
      if (b.parentId && rest.has(b.parentId)) {
        const pw = rest.get(b.parentId);
        const loc = worldToLocal({ x: pw.startX, y: pw.startY }, pw.worldAngle, w.x, w.y);
        b.x = loc.x; b.y = loc.y;
      } else {
        b.x = w.x; b.y = w.y;
      }
    } else if (dragState.type === 'edit-end') {
      const rest = computeWorldBones(project.bones);
      const b = dragState.bone;
      const wb = rest.get(b.id);
      const parentAngle = b.parentId && rest.has(b.parentId) ? rest.get(b.parentId).worldAngle : 0;
      const worldAngle = Math.atan2(w.y - wb.startY, w.x - wb.startX);
      b.rotation = worldAngle - parentAngle;
      b.length = Math.max(12, Math.hypot(w.x - wb.startX, w.y - wb.startY));
    }
    draw();
  });

  const endPointer = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchState = null;

    if (mode === 'add' && draftBone) {
      const len = Math.hypot(draftBone.endX - draftBone.startX, draftBone.endY - draftBone.startY);
      if (len >= 12) {
        pushHistory();
        const worldAngle = Math.atan2(draftBone.endY - draftBone.startY, draftBone.endX - draftBone.startX);
        const rest = computeWorldBones(project.bones);
        const parentId = draftBone.parentId && rest.has(draftBone.parentId) ? draftBone.parentId : null;
        let lx = draftBone.startX;
        let ly = draftBone.startY;
        let lrot = worldAngle;
        if (parentId) {
          const pw = rest.get(parentId);
          const loc = worldToLocal({ x: pw.startX, y: pw.startY }, pw.worldAngle, draftBone.startX, draftBone.startY);
          lx = loc.x; ly = loc.y;
          lrot = worldAngle - pw.worldAngle;
        }
        const bone = createBone({
          name: `عظمة ${project.bones.length + 1}`,
          parentId,
          x: lx,
          y: ly,
          rotation: lrot,
          length: len
        });
        project.bones.push(bone);
        selectedBoneId = bone.id;
        renderDock();
        autoBind(project).then(() => { renderDock(); draw(); scheduleSave(); });
      }
      draftBone = null;
      draw();
    }

    if (dragState && (dragState.type === 'edit-start' || dragState.type === 'edit-end')) {
      autoBind(project).then(() => { renderDock(); draw(); scheduleSave(); });
    }
    dragState = null;
  };

  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    viewport.zoom = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, viewport.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    draw();
  }, { passive: false });
}

function draw() {
  if (!ctx || !project) return;
  ctx.clearRect(0, 0, stageW, stageH);

  ctx.save();
  viewport.apply(ctx, stageW, stageH);

  // محاور الأصل
  ctx.strokeStyle = 'rgba(0,0,0,0.1)';
  ctx.lineWidth = 1 / viewport.zoom;
  ctx.beginPath();
  ctx.moveTo(-2000, 0); ctx.lineTo(2000, 0);
  ctx.moveTo(0, -2000); ctx.lineTo(0, 2000);
  ctx.stroke();

  const rest = computeWorldBones(project.bones);
  const pose = computeWorldBones(project.bones, mode === 'test' ? testPose : null, mode === 'test' ? project.ikConstraints : []);

  renderCharacter(ctx, project, { restWorldBones: rest, poseWorldBones: pose });
  drawBonesOverlay(ctx, project.bones, pose, selectedBoneId, viewport.zoom);

  // رسم أهداف IK
  for (const ik of project.ikConstraints) {
    if (!ik.enabled) continue;
    const r = 8 / viewport.zoom;
    ctx.save();
    ctx.strokeStyle = '#dc2626';
    ctx.fillStyle = 'rgba(220,38,38,0.15)';
    ctx.lineWidth = 2 / viewport.zoom;
    ctx.beginPath();
    const tip = pose.get(ik.boneBId);
    if (tip) ctx.arc(tip.endX, tip.endY, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // رسم عظمة قيد السحب
  if (draftBone) {
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2.5 / viewport.zoom;
    ctx.beginPath();
    ctx.moveTo(draftBone.startX, draftBone.startY);
    ctx.lineTo(draftBone.endX, draftBone.endY);
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

boot();
