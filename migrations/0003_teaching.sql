-- Việc giảng dạy của giáo viên: chấm điểm, báo bài, thông báo tới phụ huynh.
-- (Các loại giáo viên là vai trò trong user_roles: homeroom_teacher, teacher, contract_teacher, talent_teacher.)

-- Cột điểm của một lớp (bài kiểm tra, bài tập…) và điểm của từng học viên.
CREATE TABLE assessments (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id),
  title TEXT NOT NULL,
  subject TEXT,
  date TEXT NOT NULL,
  max_score REAL NOT NULL DEFAULT 10,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX assessments_class ON assessments(class_id, date);
CREATE TABLE scores (
  assessment_id TEXT NOT NULL REFERENCES assessments(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  score REAL NOT NULL,
  note TEXT,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (assessment_id, student_id)
);
CREATE INDEX scores_student ON scores(student_id);

-- Báo bài: nội dung đã dạy và dặn dò của một buổi học.
CREATE TABLE lesson_reports (
  lesson_id TEXT PRIMARY KEY REFERENCES lessons(id),
  content TEXT NOT NULL,
  homework TEXT,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- Thông báo giáo viên gửi phụ huynh của lớp (cả lớp hoặc một số học viên).
CREATE TABLE announcements (
  id TEXT PRIMARY KEY,
  class_id TEXT NOT NULL REFERENCES classes(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX announcements_author ON announcements(created_by, created_at);
CREATE TABLE announcement_students (
  announcement_id TEXT NOT NULL REFERENCES announcements(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  PRIMARY KEY (announcement_id, student_id)
);
CREATE INDEX announcement_students_student ON announcement_students(student_id);
