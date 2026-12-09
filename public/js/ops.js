// Việc hằng ngày ở trường: điểm danh, duyệt, nội trú, bếp, cố vấn.
import {
  $, $$, ATT, ATT_TAG, MEAL, R, addDays, api, confirmBox, dialog, esc, fail, field, fmtDate, fmtDateTime, fmtDay, fmtTime, has, schoolName, schoolSelect, today, toast,
} from './core.js';

const hashQuery = () => new URLSearchParams(location.hash.split('?')[1] ?? '');

// ================= Điểm danh =================
export async function renderAttendance(page, _p, { setTitle }) {
  setTitle('Điểm danh');
  const q = hashQuery();
  const date = q.get('date') ?? today();
  const classId = q.get('classId');
  const mine = has(...R.teaching) && !has('principal', 'vice_principal');
  const { lessons } = await api(`/api/lessons?date=${date}${classId ? '&classId=' + classId : ''}${mine ? '&mine=1' : ''}`);
  page.innerHTML = `<div class="spread"><div class="row"><button class="btn small" data-day="-1" type="button">‹</button><input type="date" id="d" value="${esc(date)}"><button class="btn small" data-day="1" type="button">›</button><b>${fmtDay(date)}</b></div></div>
    <div class="card">${lessons.length ? `<table><thead><tr><th>Giờ</th><th>Lớp</th><th>Phòng</th><th>Giáo viên</th><th class="num">Đã điểm danh</th><th></th></tr></thead><tbody>
    ${lessons.map((l) => `<tr><td>${esc(l.start_time)}–${esc(l.end_time)}</td><td>${esc(l.class_name)}</td><td>${esc(l.room_name ?? '')}</td><td>${esc(l.teacher_name ?? '')}</td>
      <td class="num">${l.marked}/${l.size}${l.marked >= l.size && l.size ? ' <span class="tag ok">xong</span>' : ''}</td><td><a class="btn small ${l.marked < l.size ? 'primary' : ''}" href="#/lesson/${esc(l.id)}">${l.marked ? 'Xem / sửa' : 'Điểm danh'}</a></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Không có buổi học nào ngày này.</div>'}</div>`;
  const go = (d) => { const p = new URLSearchParams({ date: d }); if (classId) p.set('classId', classId); location.hash = '#/attendance?' + p; };
  $('#d').onchange = (e) => go(e.target.value);
  $$('[data-day]').forEach((b) => { b.onclick = () => go(addDays(date, Number(b.dataset.day))); });
}

export async function renderLesson(page, [id], { setTitle }) {
  const d = await api(`/api/lessons/${id}/attendance`);
  const l = d.lesson;
  setTitle(`${l.class_name} · ${fmtDay(l.date)}`);
  const marks = new Map(d.students.map((s) => [s.id, s.status ?? (s.leave_id ? 'excused' : null)]));
  const btns = (s) => `<div class="marks" data-student="${esc(s.id)}">${Object.entries(ATT).map(([k, v]) => `<button type="button" data-s="${k}" class="${marks.get(s.id) === k ? 'on' : ''}"${!d.canMark || (d.locked && s.status) ? ' disabled' : ''}>${v}</button>`).join('')}</div>`;
  page.innerHTML = `<div class="spread"><div><b>${esc(l.class_name)}</b> · ${esc(l.start_time)}–${esc(l.end_time)} · ${fmtDay(l.date)}</div>
    ${d.canMark && !d.locked ? '<div class="row"><button class="btn" id="allPresent" type="button">Tất cả có mặt</button><button class="btn primary" id="save" type="button">Lưu điểm danh</button></div>' : ''}</div>
    ${d.locked ? `<div class="notice">Điểm danh đã khoá (quá 24 giờ sau buổi học, lúc ${fmtDateTime(d.lockedAt)}). Muốn sửa, bấm "Xin sửa" ở từng học viên để Hiệu trưởng / Phó HT duyệt.</div>` : ''}
    ${!d.canMark ? '<div class="notice">Bạn chỉ xem được. Giáo viên dạy buổi này điểm danh.</div>' : ''}
    <div class="card">${d.students.map((s) => `<div class="student-line"><div><a href="#/student/${esc(s.id)}">${esc(s.name)}</a> <span class="muted small">${esc(s.code)}</span>
      ${s.leave_id ? ' <span class="tag info">có đơn nghỉ</span>' : ''}${s.overnight ? ' <span class="tag">ở lại đêm nay</span>' : ''}${s.source === 'leave' ? ' <span class="tag info">tự ghi từ đơn nghỉ</span>' : ''}</div>
      <div class="row">${btns(s)}${d.locked && d.canMark && s.status ? `<button class="btn small" data-edit="${esc(s.id)}" type="button">Xin sửa</button>` : ''}</div></div>`).join('') || '<div class="empty">Lớp chưa có học viên.</div>'}</div>
    ${d.edits.length ? `<div class="card"><h2>Yêu cầu sửa</h2><table><tbody>${d.edits.map((e) => `<tr><td>${esc(d.students.find((s) => s.id === e.student_id)?.name ?? '')}</td><td>→ ${ATT[e.new_status]}</td><td class="small">${esc(e.reason)} · ${esc(e.requester)}</td><td><span class="tag ${e.status === 'approved' ? 'ok' : e.status === 'rejected' ? 'bad' : 'warn'}">${e.status === 'approved' ? 'Đã duyệt' : e.status === 'rejected' ? 'Từ chối' : 'Chờ duyệt'}</span></td></tr>`).join('')}</tbody></table></div>` : ''}`;
  page.onclick = async (e) => {
    const b = e.target.closest('.marks button');
    if (b && !b.disabled) {
      const sid = b.parentElement.dataset.student;
      marks.set(sid, b.dataset.s);
      $$('button', b.parentElement).forEach((x) => x.classList.toggle('on', x === b));
      return;
    }
    const ed = e.target.closest('[data-edit]');
    if (ed) {
      const fd = await dialog('Xin sửa điểm danh', field('Trạng thái đúng', `<select name="newStatus">${Object.entries(ATT).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>`) + field('Lý do', '<textarea name="reason" required></textarea>', 'full'), { ok: 'Gửi yêu cầu' });
      if (!fd) return;
      try { await api('/api/attendance/edits', { method: 'POST', body: { lessonId: id, studentId: ed.dataset.edit, ...Object.fromEntries(fd) } }); toast('Đã gửi, chờ Hiệu trưởng / Phó HT duyệt.'); renderLesson(page, [id], { setTitle }); } catch (err) { fail(err); }
    }
  };
  if ($('#allPresent')) $('#allPresent').onclick = () => {
    for (const s of d.students) if (!marks.get(s.id)) marks.set(s.id, 'present');
    $$('.marks').forEach((m) => { const v = marks.get(m.dataset.student); $$('button', m).forEach((x) => x.classList.toggle('on', x.dataset.s === v)); });
  };
  if ($('#save')) $('#save').onclick = async () => {
    const list = [...marks].filter(([, s]) => s).map(([studentId, status]) => ({ studentId, status }));
    const missing = d.students.length - list.length;
    if (missing && !(await confirmBox('Còn học viên chưa điểm danh', `${missing} học viên chưa chọn trạng thái. Vẫn lưu?`, 'Lưu'))) return;
    try { await api(`/api/lessons/${id}/attendance`, { method: 'POST', body: { marks: list } }); toast('Đã lưu điểm danh.'); renderLesson(page, [id], { setTitle }); } catch (err) { fail(err); }
  };
}

// ================= Chờ duyệt =================
export async function renderApprovals(page, _p, { setTitle }) {
  setTitle('Chờ duyệt');
  const [edits, reqs, nights] = await Promise.all([
    has('principal', 'vice_principal') ? api('/api/attendance/edits') : { edits: [] },
    api('/api/staff-requests'),
    has(...R.boarding) ? api('/api/overnight') : { requests: [] },
  ]);
  const myId = (await import('./core.js')).state.me.id;
  const e1 = edits.edits.filter((e) => e.requested_by !== myId);
  const r1 = reqs.requests.filter((r) => r.user_id !== myId);
  const n1 = nights.requests.filter((r) => r.status === 'pending');
  page.innerHTML = `
    <div class="card"><h2>Sửa điểm danh (${e1.length})</h2>${e1.length ? `<table><thead><tr><th>Học viên</th><th>Buổi</th><th>Sửa</th><th>Lý do</th><th></th></tr></thead><tbody>${e1.map((e) => `<tr><td>${esc(e.student_name)}</td><td class="small">${esc(e.class_name)} · ${fmtDay(e.date)} ${esc(e.start_time)}</td><td>${e.old_status ? ATT[e.old_status] : '—'} → <b>${ATT[e.new_status]}</b></td><td class="small">${esc(e.reason)}<br><span class="muted">${esc(e.requester)}</span></td>
      <td><div class="row"><button class="btn small primary" data-att="${esc(e.id)}" data-ok="1" type="button">Duyệt</button><button class="btn small danger" data-att="${esc(e.id)}" type="button">Từ chối</button></div></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Không có yêu cầu.</div>'}</div>
    <div class="card"><h2>Đơn nghỉ phép, quên chấm công (${r1.length})</h2>${r1.length ? `<table><thead><tr><th>Người gửi</th><th>Loại</th><th>Ngày</th><th>Lý do</th><th></th></tr></thead><tbody>${r1.map((r) => `<tr><td>${esc(r.user_name)}</td><td>${r.kind === 'leave' ? 'Nghỉ phép' : `Quên chấm ${r.clock_kind === 'in' ? 'vào' : 'ra'} lúc ${esc(r.time)}`}</td><td>${fmtDate(r.date)}${r.date_to && r.date_to !== r.date ? ' – ' + fmtDate(r.date_to) : ''}</td><td class="small">${esc(r.reason)}</td>
      <td><div class="row"><button class="btn small primary" data-req="${esc(r.id)}" data-ok="1" type="button">Duyệt</button><button class="btn small danger" data-req="${esc(r.id)}" type="button">Từ chối</button></div></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Không có đơn.</div>'}</div>
    ${has(...R.boarding) ? `<div class="card"><h2>Ở lại qua đêm hôm nay (${n1.length})</h2>${n1.length ? '<a href="#/boarding">Mở trang nội trú để xác nhận</a>' : '<div class="empty">Không có đăng ký chờ xác nhận.</div>'}</div>` : ''}`;
  page.onclick = async (e) => {
    const a = e.target.closest('[data-att]'), r = e.target.closest('[data-req]');
    if (!a && !r) return;
    const ok = !!(a ?? r).dataset.ok;
    let note = '';
    if (!ok) { const fd = await dialog('Lý do từ chối', '<textarea class="full" name="note"></textarea>', { ok: 'Từ chối', danger: true }); if (!fd) return; note = fd.get('note'); }
    try {
      if (a) await api(`/api/attendance/edits/${a.dataset.att}/decide`, { method: 'POST', body: { approve: ok, note } });
      else await api(`/api/staff-requests/${r.dataset.req}/decide`, { method: 'POST', body: { approve: ok, note } });
      toast(ok ? 'Đã duyệt.' : 'Đã từ chối.');
      renderApprovals(page, [], { setTitle });
    } catch (err) { fail(err); }
  };
}

// ================= Nội trú =================
export async function renderBoarding(page, _p, { setTitle }) {
  setTitle('Nội trú');
  const date = hashQuery().get('date') ?? today();
  const [{ requests }, coming] = await Promise.all([api('/api/overnight?date=' + date), api('/api/overnight?from=' + today())]);
  const upcoming = coming.requests.filter((r) => r.status === 'approved');
  const canDecide = has(...R.boarding);
  const pending = requests.filter((r) => r.status === 'pending');
  const approved = requests.filter((r) => r.status === 'approved');
  const rejected = requests.filter((r) => r.status === 'rejected');
  page.innerHTML = `<div class="spread"><div class="row"><input type="date" id="d" value="${esc(date)}"><b>Đêm ${fmtDay(date)}</b></div><div class="row"><span class="tag ok">${approved.length} ở lại</span><span class="tag ok">${approved.filter((r) => r.checked_in_at).length} đã vào nội trú</span></div></div>
    ${pending.length ? `<div class="card"><h2>Chờ xác nhận (${pending.length})</h2>${`<table><tbody>${pending.map((r) => `<tr><td><a href="#/student/${esc(r.student_id)}">${esc(r.student_name)}</a> <span class="muted small">${esc(r.class_name ?? '')}</span>${r.late ? ' <span class="tag warn">sau giờ chốt</span>' : ''}</td><td class="small">${esc(r.note ?? '')}<br><span class="muted">${esc(r.requester)} · ${fmtDateTime(r.requested_at)}</span></td>
      <td>${canDecide ? `<div class="row"><button class="btn small primary" data-ok="${esc(r.id)}" type="button">Nhận</button><button class="btn small danger" data-no="${esc(r.id)}" type="button">Từ chối</button></div>` : ''}</td></tr>`).join('')}</tbody></table>`}</div>` : ''}
    <div class="card"><h2>Danh sách ở lại và điểm danh buổi tối (${approved.length})</h2>${approved.length ? `<table><tbody>${approved.map((r) => `<tr><td><a href="#/student/${esc(r.student_id)}">${esc(r.student_name)}</a> <span class="muted small">${esc(r.class_name ?? '')}</span></td>
      <td>${r.checked_in_at ? `<span class="tag ok">Đã vào ${fmtTime(r.checked_in_at)}</span>` : canDecide && date === today() ? `<button class="btn small primary" data-in="${esc(r.id)}" type="button">Đã vào nội trú</button>` : '<span class="tag">Chưa vào</span>'}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Không có học viên ở lại.</div>'}</div>
    <div class="card"><h2>Đăng ký ở lại T7, CN sắp tới (${upcoming.length})</h2>${upcoming.length ? `<table><thead><tr><th>Ngày</th><th>Học viên</th><th>Trường</th><th>Ghi chú</th><th>Người đăng ký</th></tr></thead><tbody>${upcoming.map((r) => `<tr><td><a href="#/boarding?date=${esc(r.date)}">${fmtDay(r.date)}</a></td><td><a href="#/student/${esc(r.student_id)}">${esc(r.student_name)}</a> <span class="muted small">${esc(r.code)}${r.class_name ? ' · ' + esc(r.class_name) : ''}</span>${r.late ? ' <span class="tag warn">sau giờ chốt</span>' : ''}</td><td>${esc(schoolName(r.school_id))}</td><td class="small">${esc(r.note ?? '')}</td><td class="small">${esc(r.requester)}<br><span class="muted">${fmtDateTime(r.requested_at)}</span></td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa có học viên nào đăng ký ở lại.</div>'}</div>
    ${rejected.length ? `<div class="card"><h2>Đã từ chối</h2>${rejected.map((r) => `<div>${esc(r.student_name)}: <span class="muted">${esc(r.decision_note ?? '')}</span></div>`).join('')}</div>` : ''}`;
  $('#d').onchange = (e) => { location.hash = '#/boarding?date=' + e.target.value; };
  page.onclick = async (e) => {
    const ok = e.target.closest('[data-ok]'), no = e.target.closest('[data-no]'), ci = e.target.closest('[data-in]');
    try {
      if (ok) await api(`/api/overnight/${ok.dataset.ok}/decide`, { method: 'POST', body: { approve: true } });
      else if (no) { const fd = await dialog('Lý do từ chối', '<textarea class="full" name="note" required></textarea>', { ok: 'Từ chối', danger: true }); if (!fd) return; await api(`/api/overnight/${no.dataset.no}/decide`, { method: 'POST', body: { approve: false, note: fd.get('note') } }); }
      else if (ci) await api(`/api/overnight/${ci.dataset.in}/checkin`, { method: 'POST' });
      else return;
      renderBoarding(page, [], { setTitle });
    } catch (err) { fail(err); }
  };
}

// ================= Bếp =================
export async function renderKitchen(page, _p, { setTitle }) {
  setTitle('Bếp và suất ăn');
  const q = hashQuery();
  const date = q.get('date') ?? today();
  const tab = q.get('tab') ?? 'today';
  page.innerHTML = `<div class="spread"><form class="row" id="f">${schoolSelect(R.kitchenView)}<input type="date" name="date" value="${esc(date)}"></form>
    <nav class="tabs" style="margin:0;border:0"><a href="#/kitchen?tab=today&date=${esc(date)}" class="${tab === 'today' ? 'on' : ''}">Số suất, phát bữa</a><a href="#/kitchen?tab=menu&date=${esc(date)}" class="${tab === 'menu' ? 'on' : ''}">Thực đơn tuần</a></nav></div><div id="k"></div>`;
  const load = () => (tab === 'menu' ? menuTab : mealsTab)($('#k'), $('[name=schoolId]').value, $('[name=date]').value);
  $('#f').onchange = () => load().catch(fail);
  if (!$('[name=schoolId]').value) { $('#k').innerHTML = '<div class="empty">Không có trường nào.</div>'; return; }
  await load();
}

async function mealsTab(box, schoolId, date) {
  const d = await api(`/api/meals?schoolId=${schoolId}&date=${date}`);
  const [leaves] = await Promise.all([api('/api/leaves?date=' + date)]);
  const lv = leaves.leaves.filter((l) => l.school_id === schoolId);
  box.innerHTML = `${lv.length ? `<div class="notice">Nghỉ hôm nay: ${lv.map((l) => esc(l.student_name)).join(', ')}</div>` : ''}
    ${d.meals.map((m) => `<div class="card"><div class="spread"><div><h2 style="margin:0">${MEAL[m.meal]} <span class="muted small">chốt lúc ${esc(m.cutoff)}</span></h2></div>
      <div class="row"><span class="big">${m.count}</span><span class="muted">suất · đã phát ${m.served}</span></div></div>
      ${m.menu ? `<p class="small" style="margin:0 0 8px">Thực đơn: ${esc(m.menu)}</p>` : ''}
      ${m.lock ? `<div class="notice ${m.lock.changed ? 'bad' : 'ok'}">Đã chốt ${m.lock.count} suất lúc ${fmtDateTime(m.lock.at)} (${esc(m.lock.by)}).${m.lock.changed ? ` Số hiện tại là ${m.count}: có đơn nghỉ / ở lại sau giờ chốt.` : ''}</div>` : ''}
      ${m.count ? `<table><thead><tr><th>Lớp</th><th class="num">Suất</th><th class="num">Đã phát</th><th></th></tr></thead><tbody>${m.byClass.map((c) => `<tr><td>${esc(c.className)}</td><td class="num">${c.count}</td><td class="num">${c.served}</td>
        <td>${d.canEdit ? `<div class="row"><button class="btn small" data-serve-class="${esc(c.className)}" data-meal="${m.meal}" type="button">Cả lớp đã ăn</button><button class="btn small" data-detail="${esc(c.className)}" data-meal="${m.meal}" type="button">Từng em</button></div>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Không có suất.</div>'}
      ${d.canEdit && m.count ? `<div class="row" style="margin-top:10px"><button class="btn ${m.lock ? '' : 'primary'}" data-lock="${m.meal}" type="button">${m.lock ? 'Chốt lại số mới' : 'Chốt số suất'}</button></div>` : ''}</div>`).join('')}`;
  box.onclick = async (e) => {
    const lock = e.target.closest('[data-lock]'), sc = e.target.closest('[data-serve-class]'), det = e.target.closest('[data-detail]');
    try {
      if (lock) { const r = await api('/api/meals/lock', { method: 'POST', body: { schoolId, date, meal: lock.dataset.lock } }); toast(`Đã chốt ${r.count} suất.`); }
      else if (sc) {
        const m = d.meals.find((x) => x.meal === sc.dataset.meal);
        const ids = m.students.filter((s) => s.className === sc.dataset.serveClass && !s.served).map((s) => s.studentId);
        if (!ids.length) return toast('Cả lớp đã được đánh dấu.');
        await api('/api/meals/served', { method: 'POST', body: { schoolId, date, meal: m.meal, studentIds: ids } });
      } else if (det) {
        const m = d.meals.find((x) => x.meal === det.dataset.meal);
        const list = m.students.filter((s) => s.className === det.dataset.detail);
        const fd = await dialog(`${MEAL[m.meal]} · ${det.dataset.detail}`, `<div class="full">${list.map((s) => `<label style="display:block;padding:5px 0"><input type="checkbox" name="s" value="${esc(s.studentId)}"${s.served ? ' checked' : ''}> ${esc(s.name)}${s.extra ? ' <span class="tag info">qua đêm</span>' : ''}</label>`).join('')}</div>`, { ok: 'Lưu' });
        if (!fd) return;
        const on = new Set(fd.getAll('s'));
        const add = list.filter((s) => on.has(s.studentId) && !s.served).map((s) => s.studentId);
        const del = list.filter((s) => !on.has(s.studentId) && s.served).map((s) => s.studentId);
        if (add.length) await api('/api/meals/served', { method: 'POST', body: { schoolId, date, meal: m.meal, studentIds: add } });
        if (del.length) await api('/api/meals/served', { method: 'POST', body: { schoolId, date, meal: m.meal, studentIds: del, served: false } });
      } else return;
      mealsTab(box, schoolId, date);
    } catch (err) { fail(err); }
  };
}

async function menuTab(box, schoolId, date) {
  // Tuần bắt đầu thứ Hai.
  const wd = new Date(date + 'T00:00:00Z').getUTCDay() || 7;
  const from = addDays(date, 1 - wd);
  const days = [...Array(7)].map((_, i) => addDays(from, i));
  const { menus } = await api(`/api/menus?schoolId=${schoolId}&from=${from}&to=${days[6]}`);
  const val = (d, m) => menus.find((x) => x.date === d && x.meal === m)?.items ?? '';
  const canEdit = has(...R.kitchen);
  box.innerHTML = `<div class="card"><div class="spread"><h2 style="margin:0">Thực đơn tuần ${fmtDate(from)} – ${fmtDate(days[6])}</h2>${canEdit ? '<button class="btn primary" id="saveMenu" type="button">Lưu thực đơn</button>' : ''}</div>
    <div class="table-wrap"><table><thead><tr><th>Ngày</th>${Object.values(MEAL).map((m) => `<th>${m}</th>`).join('')}</tr></thead><tbody>${days.map((d) => `<tr><td>${fmtDay(d)}</td>${Object.keys(MEAL).map((m) => `<td>${canEdit ? `<textarea data-d="${d}" data-m="${m}" style="min-height:60px">${esc(val(d, m))}</textarea>` : esc(val(d, m))}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
  if ($('#saveMenu')) $('#saveMenu').onclick = async () => {
    const list = $$('textarea[data-d]', box).map((t) => ({ date: t.dataset.d, meal: t.dataset.m, items: t.value }));
    try { await api('/api/menus', { method: 'POST', body: { schoolId, menus: list } }); toast('Đã lưu thực đơn. Phụ huynh xem được cả tuần.'); } catch (err) { fail(err); }
  };
}

// ================= Cố vấn =================
export async function renderAdvisor(page, _p, { setTitle }) {
  setTitle('Học viên được phân');
  const { students } = await api('/api/advisor/students');
  page.innerHTML = `<div class="card"><p class="muted small" style="margin-top:0">Chuyên cần 30 ngày gần nhất. Vắng không phép từ 2 buổi liên tiếp thì bạn và phụ huynh nhận thông báo.</p>
    ${students.length ? `<table><thead><tr><th>Học viên</th><th class="num">Buổi</th><th class="num">Có mặt</th><th class="num">Vắng KP</th><th>Liên tiếp</th></tr></thead><tbody>${students.map((s) => `<tr><td><a href="#/student/${esc(s.id)}">${esc(s.name)}</a> <span class="muted small">${esc(s.code)}</span></td><td class="num">${s.total}</td><td class="num">${s.total ? Math.round(s.present / s.total * 100) + '%' : '—'}</td><td class="num">${s.absent}</td><td>${s.streak >= 2 ? `<span class="tag bad">${s.streak} buổi</span>` : ''}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">Chưa được phân học viên nào.</div>'}</div>`;
}

