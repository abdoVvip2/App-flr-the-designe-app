import { icon } from '../icons.js';
import { createPart } from '../model.js';
import { getActiveProject, HistoryManager, saveProject } from '../db.js';
import { loadImage, renderCharacter, preloadImages, getImage } from '../rig-engine.js';
import {
  confirmDialog,
  escapeHtml,
  fitCanvasToStage,
  generateProjectThumbnail,
  initShell,
  promptDialog,
  renderNoProjectState,
  setHeaderSubtitle,
  toast,
  Viewport
} from '../ui.js';

const main = document.getElementById('main-content');
let project = null;
let selectedPartId = null;
let tool = 'move'; // move | rotate | scale | pivot | crop | pan
let viewport = new Viewport();
let history = new HistoryManager(40);
let canvas = null;
let ctx = null;
let stageW = 300;
let stageH = 300;
let resizer = null;

// حالة السحب والتكبير باللمس
const pointers = new Map();
let dragState = null;
let pinchState = null;
let lassoPoints = []; // نقاط التحديد الحر بالإصبع (في العالم)
let saveTimer = null;

async function boot() {
  await initShell({
    activePage: 'parts',
    title: 'الأجزاء',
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
    const bu = document.getElementById('btn-undo');
    const br = document.getElementById('btn-redo');
    if (bu) bu.disabled = !canU;
    if (br) br.disabled = !canR;
  };

  document.getElementById('btn-undo')?.addEventListener('click', doUndo);
  document.getElementById('btn-redo')?.addEventListener('click', doRedo);

  buildUI();
  bindCanvasEvents();
  if (project.parts.length > 0) selectedPartId = project.parts[project.parts.length - 1].id;
  renderPartsList();
  updateInspector();
  draw();
}

function buildUI() {
  main.innerHTML = `
    <div class="toolbar" id="parts-toolbar">
      <label class="btn btn-primary btn-sm" for="file-import-png" style="cursor:pointer">
        ${icon('upload', 18)} استيراد PNG
      </label>
      <input type="file" id="file-import-png" accept="image/png,image/*" multiple class="hidden">
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-icon btn-active" data-tool="move" title="تحريك" aria-label="تحريك">${icon('move', 18)}</button>
      <button type="button" class="btn btn-icon" data-tool="rotate" title="تدوير" aria-label="تدوير">${icon('rotate', 18)}</button>
      <button type="button" class="btn btn-icon" data-tool="scale" title="تكبير/تصغير" aria-label="تكبير">${icon('scale', 18)}</button>
      <button type="button" class="btn btn-icon" data-tool="pivot" title="نقطة الارتكاز" aria-label="نقطة الارتكاز">${icon('pivot', 18)}</button>
      <button type="button" class="btn btn-icon" data-tool="crop" title="قص حر بالإصبع" aria-label="قص حر">${icon('scissors', 18)}</button>
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-icon" id="btn-fit" title="ملاءمة اللوحة" aria-label="ملاءمة اللوحة">${icon('fit', 18)}</button>
    </div>

    <div class="workspace workspace-split" style="flex:1;min-height:0">
      <div class="canvas-stage checker" id="canvas-stage">
        <canvas id="stage-canvas"></canvas>
        <div class="canvas-badge" id="tool-hint">اسحب لتحريك الجزء · إصبعان للتكبير</div>
      </div>

      <aside class="dock" id="parts-dock">
        <div class="panel-header">
          <h2 class="panel-title">الطبقات والأجزاء (${project.parts.length})</h2>
        </div>
        <div class="list" id="parts-list"></div>
        <div class="divider" style="margin:10px 0"></div>
        <div id="part-inspector"></div>
      </aside>
    </div>
  `;

  canvas = document.getElementById('stage-canvas');
  ctx = canvas.getContext('2d');
  resizer = fitCanvasToStage(canvas, (w, h) => {
    stageW = w;
    stageH = h;
    draw();
  });

  document.getElementById('file-import-png').addEventListener('change', handleImportFiles);
  document.getElementById('btn-fit').addEventListener('click', () => {
    viewport.reset(0, 0, 1);
    draw();
  });

  const hints = {
    move: 'اسحب لتحريك الجزء · إصبعان للتكبير',
    rotate: 'اسحب حول الجزء لتدويره',
    scale: 'اسحب لتكبير/تصغير الجزء',
    pivot: 'انقر لتحديد نقطة ارتكاز الجزء المحدد',
    crop: 'ارسم بإصبعك حول المنطقة المراد قصها كجزء مستقل'
  };

  document.querySelectorAll('#parts-toolbar [data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tool = btn.dataset.tool;
      lassoPoints = [];
      document.querySelectorAll('#parts-toolbar [data-tool]').forEach((b) => b.classList.remove('btn-active'));
      btn.classList.add('btn-active');
      document.getElementById('tool-hint').textContent = hints[tool] || '';
      draw();
    });
  });
}

