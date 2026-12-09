// Điểm danh buổi học; khoá sau 24 giờ, sửa phải xin duyệt; giờ dạy; cố vấn; nhận xét của giáo viên.
import { classAccess, studentAccess } from '../access';
import { assertMonthOpen, auditStmt, notifyStmts, parentsOf, usersWithRole } from '../audit';
import { bad, csv, forbidden, isDate, isMonth, minutes, newId, notFound, now, oneOf, str, vnDate, vnMonth, vnToMs, type Env } from '../lib';
import { R, hasRole, inScope, requireAny, schoolsFor, scopeSql, type Me } from '../perm';
import type { Router } from '../router';

export const STATUS = ['present', 'excused', 'absent', 'late'] as const;
export const STATUS_LABEL: Record<string, string> = { present: 'có mặt', excused: 'vắng có phép', absent: 'vắng không phép', late: 'đi muộn' };
const LOCK_MS = 24 * 3600_000;
/** Vắng không phép bao nhiêu buổi liên tiếp thì báo cố vấn và phụ huynh. */
export const ABSENCE_STREAK = 2;

async function lessonCtx(env: Env, me: Me, lessonId: string) {
  const lesson = await env.DB.prepare('SELECT l.*, c.school_id, c.name AS class_name FROM lessons l JOIN classes c ON c.id = l.class_id WHERE l.id = ?').bind(lessonId).first<any>();
  if (!lesson) throw notFound('Không có buổi học này.');
  const { manage, teach } = await classAccess(env, me, lesson.class_id);
  const approver = inScope(schoolsFor(me, R.attendanceApprove), lesson.school_id);
  const canMark = (teach && (lesson.teacher_id === me.id || !lesson.teacher_id)) || approver || (manage && hasRole(me, ['principal', 'vice_principal']));
  const lockedAt = vnToMs(lesson.date, lesson.end_time) + LOCK_MS;
  return { lesson, canMark, approver, locked: now() > lockedAt, lockedAt };
}

/** Số buổi vắng không phép liên tiếp gần nhất của học viên (tính tới hôm nay). */
export async function absenceStreak(env: Env, studentId: string) {
  const rows = await env.DB.prepare(
    `SELECT a.status FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = ? ORDER BY l.date DESC, l.start_time DESC LIMIT 10`,
  ).bind(studentId).all<{ status: string }>();
  let n = 0;
  for (const r of rows.results) { if (r.status !== 'absent') break; n++; }
  return n;
}

