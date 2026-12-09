// Tài chính và báo cáo: sổ thu chi (nhập tay / nhập bằng câu), khoá sổ, báo cáo, nhật ký.
import {
  $, $$, ATT, R, api, branchName, confirmBox, csvLink, dialog, esc, fail, field, fmtDate, fmtDateTime, has, money, printBtn, schoolSelect, shrinkImage, state, thisMonth, today, toast,
} from './core.js';

const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] ?? '');

function prevMonth(m) { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; }

// ================= Sổ thu chi =================
export async function renderLedger(page, _p, { setTitle }) {
  setTitle('Sổ thu chi');
  const q = hashQuery();
  const tab = q.get('tab') ?? 'list';
  const from = q.get('from') ?? thisMonth() + '-01';
  const to = q.get('to') ?? today();
  const tabs = [['list', 'Phiếu thu chi'], ['summary', 'Tổng hợp'], ['locks', 'Khoá sổ tháng']];
  page.innerHTML = `<nav class="tabs">${tabs.map(([k, l]) => `<a href="#/ledger?tab=${k}&from=${from}&to=${to}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav>
    <form class="row" id="range" style="margin-bottom:12px">${tab !== 'locks' ? `<label class="small">Từ <input type="date" name="from" value="${esc(from)}"></label><label class="small">đến <input type="date" name="to" value="${esc(to)}"></label>` : ''}</form><div id="lg"></div>`;
  $('#range').onchange = () => { const f = new FormData($('#range')); location.hash = `#/ledger?tab=${tab}&from=${f.get('from')}&to=${f.get('to')}`; };
  const box = $('#lg');
  const redo = () => renderLedger(page, [], { setTitle });
  if (tab === 'summary') return summaryTab(box, from, to);
  if (tab === 'locks') return locksTab(box, redo);
  return listTab(box, from, to, redo);
}

