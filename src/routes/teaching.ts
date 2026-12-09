// Việc giảng dạy: lịch dạy, chấm điểm, báo bài, thông báo tới phụ huynh.
// Giáo viên chủ nhiệm, cơ hữu, thỉnh giảng làm được các việc này; giáo viên năng khiếu chỉ điểm danh.
import { classAccess, studentAccess, taughtClassIds } from '../access';
import { auditStmt, notifyStmts, parentsOf } from '../audit';
import { addDays, bad, forbidden, isDate, newId, notFound, now, str, vnDate, type Env } from '../lib';
import { R, inScope, requireAny, schoolsFor, type Me } from '../perm';
import type { Router } from '../router';
import { ensureLessons } from './school';

const fmt = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const HEADS = ['principal', 'vice_principal'] as const;

/** Quyền với một lớp: `can` = được chấm điểm, báo bài, gửi thông báo (giáo viên dạy lớp, trừ năng khiếu; hoặc Hiệu trưởng / Phó HT). */
async function classCtx(env: Env, me: Me, classId: string) {
  const { cls, teach } = await classAccess(env, me, classId);
  const head = inScope(schoolsFor(me, HEADS), cls.school_id);
  const can = head || (teach && inScope(schoolsFor(me, R.teachingFull), cls.school_id));
  return { cls, can, head, teach };
}

async function classStudents(env: Env, classId: string) {
  const rows = await env.DB.prepare(
    "SELECT s.id, s.code, s.name FROM class_students cs JOIN students s ON s.id = cs.student_id WHERE cs.class_id = ? AND s.status = 'active' ORDER BY s.name",
  ).bind(classId).all<{ id: string; code: string; name: string }>();
  return rows.results;
}

