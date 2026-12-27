import { icon } from '../icons.js';
import { ASPECT_PRESETS, createProject } from '../model.js';
import {
  deleteProject,
  duplicateProject,
  listProjects,
  saveProject,
  setActiveProjectId
} from '../db.js';
import {
  confirmDialog,
  escapeHtml,
  formatDate,
  initShell,
  promptDialog,
  showModal,
  toast
} from '../ui.js';

const main = document.getElementById('main-content');

async function boot() {
  await initShell({
    activePage: 'projects',
    title: 'المشاريع',
    headerEndHtml: `<button type="button" class="btn btn-primary btn-sm" id="btn-new-top">${icon('plus', 18)} مشروع جديد</button>`
  });

  document.getElementById('btn-new-top')?.addEventListener('click', openNewProjectModal);
  await renderList();
}

async function renderList() {
  const projects = await listProjects();

  if (projects.length === 0) {
    main.innerHTML = `
      <div class="container">
        <div class="empty-state">
          <p>لا توجد مشاريع محفوظة بعد.</p>
          <div class="row" style="justify-content:center">
            <button type="button" class="btn btn-primary" id="btn-new-empty">${icon('plus', 18)} إنشاء مشروع جديد</button>
            <a href="tutorial.html" class="btn">شرح البداية السريعة</a>
          </div>
        </div>
      </div>
    `;
    document.getElementById('btn-new-empty')?.addEventListener('click', openNewProjectModal);
    return;
  }

  main.innerHTML = `
    <div class="container">
      <div class="row-between">
        <span class="text-sm text-muted tabular">المشاريع (${projects.length})</span>
        <a href="tutorial.html" class="btn btn-sm">شرح خطوة بخطوة</a>
      </div>
      <div class="project-list" id="project-list">
        ${projects.map((p) => `
          <div class="project-item" data-id="${escapeHtml(p.id)}">
            <div class="project-thumb" data-action="open" title="فتح المشروع">
              ${p.thumbnail ? `<img src="${p.thumbnail}" alt="${escapeHtml(p.name)}">` : icon('image', 24)}
            </div>
            <div class="project-info" data-action="open">
              <div class="project-name">${escapeHtml(p.name)}</div>
              <div class="project-meta tabular">${escapeHtml(p.aspectRatio)} · ${p.fps} إطار/ث · ${formatDate(p.updatedAt)}</div>
            </div>
            <div class="project-actions">
              <button type="button" class="btn btn-icon btn-ghost" data-action="rename" title="إعادة تسمية" aria-label="إعادة تسمية">${icon('edit', 18)}</button>
              <button type="button" class="btn btn-icon btn-ghost" data-action="duplicate" title="نسخ" aria-label="نسخ">${icon('copy', 18)}</button>
              <button type="button" class="btn btn-icon btn-ghost" data-action="delete" title="حذف" aria-label="حذف" style="color:var(--danger)">${icon('trash', 18)}</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;

  const listEl = document.getElementById('project-list');
  listEl.querySelectorAll('.project-item').forEach((item) => {
    const id = item.dataset.id;
    const proj = projects.find((x) => x.id === id);

    item.querySelectorAll('[data-action="open"]').forEach((el) => {
      el.addEventListener('click', async () => {
        await setActiveProjectId(id);
        location.href = `parts.html?project=${encodeURIComponent(id)}`;
      });
    });

    item.querySelector('[data-action="rename"]')?.addEventListener('click', async () => {
      const nextName = await promptDialog({
        title: 'إعادة تسمية المشروع',
        label: 'اسم المشروع',
        value: proj.name,
        confirmText: 'حفظ'
      });
      if (!nextName) return;
      proj.name = nextName;
      await saveProject(proj);
      toast('تم تغيير اسم المشروع');
      await renderList();
    });

    item.querySelector('[data-action="duplicate"]')?.addEventListener('click', async () => {
      await duplicateProject(id);
      toast('تم نسخ المشروع');
      await renderList();
    });

    item.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
      const ok = await confirmDialog({
        title: 'حذف المشروع',
        message: `هل تريد حذف المشروع "${proj.name}" نهائيًا؟`,
        confirmText: 'حذف',
        danger: true
      });
      if (!ok) return;
      await deleteProject(id);
      toast('تم حذف المشروع');
      await renderList();
    });
  });
}

async function openNewProjectModal() {
  const aspectOptions = Object.entries(ASPECT_PRESETS)
    .map(([k, v]) => `<option value="${k}">${escapeHtml(v.label)}</option>`)
    .join('');

  const created = await showModal({
    title: 'مشروع جديد',
    confirmText: 'إنشاء',
    bodyHtml: `
      <div class="field">
        <label for="np-name">اسم المشروع</label>
        <input id="np-name" class="input" type="text" placeholder="مثال: شخصية البطل" autocomplete="off">
      </div>
      <div class="field">
        <label for="np-aspect">المقاس</label>
        <select id="np-aspect" class="select">${aspectOptions}</select>
      </div>
      <div class="field">
        <label for="np-fps">عدد الإطارات في الثانية (FPS)</label>
        <input id="np-fps" class="input tabular" type="number" min="1" max="60" value="24">
      </div>
    `,
    onConfirm: async (el) => {
      const name = el.querySelector('#np-name').value.trim();
      if (!name) {
        toast('أدخل اسم المشروع');
        return false;
      }
      const aspectRatio = el.querySelector('#np-aspect').value;
      const fps = Number(el.querySelector('#np-fps').value) || 24;
      const project = createProject({ name, aspectRatio, fps });
      await saveProject(project);
      await setActiveProjectId(project.id);
      return project;
    }
  });

  if (created) {
    toast('تم إنشاء المشروع');
    location.href = `parts.html?project=${encodeURIComponent(created.id)}`;
  }
}

boot();
