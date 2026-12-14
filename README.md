# HUST Test Reminder

Công cụ tự động quét hạn bài kiểm tra lý thuyết và bài ôn tập từ **LMS HUST** (`lms.hust.edu.vn`) và **FaMI Số hóa** (`fami.hust.edu.vn/sohoa`), sau đó tự động nhắc nhở qua **Telegram Bot** để bạn không bao giờ quên hạn nộp bài.

### Tính năng chính
- **An toàn, không lưu mật khẩu HUST, không dính 2FA:** Chrome Extension chạy trực tiếp trên trình duyệt bạn đã đăng nhập sẵn để đọc hạn nộp rồi đồng bộ về hệ thống nhắc lịch.
- **Phân loại & nhắc nhiều mốc thông minh:**
  - 🔴 **Bài kiểm tra (`exam`):** nhắc trước hạn `48h`, `24h`, `6h`, `1h`.
  - 📝 **Bài ôn tập (`practice`):** nhắc trước hạn `24h`, `6h`.
- **Tương tác ngay trên Telegram:**
  - `/start` — lấy `Sync Token` cá nhân để kết nối Chrome Extension.
  - `/list` — xem danh sách các bài kiểm tra & ôn tập sắp tới hạn kèm đếm ngược và link mở trực tiếp.
  - Nút **✅ Đã làm xong** / **↩️ Hoàn tác** ngay dưới tin nhắn nhắc để tắt nhắc các bài đã nộp.
- **Chống trùng & tự cập nhật:** Quét lại nhiều lần không bị trùng lịch; nếu giảng viên đổi hạn nộp sẽ tự cập nhật; bài đã có điểm trên FaMI Số hóa sẽ tự đánh dấu hoàn thành.

---

## 1. Cách cài đặt & sử dụng (Self-host trên máy cá nhân)

### Bước 1: Tạo Telegram Bot
1. Mở Telegram, nhắn cho [`@BotFather`](https://t.me/BotFather) lệnh `/newbot`.
2. Đặt tên cho bot và copy lại **Bot Token** (dạng `123456789:ABCdef...`).

### Bước 2: Chạy Backend
Yêu cầu: **Python 3.11+**.

**Trên Windows (PowerShell):**
```powershell
git clone <link-repo-nay>
cd HUST-Test-Reminder\backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt
Copy-Item .env.example .env
# Mở file backend\.env và điền TELEGRAM_BOT_TOKEN=<token_của_bạn>

.\.venv\Scripts\python.exe -m app.main
```

**Trên Linux / macOS:**
```bash
git clone <link-repo-nay>
cd HUST-Test-Reminder/backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
cp .env.example .env
# Mở file backend/.env và điền TELEGRAM_BOT_TOKEN=<token_của_bạn>

.venv/bin/python -m app.main
```

Backend sẽ chạy tại `http://localhost:8000`. Sau khi chạy xong, mở Telegram nhắn **`/start`** cho bot của bạn để nhận **`Sync Token`**.

### Bước 3: Cài đặt Chrome Extension
1. Mở Chrome hoặc Edge, vào địa chỉ `chrome://extensions/`.
2. Bật **Developer mode** (Chế độ dành cho nhà phát triển) ở góc trên bên phải.
3. Bấm **Load unpacked** (Tải tiện ích đã giải nén) và chọn thư mục `extension/` trong repo này.
4. Bấm vào biểu tượng **⏰ HUST Test Reminder** trên thanh công cụ trình duyệt và điền 1 lần:
   - **Backend URL:** `http://localhost:8000` (hoặc địa chỉ server của bạn).
   - **Sync Token:** dán mã vừa nhận từ lệnh `/start` trên Telegram.

---

## 2. Cách quét và đồng bộ bài kiểm tra

Đăng nhập sẵn vào web trường trên trình duyệt, sau đó:
- **Với LMS HUST (`lms.hust.edu.vn`):**
  - Mở trang khóa học bất kỳ (`https://lms.hust.edu.vn/course/view.php?id=...`) hoặc trang danh sách khóa học (`https://lms.hust.edu.vn/my/courses.php`).
  - Bấm vào icon Extension → bấm **🔄 Quét & Đồng bộ trang này**.
- **Với FaMI Số hóa (`fami.hust.edu.vn/sohoa`):**
  - Mở trang tổng hợp `https://fami.hust.edu.vn/sohoa/thi-lt` (Extension sẽ tự mở nền từng phòng thi để quét tất cả các chuyên đề rồi tự đóng tab tạm), hoặc mở trực tiếp một phòng thi `https://fami.hust.edu.vn/sohoa/phong-hoc/kiem-tra/...`.
  - Bấm vào icon Extension → bấm **🔄 Quét & Đồng bộ trang này**.

Sau khi đồng bộ xong, gõ **`/list`** trên Telegram để xem toàn bộ lịch kiểm tra sắp tới.

---

## 3. Chạy kiểm thử (Dành cho lập trình viên)

- **Backend (`pytest`):**
  ```powershell
  $env:PYTHONPATH="backend"
  .\backend\.venv\Scripts\python.exe -m pytest backend\tests -v
  ```
- **Extension Parsers (`node --test`):**
  *(Cần các file HTML mẫu đặt trong thư mục `example/` — thư mục này không được đẩy lên Git vì chứa dữ liệu cá nhân.)*
  ```powershell
  npm install
  npm test
  ```

---

## 4. Public Backend ra Internet bằng Cloudflare Tunnel (`cloudflared`)

Mặc định Backend chỉ truy cập được trong mạng nội bộ (`http://localhost:8000` hoặc IP LAN). Nếu bạn muốn đồng bộ từ mạng Wi-Fi trường hoặc chia sẻ server cho bạn bè dùng chung mà **không cần mở port router / không cần IP tĩnh**, hãy dùng **Cloudflare Tunnel** (miễn phí, có sẵn HTTPS):

### Cách 1: Dùng link tạm nhanh (Quick Tunnel — không cần tên miền)
Cài [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) trên máy chủ đang chạy Backend, sau đó chạy:
```bash
cloudflared tunnel --url http://localhost:8000
```
Cloudflare sẽ cấp ngay một địa chỉ dạng `https://<random-name>.trycloudflare.com`. Dán link này vào ô **Backend URL** trong Chrome Extension là dùng được từ mọi nơi. *(Lưu ý: link này sẽ đổi mỗi lần chạy lại lệnh.)*

### Cách 2: Dùng tên miền cố định (Named Tunnel — khuyến nghị để chạy lâu dài)
1. Đăng nhập [Cloudflare Zero Trust](https://one.dash.cloudflare.com/) (gói Free) → **Networks → Tunnels → Create a tunnel** (chọn **Cloudflared**).
2. Đặt tên tunnel (ví dụ `hust-reminder`), copy lệnh cài service `cloudflared` mà Cloudflare hiển thị và chạy trên máy chủ của bạn.
3. Ở tab **Public Hostname**, tạo 1 route mới:
   - **Subdomain / Domain:** ví dụ `reminder.yourdomain.com`
   - **Service Type:** `HTTP`
   - **URL:** `localhost:8000`
4. Từ giờ bạn (và bạn bè) chỉ cần điền `https://reminder.yourdomain.com` vào ô **Backend URL** của Chrome Extension, mỗi người tự nhắn `/start` cho Telegram Bot để lấy `Sync Token` riêng và sử dụng độc lập.
