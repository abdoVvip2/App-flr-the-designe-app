import { icon } from '../icons.js';
import { getActiveProject, saveProject } from '../db.js';
import {
  computeAutoWeights,
  DEG2RAD,
  dist,
  generateMeshFromAlpha,
  normalizeWeights,
  smoothVertexWeights,
  weightToColor
} from '../math.js';
import {
  computeWorldBones,
  drawBonesOverlay,
  loadImage,
  partLocalToWorld,
  renderCharacter,
  skinPartVertices, preloadImages, getImage
} from '../rig-engine.js';
import {
  escapeHtml,
  fitCanvasToStage,
  initShell,
  renderNoProjectState,
  setHeaderSubtitle,
  toast,
  Viewport
} from '../ui.js';

const main = document.getElementById('main-content');
// إزاحة رأس الفرشاة أعلى موضع الإصبع حتى لا يحجب النقاط
const BRUSH_OFFSET_Y = 48;

let project = null;
let selectedPartId = null;
let selectedBoneId = null;
let tool = 'brush-add'; // edit-vert | brush-add | brush-sub | brush-smooth
let density = 8;
let brushRadius = 36;
let brushStrength = 0.25;
let testBendDeg = 0;
let viewport = new Viewport();
let canvas = null;
let ctx = null;
let stageW = 300;
let stageH = 300;
let pointers = new Map();
let pinchState = null;
let dragVertIdx = -1;
let brushCursor = null; // {x, y} في الشاشة
let isPainting = false;
let saveTimer = null;

async function boot() {
  await initShell({
    activePage: 'mesh',
    title: 'الشبكة والأوزان'
  });

  project = await getActiveProject();
  if (!project) {
    renderNoProjectState(main);
    return;
  }
  setHeaderSubtitle(project.name);

  selectedPartId = project.parts[0]?.id || null;
  selectedBoneId = project.bones[0]?.id || null;

  buildUI();
  bindCanvasEvents();
  draw();
}

function getPart() {
  return project.parts.find((p) => p.id === selectedPartId) || null;
}

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => saveProject(project), 350);
}

function buildUI() {
  main.innerHTML = `
    <div class="toolbar" id="mesh-toolbar">
      <button type="button" class="btn btn-sm" data-tool="edit-vert">${icon('move', 16)} تحريك نقطة</button>
      <button type="button" class="btn btn-sm btn-active" data-tool="brush-add">${icon('brush', 16)} زيادة الوزن</button>
      <button type="button" class="btn btn-sm" data-tool="brush-sub">إنقاص</button>
      <button type="button" class="btn btn-sm" data-tool="brush-smooth">تنعيم</button>
      <div class="toolbar-sep"></div>
      <button type="button" class="btn btn-icon" id="btn-fit" title="ملاءمة اللوحة" aria-label="ملاءمة">${icon('fit', 18)}</button>
    </div>

    <div class="workspace workspace-split" style="flex:1;min-height:0">
      <div class="canvas-stage checker" id="canvas-stage">
        <canvas id="stage-canvas"></canvas>
        <div class="canvas-badge" id="tool-hint">تعمل الفرشاة أعلى الإصبع حتى لا تحجب النقاط</div>
      </div>

      <aside class="dock" id="mesh-dock"></aside>
    </div>
  `;

  canvas = document.getElementById('stage-canvas');
  ctx = canvas.getContext('2d');
  fitCanvasToStage(canvas, (w, h) => {
    stageW = w;
    stageH = h;
    draw();
  });

  document.querySelectorAll('#mesh-toolbar [data-tool]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tool = btn.dataset.tool;
      document.querySelectorAll('#mesh-toolbar [data-tool]').forEach((b) => b.classList.remove('btn-active'));
      btn.classList.add('btn-active');
      document.getElementById('tool-hint').textContent = tool === 'edit-vert'
        ? 'اسحب أي نقطة في الشبكة لتعديل موضعها'
        : 'تعمل الفرشاة أعلى الإصبع حتى لا تحجب النقاط';
      draw();
    });
  });

  document.getElementById('btn-fit').addEventListener('click', () => {
    viewport.reset(0, 0, 1);
    draw();
  });

  renderDock();
}

