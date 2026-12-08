// Khung app: đăng nhập, menu theo vai trò, định tuyến theo #/đường-dẫn.
import { $, ApiError, R, api, esc, fail, field, fmtDateTime, has, money, state, toast } from './core.js';
import * as family from './family.js';
import * as finance from './finance.js';
import * as ops from './ops.js';
import * as school from './school.js';
import * as staff from './staff.js';

const NAV = [
  { group: null, items: [
    { path: 'home', label: 'Hôm nay', show: () => true },
    { path: 'children', label: 'Con của tôi', show: () => has('parent') },
    { path: 'timetable', label: 'Lịch học của tôi', show: () => has('student') },
  ] },
  { group: 'Trường học', items: [
    { path: 'attendance', label: 'Điểm danh', show: () => has(...R.teaching, 'principal', 'vice_principal') },
    { path: 'classes', label: 'Lớp và lịch học', show: () => has(...R.orgView, ...R.teaching) },
    { path: 'students', label: 'Học viên', show: () => has(...R.orgView, 'boarding', 'kitchen', 'advisor', ...R.teaching) },
    { path: 'advisor', label: 'Học viên được phân', show: () => has('advisor') },
    { path: 'boarding', label: 'Nội trú', show: () => has(...R.boarding, 'kitchen') },
    { path: 'kitchen', label: 'Bếp và suất ăn', show: () => has(...R.kitchenView) },
    { path: 'approvals', label: 'Chờ duyệt', show: () => has(...R.staffApprove), count: 'pending' },
  ] },
  { group: 'Nhân sự', items: [
    { path: 'clock', label: 'Chấm công', show: () => has(...R.staff) },
    { path: 'hr', label: 'Nhân sự và lương', show: () => has(...R.payrollView, ...R.shifts) },
  ] },
  { group: 'Tài chính và báo cáo', items: [
    { path: 'ledger', label: 'Sổ thu chi', show: () => has(...R.ledgerView) },
    { path: 'reports', label: 'Báo cáo', show: () => has(...R.reports, ...R.teaching) },
    { path: 'audit', label: 'Nhật ký thao tác', show: () => has(...R.audit) },
  ] },
  { group: 'Quản trị', items: [
    { path: 'org', label: 'Chi nhánh, trường, phòng', show: () => has(...R.schoolAdmin) },
    { path: 'accounts', label: 'Tài khoản', show: () => has(...R.grant) },
  ] },
];

const PAGES = {
  home: renderHome,
  notifications: renderNotifications,
  me: renderMe,
  children: family.renderChildren,
  timetable: family.renderTimetable,
  student: school.renderStudent,
  students: school.renderStudents,
  classes: school.renderClasses,
  class: school.renderClass,
  attendance: ops.renderAttendance,
  lesson: ops.renderLesson,
  approvals: ops.renderApprovals,
  boarding: ops.renderBoarding,
  kitchen: ops.renderKitchen,
  advisor: ops.renderAdvisor,
  clock: staff.renderClock,
  'clock-qr': staff.renderClockQr,
  hr: staff.renderHr,
  ledger: finance.renderLedger,
  reports: finance.renderReports,
  audit: finance.renderAudit,
  org: school.renderOrg,
  accounts: school.renderAccounts,
};

export function setTitle(t) { $('#title').textContent = t; document.title = t + ' · LMS ATY'; }

