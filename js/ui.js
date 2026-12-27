/**
 * أدوات الواجهة المشتركة: الشريط العلوي، شريط التنقل السفلي، السمة (فاتح/داكن)،
 * النوافذ المنبثقة، الإشعارات، والتحكم بالتكبير والتحريك باللمس (Pan + Pinch Zoom).
 */
import { icon } from './icons.js';
import { getTheme, setTheme } from './db.js';

const NAV_ITEMS = [
  { id: 'projects', href: 'index.html', label: 'المشاريع', icon: 'folder' },
  { id: 'stick', href: 'stick.html', label: 'العصا', icon: 'bone' },
  { id: 'parts', href: 'parts.html', label: 'الأجزاء', icon: 'layers' },
  { id: 'rig', href: 'rig.html', label: 'العظام', icon: 'bone' },
  { id: 'mesh', href: 'mesh.html', label: 'الشبكة', icon: 'mesh' },
  { id: 'animate', href: 'animate.html', label: 'التحريك', icon: 'play' },
  { id: 'scene', href: 'scene.html', label: 'المشهد', icon: 'film' },
  { id: 'export', href: 'export.html', label: 'التصدير', icon: 'download' },
  { id: 'settings', href: 'settings.html', label: 'الإعدادات', icon: 'settings' }
];

const PAGE_TIPS = {
  projects: {
    title: 'مساعدة: المشاريع',
    steps: [
      'اضغط «مشروع جديد» واختر المقاس 9:16 للهاتف.',
      'اضغط على المشروع لفتحه والبدء في إضافة أجزاء شخصيتك.',
      'يمكنك إعادة تسمية أو نسخ أو حذف أي مشروع من الأيقونات الجانبية.'
    ]
  },
  parts: {
    title: 'مساعدة: الأجزاء',
    steps: [
      'اضغط «استيراد PNG» لإضافة صور الشخصية (رأس، جسم، يد، عين).',
      'اسحب بإصبعك لتحريك الجزء، واستخدم إصبعين لتكبير أو تصغير اللوحة.',
      'رتّب الطبقات بالسحب من المقبض الجانبي، أو انسخ الجزء لعمل اليد الثانية.'
    ]
  },
  rig: {
    title: 'مساعدة: العظام',
    steps: [
      'في وضع «إضافة عظمة»، اسحب بإصبعك فوق الجزء لإنشاء عظمة.',
      'اربط كل جزء بعظمته من القائمة بالأسفل.',
      'جرّب وضع «اختبار» وحرّك العظمة للتأكد من سلامة الربط.'
    ]
  },
  mesh: {
    title: 'مساعدة: الشبكة والأوزان',
    steps: [
      'هذه الخطوة اختيارية إذا كنت تريد ثني الأجزاء بنعومة (مثل الشعر أو اليد).',
      'اختر الجزء واضغط «توليد الشبكة» ثم «أوزان تلقائية».',
      'اختبر النتيجة فورًا من شريط «اختبار ثني العظمة».'
    ]
  },
  animate: {
    title: 'مساعدة: التحريك',
    steps: [
      'حرّك المؤشر في الشريط الزمني للإطار الذي تريده.',
      'دوّر العظمة على اللوحة — سيُضاف مفتاح الحركة تلقائيًا.',
      'للأنمي الكلاسيكي اختر «على 2» من الشريط الزمني، وفعّل «قشر البصل».'
    ]
  },
  scene: {
    title: 'مساعدة: المشهد',
    steps: [
      'اضغط «+ شخصية» وأضف الحركة التي صنعتها في صفحة التحريك.',
      'أضف خلفية أو ملف صوتي يظهر شكله على الشريط الزمني.',
      'من «مؤثرات الأنمي» يمكنك تفعيل خطوط السرعة أو اهتزاز الكاميرا.'
    ]
  },
  export: {
    title: 'مساعدة: التصدير',
    steps: [
      'شاهد معاينة المشهد أولًا بالضغط على «تشغيل».',
      'اختر الصيغة (GIF أو صور PNG أو فيديو) والدقة المناسبة لهاتفك.',
      'اضغط «بدء التصدير» وانتظر شريط التقدم.'
    ]
  },
  settings: {
    title: 'مساعدة: الإعدادات',
    steps: [
      'بدّل بين الوضع الفاتح والداكن حسب راحتك.',
      'احفظ نسخة احتياطية من مشروعك كملف واحد يمكنك استيراده لاحقًا.',
      'تحقق من المساحة المستخدمة في هاتفك.'
    ]
  }
};

