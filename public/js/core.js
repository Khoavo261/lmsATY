// Dùng chung cho mọi trang: gọi API, hiển thị, hộp thoại, quyền theo vai trò.

export const state = { me: null, org: null };

export class ApiError extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }

export async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(path, { method, credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-LMS': '1' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.', 'offline'); }
  const data = res.headers.get('Content-Type')?.includes('json') ? await res.json().catch(() => ({})) : {};
  if (res.status === 401 && !path.startsWith('/api/login')) { location.hash = '#/login'; }
  if (!res.ok) throw new ApiError(res.status, data.error || 'Có lỗi xảy ra.', data.code);
  return data;
}

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

// ---------- Biểu tượng (nét, 24x24) ----------
const ICONS = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  family: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 5.2a3 3 0 0 1 1 5.8M21.5 20a5.5 5.5 0 0 0-4-5.3',
  calendar: 'M4 6h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3 10h18M8 3v4M16 3v4',
  check: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 12l3 3 5-6',
  book: 'M4 5a2 2 0 0 1 2-2h14v15H6a2 2 0 0 0-2 2zM4 20a2 2 0 0 0 2 2h14v-4M9 7h7',
  students: 'M2 9l10-5 10 5-10 5zM6 11.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-4.5M22 9v5',
  advisor: 'M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2.5 21a7.5 7.5 0 0 1 12.5-5.6M16 18l2.5 2.5L22 16',
  moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z',
  kitchen: 'M6 3v7a2 2 0 0 0 4 0V3M8 12v9M17 21V3c-2.2 1.6-3.2 4.3-3 8 .1 1.3 1.2 2 3 2',
  inbox: 'M3 13l3-8h12l3 8v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM3 13h5l1.5 3h5L16 13h5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3.5 2',
  briefcase: 'M4 7h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1zM9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2M3 13h18',
  wallet: 'M3 7a2 2 0 0 1 2-2h11v3M3 7v11a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H5a2 2 0 0 1-2-1zM16.5 14h.01',
  chart: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  building: 'M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17M15 9h3a1 1 0 0 1 1 1v11M3 21h18M9 7h2M9 11h2M9 15h2',
  idcard: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5.5 16a3.5 3.5 0 0 1 7 0M15 10h3M15 14h3',
  bell: 'M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15zM10 21h4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  print: 'M7 8V4h10v4M7 17H5a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2M7 14h10v6H7z',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  logout: 'M15 4h3a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-3M10 8l-4 4 4 4M6 12h9',
};
export const icon = (name, cls = '') => `<svg${cls ? ` class="${cls}"` : ''} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name] ?? ''}"/></svg>`;

