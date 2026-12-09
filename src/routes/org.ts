// Tổ chức (chi nhánh → trường → phòng học) và tài khoản (cấp trên tạo cho cấp dưới).
import { auditStmt } from '../audit';
import {
  bad, forbidden, hashPassword, isDate, newId, notFound, now, oneOf, randomToken, str, vnDate, type Env,
} from '../lib';
import {
  CAN_GRANT, R, ROLE_LABEL, ROLE_SCOPE, ROLES, branchesFor, canGrant, hasRole, inScope, requireAny, requireSchool, schoolsFor,
  type Me, type Role,
} from '../perm';
import type { Router } from '../router';

/** Người này quản lý được những người dùng nào: người có ít nhất một vai trò trong phạm vi mình được cấp. */
async function manageableUser(env: Env, me: Me, userId: string) {
  if (hasRole(me, ['ceo'])) return true;
  const grants = await env.DB.prepare('SELECT role, scope_type, scope_id FROM user_roles WHERE user_id = ?').bind(userId).all<{ role: Role; scope_type: 'all' | 'branch' | 'school'; scope_id: string | null }>();
  return grants.results.length > 0 && grants.results.every((g) => canGrant(me, g.role, g.scope_type, g.scope_id));
}

export function registerOrg(r: Router) {
  // ---------- Chi nhánh, trường, phòng ----------
  r.get('/api/org', async ({ env, me }) => {
    const rooms = await env.DB.prepare('SELECT id, school_id, name, capacity FROM rooms ORDER BY name').all();
    const schools = await env.DB.prepare('SELECT * FROM schools ORDER BY name').all();
    const visible = schoolsFor(me, R.all);
    return {
      branches: me.org.branches.filter((b) => inScope(branchesFor(me, R.all), b.id)),
      schools: schools.results.filter((s: any) => inScope(visible, s.id)),
      rooms: rooms.results.filter((x: any) => inScope(visible, x.school_id)),
    };
  });

  r.post('/api/branches', async ({ env, me, body }) => {
    requireAny(me, ['ceo'], 'Chỉ CEO tạo chi nhánh.');
    const id = newId();
    const name = str(body.name, 'tên chi nhánh', { max: 120 });
    await env.DB.batch([
      env.DB.prepare('INSERT INTO branches (id, name, created_at) VALUES (?,?,?)').bind(id, name, now()),
      auditStmt(env, me, 'create', 'branch', id, { after: { name }, branchId: id }),
    ]);
    return { id };
  });

  r.patch('/api/branches/:id', async ({ env, me, params, body }) => {
    requireAny(me, ['ceo'], 'Chỉ CEO đổi tên chi nhánh.');
    const before = await env.DB.prepare('SELECT name FROM branches WHERE id = ?').bind(params.id).first<{ name: string }>();
    if (!before) throw notFound('Không có chi nhánh này.');
    const name = str(body.name, 'tên chi nhánh', { max: 120 });
    await env.DB.batch([
      env.DB.prepare('UPDATE branches SET name = ? WHERE id = ?').bind(name, params.id),
      auditStmt(env, me, 'update', 'branch', params.id!, { before, after: { name }, branchId: params.id }),
    ]);
    return { ok: true };
  });

  r.post('/api/schools', async ({ env, me, body }) => {
    const branchId = str(body.branchId, 'chi nhánh', { max: 64 });
    if (!inScope(branchesFor(me, ['ceo', 'branch_director']), branchId)) throw forbidden('Chỉ CEO hoặc GĐ chi nhánh đó tạo trường.');
    if (!me.org.branches.some((b) => b.id === branchId)) throw notFound('Không có chi nhánh này.');
    const id = newId();
    const name = str(body.name, 'tên trường', { max: 120 });
    await env.DB.batch([
      env.DB.prepare('INSERT INTO schools (id, branch_id, name, created_at) VALUES (?,?,?,?)').bind(id, branchId, name, now()),
      auditStmt(env, me, 'create', 'school', id, { after: { name, branchId }, branchId }),
    ]);
    return { id };
  });

  // Cấu hình trường: luật trừ suất, giờ chốt, IP văn phòng.
  r.patch('/api/schools/:id', async ({ env, me, params, body }) => {
    requireSchool(me, R.schoolAdmin, params.id, 'Chỉ quản lý trường / chi nhánh sửa cấu hình trường.');
    const before = await env.DB.prepare('SELECT * FROM schools WHERE id = ?').bind(params.id).first<any>();
    if (!before) throw notFound();
    const next = { ...before };
    if (body.name !== undefined) next.name = str(body.name, 'tên trường', { max: 120 });
    if (body.mealNoticeHours !== undefined) { const n = Number(body.mealNoticeHours); if (!Number.isInteger(n) || n < 0 || n > 168) throw bad('Số giờ báo trước không hợp lệ.'); next.meal_notice_hours = n; }
    if (body.mealDeductMeals !== undefined) {
      const list = Array.isArray(body.mealDeductMeals) ? body.mealDeductMeals : String(body.mealDeductMeals).split(',');
      next.meal_deduct_meals = list.map((m: string) => oneOf(String(m).trim(), ['breakfast', 'lunch', 'dinner'] as const, 'bữa')).join(',');
    }
    if (body.overnightCutoff !== undefined) { if (!/^\d{2}:\d{2}$/.test(body.overnightCutoff)) throw bad('Giờ chốt không hợp lệ.'); next.overnight_cutoff = body.overnightCutoff; }
    if (body.mealCutoffs !== undefined) {
      const c = body.mealCutoffs;
      for (const m of ['breakfast', 'lunch', 'dinner']) if (!/^\d{2}:\d{2}$/.test(c?.[m] ?? '')) throw bad('Giờ chốt suất không hợp lệ.');
      next.meal_cutoffs = JSON.stringify({ breakfast: c.breakfast, lunch: c.lunch, dinner: c.dinner });
    }
    if (body.officeIps !== undefined) next.office_ips = str(body.officeIps, 'IP văn phòng', { max: 500, optional: true });
    await env.DB.batch([
      env.DB.prepare('UPDATE schools SET name=?, meal_notice_hours=?, meal_deduct_meals=?, overnight_cutoff=?, meal_cutoffs=?, office_ips=? WHERE id=?')
        .bind(next.name, next.meal_notice_hours, next.meal_deduct_meals, next.overnight_cutoff, next.meal_cutoffs, next.office_ips, params.id),
      auditStmt(env, me, 'update', 'school', params.id!, { before, after: next, schoolId: params.id }),
    ]);
    return { ok: true };
  });

  r.post('/api/rooms', async ({ env, me, body }) => {
    const schoolId = str(body.schoolId, 'trường', { max: 64 });
    requireSchool(me, R.schoolAdmin, schoolId, 'Chỉ quản lý trường tạo phòng học.');
    const id = newId();
    const name = str(body.name, 'tên phòng', { max: 80 });
    const capacity = roomCapacity(body.capacity);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO rooms (id, school_id, name, capacity) VALUES (?,?,?,?)').bind(id, schoolId, name, capacity),
      auditStmt(env, me, 'create', 'room', id, { after: { name, capacity }, schoolId }),
    ]);
    return { id };
  });

  const roomOf = async (env: Env, me: Me, id: string) => {
    const room = await env.DB.prepare('SELECT * FROM rooms WHERE id = ?').bind(id).first<{ id: string; school_id: string; name: string; capacity: number | null }>();
    if (!room) throw notFound('Không có phòng này.');
    requireSchool(me, R.schoolAdmin, room.school_id, 'Chỉ quản lý trường sửa phòng học.');
    return room;
  };
  const roomCapacity = (v: unknown) => {
    if (v === undefined || v === null || v === '') return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > 10000) throw bad('Sức chứa không hợp lệ.');
    return n;
  };

  r.patch('/api/rooms/:id', async ({ env, me, params, body }) => {
    const room = await roomOf(env, me, params.id!);
    const name = str(body.name, 'tên phòng', { max: 80 });
    const capacity = roomCapacity(body.capacity);
    await env.DB.batch([
      env.DB.prepare('UPDATE rooms SET name = ?, capacity = ? WHERE id = ?').bind(name, capacity, room.id),
      auditStmt(env, me, 'update', 'room', room.id, { before: { name: room.name, capacity: room.capacity }, after: { name, capacity }, schoolId: room.school_id }),
    ]);
    return { ok: true };
  });

  // Xoá phòng: không xoá khi còn lịch học đang dùng phòng; lịch đã kết thúc thì bỏ trống phòng.
  r.delete('/api/rooms/:id', async ({ env, me, params }) => {
    const room = await roomOf(env, me, params.id!);
    const used = await env.DB.prepare(
      'SELECT c.name FROM schedules s JOIN classes c ON c.id = s.class_id WHERE s.room_id = ? AND (s.valid_to IS NULL OR s.valid_to >= ?) LIMIT 1',
    ).bind(room.id, vnDate()).first<{ name: string }>();
    if (used) throw bad(`Phòng đang có lịch học của ${used.name}. Kết thúc hoặc đổi phòng cho lịch đó trước.`);
    await env.DB.batch([
      env.DB.prepare('UPDATE schedules SET room_id = NULL WHERE room_id = ?').bind(room.id),
      env.DB.prepare('UPDATE lessons SET room_id = NULL WHERE room_id = ? AND date >= ?').bind(room.id, vnDate()),
      env.DB.prepare('DELETE FROM rooms WHERE id = ?').bind(room.id),
      auditStmt(env, me, 'delete', 'room', room.id, { before: { name: room.name, capacity: room.capacity }, schoolId: room.school_id }),
    ]);
    return { ok: true };
  });

  // ---------- Tài khoản ----------
  r.get('/api/roles', ({ me }) => ({
    roles: ROLES.map((role) => ({ role, label: ROLE_LABEL[role], scopes: ROLE_SCOPE[role] })),
    grantable: [...new Set(me.roles.flatMap((g) => CAN_GRANT[g.role] ?? []))],
  }));

  r.get('/api/users', async ({ env, me, url }) => {
    requireAny(me, [...R.staffApprove, 'cfo', 'hr', 'principal', 'vice_principal'], 'Vai trò của bạn không xem danh sách tài khoản.');
    const role = url.searchParams.get('role');
    const rows = await env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.phone, u.active, u.contract_start, u.contract_end, r.role, r.scope_type, r.scope_id
       FROM users u LEFT JOIN user_roles r ON r.user_id = u.id ORDER BY u.name`,
    ).all<any>();
    const users = new Map<string, any>();
    for (const row of rows.results) {
      const u = users.get(row.id) ?? { id: row.id, email: row.email, name: row.name, phone: row.phone, active: !!row.active, contractStart: row.contract_start, contractEnd: row.contract_end, roles: [] };
      if (row.role) u.roles.push({ role: row.role, label: ROLE_LABEL[row.role as Role], scope_type: row.scope_type, scope_id: row.scope_id });
      users.set(row.id, u);
    }
    // Chỉ thấy người có vai trò trong phạm vi mình (CEO thấy hết).
    const mySchools = schoolsFor(me, R.staff);
    const myBranches = branchesFor(me, R.staff);
    const visible = [...users.values()].filter((u) => u.id === me.id || hasRole(me, ['ceo', 'cfo']) || u.roles.some((g: any) =>
      g.scope_type === 'school' ? inScope(mySchools, g.scope_id) : g.scope_type === 'branch' ? inScope(myBranches, g.scope_id) : false));
    return { users: role ? visible.filter((u) => u.roles.some((g: any) => g.role === role)) : visible };
  });

  r.post('/api/users', async ({ env, me, body }) => {
    const email = str(body.email, 'email', { max: 200 }).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Email không hợp lệ.');
    const name = str(body.name, 'họ tên', { max: 120 });
    const phone = str(body.phone, 'số điện thoại', { max: 30, optional: true }) || null;
    const roles = Array.isArray(body.roles) ? body.roles : [];
    if (!roles.length) throw bad('Chọn ít nhất một vai trò.');
    const grants = roles.map((g: any) => {
      const role = oneOf(g.role, ROLES, 'vai trò');
      const scopeType = oneOf(g.scopeType, ROLE_SCOPE[role], `phạm vi của ${ROLE_LABEL[role]}`);
      const scopeId = scopeType === 'all' ? null : str(g.scopeId, 'phạm vi', { max: 64 });
      if (scopeType === 'branch' && !me.org.branches.some((b) => b.id === scopeId)) throw bad('Không có chi nhánh này.');
      if (scopeType === 'school' && !me.org.schools.some((s) => s.id === scopeId)) throw bad('Không có trường này.');
      if (!canGrant(me, role, scopeType, scopeId)) throw forbidden(`Bạn không được cấp vai trò ${ROLE_LABEL[role]} ở phạm vi này.`);
      return { role, scopeType, scopeId };
    });
    const contractStart = body.contractStart ? (isDate(body.contractStart) ? body.contractStart : (() => { throw bad('Ngày bắt đầu hợp đồng không hợp lệ.'); })()) : null;
    const contractEnd = body.contractEnd ? (isDate(body.contractEnd) ? body.contractEnd : (() => { throw bad('Ngày hết hợp đồng không hợp lệ.'); })()) : null;
    if (grants.some((g: any) => g.role === 'contract_teacher') && !contractEnd) throw bad('Giáo viên thỉnh giảng cần ngày hết hợp đồng.');
    if (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()) throw bad('Email này đã có tài khoản.');
    // Mật khẩu tạm: người được cấp đổi ngay lần đầu đăng nhập.
    const tempPassword = randomToken(6);
    const id = newId();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO users (id, email, name, phone, password_hash, contract_start, contract_end, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?)')
        .bind(id, email, name, phone, await hashPassword(tempPassword), contractStart, contractEnd, me.id, now()),
      ...grants.map((g: any) => env.DB.prepare('INSERT INTO user_roles (id, user_id, role, scope_type, scope_id) VALUES (?,?,?,?,?)').bind(newId(), id, g.role, g.scopeType, g.scopeId)),
      auditStmt(env, me, 'create', 'user', id, { after: { email, name, roles: grants, contractEnd }, schoolId: grants.find((g: any) => g.scopeType === 'school')?.scopeId ?? null }),
    ]);
    return { id, tempPassword };
  });

  r.patch('/api/users/:id', async ({ env, me, params, body }) => {
    if (!(await manageableUser(env, me, params.id!))) throw forbidden('Bạn không quản lý tài khoản này.');
    const before = await env.DB.prepare('SELECT id, name, phone, active, contract_start, contract_end FROM users WHERE id = ?').bind(params.id).first<any>();
    if (!before) throw notFound();
    const next = { ...before };
    if (body.name !== undefined) next.name = str(body.name, 'họ tên', { max: 120 });
    if (body.phone !== undefined) next.phone = str(body.phone, 'số điện thoại', { max: 30, optional: true }) || null;
    if (body.active !== undefined) { if (params.id === me.id) throw bad('Không tự khoá tài khoản của mình.'); next.active = body.active ? 1 : 0; }
    if (body.contractEnd !== undefined) { if (body.contractEnd && !isDate(body.contractEnd)) throw bad('Ngày hết hợp đồng không hợp lệ.'); next.contract_end = body.contractEnd || null; }
    if (body.contractStart !== undefined) { if (body.contractStart && !isDate(body.contractStart)) throw bad('Ngày bắt đầu hợp đồng không hợp lệ.'); next.contract_start = body.contractStart || null; }
    const stmts = [
      env.DB.prepare('UPDATE users SET name=?, phone=?, active=?, contract_start=?, contract_end=? WHERE id=?').bind(next.name, next.phone, next.active, next.contract_start, next.contract_end, params.id),
      auditStmt(env, me, 'update', 'user', params.id!, { before, after: next }),
    ];
    if (!next.active) stmts.push(env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(params.id));
    await env.DB.batch(stmts);
    return { ok: true };
  });

  r.post('/api/users/:id/reset-password', async ({ env, me, params }) => {
    if (params.id === me.id || !(await manageableUser(env, me, params.id!))) throw forbidden('Bạn không quản lý tài khoản này.');
    const tempPassword = randomToken(6);
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET password_hash = ?, must_change_password = 1 WHERE id = ?').bind(await hashPassword(tempPassword), params.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(params.id),
      auditStmt(env, me, 'reset_password', 'user', params.id!),
    ]);
    return { tempPassword };
  });

  r.post('/api/users/:id/roles', async ({ env, me, params, body }) => {
    const role = oneOf(body.role, ROLES, 'vai trò');
    const scopeType = oneOf(body.scopeType, ROLE_SCOPE[role], 'phạm vi');
    const scopeId = scopeType === 'all' ? null : str(body.scopeId, 'phạm vi', { max: 64 });
    if (!canGrant(me, role, scopeType, scopeId)) throw forbidden(`Bạn không được cấp vai trò ${ROLE_LABEL[role]} ở phạm vi này.`);
    if (!(await env.DB.prepare('SELECT id FROM users WHERE id = ?').bind(params.id).first())) throw notFound();
    await env.DB.batch([
      env.DB.prepare('INSERT OR IGNORE INTO user_roles (id, user_id, role, scope_type, scope_id) VALUES (?,?,?,?,?)').bind(newId(), params.id, role, scopeType, scopeId),
      auditStmt(env, me, 'grant_role', 'user', params.id!, { after: { role, scopeType, scopeId }, schoolId: scopeType === 'school' ? scopeId : null }),
    ]);
    return { ok: true };
  });

  r.delete('/api/users/:id/roles/:role', async ({ env, me, params, url }) => {
    const role = oneOf(params.role, ROLES, 'vai trò');
    const scopeId = url.searchParams.get('scopeId');
    const grant = await env.DB.prepare('SELECT id, scope_type, scope_id FROM user_roles WHERE user_id = ? AND role = ? AND IFNULL(scope_id, \'\') = ?').bind(params.id, role, scopeId ?? '').first<any>();
    if (!grant) throw notFound();
    if (!canGrant(me, role, grant.scope_type, grant.scope_id)) throw forbidden();
    if (params.id === me.id && role === 'ceo') throw bad('Không tự bỏ vai trò CEO của mình.');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM user_roles WHERE id = ?').bind(grant.id),
      auditStmt(env, me, 'revoke_role', 'user', params.id!, { before: { role, scope: grant.scope_id } }),
    ]);
    return { ok: true };
  });
}
