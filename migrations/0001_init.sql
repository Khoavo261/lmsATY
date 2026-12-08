-- LMS ATY: lược đồ ban đầu. Thời gian lưu dạng ms (epoch); ngày dạng 'YYYY-MM-DD' theo giờ Việt Nam.

-- ---------- Tổ chức: chi nhánh → trường → phòng học ----------
CREATE TABLE branches (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE schools (
  id TEXT PRIMARY KEY,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  name TEXT NOT NULL,
  -- Luật trừ suất: báo nghỉ trước bao nhiêu giờ thì bữa được trừ; bữa nào áp dụng (danh sách cách nhau dấu phẩy).
  meal_notice_hours INTEGER NOT NULL DEFAULT 24,
  meal_deduct_meals TEXT NOT NULL DEFAULT 'lunch',
  -- Giờ chốt đăng ký ở lại qua đêm trong ngày (HH:MM) và giờ chốt số suất của từng bữa.
  overnight_cutoff TEXT NOT NULL DEFAULT '15:00',
  meal_cutoffs TEXT NOT NULL DEFAULT '{"breakfast":"06:00","lunch":"09:00","dinner":"15:00"}',
  -- IP văn phòng được chấm công (danh sách cách nhau dấu phẩy) và giờ vào lớp (báo khi chưa đến).
  office_ips TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX schools_branch ON schools(branch_id);
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id),
  name TEXT NOT NULL,
  capacity INTEGER
);
CREATE INDEX rooms_school ON rooms(school_id);

-- ---------- Người dùng, vai trò (mỗi vai trò gắn phạm vi: toàn hệ thống / chi nhánh / trường) ----------
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT,
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 1,
  -- Hợp đồng (nhân sự, giáo viên hợp đồng): hết ngày này thì quyền tự hết.
  contract_start TEXT,
  contract_end TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE user_roles (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  scope_type TEXT NOT NULL CHECK (scope_type IN ('all','branch','school')),
  scope_id TEXT,
  UNIQUE (user_id, role, scope_type, scope_id)
);
CREATE INDEX user_roles_user ON user_roles(user_id);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL,
  ip TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE login_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);