function getSelectedPart() {
  return project.parts.find((p) => p.id === selectedPartId) || null;
}

function pushHistory() {
  history.push(project.parts);
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    project.thumbnail = await generateProjectThumbnail(project, async (c, p) => { await preloadImages(p); renderCharacter(c, p); });
    await saveProject(project);
  }, 350);
}

async function doUndo() {
  const prev = history.undo(project.parts);
  if (!prev) return;
  project.parts = prev;
  if (!getSelectedPart()) selectedPartId = project.parts[0]?.id || null;
  renderPartsList();
  updateInspector();
  scheduleSave();
  draw();
}

async function doRedo() {
  const next = history.redo(project.parts);
  if (!next) return;
  project.parts = next;
  if (!getSelectedPart()) selectedPartId = project.parts[0]?.id || null;
  renderPartsList();
  updateInspector();
  scheduleSave();
  draw();
}

async function handleImportFiles(e) {
  const files = Array.from(e.target.files || []);
  e.target.value = '';
  if (files.length === 0) return;

  pushHistory();
  let maxZ = project.parts.reduce((m, p) => Math.max(m, p.zIndex || 0), -1);

  for (const file of files) {
    const dataUrl = await readFileAsDataUrl(file);
    const img = await loadImage(dataUrl);
    if (!img) continue;
    const baseName = file.name.replace(/\.[^.]+$/, '') || 'جزء';
    const maxDim = 420;
    let w = img.naturalWidth || 200;
    let h = img.naturalHeight || 200;
    if (Math.max(w, h) > maxDim) {
      const ratio = maxDim / Math.max(w, h);
      w = Math.round(w * ratio);
      h = Math.round(h * ratio);
    }
    const part = createPart({
      name: baseName,
      imageData: dataUrl,
      width: w,
      height: h,
      zIndex: ++maxZ
    });
    project.parts.push(part);
    selectedPartId = part.id;
  }

  renderPartsList();
  updateInspector();
  scheduleSave();
  draw();
  toast(`تم استيراد ${files.length} صورة`);
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

function renderPartsList() {
  const listEl = document.getElementById('parts-list');
  const titleEl = document.querySelector('#parts-dock .panel-title');
  if (!listEl) return;
  if (titleEl) titleEl.textContent = `الطبقات والأجزاء (${project.parts.length})`;

  if (project.parts.length === 0) {
    listEl.innerHTML = `<div class="notice">لا توجد أجزاء بعد. اضغط «استيراد PNG» لإضافة صور الشخصية.</div>`;
    return;
  }

  // عرض الطبقات من الأعلى إلى الأسفل
  const sorted = [...project.parts].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));

  listEl.innerHTML = sorted.map((p) => `
    <div class="list-item ${p.id === selectedPartId ? 'selected' : ''}" data-id="${escapeHtml(p.id)}" draggable="true">
      <div class="drag-handle" title="اسحب لترتيب الطبقة">${icon('grip', 16)}</div>
      <img class="part-thumb" src="${p.imageData}" alt="${escapeHtml(p.name)}">
      <div class="item-title">${escapeHtml(p.name)}</div>
      <button type="button" class="btn btn-icon btn-ghost" data-action="vis" title="إظهار/إخفاء">${icon(p.visible !== false ? 'eye' : 'eyeOff', 16)}</button>
      <button type="button" class="btn btn-icon btn-ghost" data-action="rename" title="إعادة تسمية">${icon('edit', 16)}</button>
      <button type="button" class="btn btn-icon btn-ghost" data-action="del" title="حذف" style="color:var(--danger)">${icon('trash', 16)}</button>
    </div>
  `).join('');

  let dragSrcId = null;

  listEl.querySelectorAll('.list-item').forEach((row) => {
    const id = row.dataset.id;

    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      selectedPartId = id;
      renderPartsList();
      updateInspector();
      draw();
    });

    row.querySelector('[data-action="vis"]')?.addEventListener('click', () => {
      const p = project.parts.find((x) => x.id === id);
      if (!p) return;
      pushHistory();
      p.visible = p.visible === false ? true : false;
      renderPartsList();
      scheduleSave();
      draw();
    });

    row.querySelector('[data-action="rename"]')?.addEventListener('click', async () => {
      const p = project.parts.find((x) => x.id === id);
      if (!p) return;
      const next = await promptDialog({ title: 'تسمية الجزء', label: 'الاسم', value: p.name });
      if (!next) return;
      pushHistory();
      p.name = next;
      renderPartsList();
      updateInspector();
      scheduleSave();
    });

    row.querySelector('[data-action="del"]')?.addEventListener('click', async () => {
      const p = project.parts.find((x) => x.id === id);
      if (!p) return;
      const ok = await confirmDialog({
        title: 'حذف الجزء',
        message: `هل تريد حذف "${p.name}"؟`,
        confirmText: 'حذف',
        danger: true
      });
      if (!ok) return;
      pushHistory();
      project.parts = project.parts.filter((x) => x.id !== id);
      if (selectedPartId === id) selectedPartId = project.parts[0]?.id || null;
      renderPartsList();
      updateInspector();
      scheduleSave();
      draw();
    });

    // سحب لترتيب الطبقات (فأرة)
    row.addEventListener('dragstart', () => {
      dragSrcId = id;
      row.classList.add('dragging');
    });
    row.addEventListener('dragend', () => row.classList.remove('dragging'));
    row.addEventListener('dragover', (e) => e.preventDefault());
    row.addEventListener('drop', (e) => {
      e.preventDefault();
      if (!dragSrcId || dragSrcId === id) return;
      reorderParts(dragSrcId, id);
    });

    // سحب لترتيب الطبقات (لمس الهاتف)
    const handle = row.querySelector('.drag-handle');
    handle?.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      const onMove = (ev) => {
        const el = document.elementFromPoint(ev.clientX, ev.clientY);
        const targetRow = el?.closest('.list-item');
        if (targetRow && targetRow.dataset.id !== id) {
          reorderParts(id, targetRow.dataset.id);
        }
      };
      const onUp = () => {
        handle.removeEventListener('pointermove', onMove);
        handle.removeEventListener('pointerup', onUp);
        handle.removeEventListener('pointercancel', onUp);
      };
      handle.addEventListener('pointermove', onMove);
      handle.addEventListener('pointerup', onUp);
      handle.addEventListener('pointercancel', onUp);
    });
  });
}

