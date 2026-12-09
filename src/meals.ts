// Tính suất ăn. Quy ước:
//  - Bữa trưa: học viên đang học, có buổi học trong ngày.
//  - Bữa tối ngày D và bữa sáng ngày D+1: học viên nội trú được duyệt ở lại ngày D (Thứ Bảy, Chủ nhật).
//  - Bữa tối ngày D: thêm học viên bán trú được phụ huynh đăng ký ăn tối.
//  - Trừ đi các bữa đã huỷ (đơn nghỉ báo đủ sớm theo luật trừ suất của trường).
import { addDays, vnToMs, weekday, type Env } from './lib';

export const MEALS = ['breakfast', 'lunch', 'dinner'] as const;
export type Meal = (typeof MEALS)[number];
export const MEAL_LABEL: Record<Meal, string> = { breakfast: 'bữa sáng', lunch: 'bữa trưa', dinner: 'bữa tối' };

export interface SchoolRules { id: string; meal_notice_hours: number; meal_deduct_meals: string; meal_cutoffs: string; overnight_cutoff: string }
export const cutoffs = (s: SchoolRules): Record<Meal, string> => ({ breakfast: '06:00', lunch: '09:00', dinner: '15:00', ...JSON.parse(s.meal_cutoffs || '{}') });

/**
 * Luật trừ suất: bữa thuộc danh sách được trừ, và đơn gửi trước giờ chốt bữa đó ít nhất N giờ → được trừ.
 * Trả kết quả từng bữa để báo phụ huynh.
 */
export function leaveMealResult(school: SchoolRules, dates: string[], sentAt: number) {
  const deductible = new Set(school.meal_deduct_meals.split(',').map((m) => m.trim()).filter(Boolean));
  const cut = cutoffs(school);
  const out: { date: string; meal: Meal; deducted: boolean }[] = [];
  for (const date of dates) {
    for (const meal of MEALS) {
      if (!deductible.has(meal)) continue;
      const deadline = vnToMs(date, cut[meal]) - school.meal_notice_hours * 3600_000;
      out.push({ date, meal, deducted: sentAt <= deadline });
    }
  }
  return out;
}

export interface MealRow { studentId: string; name: string; code: string; classId: string | null; className: string; served: boolean; extra: boolean }

/** Danh sách học viên ăn từng bữa của một trường trong ngày. */
export async function mealRoster(env: Env, schoolId: string, date: string): Promise<Record<Meal, MealRow[]>> {
  const wd = weekday(date);
  const [lunchRows, dinnerRows, breakfastRows, cancels, served, dinnerSignups] = await env.DB.batch([
    // Học viên có lịch học trong ngày (lớp có lịch lặp đúng thứ, còn hiệu lực).
    env.DB.prepare(
      `SELECT s.id, s.name, s.code, MIN(c.name) AS class_name, MIN(c.id) AS class_id FROM students s
       JOIN class_students cs ON cs.student_id = s.id JOIN classes c ON c.id = cs.class_id
       WHERE s.school_id = ?1 AND s.status = 'active' AND EXISTS (
         SELECT 1 FROM schedules sc WHERE sc.class_id = c.id AND sc.weekday = ?2 AND sc.valid_from <= ?3 AND (sc.valid_to IS NULL OR sc.valid_to >= ?3))
       GROUP BY s.id`,
    ).bind(schoolId, wd, date),
    env.DB.prepare(overnightSql).bind(schoolId, date),
    env.DB.prepare(overnightSql).bind(schoolId, addDays(date, -1)),
    env.DB.prepare('SELECT mc.student_id, mc.meal FROM meal_cancels mc JOIN students s ON s.id = mc.student_id WHERE s.school_id = ? AND mc.date = ?').bind(schoolId, date),
    env.DB.prepare('SELECT ms.student_id, ms.meal FROM meal_served ms JOIN students s ON s.id = ms.student_id WHERE s.school_id = ? AND ms.date = ?').bind(schoolId, date),
    env.DB.prepare(dinnerSql).bind(schoolId, date),
  ]);
  // Bữa tối: học viên ở lại (đã duyệt) và học viên bán trú đăng ký ăn tối; mỗi em một suất.
  const dinner = new Map<string, any>();
  for (const s of [...(dinnerRows!.results as any[]), ...(dinnerSignups!.results as any[])]) dinner.set(s.id, s);
  const cancelled = new Set((cancels!.results as any[]).map((c) => c.student_id + ':' + c.meal));
  const servedSet = new Set((served!.results as any[]).map((c) => c.student_id + ':' + c.meal));
  const build = (rows: any[], meal: Meal, extra: boolean) => rows
    .filter((s) => !cancelled.has(s.id + ':' + meal))
    .map((s) => ({ studentId: s.id, name: s.name, code: s.code, classId: s.class_id ?? null, className: s.class_name ?? 'Chưa xếp lớp', served: servedSet.has(s.id + ':' + meal), extra }))
    .sort((a, b) => a.className.localeCompare(b.className, 'vi') || a.name.localeCompare(b.name, 'vi'));
  return {
    breakfast: build(breakfastRows!.results as any[], 'breakfast', true),
    lunch: build(lunchRows!.results as any[], 'lunch', false),
    dinner: build([...dinner.values()], 'dinner', true),
  };
}

const classCols = `(SELECT MIN(c.name) FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE cs.student_id = s.id) AS class_name,
    (SELECT MIN(c.id) FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE cs.student_id = s.id) AS class_id`;

const dinnerSql = `SELECT s.id, s.name, s.code, ${classCols}
  FROM dinner_requests d JOIN students s ON s.id = d.student_id
  WHERE s.school_id = ? AND d.date = ? AND d.status = 'active' AND s.status = 'active'`;

const overnightSql = `SELECT s.id, s.name, s.code,
    (SELECT MIN(c.name) FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE cs.student_id = s.id) AS class_name,
    (SELECT MIN(c.id) FROM class_students cs JOIN classes c ON c.id = cs.class_id WHERE cs.student_id = s.id) AS class_id
  FROM overnight_requests o JOIN students s ON s.id = o.student_id
  WHERE s.school_id = ? AND o.date = ? AND o.status = 'approved' AND s.status = 'active'`;

/** Đếm theo lớp. */
export function countByClass(rows: MealRow[]) {
  const by = new Map<string, { className: string; count: number; served: number }>();
  for (const r of rows) {
    const k = r.className;
    const v = by.get(k) ?? { className: k, count: 0, served: 0 };
    v.count += 1;
    if (r.served) v.served += 1;
    by.set(k, v);
  }
  return [...by.values()];
}
