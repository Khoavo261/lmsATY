// Ai được xem / làm gì với một học viên, một lớp, một buổi học.
import { forbidden, notFound, type Env } from './lib';
import { R, hasRole, inScope, schoolsFor, type Me } from './perm';

export interface StudentRow { id: string; school_id: string; code: string; name: string; dob: string | null; gender: string | null; user_id: string | null; advisor_id: string | null; status: string; note: string | null; residency: 'day' | 'boarding' }

/** Các lớp người này dạy (chủ nhiệm hoặc dạy một buổi trong lịch). */
export async function taughtClassIds(env: Env, me: Me) {
  if (!hasRole(me, R.teaching)) return [];
  const schools = schoolsFor(me, R.teaching);
  const rows = await env.DB.prepare(
    `SELECT c.id, c.school_id FROM classes c WHERE c.teacher_id = ?1
     UNION SELECT c.id, c.school_id FROM schedules s JOIN classes c ON c.id = s.class_id WHERE s.teacher_id = ?1`,
  ).bind(me.id).all<{ id: string; school_id: string }>();
  return rows.results.filter((c) => inScope(schools, c.school_id)).map((c) => c.id);
}

export type StudentAccess = 'manage' | 'view' | 'teach' | 'advise' | 'guardian' | 'self' | 'school';

/** Quyền với một học viên. Ném 403 nếu không có quyền nào. */
export async function studentAccess(env: Env, me: Me, studentId: string): Promise<{ student: StudentRow; access: Set<StudentAccess> }> {
  const student = await env.DB.prepare('SELECT * FROM students WHERE id = ?').bind(studentId).first<StudentRow>();
  if (!student) throw notFound('Không có học viên này.');
  const access = new Set<StudentAccess>();
  if (inScope(schoolsFor(me, R.schoolAdmin), student.school_id)) access.add('manage');
  if (inScope(schoolsFor(me, R.orgView), student.school_id)) access.add('view');
  if (inScope(schoolsFor(me, ['boarding', 'kitchen']), student.school_id)) access.add('school');
  if (student.advisor_id === me.id && inScope(schoolsFor(me, ['advisor']), student.school_id)) access.add('advise');
  if (student.user_id === me.id) access.add('self');
  if (hasRole(me, ['parent'])) {
    const g = await env.DB.prepare('SELECT 1 FROM guardians WHERE parent_id = ? AND student_id = ?').bind(me.id, studentId).first();
    if (g) access.add('guardian');
  }
  if (hasRole(me, R.teaching)) {
    const classes = await taughtClassIds(env, me);
    if (classes.length) {
      const hit = await env.DB.prepare(`SELECT 1 FROM class_students WHERE student_id = ? AND class_id IN (${classes.map(() => '?').join(',')})`).bind(studentId, ...classes).first();
      if (hit) access.add('teach');
    }
  }
  if (!access.size) throw forbidden('Bạn không được xem học viên này.');
  return { student, access };
}

export interface ClassRow { id: string; school_id: string; name: string; teacher_id: string | null }
export async function classAccess(env: Env, me: Me, classId: string) {
  const cls = await env.DB.prepare('SELECT * FROM classes WHERE id = ?').bind(classId).first<ClassRow>();
  if (!cls) throw notFound('Không có lớp này.');
  const manage = inScope(schoolsFor(me, R.schoolAdmin), cls.school_id);
  const view = manage || inScope(schoolsFor(me, [...R.orgView, 'boarding', 'kitchen']), cls.school_id);
  const teach = (await taughtClassIds(env, me)).includes(classId);
  if (!view && !teach) throw forbidden('Bạn không được xem lớp này.');
  return { cls, manage, teach };
}

/** Phụ huynh / học viên: các học viên người này được xem với tư cách gia đình. */
export async function familyStudentIds(env: Env, me: Me) {
  const rows = await env.DB.prepare('SELECT student_id AS id FROM guardians WHERE parent_id = ? UNION SELECT id FROM students WHERE user_id = ?').bind(me.id, me.id).all<{ id: string }>();
  return rows.results.map((r) => r.id);
}