function renderNav() {
  const cur = location.hash.slice(2).split('?')[0].split('/')[0];
  $('#nav').innerHTML = NAV.map((g) => {
    const items = g.items.filter((i) => i.show());
    if (!items.length) return '';
    return (g.group ? `<div class="group">${esc(g.group)}</div>` : '') + items.map((i) =>
      `<a href="#/${i.path}" class="${cur === i.path ? 'on' : ''}">${esc(i.label)}${i.count === 'pending' && state.pending ? `<span class="count">${state.pending}</span>` : ''}</a>`).join('');
  }).join('');
  const roles = [...new Set(state.me.roles.map((g) => g.label))].join(', ');
  $('#meBox').innerHTML = `<b>${esc(state.me.name)}</b><span class="roles">${esc(roles)}</span><div class="row"><a class="btn small" href="#/me">Tài khoản</a><button class="btn small" id="logout" type="button">Đăng xuất</button></div>`;
  $('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }).catch(() => {}); state.me = null; location.hash = '#/login'; };
  const unread = $('#unread');
  unread.hidden = !state.me.unread;
  unread.textContent = state.me.unread > 99 ? '99+' : state.me.unread;
}

async function loadMe() {
  state.me = await api('/api/me');
  state.org = state.me.org;
  if (has(...R.staffApprove)) {
    // Số việc chờ duyệt cho menu.
    const [a, s, o] = await Promise.all([
      has('principal', 'vice_principal') ? api('/api/attendance/edits').catch(() => ({ edits: [] })) : { edits: [] },
      api('/api/staff-requests').catch(() => ({ requests: [] })),
      has(...R.boarding) ? api('/api/overnight').catch(() => ({ requests: [] })) : { requests: [] },
    ]);
    state.pending = a.edits.filter((e) => e.requested_by !== state.me.id).length + s.requests.filter((r) => r.user_id !== state.me.id).length + o.requests.filter((r) => r.status === 'pending').length;
  }
}

async function route() {
  document.body.classList.remove('nav-open');
  const [path, ...params] = (location.hash.slice(2).split('?')[0] || 'home').split('/').map(decodeURIComponent);
  if (path === 'login' || path === 'setup') return renderAuth(path);
  if (!state.me) {
    try { await loadMe(); } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        const setup = await api('/api/setup').catch(() => ({ needed: false }));
        location.hash = setup.needed ? '#/setup' : '#/login';
        return;
      }
      return fail(err);
    }
  }
  $('#app').classList.remove('signed-out');
  $('#side').hidden = false;
  $('#top').hidden = false;
  if (state.me.mustChangePassword && path !== 'me') { location.hash = '#/me'; return; }
  renderNav();
  const page = $('#page');
  const render = PAGES[path];
  if (!render) { setTitle('Không có trang này'); page.innerHTML = '<div class="empty">Không có trang này.</div>'; return; }
  page.innerHTML = '<div class="empty">Đang tải…</div>';
  try { await render(page, params, { setTitle, refresh: route }); } catch (err) {
    page.innerHTML = `<div class="notice bad">${esc(err.message)}</div>`;
    if (err.status !== 403) console.error(err);
  }
}