// ---------- Ngày giờ (giờ Việt Nam) ----------
export const today = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
export const thisMonth = () => today().slice(0, 7);
export const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
export const fmtDate = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
export const fmtDay = (d) => { const w = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(d + 'T00:00:00Z').getUTCDay()]; return `${w} ${d.slice(8, 10)}/${d.slice(5, 7)}`; };
export const fmtTime = (ms) => (ms ? new Date(ms + 7 * 3600_000).toISOString().slice(11, 16) : '');
export const fmtDateTime = (ms) => (ms ? `${fmtTime(ms)} ${fmtDate(new Date(ms + 7 * 3600_000).toISOString().slice(0, 10))}` : '');
export const money = (n) => (n == null ? '' : Math.round(n).toLocaleString('vi-VN') + ' đ');
export const WEEKDAY = ['', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật'];
export const MEAL = { breakfast: 'Bữa sáng', lunch: 'Bữa trưa', dinner: 'Bữa tối' };
export const RESIDENCY = { day: 'Bán trú', boarding: 'Nội trú' };
export const ATT = { present: 'Có mặt', late: 'Đi muộn', excused: 'Vắng có phép', absent: 'Vắng không phép' };
export const ATT_TAG = { present: 'ok', late: 'warn', excused: 'info', absent: 'bad' };

// ---------- Vai trò ----------
export const has = (...roles) => !!state.me?.roles.some((g) => roles.includes(g.role));
export const R = {
  staff: ['ceo', 'cfo', 'hr', 'accountant', 'branch_director', 'vice_director', 'principal', 'vice_principal', 'boarding', 'kitchen', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor'],
  orgView: ['ceo', 'cfo', 'branch_director', 'vice_director', 'principal', 'vice_principal'],
  schoolAdmin: ['ceo', 'branch_director', 'vice_director', 'principal', 'vice_principal'],
  teaching: ['homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher'],
  teachingFull: ['homeroom_teacher', 'teacher', 'contract_teacher'],
  kitchen: ['kitchen', 'principal', 'vice_principal', 'ceo'],
  kitchenView: ['kitchen', 'boarding', 'principal', 'vice_principal', 'branch_director', 'vice_director', 'ceo', 'cfo', 'accountant'],
  boarding: ['boarding', 'principal', 'vice_principal'],
  staffApprove: ['hr', 'principal', 'vice_principal', 'branch_director', 'vice_director', 'ceo'],
  shifts: ['hr', 'principal', 'vice_principal', 'ceo'],
  payrollView: ['hr', 'cfo', 'ceo'],
  ledgerWrite: ['accountant', 'cfo'],
  ledgerView: ['accountant', 'cfo', 'ceo', 'branch_director'],
  monthLock: ['accountant', 'cfo', 'ceo'],
  audit: ['ceo', 'cfo', 'branch_director'],
  reports: ['ceo', 'cfo', 'branch_director', 'vice_director', 'principal', 'vice_principal', 'hr', 'accountant'],
  grant: ['ceo', 'cfo', 'hr', 'branch_director', 'vice_director', 'principal', 'vice_principal'],
};

/** Các trường người này làm việc (theo vai trò cho trước). */
export function mySchools(roles = R.staff) {
  const org = state.me.org;
  const out = new Map();
  for (const g of state.me.roles) {
    if (!roles.includes(g.role)) continue;
    if (g.scope_type === 'all') return org.schools;
    if (g.scope_type === 'branch') org.schools.filter((s) => s.branch_id === g.scope_id).forEach((s) => out.set(s.id, s));
    if (g.scope_type === 'school') { const s = org.schools.find((x) => x.id === g.scope_id); if (s) out.set(s.id, s); }
  }
  return [...out.values()];
}
export const schoolName = (id) => state.me?.org.schools.find((s) => s.id === id)?.name ?? '';
export const branchName = (id) => state.me?.org.branches.find((b) => b.id === id)?.name ?? '';

/** Ô chọn trường, nhớ lựa chọn gần nhất. */
export function schoolSelect(roles, name = 'schoolId', { all = false } = {}) {
  const list = mySchools(roles);
  const saved = localStorage.getItem('lms.school');
  const pick = list.find((s) => s.id === saved)?.id ?? list[0]?.id ?? '';
  return `<select name="${name}" data-remember-school>${all ? '<option value="">Tất cả trường</option>' : ''}${list.map((s) => `<option value="${esc(s.id)}"${s.id === pick && !all ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`;
}
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-remember-school]') && e.target.value) localStorage.setItem('lms.school', e.target.value); });

// ---------- Thông báo nhỏ, hộp thoại ----------
let toastTimer;
export function toast(text, bad = false) {
  const t = $('#toast');
  t.textContent = text;
  t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, bad ? 5000 : 2600);
}
export const fail = (err) => toast(err?.message || String(err), true);

/** Hộp thoại có form. Trả FormData khi bấm nút chính, null khi huỷ. */
export function dialog(title, inner, { ok = 'Lưu', danger = false, wide = false } = {}) {
  const d = $('#dialog');
  const f = $('#dialogForm');
  d.style.maxWidth = wide ? 'min(900px, 96vw)' : '';
  f.innerHTML = `<h2>${esc(title)}</h2><div class="form">${inner}</div><div class="row end" style="margin-top:16px">
    <button class="btn" value="cancel" formnovalidate>${ok ? 'Huỷ' : 'Đóng'}</button>${ok ? `<button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${esc(ok)}</button>` : ''}</div>`;
  d.showModal();
  setTimeout(() => f.querySelector('input:not([type=hidden]),select,textarea')?.focus(), 30);
  return new Promise((resolve) => {
    d.onclose = () => resolve(d.returnValue === 'ok' ? new FormData(f) : null);
  });
}
export async function confirmBox(title, text, ok = 'Đồng ý') {
  return !!(await dialog(title, `<p class="full" style="margin:0">${esc(text)}</p>`, { ok, danger: true }));
}
export function showInfo(title, html) { return dialog(title, `<div class="full">${html}</div>`, { ok: null }); }

export const initials = (name) => { const w = String(name ?? '').trim().split(/\s+/); return ((w.length > 1 ? w[0][0] : '') + (w[w.length - 1][0] ?? '')).toUpperCase(); };
export const field = (label, input, cls = '') => `<label class="field ${cls}">${esc(label)}${input}</label>`;
export const statusTag = (s, map, tones) => `<span class="tag ${tones?.[s] ?? ''}">${esc(map[s] ?? s)}</span>`;

/** Tải CSV (Excel mở được) qua cookie phiên. */
export function csvLink(path, label = 'Xuất Excel') {
  const sep = path.includes('?') ? '&' : '?';
  return `<a class="btn small" href="${esc(path + sep + 'format=csv')}" download>${icon('download')}${esc(label)}</a>`;
}
export const printBtn = () => '<button class="btn small" type="button" onclick="print()">' + icon('print') + 'In / lưu PDF</button>';

/** Thu nhỏ ảnh chứng từ trên máy trước khi gửi (tối đa ~1200px, JPEG). */
export function shrinkImage(file, maxSide = 1200) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      let q = 0.8, out = c.toDataURL('image/jpeg', q);
      while (out.length > 380_000 && q > 0.3) { q -= 0.15; out = c.toDataURL('image/jpeg', q); }
      URL.revokeObjectURL(img.src);
      resolve(out);
    };
    img.onerror = () => reject(new Error('Không đọc được ảnh.'));
    img.src = URL.createObjectURL(file);
  });
}
