/**
 * محرك العظام والشبكة المشترك (FK / IK / Linear Blend Skinning / Animation Evaluator)
 * يدعم الرسم عبر PixiJS (WebGL) وعبر Canvas 2D للتصدير والأجهزة غير الداعمة لـ WebGL.
 */
import {
  applyEasing,
  clamp,
  computeAutoWeights,
  generateMeshFromAlpha,
  pointToSegmentDistance,
  DEG2RAD,
  lerp,
  lerpAngle,
  localToWorld,
  normalizeAngle,
  solveTwoBoneIK,
  worldToLocal
} from './math.js';

const imageCache = new Map();
const readyImages = new Map();

export function loadImage(dataUrl) {
  if (!dataUrl) return Promise.resolve(null);
  if (imageCache.has(dataUrl)) return imageCache.get(dataUrl);
  const p = new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { readyImages.set(dataUrl, img); resolve(img); };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
  imageCache.set(dataUrl, p);
  return p;
}

/** صورة محمّلة مسبقًا (الرسم متزامن حتى لا تتداخل الإطارات) */
export function getImage(dataUrl) {
  return dataUrl ? readyImages.get(dataUrl) || null : null;
}

export function preloadImages(project) {
  const urls = (project.parts || []).map((p) => p.imageData);
  for (const s of project.scenes || []) urls.push(s.background?.imageData);
  return Promise.all(urls.filter(Boolean).map(loadImage));
}

export function clearImageCache() {
  imageCache.clear();
  readyImages.clear();
}

/**
 * ترتيب العظام طوبولوجيًا (الآباء قبل الأبناء)
 */
export function sortBonesTopologically(bones) {
  const byId = new Map(bones.map((b) => [b.id, b]));
  const visited = new Set();
  const ordered = [];

  const visit = (b) => {
    if (!b || visited.has(b.id)) return;
    visited.add(b.id);
    if (b.parentId && byId.has(b.parentId)) {
      visit(byId.get(b.parentId));
    }
    ordered.push(b);
  };

  for (const b of bones) visit(b);
  return ordered;
}

/**
 * حساب التحويلات العالمية للعظام مع تطبيق حدود الزوايا وقيود IK
 * poseOverrides: { [boneId]: { x?, y?, rotation? } } (إزاحات محلية أو قيم مستبدلة)
 * ikOverrides: { [ikId]: { targetX, targetY } }
 */
export function computeWorldBones(bones, poseOverrides = null, ikConstraints = [], ikOverrides = null) {
  const ordered = sortBonesTopologically(bones);
  const worldMap = new Map();

  const evalBone = (b) => {
    const ov = poseOverrides && poseOverrides[b.id];
    const lx = ov && ov.x !== undefined ? b.x + ov.x : b.x;
    const ly = ov && ov.y !== undefined ? b.y + ov.y : b.y;
    let lrot = ov && ov.rotation !== undefined ? b.rotation + ov.rotation : b.rotation;

    // حدود زاوية المفصل (بالدرجات بالنسبة لوضع الراحة)
    if (b.minAngle !== null && b.minAngle !== undefined) {
      const rel = normalizeAngle(lrot - b.rotation);
      const minR = Number(b.minAngle) * DEG2RAD;
      if (rel < minR) lrot = b.rotation + minR;
    }
    if (b.maxAngle !== null && b.maxAngle !== undefined) {
      const rel = normalizeAngle(lrot - b.rotation);
      const maxR = Number(b.maxAngle) * DEG2RAD;
      if (rel > maxR) lrot = b.rotation + maxR;
    }

    let startX = lx;
    let startY = ly;
    let worldAngle = lrot;

    if (b.parentId && worldMap.has(b.parentId)) {
      const p = worldMap.get(b.parentId);
      const ws = localToWorld({ x: p.startX, y: p.startY }, p.worldAngle, lx, ly);
      startX = ws.x;
      startY = ws.y;
      worldAngle = p.worldAngle + lrot;
    }

    const endX = startX + Math.cos(worldAngle) * b.length;
    const endY = startY + Math.sin(worldAngle) * b.length;

    const wb = {
      id: b.id,
      bone: b,
      startX,
      startY,
      endX,
      endY,
      worldAngle,
      localX: lx,
      localY: ly,
      localRotation: lrot
    };
    worldMap.set(b.id, wb);
    return wb;
  };

  for (const b of ordered) evalBone(b);

  return worldMap;
}