CREATE TABLE login_failures (
  key TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX login_failures_key ON login_failures(key, at);

-- ---------- Học viên, phụ huynh, cố vấn ----------
CREATE TABLE students (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id),
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  dob TEXT,
  gender TEXT,
  user_id TEXT REFERENCES users(id),      -- tài khoản cổng học viên (nếu có)
  advisor_id TEXT REFERENCES users(id),   -- cố vấn được phân
  enrolled_at TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  note TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX students_school ON students(school_id);
CREATE TABLE guardians (
  parent_id TEXT NOT NULL REFERENCES users(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  relation TEXT,
  PRIMARY KEY (parent_id, student_id)
);

-- ---------- Lớp, lịch học lặp, buổi học ----------
CREATE TABLE classes (
  id TEXT PRIMARY KEY,
  school_id TEXT NOT NULL REFERENCES schools(id),
  name TEXT NOT NULL,
  teacher_id TEXT REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX classes_school ON classes(school_id);
CREATE TABLE class_students (
  class_id TEXT NOT NULL REFERENCES classes(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  PRIMARY KEY (class_id, student_id)
);
CREATE INDEX class_students_student ON class_students(student_id);
-- Lịch lặp hằng tuần: thứ (1 = thứ Hai … 7 = Chủ nhật), giờ bắt đầu / kết thúc, phòng, giáo viên dạy buổi đó.
CREATE TABLE schedules (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 1 AND 7),
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  room_id TEXT REFERENCES rooms(id),
  teacher_id TEXT REFERENCES users(id),
  valid_from TEXT NOT NULL,
  valid_to TEXT
);
CREATE INDEX schedules_class ON schedules(class_id);
-- Buổi học cụ thể (sinh từ lịch khi cần điểm danh).
CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id),
  schedule_id TEXT REFERENCES schedules(id),
  date TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  room_id TEXT,
  teacher_id TEXT,
  UNIQUE (schedule_id, date)
);
CREATE INDEX lessons_class_date ON lessons(class_id, date);
CREATE INDEX lessons_teacher_date ON lessons(teacher_id, date);

-- ---------- Điểm danh ----------
CREATE TABLE attendance (
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  status TEXT NOT NULL CHECK (status IN ('present','excused','absent','late')),
  note TEXT,
  source TEXT NOT NULL DEFAULT 'teacher',   -- teacher | leave (đơn nghỉ tự đánh dấu)
  marked_by TEXT,
  marked_at INTEGER NOT NULL,
  PRIMARY KEY (lesson_id, student_id)
);
CREATE INDEX attendance_student ON attendance(student_id);
-- Điểm danh khoá sau 24 giờ; sửa phải gửi yêu cầu, Hiệu trưởng / Phó HT duyệt.
CREATE TABLE attendance_edits (
  id TEXT PRIMARY KEY,
  lesson_id TEXT NOT NULL,
  student_id TEXT NOT NULL,
  new_status TEXT NOT NULL,
  reason TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT,
  decided_at INTEGER,
  decision_note TEXT
);

-- ---------- Đơn nghỉ của học viên, đăng ký ở lại qua đêm ----------
CREATE TABLE student_leaves (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  date_from TEXT NOT NULL,
  date_to TEXT NOT NULL,
  reason TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  cancelled INTEGER NOT NULL DEFAULT 0,
  -- Kết quả theo luật trừ suất: các bữa được trừ (JSON), để báo lại phụ huynh.
  meal_result TEXT
);
CREATE INDEX student_leaves_student ON student_leaves(student_id, date_from);
CREATE TABLE overnight_requests (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  date TEXT NOT NULL,                 -- đêm của ngày này
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','cancelled')),
  requested_by TEXT NOT NULL,
  requested_at INTEGER NOT NULL,
  decided_by TEXT,
  decided_at INTEGER,
  decision_note TEXT,
  late INTEGER NOT NULL DEFAULT 0,    -- gửi sau giờ chốt
  checked_in_at INTEGER,              -- điểm danh buổi tối của quản lý nội trú
  checked_in_by TEXT,
  UNIQUE (student_id, date)
);
CREATE INDEX overnight_date ON overnight_requests(date);

-- ---------- Suất ăn ----------
CREATE TABLE menus (
  school_id TEXT NOT NULL REFERENCES schools(id),
  date TEXT NOT NULL,
  meal TEXT NOT NULL CHECK (meal IN ('breakfast','lunch','dinner')),
  items TEXT NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (school_id, date, meal)
);
-- Bữa được huỷ của từng học viên (do đơn nghỉ đủ sớm theo luật trừ suất).
CREATE TABLE meal_cancels (
  student_id TEXT NOT NULL,
  date TEXT NOT NULL,
  meal TEXT NOT NULL,
  leave_id TEXT,
  PRIMARY KEY (student_id, date, meal)
);
-- Bếp chốt số suất trước giờ nấu (số chốt lưu lại để so khi có thay đổi sau giờ chốt).
CREATE TABLE meal_locks (
  school_id TEXT NOT NULL,
  date TEXT NOT NULL,
  meal TEXT NOT NULL,
  count INTEGER NOT NULL,
  detail TEXT NOT NULL,
  locked_by TEXT NOT NULL,
  locked_at INTEGER NOT NULL,
  PRIMARY KEY (school_id, date, meal)
);
CREATE TABLE meal_served (
  student_id TEXT NOT NULL,
  date TEXT NOT NULL,
  meal TEXT NOT NULL,
  served_by TEXT NOT NULL,
  served_at INTEGER NOT NULL,
  PRIMARY KEY (student_id, date, meal)
);

-- ---------- Nhân sự: ca, chấm công, đơn nghỉ, lương ----------
CREATE TABLE shifts (
  id TEXT PRIMARY KEY,
  school_id TEXT REFERENCES schools(id),    -- NULL = văn phòng chung
  name TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL
);
CREATE TABLE shift_assignments (
  user_id TEXT NOT NULL REFERENCES users(id),
  date TEXT NOT NULL,
  shift_id TEXT NOT NULL REFERENCES shifts(id),
  PRIMARY KEY (user_id, date, shift_id)
);
CREATE TABLE timeclock (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  at INTEGER NOT NULL,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  method TEXT NOT NULL,          -- qr | ip | manual
  school_id TEXT,
  ip TEXT
);
CREATE INDEX timeclock_user_date ON timeclock(user_id, date);
-- Mã QR chấm công của từng cơ sở: đổi mỗi phút, ký bằng khoá riêng của trường.
CREATE TABLE clock_keys (
  school_id TEXT PRIMARY KEY,
  secret TEXT NOT NULL
);
CREATE TABLE staff_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('leave','missed_clock')),
  date TEXT NOT NULL,
  date_to TEXT,
  time TEXT,                     -- quên chấm: giờ thực tế
  clock_kind TEXT,               -- quên chấm: in | out
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  decided_by TEXT,
  decided_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE TABLE salary_configs (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  kind TEXT NOT NULL CHECK (kind IN ('fixed','hourly','mixed')),
  base INTEGER NOT NULL DEFAULT 0,        -- lương cố định / tháng (đồng)
  hourly_rate INTEGER NOT NULL DEFAULT 0, -- theo giờ dạy (đồng / giờ)
  allowance INTEGER NOT NULL DEFAULT 0,
  deduction INTEGER NOT NULL DEFAULT 0,
  standard_days INTEGER NOT NULL DEFAULT 26,
  updated_at INTEGER NOT NULL
);
CREATE TABLE payrolls (
  id TEXT PRIMARY KEY,
  month TEXT NOT NULL,           -- YYYY-MM
  user_id TEXT NOT NULL REFERENCES users(id),
  work_days REAL NOT NULL,
  late_count INTEGER NOT NULL,
  teaching_hours REAL NOT NULL,
  base INTEGER NOT NULL,
  teaching_pay INTEGER NOT NULL,
  allowance INTEGER NOT NULL,
  deduction INTEGER NOT NULL,
  total INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved')),
  created_by TEXT NOT NULL,
  approved_by TEXT,
  approved_at INTEGER,
  UNIQUE (month, user_id)
);

