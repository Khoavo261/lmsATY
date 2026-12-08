import { describe, expect, it } from 'vitest';
import { parseAmount, parseEntry } from '../src/agent';
import { vnToMs } from '../src/lib';
import { leaveMealResult } from '../src/meals';
import { activeRoles } from '../src/perm';

const school = { id: 's', meal_notice_hours: 12, meal_deduct_meals: 'breakfast,lunch,dinner', meal_cutoffs: '{"lunch":"09:00"}', overnight_cutoff: '16:00' };

describe('luật trừ suất khi xin nghỉ', () => {
  it('báo đủ sớm thì được trừ, muộn thì không', () => {
    // Bữa trưa 10/12 chốt 09:00, cần báo trước 12 giờ: hạn là 21:00 ngày 09/12.
    const early = leaveMealResult(school, ['2026-12-10'], vnToMs('2026-12-09', '20:59'));
    const late = leaveMealResult(school, ['2026-12-10'], vnToMs('2026-12-09', '21:01'));
    expect(early.find((m) => m.meal === 'lunch')!.deducted).toBe(true);
    expect(late.find((m) => m.meal === 'lunch')!.deducted).toBe(false);
    // Bữa tối chốt 15:00 ngày 10 → hạn 03:00 ngày 10: vẫn kịp.
    expect(late.find((m) => m.meal === 'dinner')!.deducted).toBe(true);
  });

  it('chỉ xét các bữa trường cho trừ', () => {
    const r = leaveMealResult({ ...school, meal_deduct_meals: 'lunch' }, ['2026-12-10', '2026-12-11'], 0);
    expect(r.map((m) => m.meal)).toEqual(['lunch', 'lunch']);
  });
});

describe('đọc câu thu chi', () => {
  const org = { branches: [{ id: 'b1', name: 'Hà Nội' }], schools: [{ id: 's1', branch_id: 'b1', name: 'Trường Ánh Dương' }] };

  it('số tiền viết nhiều kiểu', () => {
    expect(parseAmount('2,5 triệu')).toBe(2_500_000);
    expect(parseAmount('2tr5')).toBe(2_500_000);
    expect(parseAmount('350k')).toBe(350_000);
    expect(parseAmount('1.200.000đ')).toBe(1_200_000);
  });

  it('chi mua gạo cho trường', () => {
    const d = parseEntry('chi 2,5 triệu mua gạo cho bếp trường Ánh Dương hôm qua', org, '2026-12-08');
    expect(d.kind).toBe('out');
    expect(d.amount).toBe(2_500_000);
    expect(d.category).toBe('Thực phẩm');
    expect(d.schoolId).toBe('s1');
    expect(d.branchId).toBe('b1');
    expect(d.date).toBe('2026-12-07');
  });

  it('thiếu thông tin thì báo thiếu', () => {
    const d = parseEntry('mua bút', org, '2026-12-08');
    expect(d.missing).toContain('số tiền');
  });
});

describe('hợp đồng', () => {
  it('giáo viên hợp đồng hết hạn mất vai trò, vai trò khác giữ nguyên', () => {
    const roles = [{ role: 'contract_teacher', scope_type: 'school', scope_id: 's' }, { role: 'advisor', scope_type: 'school', scope_id: 's' }] as any;
    expect(activeRoles(roles, '2026-12-01', '2026-12-08').map((g) => g.role)).toEqual(['advisor']);
    expect(activeRoles(roles, '2026-12-08', '2026-12-08').length).toBe(2);
  });
});
