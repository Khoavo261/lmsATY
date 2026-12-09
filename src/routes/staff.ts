// Nhân sự: ca làm, chấm công (QR tại cơ sở hoặc IP văn phòng), đơn nghỉ / quên chấm, bảng công, lương.
import { assertMonthOpen, auditStmt, notifyStmts, usersWithRole } from '../audit';
import {
  bad, csv, dateRange, forbidden, isDate, isMonth, isTime, minutes, newId, notFound, now, oneOf, randomToken, sha256, str, vnDate, vnMonth, vnTime,
  type Env,
} from '../lib';
import { R, branchesFor, hasRole, inScope, requireAny, schoolsFor, type Me } from '../perm';
import type { Router } from '../router';

const GRACE_MIN = 5;          // muộn quá 5 phút mới tính đi muộn
const QR_STEP_MS = 60_000;    // mã QR đổi mỗi phút

async function clockSecret(env: Env, schoolId: string) {
  let row = await env.DB.prepare('SELECT secret FROM clock_keys WHERE school_id = ?').bind(schoolId).first<{ secret: string }>();
  if (!row) {
    const secret = randomToken(32);
    await env.DB.prepare('INSERT OR IGNORE INTO clock_keys (school_id, secret) VALUES (?, ?)').bind(schoolId, secret).run();
    row = await env.DB.prepare('SELECT secret FROM clock_keys WHERE school_id = ?').bind(schoolId).first<{ secret: string }>();
  }
  return row!.secret;
}
const qrCode = async (secret: string, schoolId: string, step: number) => (await sha256(`${secret}:${schoolId}:${step}`)).slice(0, 10);