-- ---------- Sổ thu chi (chỉ ghi sổ, không thanh toán) ----------
CREATE TABLE ledger (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('in','out')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  category TEXT NOT NULL,
  branch_id TEXT NOT NULL REFERENCES branches(id),
  school_id TEXT REFERENCES schools(id),
  note TEXT,
  receipt TEXT,                  -- ảnh chứng từ (data URL nhỏ)
  source TEXT NOT NULL DEFAULT 'manual',   -- manual | agent
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX ledger_date ON ledger(date);
CREATE TABLE agent_usage (
  user_id TEXT NOT NULL,
  date TEXT NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (user_id, date)
);
-- Khoá sổ tháng: sau khi khoá không sửa được thu chi, công, điểm danh, suất ăn của tháng đó.
CREATE TABLE month_locks (
  month TEXT PRIMARY KEY,
  locked_by TEXT NOT NULL,
  locked_at INTEGER NOT NULL
);

-- ---------- Nhận xét của giáo viên, thông báo, nhật ký ----------
CREATE TABLE comments (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  author_id TEXT NOT NULL REFERENCES users(id),
  period TEXT NOT NULL,          -- ví dụ 2026-W50 hoặc 2026-12
  body TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_student ON comments(student_id);
CREATE TABLE notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  link TEXT,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX notifications_user ON notifications(user_id, created_at);
-- Nhật ký thao tác: ai, lúc nào, sửa gì (trước / sau), từ IP nào.
CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  user_id TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  branch_id TEXT,
  school_id TEXT,
  before TEXT,
  after TEXT,
  ip TEXT
);
CREATE INDEX audit_at ON audit_log(at);
CREATE INDEX audit_branch ON audit_log(branch_id, at);
