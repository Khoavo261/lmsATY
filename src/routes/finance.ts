// Sổ thu chi (chỉ ghi sổ, không thanh toán), nhập qua agent, khoá sổ tháng.
import { CATEGORIES, parseEntry } from '../agent';
import { assertMonthOpen, auditStmt } from '../audit';
import { HttpError, bad, csv, forbidden, int, isDate, isMonth, newId, notFound, now, oneOf, str, vnDate, vnMonth, type Env } from '../lib';
import { R, branchesFor, hasRole, inScope, requireAny, scopeSql, type Me } from '../perm';
import type { Router } from '../router';

const MAX_RECEIPT = 400_000;   // ảnh chứng từ đã thu nhỏ trên máy (data URL)

function readEntry(me: Me, body: any) {
  const date = isDate(body.date) ? body.date : (() => { throw bad('Ngày không hợp lệ.'); })();
  const kind = oneOf(body.kind, ['in', 'out'] as const, 'thu / chi');
  const amount = int(body.amount, 'Số tiền', { min: 1, max: 100_000_000_000 });
  const category = str(body.category, 'danh mục', { max: 80 });
  const branchId = str(body.branchId, 'chi nhánh', { max: 64 });
  const schoolId = body.schoolId || null;
  if (!me.org.branches.some((b) => b.id === branchId)) throw bad('Không có chi nhánh này.');
  if (schoolId && !me.org.schools.some((s) => s.id === schoolId && s.branch_id === branchId)) throw bad('Trường không thuộc chi nhánh đã chọn.');
  if (!inScope(branchesFor(me, R.ledgerWrite), branchId)) throw forbidden('Bạn không ghi sổ cho chi nhánh này.');
  const note = str(body.note, 'ghi chú', { max: 1000, optional: true }) || null;
  let receipt: string | null = null;
  if (body.receipt) {
    if (typeof body.receipt !== 'string' || !/^data:image\/(jpeg|png|webp);base64,/.test(body.receipt)) throw bad('Ảnh chứng từ không hợp lệ.');
    if (body.receipt.length > MAX_RECEIPT) throw bad('Ảnh chứng từ lớn quá (tối đa ~300 KB sau khi thu nhỏ).');
    receipt = body.receipt;
  }
  return { date, kind, amount, category, branchId, schoolId, note, receipt };
}

async function ledgerRow(env: Env, me: Me, id: string) {
  const row = await env.DB.prepare('SELECT * FROM ledger WHERE id = ?').bind(id).first<any>();
  if (!row) throw notFound();
  if (!inScope(branchesFor(me, R.ledgerWrite), row.branch_id)) throw forbidden('Bạn không sửa sổ của chi nhánh này.');
  return row;
}

