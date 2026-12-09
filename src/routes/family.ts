// Đơn nghỉ của học viên (tự cập nhật điểm danh và suất ăn) và đăng ký ở lại qua đêm.
import { studentAccess, type StudentRow } from '../access';
import { assertMonthOpen, auditStmt, notifyStmts, parentsOf, usersWithRole } from '../audit';
import { addDays, bad, dateRange, forbidden, isDate, newId, notFound, now, str, vnDate, vnTime, vnToMs, weekday, type Env } from '../lib';
import { MEAL_LABEL, cutoffs, leaveMealResult, type Meal, type SchoolRules } from '../meals';
import { R, inScope, schoolsFor, scopeSql, type Me } from '../perm';
import type { Router } from '../router';
import { ensureLessons } from './school';

const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const dayLabel = (d: string) => `${['', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ nhật'][weekday(d)]} ${fmt(d)}`;

async function school(env: Env, id: string) {
  const s = await env.DB.prepare('SELECT * FROM schools WHERE id = ?').bind(id).first<SchoolRules & { name: string }>();
  if (!s) throw notFound();
  return s;
}

/** Bếp đã chốt số suất của bữa này chưa (để báo khi có thay đổi sau giờ chốt). */
async function lockedMeals(env: Env, schoolId: string, dates: string[]) {
  if (!dates.length) return [];
  const rows = await env.DB.prepare(`SELECT date, meal FROM meal_locks WHERE school_id = ? AND date IN (${dates.map(() => '?').join(',')})`).bind(schoolId, ...dates).all<{ date: string; meal: string }>();
  return rows.results;
}

/**
 * Ghi một đơn nghỉ: tạo mới, hoặc sửa đơn `old` (ngày, lý do).
 * Khi sửa: gỡ "vắng có phép" và suất đã trừ của đơn cũ rồi ghi lại theo ngày mới, trong cùng một lần ghi.
 * Bữa của những ngày vẫn giữ nguyên thì giữ kết quả trừ suất cũ; ngày mới thêm tính theo giờ sửa.
 */
