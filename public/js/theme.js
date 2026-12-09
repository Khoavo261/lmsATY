// Chạy trước khi vẽ trang để không nháy màu: lấy chế độ sáng / tối đã lưu, chưa lưu thì theo máy.
(() => {
  const saved = localStorage.getItem('lms.theme');
  const dark = saved ? saved === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.classList.toggle('dark', dark);
})();
