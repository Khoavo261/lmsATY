// Bếp: thực đơn, số suất từng bữa theo lớp, chốt số suất, đánh dấu bữa đã phát. Phụ huynh: suất ăn của con.
import { studentAccess } from '../access';
import { assertMonthOpen, auditStmt } from '../audit';
import { addDays, bad, dateRange, forbidden, isDate, notFound, now, oneOf, str, vnDate, vnToMs } from '../lib';
import { MEALS, countByClass, cutoffs, mealRoster, type SchoolRules } from '../meals';
import { R, inScope, schoolsFor } from '../perm';
import type { Router } from '../router';

export function registerMeals(r: Router) {
  r.get('/api/meals', async ({ env, me, url }) => {
    const schoolId = str(url.searchParams.get('schoolId'), 'trường', { max: 64 });
    const date = url.searchParams.get('date') ?? vnDate();
    if (!isDate(date)) throw bad('Ngày không hợp lệ.');
    if (!inScope(schoolsFor(me, R.kitchenView), schoolId)) throw forbidden('Vai trò của bạn không xem suất ăn của trường này.');
    const school = await env.DB.prepare('SELECT * FROM schools WHERE id = ?').bind(schoolId).first<SchoolRules>();
    if (!school) throw notFound();
    const roster = await mealRoster(env, schoolId, date);
    const [locks, menus] = await env.DB.batch([
      env.DB.prepare('SELECT ml.*, u.name AS locked_by_name FROM meal_locks ml JOIN users u ON u.id = ml.locked_by WHERE ml.school_id = ? AND ml.date = ?').bind(schoolId, date),
      env.DB.prepare('SELECT meal, items FROM menus WHERE school_id = ? AND date = ?').bind(schoolId, date),
    ]);
    const cut = cutoffs(school);
    const meals = MEALS.map((meal) => {
      const lock = (locks!.results as any[]).find((l) => l.meal === meal) ?? null;
      const rows = roster[meal];
      return {
        meal, cutoff: cut[meal], pastCutoff: now() > vnToMs(date, cut[meal]),
        count: rows.length, served: rows.filter((x) => x.served).length, byClass: countByClass(rows), students: rows,
        menu: (menus!.results as any[]).find((m) => m.meal === meal)?.items ?? '',
        lock: lock && { count: lock.count, by: lock.locked_by_name, at: lock.locked_at, changed: lock.count !== rows.length },
      };
    });
    return { date, schoolId, meals, canEdit: inScope(schoolsFor(me, R.kitchen), schoolId) };
  });

  // Chốt số suất trước giờ nấu.
  r.post('/api/meals/lock', async ({ env, me, body }) => {
    const schoolId = str(body.schoolId, 'trường', { max: 64 });
    if (!inScope(schoolsFor(me, R.kitchen), schoolId)) throw forbidden('Chỉ bếp / quản lý trường chốt số suất.');
    const date = isDate(body.date) ? body.date : vnDate();
    const meal = oneOf(body.meal, MEALS, 'bữa');
    await assertMonthOpen(env, date);
    const rows = (await mealRoster(env, schoolId, date))[meal];
    const detail = JSON.stringify(countByClass(rows));
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO meal_locks (school_id, date, meal, count, detail, locked_by, locked_at) VALUES (?,?,?,?,?,?,?)
        ON CONFLICT (school_id, date, meal) DO UPDATE SET count = excluded.count, detail = excluded.detail, locked_by = excluded.locked_by, locked_at = excluded.locked_at`)
        .bind(schoolId, date, meal, rows.length, detail, me.id, now()),
      auditStmt(env, me, 'lock', 'meal', `${schoolId}:${date}:${meal}`, { after: { count: rows.length }, schoolId }),
    ]);
    return { count: rows.length };
  });

  // Phát bữa: đánh dấu đã ăn (cả lớp hoặc từng học viên).
  r.post('/api/meals/served', async ({ env, me, body }) => {
    const schoolId = str(body.schoolId, 'trường', { max: 64 });
    if (!inScope(schoolsFor(me, R.kitchen), schoolId)) throw forbidden('Chỉ bếp / quản lý trường đánh dấu bữa đã phát.');
    const date = isDate(body.date) ? body.date : vnDate();
    if (date > vnDate()) throw bad('Chưa đến ngày này.');
    const meal = oneOf(body.meal, MEALS, 'bữa');
    await assertMonthOpen(env, date);
    const ids: string[] = Array.isArray(body.studentIds) ? body.studentIds : [];
    if (!ids.length) throw bad('Chọn học viên.');
    const allowed = new Set((await mealRoster(env, schoolId, date))[meal].map((x) => x.studentId));
    if (ids.some((id) => !allowed.has(id))) throw bad('Có học viên không có suất bữa này.');
    const served = body.served !== false;
    await env.DB.batch([
      ...ids.map((id) => served
        ? env.DB.prepare('INSERT OR IGNORE INTO meal_served (student_id, date, meal, served_by, served_at) VALUES (?,?,?,?,?)').bind(id, date, meal, me.id, now())
        : env.DB.prepare('DELETE FROM meal_served WHERE student_id = ? AND date = ? AND meal = ?').bind(id, date, meal)),
      auditStmt(env, me, served ? 'serve' : 'unserve', 'meal', `${schoolId}:${date}:${meal}`, { after: { count: ids.length }, schoolId }),
    ]);
    return { ok: true };
  });

  // Thực đơn theo ngày / tuần.
  r.get('/api/menus', async ({ env, me, url }) => {
    const schoolId = str(url.searchParams.get('schoolId'), 'trường', { max: 64 });
    const from = url.searchParams.get('from') ?? vnDate();
    const to = url.searchParams.get('to') ?? addDays(from, 6);
    if (!isDate(from) || !isDate(to)) throw bad('Ngày không hợp lệ.');
    // Phụ huynh / học viên xem thực đơn trường của con.
    const family = await env.DB.prepare('SELECT 1 FROM students s LEFT JOIN guardians g ON g.student_id = s.id WHERE s.school_id = ? AND (g.parent_id = ? OR s.user_id = ?) LIMIT 1').bind(schoolId, me.id, me.id).first();
    if (!family && !inScope(schoolsFor(me, [...R.kitchenView, 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor']), schoolId)) throw forbidden();
    const rows = await env.DB.prepare('SELECT date, meal, items FROM menus WHERE school_id = ? AND date BETWEEN ? AND ? ORDER BY date').bind(schoolId, from, to).all();
    return { from, to, menus: rows.results };
  });

  r.post('/api/menus', async ({ env, me, body }) => {
    const schoolId = str(body.schoolId, 'trường', { max: 64 });
    if (!inScope(schoolsFor(me, R.kitchen), schoolId)) throw forbidden('Chỉ bếp nhập thực đơn.');
    const items: { date: string; meal: string; items: string }[] = Array.isArray(body.menus) ? body.menus : [body];
    const stmts: D1PreparedStatement[] = [];
    for (const m of items) {
      if (!isDate(m.date)) throw bad('Ngày không hợp lệ.');
      const meal = oneOf(m.meal, MEALS, 'bữa');
      const text = str(m.items, 'món', { max: 1000, optional: true });
      stmts.push(text
        ? env.DB.prepare('INSERT INTO menus (school_id, date, meal, items, updated_by, updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT (school_id, date, meal) DO UPDATE SET items = excluded.items, updated_by = excluded.updated_by, updated_at = excluded.updated_at').bind(schoolId, m.date, meal, text, me.id, now())
        : env.DB.prepare('DELETE FROM menus WHERE school_id = ? AND date = ? AND meal = ?').bind(schoolId, m.date, meal));
    }
    stmts.push(auditStmt(env, me, 'update', 'menu', schoolId, { after: { days: items.length }, schoolId }));
    await env.DB.batch(stmts);
    return { ok: true };
  });

  // Suất ăn của con từng ngày: bữa đã ăn, bữa đã huỷ, bữa thêm (qua đêm).
  r.get('/api/students/:id/meals', async ({ env, me, params, url }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const to = url.searchParams.get('to') ?? vnDate();
    const from = url.searchParams.get('from') ?? addDays(to, -6);
    if (!isDate(from) || !isDate(to) || to < from) throw bad('Ngày không hợp lệ.');
    const days = [...dateRange(from, to)].slice(0, 31);
    const [cancels, served, menus] = await env.DB.batch([
      env.DB.prepare('SELECT date, meal FROM meal_cancels WHERE student_id = ? AND date BETWEEN ? AND ?').bind(student.id, from, to),
      env.DB.prepare('SELECT date, meal, served_at FROM meal_served WHERE student_id = ? AND date BETWEEN ? AND ?').bind(student.id, from, to),
      env.DB.prepare('SELECT date, meal, items FROM menus WHERE school_id = ? AND date BETWEEN ? AND ?').bind(student.school_id, from, to),
    ]);
    const out = [];
    for (const date of days) {
      const roster = await mealRoster(env, student.school_id, date);
      out.push({
        date,
        meals: MEALS.map((meal) => {
          const has = roster[meal].find((x) => x.studentId === student.id);
          const cancelled = (cancels!.results as any[]).some((c) => c.date === date && c.meal === meal);
          const s = (served!.results as any[]).find((c) => c.date === date && c.meal === meal);
          return {
            meal, menu: (menus!.results as any[]).find((m) => m.date === date && m.meal === meal)?.items ?? '',
            status: s ? 'served' : cancelled ? 'cancelled' : has ? (date < vnDate() ? 'not_served' : 'planned') : 'none',
            extra: !!has?.extra, servedAt: s?.served_at ?? null,
          };
        }).filter((m) => m.status !== 'none'),
      });
    }
    return { from, to, days: out };
  });
}
