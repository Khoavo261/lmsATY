// Nhật ký thao tác; báo cáo cho ATY (tổng quan CEO / CFO, chuyên cần, suất ăn, công); báo cáo về con cho phụ huynh.
import { studentAccess } from '../access';
import { bad, csv, isDate, isMonth, vnDate, vnMonth, type Env } from '../lib';
import { mealRoster } from '../meals';
import { R, ROLE_LABEL, branchesFor, inScope, requireAny, schoolsFor, scopeSql } from '../perm';
import type { Router } from '../router';
import { timesheet } from './staff';

const ENTITY_LABEL: Record<string, string> = {
  ledger: 'Thu chi', attendance: 'Điểm danh', timeclock: 'Chấm công', meal: 'Suất ăn', user: 'Tài khoản', student: 'Học viên',
  leave: 'Đơn nghỉ', overnight: 'Ở lại T7, CN', dinner: 'Đăng ký ăn tối', payroll: 'Lương', salary_config: 'Cấu hình lương', month: 'Khoá sổ', class: 'Lớp',
  schedule: 'Lịch học', school: 'Trường', branch: 'Chi nhánh', room: 'Phòng', menu: 'Thực đơn', shift: 'Ca làm', staff_request: 'Đơn nhân sự', comment: 'Nhận xét', assessment: 'Chấm điểm', lesson_report: 'Báo bài', announcement: 'Thông báo phụ huynh',
};

function monthRange(url: URL) {
  const month = url.searchParams.get('month');
  if (month) { if (!isMonth(month)) throw bad('Tháng không hợp lệ.'); return { from: month + '-01', to: month + '-31' }; }
  const to = url.searchParams.get('to') ?? vnDate();
  const from = url.searchParams.get('from') ?? to.slice(0, 7) + '-01';
  if (!isDate(from) || !isDate(to)) throw bad('Ngày không hợp lệ.');
  return { from, to };
}

/** Tỉ lệ chuyên cần theo trường trong khoảng ngày. */
async function attendanceBySchool(env: Env, schoolIds: 'all' | string[], from: string, to: string) {
  const [where, args] = scopeSql('c.school_id', schoolIds);
  const rows = await env.DB.prepare(
    `SELECT c.school_id, a.status, COUNT(*) AS n FROM attendance a JOIN lessons l ON l.id = a.lesson_id JOIN classes c ON c.id = l.class_id
     WHERE l.date BETWEEN ? AND ? AND ${where} GROUP BY c.school_id, a.status`,
  ).bind(from, to, ...args).all<{ school_id: string; status: string; n: number }>();
  const by = new Map<string, Record<string, number>>();
  for (const r of rows.results) { const v = by.get(r.school_id) ?? {}; v[r.status] = r.n; by.set(r.school_id, v); }
  return by;
}