function renderDock() {
  const dock = document.getElementById('mesh-dock');
  if (!dock) return;

  const partOptions = project.parts
    .map((p) => `<option value="${escapeHtml(p.id)}" ${p.id === selectedPartId ? 'selected' : ''}>${escapeHtml(p.name)}</option>`)
    .join('');

  const boneOptions = project.bones
    .map((b) => `<option value="${escapeHtml(b.id)}" ${b.id === selectedBoneId ? 'selected' : ''}>${escapeHtml(b.name)}</option>`)
    .join('');

  const part = getPart();
  const vCount = part?.mesh?.vertices?.length || 0;
  const tCount = (part?.mesh?.triangles?.length || 0) / 3;

  dock.innerHTML = `
    <div class="stack">
      <div class="field">
        <label for="sel-part">الجزء المراد تشويهه</label>
        <select id="sel-part" class="select">
          ${partOptions || '<option value="">لا توجد أجزاء</option>'}
        </select>
      </div>

      <div class="field">
        <label>كثافة الشبكة التلقائية</label>
        <div class="range-row">
          <input type="range" id="inp-density" min="4" max="16" value="${density}">
          <span class="range-value" id="val-density">${density}</span>
        </div>
      </div>

      <div class="grid-2">
        <button type="button" class="btn btn-primary btn-sm" id="btn-gen-mesh">${icon('mesh', 16)} توليد الشبكة</button>
        <button type="button" class="btn btn-sm" id="btn-auto-weights">${icon('sliders', 16)} أوزان تلقائية</button>
      </div>
      <div class="text-xs text-muted tabular">النقاط: ${vCount} · المثلثات: ${tCount} · الحد: 4 عظام/نقطة</div>

      <div class="divider"></div>

      <div class="field">
        <label for="sel-bone">العظمة النشطة للفرشاة والاختبار</label>
        <select id="sel-bone" class="select">
          ${boneOptions || '<option value="">لا توجد عظام</option>'}
        </select>
      </div>

      <div class="field">
        <label>حجم الفرشاة</label>
        <div class="range-row">
          <input type="range" id="inp-radius" min="14" max="90" value="${brushRadius}">
          <span class="range-value" id="val-radius">${brushRadius}</span>
        </div>
      </div>

      <div class="field">
        <label>قوة الفرشاة</label>
        <div class="range-row">
          <input type="range" id="inp-strength" min="0.05" max="1" step="0.05" value="${brushStrength}">
          <span class="range-value" id="val-strength">${Math.round(brushStrength * 100)}%</span>
        </div>
      </div>

      <div class="divider"></div>

      <div class="field">
        <label>اختبار ثني العظمة فورًا</label>
        <div class="range-row">
          <input type="range" id="inp-bend" min="-90" max="90" value="${testBendDeg}">
          <span class="range-value" id="val-bend">${testBendDeg}°</span>
        </div>
      </div>
      <button type="button" class="btn btn-sm" id="btn-reset-bend">إعادة العظمة لوضع الراحة</button>
    </div>
  `;

  dock.querySelector('#sel-part').addEventListener('change', (e) => {
    selectedPartId = e.target.value;
    renderDock();
    draw();
  });

  dock.querySelector('#sel-bone').addEventListener('change', (e) => {
    selectedBoneId = e.target.value;
    draw();
  });

  dock.querySelector('#inp-density').addEventListener('input', (e) => {
    density = Number(e.target.value) || 8;
    dock.querySelector('#val-density').textContent = density;
  });

  dock.querySelector('#inp-radius').addEventListener('input', (e) => {
    brushRadius = Number(e.target.value) || 36;
    dock.querySelector('#val-radius').textContent = brushRadius;
    draw();
  });

  dock.querySelector('#inp-strength').addEventListener('input', (e) => {
    brushStrength = Number(e.target.value) || 0.25;
    dock.querySelector('#val-strength').textContent = `${Math.round(brushStrength * 100)}%`;
  });

  dock.querySelector('#inp-bend').addEventListener('input', (e) => {
    testBendDeg = Number(e.target.value) || 0;
    dock.querySelector('#val-bend').textContent = `${testBendDeg}°`;
    draw();
  });

  dock.querySelector('#btn-reset-bend').addEventListener('click', () => {
    testBendDeg = 0;
    dock.querySelector('#inp-bend').value = 0;
    dock.querySelector('#val-bend').textContent = '0°';
    draw();
  });

  dock.querySelector('#btn-gen-mesh').addEventListener('click', async () => {
    const p = getPart();
    if (!p) { toast('اختر جزءًا أولًا'); return; }
    const img = await loadImage(p.imageData);
    if (!img) return;
    const mesh = generateMeshFromAlpha(img, density, 12);
    // ملاءمة الإحداثيات مع عرض وارتفاع الجزء داخل المشروع
    const iw = img.naturalWidth || p.width;
    const ih = img.naturalHeight || p.height;
    mesh.vertices = mesh.vertices.map((v) => ({
      x: (v.x / iw) * p.width,
      y: (v.y / ih) * p.height,
      u: v.u,
      v: v.v
    }));
    p.mesh = mesh;
    p.autoBound = false;
    // توليد أوزان تلقائية إذا كانت العظام موجودة
    if (project.bones.length > 0) {
      const rest = computeWorldBones(project.bones);
      const wVerts = mesh.vertices.map((v) => partLocalToWorld(p, v.x, v.y));
      p.autoBound = false;
    p.weights = computeAutoWeights(wVerts, Array.from(rest.values()), 4);
    } else {
      p.weights = mesh.vertices.map(() => []);
    }
    renderDock();
    scheduleSave();
    draw();
    toast('تم توليد الشبكة من حدود الشفافية');
  });

  dock.querySelector('#btn-auto-weights').addEventListener('click', () => {
    const p = getPart();
    if (!p || !p.mesh) { toast('ولّد الشبكة أولًا'); return; }
    if (project.bones.length === 0) { toast('أضف عظامًا أولًا في صفحة العظام'); return; }
    const rest = computeWorldBones(project.bones);
    const wVerts = p.mesh.vertices.map((v) => partLocalToWorld(p, v.x, v.y));
    p.autoBound = false;
    p.weights = computeAutoWeights(wVerts, Array.from(rest.values()), 4);
    scheduleSave();
    draw();
    toast('تم حساب الأوزان التلقائية (حد أقصى 4 عظام)');
  });
}