export async function initShell({ activePage, title, subtitle = '', headerEndHtml = '' } = {}) {
  // تطبيق السمة المحفوظة بسرعة دون وميض
  const cached = localStorage.getItem('ba_theme');
  if (cached) document.documentElement.setAttribute('data-theme', cached);
  const stored = await getTheme();
  document.documentElement.setAttribute('data-theme', stored);

  // تسجيل عامل الخدمة للعمل دون إنترنت
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  const tip = PAGE_TIPS[activePage];
  const helpBtn = tip
    ? `<button type="button" class="btn btn-icon btn-ghost" id="btn-page-help" title="شرح الصفحة" aria-label="شرح الصفحة" style="font-weight:700">?</button>`
    : '';

  const header = document.getElementById('app-header');
  if (header) {
    header.className = 'app-header';
    header.innerHTML = `
      <div class="header-start">
        <h1 class="header-title">${escapeHtml(title || 'التحريك بالعظام')}</h1>
        ${subtitle ? `<span class="header-sub">— ${escapeHtml(subtitle)}</span>` : ''}
      </div>
      <div class="header-end">${headerEndHtml}${helpBtn}</div>
    `;
  }

  if (tip) {
    document.getElementById('btn-page-help')?.addEventListener('click', () => {
      showModal({
        title: tip.title,
        bodyHtml: `
          <ol class="help-list">
            ${tip.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
          </ol>
          <a href="tutorial.html" class="btn btn-sm" style="align-self:flex-start;margin-top:4px">فتح الشرح الكامل خطوة بخطوة</a>
        `,
        confirmText: 'فهمت',
        hideCancel: true
      });
    });
  }

  const nav = document.getElementById('app-nav');
  if (nav) {
    nav.className = 'app-nav';
    nav.setAttribute('aria-label', 'التنقل بين صفحات التطبيق');
    nav.innerHTML = NAV_ITEMS.map((item) => {
      const cls = item.id === activePage ? 'active' : '';
      return `<a href="${item.href}" class="${cls}" id="nav-${item.id}">${icon(item.icon, 20)}<span>${item.label}</span></a>`;
    }).join('');
  }
}

export function setHeaderSubtitle(text) {
  const start = document.querySelector('#app-header .header-start');
  if (!start) return;
  let sub = start.querySelector('.header-sub');
  if (!text) {
    if (sub) sub.remove();
    return;
  }
  if (!sub) {
    sub = document.createElement('span');
    sub.className = 'header-sub';
    start.appendChild(sub);
  }
  sub.textContent = `— ${text}`;
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function toast(message, duration = 2600) {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, duration);
}

export function showModal({ title, bodyHtml, confirmText = 'حفظ', cancelText = 'إلغاء', danger = false, hideCancel = false, onConfirm = null }) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <h2 class="modal-title">${escapeHtml(title)}</h2>
        <div class="modal-body stack">${bodyHtml}</div>
        <div class="modal-actions">
          ${hideCancel ? '' : `<button type="button" class="btn" data-action="cancel">${escapeHtml(cancelText)}</button>`}
          <button type="button" class="btn ${danger ? 'btn-danger-solid' : 'btn-primary'}" data-action="confirm">${escapeHtml(confirmText)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(backdrop);

    const close = (val) => {
      backdrop.remove();
      resolve(val);
    };

    backdrop.querySelector('[data-action="cancel"]')?.addEventListener('click', () => close(null));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop && !hideCancel) close(null);
    });

    backdrop.querySelector('[data-action="confirm"]')?.addEventListener('click', async () => {
      if (onConfirm) {
        const res = await onConfirm(backdrop);
        if (res === false) return;
        close(res ?? true);
      } else {
        close(true);
      }
    });

    const firstInput = backdrop.querySelector('input, select, textarea');
    if (firstInput) firstInput.focus();
  });
}

