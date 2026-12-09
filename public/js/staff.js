// Nhân sự: chấm công, màn hình QR, bảng công, ca làm, đơn, lương.
import {
  $, $$, R, addDays, api, csvLink, dialog, esc, fail, field, fmtDate, fmtDay, has, money, mySchools, schoolSelect, state, thisMonth, today, toast,
} from './core.js';

const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] ?? '');

// ================= Chấm công của tôi =================
export async function renderClock(page, _p, { setTitle }) {
  setTitle('Chấm công');
  const q = hashQuery();
  const month = q.get('month') ?? thisMonth();
  const ts = await api('/api/timesheet?month=' + month);
  const schools = mySchools(R.staff);
  const fromQr = q.get('s') && q.get('c');
  page.innerHTML = `<div class="card"><h2>Chấm công hôm nay</h2>
    <form class="form" id="clockForm">
      ${field('Cơ sở', `<select name="schoolId">${schools.map((s) => `<option value="${esc(s.id)}"${s.id === q.get('s') ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`)}
      ${field('Mã trên màn hình QR (bỏ trống nếu đang ở mạng văn phòng)', `<input name="code" value="${esc(q.get('c') ?? '')}" autocomplete="off" maxlength="10">`)}
      <div class="row"><button class="btn primary" value="in" type="submit">Chấm vào</button><button class="btn" value="out" type="submit">Chấm ra</button></div>
    </form>${fromQr ? '<p class="muted small">Đã điền mã từ QR. Bấm Chấm vào / Chấm ra trong vòng 2 phút.</p>' : ''}</div>
    <div class="card"><div class="spread"><h2 style="margin:0">Bảng công tháng</h2><div class="row"><input type="month" id="m" value="${esc(month)}"><button class="btn small" id="newReq" type="button">Gửi đơn nghỉ / quên chấm</button></div></div>
      <div class="row" style="margin-bottom:10px"><span class="tag ok">${ts.summary.workDays} ngày công</span><span class="tag info">${ts.summary.leaveDays} ngày phép</span><span class="tag warn">${ts.summary.lateCount} lần muộn</span><span class="tag warn">${ts.summary.earlyCount} lần về sớm</span>${ts.summary.absentDays ? `<span class="tag bad">${ts.summary.absentDays} ngày vắng</span>` : ''}</div>
      ${timesheetTable(ts.days)}</div>`;
  $('#clockForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const r = await api('/api/clock', { method: 'POST', body: { kind: e.submitter.value, schoolId: fd.get('schoolId'), code: fd.get('code')?.trim() || undefined } });
      toast(`Đã chấm ${e.submitter.value === 'in' ? 'vào' : 'ra'} lúc ${r.time}.${r.note ? ' ' + r.note : ''}`, !!r.note);
      if (fromQr) history.replaceState(null, '', '#/clock');
      renderClock(page, [], { setTitle });
    } catch (err) { fail(err); }
  };
  $('#m').onchange = (e) => { location.hash = '#/clock?month=' + e.target.value; };
  $('#newReq').onclick = () => requestDialog(() => renderClock(page, [], { setTitle }));
}

function timesheetTable(days) {
  const rows = days.filter((d) => d.shift || d.firstIn || d.onLeave);
  if (!rows.length) return '<div class="empty">Chưa có ca hay lượt chấm nào trong tháng.</div>';
  return `<div class="table-wrap"><table><thead><tr><th>Ngày</th><th>Ca</th><th>Vào</th><th>Ra</th><th></th></tr></thead><tbody>${rows.map((d) => `<tr><td>${fmtDay(d.date)}</td><td class="small">${esc(d.shift)}</td><td>${esc(d.firstIn ?? '')}</td><td>${esc(d.lastOut ?? '')}</td>
    <td>${d.onLeave ? '<span class="tag info">Nghỉ phép</span>' : ''}${d.late ? `<span class="tag warn">Muộn ${d.late}′</span> ` : ''}${d.early ? `<span class="tag warn">Sớm ${d.early}′</span> ` : ''}${d.missingOut ? '<span class="tag warn">Thiếu giờ ra</span>' : ''}${d.absent ? '<span class="tag bad">Vắng</span>' : ''}</td></tr>`).join('')}</tbody></table></div>`;
}

async function requestDialog(done) {
  const fd = await dialog('Gửi đơn', `
    ${field('Loại đơn', `<select name="kind">${has(...R.staff.filter((r) => r !== 'talent_teacher')) ? '<option value="leave">Nghỉ phép</option>' : ''}<option value="missed_clock">Quên chấm công</option></select>`)}
    ${field('Ngày', `<input type="date" name="date" value="${today()}" required>`)}
    ${field('Đến ngày (nghỉ phép)', '<input type="date" name="dateTo">')}
    ${field('Quên chấm (vào / ra)', '<select name="clockKind"><option value="in">Vào</option><option value="out">Ra</option></select>')}
    ${field('Giờ thực tế (quên chấm)', '<input type="time" name="time">')}
    ${field('Lý do', '<textarea name="reason" required></textarea>', 'full')}`, { ok: 'Gửi' });
  if (!fd) return;
  try { await api('/api/staff-requests', { method: 'POST', body: Object.fromEntries(fd) }); toast('Đã gửi đơn, chờ duyệt.'); done?.(); } catch (err) { fail(err); }
}

// ================= Màn hình QR ở cơ sở =================
let qrTimer;
export async function renderClockQr(page, _p, { setTitle }) {
  setTitle('Màn hình QR chấm công');
  clearInterval(qrTimer);
  page.innerHTML = `<div class="row no-print">${schoolSelect([...R.shifts, 'branch_director'])}<span class="muted small">Đặt máy này ở cổng hoặc văn phòng. Mã đổi mỗi phút.</span></div><div class="qr-screen" id="qr"></div>`;
  const sel = $('[name=schoolId]');
  const draw = async () => {
    if (!document.body.contains(page) || !location.hash.startsWith('#/clock-qr')) return clearInterval(qrTimer);
    try {
      const r = await api('/api/clock/qr?schoolId=' + sel.value);
      const link = `${location.origin}/#/clock?s=${encodeURIComponent(r.schoolId)}&c=${r.code}`;
      const left = Math.max(0, Math.round((r.expiresAt - Date.now()) / 1000));
      $('#qr').innerHTML = `<div class="qr-code">${esc(r.code)}</div><div class="muted">Nhân sự mở <b>Chấm công</b> trên điện thoại, nhập mã này (còn ~${left} giây, mã cũ dùng thêm 2 phút).</div>
        <div class="small muted">Hoặc mở liên kết: <code>${esc(link)}</code></div>`;
    } catch (err) { $('#qr').innerHTML = `<div class="notice bad">${esc(err.message)}</div>`; }
  };
  if (!sel.value) { $('#qr').innerHTML = '<div class="empty">Không có cơ sở nào.</div>'; return; }
  sel.onchange = draw;
  await draw();
  qrTimer = setInterval(draw, 15_000);
}

