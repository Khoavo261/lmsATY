// Học viên, lớp và lịch học, chi nhánh / trường / phòng, tài khoản.
import { diaryTab, gradesTab } from './teaching.js';
import { $, $$, ATT, ATT_TAG, MEAL, R, RESIDENCY, WEEKDAY, addDays, api, confirmBox, dialog, esc, fail, field, fmtDate, fmtDateTime, fmtDay, has, icon, mySchools, schoolName, schoolSelect, showInfo, state, thisMonth, toast, today } from './core.js';
import { timetableHtml } from './family.js';

const GENDER = { male: 'Nam', female: 'Nữ', other: 'Khác' };

// ================= Học viên =================
export async function renderStudents(page, _p, { setTitle }) {
  setTitle('Học viên');
  const canManage = has(...R.schoolAdmin);
  page.innerHTML = `<div class="card"><div class="spread"><form class="row" id="filter">${schoolSelect([...R.orgView, 'boarding', 'kitchen', 'advisor', ...R.teaching], 'schoolId', { all: true })}<input name="q" placeholder="Tìm tên hoặc mã"><button class="btn">Lọc</button></form>
    ${canManage ? '<div class="row"><button class="btn" id="import" type="button">Nhập từ Excel</button><button class="btn primary" id="add" type="button">+ Thêm học viên</button></div>' : ''}</div><div id="list"></div></div>`;
  const load = async () => {
    const q = new URLSearchParams(new FormData($('#filter')));
    const { students } = await api('/api/students?' + q);
    $('#list').innerHTML = students.length ? `<div class="table-wrap"><table><thead><tr><th>Mã</th><th>Họ tên</th><th>Ngày sinh</th><th>Trường</th><th>Hình thức</th><th>Cố vấn</th><th>Trạng thái</th></tr></thead><tbody>
      ${students.map((s) => `<tr><td>${esc(s.code)}</td><td><a href="#/student/${esc(s.id)}">${esc(s.name)}</a></td><td>${fmtDate(s.dob)}</td><td>${esc(schoolName(s.school_id))}</td><td>${RESIDENCY[s.residency] ?? ''}</td><td>${esc(s.advisor_name ?? '')}</td><td>${s.status === 'active' ? '<span class="tag ok">Đang học</span>' : `<span class="tag">${s.status === 'paused' ? 'Tạm nghỉ' : 'Đã nghỉ'}</span>`}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Chưa có học viên.</div>';
  };
  $('#filter').onsubmit = (e) => { e.preventDefault(); load().catch(fail); };
  if (canManage) {
    $('#add').onclick = async () => {
      const classes = (await api('/api/classes')).classes;
      const fd = await dialog('Thêm học viên', field('Trường', schoolSelect(R.schoolAdmin)) + field('Họ tên', '<input name="name" required>') + field('Ngày sinh', '<input type="date" name="dob">')
        + field('Giới tính', '<select name="gender"><option value="">—</option><option value="male">Nam</option><option value="female">Nữ</option></select>')
        + field('Hình thức', `<select name="residency">${Object.entries(RESIDENCY).map(([k, v]) => `<option value="${k}"${'day' === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`)
        + field('Xếp vào lớp', `<select name="classId"><option value="">Chưa xếp</option>${classes.map((c) => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(schoolName(c.school_id))}</option>`).join('')}</select>`)
        + field('Mã học viên (để trống: tự tạo)', '<input name="code">') + field('Ghi chú', '<textarea name="note"></textarea>', 'full'));
      if (!fd) return;
      try { const r = await api('/api/students', { method: 'POST', body: Object.fromEntries(fd) }); toast(`Đã thêm, mã ${r.code}.`); location.hash = '#/student/' + r.id; } catch (err) { fail(err); }
    };
    $('#import').onclick = async () => {
      const fd = await dialog('Nhập học viên từ Excel', field('Trường', schoolSelect(R.schoolAdmin))
        + `<p class="full small muted" style="margin:0">Trong Excel, chọn các cột theo thứ tự <b>Họ tên · Ngày sinh · Giới tính · Lớp · Mã</b> (chỉ Họ tên bắt buộc), bấm Ctrl+C rồi dán vào ô dưới. File CSV cũng được.</p>`
        + '<textarea class="full" name="text" style="min-height:200px" required placeholder="Nguyễn Văn An	12/03/2015	Nam	Lớp 3A"></textarea>', { ok: 'Nhập', wide: true });
      if (!fd) return;
      try {
        const r = await api('/api/students/import', { method: 'POST', body: Object.fromEntries(fd) });
        await showInfo('Kết quả nhập', `<p>Đã thêm <b>${r.created}</b> học viên.</p>${r.errors.length ? `<div class="notice bad">${r.errors.map(esc).join('<br>')}</div>` : ''}`);
        load().catch(fail);
      } catch (err) { fail(err); }
    };
  }
  await load();
}

export async function renderStudent(page, [id, tab = 'info'], { setTitle }) {
  const d = await api('/api/students/' + id);
  const s = d.student;
  const acc = new Set(d.access);
  const manage = acc.has('manage');
  const family = acc.has('guardian') || acc.has('self');
  setTitle(s.name);
  const TABS = [['info', 'Hồ sơ'], ['timetable', 'Lịch học'], ['attendance', 'Điểm danh'], ['meals', 'Bữa ăn'], ['leaves', s.residency === 'boarding' ? 'Nghỉ, ở lại' : 'Nghỉ, ăn tối'], ['grades', 'Điểm'], ['diary', 'Báo bài'], ['comments', 'Nhận xét'], ['report', 'Báo cáo tháng']];
  page.innerHTML = `<div class="spread"><div><b style="font-size:18px">${esc(s.name)}</b> <span class="muted">· ${esc(s.code)} · ${esc(schoolName(s.school_id))}</span> <span class="tag">${RESIDENCY[s.residency] ?? ''}</span></div>
    <div class="row">${family && acc.has('guardian') ? '<button class="btn" id="leave" type="button">Xin nghỉ cho con</button>' + (s.residency === 'boarding' ? '<button class="btn" id="night" type="button">Đăng ký ở lại T7, CN</button>' : '<button class="btn" id="dinner" type="button">Đăng ký ăn tối</button>') : ''}
    ${['manage', 'teach', 'advise'].some((a) => acc.has(a)) ? '<button class="btn" id="contact" type="button">Nhắn phụ huynh</button>' : ''}</div></div>
    <nav class="tabs">${TABS.map(([k, l]) => `<a href="#/student/${esc(id)}/${k}" class="${tab === k ? 'on' : ''}">${l}</a>`).join('')}</nav><div id="tab"></div>`;
  const box = $('#tab');

  if ($('#leave')) $('#leave').onclick = () => leaveDialog(s, () => renderStudent(page, [id, tab], { setTitle }));
  if ($('#night')) $('#night').onclick = () => weekendDialog(s, () => renderStudent(page, [id, tab], { setTitle }));
  if ($('#dinner')) $('#dinner').onclick = () => dinnerDialog(s, () => renderStudent(page, [id, tab], { setTitle }));
  if ($('#contact')) $('#contact').onclick = async () => {
    const fd = await dialog('Nhắn phụ huynh của ' + s.name, '<textarea class="full" name="message" required></textarea>', { ok: 'Gửi' });
    if (!fd) return;
    try { const r = await api(`/api/students/${id}/contact`, { method: 'POST', body: { message: fd.get('message') } }); toast(`Đã gửi cho ${r.sent} phụ huynh.`); } catch (err) { fail(err); }
  };

  if (tab === 'info') {
    box.innerHTML = `<div class="card"><table><tbody>
      <tr><th>Ngày sinh</th><td>${fmtDate(s.dob)}</td></tr><tr><th>Giới tính</th><td>${esc(GENDER[s.gender] ?? '')}</td></tr>
      <tr><th>Hình thức</th><td>${RESIDENCY[s.residency] ?? ''}</td></tr>
      <tr><th>Lớp</th><td>${d.classes.map((c) => esc(c.name)).join(', ') || '<span class="muted">Chưa xếp lớp</span>'}</td></tr>
      <tr><th>Cố vấn</th><td>${d.advisor ? esc(d.advisor.name) + (d.advisor.phone && !family ? ' · ' + esc(d.advisor.phone) : '') : '<span class="muted">Chưa phân</span>'}</td></tr>
      <tr><th>Phụ huynh</th><td>${d.guardians.map((g) => `${esc(g.name)}${g.relation ? ' (' + esc(g.relation) + ')' : ''}${g.phone ? ' · ' + esc(g.phone) : ''}`).join('<br>') || '<span class="muted">Chưa có</span>'}</td></tr>
      <tr><th>Ghi chú</th><td>${esc(s.note ?? '')}</td></tr></tbody></table>
      ${manage ? '<div class="row" style="margin-top:12px"><button class="btn" id="edit" type="button">Sửa hồ sơ</button><button class="btn" id="guardian" type="button">+ Phụ huynh</button>' + (s.user_id ? '' : '<button class="btn" id="portal" type="button">Tạo tài khoản học viên</button>') + '</div>' : ''}</div>`;
    if (!manage) return;
    $('#edit').onclick = async () => {
      const advisors = (await api('/api/users?role=advisor')).users.filter((u) => u.roles.some((g) => g.role === 'advisor' && g.scope_id === s.school_id));
      const fd = await dialog('Sửa hồ sơ', field('Họ tên', `<input name="name" value="${esc(s.name)}" required>`) + field('Ngày sinh', `<input type="date" name="dob" value="${esc(s.dob ?? '')}">`)
        + field('Giới tính', `<select name="gender"><option value="">—</option>${Object.entries(GENDER).map(([k, v]) => `<option value="${k}"${s.gender === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`)
        + field('Trạng thái', `<select name="status">${[['active', 'Đang học'], ['paused', 'Tạm nghỉ'], ['left', 'Đã nghỉ']].map(([k, v]) => `<option value="${k}"${s.status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`)
        + field('Hình thức', `<select name="residency">${Object.entries(RESIDENCY).map(([k, v]) => `<option value="${k}"${s.residency === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`)
        + field('Cố vấn', `<select name="advisorId"><option value="">Chưa phân</option>${advisors.map((a) => `<option value="${esc(a.id)}"${s.advisor_id === a.id ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`)
        + field('Ghi chú', `<textarea name="note">${esc(s.note ?? '')}</textarea>`, 'full'));
      if (!fd) return;
      try { await api('/api/students/' + id, { method: 'PATCH', body: Object.fromEntries(fd) }); toast('Đã lưu.'); renderStudent(page, [id, tab], { setTitle }); } catch (err) { fail(err); }
    };
    $('#guardian').onclick = async () => {
      const fd = await dialog('Thêm phụ huynh', '<p class="full small muted" style="margin:0">Email đã có tài khoản thì gắn vào; chưa có thì tạo tài khoản mới với mật khẩu tạm.</p>'
        + field('Email', '<input type="email" name="email" required>') + field('Họ tên', '<input name="name">') + field('Số điện thoại', '<input name="phone">') + field('Quan hệ', '<input name="relation" placeholder="Bố / Mẹ / Ông / Bà…">'));
      if (!fd) return;
      try {
        const r = await api(`/api/students/${id}/guardians`, { method: 'POST', body: Object.fromEntries(fd) });
        if (r.tempPassword) await showInfo('Đã tạo tài khoản phụ huynh', `<p>Mật khẩu tạm: <b style="font-size:18px">${esc(r.tempPassword)}</b></p><p class="muted">Gửi cho phụ huynh qua kênh riêng. Lần đầu đăng nhập phải đổi mật khẩu.</p>`);
        else toast('Đã gắn phụ huynh.');
        renderStudent(page, [id, tab], { setTitle });
      } catch (err) { fail(err); }
    };
    if ($('#portal')) $('#portal').onclick = async () => {
      const fd = await dialog('Tài khoản cổng học viên', field('Email đăng nhập', '<input type="email" name="email" required>'));
      if (!fd) return;
      try { const r = await api(`/api/students/${id}/portal`, { method: 'POST', body: Object.fromEntries(fd) }); await showInfo('Đã tạo tài khoản', `<p>Mật khẩu tạm: <b style="font-size:18px">${esc(r.tempPassword)}</b></p>`); renderStudent(page, [id, tab], { setTitle }); } catch (err) { fail(err); }
    };
  }
  if (tab === 'timetable') box.innerHTML = `<div class="card">${await timetableHtml(id)}</div>`;
  if (tab === 'attendance') {
    const a = await api(`/api/students/${id}/attendance?from=${today().slice(0, 7)}-01`);
    box.innerHTML = `<div class="grid" style="margin-bottom:14px">${Object.entries(ATT).map(([k, v]) => `<div class="stat"><small>${v}</small><b>${a.summary[k]}</b></div>`).join('')}</div>
      ${a.summary.streak >= 2 ? `<div class="notice bad">Vắng không phép ${a.summary.streak} buổi liên tiếp gần nhất.</div>` : ''}
      <div class="card"><h2>Tháng này</h2>${a.records.length ? `<table><thead><tr><th>Ngày</th><th>Buổi</th><th>Lớp</th><th>Trạng thái</th><th>Ghi chú</th></tr></thead><tbody>${a.records.map((r) => `<tr><td>${fmtDay(r.date)}</td><td>${esc(r.start_time)}–${esc(r.end_time)}</td><td>${esc(r.class_name)}</td><td><span class="tag ${ATT_TAG[r.status]}">${ATT[r.status]}</span></td><td class="small">${esc(r.note ?? '')}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa có buổi nào được điểm danh.</div>'}</div>`;
  }
  if (tab === 'meals') {
    const m = await api(`/api/students/${id}/meals`);
    const ST = { served: ['Đã ăn', 'ok'], cancelled: ['Đã huỷ (nghỉ)', 'info'], not_served: ['Chưa ghi nhận', 'warn'], planned: ['Có suất', ''] };
    box.innerHTML = `<div class="card"><h2>Bữa ăn 7 ngày gần đây</h2>${m.days.filter((x) => x.meals.length).map((day) => `<h3>${fmtDay(day.date)}</h3><table><tbody>${day.meals.map((x) => `<tr><td style="width:120px">${MEAL[x.meal]}${x.extra ? ' <span class="tag info">đăng ký thêm</span>' : ''}</td><td><span class="tag ${ST[x.status][1]}">${ST[x.status][0]}</span></td><td class="small">${esc(x.menu)}</td></tr>`).join('')}</tbody></table>`).join('') || '<div class="empty">Chưa có bữa nào.</div>'}</div>`;
  }
  if (tab === 'leaves') {
    const boarding = s.residency === 'boarding';
    const [l, o] = await Promise.all([api(`/api/students/${id}/leaves`), api(`/api/students/${id}/${boarding ? 'overnight' : 'dinner'}`)]);
    const canAct = acc.has('guardian') || manage;
    const OST = { pending: ['Chờ xác nhận', 'warn'], approved: ['Đã đăng ký', 'ok'], rejected: ['Từ chối', 'bad'], cancelled: ['Đã huỷ', ''] };
    box.innerHTML = `<div class="card"><h2>Đơn nghỉ</h2>${l.leaves.length ? `<table><thead><tr><th>Ngày</th><th>Lý do</th><th>Bữa ăn</th><th></th></tr></thead><tbody>${l.leaves.map((x) => {
      const meals = JSON.parse(x.meal_result || '[]');
      return `<tr><td>${fmtDate(x.date_from)}${x.date_to !== x.date_from ? ' – ' + fmtDate(x.date_to) : ''}</td><td>${esc(x.reason)}${x.cancelled ? ' <span class="tag">Đã huỷ</span>' : ''}</td>
        <td class="small">${meals.map((m) => `${MEAL[m.meal]} ${m.date.slice(8)}/${m.date.slice(5, 7)}: ${m.deducted ? '<span class="tag ok">được trừ</span>' : '<span class="tag warn">không trừ</span>'}`).join('<br>')}</td>
        <td>${canAct && !x.cancelled && x.date_from > today() ? `<div class="row end"><button class="btn small" data-edit-leave="${esc(x.id)}" type="button">${icon('edit')}Sửa</button><button class="btn small danger" data-cancel-leave="${esc(x.id)}" type="button">Huỷ</button></div>` : ''}</td></tr>`;
    }).join('')}</tbody></table>` : '<div class="empty">Chưa có đơn nghỉ.</div>'}</div>
      ${boarding
        ? `<div class="card"><h2>Ở lại Thứ Bảy, Chủ nhật</h2>${o.requests.length ? `<table><thead><tr><th>Ngày</th><th>Trạng thái</th><th>Ghi chú</th><th></th></tr></thead><tbody>${o.requests.map((x) => `<tr><td>${fmtDay(x.date)}</td><td><span class="tag ${OST[x.status][1]}">${OST[x.status][0]}</span>${x.late ? ' <span class="tag warn">sau giờ chốt</span>' : ''}${x.checked_in_at ? ' <span class="tag ok">đã vào nội trú ' + fmtDateTime(x.checked_in_at) + '</span>' : ''}</td><td class="small">${esc(x.decision_note ?? x.note ?? '')}</td><td>${canAct && ['pending', 'approved'].includes(x.status) && x.date >= today() ? `<div class="row end">${x.checked_in_at ? '' : `<button class="btn small" data-edit-night="${esc(x.id)}" type="button">${icon('edit')}Sửa</button>`}<button class="btn small danger" data-cancel-night="${esc(x.id)}" type="button">Huỷ</button></div>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa đăng ký ngày nào.</div>'}</div>`
        : `<div class="card"><h2>Đăng ký ăn tối</h2>${o.requests.length ? `<table><thead><tr><th>Ngày</th><th>Trạng thái</th><th>Ghi chú</th><th></th></tr></thead><tbody>${o.requests.map((x) => `<tr><td>${fmtDay(x.date)}</td><td>${x.status === 'active' ? '<span class="tag ok">Có suất</span>' : '<span class="tag">Đã huỷ</span>'}${x.late ? ' <span class="tag warn">sau giờ chốt</span>' : ''}</td><td class="small">${esc(x.note ?? '')}</td><td>${canAct && x.status === 'active' && x.date >= today() ? `<div class="row end"><button class="btn small" data-edit-dinner="${esc(x.id)}" type="button">${icon('edit')}Sửa</button><button class="btn small danger" data-cancel-dinner="${esc(x.id)}" type="button">Huỷ</button></div>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa đăng ký bữa tối nào.</div>'}</div>`}`;
    box.onclick = async (e) => {
      const l1 = e.target.closest('[data-cancel-leave]'), n1 = e.target.closest('[data-cancel-night]'), d1 = e.target.closest('[data-cancel-dinner]');
      const redo = () => renderStudent(page, [id, tab], { setTitle });
      const el = e.target.closest('[data-edit-leave]'), en = e.target.closest('[data-edit-night]'), ed = e.target.closest('[data-edit-dinner]');
      if (el) return leaveDialog(s, redo, l.leaves.find((x) => x.id === el.dataset.editLeave));
      if (en) return editWeekendDialog(s, o.requests.find((x) => x.id === en.dataset.editNight), redo);
      if (ed) return editDinnerDialog(s, o.requests.find((x) => x.id === ed.dataset.editDinner), redo);
      try {
        if (l1 && await confirmBox('Huỷ đơn nghỉ?', 'Điểm danh "vắng có phép" và suất ăn được trừ sẽ trả lại như cũ.')) await api('/api/leaves/' + l1.dataset.cancelLeave, { method: 'DELETE' });
        else if (n1 && await confirmBox('Huỷ đăng ký ở lại?', 'Bữa tối và bữa sáng hôm sau sẽ không còn.')) await api('/api/overnight/' + n1.dataset.cancelNight, { method: 'DELETE' });
        else if (d1 && await confirmBox('Huỷ đăng ký ăn tối?', 'Bếp sẽ không nấu suất tối này cho con.')) await api('/api/dinner/' + d1.dataset.cancelDinner, { method: 'DELETE' });
        else return;
        renderStudent(page, [id, tab], { setTitle });
      } catch (err) { fail(err); }
    };
  }
  if (tab === 'grades') await gradesTab(box, id);
  if (tab === 'diary') await diaryTab(box, id);
  if (tab === 'comments') {
    const c = await api(`/api/students/${id}/comments`);
    const canWrite = acc.has('manage') || acc.has('advise') || (acc.has('teach') && has(...R.teachingFull));
    box.innerHTML = `${canWrite ? `<div class="card"><h2>Viết nhận xét</h2><form class="form" id="cf">${field('Tiêu đề', '<input name="title" maxlength="120" required placeholder="Ví dụ: Nhận xét giữa kỳ">', 'full')}<textarea class="full" name="body" required placeholder="Tiến bộ, điểm cần cố gắng…"></textarea><button class="btn primary">Gửi nhận xét</button></form></div>` : ''}
      <div class="card"><h2>Nhận xét của giáo viên</h2>${c.comments.map((x) => `<div style="padding:10px 0;border-bottom:1px solid var(--line)">${x.title ? `<b>${esc(x.title)}</b>` : ''}<div class="small muted">${esc(x.period)} · ${esc(x.author)} · ${fmtDateTime(x.created_at)}</div><div style="white-space:pre-wrap">${esc(x.body)}</div></div>`).join('') || '<div class="empty">Chưa có nhận xét.</div>'}</div>`;
    if ($('#cf')) $('#cf').onsubmit = async (e) => {
      e.preventDefault();
      try { await api(`/api/students/${id}/comments`, { method: 'POST', body: Object.fromEntries(new FormData(e.target)) }); toast('Đã gửi nhận xét, phụ huynh sẽ nhận thông báo.'); renderStudent(page, [id, tab], { setTitle }); } catch (err) { fail(err); }
    };
  }
  if (tab === 'report') {
    const month = new URLSearchParams(location.hash.split('?')[1] ?? '').get('month') ?? thisMonth();
    const r = await api(`/api/students/${id}/report?month=${month}`);
    box.innerHTML = `<div class="card"><div class="spread"><h2 style="margin:0">Báo cáo tháng ${esc(month.slice(5))}/${esc(month.slice(0, 4))}</h2><div class="row no-print"><input type="month" id="rm" value="${esc(month)}"><button class="btn small" onclick="print()" type="button">${icon('print')}In / lưu PDF</button></div></div>
      <h3>Chuyên cần</h3><p>${r.attendance.total ? `Tỉ lệ có mặt <b>${r.attendance.rate}%</b> trên ${r.attendance.total} buổi: ${r.attendance.present} có mặt, ${r.attendance.late} đi muộn, ${r.attendance.excused} vắng có phép, ${r.attendance.absent} vắng không phép.` : 'Chưa có buổi học được điểm danh.'}</p>
      <h3>Bữa ăn</h3><p>Đã ăn: ${Object.entries(r.meals.served).map(([k, v]) => `${MEAL[k]} ${v}`).join(', ') || 'chưa ghi nhận'}. Bữa được trừ do nghỉ: ${r.meals.cancelled}.</p>
      <h3>Nhận xét</h3>${r.comments.map((x) => `<p><b>${esc(x.author)}</b> (${esc(x.title || x.period)}): ${esc(x.body)}</p>`).join('') || '<p class="muted">Chưa có nhận xét trong tháng.</p>'}</div>`;
    $('#rm').onchange = (e) => { location.hash = `#/student/${id}/report?month=${e.target.value}`; };
  }
}

export async function leaveDialog(s, done, old) {
  const fd = await dialog((old ? 'Sửa đơn nghỉ của ' : 'Xin nghỉ cho ') + s.name, field('Từ ngày', `<input type="date" name="dateFrom" min="${today()}" value="${old?.date_from ?? today()}" required>`) + field('Đến ngày', `<input type="date" name="dateTo" min="${today()}" value="${old?.date_to ?? today()}" required>`)
    + field('Lý do', `<textarea name="reason" required>${esc(old?.reason ?? '')}</textarea>`, 'full')
    + '<p class="full small muted" style="margin:0">Gửi đơn là các buổi học trong những ngày này được ghi "vắng có phép". Bữa ăn được trừ hay không tuỳ theo luật báo trước của trường, kết quả báo lại ngay.</p>', { ok: old ? 'Lưu thay đổi' : 'Gửi đơn' });
  if (!fd) return;
  try {
    const r = await api(old ? '/api/leaves/' + old.id : `/api/students/${s.id}/leaves`, { method: old ? 'PATCH' : 'POST', body: Object.fromEntries(fd) });
    const ded = r.meals.filter((m) => m.deducted).length, kept = r.meals.length - ded;
    await showInfo(old ? 'Đã sửa đơn nghỉ' : 'Đã gửi đơn nghỉ', `<p>Giáo viên, cố vấn và bếp đã được báo.</p>${r.meals.length ? `<p>${ded} bữa được trừ${kept ? `, ${kept} bữa không được trừ vì báo chưa đủ sớm` : ''}.</p>` : ''}`);
    done?.();
  } catch (err) { fail(err); }
}
/** Các ngày Thứ Bảy, Chủ nhật sắp tới (kể cả hôm nay nếu là cuối tuần). */
function upcomingWeekendDays(weeks = 4) {
  const out = [];
  for (let d = today(); out.length < weeks * 2; d = addDays(d, 1)) { const wd = new Date(d + 'T00:00:00Z').getUTCDay(); if (wd === 6 || wd === 0) out.push(d); }
  return out;
}

/** Học viên nội trú: đăng ký ở lại trường Thứ Bảy, Chủ nhật. Chỉ chọn được hai ngày này. */
export async function weekendDialog(s, done) {
  const days = upcomingWeekendDays();
  const fd = await dialog('Đăng ký ở lại T7, CN', `<p class="full" style="margin:0">Chọn ngày ${esc(s.name)} ở lại trường. Chỉ đăng ký được Thứ Bảy và Chủ nhật.</p>
    <div class="full day-picks">${days.map((d) => `<label class="day-pick"><input type="checkbox" name="date" value="${d}"><span><b>${new Date(d + 'T00:00:00Z').getUTCDay() === 6 ? 'Thứ Bảy' : 'Chủ nhật'}</b>${fmtDate(d)}</span></label>`).join('')}</div>`
    + field('Ghi chú', '<input name="note">', 'full'), { ok: 'Đăng ký' });
  if (!fd) return;
  const dates = fd.getAll('date');
  if (!dates.length) return fail(new Error('Chưa chọn ngày nào.'));
  let sent = 0;
  const errors = [];
  for (const date of dates) {
    try { await api(`/api/students/${s.id}/overnight`, { method: 'POST', body: { date, note: fd.get('note') } }); sent += 1; } catch (err) { errors.push(err.message); }
  }
  if (errors.length) fail(new Error(errors.join(' ')));
  else toast(sent > 1 ? `Đã đăng ký ở lại ${sent} ngày.` : 'Đã đăng ký ở lại.');
  if (sent) done?.();
}

/** Sửa một đăng ký ở lại: đổi sang Thứ Bảy / Chủ nhật khác hoặc sửa ghi chú. */
async function editWeekendDialog(s, x, done) {
  const days = [...new Set([x.date, ...upcomingWeekendDays()])].sort();
  const fd = await dialog('Sửa đăng ký ở lại', field('Ngày ở lại', `<select name="date">${days.map((d) => `<option value="${d}" ${d === x.date ? 'selected' : ''}>${fmtDay(d)}</option>`).join('')}</select>`, 'full')
    + field('Ghi chú', `<input name="note" value="${esc(x.note ?? '')}">`, 'full')
    + '<p class="full small muted" style="margin:0">Chỉ chọn được Thứ Bảy và Chủ nhật.</p>', { ok: 'Lưu thay đổi' });
  if (!fd) return;
  try {
    await api('/api/overnight/' + x.id, { method: 'PATCH', body: Object.fromEntries(fd) });
    toast(fd.get('date') !== x.date ? 'Đã đổi ngày ở lại.' : 'Đã lưu.');
    done?.();
  } catch (err) { fail(err); }
}

/** Sửa một đăng ký ăn tối: đổi ngày hoặc ghi chú. */
async function editDinnerDialog(s, x, done) {
  const fd = await dialog('Sửa đăng ký ăn tối', `<p class="full" style="margin:0">${esc(s.name)} ăn tối ở trường:</p>`
    + field('Ngày', `<input type="date" name="date" min="${today()}" value="${x.date}" required>`, 'full')
    + field('Ghi chú', `<input name="note" value="${esc(x.note ?? '')}" placeholder="Ví dụ: ăn chay, dị ứng…">`, 'full'), { ok: 'Lưu thay đổi' });
  if (!fd) return;
  try {
    await api('/api/dinner/' + x.id, { method: 'PATCH', body: Object.fromEntries(fd) });
    toast('Đã lưu.');
    done?.();
  } catch (err) { fail(err); }
}

/** Học viên bán trú: đăng ký ăn tối ở trường. */
export async function dinnerDialog(s, done) {
  const fd = await dialog('Đăng ký ăn tối', `<p class="full" style="margin:0">${esc(s.name)} ăn tối ở trường:</p>`
    + field('Từ ngày', `<input type="date" name="dateFrom" min="${today()}" value="${today()}" required>`) + field('Đến ngày', `<input type="date" name="dateTo" min="${today()}" value="${today()}" required>`)
    + field('Ghi chú', '<input name="note" placeholder="Ví dụ: ăn chay, dị ứng…">', 'full')
    + '<p class="full small muted" style="margin:0">Đăng ký trước giờ chốt bữa tối của trường thì có suất ngay, không cần chờ duyệt.</p>', { ok: 'Đăng ký' });
  if (!fd) return;
  const from = fd.get('dateFrom'), to = fd.get('dateTo') || from;
  if (to < from) return fail(new Error('Ngày kết thúc phải sau ngày bắt đầu.'));
  const dates = [];
  for (let d = from; d <= to && dates.length < 31; d = addDays(d, 1)) dates.push(d);
  let sent = 0;
  const errors = [];
  for (const date of dates) {
    try { await api(`/api/students/${s.id}/dinner`, { method: 'POST', body: { date, note: fd.get('note') } }); sent += 1; } catch (err) { errors.push(err.message); }
  }
  if (errors.length) fail(new Error((sent ? `Đã đăng ký ${sent} bữa. ` : '') + errors.join(' ')));
  else toast(sent > 1 ? `Đã đăng ký ${sent} bữa tối.` : 'Đã đăng ký ăn tối.');
  if (sent) done?.();
}

// ================= Lớp và lịch học =================
export async function renderClasses(page, _p, { setTitle }) {
  setTitle('Lớp và lịch học');
  const canManage = has(...R.schoolAdmin);
  const { classes } = await api('/api/classes');
  page.innerHTML = `<div class="card"><div class="spread"><h2 style="margin:0">${classes.length} lớp</h2>${canManage ? '<button class="btn primary" id="add" type="button">+ Tạo lớp</button>' : ''}</div>
    ${classes.length ? `<table><thead><tr><th>Lớp</th><th>Trường</th><th>Giáo viên chủ nhiệm</th><th class="num">Sĩ số</th></tr></thead><tbody>${classes.map((c) => `<tr><td><a href="#/class/${esc(c.id)}">${esc(c.name)}</a></td><td>${esc(schoolName(c.school_id))}</td><td>${esc(c.teacher_name ?? '')}</td><td class="num">${c.size}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa có lớp.</div>'}</div>`;
  if (canManage) $('#add').onclick = async () => {
    const teachers = await teacherOptions();
    const fd = await dialog('Tạo lớp', field('Trường', schoolSelect(R.schoolAdmin)) + field('Tên lớp', '<input name="name" required>') + field('Giáo viên chủ nhiệm', `<select name="teacherId"><option value="">—</option>${teachers}</select>`));
    if (!fd) return;
    try { const r = await api('/api/classes', { method: 'POST', body: Object.fromEntries(fd) }); location.hash = '#/class/' + r.id; } catch (err) { fail(err); }
  };
}
async function teacherOptions(schoolId) {
  const { users } = await api('/api/users');
  return users.filter((u) => u.roles.some((g) => ['homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher'].includes(g.role) && (!schoolId || g.scope_id === schoolId)))
    .map((u) => `<option value="${esc(u.id)}">${esc(u.name)}${u.roles.some((g) => g.role === 'contract_teacher') ? ' (thỉnh giảng)' : ''}</option>`).join('');
}

export async function renderClass(page, [id], { setTitle }) {
  const d = await api('/api/classes/' + id);
  setTitle(d.class.name);
  const m = d.manage;
  page.innerHTML = `<div class="spread"><div><b style="font-size:18px">${esc(d.class.name)}</b> <span class="muted">· ${esc(schoolName(d.class.school_id))}</span></div><a class="btn" href="#/attendance?classId=${esc(id)}">Điểm danh lớp này</a></div>
    <div class="card"><div class="spread"><h2 style="margin:0">Lịch học hằng tuần</h2>${m ? '<button class="btn primary small" id="addSch" type="button">+ Thêm buổi</button>' : ''}</div>
    ${d.schedules.length ? `<table><thead><tr><th>Thứ</th><th>Giờ</th><th>Phòng</th><th>Giáo viên</th><th>Hiệu lực</th><th></th></tr></thead><tbody>${d.schedules.map((x) => `<tr><td>${WEEKDAY[x.weekday]}</td><td>${esc(x.start_time)}–${esc(x.end_time)}</td><td>${esc(x.room_name ?? '')}</td><td>${esc(x.teacher_name ?? 'GV chủ nhiệm')}</td><td class="small">từ ${fmtDate(x.valid_from)}${x.valid_to ? ' đến ' + fmtDate(x.valid_to) : ''}</td><td>${m ? `<button class="btn small danger" data-del-sch="${esc(x.id)}" type="button">Bỏ</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa có lịch.</div>'}</div>
    <div class="card"><div class="spread"><h2 style="margin:0">Học viên (${d.students.length})</h2>${m ? '<button class="btn small" id="addStu" type="button">+ Xếp học viên</button>' : ''}</div>
    ${d.students.length ? `<table><tbody>${d.students.map((s) => `<tr><td>${esc(s.code)}</td><td><a href="#/student/${esc(s.id)}">${esc(s.name)}</a></td><td>${m ? `<button class="btn small danger" data-del-stu="${esc(s.id)}" type="button">Bỏ khỏi lớp</button>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa có học viên.</div>'}</div>`;
  if (!m) return;
  const reload = () => renderClass(page, [id], { setTitle });
  $('#addSch').onclick = async () => {
    const [org, teachers] = await Promise.all([api('/api/org'), teacherOptions(d.class.school_id)]);
    const rooms = org.rooms.filter((r) => r.school_id === d.class.school_id);
    const fd = await dialog('Thêm buổi học hằng tuần', field('Thứ', `<select name="weekday">${WEEKDAY.slice(1).map((w, i) => `<option value="${i + 1}">${w}</option>`).join('')}</select>`)
      + field('Bắt đầu', '<input type="time" name="startTime" value="08:00" required>') + field('Kết thúc', '<input type="time" name="endTime" value="09:30" required>')
      + field('Phòng', `<select name="roomId"><option value="">—</option>${rooms.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}</select>`)
      + field('Giáo viên dạy buổi này', `<select name="teacherId"><option value="">GV chủ nhiệm</option>${teachers}</select>`)
      + field('Áp dụng từ', `<input type="date" name="validFrom" value="${today()}">`) + field('Đến (để trống: không hạn)', '<input type="date" name="validTo">'));
    if (!fd) return;
    try { await api(`/api/classes/${id}/schedules`, { method: 'POST', body: Object.fromEntries(fd) }); toast('Đã thêm lịch.'); reload(); } catch (err) { fail(err); }
  };
  $('#addStu').onclick = async () => {
    const { students } = await api('/api/students?schoolId=' + d.class.school_id);
    const inClass = new Set(d.students.map((s) => s.id));
    const free = students.filter((s) => !inClass.has(s.id) && s.status === 'active');
    const fd = await dialog('Xếp học viên vào lớp', free.length ? `<div class="full" style="max-height:50vh;overflow:auto">${free.map((s) => `<label style="display:block;padding:4px 0"><input type="checkbox" name="s" value="${esc(s.id)}"> ${esc(s.name)} <span class="muted small">${esc(s.code)}</span></label>`).join('')}</div>` : '<p class="full">Tất cả học viên đã ở trong lớp.</p>', { ok: 'Xếp lớp' });
    if (!fd || !fd.getAll('s').length) return;
    try { await api(`/api/classes/${id}/students`, { method: 'POST', body: { studentIds: fd.getAll('s') } }); reload(); } catch (err) { fail(err); }
  };
  page.onclick = async (e) => {
    const a = e.target.closest('[data-del-sch]'), b = e.target.closest('[data-del-stu]');
    try {
      if (a && await confirmBox('Bỏ buổi học này?', 'Các buổi đã điểm danh vẫn giữ. Lịch dừng từ hôm nay.')) { await api('/api/schedules/' + a.dataset.delSch, { method: 'DELETE' }); reload(); }
      if (b && await confirmBox('Bỏ học viên khỏi lớp?', 'Điểm danh cũ vẫn giữ.')) { await api(`/api/classes/${id}/students/${b.dataset.delStu}`, { method: 'DELETE' }); reload(); }
    } catch (err) { fail(err); }
  };
}

// ================= Chi nhánh, trường, phòng =================
export async function renderOrg(page, _p, { setTitle }) {
  setTitle('Chi nhánh, trường, phòng');
  const org = await api('/api/org');
  const isCeo = has('ceo');
  page.innerHTML = `${isCeo ? '<div class="row" style="margin-bottom:12px"><button class="btn primary" id="addBranch" type="button">+ Chi nhánh</button></div>' : ''}
    ${org.branches.map((b) => `<div class="card"><div class="spread"><h2 style="margin:0">${esc(b.name)}</h2><div class="row">${isCeo ? `<button class="btn small" data-edit-branch="${esc(b.id)}" type="button">Đổi tên</button>` : ''}${has('ceo', 'branch_director') ? `<button class="btn small" data-add-school="${esc(b.id)}" type="button">+ Trường</button>` : ''}</div></div>
      ${org.schools.filter((s) => s.branch_id === b.id).map((s) => `<h3>${esc(s.name)} <button class="btn small" data-edit-school="${esc(s.id)}" type="button">Cấu hình</button> <button class="btn small" data-add-room="${esc(s.id)}" type="button">+ Phòng</button></h3>
        <p class="small muted" style="margin:0 0 6px">Báo nghỉ trước ${s.meal_notice_hours} giờ thì trừ: ${s.meal_deduct_meals.split(',').map((m) => MEAL[m]).join(', ')} · Chốt ở lại: ${esc(s.overnight_cutoff)} · IP văn phòng: ${esc(s.office_ips || 'chưa đặt')}</p>
        <div class="row">${org.rooms.filter((r) => r.school_id === s.id).map((r) => `<button class="btn small" data-room="${esc(r.id)}" type="button" title="Sửa hoặc xoá phòng">${esc(r.name)}${r.capacity ? ' · ' + r.capacity + ' chỗ' : ''}</button>`).join('') || '<span class="muted small">Chưa có phòng</span>'}</div>`).join('') || '<p class="muted">Chưa có trường.</p>'}</div>`).join('') || '<div class="empty">Chưa có chi nhánh.</div>'}`;
  const reload = () => renderOrg(page, [], { setTitle });
  if ($('#addBranch')) $('#addBranch').onclick = async () => {
    const fd = await dialog('Thêm chi nhánh', field('Tên chi nhánh', '<input name="name" required>'));
    if (fd) try { await api('/api/branches', { method: 'POST', body: Object.fromEntries(fd) }); state.me = null; location.reload(); } catch (err) { fail(err); }
  };
  page.onclick = async (e) => {
    const t = e.target.closest('[data-add-school],[data-add-room],[data-edit-school],[data-edit-branch],[data-room]');
    if (!t) return;
    try {
      if (t.dataset.editBranch) {
        const b = org.branches.find((x) => x.id === t.dataset.editBranch);
        const fd = await dialog('Đổi tên chi nhánh', field('Tên chi nhánh', `<input name="name" value="${esc(b.name)}" required>`));
        if (fd) { await api('/api/branches/' + b.id, { method: 'PATCH', body: Object.fromEntries(fd) }); location.reload(); }
      } else if (t.dataset.room) {
        const r = org.rooms.find((x) => x.id === t.dataset.room);
        const asked = dialog('Sửa phòng', field('Tên phòng', `<input name="name" value="${esc(r.name)}" required>`) + field('Sức chứa', `<input type="number" name="capacity" min="1" value="${r.capacity ?? ''}">`)
          + '<div class="full"><button class="btn small danger" id="delRoom" type="button">Xoá phòng này</button></div>');
        $('#delRoom').onclick = () => $('#dialog').close('delete');
        const fd = await asked;
        if (fd) { await api('/api/rooms/' + r.id, { method: 'PATCH', body: Object.fromEntries(fd) }); toast('Đã lưu phòng.'); reload(); }
        else if ($('#dialog').returnValue === 'delete' && await confirmBox('Xoá phòng', `Xoá phòng ${r.name}? Phòng còn lịch học đang dùng thì không xoá được.`, 'Xoá phòng')) {
          await api('/api/rooms/' + r.id, { method: 'DELETE' }); toast('Đã xoá phòng.'); reload();
        }
      } else if (t.dataset.addSchool) {
        const fd = await dialog('Thêm trường', field('Tên trường', '<input name="name" required>'));
        if (fd) { await api('/api/schools', { method: 'POST', body: { branchId: t.dataset.addSchool, name: fd.get('name') } }); location.reload(); }
      } else if (t.dataset.addRoom) {
        const fd = await dialog('Thêm phòng học', field('Tên phòng', '<input name="name" required>') + field('Sức chứa', '<input type="number" name="capacity" min="1">'));
        if (fd) { await api('/api/rooms', { method: 'POST', body: { schoolId: t.dataset.addRoom, ...Object.fromEntries(fd) } }); reload(); }
      } else {
        const s = org.schools.find((x) => x.id === t.dataset.editSchool);
        const c = JSON.parse(s.meal_cutoffs);
        const ded = s.meal_deduct_meals.split(',');
        const fd = await dialog('Cấu hình ' + s.name, field('Tên trường', `<input name="name" value="${esc(s.name)}">`)
          + field('Báo nghỉ trước bao nhiêu giờ thì bữa được trừ', `<input type="number" name="mealNoticeHours" min="0" max="168" value="${s.meal_notice_hours}">`)
          + `<div class="full">Bữa áp dụng trừ suất: ${Object.entries(MEAL).map(([k, v]) => `<label style="margin-right:12px"><input type="checkbox" name="ded" value="${k}"${ded.includes(k) ? ' checked' : ''}> ${v}</label>`).join('')}</div>`
          + Object.entries(MEAL).map(([k, v]) => field('Giờ chốt ' + v.toLowerCase(), `<input type="time" name="cut_${k}" value="${esc(c[k])}">`)).join('')
          + field('Giờ chốt đăng ký ở lại', `<input type="time" name="overnightCutoff" value="${esc(s.overnight_cutoff)}">`)
          + field('IP văn phòng được chấm công (cách nhau dấu phẩy)', `<input name="officeIps" value="${esc(s.office_ips)}">`, 'full'));
        if (!fd) return;
        await api('/api/schools/' + s.id, { method: 'PATCH', body: {
          name: fd.get('name'), mealNoticeHours: Number(fd.get('mealNoticeHours')), mealDeductMeals: fd.getAll('ded'), overnightCutoff: fd.get('overnightCutoff'), officeIps: fd.get('officeIps'),
          mealCutoffs: { breakfast: fd.get('cut_breakfast'), lunch: fd.get('cut_lunch'), dinner: fd.get('cut_dinner') },
        } });
        toast('Đã lưu cấu hình.'); reload();
      }
    } catch (err) { fail(err); }
  };
}

// ================= Tài khoản =================
export async function renderAccounts(page, _p, { setTitle }) {
  setTitle('Tài khoản');
  const [{ users }, roles] = await Promise.all([api('/api/users'), api('/api/roles')]);
  const scopeName = (g) => g.scope_type === 'all' ? 'toàn hệ thống' : g.scope_type === 'branch' ? state.org.branches.find((b) => b.id === g.scope_id)?.name : schoolName(g.scope_id);
  page.innerHTML = `<div class="card"><div class="spread"><input id="q" placeholder="Tìm tên, email"><button class="btn primary" id="add" type="button">+ Tạo tài khoản</button></div>
    <div class="table-wrap"><table><thead><tr><th>Họ tên</th><th>Email</th><th>Vai trò</th><th>Hợp đồng</th><th></th></tr></thead><tbody id="rows">
    ${users.map((u) => `<tr data-q="${esc((u.name + ' ' + u.email).toLowerCase())}"><td>${esc(u.name)}${u.active ? '' : ' <span class="tag bad">Đã khoá</span>'}</td><td class="small">${esc(u.email)}</td>
      <td class="small">${u.roles.map((g) => `${esc(g.label)} · ${esc(scopeName(g) ?? '')}`).join('<br>')}</td><td class="small">${u.contractEnd ? (u.contractEnd < today() ? '<span class="tag bad">hết ' + fmtDate(u.contractEnd) + '</span>' : 'đến ' + fmtDate(u.contractEnd)) : ''}</td>
      <td>${u.id === state.me.id ? '' : `<div class="row"><button class="btn small" data-edit="${esc(u.id)}" type="button">Sửa</button><button class="btn small" data-reset="${esc(u.id)}" type="button">Cấp lại mật khẩu</button></div>`}</td></tr>`).join('')}</tbody></table></div></div>`;
  $('#q').oninput = (e) => { const q = e.target.value.toLowerCase(); $$('#rows tr').forEach((tr) => { tr.hidden = !tr.dataset.q.includes(q); }); };
  const roleOptions = roles.roles.filter((r) => roles.grantable.includes(r.role)).map((r) => `<option value="${r.role}" data-scopes="${r.scopes.join(',')}">${esc(r.label)}</option>`).join('');
  const scopeOptions = () => `<option value="all|">Toàn hệ thống</option>${state.org.branches.map((b) => `<option value="branch|${esc(b.id)}">Chi nhánh ${esc(b.name)}</option>`).join('')}${mySchools(R.grant).map((s) => `<option value="school|${esc(s.id)}">${esc(s.name)}</option>`).join('')}`;
  $('#add').onclick = async () => {
    const fd = await dialog('Tạo tài khoản', field('Họ tên', '<input name="name" required>') + field('Email', '<input type="email" name="email" required>') + field('Số điện thoại', '<input name="phone">')
      + field('Vai trò', `<select name="role" required>${roleOptions}</select>`) + field('Phạm vi', `<select name="scope" required>${scopeOptions()}</select>`)
      + field('Bắt đầu hợp đồng', '<input type="date" name="contractStart">') + field('Hết hợp đồng (GV thỉnh giảng bắt buộc)', '<input type="date" name="contractEnd">')
      + '<p class="full small muted" style="margin:0">Vai trò và phạm vi phải khớp: CEO/CFO toàn hệ thống; GĐ chi nhánh theo chi nhánh; vai trò ở trường theo trường. Thêm vai trò khác sau ở nút Sửa.</p>');
    if (!fd) return;
    const [scopeType, scopeId] = fd.get('scope').split('|');
    try {
      const r = await api('/api/users', { method: 'POST', body: { name: fd.get('name'), email: fd.get('email'), phone: fd.get('phone'), contractStart: fd.get('contractStart'), contractEnd: fd.get('contractEnd'), roles: [{ role: fd.get('role'), scopeType, scopeId }] } });
      await showInfo('Đã tạo tài khoản', `<p>Mật khẩu tạm: <b style="font-size:18px">${esc(r.tempPassword)}</b></p><p class="muted">Gửi cho người dùng qua kênh riêng. Lần đầu đăng nhập phải đổi mật khẩu.</p>`);
      renderAccounts(page, [], { setTitle });
    } catch (err) { fail(err); }
  };
  page.onclick = async (e) => {
    const ed = e.target.closest('[data-edit]'), rs = e.target.closest('[data-reset]');
    try {
      if (rs) {
        if (!(await confirmBox('Cấp lại mật khẩu?', 'Người này sẽ bị đăng xuất khỏi mọi thiết bị và phải đăng nhập bằng mật khẩu tạm mới.', 'Cấp lại'))) return;
        const r = await api(`/api/users/${rs.dataset.reset}/reset-password`, { method: 'POST' });
        await showInfo('Mật khẩu tạm mới', `<p><b style="font-size:18px">${esc(r.tempPassword)}</b></p>`);
      }
      if (ed) {
        const u = users.find((x) => x.id === ed.dataset.edit);
        const fd = await dialog('Sửa ' + u.name, field('Họ tên', `<input name="name" value="${esc(u.name)}">`) + field('Số điện thoại', `<input name="phone" value="${esc(u.phone ?? '')}">`)
          + field('Hết hợp đồng', `<input type="date" name="contractEnd" value="${esc(u.contractEnd ?? '')}">`) + field('Trạng thái', `<select name="active"><option value="1"${u.active ? ' selected' : ''}>Đang dùng</option><option value="0"${u.active ? '' : ' selected'}>Khoá</option></select>`)
          + `<div class="full"><b class="small">Vai trò hiện có</b><br>${u.roles.map((g) => `<label style="display:block"><input type="checkbox" name="drop" value="${esc(g.role)}|${esc(g.scope_id ?? '')}"> bỏ ${esc(g.label)} · ${esc(scopeName(g) ?? '')}</label>`).join('')}</div>`
          + field('Thêm vai trò', `<select name="role"><option value="">—</option>${roleOptions}</select>`) + field('Phạm vi', `<select name="scope">${scopeOptions()}</select>`));
        if (!fd) return;
        await api('/api/users/' + u.id, { method: 'PATCH', body: { name: fd.get('name'), phone: fd.get('phone'), contractEnd: fd.get('contractEnd'), active: fd.get('active') === '1' } });
        for (const d of fd.getAll('drop')) { const [role, scopeId] = d.split('|'); await api(`/api/users/${u.id}/roles/${role}?scopeId=${encodeURIComponent(scopeId)}`, { method: 'DELETE' }); }
        if (fd.get('role')) { const [scopeType, scopeId] = fd.get('scope').split('|'); await api(`/api/users/${u.id}/roles`, { method: 'POST', body: { role: fd.get('role'), scopeType, scopeId } }); }
        toast('Đã lưu.');
        renderAccounts(page, [], { setTitle });
      }
    } catch (err) { fail(err); }
  };
}