export function registerTeaching(r: Router) {
  // ---------- Lịch dạy của tôi (7 ngày) ----------
  r.get('/api/teaching/week', async ({ env, me, url }) => {
    requireAny(me, R.teachingFull, 'Chỉ giáo viên xem lịch dạy.');
    const from = url.searchParams.get('from') ?? vnDate();
    if (!isDate(from)) throw bad('Ngày không hợp lệ.');
    const to = addDays(from, 6);
    const ids = await taughtClassIds(env, me);
    for (let d = from; d <= to; d = addDays(d, 1)) await ensureLessons(env, ids, d);
    if (!ids.length) return { from, to, lessons: [] };
    const rows = await env.DB.prepare(
      `SELECT l.id, l.date, l.start_time, l.end_time, l.class_id, c.name AS class_name, c.school_id, r.name AS room_name,
        (SELECT COUNT(*) FROM class_students cs WHERE cs.class_id = l.class_id) AS size,
        (SELECT COUNT(*) FROM attendance a WHERE a.lesson_id = l.id) AS marked,
        lr.content AS report_content, lr.homework AS report_homework
       FROM lessons l JOIN classes c ON c.id = l.class_id LEFT JOIN rooms r ON r.id = l.room_id LEFT JOIN lesson_reports lr ON lr.lesson_id = l.id
       WHERE l.date BETWEEN ? AND ? AND l.class_id IN (${ids.map(() => '?').join(',')}) AND (l.teacher_id = ? OR l.teacher_id IS NULL)
       ORDER BY l.date, l.start_time, c.name`,
    ).bind(from, to, ...ids, me.id).all();
    return { from, to, lessons: rows.results };
  });

  // ---------- Chấm điểm ----------
  r.get('/api/classes/:id/assessments', async ({ env, me, params }) => {
    const { cls, can } = await classCtx(env, me, params.id!);
    const [list, size] = await env.DB.batch([
      env.DB.prepare(
        `SELECT a.*, u.name AS author, (SELECT COUNT(*) FROM scores s WHERE s.assessment_id = a.id) AS scored,
          (SELECT ROUND(AVG(s.score), 2) FROM scores s WHERE s.assessment_id = a.id) AS average
         FROM assessments a JOIN users u ON u.id = a.created_by WHERE a.class_id = ? ORDER BY a.date DESC, a.created_at DESC LIMIT 200`,
      ).bind(cls.id),
      env.DB.prepare("SELECT COUNT(*) AS n FROM class_students cs JOIN students s ON s.id = cs.student_id WHERE cs.class_id = ? AND s.status = 'active'").bind(cls.id),
    ]);
    return { class: { id: cls.id, name: cls.name, school_id: cls.school_id }, canEdit: can, size: (size!.results[0] as any)?.n ?? 0, assessments: list!.results };
  });

  r.post('/api/classes/:id/assessments', async ({ env, me, params, body }) => {
    const { cls, can } = await classCtx(env, me, params.id!);
    if (!can) throw forbidden('Chỉ giáo viên dạy lớp này chấm điểm.');
    const title = str(body.title, 'tên bài', { max: 150 });
    const subject = str(body.subject, 'môn', { max: 80, optional: true }) || null;
    const date = body.date || vnDate();
    if (!isDate(date)) throw bad('Ngày không hợp lệ.');
    const maxScore = body.maxScore === undefined || body.maxScore === '' ? 10 : Number(body.maxScore);
    if (!Number.isFinite(maxScore) || maxScore <= 0 || maxScore > 1000) throw bad('Thang điểm không hợp lệ.');
    const id = newId();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO assessments (id, class_id, title, subject, date, max_score, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, cls.id, title, subject, date, maxScore, me.id, now()),
      auditStmt(env, me, 'create', 'assessment', id, { after: { classId: cls.id, title, subject, date, maxScore }, schoolId: cls.school_id }),
    ]);
    return { id };
  });

  const loadAssessment = async (env: Env, me: Me, id: string) => {
    const a = await env.DB.prepare('SELECT * FROM assessments WHERE id = ?').bind(id).first<any>();
    if (!a) throw notFound('Không có bài chấm điểm này.');
    return { a, ...(await classCtx(env, me, a.class_id)) };
  };

  r.get('/api/assessments/:id', async ({ env, me, params }) => {
    const { a, cls, can } = await loadAssessment(env, me, params.id!);
    const rows = await env.DB.prepare(
      `SELECT s.id, s.code, s.name, sc.score, sc.note FROM class_students cs JOIN students s ON s.id = cs.student_id
       LEFT JOIN scores sc ON sc.student_id = s.id AND sc.assessment_id = ?
       WHERE cs.class_id = ? AND (s.status = 'active' OR sc.score IS NOT NULL) ORDER BY s.name`,
    ).bind(a.id, cls.id).all();
    return { assessment: { ...a, class_name: cls.name }, canEdit: can, students: rows.results };
  });

  // Lưu điểm cả lớp. Điểm để trống = chưa chấm (xoá điểm cũ nếu có). Phụ huynh được báo khi con có điểm mới hoặc điểm đổi.
  r.post('/api/assessments/:id/scores', async ({ env, me, params, body }) => {
    const { a, cls, can } = await loadAssessment(env, me, params.id!);
    if (!can) throw forbidden('Chỉ giáo viên dạy lớp này chấm điểm.');
    if (!Array.isArray(body.scores)) throw bad('Thiếu danh sách điểm.');
    const students = new Map((await classStudents(env, cls.id)).map((s) => [s.id, s]));
    const old = new Map((await env.DB.prepare('SELECT student_id, score FROM scores WHERE assessment_id = ?').bind(a.id).all<{ student_id: string; score: number }>()).results.map((s) => [s.student_id, s.score]));
    const stmts: D1PreparedStatement[] = [];
    let saved = 0;
    for (const row of body.scores as any[]) {
      const s = students.get(row?.studentId);
      if (!s) continue;
      const note = str(row.note, 'ghi chú', { max: 300, optional: true }) || null;
      if (row.score === null || row.score === undefined || row.score === '') {
        if (old.has(s.id)) stmts.push(env.DB.prepare('DELETE FROM scores WHERE assessment_id = ? AND student_id = ?').bind(a.id, s.id));
        continue;
      }
      const score = Number(String(row.score).replace(',', '.'));
      if (!Number.isFinite(score) || score < 0 || score > a.max_score) throw bad(`Điểm của ${s.name} phải từ 0 đến ${a.max_score}.`);
      stmts.push(env.DB.prepare(
        `INSERT INTO scores (assessment_id, student_id, score, note, updated_by, updated_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT (assessment_id, student_id) DO UPDATE SET score = excluded.score, note = excluded.note, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      ).bind(a.id, s.id, score, note, me.id, now()));
      saved += 1;
      if (old.get(s.id) !== score) {
        stmts.push(...notifyStmts(env, await parentsOf(env, s.id), `${s.name} có điểm ${a.title}${a.subject ? ` (${a.subject})` : ''}: ${score}/${a.max_score}.`, `#/student/${s.id}/grades`));
      }
    }
    stmts.push(auditStmt(env, me, 'update', 'assessment', a.id, { after: { scored: saved }, schoolId: cls.school_id }));
    await env.DB.batch(stmts);
    return { ok: true, saved };
  });

  r.delete('/api/assessments/:id', async ({ env, me, params }) => {
    const { a, cls, can } = await loadAssessment(env, me, params.id!);
    if (!can) throw forbidden('Chỉ giáo viên dạy lớp này xoá bài chấm điểm.');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM scores WHERE assessment_id = ?').bind(a.id),
      env.DB.prepare('DELETE FROM assessments WHERE id = ?').bind(a.id),
      auditStmt(env, me, 'delete', 'assessment', a.id, { before: a, schoolId: cls.school_id }),
    ]);
    return { ok: true };
  });

  // Bảng điểm của một học viên (phụ huynh, học viên, giáo viên, quản lý).
  r.get('/api/students/:id/grades', async ({ env, me, params }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const rows = await env.DB.prepare(
      `SELECT a.id, a.title, a.subject, a.date, a.max_score, sc.score, sc.note, c.name AS class_name, u.name AS teacher
       FROM scores sc JOIN assessments a ON a.id = sc.assessment_id JOIN classes c ON c.id = a.class_id JOIN users u ON u.id = a.created_by
       WHERE sc.student_id = ? ORDER BY a.date DESC, a.created_at DESC LIMIT 200`,
    ).bind(student.id).all();
    return { grades: rows.results };
  });

  // ---------- Báo bài ----------
  const lessonCtx = async (env: Env, me: Me, lessonId: string) => {
    const lesson = await env.DB.prepare('SELECT l.*, c.name AS class_name FROM lessons l JOIN classes c ON c.id = l.class_id WHERE l.id = ?').bind(lessonId).first<any>();
    if (!lesson) throw notFound('Không có buổi học này.');
    const ctx = await classCtx(env, me, lesson.class_id);
    // Giáo viên chỉ báo bài buổi mình dạy; Hiệu trưởng / Phó HT sửa được mọi buổi.
    const canEdit = ctx.head || (ctx.can && (lesson.teacher_id === me.id || !lesson.teacher_id));
    return { lesson, cls: ctx.cls, canEdit };
  };

  r.get('/api/lessons/:id/report', async ({ env, me, params }) => {
    const { lesson, canEdit } = await lessonCtx(env, me, params.id!);
    const report = await env.DB.prepare('SELECT lr.*, u.name AS author FROM lesson_reports lr JOIN users u ON u.id = lr.updated_by WHERE lr.lesson_id = ?').bind(lesson.id).first();
    return { lesson, report, canEdit };
  });

  r.post('/api/lessons/:id/report', async ({ env, me, params, body }) => {
    const { lesson, cls, canEdit } = await lessonCtx(env, me, params.id!);
    if (!canEdit) throw forbidden('Chỉ giáo viên dạy buổi này cập nhật báo bài.');
    if (lesson.date > vnDate()) throw bad('Chưa đến buổi học này.');
    const content = str(body.content, 'nội dung đã học', { max: 4000 });
    const homework = str(body.homework, 'dặn dò', { max: 4000, optional: true }) || null;
    const existed = await env.DB.prepare('SELECT 1 FROM lesson_reports WHERE lesson_id = ?').bind(lesson.id).first();
    const stmts: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO lesson_reports (lesson_id, content, homework, updated_by, updated_at) VALUES (?,?,?,?,?)
         ON CONFLICT (lesson_id) DO UPDATE SET content = excluded.content, homework = excluded.homework, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
      ).bind(lesson.id, content, homework, me.id, now()),
      auditStmt(env, me, existed ? 'update' : 'create', 'lesson_report', lesson.id, { after: { content, homework }, schoolId: cls.school_id }),
    ];
    // Báo phụ huynh một lần khi có báo bài (sửa lại thì không báo nữa).
    if (!existed) {
      for (const s of await classStudents(env, cls.id)) {
        stmts.push(...notifyStmts(env, await parentsOf(env, s.id), `Báo bài lớp ${cls.name} ngày ${fmt(lesson.date)}: ${content.slice(0, 120)}${content.length > 120 ? '…' : ''}`, `#/student/${s.id}/diary`));
      }
    }
    await env.DB.batch(stmts);
    return { ok: true };
  });

  // Báo bài và thông báo của giáo viên cho một học viên (phụ huynh xem).
  r.get('/api/students/:id/diary', async ({ env, me, params }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const [reports, notices] = await env.DB.batch([
      env.DB.prepare(
        `SELECT l.id, l.date, l.start_time, l.end_time, c.name AS class_name, lr.content, lr.homework, u.name AS teacher, lr.updated_at
         FROM lesson_reports lr JOIN lessons l ON l.id = lr.lesson_id JOIN classes c ON c.id = l.class_id JOIN users u ON u.id = lr.updated_by
         WHERE l.class_id IN (SELECT class_id FROM class_students WHERE student_id = ?) ORDER BY l.date DESC, l.start_time DESC LIMIT 40`,
      ).bind(student.id),
      env.DB.prepare(
        `SELECT a.id, a.title, a.body, a.created_at, c.name AS class_name, u.name AS teacher
         FROM announcement_students t JOIN announcements a ON a.id = t.announcement_id JOIN classes c ON c.id = a.class_id JOIN users u ON u.id = a.created_by
         WHERE t.student_id = ? ORDER BY a.created_at DESC LIMIT 40`,
      ).bind(student.id),
    ]);
    return { reports: reports!.results, announcements: notices!.results };
  });

  // ---------- Thông báo tới phụ huynh ----------
  r.post('/api/classes/:id/announcements', async ({ env, me, params, body }) => {
    const { cls, can } = await classCtx(env, me, params.id!);
    if (!can) throw forbidden('Chỉ giáo viên dạy lớp này gửi thông báo cho phụ huynh.');
    const title = str(body.title, 'tiêu đề', { max: 150 });
    const text = str(body.body, 'nội dung', { max: 4000 });
    const all = await classStudents(env, cls.id);
    const picked = Array.isArray(body.studentIds) && body.studentIds.length ? all.filter((s) => (body.studentIds as unknown[]).includes(s.id)) : all;
    if (!picked.length) throw bad('Lớp chưa có học viên để gửi.');
    const id = newId();
    const stmts: D1PreparedStatement[] = [
      env.DB.prepare('INSERT INTO announcements (id, class_id, title, body, created_by, created_at) VALUES (?,?,?,?,?,?)').bind(id, cls.id, title, text, me.id, now()),
    ];
    let parents = 0;
    for (const s of picked) {
      stmts.push(env.DB.prepare('INSERT INTO announcement_students (announcement_id, student_id) VALUES (?,?)').bind(id, s.id));
      const to = await parentsOf(env, s.id);
      parents += to.length;
      stmts.push(...notifyStmts(env, to, `${me.name} (lớp ${cls.name}): ${title}`, `#/student/${s.id}/diary`));
    }
    stmts.push(auditStmt(env, me, 'create', 'announcement', id, { after: { classId: cls.id, title, students: picked.length }, schoolId: cls.school_id }));
    await env.DB.batch(stmts);
    return { id, students: picked.length, parents };
  });

  // Thông báo tôi đã gửi.
  r.get('/api/announcements', async ({ env, me }) => {
    requireAny(me, [...R.teachingFull, ...HEADS], 'Vai trò của bạn không gửi thông báo cho phụ huynh.');
    const rows = await env.DB.prepare(
      `SELECT a.*, c.name AS class_name, (SELECT COUNT(*) FROM announcement_students t WHERE t.announcement_id = a.id) AS students
       FROM announcements a JOIN classes c ON c.id = a.class_id WHERE a.created_by = ? ORDER BY a.created_at DESC LIMIT 100`,
    ).bind(me.id).all();
    return { announcements: rows.results };
  });

  // ---------- Đăng ký nghỉ: các đơn nghỉ phép tôi đã gửi (mọi trạng thái) ----------
  r.get('/api/my/staff-requests', async ({ env, me }) => {
    requireAny(me, R.staff);
    const rows = await env.DB.prepare(
      "SELECT r.*, d.name AS decided_name FROM staff_requests r LEFT JOIN users d ON d.id = r.decided_by WHERE r.user_id = ? AND r.kind = 'leave' ORDER BY r.date DESC, r.created_at DESC LIMIT 100",
    ).bind(me.id).all();
    return { requests: rows.results };
  });

  // ---------- Nhận xét: danh sách học viên của lớp kèm nhận xét gần nhất ----------
  r.get('/api/classes/:id/remarks', async ({ env, me, params }) => {
    const { cls, can } = await classCtx(env, me, params.id!);
    const rows = await env.DB.prepare(
      `SELECT s.id, s.code, s.name,
        (SELECT c.body FROM comments c WHERE c.student_id = s.id ORDER BY c.created_at DESC LIMIT 1) AS last_body,
        (SELECT COALESCE(c.title, c.period) FROM comments c WHERE c.student_id = s.id ORDER BY c.created_at DESC LIMIT 1) AS last_period,
        (SELECT COUNT(*) FROM comments c WHERE c.student_id = s.id) AS total
       FROM class_students cs JOIN students s ON s.id = cs.student_id WHERE cs.class_id = ? AND s.status = 'active' ORDER BY s.name`,
    ).bind(cls.id).all();
    return { class: { id: cls.id, name: cls.name }, canWrite: can, students: rows.results };
  });
}