// ================= Nhân sự: bảng công, ca, lương =================
export async function renderHr(page, _p, { setTitle }) {
  setTitle('Nhân sự và lương');
  const q = hashQuery();
  const tabs = [
    ['timesheets', 'Bảng công', has('hr', 'principal', 'vice_principal', 'branch_director', 'ceo', 'cfo', 'accountant')],
    ['shifts', 'Ca làm', has(...R.shifts)],
    ['salary', 'Cấu hình lương', has(...R.payrollView)],
    ['payroll', 'Bảng lương', has(...R.payrollView)],
  ].filter((t) => t[2]);
  const tab = tabs.some((t) => t[0] === q.get('tab')) ? q.get('tab') : tabs[0]?.[0];
  const month = q.get('month') ?? thisMonth();
  page.innerHTML = `<nav class="tabs">${tabs.map(([k, l]) => `<a href="#/hr?tab=${k}&month=${month}" class="${k === tab ? 'on' : ''}">${l}</a>`).join('')}</nav><div id="hr"></div>`;
  const box = $('#hr');
  const redo = () => renderHr(page, [], { setTitle });
  if (tab === 'timesheets') return timesheetsTab(box, month);
  if (tab === 'shifts') return shiftsTab(box, q.get('from') ?? today(), redo);
  if (tab === 'salary') return salaryTab(box, redo);
  if (tab === 'payroll') return payrollTab(box, month, redo);
  box.innerHTML = '<div class="empty">Vai trò của bạn không có mục nhân sự.</div>';
}

