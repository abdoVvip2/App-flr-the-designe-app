/**
 * أدوات رياضية: التحويلات ثنائية الأبعاد، الاستيفاء، الحركية العكسية (IK)،
 * توليد الشبكة من حدود الشفافية، وحساب الأوزان التلقائي (حد أقصى 4 عظام).
 */

export const DEG2RAD = Math.PI / 180;
export const RAD2DEG = 180 / Math.PI;

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function lerpAngle(a, b, t) {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}

export function normalizeAngle(rad) {
  let a = rad % (Math.PI * 2);
  if (a > Math.PI) a -= Math.PI * 2;
  if (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function applyEasing(t, type = 'linear') {
  const x = clamp(t, 0, 1);
  switch (type) {
    case 'easeIn':
      return x * x;
    case 'easeOut':
      return 1 - (1 - x) * (1 - x);
    case 'step':
      return x < 1 ? 0 : 1;
    case 'linear':
    default:
      return x;
  }
}

export function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * المسافة من نقطة (px, py) إلى قطعة مستقيمة (ax, ay) -> (bx, by)
 */
export function pointToSegmentDistance(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const c1 = wx * vx + wy * vy;
  if (c1 <= 0) return Math.hypot(px - ax, py - ay);
  const c2 = vx * vx + vy * vy;
  if (c2 <= c1) return Math.hypot(px - bx, py - by);
  const b = c1 / c2;
  return Math.hypot(px - (ax + b * vx), py - (ay + b * vy));
}

/**
 * تحويل نقطة من الفضاء المحلي للعظمة إلى العالمي
 */
export function localToWorld(origin, angle, lx, ly) {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: origin.x + lx * c - ly * s,
    y: origin.y + lx * s + ly * c
  };
}

export function worldToLocal(origin, angle, wx, wy) {
  const dx = wx - origin.x;
  const dy = wy - origin.y;
  const c = Math.cos(-angle);
  const s = Math.sin(-angle);
  return {
    x: dx * c - dy * s,
    y: dx * s + dy * c
  };
}

/**
 * حل الحركية العكسية لسلسلة من عظمتين (Two-Bone Analytical IK Solver)
 */
export function solveTwoBoneIK(rootX, rootY, lenA, lenB, targetX, targetY, bendDir = 1) {
  const dx = targetX - rootX;
  const dy = targetY - rootY;
  const maxReach = Math.max(0.001, lenA + lenB - 0.001);
  const minReach = Math.max(0.001, Math.abs(lenA - lenB) + 0.001);
  const d = clamp(Math.hypot(dx, dy), minReach, maxReach);
  const baseAngle = Math.atan2(dy, dx);

  const cosA = clamp((lenA * lenA + d * d - lenB * lenB) / (2 * lenA * d), -1, 1);
  const angleA = Math.acos(cosA);

  const cosB = clamp((lenA * lenA + lenB * lenB - d * d) / (2 * lenA * lenB), -1, 1);
  const interiorB = Math.acos(cosB);

  const worldAngleA = baseAngle + bendDir * angleA;
  const localAngleB = bendDir * (interiorB - Math.PI);

  return {
    worldAngleA,
    localAngleB
  };
}

/**
 * توليد شبكة مثلثات تلقائية من حدود شفافية صورة الجزء
 * @param {HTMLImageElement} img
 * @param {number} density - عدد الأعمدة/الصفوف التقريبي (4..18)
 * @param {number} alphaThreshold - حد الشفافية (1..255)
 * @returns {{ vertices: Array<{x,y,u,v}>, triangles: number[], density: number }}
 */
export function generateMeshFromAlpha(img, density = 8, alphaThreshold = 12) {
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const maxSide = Math.max(w, h);
  const cols = clamp(Math.round((w / maxSide) * density), 3, 20);
  const rows = clamp(Math.round((h / maxSide) * density), 3, 20);

  // قراءة قناة الشفافية على لوحة مصغرة للأداء
  const sampleW = Math.min(256, w);
  const sampleH = Math.min(256, h);
  const off = document.createElement('canvas');
  off.width = sampleW;
  off.height = sampleH;
  const ctx = off.getContext('2d');
  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const imgData = ctx.getImageData(0, 0, sampleW, sampleH).data;

  const cellHasOpaque = (c, r) => {
    const x0 = Math.floor((c / cols) * sampleW);
    const x1 = Math.max(x0 + 1, Math.floor(((c + 1) / cols) * sampleW));
    const y0 = Math.floor((r / rows) * sampleH);
    const y1 = Math.max(y0 + 1, Math.floor(((r + 1) / rows) * sampleH));
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const a = imgData[(y * sampleW + x) * 4 + 3];
        if (a > alphaThreshold) return true;
      }
    }
    return false;
  };

  // بناء شبكة خلايا فعالة
  const activeCell = [];
  let anyActive = false;
  for (let r = 0; r < rows; r++) {
    const rowArr = [];
    for (let c = 0; c < cols; c++) {
      const active = cellHasOpaque(c, r);
      rowArr.push(active);
      if (active) anyActive = true;
    }
    activeCell.push(rowArr);
  }

  // إذا كانت الصورة شفافة بالكامل نعيد شبكة مستطيلة بسيطة
  if (!anyActive) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        activeCell[r][c] = true;
      }
    }
  }

  // إنشاء الرؤوس المستخدمة فقط
  const vertMap = new Map();
  const vertices = [];
  const triangles = [];

  const getVertIndex = (c, r) => {
    const key = `${c}_${r}`;
    if (vertMap.has(key)) return vertMap.get(key);
    const u = c / cols;
    const v = r / rows;
    const idx = vertices.length;
    vertices.push({ x: u * w, y: v * h, u, v });
    vertMap.set(key, idx);
    return idx;
  };

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!activeCell[r][c]) continue;
      const i0 = getVertIndex(c, r);
      const i1 = getVertIndex(c + 1, r);
      const i2 = getVertIndex(c + 1, r + 1);
      const i3 = getVertIndex(c, r + 1);
      triangles.push(i0, i1, i2, i0, i2, i3);
    }
  }

  return { vertices, triangles, density };
}

