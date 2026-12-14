# HUST Test Reminder

Công cụ tự động quét hạn bài kiểm tra lý thuyết và bài ôn tập trên **LMS HUST** (`lms.hust.edu.vn`) và **FaMI Số hóa** (`fami.hust.edu.vn/sohoa`), đồng bộ 1 lần theo đợt và gửi thông báo nhắc lịch qua **Telegram Bot** 24/7.

- **Không lưu mật khẩu HUST, không dính 2FA:** Chrome Extension đọc dữ liệu ngay trên phiên đăng nhập trình duyệt của bạn rồi đẩy danh sách hạn nộp về Backend.
- **Nhắc lịch thông minh:**
  - 🔴 **Bài kiểm tra (`exam`)**: nhắc ở các mốc `48h`, `24h`, `6h`, `1h` trước hạn.
  - 📝 **Bài ôn tập (`practice`)**: nhắc ở các mốc `24h`, `6h` trước hạn.
  - Có nút **✅ Đã làm xong** (và **↩️ Hoàn tác**) ngay dưới tin nhắn Telegram để tắt nhắc bài đã nộp.
  - Tự nhận diện bài đã có điểm trên FaMI Số hóa để bỏ qua không nhắc.

---

## 1. Tạo Telegram Bot

1. Mở Telegram, nhắn cho [`@BotFather`](https://t.me/BotFather) lệnh `/newbot`.
2. Đặt tên cho bot và lưu lại **Bot Token** (dạng `123456789:ABCdef...`).

---

## 2. Chạy Backend trên máy Windows (Local)

Thư mục `backend/.venv` đã được khởi tạo sẵn. Chỉ cần tạo file `.env` và chạy:

```powershell
cd backend
Copy-Item .env.example .env
# Mở backend\.env và điền TELEGRAM_BOT_TOKEN=<token_của_bạn>

.\.venv\Scripts\python.exe -m app.main
```

Backend sẽ chạy tại `http://localhost:8000` (vừa mở API `/api/sync`, vừa polling Telegram Bot và chạy bộ lập lịch nhắc nền).

Sau khi Backend chạy:
1. Mở Telegram, vào bot của bạn và gõ `/start`.
2. Bot sẽ trả về **Sync Token** cá nhân của bạn.

---

## 3. Cài đặt & Sử dụng Chrome Extension

1. Mở Chrome/Edge, truy cập `chrome://extensions/`.
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc phải trên.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `extension` trong repo này.
4. Bấm vào icon **⏰ HUST Test Reminder** trên thanh công cụ:
   - **Backend URL:** `http://localhost:8000` (hoặc IP của Raspberry Pi trong mạng LAN, ví dụ `http://192.168.1.50:8000`).
   - **Sync Token:** dán mã lấy từ lệnh `/start` của Telegram Bot.
5. Mở trang cần quét (đã đăng nhập sẵn):
   - **LMS HUST:** mở trang khóa học bất kỳ (`https://lms.hust.edu.vn/course/view.php?id=...`) hoặc trang danh sách khóa học (`https://lms.hust.edu.vn/my/courses.php`) → bấm **🔄 Quét & Đồng bộ trang này**.
   - **FaMI Số hóa:** mở trang `https://fami.hust.edu.vn/sohoa/thi-lt` (Extension sẽ tự mở nền từng phòng thi, quét hết các chuyên đề rồi đóng tab tạm) hoặc mở trực tiếp một phòng thi `https://fami.hust.edu.vn/sohoa/phong-hoc/kiem-tra/...` → bấm **🔄 Quét & Đồng bộ trang này**.
6. Kiểm tra trên Telegram bằng lệnh `/list`.

---

## 4. Deploy 24/7 lên Raspberry Pi Zero 2 W

Backend chỉ tốn khoảng **30–40MB RAM**, rất nhẹ cho Raspberry Pi Zero 2 W:

```bash
cd ~
git clone <repo_url> HUST-Test-Reminder
cd HUST-Test-Reminder/backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
nano .env   # Điền TELEGRAM_BOT_TOKEN
```

Cài đặt chạy nền tự khởi động cùng hệ thống với `systemd`:

```bash
sudo cp ~/HUST-Test-Reminder/deploy/hust-reminder.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now hust-reminder.service
sudo systemctl status hust-reminder.service
```

- Khi ở cùng mạng Wi-Fi nhà: đặt **Backend URL** trong Extension là `http://<IP_của_Pi>:8000`.
- Nếu muốn đồng bộ từ trường (ngoài mạng LAN) hoặc chia sẻ cho bạn bè dùng chung: cài `cloudflared` (Cloudflare Tunnel miễn phí) trên Pi để trỏ `https://reminder.<domain_của_bạn>` vào `http://localhost:8000`.

---

## 5. Chạy kiểm thử (Tests)

- **Backend (`pytest`):**
  ```powershell
  $env:PYTHONPATH="backend"
  .\backend\.venv\Scripts\python.exe -m pytest backend\tests -v
  ```
- **Extension Parsers (`node --test` trên HTML mẫu trong `example/`):**
  ```powershell
  npm install
  npm test
  ```