/** Người dùng (nhân sự) thuộc phạm vi quản lý của người này theo nhóm vai trò. */
async function staffInScope(env: Env, me: Me, roles: readonly string[]) {
  const schools = schoolsFor(me, roles as any);
  const branches = branchesFor(me, roles as any);
  const rows = await env.DB.prepare(
    `SELECT u.id, u.name, u.email, u.contract_start, u.contract_end, r.role, r.scope_type, r.scope_id FROM users u JOIN user_roles r ON r.user_id = u.id
     WHERE u.active = 1 AND r.role NOT IN ('parent','student')`,
  ).all<any>();
  const out = new Map<string, any>();
  for (const x of rows.results) {
    const ok = schools === 'all'
      || (x.scope_type === 'school' && schools.includes(x.scope_id))
      || (x.scope_type === 'branch' && branches !== 'all' && branches.includes(x.scope_id) && hasRole(me, ['hr', 'branch_director', 'ceo']));
    if (!ok) continue;
    const u = out.get(x.id) ?? { id: x.id, name: x.name, email: x.email, contractStart: x.contract_start, contractEnd: x.contract_end, roles: [] as string[], schoolIds: [] as string[] };
    u.roles.push(x.role);
    if (x.scope_type === 'school') u.schoolIds.push(x.scope_id);
    out.set(x.id, u);
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
}

/** Bảng công một người trong tháng. */
export async function timesheet(env: Env, userId: string, month: string) {
  const from = month + '-01';
  const days = [...dateRange(from, month + '-31')].filter((d) => d.startsWith(month));
  const [clocks, shifts, requests] = await env.DB.batch([
    env.DB.prepare('SELECT date, kind, at, method FROM timeclock WHERE user_id = ? AND date LIKE ? ORDER BY at').bind(userId, month + '-%'),
    env.DB.prepare('SELECT a.date, s.name, s.start_time, s.end_time FROM shift_assignments a JOIN shifts s ON s.id = a.shift_id WHERE a.user_id = ? AND a.date LIKE ?').bind(userId, month + '-%'),
    env.DB.prepare("SELECT * FROM staff_requests WHERE user_id = ? AND status = 'approved' AND (date LIKE ? OR date_to LIKE ?)").bind(userId, month + '-%', month + '-%'),
  ]);
  const out = days.map((date) => {
    const c = (clocks!.results as any[]).filter((x) => x.date === date);
    const missed = (requests!.results as any[]).filter((x) => x.kind === 'missed_clock' && x.date === date);
    const firstIn = [...c.filter((x) => x.kind === 'in').map((x) => vnTime(x.at)), ...missed.filter((m) => m.clock_kind === 'in').map((m) => m.time)].sort()[0] ?? null;
    const lastOut = [...c.filter((x) => x.kind === 'out').map((x) => vnTime(x.at)), ...missed.filter((m) => m.clock_kind === 'out').map((m) => m.time)].sort().pop() ?? null;
    const shift = (shifts!.results as any[]).filter((s) => s.date === date).sort((a, b) => a.start_time.localeCompare(b.start_time));
    const start = shift[0]?.start_time ?? null, end = shift.length ? shift[shift.length - 1].end_time : null;
    const lateMin = start && firstIn ? Math.max(0, minutes(firstIn) - minutes(start)) : 0;
    const earlyMin = end && lastOut ? Math.max(0, minutes(end) - minutes(lastOut)) : 0;
    const onLeave = (requests!.results as any[]).some((x) => x.kind === 'leave' && date >= x.date && date <= (x.date_to ?? x.date));
    return {
      date, shift: shift.map((s) => `${s.name} ${s.start_time}–${s.end_time}`).join(', '), firstIn, lastOut,
      late: lateMin > GRACE_MIN ? lateMin : 0, early: earlyMin > GRACE_MIN ? earlyMin : 0, onLeave,
      worked: !!(firstIn && lastOut), missingOut: !!(firstIn && !lastOut), absent: !!shift.length && !firstIn && !onLeave && date < vnDate(),
    };
  });
  return {
    month, days: out,
    summary: {
      workDays: out.filter((d) => d.worked).length,
      leaveDays: out.filter((d) => d.onLeave).length,
      lateCount: out.filter((d) => d.late).length,
      earlyCount: out.filter((d) => d.early).length,
      absentDays: out.filter((d) => d.absent).length,
    },
  };
}

async function teachingHours(env: Env, userId: string, month: string) {
  const rows = await env.DB.prepare(
    'SELECT start_time, end_time FROM lessons l WHERE l.teacher_id = ? AND l.date LIKE ? AND EXISTS (SELECT 1 FROM attendance a WHERE a.lesson_id = l.id)',
  ).bind(userId, month + '-%').all<{ start_time: string; end_time: string }>();
  return Math.round(rows.results.reduce((h, l) => h + (minutes(l.end_time) - minutes(l.start_time)) / 60, 0) * 100) / 100;
}

export function registerStaff(r: Router) {
  // ---------- Ca làm ----------
  r.get('/api/shifts', async ({ env, me }) => {
    requireAny(me, R.staff);
    const rows = await env.DB.prepare('SELECT * FROM shifts ORDER BY start_time').all<any>();
    const scope = schoolsFor(me, R.staff);
    return { shifts: rows.results.filter((s) => !s.school_id || inScope(scope, s.school_id)) };
  });
  r.post('/api/shifts', async ({ env, me, body }) => {
    const schoolId = body.schoolId || null;
    if (schoolId ? !inScope(schoolsFor(me, R.shifts), schoolId) : !hasRole(me, ['hr', 'ceo'])) throw forbidden('Chỉ Nhân sự / Hiệu trưởng khai báo ca.');
    if (!isTime(body.startTime) || !isTime(body.endTime) || body.startTime >= body.endTime) throw bad('Giờ ca không hợp lệ.');
    const id = newId();
    const name = str(body.name, 'tên ca', { max: 60 });
    await env.DB.batch([
      env.DB.prepare('INSERT INTO shifts (id, school_id, name, start_time, end_time) VALUES (?,?,?,?,?)').bind(id, schoolId, name, body.startTime, body.endTime),
      auditStmt(env, me, 'create', 'shift', id, { after: { name, start: body.startTime, end: body.endTime }, schoolId }),
    ]);
    return { id };
  });

  // Xếp lịch ca: nhiều người × nhiều ngày.
  r.post('/api/shift-assignments', async ({ env, me, body }) => {
    requireAny(me, R.shifts, 'Chỉ Nhân sự / Hiệu trưởng xếp ca.');
    const shift = await env.DB.prepare('SELECT * FROM shifts WHERE id = ?').bind(body.shiftId).first<any>();
    if (!shift) throw notFound('Không có ca này.');
    const userIds: string[] = Array.isArray(body.userIds) ? body.userIds : [];
    const dates: string[] = Array.isArray(body.dates) ? body.dates : [];
    if (!userIds.length || !dates.length || dates.some((d) => !isDate(d))) throw bad('Chọn người và ngày.');
    if (dates.length > 62) throw bad('Tối đa 62 ngày một lần.');
    const allowed = new Set((await staffInScope(env, me, R.shifts)).map((u) => u.id));
    if (userIds.some((u) => !allowed.has(u))) throw forbidden('Có người ngoài phạm vi bạn quản lý.');
    const remove = body.remove === true;
    const stmts = userIds.flatMap((u) => dates.map((d) => remove
      ? env.DB.prepare('DELETE FROM shift_assignments WHERE user_id = ? AND date = ? AND shift_id = ?').bind(u, d, shift.id)
      : env.DB.prepare('INSERT OR IGNORE INTO shift_assignments (user_id, date, shift_id) VALUES (?,?,?)').bind(u, d, shift.id)));
    stmts.push(auditStmt(env, me, remove ? 'unassign' : 'assign', 'shift', shift.id, { after: { users: userIds.length, dates }, schoolId: shift.school_id }));
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
    return { ok: true };
  });

  r.get('/api/shift-assignments', async ({ env, me, url }) => {
    const from = url.searchParams.get('from') ?? vnDate();
    const to = url.searchParams.get('to') ?? from;
    if (!isDate(from) || !isDate(to)) throw bad('Ngày không hợp lệ.');
    const manage = hasRole(me, R.shifts);
    const users = manage ? (await staffInScope(env, me, R.shifts)).map((u) => u.id) : [me.id];
    if (!users.length) return { assignments: [] };
    const rows = await env.DB.prepare(
      `SELECT a.user_id, u.name AS user_name, a.date, s.id AS shift_id, s.name, s.start_time, s.end_time FROM shift_assignments a JOIN shifts s ON s.id = a.shift_id JOIN users u ON u.id = a.user_id
       WHERE a.date BETWEEN ? AND ? AND a.user_id IN (${users.map(() => '?').join(',')}) ORDER BY a.date, s.start_time`,
    ).bind(from, to, ...users).all();
    return { assignments: rows.results };
  });

  // ---------- Chấm công ----------
  // Màn hình QR ở cơ sở (máy ở cổng / văn phòng): mã đổi mỗi phút.
  r.get('/api/clock/qr', async ({ env, me, url }) => {
    const schoolId = str(url.searchParams.get('schoolId'), 'trường', { max: 64 });
    if (!inScope(schoolsFor(me, [...R.shifts, 'branch_director']), schoolId)) throw forbidden('Chỉ Nhân sự / Hiệu trưởng mở màn hình QR chấm công.');
    const step = Math.floor(now() / QR_STEP_MS);
    return { schoolId, code: await qrCode(await clockSecret(env, schoolId), schoolId, step), expiresAt: (step + 1) * QR_STEP_MS };
  });

  r.post('/api/clock', async ({ env, me, body, ip }) => {
    requireAny(me, R.staff, 'Chỉ nhân sự chấm công.');
    const kind = oneOf(body.kind, ['in', 'out'] as const, 'loại chấm');
    const schoolId = str(body.schoolId, 'cơ sở', { max: 64 });
    const school = await env.DB.prepare('SELECT office_ips FROM schools WHERE id = ?').bind(schoolId).first<{ office_ips: string }>();
    if (!school) throw notFound('Không có cơ sở này.');
    let method: 'qr' | 'ip';
    if (body.code) {
      const secret = await clockSecret(env, schoolId);
      const step = Math.floor(now() / QR_STEP_MS);
      const codes = await Promise.all([step, step - 1, step - 2].map((s) => qrCode(secret, schoolId, s)));
      if (!codes.includes(String(body.code))) throw bad('Mã QR hết hạn. Quét lại mã đang hiện trên màn hình.');
      method = 'qr';
    } else {
      const ips = school.office_ips.split(',').map((x) => x.trim()).filter(Boolean);
      if (!ips.includes(ip)) throw bad('Không ở mạng văn phòng của cơ sở này. Quét mã QR tại cơ sở để chấm công.');
      method = 'ip';
    }
    const date = vnDate();
    await assertMonthOpen(env, date);
    const last = await env.DB.prepare('SELECT kind, at FROM timeclock WHERE user_id = ? ORDER BY at DESC LIMIT 1').bind(me.id).first<{ kind: string; at: number }>();
    if (last && last.kind === kind && now() - last.at < 60_000) throw bad('Vừa chấm rồi.');
    const id = newId();
    await env.DB.batch([
      env.DB.prepare('INSERT INTO timeclock (id, user_id, at, date, kind, method, school_id, ip) VALUES (?,?,?,?,?,?,?,?)').bind(id, me.id, now(), date, kind, method, schoolId, ip),
      auditStmt(env, me, 'clock_' + kind, 'timeclock', id, { after: { method }, schoolId }),
    ]);
    // Tính muộn / về sớm theo ca hôm nay.
    const shift = await env.DB.prepare('SELECT s.start_time, s.end_time FROM shift_assignments a JOIN shifts s ON s.id = a.shift_id WHERE a.user_id = ? AND a.date = ? ORDER BY s.start_time').bind(me.id, date).all<{ start_time: string; end_time: string }>();
    const t = vnTime();
    let note = '';
    if (kind === 'in' && shift.results[0] && minutes(t) - minutes(shift.results[0].start_time) > GRACE_MIN) note = `Muộn ${minutes(t) - minutes(shift.results[0].start_time)} phút so với ca ${shift.results[0].start_time}.`;
    const lastShift = shift.results[shift.results.length - 1];
    if (kind === 'out' && lastShift && minutes(lastShift.end_time) - minutes(t) > GRACE_MIN) note = `Về sớm ${minutes(lastShift.end_time) - minutes(t)} phút so với ca ${lastShift.end_time}.`;
    return { ok: true, time: t, method, note };
  });

  r.get('/api/timesheet', async ({ env, me, url }) => {
    const month = url.searchParams.get('month') ?? vnMonth();
    if (!isMonth(month)) throw bad('Tháng không hợp lệ.');
    const userId = url.searchParams.get('userId') ?? me.id;
    if (userId !== me.id) {
      const allowed = (await staffInScope(env, me, ['hr', 'principal', 'vice_principal', 'branch_director', 'ceo', 'cfo', 'accountant'])).some((u) => u.id === userId);
      if (!allowed) throw forbidden('Bạn không xem bảng công của người này.');
    }
    return timesheet(env, userId, month);
  });

  // Bảng công tháng của cả phạm vi (Nhân sự, Kế toán, quản lý trường). Xuất Excel bảng công và giờ dạy.
  r.get('/api/timesheets', async ({ env, me, url }) => {
    const month = url.searchParams.get('month') ?? vnMonth();
    if (!isMonth(month)) throw bad('Tháng không hợp lệ.');
    requireAny(me, ['hr', 'principal', 'vice_principal', 'branch_director', 'ceo', 'cfo', 'accountant'], 'Vai trò của bạn không xem bảng công.');
    const users = await staffInScope(env, me, ['hr', 'principal', 'vice_principal', 'branch_director', 'ceo', 'cfo', 'accountant']);
    const rows = [];
    for (const u of users) rows.push({ userId: u.id, name: u.name, roles: u.roles, ...(await timesheet(env, u.id, month)).summary, teachingHours: await teachingHours(env, u.id, month) });
    if (url.searchParams.get('format') === 'csv') return csv([
      ['Họ tên', 'Ngày công', 'Ngày nghỉ phép', 'Số lần muộn', 'Số lần về sớm', 'Vắng không phép', 'Giờ dạy'],
      ...rows.map((x) => [x.name, x.workDays, x.leaveDays, x.lateCount, x.earlyCount, x.absentDays, x.teachingHours]),
    ], `bang-cong-${month}.csv`);
    return { month, rows };
  });

  // ---------- Đơn nghỉ phép, quên chấm công ----------
  r.post('/api/staff-requests', async ({ env, me, body }) => {
    requireAny(me, R.staff);
    const kind = oneOf(body.kind, ['leave', 'missed_clock'] as const, 'loại đơn');
    // Giáo viên năng khiếu chỉ điểm danh: không đăng ký nghỉ trên hệ thống.
    if (kind === 'leave' && !hasRole(me, R.staff.filter((x) => x !== 'talent_teacher'))) throw forbidden('Giáo viên năng khiếu không đăng ký nghỉ trên hệ thống. Liên hệ nhà trường.');
    if (!isDate(body.date)) throw bad('Ngày không hợp lệ.');
    const reason = str(body.reason, 'lý do', { max: 500 });
    let dateTo: string | null = null, time: string | null = null, clockKind: string | null = null;
    if (kind === 'leave') { dateTo = body.dateTo || body.date; if (!isDate(dateTo) || dateTo! < body.date) throw bad('Ngày kết thúc không hợp lệ.'); }
    else {
      if (!isTime(body.time)) throw bad('Giờ thực tế không hợp lệ.');
      if (body.date > vnDate()) throw bad('Chưa đến ngày này.');
      time = body.time; clockKind = oneOf(body.clockKind, ['in', 'out'] as const, 'vào / ra');
    }
    await assertMonthOpen(env, body.date);
    const id = newId();
    const schoolIds = me.roles.filter((g) => g.scope_type === 'school').map((g) => g.scope_id!);
    const approvers = new Set<string>();
    for (const s of schoolIds) for (const u of await usersWithRole(env, ['principal', 'vice_principal', 'hr'], s, { includeWider: true })) approvers.add(u);
    if (!approvers.size) for (const u of (await env.DB.prepare("SELECT user_id FROM user_roles WHERE role IN ('hr','ceo')").all<{ user_id: string }>()).results) approvers.add(u.user_id);
    approvers.delete(me.id);
    await env.DB.batch([
      env.DB.prepare('INSERT INTO staff_requests (id, user_id, kind, date, date_to, time, clock_kind, reason, created_at) VALUES (?,?,?,?,?,?,?,?,?)').bind(id, me.id, kind, body.date, dateTo, time, clockKind, reason, now()),
      auditStmt(env, me, 'request', 'staff_request', id, { after: { kind, date: body.date, dateTo, time, reason } }),
      ...notifyStmts(env, approvers, `${me.name} gửi ${kind === 'leave' ? 'đơn nghỉ phép' : 'đơn quên chấm công'} ngày ${body.date}: ${reason}`, '#/approvals'),
    ]);
    return { id };
  });

  r.get('/api/staff-requests', async ({ env, me, url }) => {
    const status = url.searchParams.get('status') ?? 'pending';
    const manage = hasRole(me, R.staffApprove);
    const users = manage ? (await staffInScope(env, me, R.staffApprove)).map((u) => u.id).filter((id) => id !== me.id) : [];
    const ids = [...users, me.id];
    const rows = await env.DB.prepare(
      `SELECT r.*, u.name AS user_name, d.name AS decided_name FROM staff_requests r JOIN users u ON u.id = r.user_id LEFT JOIN users d ON d.id = r.decided_by
       WHERE r.status = ? AND r.user_id IN (${ids.map(() => '?').join(',')}) ORDER BY r.created_at DESC LIMIT 200`,
    ).bind(status, ...ids).all();
    return { requests: rows.results };
  });

  r.post('/api/staff-requests/:id/decide', async ({ env, me, params, body }) => {
    const req = await env.DB.prepare('SELECT * FROM staff_requests WHERE id = ?').bind(params.id).first<any>();
    if (!req) throw notFound();
    if (req.user_id === me.id) throw bad('Không tự duyệt đơn của mình.');
    if (!(await staffInScope(env, me, R.staffApprove)).some((u) => u.id === req.user_id)) throw forbidden('Bạn không duyệt đơn của người này.');
    if (req.status !== 'pending') throw bad('Đơn đã được xử lý.');
    await assertMonthOpen(env, req.date);
    const approve = !!body.approve;
    await env.DB.batch([
      env.DB.prepare('UPDATE staff_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?').bind(approve ? 'approved' : 'rejected', me.id, now(), req.id),
      auditStmt(env, me, approve ? 'approve' : 'reject', 'staff_request', req.id, { before: req }),
      ...notifyStmts(env, [req.user_id], `${req.kind === 'leave' ? 'Đơn nghỉ phép' : 'Đơn quên chấm công'} ngày ${req.date} đã ${approve ? 'được duyệt' : 'bị từ chối'}.`),
    ]);
    return { ok: true };
  });

  // ---------- Lương ----------
  r.get('/api/salary-configs', async ({ env, me }) => {
    requireAny(me, R.payrollView, 'Chỉ Nhân sự / CFO xem cấu hình lương.');
    const users = await staffInScope(env, me, R.payrollView);
    const cfgs = await env.DB.prepare('SELECT * FROM salary_configs').all<any>();
    const by = new Map(cfgs.results.map((c) => [c.user_id, c]));
    return { users: users.map((u) => ({ ...u, config: by.get(u.id) ?? null })) };
  });
  r.post('/api/salary-configs/:userId', async ({ env, me, params, body }) => {
    requireAny(me, R.payroll, 'Chỉ Nhân sự cấu hình lương.');
    if (!(await staffInScope(env, me, R.payroll)).some((u) => u.id === params.userId)) throw forbidden('Người này ngoài phạm vi của bạn.');
    const kind = oneOf(body.kind, ['fixed', 'hourly', 'mixed'] as const, 'kiểu lương');
    const n = (v: unknown, f: string) => { const x = Math.round(Number(v ?? 0)); if (!Number.isFinite(x) || x < 0 || x > 10_000_000_000) throw bad(`${f} không hợp lệ.`); return x; };
    const cfg = { kind, base: n(body.base, 'Lương cố định'), hourly: n(body.hourlyRate, 'Lương giờ'), allowance: n(body.allowance, 'Phụ cấp'), deduction: n(body.deduction, 'Khấu trừ'), days: Math.max(1, Math.min(31, n(body.standardDays ?? 26, 'Ngày công chuẩn'))) };
    const before = await env.DB.prepare('SELECT * FROM salary_configs WHERE user_id = ?').bind(params.userId).first();
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO salary_configs (user_id, kind, base, hourly_rate, allowance, deduction, standard_days, updated_at) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT (user_id) DO UPDATE SET kind=excluded.kind, base=excluded.base, hourly_rate=excluded.hourly_rate, allowance=excluded.allowance, deduction=excluded.deduction, standard_days=excluded.standard_days, updated_at=excluded.updated_at`)
        .bind(params.userId, cfg.kind, cfg.base, cfg.hourly, cfg.allowance, cfg.deduction, cfg.days, now()),
      auditStmt(env, me, 'update', 'salary_config', params.userId!, { before: before ?? undefined, after: cfg }),
    ]);
    return { ok: true };
  });

  // Nhân sự lập bảng lương tháng từ công và giờ dạy.
  r.post('/api/payrolls/generate', async ({ env, me, body }) => {
    requireAny(me, R.payroll, 'Chỉ Nhân sự lập bảng lương.');
    const month = isMonth(body.month) ? body.month : vnMonth();
    await assertMonthOpen(env, month + '-01');
    const users = await staffInScope(env, me, R.payroll);
    const cfgs = new Map((await env.DB.prepare('SELECT * FROM salary_configs').all<any>()).results.map((c) => [c.user_id, c]));
    const approved = new Set((await env.DB.prepare("SELECT user_id FROM payrolls WHERE month = ? AND status = 'approved'").bind(month).all<{ user_id: string }>()).results.map((x) => x.user_id));
    const stmts: D1PreparedStatement[] = [];
    let made = 0;
    for (const u of users) {
      const cfg = cfgs.get(u.id);
      if (!cfg || approved.has(u.id)) continue;
      const ts = (await timesheet(env, u.id, month)).summary;
      const hours = await teachingHours(env, u.id, month);
      const base = cfg.kind === 'hourly' ? 0 : Math.round(cfg.base * Math.min(1, (ts.workDays + ts.leaveDays) / cfg.standard_days));
      const teachingPay = cfg.kind === 'fixed' ? 0 : Math.round(hours * cfg.hourly_rate);
      const total = Math.max(0, base + teachingPay + cfg.allowance - cfg.deduction);
      stmts.push(env.DB.prepare(`INSERT INTO payrolls (id, month, user_id, work_days, late_count, teaching_hours, base, teaching_pay, allowance, deduction, total, status, created_by)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,'draft',?) ON CONFLICT (month, user_id) DO UPDATE SET work_days=excluded.work_days, late_count=excluded.late_count, teaching_hours=excluded.teaching_hours,
        base=excluded.base, teaching_pay=excluded.teaching_pay, allowance=excluded.allowance, deduction=excluded.deduction, total=excluded.total, created_by=excluded.created_by`)
        .bind(newId(), month, u.id, ts.workDays + ts.leaveDays, ts.lateCount, hours, base, teachingPay, cfg.allowance, cfg.deduction, total, me.id));
      made++;
    }
    stmts.push(auditStmt(env, me, 'generate', 'payroll', month, { after: { count: made } }));
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
    const cfo = (await env.DB.prepare("SELECT user_id FROM user_roles WHERE role = 'cfo'").all<{ user_id: string }>()).results.map((x) => x.user_id);
    if (made) await env.DB.batch(notifyStmts(env, cfo, `Bảng lương tháng ${month} (${made} người) chờ CFO duyệt.`, '#/hr?tab=payroll'));
    return { month, count: made };
  });

  r.get('/api/payrolls', async ({ env, me, url }) => {
    const month = url.searchParams.get('month') ?? vnMonth();
    if (!isMonth(month)) throw bad('Tháng không hợp lệ.');
    requireAny(me, R.payrollView, 'Chỉ Nhân sự / CFO / CEO xem bảng lương.');
    const users = new Set((await staffInScope(env, me, R.payrollView)).map((u) => u.id));
    const rows = (await env.DB.prepare('SELECT p.*, u.name, a.name AS approved_name FROM payrolls p JOIN users u ON u.id = p.user_id LEFT JOIN users a ON a.id = p.approved_by WHERE p.month = ? ORDER BY u.name').bind(month).all<any>()).results.filter((p) => users.has(p.user_id));
    if (url.searchParams.get('format') === 'csv') return csv([
      ['Họ tên', 'Ngày công', 'Lần muộn', 'Giờ dạy', 'Lương cố định', 'Lương giờ dạy', 'Phụ cấp', 'Khấu trừ', 'Thực nhận', 'Trạng thái'],
      ...rows.map((p) => [p.name, p.work_days, p.late_count, p.teaching_hours, p.base, p.teaching_pay, p.allowance, p.deduction, p.total, p.status === 'approved' ? 'Đã duyệt' : 'Chờ duyệt']),
    ], `bang-luong-${month}.csv`);
    return { month, payrolls: rows, total: rows.reduce((s, p) => s + p.total, 0) };
  });

  // CFO duyệt bảng lương.
  r.post('/api/payrolls/approve', async ({ env, me, body }) => {
    requireAny(me, R.payrollApprove, 'Chỉ CFO duyệt bảng lương.');
    const month = isMonth(body.month) ? body.month : (() => { throw bad('Tháng không hợp lệ.'); })();
    await assertMonthOpen(env, month + '-01');
    const ids: string[] | null = Array.isArray(body.ids) ? body.ids : null;
    const rows = (await env.DB.prepare("SELECT id, user_id FROM payrolls WHERE month = ? AND status = 'draft'").bind(month).all<{ id: string; user_id: string }>()).results.filter((p) => !ids || ids.includes(p.id));
    if (!rows.length) throw bad('Không có bảng lương chờ duyệt.');
    await env.DB.batch([
      ...rows.map((p) => env.DB.prepare("UPDATE payrolls SET status = 'approved', approved_by = ?, approved_at = ? WHERE id = ?").bind(me.id, now(), p.id)),
      auditStmt(env, me, 'approve', 'payroll', month, { after: { count: rows.length } }),
      ...notifyStmts(env, rows.map((p) => p.user_id), `Phiếu lương tháng ${month} đã có.`, '#/me'),
    ]);
    return { approved: rows.length };
  });

  // Phiếu lương của chính mình (chỉ bảng đã duyệt).
  r.get('/api/payslips', async ({ env, me }) => {
    const rows = await env.DB.prepare("SELECT * FROM payrolls WHERE user_id = ? AND status = 'approved' ORDER BY month DESC LIMIT 24").bind(me.id).all();
    return { payslips: rows.results };
  });

  r.get('/api/staff', async ({ env, me }) => {
    requireAny(me, ['hr', 'principal', 'vice_principal', 'branch_director', 'vice_director', 'ceo', 'cfo', 'accountant'], 'Vai trò của bạn không xem danh sách nhân sự.');
    return { staff: await staffInScope(env, me, ['hr', 'principal', 'vice_principal', 'branch_director', 'vice_director', 'ceo', 'cfo', 'accountant']) };
  });
}

export { staffInScope };