const monthPicker = (month, tab) => `<input type="month" value="${esc(month)}" onchange="location.hash='#/hr?tab=${tab}&month='+this.value">`;

async function timesheetsTab(box, month) {
  const { rows } = await api('/api/timesheets?month=' + month);
  box.innerHTML = `<div class="card"><div class="spread">${monthPicker(month, 'timesheets')}${csvLink('/api/timesheets?month=' + month)}</div>
    ${rows.length ? `<div class="table-wrap"><table><thead><tr><th>Họ tên</th><th class="num">Ngày công</th><th class="num">Phép</th><th class="num">Muộn</th><th class="num">Về sớm</th><th class="num">Vắng</th><th class="num">Giờ dạy</th><th></th></tr></thead><tbody>${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="num">${r.workDays}</td><td class="num">${r.leaveDays}</td><td class="num">${r.lateCount}</td><td class="num">${r.earlyCount}</td><td class="num">${r.absentDays}</td><td class="num">${r.teachingHours}</td><td><button class="btn small" data-user="${esc(r.userId)}" data-name="${esc(r.name)}" type="button">Chi tiết</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Không có nhân sự trong phạm vi.</div>'}</div>`;
  box.onclick = async (e) => {
    const b = e.target.closest('[data-user]');
    if (!b) return;
    try {
      const ts = await api(`/api/timesheet?month=${month}&userId=${b.dataset.user}`);
      dialog(`Bảng công ${b.dataset.name} · ${month}`, `<div class="full">${timesheetTable(ts.days)}</div>`, { ok: null, wide: true });
    } catch (err) { fail(err); }
  };
}

async function shiftsTab(box, from, redo) {
  const wd = new Date(from + 'T00:00:00Z').getUTCDay() || 7;
  const start = addDays(from, 1 - wd);
  const days = [...Array(7)].map((_, i) => addDays(start, i));
  const [{ shifts }, { assignments }, { staff }] = await Promise.all([api('/api/shifts'), api(`/api/shift-assignments?from=${days[0]}&to=${days[6]}`), api('/api/staff')]);
  const schools = mySchools(R.shifts);
  box.innerHTML = `<div class="card"><div class="spread"><h2 style="margin:0">Các ca</h2><button class="btn small" id="newShift" type="button">+ Ca mới</button></div>
    ${shifts.length ? shifts.map((s) => `<span class="tag" style="margin:2px">${esc(s.name)} ${esc(s.start_time)}–${esc(s.end_time)}${s.school_id ? ' · ' + esc(schools.find((x) => x.id === s.school_id)?.name ?? '') : ''}</span>`).join('') : '<div class="muted small">Chưa có ca.</div>'}</div>
    <div class="card"><div class="spread"><div class="row"><button class="btn small" data-week="-7" type="button">‹</button><b>Tuần ${fmtDate(days[0])} – ${fmtDate(days[6])}</b><button class="btn small" data-week="7" type="button">›</button></div>
      <div class="row"><button class="btn small primary" id="assign" type="button">Xếp ca</button><button class="btn small danger" id="unassign" type="button">Bỏ ca</button></div></div>
    <div class="table-wrap"><table><thead><tr><th>Nhân sự</th>${days.map((d) => `<th>${fmtDay(d)}</th>`).join('')}</tr></thead><tbody>${staff.map((u) => `<tr><td>${esc(u.name)}</td>${days.map((d) => `<td class="small">${assignments.filter((a) => a.user_id === u.id && a.date === d).map((a) => esc(a.name)).join('<br>')}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  $$('[data-week]', box).forEach((b) => { b.onclick = () => { location.hash = `#/hr?tab=shifts&from=${addDays(start, Number(b.dataset.week))}`; }; });
  $('#newShift').onclick = async () => {
    const fd = await dialog('Ca mới', `${field('Tên ca', '<input name="name" required placeholder="Ca sáng">')}${field('Bắt đầu', '<input type="time" name="startTime" required>')}${field('Kết thúc', '<input type="time" name="endTime" required>')}
      ${field('Áp dụng cho', `<select name="schoolId">${has('hr', 'ceo') ? '<option value="">Mọi cơ sở</option>' : ''}${schools.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>`)}`);
    if (!fd) return;
    try { await api('/api/shifts', { method: 'POST', body: Object.fromEntries(fd) }); redo(); } catch (err) { fail(err); }
  };
  const assign = async (remove) => {
    if (!shifts.length) return toast('Tạo ca trước.', true);
    const fd = await dialog(remove ? 'Bỏ ca' : 'Xếp ca', `${field('Ca', `<select name="shiftId">${shifts.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} ${esc(s.start_time)}–${esc(s.end_time)}</option>`).join('')}</select>`)}
      <div class="full"><b class="small">Ngày</b><div class="row">${days.map((d) => `<label class="small"><input type="checkbox" name="date" value="${d}"${!remove && new Date(d + 'T00:00:00Z').getUTCDay() % 6 ? ' checked' : ''}> ${fmtDay(d)}</label>`).join('')}</div></div>
      <div class="full"><b class="small">Nhân sự</b><div style="max-height:240px;overflow:auto">${staff.map((u) => `<label style="display:block" class="small"><input type="checkbox" name="user" value="${esc(u.id)}"> ${esc(u.name)}</label>`).join('')}</div></div>`, { ok: remove ? 'Bỏ ca' : 'Xếp ca', danger: remove, wide: true });
    if (!fd) return;
    try { await api('/api/shift-assignments', { method: 'POST', body: { shiftId: fd.get('shiftId'), dates: fd.getAll('date'), userIds: fd.getAll('user'), remove } }); redo(); } catch (err) { fail(err); }
  };
  $('#assign').onclick = () => assign(false);
  $('#unassign').onclick = () => assign(true);
}

const KIND = { fixed: 'Cố định', hourly: 'Theo giờ dạy', mixed: 'Cố định + giờ dạy' };

async function salaryTab(box, redo) {
  const { users } = await api('/api/salary-configs');
  const canEdit = has('hr');
  box.innerHTML = `<div class="card"><p class="muted small" style="margin-top:0">Lương cố định tính theo ngày công / ngày công chuẩn (tối đa 100%). Lương giờ nhân với giờ dạy đã điểm danh.</p>
    <div class="table-wrap"><table><thead><tr><th>Họ tên</th><th>Kiểu</th><th class="num">Cố định</th><th class="num">Lương giờ</th><th class="num">Phụ cấp</th><th class="num">Khấu trừ</th><th class="num">Công chuẩn</th><th></th></tr></thead><tbody>
    ${users.map((u) => { const c = u.config; return `<tr><td>${esc(u.name)}${u.contractEnd ? ` <span class="muted small">HĐ đến ${fmtDate(u.contractEnd)}</span>` : ''}</td><td>${c ? KIND[c.kind] : '<span class="tag warn">Chưa có</span>'}</td><td class="num">${c ? money(c.base) : ''}</td><td class="num">${c ? money(c.hourly_rate) : ''}</td><td class="num">${c ? money(c.allowance) : ''}</td><td class="num">${c ? money(c.deduction) : ''}</td><td class="num">${c?.standard_days ?? ''}</td>
      <td>${canEdit ? `<button class="btn small" data-cfg="${esc(u.id)}" type="button">Sửa</button>` : ''}</td></tr>`; }).join('')}</tbody></table></div></div>`;
  box.onclick = async (e) => {
    const b = e.target.closest('[data-cfg]');
    if (!b) return;
    const u = users.find((x) => x.id === b.dataset.cfg), c = u.config ?? {};
    const fd = await dialog('Lương: ' + u.name, `${field('Kiểu lương', `<select name="kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}"${c.kind === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`)}
      ${field('Lương cố định / tháng', `<input type="number" name="base" min="0" value="${c.base ?? 0}">`)}${field('Lương / giờ dạy', `<input type="number" name="hourlyRate" min="0" value="${c.hourly_rate ?? 0}">`)}
      ${field('Phụ cấp', `<input type="number" name="allowance" min="0" value="${c.allowance ?? 0}">`)}${field('Khấu trừ (BH, ...)', `<input type="number" name="deduction" min="0" value="${c.deduction ?? 0}">`)}
      ${field('Ngày công chuẩn', `<input type="number" name="standardDays" min="1" max="31" value="${c.standard_days ?? 26}">`)}`);
    if (!fd) return;
    try { await api('/api/salary-configs/' + u.id, { method: 'POST', body: Object.fromEntries(fd) }); toast('Đã lưu.'); redo(); } catch (err) { fail(err); }
  };
}

async function payrollTab(box, month, redo) {
  const d = await api('/api/payrolls?month=' + month);
  const drafts = d.payrolls.filter((p) => p.status === 'draft');
  box.innerHTML = `<div class="card"><div class="spread"><div class="row">${monthPicker(month, 'payroll')}<b>Tổng: ${money(d.total)}</b></div>
    <div class="row">${has('hr') ? '<button class="btn small" id="gen" type="button">Lập / tính lại bảng lương</button>' : ''}${has('cfo') && drafts.length ? `<button class="btn small primary" id="approve" type="button">Duyệt ${drafts.length} phiếu</button>` : ''}${csvLink('/api/payrolls?month=' + month)}</div></div>
    ${d.payrolls.length ? `<div class="table-wrap"><table><thead><tr><th>Họ tên</th><th class="num">Công</th><th class="num">Muộn</th><th class="num">Giờ dạy</th><th class="num">Cố định</th><th class="num">Giờ dạy</th><th class="num">Phụ cấp</th><th class="num">Khấu trừ</th><th class="num">Thực nhận</th><th></th></tr></thead><tbody>
    ${d.payrolls.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${p.work_days}</td><td class="num">${p.late_count}</td><td class="num">${p.teaching_hours}</td><td class="num">${money(p.base)}</td><td class="num">${money(p.teaching_pay)}</td><td class="num">${money(p.allowance)}</td><td class="num">${money(p.deduction)}</td><td class="num"><b>${money(p.total)}</b></td>
      <td>${p.status === 'approved' ? `<span class="tag ok">Đã duyệt</span>` : '<span class="tag warn">Chờ CFO</span>'}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Chưa lập bảng lương tháng này.</div>'}</div>`;
  if ($('#gen')) $('#gen').onclick = async () => {
    try { const r = await api('/api/payrolls/generate', { method: 'POST', body: { month } }); toast(`Đã tính ${r.count} phiếu. Phiếu đã duyệt giữ nguyên.`); redo(); } catch (err) { fail(err); }
  };
  if ($('#approve')) $('#approve').onclick = async () => {
    try { const r = await api('/api/payrolls/approve', { method: 'POST', body: { month } }); toast(`Đã duyệt ${r.approved} phiếu.`); redo(); } catch (err) { fail(err); }
  };
}

