/**
 * نموذج البيانات الموحد للتطبيق (Schema Version 1)
 * لا يُغيَّر هذا النموذج دون تنبيه المستخدم.
 *
 * Project: {
 *   id, schemaVersion, name, aspectRatio, width, height, fps,
 *   createdAt, updatedAt, thumbnail (dataURL | null),
 *   parts: Part[],
 *   bones: Bone[],
 *   ikConstraints: IKConstraint[],
 *   animations: Animation[],
 *   scenes: Scene[]
 * }
 *
 * Part: {
 *   id, name, imageData (dataURL), width, height,
 *   x, y, rotation, scaleX, scaleY,
 *   pivotX (0..1), pivotY (0..1),
 *   zIndex, visible, boneId (string|null),
 *   mesh: { vertices: [{x,y,u,v}], triangles: [i0,i1,i2], density: number } | null,
 *   weights: Array<Array<{ boneId: string, weight: number }>> // حد أقصى 4 عظام لكل نقطة
 * }
 *
 * Bone: {
 *   id, name, parentId (string|null),
 *   x, y,          // الإحداثي المحلي بالنسبة للأب (أو العالمي للجذر) في وضع الراحة
 *   rotation,      // الزاوية المحلية بالراديان في وضع الراحة
 *   length,        // طول العظمة
 *   minAngle, maxAngle, // حدود الزاوية بالدرجات (null = بلا حد)
 *   color
 * }
 *
 * IKConstraint: {
 *   id, name,
 *   boneAId, boneBId, // سلسلة من عظمتين (boneB ابن boneA)
 *   targetX, targetY, // هدف IK في الإحداثيات العالمية
 *   bendDir (1 | -1), // اتجاه الانثناء
 *   enabled: boolean
 * }
 *
 * Animation: {
 *   id, name, durationFrames, fps,
 *   tracks: {
 *     [boneId]: [{ frame, x, y, rotation, interpolation: 'linear'|'easeIn'|'easeOut'|'step' }]
 *   },
 *   meshTracks: {
 *     [partId]: [{ frame, offsets: [{dx,dy}], interpolation }]
 *   }
 * }
 *
 * Scene: {
 *   id, name, durationFrames,
 *   background: { color, imageData (dataURL|null) },
 *   actors: [{
 *     id, name, animationId (string|null), startFrame, loop,
 *     x, y, scale, flipX,
 *     path: [{ frame, x, y, interpolation }]
 *   }],
 *   cameraKeys: [{ frame, x, y, zoom, interpolation }],
 *   audio: { name, mimeType, dataUrl, peaks: number[], durationSec, startFrame } | null
 * }
 */

export const SCHEMA_VERSION = 1;

export const ASPECT_PRESETS = {
  '9:16': { width: 720, height: 1280, label: '9:16 (عمودي للهاتف)' },
  '16:9': { width: 1280, height: 720, label: '16:9 (أفقي)' },
  '1:1': { width: 1080, height: 1080, label: '1:1 (مربع)' }
};

export const INTERPOLATION_TYPES = {
  linear: 'خطي',
  easeIn: 'تسارع',
  easeOut: 'تباطؤ',
  step: 'ثابت'
};

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export function createProject({ name = 'مشروع جديد', aspectRatio = '9:16', fps = 24 } = {}) {
  const preset = ASPECT_PRESETS[aspectRatio] || ASPECT_PRESETS['9:16'];
  const now = new Date().toISOString();
  return {
    id: uid('proj'),
    schemaVersion: SCHEMA_VERSION,
    name: String(name).trim() || 'مشروع جديد',
    aspectRatio,
    width: preset.width,
    height: preset.height,
    fps: Math.max(1, Math.min(60, Number(fps) || 24)),
    createdAt: now,
    updatedAt: now,
    thumbnail: null,
    parts: [],
    bones: [],
    ikConstraints: [],
    animations: [],
    scenes: [createScene({ name: 'المشهد 1', durationFrames: (Number(fps) || 24) * 3 })]
  };
}

export function createPart({ name = 'جزء', imageData = '', width = 100, height = 100, zIndex = 0 } = {}) {
  return {
    id: uid('part'),
    name,
    imageData,
    width,
    height,
    x: 0,
    y: 0,
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    pivotX: 0.5,
    pivotY: 0.5,
    zIndex,
    visible: true,
    boneId: null,
    mesh: null,
    weights: []
  };
}

export function createBone({ name = 'عظمة', parentId = null, x = 0, y = 0, rotation = 0, length = 80 } = {}) {
  return {
    id: uid('bone'),
    name,
    parentId,
    x,
    y,
    rotation,
    length: Math.max(10, length),
    minAngle: null,
    maxAngle: null,
    color: '#2563eb'
  };
}

export function createIKConstraint({ name = 'IK', boneAId, boneBId, targetX = 0, targetY = 0, bendDir = 1 } = {}) {
  return {
    id: uid('ik'),
    name,
    boneAId,
    boneBId,
    targetX,
    targetY,
    bendDir: bendDir >= 0 ? 1 : -1,
    enabled: true
  };
}

export function createAnimation({ name = 'حركة جديدة', durationFrames = 48, fps = 24 } = {}) {
  return {
    id: uid('anim'),
    name,
    durationFrames: Math.max(2, Number(durationFrames) || 48),
    fps: Math.max(1, Number(fps) || 24),
    tracks: {},
    meshTracks: {}
  };
}

export function createScene({ name = 'المشهد 1', durationFrames = 72 } = {}) {
  return {
    id: uid('scene'),
    name,
    durationFrames: Math.max(2, Number(durationFrames) || 72),
    background: {
      color: '#e4e4e7',
      imageData: null
    },
    actors: [],
    cameraKeys: [
      { frame: 0, x: 0, y: 0, zoom: 1, interpolation: 'linear' }
    ],
    audio: null
  };
}

export function createActor({ name = 'شخصية', animationId = null, startFrame = 0, x = 0, y = 0 } = {}) {
  return {
    id: uid('actor'),
    name,
    animationId,
    startFrame: Math.max(0, Number(startFrame) || 0),
    loop: true,
    x,
    y,
    scale: 1,
    flipX: false,
    path: [{ frame: Math.max(0, Number(startFrame) || 0), x, y, interpolation: 'linear' }]
  };
}

export function ensureProjectIntegrity(project) {
  if (!project || typeof project !== 'object') return null;
  project.schemaVersion = SCHEMA_VERSION;
  if (!Array.isArray(project.parts)) project.parts = [];
  if (!Array.isArray(project.bones)) project.bones = [];
  if (!Array.isArray(project.ikConstraints)) project.ikConstraints = [];
  if (!Array.isArray(project.animations)) project.animations = [];
  if (!Array.isArray(project.scenes) || project.scenes.length === 0) {
    project.scenes = [createScene({ name: 'المشهد 1', durationFrames: (project.fps || 24) * 3 })];
  }
  return project;
}
