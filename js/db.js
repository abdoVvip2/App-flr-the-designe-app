/**
 * طبقة التخزين المحلية (IndexedDB) + إدارة التراجع والإعادة + النسخ الاحتياطي
 */
import { ensureProjectIntegrity, uid, SCHEMA_VERSION } from './model.js';

const DB_NAME = 'bone_animator_db';
const DB_VERSION = 1;
const STORE_PROJECTS = 'projects';
const STORE_META = 'meta';

let dbPromise = null;

function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const store = db.createObjectStore(STORE_PROJECTS, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

export async function listProjects() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const store = tx.objectStore(STORE_PROJECTS);
    const req = store.getAll();
    req.onsuccess = () => {
      const rows = (req.result || []).map(ensureProjectIntegrity).filter(Boolean);
      rows.sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
      resolve(rows);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function getProject(id) {
  if (!id) return null;
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readonly');
    const req = tx.objectStore(STORE_PROJECTS).get(id);
    req.onsuccess = () => resolve(ensureProjectIntegrity(req.result || null));
    req.onerror = () => reject(req.error);
  });
}

export async function saveProject(project) {
  const db = await openDB();
  project.updatedAt = new Date().toISOString();
  ensureProjectIntegrity(project);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).put(project);
    tx.oncomplete = () => resolve(project);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteProject(id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_PROJECTS, 'readwrite');
    tx.objectStore(STORE_PROJECTS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function duplicateProject(id) {
  const src = await getProject(id);
  if (!src) return null;
  const copy = structuredClone(src);
  const now = new Date().toISOString();
  copy.id = uid('proj');
  copy.name = `${src.name} (نسخة)`;
  copy.createdAt = now;
  copy.updatedAt = now;
  await saveProject(copy);
  return copy;
}

export async function setMeta(key, value) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    tx.objectStore(STORE_META).put({ key, value });
    tx.oncomplete = () => resolve(value);
    tx.onerror = () => reject(tx.error);
  });
}

export async function getMeta(key, fallback = null) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).get(key);
    req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
    req.onerror = () => reject(req.error);
  });
}

export async function getActiveProjectId() {
  const params = new URLSearchParams(location.search);
  const qId = params.get('project');
  if (qId) {
    await setMeta('activeProjectId', qId);
    return qId;
  }
  return getMeta('activeProjectId', null);
}

export async function setActiveProjectId(id) {
  return setMeta('activeProjectId', id);
}

export async function getActiveProject() {
  const id = await getActiveProjectId();
  if (!id) return null;
  return getProject(id);
}

export async function getTheme() {
  return getMeta('theme', 'light');
}

export async function setTheme(theme) {
  const val = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', val);
  localStorage.setItem('ba_theme', val);
  return setMeta('theme', val);
}

export async function estimateStorageUsage() {
  let approxBytes = 0;
  const projects = await listProjects();
  try {
    approxBytes = new Blob([JSON.stringify(projects)]).size;
  } catch {
    approxBytes = 0;
  }
  let quota = null;
  let usage = null;
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      quota = est.quota ?? null;
      usage = est.usage ?? null;
    } catch {
      // تجاهل
    }
  }
  return { projectCount: projects.length, approxBytes, quota, usage };
}

export async function exportProjectToJson(project) {
  return JSON.stringify({
    app: 'bone-animator',
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    project
  });
}

export async function importProjectFromJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  const proj = parsed && parsed.project ? parsed.project : parsed;
  if (!proj || typeof proj !== 'object' || !proj.name) {
    throw new Error('ملف المشروع غير صالح.');
  }
  const copy = ensureProjectIntegrity(structuredClone(proj));
  copy.id = uid('proj');
  copy.updatedAt = new Date().toISOString();
  await saveProject(copy);
  return copy;
}

export async function clearAllData() {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([STORE_PROJECTS, STORE_META], 'readwrite');
    tx.objectStore(STORE_PROJECTS).clear();
    tx.objectStore(STORE_META).clear();
    tx.oncomplete = () => {
      localStorage.removeItem('ba_theme');
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

/**
 * مدير سجل التراجع والإعادة (Undo/Redo History)
 */
export class HistoryManager {
  constructor(limit = 40) {
    this.limit = limit;
    this.undoStack = [];
    this.redoStack = [];
    this.onChange = null;
  }

  snapshot(data) {
    return JSON.stringify(data);
  }

  push(data) {
    const snap = this.snapshot(data);
    if (this.undoStack.length > 0 && this.undoStack[this.undoStack.length - 1] === snap) {
      return;
    }
    this.undoStack.push(snap);
    if (this.undoStack.length > this.limit) this.undoStack.shift();
    this.redoStack = [];
    this._emit();
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo(currentData) {
    if (!this.canUndo()) return null;
    this.redoStack.push(this.snapshot(currentData));
    const prev = this.undoStack.pop();
    this._emit();
    return JSON.parse(prev);
  }

  redo(currentData) {
    if (!this.canRedo()) return null;
    this.undoStack.push(this.snapshot(currentData));
    const next = this.redoStack.pop();
    this._emit();
    return JSON.parse(next);
  }

  clear() {
    this.undoStack = [];
    this.redoStack = [];
    this._emit();
  }

  _emit() {
    if (typeof this.onChange === 'function') {
      this.onChange(this.canUndo(), this.canRedo());
    }
  }
}
