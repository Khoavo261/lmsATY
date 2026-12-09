// Học viên, phụ huynh, lớp, lịch học lặp (chặn trùng phòng / giờ / giáo viên), buổi học.
import { classAccess, familyStudentIds, studentAccess, taughtClassIds } from '../access';
import { auditStmt } from '../audit';
import {
  HttpError, addDays, bad, forbidden, hashPassword, isDate, isTime, minutes, newId, notFound, now, oneOf, randomToken, str, vnDate, weekday, type Env,
} from '../lib';
import { R, canGrant, hasRole, requireSchool, schoolsFor, scopeSql, type Me } from '../perm';
import type { Router } from '../router';

async function nextStudentCode(env: Env) {
  const year = vnDate().slice(2, 4);
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM students WHERE code LIKE ?").bind(`HV${year}%`).first<{ n: number }>();
  for (let n = (row?.n ?? 0) + 1; ; n++) {
    const code = `HV${year}${String(n).padStart(4, '0')}`;
    if (!(await env.DB.prepare('SELECT 1 FROM students WHERE code = ?').bind(code).first())) return code;
  }
}

/** Sinh buổi học của ngày từ lịch lặp (chỉ thêm buổi chưa có). */
export async function ensureLessons(env: Env, classIds: string[], date: string) {
  if (!classIds.length) return;
  const wd = weekday(date);
  const marks = classIds.map(() => '?').join(',');
  const sch = await env.DB.prepare(
    `SELECT s.*, c.teacher_id AS class_teacher FROM schedules s JOIN classes c ON c.id = s.class_id
     WHERE s.class_id IN (${marks}) AND s.weekday = ? AND s.valid_from <= ? AND (s.valid_to IS NULL OR s.valid_to >= ?)`,
  ).bind(...classIds, wd, date, date).all<any>();
  if (!sch.results.length) return;
  await env.DB.batch(sch.results.map((s) => env.DB.prepare(
    'INSERT OR IGNORE INTO lessons (id, class_id, schedule_id, date, start_time, end_time, room_id, teacher_id) VALUES (?,?,?,?,?,?,?,?)',
  ).bind(newId(), s.class_id, s.id, date, s.start_time, s.end_time, s.room_id, s.teacher_id ?? s.class_teacher)));
}

/** Lớp người này xem được ở một trường (hoặc mọi trường trong phạm vi). */
async function visibleClassIds(env: Env, me: Me, schoolId?: string | null) {
  const scope = schoolsFor(me, [...R.orgView, 'boarding', 'kitchen', 'advisor']);
  const [where, args] = scopeSql('school_id', scope);
  const rows = await env.DB.prepare(`SELECT id, school_id FROM classes WHERE ${where}`).bind(...args).all<{ id: string; school_id: string }>();
  const ids = new Set(rows.results.filter((c) => !schoolId || c.school_id === schoolId).map((c) => c.id));
  for (const id of await taughtClassIds(env, me)) ids.add(id);
  return [...ids];
}

