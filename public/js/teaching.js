// Việc của giáo viên: lịch dạy, báo bài, chấm điểm, nhận xét, thông báo phụ huynh, đăng ký nghỉ.
// Giáo viên năng khiếu chỉ điểm danh nên không thấy các trang này.
import { $, $$, addDays, api, confirmBox, dialog, esc, fail, field, fmtDate, fmtDateTime, fmtDay, icon, schoolName, thisMonth, toast, today } from './core.js';

const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] ?? '');
const nl = (s) => esc(s ?? '').replace(/\n/g, '<br>');
const num = (n) => (n == null ? '' : String(Math.round(n * 100) / 100).replace('.', ','));

/** Ô chọn lớp dùng chung; trả lớp đang chọn (theo ?classId= hoặc lớp đầu tiên). */
async function classPicker(path) {
  const { classes } = await api('/api/classes');
  const current = classes.find((c) => c.id === hashQuery().get('classId')) ?? classes[0] ?? null;
  const html = classes.length
    ? `<label class="row" style="gap:8px"><span class="muted small">Lớp</span><select id="cls">${classes.map((c) => `<option value="${esc(c.id)}"${c.id === current.id ? ' selected' : ''}>${esc(c.name)} · ${esc(schoolName(c.school_id))}</option>`).join('')}</select></label>`
    : '';
  const bind = () => { if ($('#cls')) $('#cls').onchange = (e) => { location.hash = `#/${path}?classId=${e.target.value}`; }; };
  return { classes, current, html, bind };
}
const NO_CLASS = '<div class="card"><div class="empty">Bạn chưa được phân dạy lớp nào. Liên hệ Hiệu trưởng để được xếp lớp và lịch dạy.</div></div>';

// ================= Lịch dạy và báo bài =================
export async function renderTeaching(page, _p, { setTitle }) {
  setTitle('Lịch dạy');
  const from = hashQuery().get('from') ?? today();
  const { lessons, to } = await api('/api/teaching/week?from=' + from);
  const days = [...Array(7)].map((_, i) => addDays(from, i));
  const body = days.map((d) => {
    const ls = lessons.filter((l) => l.date === d);
    return ls.map((l, i) => `<tr>${i === 0 ? `<td rowspan="${ls.length}"><b>${fmtDay(d)}</b>${d === today() ? ' <span class="tag info">hôm nay</span>' : ''}</td>` : ''}
      <td>${esc(l.start_time)}–${esc(l.end_time)}</td><td><a href="#/class/${esc(l.class_id)}">${esc(l.class_name)}</a></td><td class="small">${esc(l.room_name ?? '')}</td>
      <td>${l.date > today() ? '' : `<a href="#/lesson/${esc(l.id)}">${l.marked >= l.size && l.size ? '<span class="tag ok">Đã điểm danh</span>' : `<span class="tag warn">Điểm danh ${l.marked}/${l.size}</span>`}</a>`}</td>
      <td>${l.date > today() ? '' : l.report_content != null ? `<button class="btn small" data-report="${esc(l.id)}" type="button">${icon('edit')}Sửa báo bài</button>` : `<button class="btn small primary" data-report="${esc(l.id)}" type="button">Báo bài</button>`}</td></tr>`).join('');
  }).join('');
  page.innerHTML = `<div class="spread"><div class="row"><button class="btn small" data-week="-7" type="button">‹ Tuần trước</button><input type="date" id="d" value="${esc(from)}"><button class="btn small" data-week="7" type="button">Tuần sau ›</button></div><b>${fmtDate(from)} – ${fmtDate(to)}</b></div>
    <div class="card">${lessons.length ? `<div class="table-wrap"><table><thead><tr><th>Ngày</th><th>Giờ</th><th>Lớp</th><th>Phòng</th><th>Điểm danh</th><th>Báo bài</th></tr></thead><tbody>${body}</tbody></table></div>` : '<div class="empty">Không có buổi dạy nào trong 7 ngày này.</div>'}</div>`;
  const go = (d) => { location.hash = '#/teaching?from=' + d; };
  $('#d').onchange = (e) => go(e.target.value);
  $$('[data-week]').forEach((b) => { b.onclick = () => go(addDays(from, Number(b.dataset.week))); });
  page.onclick = async (e) => {
    const b = e.target.closest('[data-report]');
    if (!b) return;
    const l = lessons.find((x) => x.id === b.dataset.report);
    const fd = await dialog(`Báo bài · ${l.class_name} · ${fmtDay(l.date)}`,
      field('Nội dung đã học', `<textarea name="content" rows="5" required placeholder="Hôm nay lớp học gì…">${esc(l.report_content ?? '')}</textarea>`, 'full')
      + field('Dặn dò, bài về nhà', `<textarea name="homework" rows="4" placeholder="Bài tập, chuẩn bị cho buổi sau…">${esc(l.report_homework ?? '')}</textarea>`, 'full')
      + (l.report_content == null ? '<p class="full small muted" style="margin:0">Lưu xong, phụ huynh của lớp nhận thông báo và xem được báo bài.</p>' : ''), { ok: 'Lưu báo bài' });
    if (!fd) return;
    try { await api(`/api/lessons/${l.id}/report`, { method: 'POST', body: Object.fromEntries(fd) }); toast(l.report_content == null ? 'Đã báo bài, phụ huynh đã được báo.' : 'Đã lưu báo bài.'); renderTeaching(page, [], { setTitle }); } catch (err) { fail(err); }
  };
}