/**
 * تطبيع أوزان نقطة بحيث لا تتجاوز 4 عظام ومجموعها = 1
 */
export function normalizeWeights(list) {
  const cleaned = list
    .filter((item) => item && item.boneId && item.weight > 0.0005)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 4);

  if (cleaned.length === 0) return [];
  const sum = cleaned.reduce((acc, item) => acc + item.weight, 0);
  if (sum <= 0) return [];
  return cleaned.map((item) => ({ boneId: item.boneId, weight: item.weight / sum }));
}

/**
 * توليد أوزان تلقائية لنقاط الشبكة حسب البعد عن العظام (حد أقصى 4 عظام/نقطة)
 * worldVertices: [{x, y}]
 * worldBones: [{id, startX, startY, endX, endY}]
 */
export function computeAutoWeights(worldVertices, worldBones, falloff = 2.0) {
  if (!worldBones || worldBones.length === 0) {
    return worldVertices.map(() => []);
  }
  return worldVertices.map((v) => {
    const ds = worldBones.map((b) => Math.max(4, pointToSegmentDistance(v.x, v.y, b.startX, b.startY, b.endX, b.endY)));
    const nearest = Math.min(...ds);
    // أوزان نسبية لأقرب عظمة: القيم المطلقة كانت تُحذف كلها للنقاط البعيدة
    const influences = worldBones.map((b, i) => ({ boneId: b.id, weight: Math.pow(nearest / ds[i], falloff) }));
    return normalizeWeights(influences);
  });
}

/**
 * تنعيم أوزان نقطة بناءً على جيرانها في المثلثات
 */
export function smoothVertexWeights(weights, triangles, vertexIndex, strength = 0.5) {
  const neighbors = new Set();
  for (let i = 0; i < triangles.length; i += 3) {
    const tri = [triangles[i], triangles[i + 1], triangles[i + 2]];
    if (tri.includes(vertexIndex)) {
      for (const n of tri) {
        if (n !== vertexIndex) neighbors.add(n);
      }
    }
  }
  if (neighbors.size === 0) return weights[vertexIndex] || [];

  const accum = new Map();
  const cur = weights[vertexIndex] || [];
  for (const item of cur) {
    accum.set(item.boneId, (accum.get(item.boneId) || 0) + item.weight * (1 - strength));
  }
  const nFactor = strength / neighbors.size;
  for (const nIdx of neighbors) {
    const nW = weights[nIdx] || [];
    for (const item of nW) {
      accum.set(item.boneId, (accum.get(item.boneId) || 0) + item.weight * nFactor);
    }
  }
  const merged = [];
  for (const [boneId, weight] of accum.entries()) {
    merged.push({ boneId, weight });
  }
  return normalizeWeights(merged);
}

/**
 * تدرج لوني لوزن العظمة (أزرق -> أصفر -> أحمر) لعرض الأوزان على اللوحة
 */
export function weightToColor(w) {
  const v = clamp(w, 0, 1);
  if (v < 0.01) return 'rgba(100,116,139,0.5)';
  if (v < 0.5) {
    const t = v * 2;
    const r = Math.round(lerp(37, 234, t));
    const g = Math.round(lerp(99, 179, t));
    const b = Math.round(lerp(235, 8, t));
    return `rgb(${r},${g},${b})`;
  } else {
    const t = (v - 0.5) * 2;
    const r = Math.round(lerp(234, 220, t));
    const g = Math.round(lerp(179, 38, t));
    const b = Math.round(lerp(8, 38, t));
    return `rgb(${r},${g},${b})`;
  }
}