export function registerSchool(r: Router) {
  // ---------- Học viên ----------
  r.get('/api/students', async ({ env, me, url }) => {
    const schoolId = url.searchParams.get('schoolId');
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const scope = schoolsFor(me, [...R.orgView, 'boarding', 'kitchen']);
    const [where, args] = scopeSql('s.school_id', scope);
    let rows = (await env.DB.prepare(
      `SELECT s.*, a.name AS advisor_name FROM students s LEFT JOIN users a ON a.id = s.advisor_id WHERE ${where} ${schoolId ? 'AND s.school_id = ?' : ''} ORDER BY s.name LIMIT 2000`,
    ).bind(...args, ...(schoolId ? [schoolId] : [])).all<any>()).results;
    // Giáo viên: học viên các lớp mình dạy. Cố vấn: học viên được phân.
    const extra: any[] = [];
    const taught = await taughtClassIds(env, me);
    if (taught.length) extra.push(...(await env.DB.prepare(`SELECT DISTINCT s.*, NULL AS advisor_name FROM students s JOIN class_students cs ON cs.student_id = s.id WHERE cs.class_id IN (${taught.map(() => '?').join(',')})`).bind(...taught).all()).results);
    if (hasRole(me, ['advisor'])) extra.push(...(await env.DB.prepare('SELECT s.*, NULL AS advisor_name FROM students s WHERE s.advisor_id = ?').bind(me.id).all()).results);
    const family = await familyStudentIds(env, me);
    if (family.length) extra.push(...(await env.DB.prepare(`SELECT s.*, NULL AS advisor_name FROM students s WHERE s.id IN (${family.map(() => '?').join(',')})`).bind(...family).all()).results);
    const seen = new Set(rows.map((s) => s.id));
    for (const s of extra) if (!seen.has(s.id) && (!schoolId || s.school_id === schoolId)) { rows.push(s); seen.add(s.id); }
    if (q) rows = rows.filter((s) => s.name.toLowerCase().includes(q) || s.code.toLowerCase().includes(q));
    return { students: rows };
  });

  r.post('/api/students', async ({ env, me, body }) => {
    const schoolId = str(body.schoolId, 'trường', { max: 64 });
    requireSchool(me, R.schoolAdmin, schoolId, 'Chỉ quản lý trường thêm học viên.');
    const id = newId();
    const code = body.code ? str(body.code, 'mã học viên', { max: 30 }) : await nextStudentCode(env);
    if (await env.DB.prepare('SELECT 1 FROM students WHERE code = ?').bind(code).first()) throw bad(`Mã ${code} đã có.`);
    const rec = {
      name: str(body.name, 'họ tên', { max: 120 }),
      dob: body.dob ? (isDate(body.dob) ? body.dob : (() => { throw bad('Ngày sinh không hợp lệ.'); })()) : null,
      gender: body.gender ? oneOf(body.gender, ['male', 'female', 'other'] as const, 'giới tính') : null,
      advisorId: body.advisorId || null,
      note: str(body.note, 'ghi chú', { max: 1000, optional: true }) || null,
      enrolledAt: body.enrolledAt && isDate(body.enrolledAt) ? body.enrolledAt : vnDate(),
      residency: body.residency ? oneOf(body.residency, ['day', 'boarding'] as const, 'hình thức') : 'day',
    };
    const stmts = [
      env.DB.prepare('INSERT INTO students (id, school_id, code, name, dob, gender, advisor_id, enrolled_at, note, residency, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, schoolId, code, rec.name, rec.dob, rec.gender, rec.advisorId, rec.enrolledAt, rec.note, rec.residency, now()),
      auditStmt(env, me, 'create', 'student', id, { after: { code, ...rec }, schoolId }),
    ];
    if (body.classId) {
      const cls = await env.DB.prepare('SELECT school_id FROM classes WHERE id = ?').bind(body.classId).first<{ school_id: string }>();
      if (!cls || cls.school_id !== schoolId) throw bad('Lớp không thuộc trường này.');
      stmts.push(env.DB.prepare('INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES (?,?)').bind(body.classId, id));
    }
    await env.DB.batch(stmts);
    return { id, code };
  });

  // Nhập từ Excel: dán bảng (cột cách nhau tab) hoặc CSV. Cột: Họ tên, Ngày sinh (YYYY-MM-DD hoặc DD/MM/YYYY), Giới tính, Lớp, Mã.
  r.post('/api/students/import', async ({ env, me, body }) => {
    const schoolId = str(body.schoolId, 'trường', { max: 64 });
    requireSchool(me, R.schoolAdmin, schoolId, 'Chỉ quản lý trường nhập học viên.');
    const text = str(body.text, 'dữ liệu', { max: 500_000 });
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const split = (l: string) => (l.includes('\t') ? l.split('\t') : l.split(/,(?=(?:[^"]*"[^"]*")*[^"]*$)/)).map((c) => c.replace(/^"|"$/g, '').trim());
    if (lines.length && /h[oọ].*t[eê]n|name/i.test(lines[0]!)) lines.shift();   // bỏ dòng tiêu đề
    if (lines.length > 2000) throw bad('Tối đa 2000 học viên một lần.');
    const classes = (await env.DB.prepare('SELECT id, name FROM classes WHERE school_id = ?').bind(schoolId).all<{ id: string; name: string }>()).results;
    const errors: string[] = [];
    const stmts: D1PreparedStatement[] = [];
    let created = 0;
    const year = vnDate().slice(2, 4);
    let counter = ((await env.DB.prepare('SELECT COUNT(*) AS n FROM students WHERE code LIKE ?').bind(`HV${year}%`).first<{ n: number }>())?.n ?? 0);
    const used = new Set((await env.DB.prepare('SELECT code FROM students').all<{ code: string }>()).results.map((x) => x.code));
    lines.forEach((line, i) => {
      const [name, dobRaw, genderRaw, className, codeRaw] = split(line);
      if (!name) { errors.push(`Dòng ${i + 1}: thiếu họ tên.`); return; }
      let dob: string | null = null;
      if (dobRaw) {
        const m = dobRaw.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/);
        dob = m ? `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : dobRaw;
        if (!isDate(dob)) { errors.push(`Dòng ${i + 1}: ngày sinh "${dobRaw}" không đọc được.`); return; }
      }
      const g = (genderRaw ?? '').toLowerCase();
      const gender = /^(nam|male|m)$/.test(g) ? 'male' : /^(n[uữ]|female|f)$/.test(g) ? 'female' : null;
      let code = codeRaw || '';
      if (code && used.has(code)) { errors.push(`Dòng ${i + 1}: mã ${code} đã có.`); return; }
      if (!code) { do { counter += 1; code = `HV${year}${String(counter).padStart(4, '0')}`; } while (used.has(code)); }
      used.add(code);
      const id = newId();
      stmts.push(env.DB.prepare('INSERT INTO students (id, school_id, code, name, dob, gender, enrolled_at, created_at) VALUES (?,?,?,?,?,?,?,?)').bind(id, schoolId, code, name, dob, gender, vnDate(), now()));
      if (className) {
        const cls = classes.find((c) => c.name.toLowerCase() === className.toLowerCase());
        if (cls) stmts.push(env.DB.prepare('INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES (?,?)').bind(cls.id, id));
        else errors.push(`Dòng ${i + 1}: không có lớp "${className}", đã thêm học viên nhưng chưa xếp lớp.`);
      }
      created += 1;
    });
    stmts.push(auditStmt(env, me, 'import', 'student', null, { after: { created }, schoolId }));
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
    return { created, errors };
  });

  r.get('/api/students/:id', async ({ env, me, params }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    const [classes, guardians, advisor] = await env.DB.batch([
      env.DB.prepare('SELECT c.id, c.name FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE cs.student_id = ?').bind(student.id),
      env.DB.prepare('SELECT u.id, u.name, u.phone, u.email, g.relation FROM guardians g JOIN users u ON u.id = g.parent_id WHERE g.student_id = ?').bind(student.id),
      env.DB.prepare('SELECT id, name, phone FROM users WHERE id = ?').bind(student.advisor_id ?? ''),
    ]);
    const family = access.has('guardian') || access.has('self');
    return {
      student, access: [...access], classes: classes!.results, advisor: advisor!.results[0] ?? null,
      // Phụ huynh không thấy thông tin liên hệ của phụ huynh khác.
      guardians: family && !access.has('manage') ? guardians!.results.filter((g: any) => g.id === me.id) : guardians!.results,
    };
  });

  r.patch('/api/students/:id', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    if (!access.has('manage')) throw forbidden('Chỉ quản lý trường sửa hồ sơ học viên.');
    const next: any = { ...student };
    if (body.name !== undefined) next.name = str(body.name, 'họ tên', { max: 120 });
    if (body.dob !== undefined) { if (body.dob && !isDate(body.dob)) throw bad('Ngày sinh không hợp lệ.'); next.dob = body.dob || null; }
    if (body.gender !== undefined) next.gender = body.gender ? oneOf(body.gender, ['male', 'female', 'other'] as const, 'giới tính') : null;
    if (body.note !== undefined) next.note = str(body.note, 'ghi chú', { max: 1000, optional: true }) || null;
    if (body.status !== undefined) next.status = oneOf(body.status, ['active', 'paused', 'left'] as const, 'trạng thái');
    if (body.residency !== undefined) next.residency = oneOf(body.residency, ['day', 'boarding'] as const, 'hình thức');
    if (body.advisorId !== undefined) {
      if (body.advisorId) {
        const adv = await env.DB.prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role = 'advisor' AND scope_id = ?").bind(body.advisorId, student.school_id).first();
        if (!adv) throw bad('Người này không phải cố vấn của trường.');
      }
      next.advisor_id = body.advisorId || null;
    }
    await env.DB.batch([
      env.DB.prepare('UPDATE students SET name=?, dob=?, gender=?, note=?, status=?, advisor_id=?, residency=? WHERE id=?').bind(next.name, next.dob, next.gender, next.note, next.status, next.advisor_id, next.residency, student.id),
      auditStmt(env, me, 'update', 'student', student.id, { before: student, after: next, schoolId: student.school_id }),
    ]);
    return { ok: true };
  });

  // Gắn phụ huynh: tài khoản có sẵn (email) hoặc tạo mới. Một phụ huynh gắn với một hoặc nhiều học viên.
  r.post('/api/students/:id/guardians', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    if (!access.has('manage') || !canGrant(me, 'parent', 'school', student.school_id)) throw forbidden('Bạn không được thêm phụ huynh cho học viên này.');
    const email = str(body.email, 'email phụ huynh', { max: 200 }).toLowerCase();
    const relation = str(body.relation, 'quan hệ', { max: 40, optional: true }) || null;
    let parent = await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first<{ id: string }>();
    let tempPassword: string | null = null;
    const stmts: D1PreparedStatement[] = [];
    if (!parent) {
      parent = { id: newId() };
      tempPassword = randomToken(6);
      stmts.push(env.DB.prepare('INSERT INTO users (id, email, name, phone, password_hash, created_by, created_at) VALUES (?,?,?,?,?,?,?)')
        .bind(parent.id, email, str(body.name, 'họ tên phụ huynh', { max: 120 }), str(body.phone, 'số điện thoại', { max: 30, optional: true }) || null, await hashPassword(tempPassword), me.id, now()));
    }
    stmts.push(
      env.DB.prepare("INSERT OR IGNORE INTO user_roles (id, user_id, role, scope_type, scope_id) VALUES (?,?, 'parent', 'school', ?)").bind(newId(), parent.id, student.school_id),
      env.DB.prepare('INSERT OR IGNORE INTO guardians (parent_id, student_id, relation) VALUES (?,?,?)').bind(parent.id, student.id, relation),
      auditStmt(env, me, 'link_guardian', 'student', student.id, { after: { parent: parent.id, email, relation }, schoolId: student.school_id }),
    );
    await env.DB.batch(stmts);
    return { parentId: parent.id, tempPassword };
  });

  // Tài khoản cổng học viên.
  r.post('/api/students/:id/portal', async ({ env, me, params, body }) => {
    const { student, access } = await studentAccess(env, me, params.id!);
    if (!access.has('manage') || !canGrant(me, 'student', 'school', student.school_id)) throw forbidden();
    if (student.user_id) throw bad('Học viên đã có tài khoản.');
    const email = str(body.email, 'email', { max: 200 }).toLowerCase();
    if (await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) throw bad('Email này đã có tài khoản.');
    const id = newId();
    const tempPassword = randomToken(6);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, email, name, password_hash, created_by, created_at) VALUES (?,?,?,?,?,?)').bind(id, email, student.name, await hashPassword(tempPassword), me.id, now()),
      env.DB.prepare("INSERT INTO user_roles (id, user_id, role, scope_type, scope_id) VALUES (?,?, 'student', 'school', ?)").bind(newId(), id, student.school_id),
      env.DB.prepare('UPDATE students SET user_id = ? WHERE id = ?').bind(id, student.id),
      auditStmt(env, me, 'create_portal', 'student', student.id, { after: { email }, schoolId: student.school_id }),
    ]);
    return { userId: id, tempPassword };
  });

  // ---------- Lớp, lịch ----------
  r.get('/api/classes', async ({ env, me, url }) => {
    const ids = await visibleClassIds(env, me, url.searchParams.get('schoolId'));
    if (!ids.length) return { classes: [] };
    const rows = await env.DB.prepare(
      `SELECT c.*, u.name AS teacher_name, (SELECT COUNT(*) FROM class_students cs WHERE cs.class_id = c.id) AS size
       FROM classes c LEFT JOIN users u ON u.id = c.teacher_id WHERE c.id IN (${ids.map(() => '?').join(',')}) ORDER BY c.name`,
    ).bind(...ids).all();
    return { classes: rows.results };
  });

  r.post('/api/classes', async ({ env, me, body }) => {
    const schoolId = str(body.schoolId, 'trường', { max: 64 });
    requireSchool(me, R.schoolAdmin, schoolId, 'Chỉ Hiệu trưởng / Phó HT xếp lớp.');
    const teacherId = body.teacherId || null;
    if (teacherId) await assertTeacher(env, teacherId, schoolId);
    const id = newId();
    const name = str(body.name, 'tên lớp', { max: 80 });
    await env.DB.batch([
      env.DB.prepare('INSERT INTO classes (id, school_id, name, teacher_id, created_at) VALUES (?,?,?,?,?)').bind(id, schoolId, name, teacherId, now()),
      auditStmt(env, me, 'create', 'class', id, { after: { name, teacherId }, schoolId }),
    ]);
    return { id };
  });

  r.get('/api/classes/:id', async ({ env, me, params }) => {
    const { cls, manage, teach } = await classAccess(env, me, params.id!);
    const [students, schedules] = await env.DB.batch([
      env.DB.prepare('SELECT s.id, s.code, s.name, s.status FROM class_students cs JOIN students s ON s.id = cs.student_id WHERE cs.class_id = ? ORDER BY s.name').bind(cls.id),
      env.DB.prepare('SELECT s.*, r.name AS room_name, u.name AS teacher_name FROM schedules s LEFT JOIN rooms r ON r.id = s.room_id LEFT JOIN users u ON u.id = s.teacher_id WHERE s.class_id = ? ORDER BY s.weekday, s.start_time').bind(cls.id),
    ]);
    return { class: cls, manage, teach, students: students!.results, schedules: schedules!.results };
  });

  r.patch('/api/classes/:id', async ({ env, me, params, body }) => {
    const { cls, manage } = await classAccess(env, me, params.id!);
    if (!manage) throw forbidden('Chỉ Hiệu trưởng / Phó HT sửa lớp.');
    const next = { ...cls };
    if (body.name !== undefined) next.name = str(body.name, 'tên lớp', { max: 80 });
    if (body.teacherId !== undefined) { if (body.teacherId) await assertTeacher(env, body.teacherId, cls.school_id); next.teacher_id = body.teacherId || null; }
    await env.DB.batch([
      env.DB.prepare('UPDATE classes SET name = ?, teacher_id = ? WHERE id = ?').bind(next.name, next.teacher_id, cls.id),
      auditStmt(env, me, 'update', 'class', cls.id, { before: cls, after: next, schoolId: cls.school_id }),
    ]);
    return { ok: true };
  });

  r.post('/api/classes/:id/students', async ({ env, me, params, body }) => {
    const { cls, manage } = await classAccess(env, me, params.id!);
    if (!manage) throw forbidden('Chỉ Hiệu trưởng / Phó HT xếp lớp.');
    const ids: string[] = Array.isArray(body.studentIds) ? body.studentIds : [];
    if (!ids.length) throw bad('Chọn học viên.');
    const rows = await env.DB.prepare(`SELECT id, school_id FROM students WHERE id IN (${ids.map(() => '?').join(',')})`).bind(...ids).all<{ id: string; school_id: string }>();
    if (rows.results.length !== ids.length || rows.results.some((s) => s.school_id !== cls.school_id)) throw bad('Có học viên không thuộc trường của lớp.');
    await env.DB.batch([
      ...ids.map((sid) => env.DB.prepare('INSERT OR IGNORE INTO class_students (class_id, student_id) VALUES (?,?)').bind(cls.id, sid)),
      auditStmt(env, me, 'enroll', 'class', cls.id, { after: { studentIds: ids }, schoolId: cls.school_id }),
    ]);
    return { ok: true };
  });

  r.delete('/api/classes/:id/students/:sid', async ({ env, me, params }) => {
    const { cls, manage } = await classAccess(env, me, params.id!);
    if (!manage) throw forbidden('Chỉ Hiệu trưởng / Phó HT xếp lớp.');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM class_students WHERE class_id = ? AND student_id = ?').bind(cls.id, params.sid),
      auditStmt(env, me, 'unenroll', 'class', cls.id, { before: { studentId: params.sid }, schoolId: cls.school_id }),
    ]);
    return { ok: true };
  });

  // Lịch lặp: chặn trùng phòng / giờ và trùng giáo viên.
  r.post('/api/classes/:id/schedules', async ({ env, me, params, body }) => {
    const { cls, manage } = await classAccess(env, me, params.id!);
    if (!manage) throw forbidden('Chỉ Hiệu trưởng / Phó HT xếp lịch.');
    const wd = Number(body.weekday);
    if (!Number.isInteger(wd) || wd < 1 || wd > 7) throw bad('Thứ không hợp lệ.');
    if (!isTime(body.startTime) || !isTime(body.endTime) || minutes(body.startTime) >= minutes(body.endTime)) throw bad('Giờ học không hợp lệ.');
    const validFrom = body.validFrom && isDate(body.validFrom) ? body.validFrom : vnDate();
    const validTo = body.validTo ? (isDate(body.validTo) ? body.validTo : (() => { throw bad('Ngày kết thúc không hợp lệ.'); })()) : null;
    const roomId = body.roomId || null;
    if (roomId && !(await env.DB.prepare('SELECT 1 FROM rooms WHERE id = ? AND school_id = ?').bind(roomId, cls.school_id).first())) throw bad('Phòng không thuộc trường này.');
    const teacherId = body.teacherId || cls.teacher_id || null;
    if (teacherId) await assertTeacher(env, teacherId, cls.school_id);
    const clashes = await env.DB.prepare(
      `SELECT s.*, c.name AS class_name, r.name AS room_name FROM schedules s JOIN classes c ON c.id = s.class_id LEFT JOIN rooms r ON r.id = s.room_id
       WHERE s.weekday = ? AND s.start_time < ? AND s.end_time > ?
         AND s.valid_from <= ? AND (s.valid_to IS NULL OR s.valid_to >= ?)
         AND ((? IS NOT NULL AND s.room_id = ?) OR (? IS NOT NULL AND IFNULL(s.teacher_id, c.teacher_id) = ?) OR s.class_id = ?)`,
    ).bind(wd, body.endTime, body.startTime, validTo ?? '9999-12-31', validFrom, roomId, roomId, teacherId, teacherId, cls.id).first<any>();
    if (clashes) {
      const what = clashes.class_id === cls.id ? 'lớp này đã có buổi' : roomId && clashes.room_id === roomId ? `phòng ${clashes.room_name} đã có lớp ${clashes.class_name}` : `giáo viên đã dạy lớp ${clashes.class_name}`;
      throw new HttpError(409, `Trùng lịch: ${what} ${clashes.start_time}–${clashes.end_time} cùng thứ.`, 'clash');
    }
    const id = newId();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO schedules (id, class_id, weekday, start_time, end_time, room_id, teacher_id, valid_from, valid_to) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(id, cls.id, wd, body.startTime, body.endTime, roomId, body.teacherId || null, validFrom, validTo),
      auditStmt(env, me, 'create', 'schedule', id, { after: { classId: cls.id, wd, start: body.startTime, end: body.endTime, roomId, teacherId }, schoolId: cls.school_id }),
    ]);
    return { id };
  });

  // Bỏ một lịch: giữ các buổi đã qua (đã điểm danh), chỉ dừng từ hôm nay.
  r.delete('/api/schedules/:id', async ({ env, me, params }) => {
    const s = await env.DB.prepare('SELECT * FROM schedules WHERE id = ?').bind(params.id).first<any>();
    if (!s) throw notFound();
    const { cls, manage } = await classAccess(env, me, s.class_id);
    if (!manage) throw forbidden();
    const today = vnDate();
    await env.DB.batch([
      s.valid_from >= today
        ? env.DB.prepare('DELETE FROM schedules WHERE id = ? AND NOT EXISTS (SELECT 1 FROM lessons WHERE schedule_id = ?)').bind(s.id, s.id)
        : env.DB.prepare('UPDATE schedules SET valid_to = ? WHERE id = ?').bind(addDays(today, -1), s.id),
      env.DB.prepare('DELETE FROM lessons WHERE schedule_id = ? AND date >= ? AND NOT EXISTS (SELECT 1 FROM attendance a WHERE a.lesson_id = lessons.id) AND NOT EXISTS (SELECT 1 FROM lesson_reports lr WHERE lr.lesson_id = lessons.id)').bind(s.id, today),
      auditStmt(env, me, 'end', 'schedule', s.id, { before: s, schoolId: cls.school_id }),
    ]);
    return { ok: true };
  });

  // ---------- Buổi học trong ngày ----------
  r.get('/api/lessons', async ({ env, me, url }) => {
    const date = url.searchParams.get('date') ?? vnDate();
    if (!isDate(date)) throw bad('Ngày không hợp lệ.');
    const classId = url.searchParams.get('classId');
    const mine = url.searchParams.get('mine') === '1';
    let ids = classId ? [(await classAccess(env, me, classId)).cls.id] : await visibleClassIds(env, me, url.searchParams.get('schoolId'));
    if (mine) ids = (await taughtClassIds(env, me)).filter((id) => ids.includes(id));
    await ensureLessons(env, ids, date);
    if (!ids.length) return { date, lessons: [] };
    const rows = await env.DB.prepare(
      `SELECT l.*, c.name AS class_name, c.school_id, r.name AS room_name, u.name AS teacher_name,
        (SELECT COUNT(*) FROM class_students cs WHERE cs.class_id = l.class_id) AS size,
        (SELECT COUNT(*) FROM attendance a WHERE a.lesson_id = l.id) AS marked,
        (SELECT COUNT(*) FROM attendance a WHERE a.lesson_id = l.id AND a.status IN ('present','late')) AS present
       FROM lessons l JOIN classes c ON c.id = l.class_id LEFT JOIN rooms r ON r.id = l.room_id LEFT JOIN users u ON u.id = l.teacher_id
       WHERE l.date = ? AND l.class_id IN (${ids.map(() => '?').join(',')}) ORDER BY l.start_time, c.name`,
    ).bind(date, ...ids).all<any>();
    return { date, lessons: mine ? rows.results.filter((l) => l.teacher_id === me.id || !l.teacher_id) : rows.results };
  });

  // Lịch học của một học viên trong tuần (phụ huynh, học viên, giáo viên, cố vấn).
  r.get('/api/students/:id/timetable', async ({ env, me, params, url }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const from = url.searchParams.get('from') ?? vnDate();
    if (!isDate(from)) throw bad('Ngày không hợp lệ.');
    const classIds = (await env.DB.prepare('SELECT class_id FROM class_students WHERE student_id = ?').bind(student.id).all<{ class_id: string }>()).results.map((x) => x.class_id);
    const days = [...Array(7)].map((_, i) => addDays(from, i));
    for (const d of days) await ensureLessons(env, classIds, d);
    if (!classIds.length) return { lessons: [] };
    const rows = await env.DB.prepare(
      `SELECT l.id, l.date, l.start_time, l.end_time, c.name AS class_name, r.name AS room_name, u.name AS teacher_name, a.status, a.note
       FROM lessons l JOIN classes c ON c.id = l.class_id LEFT JOIN rooms r ON r.id = l.room_id LEFT JOIN users u ON u.id = l.teacher_id
       LEFT JOIN attendance a ON a.lesson_id = l.id AND a.student_id = ?
       WHERE l.class_id IN (${classIds.map(() => '?').join(',')}) AND l.date BETWEEN ? AND ? ORDER BY l.date, l.start_time`,
    ).bind(student.id, ...classIds, from, days[6]).all();
    return { lessons: rows.results };
  });
}

async function assertTeacher(env: Env, userId: string, schoolId: string) {
  const row = await env.DB.prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role IN ('homeroom_teacher','teacher','contract_teacher','talent_teacher') AND scope_id = ?").bind(userId, schoolId).first();
  if (!row) throw bad('Người này không phải giáo viên của trường.');
}

export { visibleClassIds };