// ---------- Đăng nhập / cài đặt lần đầu ----------
function renderAuth(kind) {
  $('#app').classList.add('signed-out');
  $('#side').hidden = true;
  $('#top').hidden = true;
  const page = $('#page');
  if (kind === 'setup') {
    page.innerHTML = `<div class="auth"><h1>Cài đặt LMS ATY</h1><p class="muted">Lần đầu chạy: tạo tài khoản CEO. CEO tạo tài khoản cho các cấp dưới.</p>
      <form id="f">${field('Họ tên', '<input name="name" required autocomplete="name">')}${field('Email', '<input name="email" type="email" required autocomplete="email">')}
      ${field('Mật khẩu (ít nhất 8 ký tự)', '<input name="password" type="password" minlength="8" required autocomplete="new-password">')}
      <div class="err" id="err"></div><button class="btn primary">Tạo tài khoản CEO</button></form></div>`;
    $('#f').onsubmit = async (e) => {
      e.preventDefault();
      const fd = Object.fromEntries(new FormData(e.target));
      try { await api('/api/setup', { method: 'POST', body: fd }); state.me = null; location.hash = '#/home'; } catch (err) { $('#err').textContent = err.message; }
    };
    return;
  }
  page.innerHTML = `<div class="auth"><h1>LMS ATY</h1><p class="muted">Đăng nhập bằng tài khoản được cấp.</p>
    <form id="f">${field('Email', '<input name="email" type="email" required autocomplete="username">')}${field('Mật khẩu', '<input name="password" type="password" required autocomplete="current-password">')}
    <div class="err" id="err"></div><button class="btn primary">Đăng nhập</button></form></div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    const fd = Object.fromEntries(new FormData(e.target));
    try {
      const res = await api('/api/login', { method: 'POST', body: fd });
      if (res.otp) return renderOtp(res);
      state.me = null; location.hash = '#/home';
    } catch (err) { $('#err').textContent = err.message; }
  };
}
function renderOtp(res) {
  $('#page').innerHTML = `<div class="auth"><h1>Nhập mã OTP</h1><p class="muted">Tài khoản quản trị cần thêm mã 6 số.${res.devCode ? ` <br><span class="tag warn">Chạy thử: mã là ${esc(res.devCode)}</span>` : ''}</p>
    <form id="f">${field('Mã OTP', '<input name="code" inputmode="numeric" maxlength="6" required autocomplete="one-time-code">')}<div class="err" id="err"></div><button class="btn primary">Xác nhận</button></form></div>`;
  $('#f').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/login/otp', { method: 'POST', body: { challenge: res.challenge, code: new FormData(e.target).get('code') } }); state.me = null; location.hash = '#/home'; }
    catch (err) { $('#err').textContent = err.message; }
  };
}

// ---------- Hôm nay: thẻ theo vai trò ----------
async function renderHome(page) {
  setTitle('Hôm nay');
  const cards = [];
  if (state.me.mustChangePassword) cards.push('<div class="notice">Bạn đang dùng mật khẩu tạm. <a href="#/me">Đổi mật khẩu</a>.</div>');
  const tiles = [];
  if (has(...R.teaching)) {
    const l = await api('/api/lessons?mine=1');
    tiles.push(`<a class="stat" href="#/attendance"><small>Buổi dạy hôm nay</small><b>${l.lessons.length}</b><span class="muted small">${l.lessons.filter((x) => x.marked < x.size).length} buổi chưa điểm danh xong</span></a>`);
  }
  if (state.pending) tiles.push(`<a class="stat" href="#/approvals"><small>Chờ bạn duyệt</small><b>${state.pending}</b></a>`);
  if (has('kitchen')) tiles.push('<a class="stat" href="#/kitchen"><small>Bếp</small><b>Suất ăn hôm nay</b></a>');
  if (has('boarding')) {
    const o = await api('/api/overnight');
    tiles.push(`<a class="stat" href="#/boarding"><small>Ở lại đêm nay</small><b>${o.requests.filter((r) => r.status === 'approved').length}</b><span class="muted small">${o.requests.filter((r) => r.status === 'pending').length} chờ xác nhận</span></a>`);
  }
  if (has('advisor')) {
    const a = await api('/api/advisor/students');
    tiles.push(`<a class="stat" href="#/advisor"><small>Học viên được phân</small><b>${a.students.length}</b><span class="muted small">${a.students.filter((s) => s.streak >= 2).length} em vắng liên tiếp</span></a>`);
  }
  if (has(...R.staff)) tiles.push('<a class="stat" href="#/clock"><small>Chấm công</small><b>Vào / ra ca</b></a>');
  if (has('ceo', 'cfo', 'branch_director', 'vice_director')) {
    const o = await api('/api/reports/overview');
    const att = o.schools.reduce((t, s) => ({ p: t.p + s.attendance.present + s.attendance.late, n: t.n + s.attendance.total }), { p: 0, n: 0 });
    tiles.push(`<a class="stat" href="#/reports"><small>Chuyên cần tháng này</small><b>${att.n ? Math.round(att.p / att.n * 1000) / 10 + '%' : '—'}</b><span class="muted small">${o.schools.length} trường</span></a>`);
    if (o.branches.length) tiles.push(`<a class="stat" href="#/ledger"><small>Thu / chi tháng này</small><b style="font-size:18px">${money(o.branches.reduce((t, b) => t + b.income, 0))}</b><span class="muted small">chi ${money(o.branches.reduce((t, b) => t + b.expense, 0))}</span></a>`);
  }
  if (tiles.length) cards.push(`<div class="grid" style="margin-bottom:16px">${tiles.join('')}</div>`);
  if (has('parent')) cards.push(await family.childrenCards());
  if (has('student') && state.me.student) cards.push(`<div class="card"><h2>Lịch học tuần này</h2>${await family.timetableHtml(state.me.student.id)}</div>`);
  const n = await api('/api/notifications');
  cards.push(`<div class="card"><h2>Thông báo mới</h2>${notifList(n.notifications.slice(0, 8))}<a href="#/notifications">Xem tất cả</a></div>`);
  page.innerHTML = cards.join('');
}

function notifList(list) {
  if (!list.length) return '<div class="empty">Chưa có thông báo.</div>';
  return `<table><tbody>${list.map((x) => `<tr><td class="small muted" style="white-space:nowrap">${fmtDateTime(x.created_at)}</td><td>${x.read_at ? '' : '<span class="tag bad">Mới</span> '}${x.link ? `<a href="${esc(x.link)}">${esc(x.body)}</a>` : esc(x.body)}</td></tr>`).join('')}</tbody></table>`;
}
async function renderNotifications(page) {
  setTitle('Thông báo');
  const n = await api('/api/notifications');
  page.innerHTML = `<div class="card">${notifList(n.notifications)}</div>`;
  if (n.notifications.some((x) => !x.read_at)) { await api('/api/notifications/read', { method: 'POST' }); state.me.unread = 0; renderNav(); }
}

// ---------- Tài khoản của tôi ----------
async function renderMe(page) {
  setTitle('Tài khoản của tôi');
  const me = state.me;
  const pay = has(...R.staff) && !me.mustChangePassword ? await api('/api/payslips') : { payslips: [] };
  page.innerHTML = `
    ${me.mustChangePassword ? '<div class="notice">Bạn đang dùng mật khẩu tạm do quản trị cấp. Đổi mật khẩu trước khi dùng tiếp.</div>' : ''}
    <div class="card"><h2>${esc(me.name)}</h2><p class="muted" style="margin:0">${esc(me.email)}${me.contractEnd ? ` · hợp đồng đến ${esc(me.contractEnd)}` : ''}</p>
      <p>${me.roles.map((g) => `<span class="tag">${esc(g.label)}${g.scope_id ? ' · ' + esc(state.org.schools.find((s) => s.id === g.scope_id)?.name ?? state.org.branches.find((b) => b.id === g.scope_id)?.name ?? '') : ''}</span>`).join(' ')}</p></div>
    <div class="card"><h2>Đổi mật khẩu</h2><form class="form" id="pw">${field('Mật khẩu hiện tại', '<input type="password" name="current" required autocomplete="current-password">')}${field('Mật khẩu mới', '<input type="password" name="next" minlength="8" required autocomplete="new-password">')}<button class="btn primary">Đổi mật khẩu</button></form>
      <p class="small muted">Đổi xong, các thiết bị khác đang đăng nhập sẽ bị đăng xuất.</p></div>
    ${pay.payslips.length ? `<div class="card"><h2>Phiếu lương</h2><table><thead><tr><th>Tháng</th><th class="num">Ngày công</th><th class="num">Giờ dạy</th><th class="num">Cố định</th><th class="num">Giờ dạy</th><th class="num">Phụ cấp</th><th class="num">Khấu trừ</th><th class="num">Thực nhận</th></tr></thead><tbody>
      ${pay.payslips.map((p) => `<tr><td>${esc(p.month)}</td><td class="num">${p.work_days}</td><td class="num">${p.teaching_hours}</td><td class="num">${money(p.base)}</td><td class="num">${money(p.teaching_pay)}</td><td class="num">${money(p.allowance)}</td><td class="num">${money(p.deduction)}</td><td class="num"><b>${money(p.total)}</b></td></tr>`).join('')}</tbody></table></div>` : ''}`;
  $('#pw').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/me/password', { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Đã đổi mật khẩu.'); state.me = null; location.hash = '#/home'; } catch (err) { fail(err); }
  };
}

// ---------- Khởi động ----------
$('#menuBtn').onclick = () => document.body.classList.toggle('nav-open');
$('#scrim').onclick = () => document.body.classList.remove('nav-open');
addEventListener('hashchange', route);
route();
export { route };
