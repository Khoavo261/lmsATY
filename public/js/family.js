// Cổng phụ huynh và học viên: con của tôi, lịch học, đơn nghỉ, ở lại qua đêm.
import { ATT, ATT_TAG, RESIDENCY, addDays, api, esc, fmtDate, fmtDay, has, initials, schoolName, state, today } from './core.js';
import { dinnerDialog, leaveDialog, weekendDialog } from './school.js';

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

const kidHead = (c) => `<div class="kid-head"><span class="avatar lg">${esc(initials(c.name))}</span><div><h2>${esc(c.name)}</h2><p class="muted small">${esc(c.code)} · ${esc(schoolName(c.school_id))} · ${RESIDENCY[c.residency] ?? ''}</p></div></div>`;
const NO_KIDS = '<div class="card"><div class="empty">Tài khoản chưa được gắn với học viên nào. Liên hệ nhà trường.</div></div>';

/** Thẻ tóm tắt từng con cho trang chủ phụ huynh. */
export async function childrenCards() {
  const kids = state.me.children ?? [];
  if (!kids.length) return NO_KIDS;
  return `<div class="grid kids">${kids.map((c) => `<div class="card">${kidHead(c)}
    <div class="row"><a class="btn small primary" href="#/student/${esc(c.id)}/leaves">${c.residency === 'boarding' ? 'Xin nghỉ, ở lại T7, CN' : 'Xin nghỉ, ăn tối'}</a><a class="btn small" href="#/student/${esc(c.id)}/timetable">Lịch học</a><a class="btn small" href="#/student/${esc(c.id)}/report">Báo cáo tháng</a></div></div>`).join('')}</div>`;
}

const NIGHT = { approved: ['ok', 'Đã đăng ký'], rejected: ['bad', 'Từ chối'], pending: ['warn', 'Chờ xác nhận'] };

export async function renderChildren(page, _p, { setTitle }) {
  setTitle('Con của tôi');
  const kids = state.me.children ?? [];
  if (!kids.length) { page.innerHTML = NO_KIDS; return; }
  // Một con: mở thẳng trang hồ sơ có các tab, giống nhau cho bán trú và nội trú.
  if (kids.length === 1) { location.replace(`#/student/${kids[0].id}/leaves`); return; }
  const cards = await Promise.all(kids.map(async (c) => {
    const [lv, on, tt] = await Promise.all([api(`/api/students/${c.id}/leaves`), api(`/api/students/${c.id}/${c.residency === 'boarding' ? 'overnight' : 'dinner'}`), timetableHtml(c.id)]);
    const boarding = c.residency === 'boarding';
    const leaves = lv.leaves.filter((l) => !l.cancelled && l.date_to >= today());
    const nights = on.requests.filter((r) => r.date >= today() && r.status !== 'cancelled').reverse();
    const none = (text) => `<p class="muted small">${text}</p>`;
    return `<div class="card kid"><div class="spread">${kidHead(c)}
      <div class="row"><button class="btn primary" data-leave="${esc(c.id)}" type="button">Xin nghỉ</button>${boarding ? `<button class="btn" data-night="${esc(c.id)}" type="button">Đăng ký ở lại T7, CN</button>` : `<button class="btn" data-dinner="${esc(c.id)}" type="button">Đăng ký ăn tối</button>`}</div></div>
      <div class="panels">
        <div class="panel"><h3>Đơn nghỉ sắp tới</h3>${leaves.length ? leaves.map((l) => `<div class="line"><b>${fmtDate(l.date_from)}${l.date_to !== l.date_from ? ' – ' + fmtDate(l.date_to) : ''}</b><span>${esc(l.reason)}</span></div>`).join('') : none('Chưa có đơn nghỉ nào.')}</div>
        <div class="panel"><h3>${boarding ? 'Ở lại Thứ Bảy, Chủ nhật' : 'Đăng ký ăn tối'}</h3>${nights.length ? nights.map((r) => `<div class="line"><b>${fmtDay(r.date)}</b><span>${boarding ? `<span class="tag ${(NIGHT[r.status] ?? NIGHT.pending)[0]}">${(NIGHT[r.status] ?? NIGHT.pending)[1]}</span>${r.decision_note ? ' ' + esc(r.decision_note) : ''}` : `<span class="tag ok">Có suất</span>${r.note ? ' ' + esc(r.note) : ''}`}</span></div>`).join('') : none(boarding ? 'Chưa đăng ký ngày nào.' : 'Chưa đăng ký bữa tối nào.')}</div>
      </div>
      <h3>Lịch học 7 ngày tới</h3>${tt}
      <div class="row card-foot"><a class="btn small" href="#/student/${esc(c.id)}">Xem hồ sơ</a><a class="btn small" href="#/student/${esc(c.id)}/report">Báo cáo tháng</a></div></div>`;
  }));
  page.innerHTML = cards.join('');
  const redo = () => renderChildren(page, [], { setTitle });
  page.onclick = (e) => {
    const b = e.target.closest('[data-leave],[data-night],[data-dinner]');
    if (!b) return;
    const kind = 'leave' in b.dataset ? 'leave' : 'night' in b.dataset ? 'night' : 'dinner';
    const kid = kids.find((k) => k.id === b.dataset[kind]);
    if (!kid) return;
    ({ leave: leaveDialog, night: weekendDialog, dinner: dinnerDialog })[kind](kid, redo);
  };
}

export async function renderTimetable(page, _p, { setTitle }) {
  setTitle('Lịch học');
  const list = has('student') && state.me.student ? [state.me.student] : (state.me.children ?? []);
  if (!list.length) { page.innerHTML = '<div class="empty">Không có học viên nào.</div>'; return; }
  const parts = await Promise.all(list.map(async (s) => `<div class="card"><h2>${esc(s.name)}</h2>${await timetableHtml(s.id)}</div>`));
  page.innerHTML = parts.join('');
}