/**
 * IK كأداة وضعيات: تُرجع إزاحات الدوران للعظمتين بدل تجميدهما في كل الإطارات
 */
export function solveIKPose(bones, pose, ik, tx, ty) {
  const world = computeWorldBones(bones, pose);
  const wA = world.get(ik.boneAId);
  const wB = world.get(ik.boneBId);
  if (!wA || !wB) return null;
  // المفصل السفلي قد لا يقع تمامًا على نهاية العظمة الأم
  const lenA = Math.hypot(wB.startX - wA.startX, wB.startY - wA.startY) || wA.bone.length;
  const offset = Math.atan2(wB.startY - wA.startY, wB.startX - wA.startX) - wA.worldAngle;
  const solved = solveTwoBoneIK(wA.startX, wA.startY, lenA, wB.bone.length, tx, ty, ik.bendDir || 1);
  const parent = wA.bone.parentId ? world.get(wA.bone.parentId) : null;
  const limit = (bone, rel) => {
    let r = normalizeAngle(rel);
    if (bone.minAngle != null) r = Math.max(r, bone.minAngle * DEG2RAD);
    if (bone.maxAngle != null) r = Math.min(r, bone.maxAngle * DEG2RAD);
    return r;
  };
  const worldA = solved.worldAngleA - offset;
  return {
    [wA.id]: limit(wA.bone, worldA - (parent ? parent.worldAngle : 0) - wA.bone.rotation),
    [wB.id]: limit(wB.bone, solved.worldAngleA + solved.localAngleB - worldA - wB.bone.rotation)
  };
}

/**
 * استيفاء مفاتيح حركة عظمة عند إطار معين
 */
export function evaluateBoneTrack(keys, frame) {
  if (!keys || keys.length === 0) return { x: 0, y: 0, rotation: 0 };
  const sorted = [...keys].sort((a, b) => a.frame - b.frame);
  if (frame <= sorted[0].frame) {
    return { x: sorted[0].x || 0, y: sorted[0].y || 0, rotation: sorted[0].rotation || 0 };
  }
  const last = sorted[sorted.length - 1];
  if (frame >= last.frame) {
    return { x: last.x || 0, y: last.y || 0, rotation: last.rotation || 0 };
  }
  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (frame >= k0.frame && frame <= k1.frame) {
      const span = Math.max(0.0001, k1.frame - k0.frame);
      const t = applyEasing((frame - k0.frame) / span, k0.interpolation || 'linear');
      return {
        x: lerp(k0.x || 0, k1.x || 0, t),
        y: lerp(k0.y || 0, k1.y || 0, t),
        rotation: lerpAngle(k0.rotation || 0, k1.rotation || 0, t)
      };
    }
  }
  return { x: 0, y: 0, rotation: 0 };
}

/**
 * تقييم الحركة كاملة عند إطار معين
 */