export function registerAttendance(r: Router) {
  r.get('/api/lessons/:id/attendance', async ({ env, me, params }) => {
    const { lesson, canMark, approver, locked, lockedAt } = await lessonCtx(env, me, params.id!);
    const [students, edits] = await env.DB.batch([
      env.DB.prepare(
        `SELECT s.id, s.code, s.name, a.status, a.note, a.source, a.marked_at,
          (SELECT sl.id FROM student_leaves sl WHERE sl.student_id = s.id AND sl.cancelled = 0 AND ? BETWEEN sl.date_from AND sl.date_to LIMIT 1) AS leave_id,
          (SELECT o.status FROM overnight_requests o WHERE o.student_id = s.id AND o.date = ? AND o.status = 'approved') AS overnight
         FROM class_students cs JOIN students s ON s.id = cs.student_id LEFT JOIN attendance a ON a.lesson_id = ? AND a.student_id = s.id
         WHERE cs.class_id = ? AND s.status = 'active' ORDER BY s.name`,
      ).bind(lesson.date, lesson.date, lesson.id, lesson.class_id),
      env.DB.prepare("SELECT e.*, u.name AS requester FROM attendance_edits e JOIN users u ON u.id = e.requested_by WHERE e.lesson_id = ? ORDER BY e.requested_at DESC").bind(lesson.id),
    ]);
    return { lesson, canMark, approver, locked, lockedAt, students: students!.results, edits: edits!.results };
  });

  r.post('/api/lessons/:id/attendance', async ({ env, me, params, body }) => {
    const { lesson, canMark, locked } = await lessonCtx(env, me, params.id!);
    if (!canMark) throw forbidden('Chỉ giáo viên dạy buổi này (hoặc Hiệu trưởng / Phó HT) điểm danh.');
    if (lesson.date > vnDate()) throw bad('Chưa đến ngày học, chưa điểm danh được.');
    await assertMonthOpen(env, lesson.date);
    const marks: { studentId: string; status: string; note?: string }[] = Array.isArray(body.marks) ? body.marks : [];
    if (!marks.length) throw bad('Chưa có ai được điểm danh.');
    const enrolled = new Set((await env.DB.prepare('SELECT student_id FROM class_students WHERE class_id = ?').bind(lesson.class_id).all<{ student_id: string }>()).results.map((x) => x.student_id));
    const existing = new Map((await env.DB.prepare('SELECT student_id, status, note FROM attendance WHERE lesson_id = ?').bind(lesson.id).all<any>()).results.map((a) => [a.student_id, a]));
    const stmts: D1PreparedStatement[] = [];
    const absent: string[] = [];
    for (const m of marks) {
      if (!enrolled.has(m.studentId)) throw bad('Có học viên không thuộc lớp này.');
      const status = oneOf(m.status, STATUS, 'trạng thái');
      const note = m.note ? str(m.note, 'ghi chú', { max: 300 }) : null;
      const prev = existing.get(m.studentId);
      if (prev && prev.status === status && (prev.note ?? null) === note) continue;
      // Quá 24 giờ: không sửa trực tiếp, phải gửi yêu cầu.
      if (locked && prev) throw bad('Điểm danh đã khoá (quá 24 giờ). Gửi yêu cầu sửa để Hiệu trưởng / Phó HT duyệt.');
      stmts.push(env.DB.prepare(
        `INSERT INTO attendance (lesson_id, student_id, status, note, source, marked_by, marked_at) VALUES (?,?,?,?,'teacher',?,?)
         ON CONFLICT (lesson_id, student_id) DO UPDATE SET status = excluded.status, note = excluded.note, source = 'teacher', marked_by = excluded.marked_by, marked_at = excluded.marked_at`,
      ).bind(lesson.id, m.studentId, status, note, me.id, now()));
      stmts.push(auditStmt(env, me, prev ? 'update' : 'mark', 'attendance', `${lesson.id}:${m.studentId}`, { before: prev ?? undefined, after: { status, note }, schoolId: lesson.school_id }));
      if (status === 'absent' && prev?.status !== 'absent') absent.push(m.studentId);
    }
    if (stmts.length) await env.DB.batch(stmts);
    // Báo phụ huynh khi con vắng; vắng liên tiếp thì báo cả cố vấn.
    const notes: D1PreparedStatement[] = [];
    for (const sid of absent) {
      const s = await env.DB.prepare('SELECT name, advisor_id FROM students WHERE id = ?').bind(sid).first<{ name: string; advisor_id: string | null }>();
      const parents = await parentsOf(env, sid);
      notes.push(...notifyStmts(env, parents, `${s?.name} vắng buổi ${lesson.class_name} ${lesson.start_time} ngày ${lesson.date} (không phép).`, `#/student/${sid}`));
      const streak = await absenceStreak(env, sid);
      if (streak >= ABSENCE_STREAK) notes.push(...notifyStmts(env, [s?.advisor_id, ...parents], `${s?.name} đã vắng không phép ${streak} buổi liên tiếp. Cố vấn cần liên hệ phụ huynh.`, `#/student/${sid}`));
    }
    if (notes.length) await env.DB.batch(notes);
    return { ok: true, saved: stmts.length / 2 };
  });

  // ---------- Yêu cầu sửa điểm danh ----------
  r.post('/api/attendance/edits', async ({ env, me, body }) => {
    const { lesson, canMark } = await lessonCtx(env, me, str(body.lessonId, 'buổi học', { max: 64 }));
    if (!canMark) throw forbidden();
    const studentId = str(body.studentId, 'học viên', { max: 64 });
    const newStatus = oneOf(body.newStatus, STATUS, 'trạng thái');
    const reason = str(body.reason, 'lý do', { max: 500 });
    await assertMonthOpen(env, lesson.date);
    const id = newId();
    const approvers = await usersWithRole(env, ['principal', 'vice_principal'], lesson.school_id);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO attendance_edits (id, lesson_id, student_id, new_status, reason, requested_by, requested_at) VALUES (?,?,?,?,?,?,?)').bind(id, lesson.id, studentId, newStatus, reason, me.id, now()),
      auditStmt(env, me, 'request_edit', 'attendance', `${lesson.id}:${studentId}`, { after: { newStatus, reason }, schoolId: lesson.school_id }),
      ...notifyStmts(env, approvers, `${me.name} xin sửa điểm danh lớp ${lesson.class_name} ngày ${lesson.date}: ${reason}`, '#/approvals'),
    ]);
    return { id };
  });

  r.get('/api/attendance/edits', async ({ env, me, url }) => {
    const status = url.searchParams.get('status') ?? 'pending';
    const [where, args] = scopeSql('c.school_id', schoolsFor(me, R.attendanceApprove));
    const rows = await env.DB.prepare(
      `SELECT e.*, l.date, l.start_time, c.name AS class_name, c.school_id, s.name AS student_name, u.name AS requester, a.status AS old_status
       FROM attendance_edits e JOIN lessons l ON l.id = e.lesson_id JOIN classes c ON c.id = l.class_id JOIN students s ON s.id = e.student_id
       JOIN users u ON u.id = e.requested_by LEFT JOIN attendance a ON a.lesson_id = e.lesson_id AND a.student_id = e.student_id
       WHERE e.status = ? AND (${where} OR e.requested_by = ?) ORDER BY e.requested_at DESC LIMIT 200`,
    ).bind(status, ...args, me.id).all();
    return { edits: rows.results };
  });

  r.post('/api/attendance/edits/:id/decide', async ({ env, me, params, body }) => {
    const e = await env.DB.prepare('SELECT e.*, l.date, c.school_id, c.name AS class_name FROM attendance_edits e JOIN lessons l ON l.id = e.lesson_id JOIN classes c ON c.id = l.class_id WHERE e.id = ?').bind(params.id).first<any>();
    if (!e) throw notFound();
    if (!inScope(schoolsFor(me, R.attendanceApprove), e.school_id)) throw forbidden('Chỉ Hiệu trưởng / Phó HT của trường duyệt sửa điểm danh.');
    if (e.status !== 'pending') throw bad('Yêu cầu này đã được xử lý.');
    if (e.requested_by === me.id) throw bad('Không tự duyệt yêu cầu của mình.');
    await assertMonthOpen(env, e.date);
    const approve = !!body.approve;
    const note = str(body.note, 'ghi chú', { max: 300, optional: true }) || null;
    const prev = await env.DB.prepare('SELECT status, note FROM attendance WHERE lesson_id = ? AND student_id = ?').bind(e.lesson_id, e.student_id).first();
    const stmts = [
      env.DB.prepare('UPDATE attendance_edits SET status = ?, decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?').bind(approve ? 'approved' : 'rejected', me.id, now(), note, e.id),
      auditStmt(env, me, approve ? 'approve_edit' : 'reject_edit', 'attendance', `${e.lesson_id}:${e.student_id}`, { before: prev ?? undefined, after: approve ? { status: e.new_status } : undefined, schoolId: e.school_id }),
      ...notifyStmts(env, [e.requested_by], `Yêu cầu sửa điểm danh lớp ${e.class_name} ngày ${e.date} đã ${approve ? 'được duyệt' : 'bị từ chối'}${note ? ': ' + note : ''}.`),
    ];
    if (approve) stmts.push(env.DB.prepare(
      `INSERT INTO attendance (lesson_id, student_id, status, source, marked_by, marked_at) VALUES (?,?,?,'teacher',?,?)
       ON CONFLICT (lesson_id, student_id) DO UPDATE SET status = excluded.status, marked_by = excluded.marked_by, marked_at = excluded.marked_at`,
    ).bind(e.lesson_id, e.student_id, e.new_status, me.id, now()));
    await env.DB.batch(stmts);
    return { ok: true };
  });

  // ---------- Điểm danh của một học viên ----------
  r.get('/api/students/:id/attendance', async ({ env, me, params, url }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const to = url.searchParams.get('to') ?? vnDate();
    const from = url.searchParams.get('from') ?? to.slice(0, 7) + '-01';
    if (!isDate(from) || !isDate(to)) throw bad('Ngày không hợp lệ.');
    const rows = await env.DB.prepare(
      `SELECT l.date, l.start_time, l.end_time, c.name AS class_name, a.status, a.note, a.source FROM attendance a JOIN lessons l ON l.id = a.lesson_id JOIN classes c ON c.id = l.class_id
       WHERE a.student_id = ? AND l.date BETWEEN ? AND ? ORDER BY l.date DESC, l.start_time DESC`,
    ).bind(student.id, from, to).all<any>();
    const count = (s: string) => rows.results.filter((x) => x.status === s).length;
    return { from, to, records: rows.results, summary: { present: count('present'), late: count('late'), excused: count('excused'), absent: count('absent'), streak: await absenceStreak(env, student.id) } };
  });

  // ---------- Giờ dạy: tính theo buổi đã điểm danh ----------
  r.get('/api/teaching-hours', async ({ env, me, url }) => {
    const month = url.searchParams.get('month') ?? vnMonth();
    if (!isMonth(month)) throw bad('Tháng không hợp lệ.');
    const scope = schoolsFor(me, ['hr', 'principal', 'vice_principal', 'branch_director', 'ceo', 'cfo']);
    const own = scope !== 'all' && !scope.length;
    if (own) requireAny(me, R.teaching, 'Vai trò của bạn không xem giờ dạy.');
    const [where, args] = own ? ['l.teacher_id = ?', [me.id]] : scopeSql('c.school_id', scope);
    const rows = await env.DB.prepare(
      `SELECT l.teacher_id, u.name, c.school_id, l.start_time, l.end_time FROM lessons l JOIN classes c ON c.id = l.class_id JOIN users u ON u.id = l.teacher_id
       WHERE l.date LIKE ? AND EXISTS (SELECT 1 FROM attendance a WHERE a.lesson_id = l.id) AND ${where}`,
    ).bind(month + '-%', ...args).all<any>();
    const by = new Map<string, { teacherId: string; name: string; lessons: number; hours: number }>();
    for (const l of rows.results) {
      const t = by.get(l.teacher_id) ?? { teacherId: l.teacher_id, name: l.name, lessons: 0, hours: 0 };
      t.lessons += 1;
      t.hours += (minutes(l.end_time) - minutes(l.start_time)) / 60;
      by.set(l.teacher_id, t);
    }
    const teachers = [...by.values()].map((t) => ({ ...t, hours: Math.round(t.hours * 100) / 100 })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    if (url.searchParams.get('format') === 'csv') return csv([['Giáo viên', 'Số buổi', 'Số giờ'], ...teachers.map((t) => [t.name, t.lessons, t.hours])], `gio-day-${month}.csv`);
    return { month, teachers };
  });

  // ---------- Cố vấn: học viên được phân ----------
  r.get('/api/advisor/students', async ({ env, me }) => {
    requireAny(me, ['advisor'], 'Chỉ cố vấn xem danh sách này.');
    const since = new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10);
    const rows = await env.DB.prepare(
      `SELECT s.id, s.code, s.name,
        (SELECT COUNT(*) FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id AND l.date >= ?) AS total,
        (SELECT COUNT(*) FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id AND l.date >= ? AND a.status IN ('present','late')) AS present,
        (SELECT COUNT(*) FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = s.id AND l.date >= ? AND a.status = 'absent') AS absent
       FROM students s WHERE s.advisor_id = ? AND s.status = 'active' ORDER BY s.name`,
    ).bind(since, since, since, me.id).all<any>();
    const out = [];
    for (const s of rows.results) out.push({ ...s, streak: await absenceStreak(env, s.id) });
    return { students: out };
  });

  // Liên hệ phụ huynh (cố vấn, giáo viên, quản lý trường): gửi tin vào hộp thông báo của phụ huynh.
  r.post('/api/students/:id/contact', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    if (!['manage', 'teach', 'advise'].some((a) => access.has(a as any))) throw forbidden('Chỉ cố vấn, giáo viên, quản lý trường liên hệ phụ huynh.');
    const message = str(body.message, 'nội dung', { max: 1000 });
    const parents = await parentsOf(env, student.id);
    if (!parents.length) throw bad('Học viên chưa có tài khoản phụ huynh.');
    await env.DB.batch([
      ...notifyStmts(env, parents, `${me.name} (về ${student.name}): ${message}`, `#/student/${student.id}`),
      auditStmt(env, me, 'contact_parent', 'student', student.id, { after: { message }, schoolId: student.school_id }),
    ]);
    return { ok: true, sent: parents.length };
  });

  // ---------- Nhận xét của giáo viên theo tuần / tháng ----------
  r.get('/api/students/:id/comments', async ({ env, me, params }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const rows = await env.DB.prepare('SELECT c.*, u.name AS author FROM comments c JOIN users u ON u.id = c.author_id WHERE c.student_id = ? ORDER BY c.created_at DESC LIMIT 100').bind(student.id).all();
    return { comments: rows.results };
  });
  r.post('/api/students/:id/comments', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    // Giáo viên năng khiếu chỉ điểm danh, không viết nhận xét.
    const teach = access.has('teach') && inScope(schoolsFor(me, R.teachingFull), student.school_id);
    if (!teach && !access.has('manage') && !access.has('advise')) throw forbidden('Chỉ giáo viên (trừ năng khiếu), cố vấn, quản lý trường viết nhận xét.');
    const period = vnMonth(); // nhận xét tính vào tháng viết, người viết không phải nhập kỳ
    const title = str(body.title, 'tiêu đề', { max: 120 });
    const text = str(body.body, 'nhận xét', { max: 4000 });
    const id = newId();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO comments (id, student_id, author_id, period, title, body, created_at) VALUES (?,?,?,?,?,?,?)').bind(id, student.id, me.id, period, title, text, now()),
      ...notifyStmts(env, await parentsOf(env, student.id), `Có nhận xét mới về ${student.name}: ${title}.`, `#/student/${student.id}`),
      auditStmt(env, me, 'create', 'comment', id, { after: { period, title }, schoolId: student.school_id }),
    ]);
    return { id };
  });
}
