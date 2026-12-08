// "Nhập qua agent": đọc một câu tiếng Việt thành phiếu thu / chi nháp. Chạy ngay trên máy chủ bằng quy tắc,
// không gọi dịch vụ AI tính tiền. Người nhập xem lại phiếu và xác nhận mới lưu.
import { addDays, vnDate } from './lib';

export interface ParsedEntry {
  kind: 'in' | 'out' | null;
  amount: number | null;
  category: string;
  schoolId: string | null;
  branchId: string | null;
  date: string;
  note: string;
  missing: string[];
}

export const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();

export const CATEGORIES: { name: string; words: string[] }[] = [
  { name: 'Thực phẩm', words: ['gao', 'rau', 'thit', 'ca ', 'trung', 'sua', 'thuc pham', 'do an', 'bep', 'gia vi', 'hoa qua', 'trai cay', 'nuoc mam', 'dau an'] },
  { name: 'Điện nước, Internet', words: ['tien dien', 'dien nuoc', 'tien nuoc', 'internet', 'mang', 'wifi', 'dien thoai'] },
  { name: 'Lương, thưởng', words: ['luong', 'thuong', 'phu cap'] },
  { name: 'Sửa chữa, bảo trì', words: ['sua chua', 'bao tri', 'thay', 'sua may', 'sua dieu hoa', 'sua '] },
  { name: 'Văn phòng phẩm', words: ['van phong pham', 'giay', 'but', 'muc in', 'photo'] },
  { name: 'Thiết bị', words: ['may tinh', 'camera', 'thiet bi', 'ban ghe', 'dieu hoa', 'tu lanh'] },
  { name: 'Học phí, đóng góp', words: ['hoc phi', 'dong gop', 'phi'] },
  { name: 'Tài trợ', words: ['tai tro', 'ung ho', 'quyen gop'] },
  { name: 'Vận chuyển', words: ['xang', 'xe', 'van chuyen', 'ship'] },
];

/** "2 triệu", "2tr5", "1,5 triệu", "500k", "500 nghìn", "2.500.000", "1 tỷ" → số đồng. */
export function parseAmount(text: string): number | null {
  const t = fold(text);
  const m1 = t.match(/(\d+)\s*tr\s*(\d+)(?!\s*(?:k|nghin|ngan|trieu|ty|d\b))/);   // 2tr5 = 2.500.000
  if (m1) return Number(m1[1]) * 1_000_000 + Number(m1[2]!.padEnd(6, '0').slice(0, 6));
  const m = t.match(/(\d+(?:[.,]\d+)*)\s*(ty|trieu|tr|cu|k|nghin|ngan|dong|d\b|vnd)?/g);
  if (!m) return null;
  let best: number | null = null;
  for (const part of m) {
    const mm = part.match(/(\d+(?:[.,]\d+)*)\s*(ty|trieu|tr|cu|k|nghin|ngan|dong|d|vnd)?/);
    if (!mm) continue;
    const raw = mm[1]!;
    const unit = mm[2];
    let n: number;
    if (unit && /^(ty|trieu|tr|cu|k|nghin|ngan)$/.test(unit)) {
      n = Number(raw.replace(',', '.')) * (unit === 'ty' ? 1e9 : unit === 'trieu' || unit === 'tr' || unit === 'cu' ? 1e6 : 1e3);
    } else {
      n = Number(raw.replace(/[.,]/g, ''));
      if (!unit && n < 1000) continue;   // số nhỏ không đơn vị: có thể là ngày, số lượng
    }
    if (Number.isFinite(n) && n > 0 && (best === null || n > best)) best = Math.round(n);
  }
  return best;
}

export function parseEntry(text: string, org: { branches: { id: string; name: string }[]; schools: { id: string; branch_id: string; name: string }[] }, today = vnDate()): ParsedEntry {
  const t = ' ' + fold(text) + ' ';
  const missing: string[] = [];
  const kind: 'in' | 'out' | null = /\b(chi|mua|tra|thanh toan|dong tien)\b/.test(t) ? 'out' : /\b(thu|nhan|duoc tai tro)\b/.test(t) ? 'in' : null;
  if (!kind) missing.push('thu hay chi');
  const amount = parseAmount(text);
  if (!amount) missing.push('số tiền');
  const category = CATEGORIES.find((c) => c.words.some((w) => t.includes(' ' + w) || t.includes(w + ' ')))?.name ?? 'Khác';
  // Trường: tên dài nhất khớp trong câu ("trường A", "cơ sở Hà Đông").
  const schools = [...org.schools].sort((a, b) => b.name.length - a.name.length);
  const school = schools.find((s) => {
    const n = fold(s.name).replace(/^(truong|co so)\s+/, '');
    return t.includes(' ' + fold(s.name) + ' ') || t.includes(' truong ' + n + ' ') || t.includes(' co so ' + n + ' ');
  }) ?? null;
  const branch = school ? org.branches.find((b) => b.id === school.branch_id) ?? null
    : [...org.branches].sort((a, b) => b.name.length - a.name.length).find((b) => t.includes(' ' + fold(b.name).replace(/^chi nhanh\s+/, '') + ' ')) ?? null;
  if (!branch) missing.push('chi nhánh / trường');
  let date = today;
  if (/\bhom qua\b/.test(t)) date = addDays(today, -1);
  const dm = t.match(/\bngay\s+(\d{1,2})[/-](\d{1,2})(?:[/-](\d{4}))?/);
  if (dm) {
    const y = dm[3] ?? today.slice(0, 4);
    const d = `${y}-${dm[2]!.padStart(2, '0')}-${dm[1]!.padStart(2, '0')}`;
    if (!Number.isNaN(Date.parse(d))) date = d;
  }
  return { kind, amount, category, schoolId: school?.id ?? null, branchId: branch?.id ?? null, date, note: text.trim(), missing };
}