export function evaluateAnimationPose(animation, frame) {
  const pose = {};
  const meshOffsets = {};
  if (!animation) return { pose, meshOffsets };

  if (animation.tracks) {
    for (const [boneId, keys] of Object.entries(animation.tracks)) {
      if (keys && keys.length > 0) {
        pose[boneId] = evaluateBoneTrack(keys, frame);
      }
    }
  }

  if (animation.meshTracks) {
    for (const [partId, keys] of Object.entries(animation.meshTracks)) {
      if (!keys || keys.length === 0) continue;
      const sorted = [...keys].sort((a, b) => a.frame - b.frame);
      if (frame <= sorted[0].frame) {
        meshOffsets[partId] = sorted[0].offsets || [];
      } else if (frame >= sorted[sorted.length - 1].frame) {
        meshOffsets[partId] = sorted[sorted.length - 1].offsets || [];
      } else {
        for (let i = 0; i < sorted.length - 1; i++) {
          const k0 = sorted[i];
          const k1 = sorted[i + 1];
          if (frame >= k0.frame && frame <= k1.frame) {
            const t = applyEasing((frame - k0.frame) / Math.max(0.0001, k1.frame - k0.frame), k0.interpolation || 'linear');
            const o0 = k0.offsets || [];
            const o1 = k1.offsets || [];
            const len = Math.max(o0.length, o1.length);
            const res = [];
            for (let v = 0; v < len; v++) {
              const a = o0[v] || { dx: 0, dy: 0 };
              const b = o1[v] || { dx: 0, dy: 0 };
              res.push({ dx: lerp(a.dx, b.dx, t), dy: lerp(a.dy, b.dy, t) });
            }
            meshOffsets[partId] = res;
            break;
          }
        }
      }
    }
  }

  return { pose, meshOffsets };
}

/**
 * استيفاء مفاتيح الكاميرا أو مسار الممثل في المشهد
 */
export function evaluateKeyframeObjects(keys, frame, defaults) {
  if (!keys || keys.length === 0) return { ...defaults };
  const sorted = [...keys].sort((a, b) => a.frame - b.frame);
  if (frame <= sorted[0].frame) return { ...defaults, ...sorted[0] };
  const last = sorted[sorted.length - 1];
  if (frame >= last.frame) return { ...defaults, ...last };
  for (let i = 0; i < sorted.length - 1; i++) {
    const k0 = sorted[i];
    const k1 = sorted[i + 1];
    if (frame >= k0.frame && frame <= k1.frame) {
      const t = applyEasing((frame - k0.frame) / Math.max(0.0001, k1.frame - k0.frame), k0.interpolation || 'linear');
      const out = { ...defaults };
      for (const prop of Object.keys(defaults)) {
        out[prop] = lerp(k0[prop] ?? defaults[prop], k1[prop] ?? defaults[prop], t);
      }
      return out;
    }
  }
  return { ...defaults };
}

/**
 * تحويل نقطة محلية من داخل صورة الجزء إلى الإحداثيات العالمية (في وضع الراحة)
 */
export function partLocalToWorld(part, lx, ly) {
  const px = part.pivotX * part.width;
  const py = part.pivotY * part.height;
  const sx = (lx - px) * (part.scaleX ?? 1);
  const sy = (ly - py) * (part.scaleY ?? 1);
  const c = Math.cos(part.rotation || 0);
  const s = Math.sin(part.rotation || 0);
  return {
    x: part.x + sx * c - sy * s,
    y: part.y + sx * s + sy * c
  };
}

/**
 * حساب المواضع العالمية لنقاط شبكة الجزء باستخدام Linear Blend Skinning (حد أقصى 4 عظام)
 */
export function skinPartVertices(part, restWorldBones, poseWorldBones, meshOffsets = null) {
  const mesh = part.mesh;
  if (!mesh || !mesh.vertices) return [];
  const weights = part.weights || [];

  return mesh.vertices.map((v, idx) => {
    const off = meshOffsets && meshOffsets[idx] ? meshOffsets[idx] : { dx: 0, dy: 0 };
    const restW = partLocalToWorld(part, v.x + off.dx, v.y + off.dy);

    const vw = weights[idx];
    if (vw && vw.length > 0 && restWorldBones && poseWorldBones) {
      let sx = 0;
      let sy = 0;
      let total = 0;
      const count = Math.min(4, vw.length);
      for (let i = 0; i < count; i++) {
        const { boneId, weight } = vw[i];
        const rb = restWorldBones.get(boneId);
        const pb = poseWorldBones.get(boneId);
        if (!rb || !pb || weight <= 0) continue;
        const local = worldToLocal({ x: rb.startX, y: rb.startY }, rb.worldAngle, restW.x, restW.y);
        const moved = localToWorld({ x: pb.startX, y: pb.startY }, pb.worldAngle, local.x, local.y);
        sx += moved.x * weight;
        sy += moved.y * weight;
        total += weight;
      }
      if (total > 0.0001) {
        return { x: sx / total, y: sy / total, u: v.u, v: v.v };
      }
    }

    // إن لم توجد أوزان: إن كان الجزء مربوطًا بعظمة واحدة نحركه معها
    if (part.boneId && restWorldBones && poseWorldBones) {
      const rb = restWorldBones.get(part.boneId);
      const pb = poseWorldBones.get(part.boneId);
      if (rb && pb) {
        const local = worldToLocal({ x: rb.startX, y: rb.startY }, rb.worldAngle, restW.x, restW.y);
        const moved = localToWorld({ x: pb.startX, y: pb.startY }, pb.worldAngle, local.x, local.y);
        return { x: moved.x, y: moved.y, u: v.u, v: v.v };
      }
    }

    return { x: restW.x, y: restW.y, u: v.u, v: v.v };
  });
}

