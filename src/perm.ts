// Vai trò và phạm vi. Máy chủ chặn theo cấp: mỗi API hỏi "người này có vai trò X ở trường / chi nhánh Y không".
//
// Cây quản lý ATY (theo plan):
//   CEO ── CFO ── Nhân sự, Kế toán
//    ├─ GĐ chi nhánh ── Phó GĐ ── Hiệu trưởng ── Phó HT ── Giáo viên (chủ nhiệm, cơ hữu, thỉnh giảng, năng khiếu)
//    │                                 ├─ Quản lý nội trú, Bếp            └─ Cố vấn
//   Học viên, Phụ huynh: vai trò độc lập, không nằm trong cây quản lý.
import { forbidden, vnDate, type Env } from './lib';

export const ROLES = [
  'ceo', 'cfo', 'hr', 'accountant',
  'branch_director', 'vice_director',
  'principal', 'vice_principal', 'boarding', 'kitchen', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor',
  'parent', 'student',
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  ceo: 'CEO', cfo: 'CFO', hr: 'Nhân sự', accountant: 'Kế toán',
  branch_director: 'GĐ chi nhánh', vice_director: 'Phó GĐ chi nhánh',
  principal: 'Hiệu trưởng', vice_principal: 'Phó hiệu trưởng', boarding: 'Quản lý nội trú', kitchen: 'Bếp',
  homeroom_teacher: 'Giáo viên chủ nhiệm', teacher: 'Giáo viên cơ hữu', contract_teacher: 'Giáo viên thỉnh giảng', talent_teacher: 'Giáo viên năng khiếu', advisor: 'Cố vấn',
  parent: 'Phụ huynh', student: 'Học viên',
};

/** Phạm vi bắt buộc của từng vai trò khi cấp. */
export const ROLE_SCOPE: Record<Role, readonly ('all' | 'branch' | 'school')[]> = {
  ceo: ['all'], cfo: ['all'], hr: ['all', 'branch'], accountant: ['all', 'branch'],
  branch_director: ['branch'], vice_director: ['branch'],
  principal: ['school'], vice_principal: ['school'], boarding: ['school'], kitchen: ['school'],
  homeroom_teacher: ['school'], teacher: ['school'], contract_teacher: ['school'], talent_teacher: ['school'], advisor: ['school'],
  parent: ['school'], student: ['school'],
};