async function listTab(box, from, to, redo) {
  const [d, { categories }] = await Promise.all([api(`/api/ledger?from=${from}&to=${to}`), api('/api/ledger/categories')]);
  box.innerHTML = `${d.canWrite ? `<div class="card"><h2>Nhập nhanh bằng một câu</h2>
      <form class="row" id="agent"><input name="text" style="flex:1;min-width:260px" maxlength="300" placeholder="Ví dụ: chi 2,5 triệu mua gạo cho bếp trường Ánh Dương hôm qua"><button class="btn primary">Đọc thành phiếu</button><button class="btn" type="button" id="manual">Nhập tay</button></form>
      <p class="muted small" style="margin:6px 0 0">Máy đọc câu theo quy tắc, chưa lưu ngay: bạn xem lại phiếu rồi mới lưu.</p></div>` : ''}
    <div class="card"><div class="spread"><div class="row"><span class="tag ok">Thu ${money(d.totals.in)}</span><span class="tag bad">Chi ${money(d.totals.out)}</span><b>Chênh lệch ${money(d.totals.in - d.totals.out)}</b></div>${csvLink(`/api/ledger?from=${from}&to=${to}`)}</div>
    ${d.entries.length ? `<div class="table-wrap"><table><thead><tr><th>Ngày</th><th></th><th class="num">Số tiền</th><th>Danh mục</th><th>Nơi</th><th>Ghi chú</th><th>Người nhập</th><th></th></tr></thead><tbody>
    ${d.entries.map((x) => `<tr><td>${fmtDate(x.date)}</td><td><span class="tag ${x.kind === 'in' ? 'ok' : 'bad'}">${x.kind === 'in' ? 'Thu' : 'Chi'}</span></td><td class="num">${money(x.amount)}</td><td>${esc(x.category)}</td><td class="small">${esc(x.school_name ?? x.branch_name)}</td><td class="small">${esc(x.note ?? '')}</td>
      <td class="small">${esc(x.creator)}${x.source === 'agent' ? ' <span class="tag info">câu</span>' : ''}</td>
      <td><div class="row">${x.has_receipt ? `<button class="btn small" data-receipt="${esc(x.id)}" type="button">Chứng từ</button>` : ''}${d.canWrite ? `<button class="btn small" data-edit="${esc(x.id)}" type="button">Sửa</button><button class="btn small danger" data-del="${esc(x.id)}" type="button">Xoá</button>` : ''}</div></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Chưa có phiếu nào trong khoảng này.</div>'}</div>`;
  if ($('#agent')) {
    $('#agent').onsubmit = async (e) => {
      e.preventDefault();
      const text = new FormData(e.target).get('text').trim();
      if (!text) return;
      try {
        const { draft, remaining } = await api('/api/ledger/parse', { method: 'POST', body: { text } });
        if (draft.missing?.length) toast(`Chưa rõ: ${draft.missing.join(', ')}. Điền nốt trong phiếu.`);
        if (await entryDialog(categories, { ...draft, note: draft.note ?? text }, 'agent', `Phiếu nháp từ câu (còn ${remaining} lượt hôm nay)`)) redo();
      } catch (err) { fail(err); }
    };
    $('#manual').onclick = async () => { if (await entryDialog(categories, { date: today(), kind: 'out' }, 'manual', 'Phiếu mới')) redo(); };
  }
  box.onclick = async (e) => {
    const rc = e.target.closest('[data-receipt]'), ed = e.target.closest('[data-edit]'), del = e.target.closest('[data-del]');
    try {
      if (rc) { const { receipt } = await api(`/api/ledger/${rc.dataset.receipt}/receipt`); dialog('Ảnh chứng từ', `<img class="receipt full" src="${esc(receipt)}" alt="Chứng từ">`, { ok: null, wide: true }); }
      else if (ed) {
        const x = d.entries.find((y) => y.id === ed.dataset.edit);
        if (await entryDialog(categories, { id: x.id, date: x.date, kind: x.kind, amount: x.amount, category: x.category, branchId: x.branch_id, schoolId: x.school_id, note: x.note }, null, 'Sửa phiếu')) redo();
      } else if (del) {
        if (!(await confirmBox('Xoá phiếu', 'Xoá phiếu này? Nhật ký vẫn giữ lại bản cũ.', 'Xoá'))) return;
        await api('/api/ledger/' + del.dataset.del, { method: 'DELETE' }); toast('Đã xoá.'); redo();
      }
    } catch (err) { fail(err); }
  };
}

/** Hộp thoại phiếu thu chi. Trả true khi đã lưu. */
async function entryDialog(categories, v, source, title) {
  const org = state.me.org;
  const fd = await dialog(title, `
    ${field('Ngày', `<input type="date" name="date" value="${esc(v.date ?? today())}" required>`)}
    ${field('Loại', `<select name="kind"><option value="out"${v.kind === 'out' ? ' selected' : ''}>Chi</option><option value="in"${v.kind === 'in' ? ' selected' : ''}>Thu</option></select>`)}
    ${field('Số tiền (đ)', `<input type="number" name="amount" min="1" value="${esc(v.amount ?? '')}" required>`)}
    ${field('Danh mục', `<select name="category">${categories.map((c) => `<option${c === v.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>`)}
    ${field('Chi nhánh', `<select name="branchId" required><option value="">Chọn</option>${org.branches.map((b) => `<option value="${esc(b.id)}"${b.id === v.branchId ? ' selected' : ''}>${esc(b.name)}</option>`).join('')}</select>`)}
    ${field('Trường (nếu có)', `<select name="schoolId"><option value="">Cả chi nhánh</option>${org.schools.map((s) => `<option value="${esc(s.id)}" data-branch="${esc(s.branch_id)}"${s.id === v.schoolId ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`)}
    ${field('Ghi chú', `<textarea name="note">${esc(v.note ?? '')}</textarea>`, 'full')}
    ${field(v.id ? 'Thay ảnh chứng từ (bỏ trống để giữ)' : 'Ảnh chứng từ', '<input type="file" name="file" accept="image/*" capture="environment">', 'full')}`, { ok: 'Lưu phiếu', wide: true });
  if (!fd) return false;
  const body = Object.fromEntries([...fd].filter(([k]) => k !== 'file'));
  const sch = org.schools.find((s) => s.id === body.schoolId);
  if (sch && !body.branchId) body.branchId = sch.branch_id;
  const file = fd.get('file');
  try {
    if (file?.size) body.receipt = await shrinkImage(file);
    if (v.id) await api('/api/ledger/' + v.id, { method: 'PATCH', body });
    else await api('/api/ledger', { method: 'POST', body: { ...body, source } });
    toast('Đã lưu phiếu.');
    return true;
  } catch (err) { fail(err); return false; }
}

async function summaryTab(box, from, to) {
  const by = hashQuery().get('by') ?? 'month';
  const d = await api(`/api/ledger/summary?from=${from}&to=${to}&by=${by}`);
  const t = d.rows.reduce((s, x) => ({ income: s.income + x.income, expense: s.expense + x.expense }), { income: 0, expense: 0 });
  const BY = { month: 'Tháng', branch: 'Chi nhánh', school: 'Trường', category: 'Danh mục' };
  box.innerHTML = `<div class="card"><div class="spread"><div class="row">Nhóm theo ${Object.entries(BY).map(([k, l]) => `<a class="btn small ${k === by ? 'primary' : ''}" href="#/ledger?tab=summary&from=${from}&to=${to}&by=${k}">${l}</a>`).join('')}</div><div class="row">${csvLink(`/api/ledger/summary?from=${from}&to=${to}&by=${by}`)}${printBtn()}</div></div>
    <table><thead><tr><th>${BY[by]}</th><th class="num">Thu</th><th class="num">Chi</th><th class="num">Chênh lệch</th><th class="num">Số phiếu</th></tr></thead><tbody>
    ${d.rows.map((x) => `<tr><td>${esc(x.k)}</td><td class="num">${money(x.income)}</td><td class="num">${money(x.expense)}</td><td class="num">${money(x.income - x.expense)}</td><td class="num">${x.n}</td></tr>`).join('')}
    <tr><th>Tổng</th><th class="num">${money(t.income)}</th><th class="num">${money(t.expense)}</th><th class="num">${money(t.income - t.expense)}</th><th></th></tr></tbody></table></div>`;
}

async function locksTab(box, redo) {
  const { locks } = await api('/api/month-locks');
  const canLock = has(...R.monthLock);
  box.innerHTML = `<div class="card"><p class="muted small" style="margin-top:0">Tháng đã khoá thì không ai thêm, sửa, xoá phiếu thu chi, điểm danh, chấm công, đơn, bảng lương của tháng đó. Chỉ CEO mở lại được.</p>
    ${canLock ? `<form class="row" id="lockForm"><input type="month" name="month" value="${prevMonth(thisMonth())}" max="${prevMonth(thisMonth())}"><button class="btn primary">Khoá sổ tháng</button></form>` : ''}
    <table style="margin-top:12px"><thead><tr><th>Tháng</th><th>Người khoá</th><th>Lúc</th><th></th></tr></thead><tbody>${locks.map((l) => `<tr><td><b>${esc(l.month)}</b></td><td>${esc(l.locked_by_name)}</td><td>${fmtDateTime(l.locked_at)}</td>
      <td>${has('ceo') ? `<button class="btn small danger" data-unlock="${esc(l.month)}" type="button">Mở lại</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Chưa khoá tháng nào.</td></tr>'}</tbody></table></div>`;
  if ($('#lockForm')) $('#lockForm').onsubmit = async (e) => {
    e.preventDefault();
    const month = new FormData(e.target).get('month');
    if (!(await confirmBox('Khoá sổ', `Khoá sổ tháng ${month}? Sau khi khoá, chỉ CEO mở lại được.`, 'Khoá sổ'))) return;
    try { await api('/api/month-locks', { method: 'POST', body: { month } }); }
    catch (err) {
      if (err.code !== 'pending_payroll') return fail(err);
      if (!(await confirmBox('Còn bảng lương chưa duyệt', err.message + ' Vẫn khoá sổ?', 'Vẫn khoá'))) return;
      try { await api('/api/month-locks', { method: 'POST', body: { month, force: true } }); } catch (e2) { return fail(e2); }
    }
    toast('Đã khoá sổ.'); redo();
  };
  box.onclick = async (e) => {
    const b = e.target.closest('[data-unlock]');
    if (!b || !(await confirmBox('Mở lại sổ', `Mở lại sổ tháng ${b.dataset.unlock}? Mọi người sẽ sửa được dữ liệu tháng đó.`, 'Mở lại'))) return;
    try { await api('/api/month-locks/' + b.dataset.unlock, { method: 'DELETE' }); redo(); } catch (err) { fail(err); }
  };
}

// ================= Báo cáo =================
export async function renderReports(page, _p, { setTitle }) {
  setTitle('Báo cáo');
  const q = hashQuery();
  const month = q.get('month') ?? thisMonth();
  const tabs = [
    ['overview', 'Tổng quan', has(...R.orgView)],
    ['attendance', 'Chuyên cần', has(...R.reports, 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher')],
    ['meals', 'Suất ăn', has(...R.kitchenView)],
    ['staff', 'Công và lương', has('hr', 'cfo', 'ceo')],
  ].filter((t) => t[2]);
  const tab = tabs.some((t) => t[0] === q.get('tab')) ? q.get('tab') : tabs[0]?.[0];
  page.innerHTML = `<nav class="tabs no-print">${tabs.map(([k, l]) => `<a href="#/reports?tab=${k}&month=${month}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav>
    <div class="spread no-print"><input type="month" id="m" value="${esc(month)}"><div class="row" id="tools"></div></div><h2 style="display:none" class="print-only">Báo cáo ${esc(month)}</h2><div id="rp"></div>`;
  $('#m').onchange = (e) => { location.hash = `#/reports?tab=${tab}&month=${e.target.value}`; };
  const box = $('#rp'), tools = $('#tools');
  if (!tab) { box.innerHTML = '<div class="empty">Vai trò của bạn không xem báo cáo.</div>'; return; }
  if (tab === 'overview') {
    const d = await api('/api/reports/overview?month=' + month);
    tools.innerHTML = csvLink('/api/reports/overview?month=' + month) + printBtn();
    const money1 = d.schools.some((s) => s.money);
    box.innerHTML = `${d.branches.length ? `<div class="grid">${d.branches.map((b) => `<div class="stat"><small>${esc(b.branch)}</small><b>${money(b.income - b.expense)}</b><small>Thu ${money(b.income)} · Chi ${money(b.expense)}</small></div>`).join('')}</div><br>` : ''}
      <div class="card"><div class="table-wrap"><table><thead><tr><th>Trường</th><th class="num">Học viên</th><th class="num">Chuyên cần</th><th class="num">Vắng KP</th><th class="num">Suất phát / chốt</th><th class="num">Công NS</th>${money1 ? '<th class="num">Thu</th><th class="num">Chi</th>' : ''}</tr></thead><tbody>
      ${d.schools.map((s) => `<tr><td>${esc(s.school)}<div class="muted small">${esc(s.branch)}</div></td><td class="num">${s.students}</td><td class="num">${s.attendance.rate == null ? '—' : s.attendance.rate + '%'}</td><td class="num">${s.attendance.absent}</td><td class="num">${s.meals.served} / ${s.meals.planned}</td><td class="num">${s.staffDays}</td>${money1 ? `<td class="num">${money(s.money?.income)}</td><td class="num">${money(s.money?.expense)}</td>` : ''}</tr>`).join('')}</tbody></table></div></div>`;
  } else if (tab === 'attendance') {
    tools.innerHTML = schoolSelect([...R.orgView, 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher'], 'schoolId', { all: true });
    const load = async () => {
      const sid = $('[name=schoolId]', tools).value;
      const path = `/api/reports/attendance?month=${month}${sid ? '&schoolId=' + sid : ''}`;
      const d = await api(path);
      box.innerHTML = `<div class="row no-print" style="margin-bottom:10px">${csvLink(path)}${printBtn()}</div>
        <div class="card"><h2>Theo lớp</h2>${d.classes.length ? `<table><thead><tr><th>Lớp</th><th class="num">HV</th><th class="num">Lượt</th>${Object.values(ATT).map((a) => `<th class="num">${a}</th>`).join('')}<th class="num">Chuyên cần</th></tr></thead><tbody>
          ${d.classes.map((c) => `<tr><td>${esc(c.className)}</td><td class="num">${c.students}</td><td class="num">${c.total}</td><td class="num">${c.present}</td><td class="num">${c.late}</td><td class="num">${c.excused}</td><td class="num">${c.absent}</td><td class="num">${c.rate ?? '—'}%</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa có điểm danh trong tháng.</div>'}</div>
        ${d.students.length ? `<div class="card"><h2>Học viên chuyên cần dưới 80%</h2>${d.students.filter((s) => s.rate != null && s.rate < 80).map((s) => `<div><a href="#/student/${esc(s.studentId)}">${esc(s.name)}</a> <span class="muted small">${esc(s.className)}</span> · ${s.rate}% · vắng KP ${s.absent}</div>`).join('') || '<div class="muted small">Không có.</div>'}</div>` : ''}`;
    };
    $('[name=schoolId]', tools).onchange = () => load().catch(fail);
    await load();
  } else if (tab === 'meals') {
    tools.innerHTML = schoolSelect(R.kitchenView);
    const load = async () => {
      const sid = $('[name=schoolId]', tools).value;
      if (!sid) { box.innerHTML = '<div class="empty">Không có trường.</div>'; return; }
      const path = `/api/reports/meals?month=${month}&schoolId=${sid}`;
      const d = await api(path);
      const sum = (k) => d.days.reduce((s, x) => s + x[k], 0);
      box.innerHTML = `<div class="row no-print" style="margin-bottom:10px">${csvLink(path)}${printBtn()}</div><div class="card"><table><thead><tr><th>Ngày</th><th class="num">Sáng</th><th class="num">Trưa</th><th class="num">Tối</th><th class="num">Đã phát</th></tr></thead><tbody>
        ${d.days.map((x) => `<tr><td>${fmtDate(x.date)}</td><td class="num">${x.breakfast}</td><td class="num">${x.lunch}</td><td class="num">${x.dinner}</td><td class="num">${x.served}</td></tr>`).join('')}
        <tr><th>Tổng</th><th class="num">${sum('breakfast')}</th><th class="num">${sum('lunch')}</th><th class="num">${sum('dinner')}</th><th class="num">${sum('served')}</th></tr></tbody></table></div>`;
    };
    $('[name=schoolId]', tools).onchange = () => load().catch(fail);
    await load();
  } else if (tab === 'staff') {
    const d = await api('/api/reports/staff?month=' + month);
    tools.innerHTML = csvLink('/api/reports/staff?month=' + month) + printBtn();
    box.innerHTML = `<div class="card">${d.rows.length ? `<table><thead><tr><th>Họ tên</th><th class="num">Công</th><th class="num">Phép</th><th class="num">Muộn</th><th class="num">Về sớm</th><th class="num">Giờ dạy</th><th class="num">Thực nhận</th><th></th></tr></thead><tbody>
      ${d.rows.map((x) => `<tr><td>${esc(x.name)}</td><td class="num">${x.workDays}</td><td class="num">${x.leaveDays}</td><td class="num">${x.lateCount}</td><td class="num">${x.earlyCount}</td><td class="num">${x.teachingHours}</td><td class="num">${money(x.total)}</td><td>${x.status === 'approved' ? '<span class="tag ok">Đã duyệt</span>' : '<span class="tag warn">Chờ duyệt</span>'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa lập bảng lương tháng này.</div>'}</div>`;
  }
}

// ================= Nhật ký =================
const ACTION = {
  create: 'Tạo', update: 'Sửa', delete: 'Xoá', approve: 'Duyệt', reject: 'Từ chối', cancel: 'Huỷ', lock: 'Khoá', unlock: 'Mở khoá', login: 'Đăng nhập', mark: 'Điểm danh', request: 'Gửi đơn', assign: 'Xếp ca', unassign: 'Bỏ xếp ca',
  generate: 'Lập bảng lương', clock_in: 'Chấm vào', clock_out: 'Chấm ra', setup: 'Cài đặt lần đầu', change_password: 'Đổi mật khẩu', reset_password: 'Cấp lại mật khẩu', grant_role: 'Cấp vai trò', revoke_role: 'Thu vai trò',
  request_edit: 'Xin sửa điểm danh', approve_edit: 'Duyệt sửa điểm danh', reject_edit: 'Từ chối sửa điểm danh', contact_parent: 'Liên hệ phụ huynh', checkin: 'Xác nhận có mặt', serve: 'Phát suất ăn', unserve: 'Bỏ phát suất ăn',
  import: 'Nhập danh sách', link_guardian: 'Thêm phụ huynh', create_portal: 'Tạo tài khoản học viên', enroll: 'Thêm vào lớp', unenroll: 'Đưa ra khỏi lớp', end: 'Kết thúc lịch',
};
// Tên các mục trong chi tiết thao tác (khoá đã đổi về dạng chữ_thường).
const FIELD = {
  status: 'Trạng thái', new_status: 'Trạng thái mới', note: 'Ghi chú', reason: 'Lý do', name: 'Tên', email: 'Email', phone: 'Số điện thoại', role: 'Vai trò', roles: 'Vai trò', scope: 'Phạm vi', scope_type: 'Cấp', scope_id: 'Phạm vi',
  date: 'Ngày', date_from: 'Từ ngày', date_to: 'Đến ngày', amount: 'Số tiền', kind: 'Loại', category: 'Danh mục', branch_id: 'Chi nhánh', school_id: 'Trường', student_id: 'Học viên', student_ids: 'Học viên', class_id: 'Lớp',
  teacher_id: 'Giáo viên', room_id: 'Phòng', user_id: 'Người', parent: 'Phụ huynh', parent_id: 'Phụ huynh', advisor_id: 'Cố vấn', title: 'Tiêu đề', subject: 'Môn', max_score: 'Thang điểm', content: 'Nội dung đã học', homework: 'Dặn dò',
  count: 'Số lượng', capacity: 'Sức chứa', meal_notice_hours: 'Báo nghỉ trước (giờ)', meal_deduct_meals: 'Bữa được trừ', overnight_cutoff: 'Giờ chốt ở lại', meal_cutoffs: 'Giờ chốt suất ăn', office_ips: 'IP văn phòng',
  contract_start: 'Bắt đầu hợp đồng', contract_end: 'Hết hợp đồng', active: 'Đang dùng', residency: 'Hình thức', dob: 'Ngày sinh', gender: 'Giới tính', code: 'Mã', address: 'Địa chỉ', period: 'Kỳ', late: 'Đăng ký trễ', meals: 'Suất ăn', meal: 'Bữa',
  method: 'Cách chấm', time: 'Giờ', wd: 'Thứ', weekday: 'Thứ', start: 'Bắt đầu', end: 'Kết thúc', start_time: 'Bắt đầu', end_time: 'Kết thúc', valid_from: 'Áp dụng từ', valid_to: 'Áp dụng đến', receipt: 'Có chứng từ', source: 'Nguồn',
  message: 'Nội dung', students: 'Số học viên', users: 'Số người', dates: 'Ngày', days: 'Số ngày', scored: 'Số điểm đã nhập', created: 'Số đã tạo', relation: 'Quan hệ', decided_by: 'Người duyệt', decided_at: 'Lúc duyệt', requested_by: 'Người gửi',
  created_by: 'Người tạo', updated_by: 'Người sửa', base: 'Lương cố định', hourly_rate: 'Lương mỗi giờ dạy', allowance: 'Phụ cấp', deduction: 'Khấu trừ', clock_kind: 'Chấm', breakfast: 'Bữa sáng', lunch: 'Bữa trưa', dinner: 'Bữa tối',
  deducted: 'Được trừ suất', checked_in_at: 'Lúc có mặt', checked_in_by: 'Người xác nhận', decision_note: 'Ghi chú duyệt', guardian_name: 'Phụ huynh', guardian_phone: 'SĐT phụ huynh',
};
const HIDDEN = new Set(['id', 'created_at', 'updated_at', 'password_hash', 'must_change_password', 'receipt_key']);
const ENUM = {
  status: { ...ATT, pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối', cancelled: 'Đã huỷ', active: 'Đang hoạt động', inactive: 'Ngừng', draft: 'Nháp', left: 'Đã nghỉ học' },
  kind: { in: 'Thu', out: 'Chi', leave: 'Nghỉ phép', missed_clock: 'Quên chấm công', fixed: 'Lương cố định', hourly: 'Theo giờ dạy', mixed: 'Cố định và giờ dạy' },
  method: { qr: 'Mã QR', ip: 'IP văn phòng', manual: 'Nhập tay' }, source: { manual: 'Nhập tay', agent: 'Nhập bằng câu', teacher: 'Giáo viên', leave: 'Đơn nghỉ' },
  residency: { day: 'Bán trú', boarding: 'Nội trú' }, scope_type: { all: 'Toàn hệ thống', branch: 'Chi nhánh', school: 'Trường' }, clock_kind: { in: 'Vào', out: 'Ra' }, gender: { male: 'Nam', female: 'Nữ', other: 'Khác' },
  meal: { breakfast: 'Bữa sáng', lunch: 'Bữa trưa', dinner: 'Bữa tối' },
};
ENUM.new_status = ENUM.status;
const YESNO = new Set(['active', 'late', 'receipt', 'deducted']);
const MONEY = new Set(['amount', 'base', 'hourly_rate', 'allowance', 'deduction']);
const DAY = ['', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật'];
const snake = (k) => k.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
const fieldLabel = (k) => FIELD[snake(k)] ?? (/^\d{4}-\d{2}-\d{2}$/.test(k) ? fmtDate(k) : snake(k).replace(/_/g, ' '));
const parseJson = (s) => { if (!s) return null; try { return JSON.parse(s); } catch { return s; } };

/** Đổi một giá trị trong nhật ký thành chữ người đọc được (chưa escape). */
function auditValue(key, v, d) {
  const k = snake(key);
  if (v === null || v === undefined || v === '') return '';
  if (typeof v === 'string' && /^[[{]/.test(v)) { const p = parseJson(v); if (typeof p === 'object') v = p; }
  if (Array.isArray(v)) return v.map((x) => auditValue(key, x, d)).filter(Boolean).join(typeof v[0] === 'object' ? ' | ' : ', ');
  if (typeof v === 'object') return Object.entries(v).filter(([k2]) => !HIDDEN.has(snake(k2))).map(([k2, x]) => [fieldLabel(k2), auditValue(k2, x, d)]).filter(([, x]) => x).map(([l, x]) => l + ': ' + x).join('; ');
  if (typeof v === 'boolean') return v ? 'Có' : 'Không';
  if (YESNO.has(k) && (v === 0 || v === 1)) return v ? 'Có' : 'Không';
  if (MONEY.has(k) && typeof v === 'number') return money(v);
  if ((k === 'wd' || k === 'weekday') && DAY[v]) return DAY[v];
  if (k.endsWith('_at') && typeof v === 'number') return fmtDateTime(v);
  if (typeof v !== 'string') return String(v);
  if (d.names[v]) return d.names[v];
  if (k === 'role') return d.roles[v] ?? v;
  if (k === 'meal_deduct_meals') return v.split(',').map((m) => ENUM.meal[m] ?? m).join(', ');
  if (ENUM[k]?.[v]) return ENUM[k][v];
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return fmtDate(v);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(v)) return '(đã xoá)';
  return v;
}

/** Bảng "Mục, Trước, Sau". Khi có cả trước và sau thì chỉ hiện mục thay đổi. */
function auditDetail(x, d) {
  const b = parseJson(x.before), a = parseJson(x.after);
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : v == null ? null : { value: v });
  const bo = obj(b), ao = obj(a);
  const keys = [...new Set([...Object.keys(bo ?? {}), ...Object.keys(ao ?? {})])].filter((k) => !HIDDEN.has(snake(k)));
  let rows = keys.map((k) => ({ label: k === 'value' ? 'Giá trị' : fieldLabel(k), before: bo ? auditValue(k, bo[k], d) : '', after: ao ? auditValue(k, ao[k], d) : '' }));
  rows = bo && ao ? rows.filter((r) => r.before !== r.after) : rows.filter((r) => r.before || r.after);
  if (!rows.length) return `<p class="muted">${bo && ao ? 'Không có mục nào thay đổi.' : 'Không có chi tiết.'}</p>`;
  const cell = (t) => `<td style="white-space:pre-wrap">${t ? esc(t) : '<span class="muted">—</span>'}</td>`;
  return `<div class="table-wrap"><table><thead><tr><th>Mục</th>${bo ? '<th>Trước</th>' : ''}${ao ? `<th>${bo ? 'Sau' : 'Nội dung'}</th>` : ''}</tr></thead><tbody>
    ${rows.map((r) => `<tr><td class="muted">${esc(r.label)}</td>${bo ? cell(r.before) : ''}${ao ? cell(r.after) : ''}</tr>`).join('')}</tbody></table></div>`;
}

/** Thao tác này nhắm tới ai / cái gì: tên tài khoản, học viên, lớp, phòng… */
function auditTarget(x, d) {
  if (x.entity === 'month') return 'tháng ' + x.entity_id;
  const b = parseJson(x.before), a = parseJson(x.after);
  for (const id of [x.entity_id, a?.studentId, b?.student_id, a?.classId, b?.class_id, b?.user_id]) if (id && d.names[id]) return d.names[id];
  return a?.name ?? b?.name ?? a?.title ?? b?.title ?? '';
}

export async function renderAudit(page, _p, { setTitle }) {
  setTitle('Nhật ký thao tác');
  const q = hashQuery();
  const month = q.get('month') ?? thisMonth();
  const entity = q.get('entity') ?? '';
  const d = await api(`/api/audit?month=${month}${entity ? '&entity=' + entity : ''}`);
  const what = (x) => { const t = auditTarget(x, d); return esc(x.entity_label) + (t ? `<div class="muted small">${esc(t)}</div>` : ''); };
  page.innerHTML = `<div class="spread"><form class="row" id="f"><input type="month" name="month" value="${esc(month)}"><select name="entity"><option value="">Mọi loại</option>${Object.entries(d.entities).map(([k, v]) => `<option value="${esc(k)}"${k === entity ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></form><span class="muted small">${d.entries.length} dòng (tối đa 1000)</span></div>
    <div class="card">${d.entries.length ? `<div class="table-wrap"><table><thead><tr><th>Lúc</th><th>Người</th><th>Thao tác</th><th>Đối tượng</th><th>Nơi</th><th></th></tr></thead><tbody>
    ${d.entries.map((x, i) => `<tr><td class="small">${fmtDateTime(x.at)}</td><td>${esc(x.user_name ?? '—')}</td><td>${esc(ACTION[x.action] ?? x.action)}</td><td>${what(x)}</td><td class="small">${esc(x.school_name ?? (x.branch_id ? branchName(x.branch_id) : ''))}</td>
      <td><button class="btn small" data-i="${i}" type="button">Chi tiết</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Không có thao tác nào.</div>'}</div>`;
  $('#f').onchange = () => { const f = new FormData($('#f')); location.hash = `#/audit?month=${f.get('month')}&entity=${f.get('entity')}`; };
  page.onclick = (e) => {
    const b = e.target.closest('[data-i]');
    if (!b) return;
    const x = d.entries[Number(b.dataset.i)];
    const target = auditTarget(x, d);
    const place = x.school_name ?? (x.branch_id ? branchName(x.branch_id) : '');
    const line = (l, v) => (v ? `<div><span class="muted">${l}:</span> ${esc(v)}</div>` : '');
    dialog('Chi tiết thao tác', `<div class="full">
      <div style="display:grid;gap:4px;margin-bottom:14px">${line('Thao tác', `${ACTION[x.action] ?? x.action} · ${x.entity_label}`)}${line('Đối tượng', target)}${line('Người thực hiện', x.user_name)}${line('Lúc', fmtDateTime(x.at))}${line('Nơi', place)}</div>
      ${x.before || x.after ? auditDetail(x, d) : ''}</div>`, { ok: null, wide: true });
  };
}