async function writeLeave(env: Env, me: Me, student: StudentRow, body: any, old?: any) {
    const dateFrom = body.dateFrom, dateTo = body.dateTo || body.dateFrom;
    if (!isDate(dateFrom) || !isDate(dateTo) || dateTo < dateFrom) throw bad('Ngày nghỉ không hợp lệ.');
    if (dateFrom < vnDate()) throw bad('Không xin nghỉ cho ngày đã qua. Liên hệ giáo viên để sửa điểm danh.');
    const dates = [...dateRange(dateFrom, dateTo)];
    if (dates.length > 31) throw bad('Một đơn tối đa 31 ngày.');
    for (const d of new Set(dates.map((d) => d.slice(0, 7) + '-01'))) await assertMonthOpen(env, d);
    const reason = str(body.reason, 'lý do', { max: 500 });
    const sch = await school(env, student.school_id);
    const before = new Map<string, { date: string; meal: Meal; deducted: boolean }>((old ? JSON.parse(old.meal_result || '[]') : []).map((m: any) => [m.date + ':' + m.meal, m]));
    const result = leaveMealResult(sch, dates, now()).map((m) => before.get(m.date + ':' + m.meal) ?? m);
    const id = old?.id ?? newId();
    const stmts: D1PreparedStatement[] = old ? [
      env.DB.prepare('DELETE FROM meal_cancels WHERE leave_id = ?').bind(id),
      env.DB.prepare("DELETE FROM attendance WHERE student_id = ? AND source = 'leave' AND lesson_id IN (SELECT id FROM lessons WHERE date BETWEEN ? AND ?)").bind(student.id, old.date_from, old.date_to),
      env.DB.prepare('UPDATE student_leaves SET date_from = ?, date_to = ?, reason = ?, meal_result = ? WHERE id = ?').bind(dateFrom, dateTo, reason, JSON.stringify(result), id),
    ] : [
      env.DB.prepare('INSERT INTO student_leaves (id, student_id, date_from, date_to, reason, created_by, created_at, meal_result) VALUES (?,?,?,?,?,?,?,?)')
        .bind(id, student.id, dateFrom, dateTo, reason, me.id, now(), JSON.stringify(result)),
    ];
    // Huỷ suất của những bữa được trừ.
    for (const m of result) if (m.deducted) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO meal_cancels (student_id, date, meal, leave_id) VALUES (?,?,?,?)').bind(student.id, m.date, m.meal, id));
    // Đánh dấu "vắng có phép" cho các buổi học trong những ngày nghỉ (không ghi đè điểm danh giáo viên đã làm).
    const classIds = (await env.DB.prepare('SELECT class_id FROM class_students WHERE student_id = ?').bind(student.id).all<{ class_id: string }>()).results.map((x) => x.class_id);
    for (const d of dates) await ensureLessons(env, classIds, d);
    if (classIds.length) {
      const lessons = await env.DB.prepare(`SELECT id FROM lessons WHERE class_id IN (${classIds.map(() => '?').join(',')}) AND date BETWEEN ? AND ?`).bind(...classIds, dateFrom, dateTo).all<{ id: string }>();
      for (const l of lessons.results) stmts.push(env.DB.prepare(
        "INSERT INTO attendance (lesson_id, student_id, status, note, source, marked_by, marked_at) VALUES (?,?,'excused',?,'leave',?,?) ON CONFLICT (lesson_id, student_id) DO NOTHING",
      ).bind(l.id, student.id, 'Đơn nghỉ: ' + reason, me.id, now()));
    }
    stmts.push(auditStmt(env, me, old ? 'update' : 'create', 'leave', id, { before: old, after: { studentId: student.id, dateFrom, dateTo, reason, meals: result }, schoolId: student.school_id }));
    // Báo giáo viên, cố vấn, bếp; báo phụ huynh kết quả bữa có được trừ hay không.
    const teachers = classIds.length ? (await env.DB.prepare(
      `SELECT teacher_id AS id FROM classes WHERE id IN (${classIds.map(() => '?').join(',')}) AND teacher_id IS NOT NULL
       UNION SELECT teacher_id FROM schedules WHERE class_id IN (${classIds.map(() => '?').join(',')}) AND teacher_id IS NOT NULL`,
    ).bind(...classIds, ...classIds).all<{ id: string }>()).results.map((x) => x.id) : [];
    const kitchen = await usersWithRole(env, ['kitchen'], student.school_id);
    const range = dateFrom === dateTo ? fmt(dateFrom) : `${fmt(dateFrom)}–${fmt(dateTo)}`;
    const late = (await lockedMeals(env, student.school_id, dates)).length > 0;
    stmts.push(...notifyStmts(env, [...teachers, student.advisor_id, ...kitchen], `${student.name} ${old ? 'đổi đơn nghỉ thành' : 'nghỉ'} ${range}: ${reason}${late ? ' (gửi sau khi bếp đã chốt suất)' : ''}.`, `#/student/${student.id}`));
    const deducted = result.filter((m) => m.deducted).map((m) => `${MEAL_LABEL[m.meal]} ${fmt(m.date)}`);
    const kept = result.filter((m) => !m.deducted).map((m) => `${MEAL_LABEL[m.meal]} ${fmt(m.date)}`);
    stmts.push(...notifyStmts(env, await parentsOf(env, student.id),
      `${old ? 'Đã sửa' : 'Đã nhận'} đơn nghỉ của ${student.name} (${range}). ` + (deducted.length ? `Được trừ: ${deducted.join(', ')}. ` : '') + (kept.length ? `Không được trừ (báo chưa đủ ${sch.meal_notice_hours} giờ): ${kept.join(', ')}.` : ''),
      `#/student/${student.id}`));
    await env.DB.batch(stmts);
    return { id, meals: result };
}

