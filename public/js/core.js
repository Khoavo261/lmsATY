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
export const ATT = { present: 'Có mặt', late: 'Đi muộn', excused: 'Vắng có phép', absent: 'Vắng không phép' };
export const ATT_TAG = { present: 'ok', late: 'warn', excused: 'info', absent: 'bad' };

// ---------- Vai trò ----------
export const has = (...roles) => !!state.me?.roles.some((g) => roles.includes(g.role));
export const R = {
  staff: ['ceo', 'cfo', 'hr', 'accountant', 'branch_director', 'vice_director', 'principal', 'vice_principal', 'boarding', 'kitchen', 'teacher', 'contract_teacher', 'advisor'],
  orgView: ['ceo', 'cfo', 'branch_director', 'vice_director', 'principal', 'vice_principal'],
  schoolAdmin: ['ceo', 'branch_director', 'vice_director', 'principal', 'vice_principal'],
  teaching: ['teacher', 'contract_teacher'],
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
    <button class="btn" value="cancel" formnovalidate>Huỷ</button>${ok ? `<button class="btn ${danger ? 'danger' : 'primary'}" value="ok">${esc(ok)}</button>` : ''}</div>`;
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

export const field = (label, input, cls = '') => `<label class="field ${cls}">${esc(label)}${input}</label>`;
export const statusTag = (s, map, tones) => `<span class="tag ${tones?.[s] ?? ''}">${esc(map[s] ?? s)}</span>`;

/** Tải CSV (Excel mở được) qua cookie phiên. */
export function csvLink(path, label = 'Xuất Excel') {
  const sep = path.includes('?') ? '&' : '?';
  return `<a class="btn small" href="${esc(path + sep + 'format=csv')}" download>⬇ ${esc(label)}</a>`;
}
export const printBtn = () => '<button class="btn small" type="button" onclick="print()">🖨 In / lưu PDF</button>';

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