export function registerReports(r: Router) {
  // ---------- Nhật ký: CEO, CFO thấy hết; GĐ chi nhánh thấy chi nhánh mình ----------
  r.get('/api/audit', async ({ env, me, url }) => {
    requireAny(me, R.audit, 'Chỉ CEO, CFO, GĐ chi nhánh xem nhật ký.');
    const { from, to } = monthRange(url);
    const scope = branchesFor(me, R.audit);
    const filters: string[] = [];
    const args: (string | number)[] = [Date.parse(from + 'T00:00:00+07:00'), Date.parse(to + 'T23:59:59+07:00')];
    if (scope !== 'all') { filters.push(`a.branch_id IN (${scope.map(() => '?').join(',') || "''"})`); args.push(...scope); }
    for (const [k, col] of [['entity', 'a.entity'], ['userId', 'a.user_id'], ['branchId', 'a.branch_id'], ['schoolId', 'a.school_id']] as const) {
      const v = url.searchParams.get(k);
      if (v) { filters.push(`${col} = ?`); args.push(v); }
    }
    const rows = await env.DB.prepare(
      `SELECT a.*, u.name AS user_name, s.name AS school_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN schools s ON s.id = a.school_id
       WHERE a.at BETWEEN ? AND ? ${filters.map((f) => 'AND ' + f).join(' ')} ORDER BY a.at DESC LIMIT 1000`,
    ).bind(...args).all<any>();
    // Tên của những mã (người, học viên, lớp, phòng…) xuất hiện trong nhật ký, để màn hình hiện tên thay cho mã.
    const ids = new Set<string>();
    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
    const walk = (v: unknown) => {
      if (typeof v === 'string') { if (UUID.test(v)) ids.add(v); }
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    for (const x of rows.results) {
      walk(x.entity_id);
      for (const raw of [x.before, x.after]) if (raw) { try { walk(JSON.parse(raw)); } catch { /* bản ghi cũ không phải JSON */ } }
    }
    const names: Record<string, string> = {};
    for (const b of me.org.branches) names[b.id] = b.name;
    for (const s of me.org.schools) names[s.id] = s.name;
    const list = [...ids].filter((id) => !names[id]);
    for (let i = 0; i < list.length; i += 80) {
      const part = list.slice(i, i + 80);
      const marks = part.map(() => '?').join(',');
      const found = await env.DB.batch<{ id: string; name: string }>(['users', 'students', 'classes', 'rooms'].map((t) => env.DB.prepare(`SELECT id, name FROM ${t} WHERE id IN (${marks})`).bind(...part)));
      for (const res of found) for (const row of res.results) names[row.id] = row.name;
    }
    return {
      from, to, entities: ENTITY_LABEL, roles: ROLE_LABEL, names,
      // Đăng nhập được ghi trước khi có phiên nên không có người thao tác: lấy tên chính tài khoản đó.
      entries: rows.results.map((x) => ({ ...x, entity_label: ENTITY_LABEL[x.entity] ?? x.entity, user_name: x.user_name ?? (x.entity === 'user' && x.entity_id ? names[x.entity_id] ?? null : null) })),
    };
  });

  // ---------- Tổng quan CEO / CFO / GĐ chi nhánh ----------
  r.get('/api/reports/overview', async ({ env, me, url }) => {
    requireAny(me, ['ceo', 'cfo', 'branch_director', 'vice_director', 'principal', 'vice_principal'], 'Vai trò của bạn không xem tổng quan.');
    const { from, to } = monthRange(url);
    const schools = schoolsFor(me, ['ceo', 'cfo', 'branch_director', 'vice_director', 'principal', 'vice_principal']);
    const branches = branchesFor(me, ['ceo', 'cfo', 'branch_director', 'vice_director']);
    const att = await attendanceBySchool(env, schools, from, to);
    const [lw, la] = scopeSql('branch_id', branches === 'all' ? 'all' : branches);
    const ledger = (await env.DB.prepare(
      `SELECT branch_id, school_id, SUM(CASE WHEN kind='in' THEN amount ELSE 0 END) AS income, SUM(CASE WHEN kind='out' THEN amount ELSE 0 END) AS expense
       FROM ledger WHERE date BETWEEN ? AND ? AND ${lw} GROUP BY branch_id, school_id`,
    ).bind(from, to, ...la).all<any>()).results;
    const [mw, ma] = scopeSql('s.school_id', schools);
    const served = (await env.DB.prepare(`SELECT s.school_id, ms.meal, COUNT(*) AS n FROM meal_served ms JOIN students s ON s.id = ms.student_id WHERE ms.date BETWEEN ? AND ? AND ${mw} GROUP BY s.school_id, ms.meal`).bind(from, to, ...ma).all<any>()).results;
    const locks = (await env.DB.prepare(`SELECT school_id, meal, SUM(count) AS n FROM meal_locks s WHERE date BETWEEN ? AND ? AND ${mw} GROUP BY school_id, meal`).bind(from, to, ...ma).all<any>()).results;
    const students = (await env.DB.prepare(`SELECT school_id, COUNT(*) AS n FROM students s WHERE status = 'active' AND ${mw} GROUP BY school_id`).bind(...ma).all<any>()).results;
    const clock = (await env.DB.prepare(`SELECT school_id, COUNT(DISTINCT user_id || date) AS n FROM timeclock s WHERE kind = 'in' AND date BETWEEN ? AND ? AND ${mw} GROUP BY school_id`).bind(from, to, ...ma).all<any>()).results;
    const lv = branchesFor(me, R.ledgerView);
    const showMoney = lv === 'all' || lv.length > 0;
    const list = me.org.schools.filter((s) => inScope(schools, s.id)).map((s) => {
      const a = att.get(s.id) ?? {};
      const total = (a.present ?? 0) + (a.late ?? 0) + (a.excused ?? 0) + (a.absent ?? 0);
      const l = ledger.filter((x) => x.school_id === s.id);
      return {
        schoolId: s.id, school: s.name, branchId: s.branch_id, branch: me.org.branches.find((b) => b.id === s.branch_id)?.name ?? '',
        students: students.find((x) => x.school_id === s.id)?.n ?? 0,
        attendance: { total, present: a.present ?? 0, late: a.late ?? 0, excused: a.excused ?? 0, absent: a.absent ?? 0, rate: total ? Math.round(((a.present ?? 0) + (a.late ?? 0)) / total * 1000) / 10 : null },
        meals: { served: served.filter((x) => x.school_id === s.id).reduce((t, x) => t + x.n, 0), planned: locks.filter((x) => x.school_id === s.id).reduce((t, x) => t + x.n, 0) },
        staffDays: clock.find((x) => x.school_id === s.id)?.n ?? 0,
        money: showMoney ? { income: l.reduce((t, x) => t + x.income, 0), expense: l.reduce((t, x) => t + x.expense, 0) } : null,
      };
    });
    const branchMoney = showMoney ? me.org.branches.filter((b) => inScope(branches, b.id)).map((b) => {
      const l = ledger.filter((x) => x.branch_id === b.id);
      return { branchId: b.id, branch: b.name, income: l.reduce((t, x) => t + x.income, 0), expense: l.reduce((t, x) => t + x.expense, 0) };
    }) : [];
    if (url.searchParams.get('format') === 'csv') return csv([
      ['Chi nhánh', 'Trường', 'Học viên', 'Lượt điểm danh', 'Chuyên cần (%)', 'Vắng không phép', 'Suất đã phát', 'Suất đã chốt', 'Công nhân sự (lượt)', 'Thu', 'Chi'],
      ...list.map((x) => [x.branch, x.school, x.students, x.attendance.total, x.attendance.rate ?? '', x.attendance.absent, x.meals.served, x.meals.planned, x.staffDays, x.money?.income ?? '', x.money?.expense ?? '']),
    ], `tong-quan-${from}-${to}.csv`);
    return { from, to, schools: list, branches: branchMoney };
  });

  // ---------- Chuyên cần lớp / học viên ----------
  r.get('/api/reports/attendance', async ({ env, me, url }) => {
    requireAny(me, [...R.reports, 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher'], 'Vai trò của bạn không xem báo cáo chuyên cần.');
    const { from, to } = monthRange(url);
    const schoolId = url.searchParams.get('schoolId');
    const classId = url.searchParams.get('classId');
    const scope = schoolsFor(me, [...R.orgView, 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher']);
    const [where, args] = scopeSql('c.school_id', scope);
    const rows = await env.DB.prepare(
      `SELECT c.id AS class_id, c.name AS class_name, c.school_id, s.id AS student_id, s.code, s.name AS student_name, a.status, COUNT(*) AS n
       FROM attendance a JOIN lessons l ON l.id = a.lesson_id JOIN classes c ON c.id = l.class_id JOIN students s ON s.id = a.student_id
       WHERE l.date BETWEEN ? AND ? AND ${where} ${schoolId ? 'AND c.school_id = ?' : ''} ${classId ? 'AND c.id = ?' : ''}
       GROUP BY c.id, s.id, a.status ORDER BY c.name, s.name`,
    ).bind(from, to, ...args, ...(schoolId ? [schoolId] : []), ...(classId ? [classId] : [])).all<any>();
    const by = new Map<string, any>();
    for (const x of rows.results) {
      const k = x.class_id + ':' + x.student_id;
      const v = by.get(k) ?? { classId: x.class_id, className: x.class_name, studentId: x.student_id, code: x.code, name: x.student_name, present: 0, late: 0, excused: 0, absent: 0 };
      v[x.status] = x.n;
      by.set(k, v);
    }
    const students = [...by.values()].map((v) => { const t = v.present + v.late + v.excused + v.absent; return { ...v, total: t, rate: t ? Math.round((v.present + v.late) / t * 1000) / 10 : null }; });
    const classes = new Map<string, any>();
    for (const s of students) {
      const c = classes.get(s.classId) ?? { classId: s.classId, className: s.className, students: 0, present: 0, late: 0, excused: 0, absent: 0, total: 0 };
      c.students++; c.present += s.present; c.late += s.late; c.excused += s.excused; c.absent += s.absent; c.total += s.total;
      classes.set(s.classId, c);
    }
    if (url.searchParams.get('format') === 'csv') return csv([
      ['Lớp', 'Mã HV', 'Học viên', 'Có mặt', 'Đi muộn', 'Vắng có phép', 'Vắng không phép', 'Tổng buổi', 'Chuyên cần (%)'],
      ...students.map((s) => [s.className, s.code, s.name, s.present, s.late, s.excused, s.absent, s.total, s.rate ?? '']),
    ], `chuyen-can-${from}-${to}.csv`);
    return { from, to, classes: [...classes.values()].map((c) => ({ ...c, rate: c.total ? Math.round((c.present + c.late) / c.total * 1000) / 10 : null })), students };
  });

  // ---------- Suất ăn theo ngày trong kỳ ----------
  r.get('/api/reports/meals', async ({ env, me, url }) => {
    requireAny(me, R.kitchenView, 'Vai trò của bạn không xem báo cáo suất ăn.');
    const { from, to } = monthRange(url);
    const schoolId = url.searchParams.get('schoolId');
    if (!schoolId || !inScope(schoolsFor(me, R.kitchenView), schoolId)) throw bad('Chọn trường.');
    const days = [];
    for (let d = from; d <= to && d <= vnDate(); d = new Date(Date.parse(d) + 86400_000).toISOString().slice(0, 10)) {
      const roster = await mealRoster(env, schoolId, d);
      days.push({ date: d, breakfast: roster.breakfast.length, lunch: roster.lunch.length, dinner: roster.dinner.length,
        served: roster.breakfast.filter((x) => x.served).length + roster.lunch.filter((x) => x.served).length + roster.dinner.filter((x) => x.served).length });
      if (days.length >= 31) break;
    }
    if (url.searchParams.get('format') === 'csv') return csv([['Ngày', 'Sáng', 'Trưa', 'Tối', 'Đã phát'], ...days.map((d) => [d.date, d.breakfast, d.lunch, d.dinner, d.served])], `suat-an-${from}-${to}.csv`);
    return { from, to, days };
  });

  // ---------- Báo cáo về con: chuyên cần, bữa ăn, nhận xét ----------
  r.get('/api/students/:id/report', async ({ env, me, params, url }) => {
    const { student } = await studentAccess(env, me, params.id!);
    const month = url.searchParams.get('month') ?? vnMonth();
    if (!isMonth(month)) throw bad('Tháng không hợp lệ.');
    const [att, served, cancelled, comments] = await env.DB.batch([
      env.DB.prepare('SELECT a.status, COUNT(*) AS n FROM attendance a JOIN lessons l ON l.id = a.lesson_id WHERE a.student_id = ? AND l.date LIKE ? GROUP BY a.status').bind(student.id, month + '-%'),
      env.DB.prepare('SELECT meal, COUNT(*) AS n FROM meal_served WHERE student_id = ? AND date LIKE ? GROUP BY meal').bind(student.id, month + '-%'),
      env.DB.prepare('SELECT COUNT(*) AS n FROM meal_cancels WHERE student_id = ? AND date LIKE ?').bind(student.id, month + '-%'),
      env.DB.prepare("SELECT c.period, c.title, c.body, u.name AS author, c.created_at FROM comments c JOIN users u ON u.id = c.author_id WHERE c.student_id = ? AND (c.period = ? OR c.period LIKE ?) ORDER BY c.created_at DESC").bind(student.id, month, month.slice(0, 4) + '-W%'),
    ]);
    const a = Object.fromEntries((att!.results as any[]).map((x) => [x.status, x.n]));
    const total = (a.present ?? 0) + (a.late ?? 0) + (a.excused ?? 0) + (a.absent ?? 0);
    return {
      student: { id: student.id, name: student.name, code: student.code }, month,
      attendance: { present: a.present ?? 0, late: a.late ?? 0, excused: a.excused ?? 0, absent: a.absent ?? 0, total, rate: total ? Math.round(((a.present ?? 0) + (a.late ?? 0)) / total * 1000) / 10 : null },
      meals: { served: Object.fromEntries((served!.results as any[]).map((x) => [x.meal, x.n])), cancelled: (cancelled!.results[0] as any)?.n ?? 0 },
      comments: comments!.results,
    };
  });

  // ---------- Công và lương nhân sự (tổng hợp) ----------
  r.get('/api/reports/staff', async ({ env, me, url }) => {
    requireAny(me, ['hr', 'cfo', 'ceo'], 'Chỉ Nhân sự / CFO / CEO xem báo cáo nhân sự.');
    const month = url.searchParams.get('month') ?? vnMonth();
    if (!isMonth(month)) throw bad('Tháng không hợp lệ.');
    const pay = (await env.DB.prepare('SELECT p.*, u.name FROM payrolls p JOIN users u ON u.id = p.user_id WHERE p.month = ? ORDER BY u.name').bind(month).all<any>()).results;
    const out = [];
    for (const p of pay) out.push({ name: p.name, ...(await timesheet(env, p.user_id, month)).summary, teachingHours: p.teaching_hours, total: p.total, status: p.status });
    if (url.searchParams.get('format') === 'csv') return csv([['Họ tên', 'Ngày công', 'Nghỉ phép', 'Muộn', 'Về sớm', 'Giờ dạy', 'Thực nhận', 'Trạng thái'], ...out.map((x) => [x.name, x.workDays, x.leaveDays, x.lateCount, x.earlyCount, x.teachingHours, x.total, x.status === 'approved' ? 'Đã duyệt' : 'Chờ duyệt'])], `cong-luong-${month}.csv`);
    return { month, rows: out };
  });
}

