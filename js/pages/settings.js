import { icon } from '../icons.js';
import {
  clearAllData,
  estimateStorageUsage,
  exportProjectToJson,
  getActiveProject,
  getTheme,
  importProjectFromJson,
  setActiveProjectId,
  setTheme
} from '../db.js';
import {
  confirmDialog,
  downloadBlob,
  escapeHtml,
  formatBytes,
  initShell,
  toast
} from '../ui.js';

const main = document.getElementById('main-content');

async function boot() {
  await initShell({
    activePage: 'settings',
    title: 'الإعدادات'
  });
  await render();
}

async function render() {
  const project = await getActiveProject();
  const theme = await getTheme();
  const stats = await estimateStorageUsage();

  main.innerHTML = `
    <div class="container">
      <div class="panel stack">
        <h2 class="panel-title">المظهر</h2>
        <div class="grid-2">
          <button type="button" class="btn ${theme === 'light' ? 'btn-active' : ''}" id="btn-theme-light">
            ${icon('sun', 18)} الوضع الفاتح
          </button>
          <button type="button" class="btn ${theme === 'dark' ? 'btn-active' : ''}" id="btn-theme-dark">
            ${icon('moon', 18)} الوضع الداكن
          </button>
        </div>
      </div>

      <div class="panel stack">
        <h2 class="panel-title">تصدير واستيراد المشروع</h2>
        <div class="text-sm text-muted">
          ${project ? `المشروع المفتوح حاليًا: <strong>${escapeHtml(project.name)}</strong>` : 'لا يوجد مشروع مفتوح حاليًا.'}
        </div>
        <div class="grid-2">
          <button type="button" class="btn btn-primary" id="btn-export-json" ${project ? '' : 'disabled'}>
            ${icon('download', 18)} تصدير ملف واحد
          </button>
          <label class="btn" for="inp-import-json" style="cursor:pointer">
            ${icon('upload', 18)} استيراد مشروع
          </label>
          <input type="file" id="inp-import-json" accept="application/json,.json" class="hidden">
        </div>
      </div>

      <div class="panel stack">
        <h2 class="panel-title">المساحة المستخدمة</h2>
        <div class="grid-2">
          <div class="notice">
            <div class="text-xs text-muted">عدد المشاريع</div>
            <strong class="tabular">${stats.projectCount}</strong>
          </div>
          <div class="notice">
            <div class="text-xs text-muted">حجم بيانات المشاريع</div>
            <strong class="tabular">${formatBytes(stats.approxBytes)}</strong>
          </div>
        </div>
        ${stats.usage !== null && stats.quota !== null ? `
          <div class="text-xs text-muted tabular">
            استخدام تخزين المتصفح: ${formatBytes(stats.usage)} من ${formatBytes(stats.quota)}
          </div>
        ` : ''}
      </div>

      <div class="panel stack">
        <h2 class="panel-title">البيانات المحلية</h2>
        <div class="notice notice-danger">
          حذف جميع البيانات سيزيل كل المشاريع والصور والحركات المحفوظة في هذا الجهاز نهائيًا.
        </div>
        <button type="button" class="btn btn-danger" id="btn-clear-all">
          ${icon('trash', 18)} حذف كل البيانات
        </button>
      </div>

      <div class="text-xs text-muted" style="text-align:center;padding:8px">
        التحريك بالعظام · إصدار النموذج 1 · يعمل دون إنترنت (PixiJS + IndexedDB + Capacitor)
      </div>
    </div>
  `;

  document.getElementById('btn-theme-light').addEventListener('click', async () => {
    await setTheme('light');
    render();
  });

  document.getElementById('btn-theme-dark').addEventListener('click', async () => {
    await setTheme('dark');
    render();
  });

  document.getElementById('btn-export-json').addEventListener('click', async () => {
    if (!project) return;
    const json = await exportProjectToJson(project);
    downloadBlob(new Blob([json], { type: 'application/json' }), `${project.name}.boneproj.json`);
    toast('تم تصدير المشروع إلى ملف واحد');
  });

  document.getElementById('inp-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const imported = await importProjectFromJson(text);
      await setActiveProjectId(imported.id);
      toast(`تم استيراد المشروع: ${imported.name}`);
      await render();
    } catch (err) {
      toast(`تعذّر الاستيراد: ${err.message || err}`);
    }
  });

  document.getElementById('btn-clear-all').addEventListener('click', async () => {
    const first = await confirmDialog({
      title: 'تأكيد أول: حذف كل البيانات',
      message: 'هل أنت متأكد من رغبتك في حذف جميع المشاريع والبيانات المحفوظة؟',
      confirmText: 'متابعة',
      danger: true
    });
    if (!first) return;

    const second = await confirmDialog({
      title: 'تأكيد نهائي: لا يمكن التراجع',
      message: 'سيتم مسح قاعدة البيانات المحلية بالكامل الآن. هل تؤكد الحذف النهائي؟',
      confirmText: 'نعم، احذف كل شيء',
      danger: true
    });
    if (!second) return;

    await clearAllData();
    toast('تم حذف جميع البيانات');
    await render();
  });
}

boot();