export function registerFamily(r: Router) {
  // ---------- Đơn nghỉ ----------
  r.post('/api/students/:id/leaves', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden('Chỉ phụ huynh hoặc quản lý trường gửi đơn nghỉ.');
    return writeLeave(env, me, student, body);
  });

  // Sửa đơn trước ngày nghỉ: đổi ngày, lý do.
  r.patch('/api/leaves/:id', async ({ env, me, params, body }) => {
    const l = await env.DB.prepare('SELECT * FROM student_leaves WHERE id = ?').bind(params.id).first<any>();
    if (!l) throw notFound();
    const { student, access } = await studentAccess(env, me, l.student_id);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden();
    if (l.cancelled) throw bad('Đơn đã huỷ.');
    if (l.date_from <= vnDate()) throw bad('Đơn đã bắt đầu, không sửa được. Liên hệ nhà trường.');
    for (const d of new Set([...dateRange(l.date_from, l.date_to)].map((d) => d.slice(0, 7) + '-01'))) await assertMonthOpen(env, d);
    return writeLeave(env, me, student, body, l);
  });

  r.get('/api/students/:id/leaves', async ({ env, me, params }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const rows = await env.DB.prepare('SELECT l.*, u.name AS creator FROM student_leaves l JOIN users u ON u.id = l.created_by WHERE l.student_id = ? ORDER BY l.date_from DESC LIMIT 100').bind(student.id).all();
    return { leaves: rows.results };
  });

  // Huỷ đơn trước ngày nghỉ: bỏ "vắng có phép" do đơn ghi và trả lại suất.
  r.delete('/api/leaves/:id', async ({ env, me, params }) => {
    const l = await env.DB.prepare('SELECT * FROM student_leaves WHERE id = ?').bind(params.id).first<any>();
    if (!l) throw notFound();
    const { student, access } = await studentAccess(env, me, l.student_id);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden();
    if (l.cancelled) throw bad('Đơn đã huỷ.');
    if (l.date_from <= vnDate()) throw bad('Đơn đã bắt đầu, không huỷ được. Liên hệ nhà trường.');
    await env.DB.batch([
      env.DB.prepare('UPDATE student_leaves SET cancelled = 1 WHERE id = ?').bind(l.id),
      env.DB.prepare('DELETE FROM meal_cancels WHERE leave_id = ?').bind(l.id),
      env.DB.prepare("DELETE FROM attendance WHERE student_id = ? AND source = 'leave' AND lesson_id IN (SELECT id FROM lessons WHERE date BETWEEN ? AND ?)").bind(l.student_id, l.date_from, l.date_to),
      auditStmt(env, me, 'cancel', 'leave', l.id, { before: l, schoolId: student.school_id }),
    ]);
    return { ok: true };
  });

  // Đơn nghỉ trong ngày ở trường (giáo viên, bếp, quản lý).
  r.get('/api/leaves', async ({ env, me, url }) => {
    const date = url.searchParams.get('date') ?? vnDate();
    if (!isDate(date)) throw bad('Ngày không hợp lệ.');
    const [where, args] = scopeSql('s.school_id', schoolsFor(me, [...R.orgView, 'kitchen', 'boarding', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor']));
    const rows = await env.DB.prepare(
      `SELECT l.*, s.name AS student_name, s.code, s.school_id FROM student_leaves l JOIN students s ON s.id = l.student_id
       WHERE l.cancelled = 0 AND ? BETWEEN l.date_from AND l.date_to AND ${where} ORDER BY s.name`,
    ).bind(date, ...args).all();
    return { leaves: rows.results };
  });

  // ---------- Ở lại qua đêm ----------
  r.post('/api/students/:id/overnight', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden('Chỉ phụ huynh hoặc quản lý trường đăng ký ở lại.');
    if (student.residency !== 'boarding') throw bad('Chỉ học viên nội trú đăng ký ở lại Thứ Bảy, Chủ nhật. Học viên bán trú đăng ký ăn tối.');
    const date = body.date;
    if (!isDate(date) || date < vnDate()) throw bad('Ngày không hợp lệ.');
    if (weekday(date) < 6) throw bad('Chỉ đăng ký ở lại cho Thứ Bảy và Chủ nhật.');
    await assertMonthOpen(env, date);
    const sch = await school(env, student.school_id);
    const late = now() > vnToMs(date, sch.overnight_cutoff);
    const existing = await env.DB.prepare('SELECT id, status FROM overnight_requests WHERE student_id = ? AND date = ?').bind(student.id, date).first<{ id: string; status: string }>();
    if (existing && existing.status !== 'cancelled' && existing.status !== 'rejected') throw bad(`${dayLabel(date)} đã đăng ký rồi.`);
    const id = existing?.id ?? newId();
    const note = str(body.note, 'ghi chú', { max: 300, optional: true }) || null;
    // Không cần duyệt: đăng ký là được nhận ngay, có luôn bữa tối và bữa sáng hôm sau. Quản lý nội trú được báo để biết.
    const boarding = await usersWithRole(env, ['boarding'], student.school_id);
    const stmts = [
      existing
        ? env.DB.prepare("UPDATE overnight_requests SET status = 'approved', note = ?, requested_by = ?, requested_at = ?, late = ?, decided_by = ?, decided_at = ?, decision_note = NULL WHERE id = ?").bind(note, me.id, now(), late ? 1 : 0, me.id, now(), id)
        : env.DB.prepare("INSERT INTO overnight_requests (id, student_id, date, note, status, requested_by, requested_at, decided_by, decided_at, late) VALUES (?,?,?,?,'approved',?,?,?,?,?)").bind(id, student.id, date, note, me.id, now(), me.id, now(), late ? 1 : 0),
      auditStmt(env, me, 'request', 'overnight', id, { after: { studentId: student.id, date, late }, schoolId: student.school_id }),
      ...notifyStmts(env, boarding, `${student.name} đăng ký ở lại ${dayLabel(date)}${late ? ` (sau giờ chốt ${sch.overnight_cutoff})` : ''}.`, '#/boarding?date=' + date),
    ];
    if ((await lockedMeals(env, student.school_id, [date, addDays(date, 1)])).length) {
      stmts.push(...notifyStmts(env, await usersWithRole(env, ['kitchen'], student.school_id), `Sau giờ chốt: thêm ${student.name} ở lại ${dayLabel(date)} (bữa tối, bữa sáng hôm sau).`, '#/kitchen'));
    }
    await env.DB.batch(stmts);
    return { id, late };
  });

  r.get('/api/students/:id/overnight', async ({ env, me, params }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const rows = await env.DB.prepare('SELECT * FROM overnight_requests WHERE student_id = ? ORDER BY date DESC LIMIT 60').bind(student.id).all();
    return { requests: rows.results };
  });

  // Danh sách ở lại từng đêm cho trường và bếp; `from` thì trả mọi đăng ký từ ngày đó trở đi (ban giám đốc xem tổng).
  r.get('/api/overnight', async ({ env, me, url }) => {
    const from = url.searchParams.get('from');
    const date = from ?? url.searchParams.get('date') ?? vnDate();
    const schoolId = url.searchParams.get('schoolId');
    if (!isDate(date)) throw bad('Ngày không hợp lệ.');
    const [where, args] = scopeSql('s.school_id', schoolsFor(me, [...R.boarding, 'kitchen', 'branch_director', 'vice_director', 'ceo']));
    const rows = await env.DB.prepare(
      `SELECT o.*, s.name AS student_name, s.code, s.school_id, u.name AS requester, cu.name AS checked_in_name,
        (SELECT MIN(c.name) FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE cs.student_id = s.id) AS class_name
       FROM overnight_requests o JOIN students s ON s.id = o.student_id JOIN users u ON u.id = o.requested_by LEFT JOIN users cu ON cu.id = o.checked_in_by
       WHERE o.date ${from ? '>=' : '='} ? AND o.status != 'cancelled' AND ${where} ${schoolId ? 'AND s.school_id = ?' : ''} ORDER BY ${from ? 'o.date, s.name LIMIT 500' : 'o.status, s.name'}`,
    ).bind(date, ...args, ...(schoolId ? [schoolId] : [])).all();
    return { date, requests: rows.results };
  });

  // Quản lý nội trú duyệt: nhận / từ chối (có lý do). Duyệt thì tự thêm suất tối và sáng.
  r.post('/api/overnight/:id/decide', async ({ env, me, params, body }) => {
    const o = await env.DB.prepare('SELECT o.*, s.school_id, s.name AS student_name FROM overnight_requests o JOIN students s ON s.id = o.student_id WHERE o.id = ?').bind(params.id).first<any>();
    if (!o) throw notFound();
    if (!inScope(schoolsFor(me, R.boarding), o.school_id)) throw forbidden('Chỉ quản lý nội trú của trường xác nhận.');
    if (o.status !== 'pending') throw bad('Đăng ký này đã được xử lý.');
    await assertMonthOpen(env, o.date);
    const approve = !!body.approve;
    const note = approve ? (str(body.note, 'ghi chú', { max: 300, optional: true }) || null) : str(body.note, 'lý do từ chối', { max: 300 });
    const stmts = [
      env.DB.prepare('UPDATE overnight_requests SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?').bind(approve ? 'approved' : 'rejected', me.id, now(), note, o.id),
      auditStmt(env, me, approve ? 'approve' : 'reject', 'overnight', o.id, { after: { note }, schoolId: o.school_id }),
      ...notifyStmts(env, await parentsOf(env, o.student_id), approve
        ? `Nhà trường đã nhận ${o.student_name} ở lại ${dayLabel(o.date)}; đã thêm bữa tối và bữa sáng hôm sau.`
        : `Nhà trường không nhận ${o.student_name} ở lại ${dayLabel(o.date)}: ${note}`, `#/student/${o.student_id}`),
    ];
    if (approve) {
      const locks = await lockedMeals(env, o.school_id, [o.date, addDays(o.date, 1)]);
      if (locks.length) stmts.push(...notifyStmts(env, await usersWithRole(env, ['kitchen'], o.school_id), `Sau giờ chốt: thêm ${o.student_name} ở lại ${dayLabel(o.date)} (bữa tối, bữa sáng hôm sau).`, '#/kitchen'));
    }
    await env.DB.batch(stmts);
    return { ok: true };
  });

  // Phụ huynh huỷ trước giờ chốt.
  r.delete('/api/overnight/:id', async ({ env, me, params }) => {
    const o = await env.DB.prepare('SELECT * FROM overnight_requests WHERE id = ?').bind(params.id).first<any>();
    if (!o) throw notFound();
    const { student, access } = await studentAccess(env, me, o.student_id);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden();
    const sch = await school(env, student.school_id);
    if (now() > vnToMs(o.date, sch.overnight_cutoff) && !access.has('manage')) throw bad(`Đã qua giờ chốt ${sch.overnight_cutoff}, liên hệ nhà trường để huỷ.`);
    await env.DB.batch([
      env.DB.prepare("UPDATE overnight_requests SET status = 'cancelled' WHERE id = ?").bind(o.id),
      auditStmt(env, me, 'cancel', 'overnight', o.id, { before: o, schoolId: student.school_id }),
    ]);
    return { ok: true };
  });

  // Sửa đăng ký ở lại: đổi ghi chú, hoặc đổi sang Thứ Bảy / Chủ nhật khác (vẫn được nhận ngay).
  r.patch('/api/overnight/:id', async ({ env, me, params, body }) => {
    const o = await env.DB.prepare('SELECT * FROM overnight_requests WHERE id = ?').bind(params.id).first<any>();
    if (!o) throw notFound();
    const { student, access } = await studentAccess(env, me, o.student_id);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden();
    if (o.status !== 'pending' && o.status !== 'approved') throw bad('Đăng ký này đã huỷ hoặc bị từ chối, hãy đăng ký lại.');
    if (o.checked_in_at) throw bad('Học viên đã vào nội trú, không sửa được.');
    const manage = access.has('manage');
    const sch = await school(env, student.school_id);
    if (now() > vnToMs(o.date, sch.overnight_cutoff) && !manage) throw bad(`Đã qua giờ chốt ${sch.overnight_cutoff}, liên hệ nhà trường để sửa.`);
    const date = body.date ?? o.date;
    const note = str(body.note, 'ghi chú', { max: 300, optional: true }) || null;
    const moved = date !== o.date;
    const stmts: D1PreparedStatement[] = [];
    let late = !!o.late;
    if (moved) {
      if (!isDate(date) || date < vnDate()) throw bad('Ngày không hợp lệ.');
      if (weekday(date) < 6) throw bad('Chỉ đăng ký ở lại cho Thứ Bảy và Chủ nhật.');
      await assertMonthOpen(env, o.date);
      await assertMonthOpen(env, date);
      late = now() > vnToMs(date, sch.overnight_cutoff);
      const other = await env.DB.prepare('SELECT id, status FROM overnight_requests WHERE student_id = ? AND date = ?').bind(student.id, date).first<{ id: string; status: string }>();
      if (other && other.status !== 'cancelled' && other.status !== 'rejected') throw bad(`${dayLabel(date)} đã đăng ký rồi.`);
      if (other) stmts.push(env.DB.prepare('DELETE FROM overnight_requests WHERE id = ?').bind(other.id));
      stmts.push(
        env.DB.prepare("UPDATE overnight_requests SET date = ?, note = ?, status = 'approved', requested_by = ?, requested_at = ?, late = ?, decided_by = ?, decided_at = ?, decision_note = NULL WHERE id = ?").bind(date, note, me.id, now(), late ? 1 : 0, me.id, now(), o.id),
        ...notifyStmts(env, await usersWithRole(env, ['boarding'], student.school_id), `${student.name} đổi ngày ở lại từ ${dayLabel(o.date)} sang ${dayLabel(date)}${late ? ` (sau giờ chốt ${sch.overnight_cutoff})` : ''}.`, '#/boarding?date=' + date),
      );
    } else {
      stmts.push(env.DB.prepare('UPDATE overnight_requests SET note = ? WHERE id = ?').bind(note, o.id));
    }
    stmts.push(auditStmt(env, me, 'update', 'overnight', o.id, { before: o, after: { date, note }, schoolId: student.school_id }));
    await env.DB.batch(stmts);
    return { id: o.id, late };
  });

  // ---------- Đăng ký ăn tối (học viên bán trú) ----------
  // Không cần duyệt: gửi trước giờ chốt bữa tối là có suất. Sau giờ chốt chỉ quản lý trường thêm được.
  r.post('/api/students/:id/dinner', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden('Chỉ phụ huynh hoặc quản lý trường đăng ký ăn tối.');
    if (student.residency !== 'day') throw bad('Đăng ký ăn tối dành cho học viên bán trú.');
    const date = body.date;
    if (!isDate(date) || date < vnDate()) throw bad('Ngày không hợp lệ.');
    await assertMonthOpen(env, date);
    const sch = await school(env, student.school_id);
    const cutoff = cutoffs(sch).dinner;
    const late = now() > vnToMs(date, cutoff);
    if (late && !access.has('manage')) throw bad(`Đã qua giờ chốt bữa tối ${cutoff} của ${dayLabel(date)}. Liên hệ nhà trường.`);
    const existing = await env.DB.prepare('SELECT id, status FROM dinner_requests WHERE student_id = ? AND date = ?').bind(student.id, date).first<{ id: string; status: string }>();
    if (existing?.status === 'active') throw bad(`${dayLabel(date)} đã đăng ký ăn tối rồi.`);
    const id = existing?.id ?? newId();
    const note = str(body.note, 'ghi chú', { max: 300, optional: true }) || null;
    const stmts = [
      existing
        ? env.DB.prepare("UPDATE dinner_requests SET status = 'active', note = ?, requested_by = ?, requested_at = ?, late = ? WHERE id = ?").bind(note, me.id, now(), late ? 1 : 0, id)
        : env.DB.prepare('INSERT INTO dinner_requests (id, student_id, date, note, requested_by, requested_at, late) VALUES (?,?,?,?,?,?,?)').bind(id, student.id, date, note, me.id, now(), late ? 1 : 0),
      auditStmt(env, me, 'request', 'dinner', id, { after: { studentId: student.id, date, late }, schoolId: student.school_id }),
    ];
    // Bếp đã chốt số suất rồi thì báo để nấu thêm.
    if ((await lockedMeals(env, student.school_id, [date])).some((l) => l.meal === 'dinner')) {
      stmts.push(...notifyStmts(env, await usersWithRole(env, ['kitchen'], student.school_id), `Sau khi chốt suất: thêm ${student.name} ăn tối ${dayLabel(date)}.`, '#/kitchen'));
    }
    await env.DB.batch(stmts);
    return { id, late };
  });

  r.get('/api/students/:id/dinner', async ({ env, me, params }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const rows = await env.DB.prepare('SELECT * FROM dinner_requests WHERE student_id = ? ORDER BY date DESC LIMIT 60').bind(student.id).all();
    return { requests: rows.results };
  });

  // Sửa đăng ký ăn tối: đổi ngày, ghi chú. Cả ngày cũ và ngày mới đều phải còn trước giờ chốt (trừ quản lý trường).
  r.patch('/api/dinner/:id', async ({ env, me, params, body }) => {
    const d = await env.DB.prepare('SELECT * FROM dinner_requests WHERE id = ?').bind(params.id).first<any>();
    if (!d) throw notFound();
    const { student, access } = await studentAccess(env, me, d.student_id);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden();
    if (d.status !== 'active') throw bad('Đăng ký này đã huỷ.');
    const manage = access.has('manage');
    const cutoff = cutoffs(await school(env, student.school_id)).dinner;
    if (now() > vnToMs(d.date, cutoff) && !manage) throw bad(`Đã qua giờ chốt bữa tối ${cutoff}, liên hệ nhà trường để sửa.`);
    const date = body.date ?? d.date;
    const note = str(body.note, 'ghi chú', { max: 300, optional: true }) || null;
    const stmts: D1PreparedStatement[] = [];
    let late = !!d.late;
    if (date !== d.date) {
      if (!isDate(date) || date < vnDate()) throw bad('Ngày không hợp lệ.');
      await assertMonthOpen(env, d.date);
      await assertMonthOpen(env, date);
      late = now() > vnToMs(date, cutoff);
      if (late && !manage) throw bad(`Đã qua giờ chốt bữa tối ${cutoff} của ${dayLabel(date)}. Liên hệ nhà trường.`);
      const other = await env.DB.prepare('SELECT id, status FROM dinner_requests WHERE student_id = ? AND date = ?').bind(student.id, date).first<{ id: string; status: string }>();
      if (other?.status === 'active') throw bad(`${dayLabel(date)} đã đăng ký ăn tối rồi.`);
      if (other) stmts.push(env.DB.prepare('DELETE FROM dinner_requests WHERE id = ?').bind(other.id));
      const locked = new Set((await lockedMeals(env, student.school_id, [d.date, date])).filter((l) => l.meal === 'dinner').map((l) => l.date));
      if (locked.size) stmts.push(...notifyStmts(env, await usersWithRole(env, ['kitchen'], student.school_id), `Sau khi chốt suất: ${student.name} đổi bữa tối từ ${dayLabel(d.date)} sang ${dayLabel(date)}.`, '#/kitchen'));
    }
    stmts.push(
      env.DB.prepare('UPDATE dinner_requests SET date = ?, note = ?, late = ? WHERE id = ?').bind(date, note, late ? 1 : 0, d.id),
      auditStmt(env, me, 'update', 'dinner', d.id, { before: d, after: { date, note }, schoolId: student.school_id }),
    );
    await env.DB.batch(stmts);
    return { id: d.id, late };
  });

  // Phụ huynh huỷ trước giờ chốt bữa tối.
  r.delete('/api/dinner/:id', async ({ env, me, params }) => {
    const d = await env.DB.prepare('SELECT * FROM dinner_requests WHERE id = ?').bind(params.id).first<any>();
    if (!d) throw notFound();
    const { student, access } = await studentAccess(env, me, d.student_id);
    if (!access.has('guardian') && !access.has('manage')) throw forbidden();
    if (d.status !== 'active') throw bad('Đăng ký này đã huỷ.');
    const cutoff = cutoffs(await school(env, student.school_id)).dinner;
    if (now() > vnToMs(d.date, cutoff) && !access.has('manage')) throw bad(`Đã qua giờ chốt bữa tối ${cutoff}, liên hệ nhà trường để huỷ.`);
    await env.DB.batch([
      env.DB.prepare("UPDATE dinner_requests SET status = 'cancelled' WHERE id = ?").bind(d.id),
      auditStmt(env, me, 'cancel', 'dinner', d.id, { before: d, schoolId: student.school_id }),
    ]);
    return { ok: true };
  });

  // Điểm danh buổi tối của quản lý nội trú; báo phụ huynh con đã vào nội trú.
  r.post('/api/overnight/:id/checkin', async ({ env, me, params }) => {
    const o = await env.DB.prepare('SELECT o.*, s.school_id, s.name AS student_name FROM overnight_requests o JOIN students s ON s.id = o.student_id WHERE o.id = ?').bind(params.id).first<any>();
    if (!o) throw notFound();
    if (!inScope(schoolsFor(me, R.boarding), o.school_id)) throw forbidden('Chỉ quản lý nội trú của trường điểm danh buổi tối.');
    if (o.status !== 'approved') throw bad('Chỉ điểm danh học viên đã được nhận ở lại.');
    if (o.checked_in_at) return { ok: true };
    await env.DB.batch([
      env.DB.prepare('UPDATE overnight_requests SET checked_in_at = ?, checked_in_by = ? WHERE id = ?').bind(now(), me.id, o.id),
      auditStmt(env, me, 'checkin', 'overnight', o.id, { schoolId: o.school_id }),
      ...notifyStmts(env, await parentsOf(env, o.student_id), `${o.student_name} đã vào nội trú lúc ${vnTime()} tối ${fmt(o.date)}.`, `#/student/${o.student_id}`),
    ]);
    return { ok: true };
  });
}