// ================= Chấm điểm =================
export async function renderGrades(page, [assessmentId], { setTitle }) {
  if (assessmentId) return renderScores(page, assessmentId, { setTitle });
  setTitle('Chấm điểm');
  const pick = await classPicker('grades');
  if (!pick.current) { page.innerHTML = NO_CLASS; return; }
  const d = await api(`/api/classes/${pick.current.id}/assessments`);
  page.innerHTML = `<div class="spread">${pick.html}${d.canEdit ? '<button class="btn primary" id="add" type="button">+ Thêm bài chấm điểm</button>' : ''}</div>
    <div class="card"><h2>${esc(d.class.name)} · ${d.assessments.length} bài</h2>${d.assessments.length ? `<div class="table-wrap"><table><thead><tr><th>Ngày</th><th>Bài</th><th>Môn</th><th class="num">Đã chấm</th><th class="num">Điểm TB</th><th></th></tr></thead><tbody>${d.assessments.map((a) => `<tr>
      <td>${fmtDate(a.date)}</td><td><a href="#/grades/${esc(a.id)}">${esc(a.title)}</a><br><span class="muted small">${esc(a.author)}</span></td><td>${esc(a.subject ?? '')}</td>
      <td class="num">${a.scored}/${d.size}${a.scored >= d.size && d.size ? ' <span class="tag ok">xong</span>' : ''}</td><td class="num">${a.average == null ? '' : `${num(a.average)}/${num(a.max_score)}`}</td>
      <td><a class="btn small ${a.scored < d.size && d.canEdit ? 'primary' : ''}" href="#/grades/${esc(a.id)}">${d.canEdit ? (a.scored ? 'Xem / sửa điểm' : 'Nhập điểm') : 'Xem điểm'}</a></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Lớp chưa có bài chấm điểm nào.</div>'}</div>`;
  pick.bind();
  if ($('#add')) $('#add').onclick = async () => {
    const fd = await dialog('Thêm bài chấm điểm', field('Tên bài', '<input name="title" required placeholder="Ví dụ: Kiểm tra 15 phút">', 'full') + field('Môn', '<input name="subject" placeholder="Toán, Văn…">')
      + field('Ngày', `<input type="date" name="date" value="${today()}" required>`) + field('Thang điểm', '<input type="number" name="maxScore" value="10" min="1" step="any" required>'), { ok: 'Tạo và nhập điểm' });
    if (!fd) return;
    try { const r = await api(`/api/classes/${pick.current.id}/assessments`, { method: 'POST', body: Object.fromEntries(fd) }); location.hash = '#/grades/' + r.id; } catch (err) { fail(err); }
  };
}

async function renderScores(page, id, { setTitle }) {
  const d = await api('/api/assessments/' + id);
  const a = d.assessment;
  setTitle(`Chấm điểm · ${a.title}`);
  const ro = d.canEdit ? '' : ' disabled';
  page.innerHTML = `<div class="spread"><div><a href="#/grades?classId=${esc(a.class_id)}">‹ ${esc(a.class_name)}</a> · <b>${esc(a.title)}</b>${a.subject ? ` · ${esc(a.subject)}` : ''} · ${fmtDate(a.date)} · thang ${num(a.max_score)}</div>
    ${d.canEdit ? '<div class="row"><button class="btn danger" id="del" type="button">Xoá bài</button><button class="btn primary" id="save" type="button">Lưu điểm</button></div>' : ''}</div>
    ${d.canEdit ? '' : '<div class="notice">Bạn chỉ xem được. Giáo viên dạy lớp này nhập điểm.</div>'}
    <div class="card">${d.students.length ? `<div class="table-wrap"><table><thead><tr><th>Học viên</th><th style="width:130px">Điểm</th><th>Ghi chú</th></tr></thead><tbody>${d.students.map((s) => `<tr data-student="${esc(s.id)}">
      <td><a href="#/student/${esc(s.id)}/grades">${esc(s.name)}</a> <span class="muted small">${esc(s.code)}</span></td>
      <td><input type="number" class="score" min="0" max="${a.max_score}" step="any" value="${s.score ?? ''}" style="width:100px"${ro}></td>
      <td><input class="note" value="${esc(s.note ?? '')}" maxlength="300" style="width:100%"${ro}></td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Lớp chưa có học viên.</div>'}</div>
    ${d.canEdit ? '<p class="muted small">Để trống ô điểm nếu chưa chấm. Lưu xong, phụ huynh nhận thông báo điểm mới của con.</p>' : ''}`;
  if ($('#save')) $('#save').onclick = async () => {
    const scores = $$('tr[data-student]', page).map((tr) => ({ studentId: tr.dataset.student, score: $('.score', tr).value.trim() === '' ? null : $('.score', tr).value, note: $('.note', tr).value }));
    try { const r = await api(`/api/assessments/${id}/scores`, { method: 'POST', body: { scores } }); toast(`Đã lưu điểm ${r.saved} học viên.`); renderScores(page, id, { setTitle }); } catch (err) { fail(err); }
  };
  if ($('#del')) $('#del').onclick = async () => {
    if (!(await confirmBox('Xoá bài chấm điểm?', 'Điểm của cả lớp trong bài này sẽ mất.', 'Xoá'))) return;
    try { await api('/api/assessments/' + id, { method: 'DELETE' }); location.hash = '#/grades?classId=' + a.class_id; } catch (err) { fail(err); }
  };
}

// ================= Nhận xét học sinh =================
export async function renderRemarks(page, _p, { setTitle }) {
  setTitle('Nhận xét học sinh');
  const pick = await classPicker('remarks');
  if (!pick.current) { page.innerHTML = NO_CLASS; return; }
  const d = await api(`/api/classes/${pick.current.id}/remarks`);
  page.innerHTML = `<div class="spread">${pick.html}</div>
    <div class="card"><h2>${esc(d.class.name)} · ${d.students.length} học viên</h2>${d.students.length ? d.students.map((s) => `<div class="student-line"><div style="flex:1;min-width:220px"><a href="#/student/${esc(s.id)}/comments">${esc(s.name)}</a> <span class="muted small">${esc(s.code)} · ${s.total} nhận xét</span>
      ${s.last_body ? `<div class="small muted" style="margin-top:3px">${esc(s.last_period)}: ${esc(s.last_body.length > 140 ? s.last_body.slice(0, 140) + '…' : s.last_body)}</div>` : ''}</div>
      ${d.canWrite ? `<button class="btn small ${s.total ? '' : 'primary'}" data-remark="${esc(s.id)}" type="button">Viết nhận xét</button>` : ''}</div>`).join('') : '<div class="empty">Lớp chưa có học viên.</div>'}</div>`;
  pick.bind();
  page.onclick = async (e) => {
    const b = e.target.closest('[data-remark]');
    if (!b) return;
    const s = d.students.find((x) => x.id === b.dataset.remark);
    const fd = await dialog('Nhận xét ' + s.name, field('Tiêu đề', '<input name="title" maxlength="120" required placeholder="Ví dụ: Nhận xét giữa kỳ">', 'full')
      + field('Nhận xét', '<textarea name="body" rows="6" required placeholder="Tiến bộ, điểm cần cố gắng…"></textarea>', 'full'), { ok: 'Gửi nhận xét' });
    if (!fd) return;
    try { await api(`/api/students/${s.id}/comments`, { method: 'POST', body: Object.fromEntries(fd) }); toast('Đã gửi nhận xét, phụ huynh sẽ nhận thông báo.'); renderRemarks(page, [], { setTitle }); } catch (err) { fail(err); }
  };
}

// ================= Thông báo tới phụ huynh =================
export async function renderAnnounce(page, _p, { setTitle }) {
  setTitle('Thông báo phụ huynh');
  const pick = await classPicker('announce');
  if (!pick.current) { page.innerHTML = NO_CLASS; return; }
  const [cls, sent] = await Promise.all([api('/api/classes/' + pick.current.id), api('/api/announcements')]);
  const students = cls.students.filter((s) => s.status === 'active');
  page.innerHTML = `<div class="card"><h2>Gửi thông báo</h2><form class="form" id="af">
      <div class="full">${pick.html}</div>
      ${field('Gửi tới', '<select name="to"><option value="all">Phụ huynh cả lớp</option><option value="some">Chọn học viên</option></select>')}
      <div class="full day-picks" id="who" hidden>${students.map((s) => `<label class="day-pick"><input type="checkbox" name="studentIds" value="${esc(s.id)}"><span><b>${esc(s.name)}</b>${esc(s.code)}</span></label>`).join('')}</div>
      ${field('Tiêu đề', '<input name="title" required maxlength="150" placeholder="Ví dụ: Họp phụ huynh cuối kỳ">', 'full')}
      ${field('Nội dung', '<textarea name="body" rows="5" required></textarea>', 'full')}
      <button class="btn primary">Gửi thông báo</button></form></div>
    <div class="card"><h2>Đã gửi (${sent.announcements.length})</h2>${sent.announcements.length ? sent.announcements.map((a) => `<div style="padding:12px 0;border-bottom:1px solid var(--line)"><div class="small muted">${fmtDateTime(a.created_at)} · ${esc(a.class_name)} · ${a.students} học viên</div><b>${esc(a.title)}</b><div style="margin-top:2px">${nl(a.body)}</div></div>`).join('') : '<div class="empty">Chưa gửi thông báo nào.</div>'}</div>`;
  pick.bind();
  $('[name=to]').onchange = (e) => { $('#who').hidden = e.target.value !== 'some'; };
  $('#af').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const some = fd.get('to') === 'some';
    const studentIds = some ? fd.getAll('studentIds') : [];
    if (some && !studentIds.length) return fail(new Error('Chưa chọn học viên nào.'));
    try {
      const r = await api(`/api/classes/${pick.current.id}/announcements`, { method: 'POST', body: { title: fd.get('title'), body: fd.get('body'), studentIds } });
      toast(`Đã gửi tới phụ huynh của ${r.students} học viên${r.parents ? '' : ' (chưa em nào có tài khoản phụ huynh)'}.`);
      renderAnnounce(page, [], { setTitle });
    } catch (err) { fail(err); }
  };
}

// ================= Đăng ký nghỉ =================
const REQ = { pending: ['Chờ duyệt', 'warn'], approved: ['Đã duyệt', 'ok'], rejected: ['Từ chối', 'bad'] };
export async function renderLeave(page, _p, { setTitle }) {
  setTitle('Đăng ký nghỉ');
  const { requests } = await api('/api/my/staff-requests');
  page.innerHTML = `<div class="card"><div class="spread"><h2 style="margin:0">Đơn nghỉ của tôi</h2><button class="btn primary" id="add" type="button">+ Đăng ký nghỉ</button></div>
    ${requests.length ? `<div class="table-wrap"><table><thead><tr><th>Ngày nghỉ</th><th>Lý do</th><th>Trạng thái</th><th>Gửi lúc</th></tr></thead><tbody>${requests.map((r) => `<tr><td>${fmtDate(r.date)}${r.date_to && r.date_to !== r.date ? ' – ' + fmtDate(r.date_to) : ''}</td><td>${esc(r.reason)}</td>
      <td><span class="tag ${(REQ[r.status] ?? REQ.pending)[1]}">${(REQ[r.status] ?? REQ.pending)[0]}</span>${r.decided_name ? ` <span class="muted small">${esc(r.decided_name)}</span>` : ''}</td><td class="small muted">${fmtDateTime(r.created_at)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Bạn chưa gửi đơn nghỉ nào.</div>'}</div>`;
  $('#add').onclick = async () => {
    const fd = await dialog('Đăng ký nghỉ', field('Từ ngày', `<input type="date" name="date" value="${today()}" required>`) + field('Đến ngày', `<input type="date" name="dateTo" value="${today()}" required>`)
      + field('Lý do', '<textarea name="reason" required></textarea>', 'full')
      + '<p class="full small muted" style="margin:0">Đơn gửi tới Hiệu trưởng / Phó HT và Nhân sự để duyệt.</p>', { ok: 'Gửi đơn' });
    if (!fd) return;
    try { await api('/api/staff-requests', { method: 'POST', body: { kind: 'leave', ...Object.fromEntries(fd) } }); toast('Đã gửi đơn, chờ duyệt.'); renderLeave(page, [], { setTitle }); } catch (err) { fail(err); }
  };
}

// ================= Trang học viên: bảng điểm, báo bài (phụ huynh xem) =================
export async function gradesTab(box, studentId) {
  const { grades } = await api(`/api/students/${studentId}/grades`);
  box.innerHTML = `<div class="card"><h2>Bảng điểm</h2>${grades.length ? `<div class="table-wrap"><table><thead><tr><th>Ngày</th><th>Bài</th><th>Môn</th><th class="num">Điểm</th><th>Ghi chú</th><th>Giáo viên</th></tr></thead><tbody>${grades.map((g) => `<tr>
    <td>${fmtDate(g.date)}</td><td>${esc(g.title)}<br><span class="muted small">${esc(g.class_name)}</span></td><td>${esc(g.subject ?? '')}</td><td class="num"><b>${num(g.score)}</b><span class="muted">/${num(g.max_score)}</span></td><td class="small">${esc(g.note ?? '')}</td><td class="small">${esc(g.teacher)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">Chưa có điểm nào.</div>'}</div>`;
}

export async function diaryTab(box, studentId) {
  const d = await api(`/api/students/${studentId}/diary`);
  box.innerHTML = `<div class="card"><h2>Báo bài</h2>${d.reports.length ? d.reports.map((r) => `<div style="padding:12px 0;border-bottom:1px solid var(--line)"><div class="small muted">${fmtDay(r.date)} · ${esc(r.start_time)}–${esc(r.end_time)} · ${esc(r.class_name)} · ${esc(r.teacher)}</div>
      <div style="margin-top:3px"><b>Đã học:</b> ${nl(r.content)}</div>${r.homework ? `<div style="margin-top:3px"><b>Dặn dò:</b> ${nl(r.homework)}</div>` : ''}</div>`).join('') : '<div class="empty">Chưa có báo bài.</div>'}</div>
    <div class="card"><h2>Thông báo từ giáo viên</h2>${d.announcements.length ? d.announcements.map((a) => `<div style="padding:12px 0;border-bottom:1px solid var(--line)"><div class="small muted">${fmtDateTime(a.created_at)} · ${esc(a.teacher)} · ${esc(a.class_name)}</div><b>${esc(a.title)}</b><div style="margin-top:2px">${nl(a.body)}</div></div>`).join('') : '<div class="empty">Chưa có thông báo.</div>'}</div>`;
}
