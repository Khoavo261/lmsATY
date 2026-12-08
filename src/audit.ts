// Nhật ký thao tác, thông báo, khoá sổ tháng.
import { locked, newId, now, type Env } from './lib';
import type { Me } from './perm';

/** Ghi ai, lúc nào, sửa gì (trước / sau), từ IP nào. Trả câu lệnh để gộp vào batch cùng thao tác chính. */
export function auditStmt(env: Env, me: Me | null, action: string, entity: string, entityId: string | null, opts: {
  before?: unknown; after?: unknown; schoolId?: string | null; branchId?: string | null; ip?: string;
} = {}) {
  const branchId = opts.branchId ?? (opts.schoolId && me ? me.org.schools.find((s) => s.id === opts.schoolId)?.branch_id : null) ?? null;
  return env.DB.prepare('INSERT INTO audit_log (id, at, user_id, action, entity, entity_id, branch_id, school_id, before, after, ip) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .bind(newId(), now(), me?.id ?? null, action, entity, entityId, branchId, opts.schoolId ?? null,
      opts.before === undefined ? null : JSON.stringify(opts.before), opts.after === undefined ? null : JSON.stringify(opts.after), opts.ip ?? me?.ip ?? null);
}

export function notifyStmts(env: Env, userIds: Iterable<string | null | undefined>, body: string, link: string | null = null) {
  const seen = new Set<string>();
  const out: D1PreparedStatement[] = [];
  for (const id of userIds) {
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(env.DB.prepare('INSERT INTO notifications (id, user_id, body, link, created_at) VALUES (?,?,?,?,?)').bind(newId(), id, body, link, now()));
  }
  return out;
}

/** Người giữ vai trò ở một trường (kể cả người có phạm vi chi nhánh / toàn hệ thống nếu muốn). */
export async function usersWithRole(env: Env, roles: string[], schoolId: string, { includeWider = false } = {}) {
  const school = await env.DB.prepare('SELECT branch_id FROM schools WHERE id = ?').bind(schoolId).first<{ branch_id: string }>();
  const marks = roles.map(() => '?').join(',');
  const rows = await env.DB.prepare(
    `SELECT DISTINCT r.user_id FROM user_roles r JOIN users u ON u.id = r.user_id WHERE u.active = 1 AND r.role IN (${marks})
     AND ((r.scope_type = 'school' AND r.scope_id = ?)${includeWider ? " OR (r.scope_type = 'branch' AND r.scope_id = ?) OR r.scope_type = 'all'" : ''})`,
  ).bind(...roles, schoolId, ...(includeWider ? [school?.branch_id ?? ''] : [])).all<{ user_id: string }>();
  return rows.results.map((r) => r.user_id);
}

export async function parentsOf(env: Env, studentId: string) {
  const rows = await env.DB.prepare('SELECT parent_id FROM guardians WHERE student_id = ?').bind(studentId).all<{ parent_id: string }>();
  return rows.results.map((r) => r.parent_id);
}

/** Sau khi khoá sổ tháng không sửa được thu chi, công, điểm danh, suất ăn của tháng đó. */
export async function assertMonthOpen(env: Env, date: string) {
  const month = date.slice(0, 7);
  const row = await env.DB.prepare('SELECT month FROM month_locks WHERE month = ?').bind(month).first();
  if (row) throw locked(`Tháng ${month.slice(5)}/${month.slice(0, 4)} đã khoá sổ, không sửa được nữa.`);
}