function getPoseBones() {
  const rest = computeWorldBones(project.bones);
  if (testBendDeg === 0 || !selectedBoneId) return { rest, pose: rest };
  const pose = computeWorldBones(project.bones, { [selectedBoneId]: { rotation: testBendDeg * DEG2RAD } });
  return { rest, pose };
}

function applyBrushAt(sx, sy) {
  const p = getPart();
  if (!p || !p.mesh || !selectedBoneId) return;

  // موضع الفرشاة أعلى موضع الإصبع بمسافة صغيرة
  const bx = sx;
  const by = sy - BRUSH_OFFSET_Y;
  const bw = viewport.screenToWorld(bx, by, stageW, stageH);
  const worldRadius = brushRadius / viewport.zoom;
  const { rest, pose } = getPoseBones();
  const deformed = skinPartVertices(p, rest, pose);
  p.autoBound = false;
  if (!Array.isArray(p.weights)) p.weights = p.mesh.vertices.map(() => []);

  let changed = false;
  for (let i = 0; i < deformed.length; i++) {
    const d = dist(bw.x, bw.y, deformed[i].x, deformed[i].y);
    if (d > worldRadius) continue;
    const falloff = 1 - d / worldRadius;
    const amount = brushStrength * falloff;

    if (tool === 'brush-smooth') {
      p.weights[i] = smoothVertexWeights(p.weights, p.mesh.triangles, i, amount);
      changed = true;
    } else {
      const cur = [...(p.weights[i] || [])];
      const idx = cur.findIndex((item) => item.boneId === selectedBoneId);
      if (tool === 'brush-add') {
        if (idx >= 0) cur[idx] = { boneId: selectedBoneId, weight: cur[idx].weight + amount };
        else cur.push({ boneId: selectedBoneId, weight: amount });
      } else if (tool === 'brush-sub' && idx >= 0) {
        cur[idx] = { boneId: selectedBoneId, weight: Math.max(0, cur[idx].weight - amount) };
      }
      p.weights[i] = normalizeWeights(cur);
      changed = true;
    }
  }
  if (changed) scheduleSave();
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
      pinchState = { dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y), zoom: viewport.zoom };
      isPainting = false;
      dragVertIdx = -1;
      return;
    }

    const p = getPart();
    if (tool === 'edit-vert' && p && p.mesh) {
      const w = viewport.screenToWorld(sx, sy, stageW, stageH);
      const { rest, pose } = getPoseBones();
      const deformed = skinPartVertices(p, rest, pose);
      let best = -1;
      let bestD = 20 / viewport.zoom;
      for (let i = 0; i < deformed.length; i++) {
        const d = dist(w.x, w.y, deformed[i].x, deformed[i].y);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best >= 0) {
        dragVertIdx = best;
        return;
      }
    } else if (tool.startsWith('brush-') && p && p.mesh) {
      isPainting = true;
      brushCursor = { x: sx, y: sy };
      applyBrushAt(sx, sy);
      draw();
      return;
    }

    dragVertIdx = -1;
    brushCursor = null;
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

    const p = getPart();
    if (tool === 'edit-vert' && dragVertIdx >= 0 && p && p.mesh) {
      const w = viewport.screenToWorld(sx, sy, stageW, stageH);
      const dx = w.x - p.x;
      const dy = w.y - p.y;
      const c = Math.cos(-(p.rotation || 0));
      const s = Math.sin(-(p.rotation || 0));
      p.mesh.vertices[dragVertIdx].x = (dx * c - dy * s) / (p.scaleX || 1) + p.pivotX * p.width;
      p.mesh.vertices[dragVertIdx].y = (dx * s + dy * c) / (p.scaleY || 1) + p.pivotY * p.height;
      scheduleSave();
      draw();
      return;
    }

    if (isPainting && tool.startsWith('brush-')) {
      brushCursor = { x: sx, y: sy };
      applyBrushAt(sx, sy);
      draw();
    }
  });

  const end = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchState = null;
    isPainting = false;
    dragVertIdx = -1;
    brushCursor = null;
    draw();
  };

  canvas.addEventListener('pointerup', end);
  canvas.addEventListener('pointercancel', end);

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    viewport.zoom = Math.max(viewport.minZoom, Math.min(viewport.maxZoom, viewport.zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    draw();
  }, { passive: false });
}