export function registerFinance(r: Router) {
  r.get('/api/ledger/categories', () => ({ categories: [...CATEGORIES.map((c) => c.name), 'Khác'] }));

  r.get('/api/ledger', async ({ env, me, url }) => {
    requireAny(me, R.ledgerView, 'Vai trò của bạn không xem sổ thu chi.');
    const to = url.searchParams.get('to') ?? vnDate();
    const from = url.searchParams.get('from') ?? to.slice(0, 7) + '-01';
    if (!isDate(from) || !isDate(to)) throw bad('Ngày không hợp lệ.');
    const [where, args] = scopeSql('l.branch_id', branchesFor(me, R.ledgerView));
    const filters: string[] = [];
    const fargs: string[] = [];
    for (const [k, col] of [['branchId', 'l.branch_id'], ['schoolId', 'l.school_id'], ['kind', 'l.kind'], ['category', 'l.category']] as const) {
      const v = url.searchParams.get(k);
      if (v) { filters.push(`${col} = ?`); fargs.push(v); }
    }
    const rows = await env.DB.prepare(
      `SELECT l.id, l.date, l.kind, l.amount, l.category, l.branch_id, l.school_id, l.note, l.source, l.created_at, (l.receipt IS NOT NULL) AS has_receipt,
        u.name AS creator, b.name AS branch_name, s.name AS school_name
       FROM ledger l JOIN users u ON u.id = l.created_by JOIN branches b ON b.id = l.branch_id LEFT JOIN schools s ON s.id = l.school_id
       WHERE l.date BETWEEN ? AND ? AND ${where} ${filters.map((f) => 'AND ' + f).join(' ')} ORDER BY l.date DESC, l.created_at DESC LIMIT 2000`,
    ).bind(from, to, ...args, ...fargs).all<any>();
    const totals = rows.results.reduce((t, x) => { t[x.kind as 'in' | 'out'] += x.amount; return t; }, { in: 0, out: 0 });
    if (url.searchParams.get('format') === 'csv') return csv([
      ['Ngày', 'Thu/Chi', 'Số tiền', 'Danh mục', 'Chi nhánh', 'Trường', 'Ghi chú', 'Người nhập', 'Nguồn'],
      ...rows.results.map((x) => [x.date, x.kind === 'in' ? 'Thu' : 'Chi', x.amount, x.category, x.branch_name, x.school_name ?? '', x.note ?? '', x.creator, x.source === 'agent' ? 'Agent' : 'Nhập tay']),
    ], `so-thu-chi-${from}-${to}.csv`);
    return { from, to, entries: rows.results, totals, canWrite: hasRole(me, R.ledgerWrite) };
  });

  r.get('/api/ledger/:id/receipt', async ({ env, me, params }) => {
    const row = await env.DB.prepare('SELECT branch_id, receipt FROM ledger WHERE id = ?').bind(params.id).first<any>();
    if (!row?.receipt) throw notFound('Không có ảnh chứng từ.');
    if (!inScope(branchesFor(me, R.ledgerView), row.branch_id)) throw forbidden();
    return { receipt: row.receipt };
  });

  r.post('/api/ledger', async ({ env, me, body }) => {
    const e = readEntry(me, body);
    await assertMonthOpen(env, e.date);
    const id = newId();
    const source = body.source === 'agent' ? 'agent' : 'manual';
    await env.DB.batch([
      env.DB.prepare('INSERT INTO ledger (id, date, kind, amount, category, branch_id, school_id, note, receipt, source, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind(id, e.date, e.kind, e.amount, e.category, e.branchId, e.schoolId, e.note, e.receipt, source, me.id, now()),
      auditStmt(env, me, 'create', 'ledger', id, { after: { ...e, receipt: !!e.receipt, source }, branchId: e.branchId, schoolId: e.schoolId }),
    ]);
    return { id };
  });

  r.patch('/api/ledger/:id', async ({ env, me, params, body }) => {
    const before = await ledgerRow(env, me, params.id!);
    await assertMonthOpen(env, before.date);
    const e = readEntry(me, { ...before, branchId: before.branch_id, schoolId: before.school_id, receipt: body.receipt === undefined ? before.receipt : body.receipt, ...body });
    await assertMonthOpen(env, e.date);
    await env.DB.batch([
      env.DB.prepare('UPDATE ledger SET date=?, kind=?, amount=?, category=?, branch_id=?, school_id=?, note=?, receipt=? WHERE id=?')
        .bind(e.date, e.kind, e.amount, e.category, e.branchId, e.schoolId, e.note, e.receipt, before.id),
      auditStmt(env, me, 'update', 'ledger', before.id, { before: { ...before, receipt: !!before.receipt }, after: { ...e, receipt: !!e.receipt }, branchId: e.branchId, schoolId: e.schoolId }),
    ]);
    return { ok: true };
  });

  r.delete('/api/ledger/:id', async ({ env, me, params }) => {
    const before = await ledgerRow(env, me, params.id!);
    await assertMonthOpen(env, before.date);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM ledger WHERE id = ?').bind(before.id),
      auditStmt(env, me, 'delete', 'ledger', before.id, { before: { ...before, receipt: !!before.receipt }, branchId: before.branch_id, schoolId: before.school_id }),
    ]);
    return { ok: true };
  });

  // Đọc một câu thành phiếu nháp (chưa lưu). Giới hạn lượt theo người / ngày.
  r.post('/api/ledger/parse', async ({ env, me, body }) => {
    requireAny(me, R.ledgerWrite, 'Vai trò của bạn không ghi sổ thu chi.');
    const text = str(body.text, 'câu mô tả', { max: 300 });
    const limit = Number(env.AGENT_DAILY_LIMIT ?? 50) || 50;
    const today = vnDate();
    const used = await env.DB.prepare('SELECT count FROM agent_usage WHERE user_id = ? AND date = ?').bind(me.id, today).first<{ count: number }>();
    if ((used?.count ?? 0) >= limit) throw new HttpError(429, `Hôm nay bạn đã dùng hết ${limit} lượt nhập qua agent. Nhập tay hoặc chờ ngày mai.`, 'limit');
    await env.DB.prepare('INSERT INTO agent_usage (user_id, date, count) VALUES (?, ?, 1) ON CONFLICT (user_id, date) DO UPDATE SET count = count + 1').bind(me.id, today).run();
    const allowed = branchesFor(me, R.ledgerWrite);
    const org = { branches: me.org.branches.filter((b) => inScope(allowed, b.id)), schools: me.org.schools.filter((s) => inScope(allowed, s.branch_id)) };
    // Chỉ một chi nhánh trong phạm vi thì điền sẵn chi nhánh đó.
    const draft = parseEntry(text, org);
    if (!draft.branchId && org.branches.length === 1) { draft.branchId = org.branches[0]!.id; draft.missing = draft.missing.filter((m) => m !== 'chi nhánh / trường'); }
    return { draft, remaining: limit - (used?.count ?? 0) - 1 };
  });

  // Tổng thu chi theo tháng, chi nhánh, trường, danh mục.
  r.get('/api/ledger/summary', async ({ env, me, url }) => {
    requireAny(me, R.ledgerView, 'Vai trò của bạn không xem sổ thu chi.');
    const from = url.searchParams.get('from') ?? vnMonth() + '-01';
    const to = url.searchParams.get('to') ?? vnDate();
    if (!isDate(from) || !isDate(to)) throw bad('Ngày không hợp lệ.');
    const by = oneOf(url.searchParams.get('by') ?? 'month', ['month', 'branch', 'school', 'category'] as const, 'nhóm theo');
    const [where, args] = scopeSql('l.branch_id', branchesFor(me, R.ledgerView));
    const key = { month: "substr(l.date, 1, 7)", branch: 'b.name', school: "IFNULL(s.name, '(chi nhánh)')", category: 'l.category' }[by];
    const rows = await env.DB.prepare(
      `SELECT ${key} AS k, SUM(CASE WHEN l.kind = 'in' THEN l.amount ELSE 0 END) AS income, SUM(CASE WHEN l.kind = 'out' THEN l.amount ELSE 0 END) AS expense, COUNT(*) AS n
       FROM ledger l JOIN branches b ON b.id = l.branch_id LEFT JOIN schools s ON s.id = l.school_id
       WHERE l.date BETWEEN ? AND ? AND ${where} GROUP BY k ORDER BY k`,
    ).bind(from, to, ...args).all<any>();
    if (url.searchParams.get('format') === 'csv') return csv([['Nhóm', 'Thu', 'Chi', 'Chênh lệch', 'Số phiếu'], ...rows.results.map((x) => [x.k, x.income, x.expense, x.income - x.expense, x.n])], `tong-thu-chi-${by}-${from}-${to}.csv`);
    return { from, to, by, rows: rows.results };
  });

  // ---------- Khoá sổ tháng ----------
  r.get('/api/month-locks', async ({ env, me }) => {
    requireAny(me, [...R.monthLock, 'hr', 'principal', 'vice_principal', 'branch_director'], 'Vai trò của bạn không xem khoá sổ.');
    const rows = await env.DB.prepare('SELECT m.*, u.name AS locked_by_name FROM month_locks m JOIN users u ON u.id = m.locked_by ORDER BY month DESC').all();
    return { locks: rows.results };
  });
  r.post('/api/month-locks', async ({ env, me, body }) => {
    requireAny(me, R.monthLock, 'Chỉ Kế toán / CFO / CEO khoá sổ tháng.');
    // Kế toán chỉ của một chi nhánh không khoá sổ chung cho mọi chi nhánh.
    if (branchesFor(me, R.monthLock) !== 'all') throw forbidden('Khoá sổ áp dụng cho mọi chi nhánh: cần Kế toán toàn hệ thống, CFO hoặc CEO.');
    const month = isMonth(body.month) ? body.month : (() => { throw bad('Tháng không hợp lệ.'); })();
    if (month >= vnMonth()) throw bad('Chỉ khoá sổ tháng đã kết thúc.');
    if (await env.DB.prepare('SELECT 1 FROM month_locks WHERE month = ?').bind(month).first()) throw bad('Tháng này đã khoá.');
    const pending = await env.DB.prepare("SELECT COUNT(*) AS n FROM payrolls WHERE month = ? AND status = 'draft'").bind(month).first<{ n: number }>();
    if ((pending?.n ?? 0) > 0 && body.force !== true) throw new HttpError(409, `Còn ${pending!.n} phiếu lương tháng này chưa được CFO duyệt.`, 'pending_payroll');
    await env.DB.batch([
      env.DB.prepare('INSERT INTO month_locks (month, locked_by, locked_at) VALUES (?,?,?)').bind(month, me.id, now()),
      auditStmt(env, me, 'lock', 'month', month),
    ]);
    return { ok: true };
  });
  r.delete('/api/month-locks/:month', async ({ env, me, params }) => {
    requireAny(me, ['ceo'], 'Chỉ CEO mở lại sổ đã khoá.');
    await env.DB.batch([
      env.DB.prepare('DELETE FROM month_locks WHERE month = ?').bind(params.month),
      auditStmt(env, me, 'unlock', 'month', params.month!),
    ]);
    return { ok: true };
  });
}