/** Ai được tạo tài khoản / cấp vai trò nào cho cấp dưới (trong phạm vi của mình). */
export const CAN_GRANT: Partial<Record<Role, readonly Role[]>> = {
  ceo: ROLES,
  cfo: ['accountant', 'hr'],
  hr: ['principal', 'vice_principal', 'boarding', 'kitchen', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor'],
  branch_director: ['vice_director', 'principal', 'vice_principal', 'boarding', 'kitchen', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor', 'parent', 'student'],
  vice_director: ['principal', 'vice_principal', 'boarding', 'kitchen', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor', 'parent', 'student'],
  principal: ['vice_principal', 'boarding', 'kitchen', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor', 'parent', 'student'],
  vice_principal: ['boarding', 'kitchen', 'homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher', 'advisor', 'parent', 'student'],
};

/** Nhóm vai trò theo việc. */
export const R = {
  all: ROLES,
  staff: ROLES.filter((r) => r !== 'parent' && r !== 'student'),
  orgView: ['ceo', 'cfo', 'branch_director', 'vice_director', 'principal', 'vice_principal'],
  schoolAdmin: ['ceo', 'branch_director', 'vice_director', 'principal', 'vice_principal'],
  attendanceApprove: ['principal', 'vice_principal'],
  teaching: ['homeroom_teacher', 'teacher', 'contract_teacher', 'talent_teacher'],
  /** Giáo viên có đủ việc giảng dạy (chấm điểm, nhận xét, báo bài, thông báo phụ huynh…). Giáo viên năng khiếu chỉ điểm danh. */
  teachingFull: ['homeroom_teacher', 'teacher', 'contract_teacher'],
  kitchen: ['kitchen', 'principal', 'vice_principal', 'ceo'],
  kitchenView: ['kitchen', 'boarding', 'principal', 'vice_principal', 'branch_director', 'vice_director', 'ceo', 'cfo', 'accountant'],
  boarding: ['boarding', 'principal', 'vice_principal'],
  staffApprove: ['hr', 'principal', 'vice_principal', 'branch_director', 'vice_director', 'ceo'],
  shifts: ['hr', 'principal', 'vice_principal', 'ceo'],
  payroll: ['hr'],
  payrollApprove: ['cfo'],
  payrollView: ['hr', 'cfo', 'ceo'],
  ledgerWrite: ['accountant', 'cfo'],
  ledgerView: ['accountant', 'cfo', 'ceo', 'branch_director'],
  monthLock: ['accountant', 'cfo', 'ceo'],
  audit: ['ceo', 'cfo', 'branch_director'],
  reports: ['ceo', 'cfo', 'branch_director', 'vice_director', 'principal', 'vice_principal', 'hr', 'accountant'],
} as const satisfies Record<string, readonly Role[]>;

export interface RoleGrant { role: Role; scope_type: 'all' | 'branch' | 'school'; scope_id: string | null }
export interface Org { branches: { id: string; name: string }[]; schools: { id: string; branch_id: string; name: string }[] }

export interface Me {
  id: string;
  name: string;
  email: string;
  /** Đang dùng mật khẩu tạm: chỉ được đổi mật khẩu. */
  mustChange?: boolean;
  roles: RoleGrant[];
  org: Org;
  ip: string;
}

/** Vai trò còn hiệu lực: GV thỉnh giảng tự hết quyền khi qua ngày kết thúc hợp đồng. */
export function activeRoles(roles: RoleGrant[], contractEnd: string | null, today = vnDate()): RoleGrant[] {
  const expired = !!contractEnd && contractEnd < today;
  return roles.filter((g) => !(expired && g.role === 'contract_teacher'));
}

export async function loadOrg(env: Env): Promise<Org> {
  const [b, s] = await env.DB.batch([
    env.DB.prepare('SELECT id, name FROM branches ORDER BY name'),
    env.DB.prepare('SELECT id, branch_id, name FROM schools ORDER BY name'),
  ]);
  return { branches: b!.results as Org['branches'], schools: s!.results as Org['schools'] };
}

export const hasRole = (me: Me, roles: readonly Role[]) => me.roles.some((g) => roles.includes(g.role));

/** Các trường người này được làm việc theo nhóm vai trò: 'all' hoặc danh sách id trường. */
export function schoolsFor(me: Me, roles: readonly Role[]): 'all' | string[] {
  const out = new Set<string>();
  for (const g of me.roles) {
    if (!roles.includes(g.role)) continue;
    if (g.scope_type === 'all') return 'all';
    if (g.scope_type === 'branch') me.org.schools.filter((s) => s.branch_id === g.scope_id).forEach((s) => out.add(s.id));
    if (g.scope_type === 'school' && g.scope_id) out.add(g.scope_id);
  }
  return [...out];
}
export function branchesFor(me: Me, roles: readonly Role[]): 'all' | string[] {
  const out = new Set<string>();
  for (const g of me.roles) {
    if (!roles.includes(g.role)) continue;
    if (g.scope_type === 'all') return 'all';
    if (g.scope_type === 'branch' && g.scope_id) out.add(g.scope_id);
    if (g.scope_type === 'school') { const s = me.org.schools.find((x) => x.id === g.scope_id); if (s) out.add(s.branch_id); }
  }
  return [...out];
}
export const inScope = (scope: 'all' | string[], id: string | null | undefined) => scope === 'all' || (!!id && scope.includes(id));

export function requireSchool(me: Me, roles: readonly Role[], schoolId: string | null | undefined, message?: string) {
  if (!inScope(schoolsFor(me, roles), schoolId)) throw forbidden(message);
}
export function requireAny(me: Me, roles: readonly Role[], message?: string) {
  if (!hasRole(me, roles)) throw forbidden(message);
}
export const branchOf = (me: Me, schoolId: string | null | undefined) => me.org.schools.find((s) => s.id === schoolId)?.branch_id ?? null;

/** SQL "school_id IN (…)" an toàn cho phạm vi; trả [mệnh đề, tham số]. */
export function scopeSql(column: string, scope: 'all' | string[]): [string, string[]] {
  if (scope === 'all') return ['1=1', []];
  if (!scope.length) return ['0=1', []];
  return [`${column} IN (${scope.map(() => '?').join(',')})`, scope];
}

/** Người tạo có được cấp vai trò này ở phạm vi này không. */
export function canGrant(me: Me, role: Role, scopeType: 'all' | 'branch' | 'school', scopeId: string | null) {
  for (const g of me.roles) {
    const allowed = CAN_GRANT[g.role];
    if (!allowed || !allowed.includes(role)) continue;
    if (g.scope_type === 'all') return true;
    if (scopeType === 'all') continue;
    if (g.scope_type === 'branch') {
      if (scopeType === 'branch' && scopeId === g.scope_id) return true;
      if (scopeType === 'school' && me.org.schools.some((s) => s.id === scopeId && s.branch_id === g.scope_id)) return true;
    }
    if (g.scope_type === 'school' && scopeType === 'school' && scopeId === g.scope_id) return true;
  }
  return false;
}