export async function confirmDialog({ title = 'تأكيد', message, confirmText = 'تأكيد', cancelText = 'إلغاء', danger = false }) {
  const res = await showModal({
    title,
    bodyHtml: `<p style="margin:0">${escapeHtml(message)}</p>`,
    confirmText,
    cancelText,
    danger
  });
  return Boolean(res);
}

export async function promptDialog({ title, label, value = '', placeholder = '', confirmText = 'موافق' }) {
  return showModal({
    title,
    bodyHtml: `
      <div class="field">
        <label for="modal-prompt-input">${escapeHtml(label)}</label>
        <input id="modal-prompt-input" class="input" type="text" value="${escapeHtml(value)}" placeholder="${escapeHtml(placeholder)}">
      </div>
    `,
    confirmText,
    onConfirm: (el) => {
      const val = el.querySelector('#modal-prompt-input').value.trim();
      return val || false;
    }
  });
}

export function formatBytes(bytes) {
  if (!bytes || bytes <= 0) return '0 بايت';
  const units = ['بايت', 'ك.ب', 'م.ب', 'ج.ب'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function downloadDataUrl(dataUrl, filename) {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export function renderNoProjectState(container) {
  container.innerHTML = `
    <div class="page-scroll">
      <div class="container">
        <div class="empty-state">
          <p>لم يتم فتح أي مشروع بعد.</p>
          <a href="index.html" class="btn btn-primary">${icon('folder', 18)} الانتقال إلى المشاريع</a>
        </div>
      </div>
    </div>
  `;
}

/**
 * تطبيق تحويل الكاميرا (viewport) وتحويل إحداثيات الشاشة إلى العالم والعكس
 */
export class Viewport {
  constructor() {
    this.x = 0; // مركز الشاشة في العالم
    this.y = 0;
    this.zoom = 1;
    this.minZoom = 0.15;
    this.maxZoom = 8;
  }

  screenToWorld(sx, sy, width, height) {
    return {
      x: (sx - width / 2) / this.zoom + this.x,
      y: (sy - height / 2) / this.zoom + this.y
    };
  }

  worldToScreen(wx, wy, width, height) {
    return {
      x: (wx - this.x) * this.zoom + width / 2,
      y: (wy - this.y) * this.zoom + height / 2
    };
  }

  apply(ctx, width, height) {
    ctx.translate(width / 2, height / 2);
    ctx.scale(this.zoom, this.zoom);
    ctx.translate(-this.x, -this.y);
  }

  reset(x = 0, y = 0, zoom = 1) {
    this.x = x;
    this.y = y;
    this.zoom = zoom;
  }
}

export function toggleThemeQuick() {
  const cur = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  return setTheme(cur === 'dark' ? 'light' : 'dark');
}

/**
 * إنشاء صورة مصغرة للمشروع من الأجزاء الحالية
 */
export async function generateProjectThumbnail(project, renderFn) {
  const off = document.createElement('canvas');
  off.width = 160;
  off.height = 160;
  const ctx = off.getContext('2d');
  ctx.clearRect(0, 0, 160, 160);
  if (!project.parts || project.parts.length === 0) return null;
  ctx.save();
  ctx.translate(80, 80);
  const scale = Math.min(130 / Math.max(200, project.width * 0.5), 130 / Math.max(200, project.height * 0.5));
  ctx.scale(scale, scale);
  await renderFn(ctx, project);
  ctx.restore();
  return off.toDataURL('image/png');
}

/**
 * ربط تحجيم تلقائي للوحة Canvas مع دعم دقة الشاشة (devicePixelRatio)
 */
export function fitCanvasToStage(canvas, onResize) {
  const resize = () => {
    const parent = canvas.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (onResize) onResize(rect.width, rect.height, dpr);
  };
  const ro = new ResizeObserver(resize);
  if (canvas.parentElement) ro.observe(canvas.parentElement);
  window.addEventListener('resize', resize);
  resize();
  return {
    resize,
    destroy: () => {
      ro.disconnect();
      window.removeEventListener('resize', resize);
    }
  };
}