/**
 * رسم مثلث من صورة على Canvas 2D عبر التحويل الأفيني
 */
export function drawTexturedTriangle(ctx, img, p0, p1, p2, s0, s1, s2) {
  ctx.save();
  ctx.beginPath();
  // توسيع قناع القص قليلًا لإخفاء الخطوط بين المثلثات
  const t = ctx.getTransform();
  const pad = 0.9 / Math.max(0.05, Math.hypot(t.a, t.b));
  const cx = (p0.x + p1.x + p2.x) / 3;
  const cy = (p0.y + p1.y + p2.y) / 3;
  [p0, p1, p2].forEach((p, i) => {
    const len = Math.hypot(p.x - cx, p.y - cy) || 1;
    const x = p.x + ((p.x - cx) / len) * pad * 1.5;
    const y = p.y + ((p.y - cy) / len) * pad * 1.5;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.clip();

  // التحويل الأفيني الذي ينقل مثلث الصورة (s) إلى مثلث اللوحة (p)
  const ux = s1.x - s0.x, uy = s1.y - s0.y;
  const vx = s2.x - s0.x, vy = s2.y - s0.y;
  const det = ux * vy - vx * uy;
  if (Math.abs(det) < 0.0001) {
    ctx.restore();
    return;
  }
  const a = ((p1.x - p0.x) * vy - (p2.x - p0.x) * uy) / det;
  const b = ((p1.y - p0.y) * vy - (p2.y - p0.y) * uy) / det;
  const c = ((p2.x - p0.x) * ux - (p1.x - p0.x) * vx) / det;
  const d = ((p2.y - p0.y) * ux - (p1.y - p0.y) * vx) / det;
  ctx.transform(a, b, c, d, p0.x - a * s0.x - c * s0.y, p0.y - b * s0.x - d * s0.y);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

/**
 * رسم جميع أجزاء الشخصية على Canvas 2D
 */
export function renderCharacter(ctx, project, options = {}) {
  const {
    poseWorldBones = null,
    restWorldBones = null,
    meshOffsetsMap = null,
    alpha = 1,
    showBones = false,
    selectedBoneId = null,
    selectedPartId = null,
    tint = null
  } = options;

  const restBones = restWorldBones || computeWorldBones(project.bones);
  const activeBones = poseWorldBones || restBones;
  const parts = [...project.parts].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));

  // إن وُجد لون صبغة (لقشر البصل الملوّن)، نرسم على لوحة مؤقتة ثم ندمجها
  let targetCtx = ctx;
  let offCanvas = null;
  if (tint) {
    offCanvas = document.createElement('canvas');
    offCanvas.width = ctx.canvas.width || 800;
    offCanvas.height = ctx.canvas.height || 800;
    targetCtx = offCanvas.getContext('2d');
    targetCtx.setTransform(ctx.getTransform());
  }

  targetCtx.save();
  targetCtx.globalAlpha = offCanvas ? 1 : clamp(alpha, 0, 1);

  for (const part of parts) {
    if (part.visible === false) continue;
    const partAlpha = part.opacity !== undefined ? clamp(part.opacity, 0, 1) : 1;
    if (partAlpha <= 0.005) continue;
    const img = getImage(part.imageData);
    if (!img) continue;

    targetCtx.save();
    targetCtx.globalAlpha *= partAlpha;

    if (part.mesh && part.mesh.vertices && part.mesh.vertices.length > 0 && part.mesh.triangles && part.mesh.triangles.length > 0) {
      const mOff = meshOffsetsMap && meshOffsetsMap[part.id] ? meshOffsetsMap[part.id] : null;
      const deformed = skinPartVertices(part, restBones, activeBones, mOff);
      const iw = img.naturalWidth || part.width;
      const ih = img.naturalHeight || part.height;
      const tris = part.mesh.triangles;
      for (let i = 0; i < tris.length; i += 3) {
        const i0 = tris[i];
        const i1 = tris[i + 1];
        const i2 = tris[i + 2];
        const v0 = part.mesh.vertices[i0];
        const v1 = part.mesh.vertices[i1];
        const v2 = part.mesh.vertices[i2];
        drawTexturedTriangle(
          targetCtx,
          img,
          deformed[i0],
          deformed[i1],
          deformed[i2],
          { x: v0.u * iw, y: v0.v * ih },
          { x: v1.u * iw, y: v1.v * ih },
          { x: v2.u * iw, y: v2.v * ih }
        );
      }
    } else {
      // رسم الجزء كصورة صلبة (مع اتباع العظمة المربوطة إن وجدت)
      targetCtx.save();
      let tx = part.x;
      let ty = part.y;
      let trot = part.rotation || 0;
      if (part.boneId && restBones.has(part.boneId) && activeBones.has(part.boneId)) {
        const rb = restBones.get(part.boneId);
        const pb = activeBones.get(part.boneId);
        const local = worldToLocal({ x: rb.startX, y: rb.startY }, rb.worldAngle, part.x, part.y);
        const moved = localToWorld({ x: pb.startX, y: pb.startY }, pb.worldAngle, local.x, local.y);
        tx = moved.x;
        ty = moved.y;
        trot = (part.rotation || 0) + (pb.worldAngle - rb.worldAngle);
      }
      targetCtx.translate(tx, ty);
      targetCtx.rotate(trot);
      targetCtx.scale(part.scaleX ?? 1, part.scaleY ?? 1);
      targetCtx.drawImage(img, -part.pivotX * part.width, -part.pivotY * part.height, part.width, part.height);
      if (selectedPartId === part.id) {
        targetCtx.strokeStyle = '#2563eb';
        targetCtx.lineWidth = 2;
        targetCtx.strokeRect(-part.pivotX * part.width, -part.pivotY * part.height, part.width, part.height);
      }
      targetCtx.restore();
    }

    targetCtx.restore();
  }

  targetCtx.restore();

  if (offCanvas && tint) {
    targetCtx.save();
    targetCtx.setTransform(1, 0, 0, 1, 0, 0);
    targetCtx.globalCompositeOperation = 'source-atop';
    targetCtx.fillStyle = tint;
    targetCtx.fillRect(0, 0, offCanvas.width, offCanvas.height);
    targetCtx.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = clamp(alpha, 0, 1);
    ctx.drawImage(offCanvas, 0, 0);
    ctx.restore();
  }

  if (showBones) {
    drawBonesOverlay(ctx, project.bones, activeBones, selectedBoneId, 1);
  }
}

/**
 * رسم خطوط سرعة أنمي (Speed Lines) لمشاهد الحركة والصدمات
 */
export function drawSpeedLines(ctx, width, height, frame = 0, intensity = 0.5) {
  const count = Math.round(28 + intensity * 44);
  const cx = width / 2;
  const cy = height / 2;
  const maxR = Math.hypot(cx, cy) * 1.1;
  const innerBase = Math.min(width, height) * (0.36 - intensity * 0.1);

  ctx.save();
  ctx.fillStyle = `rgba(24, 24, 27, ${clamp(0.18 + intensity * 0.32, 0.15, 0.6)})`;
  for (let i = 0; i < count; i++) {
    const seed = Math.sin((i + 1) * 12.9898 + frame * 78.233) * 43758.5453;
    const rand = seed - Math.floor(seed);
    const angle = (i / count) * Math.PI * 2 + (rand - 0.5) * 0.08;
    const spread = 0.008 + rand * 0.018;
    const innerR = innerBase * (0.8 + rand * 0.45);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * innerR, cy + Math.sin(angle) * innerR);
    ctx.lineTo(cx + Math.cos(angle - spread) * maxR, cy + Math.sin(angle - spread) * maxR);
    ctx.lineTo(cx + Math.cos(angle + spread) * maxR, cy + Math.sin(angle + spread) * maxR);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/**
 * إزاحة اهتزاز كاميرا حتمية لمشاهد الصدمات في الأنمي
 */
export function getCameraShakeOffset(frame, amount = 0) {
  if (!amount || amount <= 0) return { dx: 0, dy: 0 };
  const sx = Math.sin(frame * 12.7 + 1.3) * amount;
  const sy = Math.cos(frame * 19.3 + 2.7) * amount;
  return { dx: sx, dy: sy };
}

/**
 * رسم شكل الهيكل العظمي على اللوحة
 */
export function drawBonesOverlay(ctx, bones, worldBones, selectedBoneId = null, zoom = 1) {
  const s = 1 / Math.max(0.1, zoom);
  for (const b of bones) {
    const wb = worldBones.get(b.id);
    if (!wb) continue;
    const isSel = b.id === selectedBoneId;
    const dx = wb.endX - wb.startX;
    const dy = wb.endY - wb.startY;
    const len = Math.hypot(dx, dy);
    const nx = len > 0 ? -dy / len : 0;
    const ny = len > 0 ? dx / len : 1;
    const halfW = Math.min(10 * s, Math.max(4 * s, len * 0.14));

    const midX = wb.startX + dx * 0.22;
    const midY = wb.startY + dy * 0.22;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(wb.startX, wb.startY);
    ctx.lineTo(midX + nx * halfW, midY + ny * halfW);
    ctx.lineTo(wb.endX, wb.endY);
    ctx.lineTo(midX - nx * halfW, midY - ny * halfW);
    ctx.closePath();

    ctx.fillStyle = isSel ? 'rgba(37, 99, 235, 0.35)' : 'rgba(24, 24, 27, 0.18)';
    ctx.strokeStyle = isSel ? '#2563eb' : '#18181b';
    ctx.lineWidth = (isSel ? 2.2 : 1.4) * s;
    ctx.fill();
    ctx.stroke();

    // نقطة المفصل
    ctx.beginPath();
    ctx.arc(wb.startX, wb.startY, (isSel ? 5.5 : 4) * s, 0, Math.PI * 2);
    ctx.fillStyle = isSel ? '#2563eb' : '#ffffff';
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }
}

/**
 * تهيئة PixiJS WebGL كطبقة متوفرة للتطبيق (إن كان مدعومًا)
 */
export function hasPixiWebGL() {
  return typeof window !== 'undefined' && typeof window.PIXI !== 'undefined';
}

export function createPixiStage(containerEl, width, height) {
  if (!hasPixiWebGL()) return null;
  try {
    const app = new window.PIXI.Application({
      width,
      height,
      backgroundAlpha: 0,
      antialias: true,
      preserveDrawingBuffer: true
    });
    containerEl.appendChild(app.view);
    return app;
  } catch {
    return null;
  }
}

/* ---------- الربط التلقائي للأجزاء بالعظام ---------- */

function alphaSampler(img) {
  const c = document.createElement('canvas');
  c.width = Math.min(256, img.naturalWidth);
  c.height = Math.min(256, img.naturalHeight);
  const x = c.getContext('2d', { willReadFrequently: true });
  x.drawImage(img, 0, 0, c.width, c.height);
  const data = x.getImageData(0, 0, c.width, c.height).data;
  return (u, v) => u >= 0 && u < 1 && v >= 0 && v < 1 &&
    data[(Math.floor(v * c.height) * c.width + Math.floor(u * c.width)) * 4 + 3] > 12;
}

/**
 * يعطي كل عظمة للجزء العلوي الذي تمر فوقه.
 * عظمة واحدة: ربط صلب. أكثر من عظمة: شبكة وأوزان تلقائية لينثني الجزء.
 * لا يلمس الأجزاء التي ربطها المستخدم يدويًا أو عدّل أوزانها.
 */
export async function autoBind(project) {
  await preloadImages(project);
  const world = computeWorldBones(project.bones);
  const isManual = (p) => p.autoBound !== true && (p.boneId || (p.weights || []).some((w) => w.length));
  const parts = project.parts
    .filter((p) => p.visible !== false && getImage(p.imageData))
    .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
  const samplers = new Map(parts.map((p) => [p.id, alphaSampler(getImage(p.imageData))]));
  const owned = new Map(parts.map((p) => [p.id, []]));

  for (const bone of project.bones) {
    const wb = world.get(bone.id);
    let best = null;
    let bestHits = 0;
    for (const p of parts) {
      let hits = 0;
      for (let i = 1; i < 10; i++) {
        const wx = lerp(wb.startX, wb.endX, i / 10);
        const wy = lerp(wb.startY, wb.endY, i / 10);
        const l = worldToLocal({ x: p.x, y: p.y }, p.rotation || 0, wx, wy);
        const u = l.x / (p.scaleX || 1) / p.width + p.pivotX;
        const v = l.y / (p.scaleY || 1) / p.height + p.pivotY;
        if (samplers.get(p.id)(u, v)) hits++;
      }
      if (hits > bestHits) { bestHits = hits; best = p; }
    }
    if (best) owned.get(best.id).push(wb);
  }

  for (const p of parts) {
    if (isManual(p)) continue;
    const bones = owned.get(p.id);
    if (bones.length === 0) {
      if (p.autoBound) { p.boneId = null; p.weights = []; p.autoBound = false; }
      continue;
    }
    p.autoBound = true;
    if (bones.length === 1) {
      p.boneId = bones[0].id;
      p.weights = [];
      continue;
    }
    p.boneId = null;
    if (!p.mesh || (p.mesh.density || 0) < 14) p.mesh = generateMeshFromAlpha(getImage(p.imageData), 16);
    p.weights = computeAutoWeights(p.mesh.vertices.map((v) => partLocalToWorld(p, v.x, v.y)), bones, 4);
  }
}

/** أقرب عظمة على طول جسمها كله وليس عند طرفيها فقط */
export function pickBone(bones, world, x, y, radius) {
  let best = null;
  let bestD = radius;
  for (const bone of bones) {
    const wb = world.get(bone.id);
    if (!wb) continue;
    const d = pointToSegmentDistance(x, y, wb.startX, wb.startY, wb.endX, wb.endY);
    // عند المفاصل المشتركة تفوز العظمة الابنة (تأتي لاحقًا)
    if (d <= bestD) { bestD = d; best = { bone, wb, atRoot: !bone.parentId && Math.hypot(x - wb.startX, y - wb.startY) < radius * 0.8 }; }
  }
  return best;
}

/** إظهار الشخصية كاملة داخل اللوحة */
export function fitView(viewport, project, width, height) {
  const pts = [];
  for (const p of project.parts) {
    for (const [x, y] of [[0, 0], [p.width, 0], [0, p.height], [p.width, p.height]]) pts.push(partLocalToWorld(p, x, y));
  }
  for (const wb of computeWorldBones(project.bones).values()) {
    pts.push({ x: wb.startX, y: wb.startY }, { x: wb.endX, y: wb.endY });
  }
  if (!pts.length) return;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const w = Math.max(...xs) - Math.min(...xs);
  const h = Math.max(...ys) - Math.min(...ys);
  viewport.reset(Math.min(...xs) + w / 2, Math.min(...ys) + h / 2,
    clamp(Math.min(width / (w * 1.15 || 1), height / (h * 1.15 || 1)), viewport.minZoom, 3));
}
