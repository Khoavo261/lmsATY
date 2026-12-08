// Cổng phụ huynh và học viên: con của tôi, lịch học, đơn nghỉ, ở lại qua đêm.
import { ATT, ATT_TAG, addDays, api, esc, fmtDate, fmtDay, has, schoolName, state, today } from './core.js';
import { leaveDialog, overnightDialog } from './school.js';

/** Lịch học 7 ngày tới của một học viên, kèm trạng thái điểm danh. */
export async function timetableHtml(studentId, from = today()) {
  const { lessons } = await api(`/api/students/${studentId}/timetable?from=${from}`);
  if (!lessons.length) return '<div class="empty">Không có buổi học nào trong 7 ngày tới.</div>';
  const days = [...Array(7)].map((_, i) => addDays(from, i));
  return `<table><tbody>${days.map((d) => {
    const ls = lessons.filter((l) => l.date === d);
    if (!ls.length) return '';
    return ls.map((l, i) => `<tr>${i === 0 ? `<td rowspan="${ls.length}"><b>${fmtDay(d)}</b></td>` : ''}<td>${esc(l.start_time)}–${esc(l.end_time)}</td><td>${esc(l.class_name)}</td><td class="small">${esc(l.room_name ?? '')}${l.teacher_name ? ' · ' + esc(l.teacher_name) : ''}</td>
      <td>${l.status ? `<span class="tag ${ATT_TAG[l.status]}">${ATT[l.status]}</span>` : ''}</td></tr>`).join('');
  }).join('')}</tbody></table>`;
}

/** Thẻ tóm tắt từng con cho trang chủ phụ huynh. */
export async function childrenCards() {
  const kids = state.me.children ?? [];
  if (!kids.length) return '<div class="card"><div class="empty">Tài khoản chưa được gắn với học viên nào. Liên hệ nhà trường.</div></div>';
  return `<div class="grid">${kids.map((c) => `<div class="card"><h2>${esc(c.name)}</h2><p class="muted small" style="margin-top:0">${esc(c.code)} · ${esc(schoolName(c.school_id))}</p>
    <div class="row"><a class="btn small primary" href="#/student/${esc(c.id)}">Xem chi tiết</a><a class="btn small" href="#/student/${esc(c.id)}/timetable">Lịch học</a><a class="btn small" href="#/student/${esc(c.id)}/report">Báo cáo tháng</a></div></div>`).join('')}</div>`;
}

export async function renderChildren(page, _p, { setTitle }) {
  setTitle('Con của tôi');
  const kids = state.me.children ?? [];
  page.innerHTML = await childrenCards();
  if (!kids.length) return;
  const extra = document.createElement('div');
  for (const c of kids) {
    const [lv, on] = await Promise.all([api(`/api/students/${c.id}/leaves`), api(`/api/students/${c.id}/overnight`)]);
    const upcomingLeaves = lv.leaves.filter((l) => !l.cancelled && l.date_to >= today());
    const upcomingNights = on.requests.filter((r) => r.date >= today() && r.status !== 'cancelled');
    extra.insertAdjacentHTML('beforeend', `<div class="card"><div class="spread"><h2 style="margin:0">${esc(c.name)}</h2>
      <div class="row"><button class="btn small" data-leave="${esc(c.id)}" type="button">Xin nghỉ</button><button class="btn small" data-night="${esc(c.id)}" type="button">Đăng ký ở lại qua đêm</button></div></div>
      <h3>Đơn nghỉ sắp tới</h3>${upcomingLeaves.length ? upcomingLeaves.map((l) => `<div class="small">${fmtDate(l.date_from)}${l.date_to !== l.date_from ? ' – ' + fmtDate(l.date_to) : ''}: ${esc(l.reason)}</div>`).join('') : '<div class="muted small">Không có.</div>'}
      <h3>Ở lại qua đêm</h3>${upcomingNights.length ? upcomingNights.map((r) => `<div class="small">${fmtDay(r.date)} · <span class="tag ${r.status === 'approved' ? 'ok' : r.status === 'rejected' ? 'bad' : 'warn'}">${r.status === 'approved' ? 'Đã nhận' : r.status === 'rejected' ? 'Từ chối' : 'Chờ xác nhận'}</span>${r.decision_note ? ' ' + esc(r.decision_note) : ''}</div>`).join('') : '<div class="muted small">Không có.</div>'}</div>`);
  }
  page.append(extra);
  const redo = () => renderChildren(page, [], { setTitle });
  extra.onclick = (e) => {
    const l = e.target.closest('[data-leave]'), n = e.target.closest('[data-night]');
    const kid = kids.find((k) => k.id === (l ?? n)?.dataset[l ? 'leave' : 'night']);
    if (!kid) return;
    (l ? leaveDialog : overnightDialog)(kid, redo);
  };
}

export async function renderTimetable(page, _p, { setTitle }) {
  setTitle('Lịch học');
  const list = has('student') && state.me.student ? [state.me.student] : (state.me.children ?? []);
  if (!list.length) { page.innerHTML = '<div class="empty">Không có học viên nào.</div>'; return; }
  const parts = await Promise.all(list.map(async (s) => `<div class="card"><h2>${esc(s.name)}</h2>${await timetableHtml(s.id)}</div>`));
  page.innerHTML = parts.join('');
}