function draw() {
  if (project?.parts.some((p) => !getImage(p.imageData)) || false) preloadImages(project).then((r) => { if (r.every(Boolean)) draw(); });
  if (!ctx || !project) return;
  ctx.clearRect(0, 0, stageW, stageH);

  const { rest, pose } = getPoseBones();

  ctx.save();
  viewport.apply(ctx, stageW, stageH);

  renderCharacter(ctx, project, { restWorldBones: rest, poseWorldBones: pose });

  // رسم خطوط الشبكة ونقاط الأوزان للجزء المحدد
  const p = getPart();
  if (p && p.mesh) {
    const deformed = skinPartVertices(p, rest, pose);
    const tris = p.mesh.triangles;

    ctx.save();
    ctx.strokeStyle = 'rgba(24, 24, 27, 0.35)';
    ctx.lineWidth = 1 / viewport.zoom;
    ctx.beginPath();
    for (let i = 0; i < tris.length; i += 3) {
      const a = deformed[tris[i]];
      const b = deformed[tris[i + 1]];
      const c = deformed[tris[i + 2]];
      ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
      ctx.lineTo(c.x, c.y); ctx.closePath();
    }
    ctx.stroke();

    for (let i = 0; i < deformed.length; i++) {
      const v = deformed[i];
      const wList = p.weights?.[i] || [];
      const bw = selectedBoneId ? (wList.find((x) => x.boneId === selectedBoneId)?.weight || 0) : 0;
      ctx.beginPath();
      ctx.arc(v.x, v.y, 4 / viewport.zoom, 0, Math.PI * 2);
      ctx.fillStyle = weightToColor(bw);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1 / viewport.zoom;
      ctx.stroke();
    }
    ctx.restore();
  }

  drawBonesOverlay(ctx, project.bones, pose, selectedBoneId, viewport.zoom);
  ctx.restore();

  // رسم دائرة الفرشاة فوق موضع الإصبع (في إحداثيات الشاشة)
  if (brushCursor && tool.startsWith('brush-')) {
    ctx.save();
    ctx.strokeStyle = '#2563eb';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(brushCursor.x, brushCursor.y - BRUSH_OFFSET_Y, brushRadius, 0, Math.PI * 2);
    ctx.stroke();
    // خط رفيع يربط نقطة الإصبع بمركز الفرشاة
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(brushCursor.x, brushCursor.y);
    ctx.lineTo(brushCursor.x, brushCursor.y - BRUSH_OFFSET_Y);
    ctx.stroke();
    ctx.restore();
  }
}

boot();
