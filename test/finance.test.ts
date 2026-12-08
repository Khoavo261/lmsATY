import { describe, expect, it } from 'vitest';
import { api, user, vnToday, world } from './helpers';

const lastMonth = () => { const [y, m] = vnToday().slice(0, 7).split('-').map(Number); return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, '0')}`; };

describe('sổ thu chi', () => {
  it('Kế toán ghi sổ; Hiệu trưởng không ghi được', async () => {
    const w = await world();
    const acc = await user(w.ceo, [{ role: 'accountant', scopeType: 'branch', scopeId: w.branch }]);
    const pr = await user(w.ceo, [{ role: 'principal', scopeType: 'school', scopeId: w.schoolA }]);
    const entry = { date: vnToday(), kind: 'out', amount: 500000, category: 'Thực phẩm', branchId: w.branch, schoolId: w.schoolA };
    expect((await api('/api/ledger', { body: entry, cookie: acc.cookie })).status).toBe(200);
    expect((await api('/api/ledger', { body: entry, cookie: pr.cookie })).status).toBe(403);
    const list = await api('/api/ledger', { cookie: acc.cookie });
    expect(list.data.totals.out).toBeGreaterThanOrEqual(500000);
  });

  it('nhập bằng câu: giới hạn lượt mỗi ngày', async () => {
    const w = await world();
    const acc = await user(w.ceo, [{ role: 'accountant', scopeType: 'branch', scopeId: w.branch }]);
    for (let i = 0; i < 3; i++) {
      const r = await api('/api/ledger/parse', { body: { text: 'chi 300k mua rau' }, cookie: acc.cookie });
      expect(r.status).toBe(200);
      expect(r.data.draft.branchId).toBe(w.branch);
    }
    expect((await api('/api/ledger/parse', { body: { text: 'chi 300k mua rau' }, cookie: acc.cookie })).status).toBe(429);
  });

  it('khoá sổ tháng chặn sửa; chỉ CEO mở lại', async () => {
    const w = await world();
    const cfo = await user(w.ceo, [{ role: 'cfo', scopeType: 'all' }]);
    const acc = await user(w.ceo, [{ role: 'accountant', scopeType: 'all' }]);
    const month = lastMonth();
    const entry = { date: month + '-15', kind: 'in', amount: 1000000, category: 'Học phí, đóng góp', branchId: w.branch };
    const e = await api('/api/ledger', { body: entry, cookie: acc.cookie });
    expect(e.status).toBe(200);
    const lock = await api('/api/month-locks', { body: { month, force: true }, cookie: cfo.cookie });
    expect(lock.status).toBe(200);
    expect((await api('/api/ledger', { body: entry, cookie: acc.cookie })).status).toBe(423);
    expect((await api('/api/ledger/' + e.data.id, { method: 'DELETE', cookie: acc.cookie })).status).toBe(423);
    expect((await api('/api/month-locks/' + month, { method: 'DELETE', cookie: cfo.cookie })).status).toBe(403);
    expect((await api('/api/month-locks/' + month, { method: 'DELETE', cookie: w.ceo })).status).toBe(200);
    expect((await api('/api/ledger/' + e.data.id, { method: 'DELETE', cookie: acc.cookie })).status).toBe(200);
  });
});

describe('lương', () => {
  it('Nhân sự lập, CFO duyệt, nhân viên thấy phiếu', async () => {
    const w = await world();
    const hr = await user(w.ceo, [{ role: 'hr', scopeType: 'all' }]);
    const cfo = await user(w.ceo, [{ role: 'cfo', scopeType: 'all' }]);
    const t = await user(w.ceo, [{ role: 'teacher', scopeType: 'school', scopeId: w.schoolA }]);
    const month = vnToday().slice(0, 7);
    expect((await api('/api/salary-configs/' + t.id, { body: { kind: 'fixed', base: 10_000_000, allowance: 500_000, deduction: 0, standardDays: 26 }, cookie: hr.cookie })).status).toBe(200);
    const gen = await api('/api/payrolls/generate', { body: { month }, cookie: hr.cookie });
    expect(gen.status).toBe(200);
    expect(gen.data.count).toBeGreaterThanOrEqual(1);
    const list = await api('/api/payrolls?month=' + month, { cookie: hr.cookie });
    const mine = list.data.payrolls.find((p: any) => p.user_id === t.id);
    expect(mine.status).toBe('draft');
    expect(mine.total).toBe(500_000); // chưa có ngày công: chỉ phụ cấp
    expect((await api('/api/payrolls/approve', { body: { month }, cookie: hr.cookie })).status).toBe(403);
    expect((await api('/api/payslips', { cookie: t.cookie })).data.payslips.length).toBe(0);
    expect((await api('/api/payrolls/approve', { body: { month }, cookie: cfo.cookie })).status).toBe(200);
    expect((await api('/api/payslips', { cookie: t.cookie })).data.payslips.length).toBe(1);
  });

  it('chấm công QR: mã đúng vào được, mã sai bị từ chối', async () => {
    const w = await world();
    const pr = await user(w.ceo, [{ role: 'principal', scopeType: 'school', scopeId: w.schoolA }]);
    const t = await user(w.ceo, [{ role: 'teacher', scopeType: 'school', scopeId: w.schoolA }]);
    expect((await api('/api/clock/qr?schoolId=' + w.schoolA, { cookie: t.cookie })).status).toBe(403);
    const qr = await api('/api/clock/qr?schoolId=' + w.schoolA, { cookie: pr.cookie });
    expect((await api('/api/clock', { body: { kind: 'in', schoolId: w.schoolA, code: 'sai' }, cookie: t.cookie })).status).toBe(400);
    expect((await api('/api/clock', { body: { kind: 'in', schoolId: w.schoolA }, cookie: t.cookie })).status).toBe(400);
    const ok = await api('/api/clock', { body: { kind: 'in', schoolId: w.schoolA, code: qr.data.code }, cookie: t.cookie });
    expect(ok.status).toBe(200);
    expect(ok.data.method).toBe('qr');
  });
});