function reorderParts(srcId, targetId) {
  const ordered = [...project.parts].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
  const from = ordered.findIndex((p) => p.id === srcId);
  const to = ordered.findIndex((p) => p.id === targetId);
  if (from === -1 || to === -1 || from === to) return;
  pushHistory();
  const [moved] = ordered.splice(from, 1);
  ordered.splice(to, 0, moved);
  const total = ordered.length;
  ordered.forEach((p, idx) => {
    p.zIndex = total - 1 - idx;
  });
  renderPartsList();
  scheduleSave();
  draw();
}

function updateInspector() {
  const el = document.getElementById('part-inspector');
  if (!el) return;
  const p = getSelectedPart();
  if (!p) {
    el.innerHTML = `<div class="text-sm text-muted">اختر جزءًا لتعديل موضعه وتدويره ونقطة ارتكازه.</div>`;
    return;
  }

  const deg = Math.round(((p.rotation || 0) * 180) / Math.PI);
  const scale = Number(Math.abs(p.scaleX ?? 1).toFixed(2));
  const opacity = Math.round((p.opacity !== undefined ? p.opacity : 1) * 100);

  el.innerHTML = `
    <div class="stack">
      <div class="row-between">
        <strong class="text-sm">${escapeHtml(p.name)}</strong>
        <div class="row" style="gap:4px">
          <button type="button" class="btn btn-sm" id="btn-dup-part" title="نسخ الجزء">${icon('copy', 15)} نسخ</button>
          <button type="button" class="btn btn-sm" id="btn-reset-part">إعادة ضبط</button>
        </div>
      </div>
      <div class="grid-2">
        <div class="field">
          <label>س (X)</label>
          <input class="input tabular" type="number" id="inp-x" value="${Math.round(p.x)}">
        </div>
        <div class="field">
          <label>ص (Y)</label>
          <input class="input tabular" type="number" id="inp-y" value="${Math.round(p.y)}">
        </div>
      </div>
      <div class="field">
        <label>الدوران (°)</label>
        <div class="range-row">
          <input type="range" id="inp-rot" min="-180" max="180" value="${deg}">
          <span class="range-value" id="val-rot">${deg}°</span>
        </div>
      </div>
      <div class="field">
        <label>الحجم</label>
        <div class="range-row">
          <input type="range" id="inp-scale" min="0.1" max="3" step="0.05" value="${scale}">
          <span class="range-value" id="val-scale">${scale}x</span>
        </div>
      </div>
      <div class="field">
        <label>الشفافية</label>
        <div class="range-row">
          <input type="range" id="inp-opacity" min="0" max="100" value="${opacity}">
          <span class="range-value" id="val-opacity">${opacity}%</span>
        </div>
      </div>
      <div class="grid-2">
        <button type="button" class="btn btn-sm ${(p.scaleX ?? 1) < 0 ? 'btn-active' : ''}" id="btn-flip-x">قلب أفقي</button>
        <button type="button" class="btn btn-sm ${(p.scaleY ?? 1) < 0 ? 'btn-active' : ''}" id="btn-flip-y">قلب عمودي</button>
      </div>
      <div class="grid-2">
        <div class="field">
          <label>ارتكاز X (%)</label>
          <input class="input tabular" type="number" id="inp-px" min="0" max="100" value="${Math.round(p.pivotX * 100)}">
        </div>
        <div class="field">
          <label>ارتكاز Y (%)</label>
          <input class="input tabular" type="number" id="inp-py" min="0" max="100" value="${Math.round(p.pivotY * 100)}">
        </div>
      </div>
    </div>
  `;

  const apply = (fn) => {
    pushHistory();
    fn();
    scheduleSave();
    draw();
  };

  el.querySelector('#btn-dup-part').addEventListener('click', () => apply(() => {
    const maxZ = project.parts.reduce((m, item) => Math.max(m, item.zIndex || 0), 0);
    const copy = structuredClone(p);
    copy.id = `part_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    copy.name = `${p.name} (نسخة)`;
    copy.x += 28;
    copy.zIndex = maxZ + 1;
    project.parts.push(copy);
    selectedPartId = copy.id;
    renderPartsList();
    updateInspector();
    toast('تم نسخ الجزء');
  }));
  el.querySelector('#btn-reset-part').addEventListener('click', () => apply(() => {
    p.x = 0; p.y = 0; p.rotation = 0; p.scaleX = 1; p.scaleY = 1; p.opacity = 1; p.pivotX = 0.5; p.pivotY = 0.5;
    updateInspector();
  }));
  el.querySelector('#btn-flip-x').addEventListener('click', () => apply(() => {
    p.scaleX = -(p.scaleX ?? 1);
    updateInspector();
  }));
  el.querySelector('#btn-flip-y').addEventListener('click', () => apply(() => {
    p.scaleY = -(p.scaleY ?? 1);
    updateInspector();
  }));
  el.querySelector('#inp-x').addEventListener('change', (e) => apply(() => { p.x = Number(e.target.value) || 0; }));
  el.querySelector('#inp-y').addEventListener('change', (e) => apply(() => { p.y = Number(e.target.value) || 0; }));
  el.querySelector('#inp-rot').addEventListener('input', (e) => {
    const v = Number(e.target.value) || 0;
    p.rotation = (v * Math.PI) / 180;
    el.querySelector('#val-rot').textContent = `${v}°`;
    scheduleSave();
    draw();
  });
  el.querySelector('#inp-scale').addEventListener('input', (e) => {
    const v = Math.max(0.05, Number(e.target.value) || 1);
    const sx = (p.scaleX ?? 1) < 0 ? -1 : 1;
    const sy = (p.scaleY ?? 1) < 0 ? -1 : 1;
    p.scaleX = v * sx; p.scaleY = v * sy;
    el.querySelector('#val-scale').textContent = `${v.toFixed(2)}x`;
    scheduleSave();
    draw();
  });
  el.querySelector('#inp-opacity').addEventListener('input', (e) => {
    const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
    p.opacity = v / 100;
    el.querySelector('#val-opacity').textContent = `${v}%`;
    scheduleSave();
    draw();
  });
  el.querySelector('#inp-px').addEventListener('change', (e) => apply(() => {
    p.pivotX = Math.max(0, Math.min(1, (Number(e.target.value) || 50) / 100));
  }));
  el.querySelector('#inp-py').addEventListener('change', (e) => apply(() => {
    p.pivotY = Math.max(0, Math.min(1, (Number(e.target.value) || 50) / 100));
  }));
}

function hitTestPart(wx, wy) {
  const sorted = [...project.parts].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
  for (const p of sorted) {
    if (p.visible === false) continue;
    const dx = wx - p.x;
    const dy = wy - p.y;
    const c = Math.cos(-(p.rotation || 0));
    const s = Math.sin(-(p.rotation || 0));
    const lx = (dx * c - dy * s) / (p.scaleX || 1) + p.pivotX * p.width;
    const ly = (dx * s + dy * c) / (p.scaleY || 1) + p.pivotY * p.height;
    if (lx >= 0 && lx <= p.width && ly >= 0 && ly <= p.height) {
      return p;
    }
  }
  return null;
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
        midX: (pts[0].x + pts[1].x) / 2,
        midY: (pts[0].y + pts[1].y) / 2,
        zoom: viewport.zoom,
        vx: viewport.x,
        vy: viewport.y
      };
      dragState = null;
      return;
    }

    const w = viewport.screenToWorld(sx, sy, stageW, stageH);

    if (tool === 'crop') {
      if (!getSelectedPart()) {
        toast('اختر جزءًا أولًا للقص منه');
        return;
      }
      lassoPoints = [w];
      draw();
      return;
    }

    if (tool === 'pivot') {
      const p = getSelectedPart();
      if (!p) return;
      pushHistory();
      const dx = w.x - p.x;
      const dy = w.y - p.y;
      const c = Math.cos(-(p.rotation || 0));
      const s = Math.sin(-(p.rotation || 0));
      const lx = (dx * c - dy * s) / (p.scaleX || 1) + p.pivotX * p.width;
      const ly = (dx * s + dy * c) / (p.scaleY || 1) + p.pivotY * p.height;
      p.pivotX = Math.max(0, Math.min(1, lx / p.width));
      p.pivotY = Math.max(0, Math.min(1, ly / p.height));
      p.x = w.x;
      p.y = w.y;
      updateInspector();
      scheduleSave();
      draw();
      return;
    }

    const hit = hitTestPart(w.x, w.y);
    if (hit && hit.id !== selectedPartId) {
      selectedPartId = hit.id;
      renderPartsList();
      updateInspector();
    }

    const active = getSelectedPart();
    if (active && (tool === 'move' || tool === 'rotate' || tool === 'scale')) {
      pushHistory();
      dragState = {
        mode: hit ? tool : 'pan',
        part: active,
        startSX: sx,
        startSY: sy,
        startW: w,
        origX: active.x,
        origY: active.y,
        origRot: active.rotation || 0,
        origScale: active.scaleX ?? 1,
        startAngle: Math.atan2(w.y - active.y, w.x - active.x),
        startDist: Math.max(10, Math.hypot(w.x - active.x, w.y - active.y)),
        origVX: viewport.x,
        origVY: viewport.y
      };
    } else {
      dragState = {
        mode: 'pan',
        startSX: sx,
        startSY: sy,
        origVX: viewport.x,
        origVY: viewport.y
      };
    }
    draw();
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
      const midX = (pts[0].x + pts[1].x) / 2;
      const midY = (pts[0].y + pts[1].y) / 2;
      viewport.zoom = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, pinchState.zoom * (d / Math.max(10, pinchState.dist))));
      viewport.x = pinchState.vx - (midX - pinchState.midX) / viewport.zoom;
      viewport.y = pinchState.vy - (midY - pinchState.midY) / viewport.zoom;
      draw();
      return;
    }

    const w = viewport.screenToWorld(sx, sy, stageW, stageH);

    if (tool === 'crop' && lassoPoints.length > 0) {
      lassoPoints.push(w);
      draw();
      return;
    }

    if (!dragState) return;
    if (dragState.mode === 'pan') {
      viewport.x = dragState.origVX - (sx - dragState.startSX) / viewport.zoom;
      viewport.y = dragState.origVY - (sy - dragState.startSY) / viewport.zoom;
    } else if (dragState.mode === 'move') {
      dragState.part.x = dragState.origX + (w.x - dragState.startW.x);
      dragState.part.y = dragState.origY + (w.y - dragState.startW.y);
      updateInspector();
    } else if (dragState.mode === 'rotate') {
      const a = Math.atan2(w.y - dragState.part.y, w.x - dragState.part.x);
      dragState.part.rotation = dragState.origRot + (a - dragState.startAngle);
      updateInspector();
    } else if (dragState.mode === 'scale') {
      const d = Math.hypot(w.x - dragState.part.x, w.y - dragState.part.y);
      const s = Math.max(0.1, Math.min(5, dragState.origScale * (d / dragState.startDist)));
      dragState.part.scaleX = s;
      dragState.part.scaleY = s;
      updateInspector();
    }
    draw();
  });

  const endPointer = async (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchState = null;

    if (tool === 'crop' && lassoPoints.length >= 6) {
      const pts = [...lassoPoints];
      lassoPoints = [];
      await applyLassoCrop(pts);
      return;
    } else if (tool === 'crop') {
      lassoPoints = [];
      draw();
    }

    if (dragState && dragState.mode !== 'pan') {
      scheduleSave();
    }
    dragState = null;
  };

  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);

  // تكبير بعجلة الفأرة
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    viewport.zoom = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, viewport.zoom * factor));
    draw();
  }, { passive: false });
}

async function applyLassoCrop(worldPts) {
  const part = getSelectedPart();
  if (!part) return;
  const img = await loadImage(part.imageData);
  if (!img) return;

  const iw = img.naturalWidth || part.width;
  const ih = img.naturalHeight || part.height;
  const scaleToImgX = iw / part.width;
  const scaleToImgY = ih / part.height;

  // تحويل نقاط التحديد إلى إحداثيات الصورة الأصلية
  const localPts = worldPts.map((wp) => {
    const dx = wp.x - part.x;
    const dy = wp.y - part.y;
    const c = Math.cos(-(part.rotation || 0));
    const s = Math.sin(-(part.rotation || 0));
    const lx = (dx * c - dy * s) / (part.scaleX || 1) + part.pivotX * part.width;
    const ly = (dx * s + dy * c) / (part.scaleY || 1) + part.pivotY * part.height;
    return { x: lx * scaleToImgX, y: ly * scaleToImgY };
  });

  let minX = Math.max(0, Math.floor(Math.min(...localPts.map((p) => p.x))));
  let minY = Math.max(0, Math.floor(Math.min(...localPts.map((p) => p.y))));
  let maxX = Math.min(iw, Math.ceil(Math.max(...localPts.map((p) => p.x))));
  let maxY = Math.min(ih, Math.ceil(Math.max(...localPts.map((p) => p.y))));
  const cw = maxX - minX;
  const ch = maxY - minY;
  if (cw < 8 || ch < 8) {
    toast('منطقة القص صغيرة جدًا');
    draw();
    return;
  }

  const off = document.createElement('canvas');
  off.width = cw;
  off.height = ch;
  const octx = off.getContext('2d');
  octx.beginPath();
  octx.moveTo(localPts[0].x - minX, localPts[0].y - minY);
  for (let i = 1; i < localPts.length; i++) {
    octx.lineTo(localPts[i].x - minX, localPts[i].y - minY);
  }
  octx.closePath();
  octx.clip();
  octx.drawImage(img, -minX, -minY);

  const croppedUrl = off.toDataURL('image/png');
  const maxZ = project.parts.reduce((m, p) => Math.max(m, p.zIndex || 0), 0);
  const newW = Math.round(cw / scaleToImgX);
  const newH = Math.round(ch / scaleToImgY);

  pushHistory();
  const newPart = createPart({
    name: `${part.name} (مقصوص)`,
    imageData: croppedUrl,
    width: newW,
    height: newH,
    zIndex: maxZ + 1
  });
  newPart.x = part.x + 24;
  newPart.y = part.y + 24;
  project.parts.push(newPart);
  selectedPartId = newPart.id;
  renderPartsList();
  updateInspector();
  scheduleSave();
  draw();
  toast('تم إنشاء جزء مقصوص جديد');
}

function draw() {
  if (project?.parts.some((p) => !getImage(p.imageData))) preloadImages(project).then((r) => { if (r.every(Boolean)) draw(); });
  if (!ctx || !project) return;
  ctx.clearRect(0, 0, stageW, stageH);

  ctx.save();
  viewport.apply(ctx, stageW, stageH);

  // محاور الأصل
  ctx.strokeStyle = 'rgba(0,0,0,0.12)';
  ctx.lineWidth = 1 / viewport.zoom;
  ctx.beginPath();
  ctx.moveTo(-2000, 0); ctx.lineTo(2000, 0);
  ctx.moveTo(0, -2000); ctx.lineTo(0, 2000);
  ctx.stroke();

  renderCharacter(ctx, project, { selectedPartId });

  // رسم نقطة ارتكاز الجزء المحدد
  const sel = getSelectedPart();
  if (sel) {
    const r = 7 / viewport.zoom;
    ctx.save();
    ctx.translate(sel.x, sel.y);
    ctx.strokeStyle = '#2563eb';
    ctx.fillStyle = '#ffffff';
    ctx.lineWidth = 2 / viewport.zoom;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 1.6, 0); ctx.lineTo(r * 1.6, 0);
    ctx.moveTo(0, -r * 1.6); ctx.lineTo(0, r * 1.6);
    ctx.stroke();
    ctx.restore();
  }

  // رسم خط القص الحر
  if (lassoPoints.length > 1) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(lassoPoints[0].x, lassoPoints[0].y);
    for (let i = 1; i < lassoPoints.length; i++) {
      ctx.lineTo(lassoPoints[i].x, lassoPoints[i].y);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(37, 99, 235, 0.15)';
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 2 / viewport.zoom;
    ctx.setLineDash([6 / viewport.zoom, 4 / viewport.zoom]);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();
}

boot();
