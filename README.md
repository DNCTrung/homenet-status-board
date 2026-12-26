# HomeNet Pulse — Bảng Trạng Thái Mạng Gia Đình 24/7

Ứng dụng web Status Board gọn nhẹ, tự chủ giúp bạn theo dõi toàn bộ tình trạng mạng gia đình **mà không cần đăng nhập vào trang quản trị router**.

## Tính năng chính

- **Phân biệt lỗi Router vs lỗi Nhà mạng (ISP):** Ping song song Default Gateway và `1.1.1.1` / `8.8.8.8`, kèm Jitter, Packet Loss, DNS Lookup và Public IP.
- **Băng thông thời gian thực (4 tầng tự động):**
  1. **Tầng 0 — Modem Viettel VHT ONT (Cổng quang PON):** Đọc bộ đếm 64-bit `rx_bytes_pon` / `tx_bytes_pon` trực tiếp từ `/cgi-bin/get-sta-statistics.cgi?a=6&a=undefined` (tùy chọn bật trong *Cài đặt → Băng thông Router*), đo **chính xác 100% tổng băng thông cả nhà qua NAT** kể cả khi modem tắt UPnP & SNMP.
  2. **Tầng 1 — SNMP v2c:** Hỗ trợ cấu hình trong *Cài đặt → Băng thông Router* nếu modem mở SNMP hoặc có router phụ (OpenWrt, MikroTik, ASUS).
  3. **Tầng 2 — UPnP IGD:** Tự động dò qua multicast SSDP (chỉ khớp đúng IP Gateway chính ở chế độ Tự động để tránh bắt nhầm cục Mesh phụ).
  4. **Tầng 3 — NIC Host (Dự phòng):** Trên Linux/CasaOS, tự đọc lưu lượng card mạng máy chủ nếu chưa bật nguồn nào trên router.
- **Speedtest định kỳ & theo yêu cầu:** Đo Download / Upload / Ping / Jitter qua Cloudflare HTTP (không cần cài binary ngoài).
- **Quét thiết bị LAN & phát hiện thiết bị lạ:** Theo dõi theo địa chỉ MAC, nhận diện hãng sản xuất (OUI offline), gắn tên thân thiện, đánh dấu *Thiết bị quan trọng* để cảnh báo khi offline.
- **Giám sát dịch vụ nội bộ:** Camera IP (RTSP `:554`), NAS (SMB `:445`), Home Assistant (`:8123`), Wi-Fi Mesh với thanh **Heartbeat 45 ô màu** và tỷ lệ Uptime 24h / 7 ngày / 30 ngày.
- **Cảnh báo thông minh:** Hỗ trợ **Telegram Bot**, **Discord Webhook**, **Email (SMTP)**. Có chống báo giả (hysteresis + cooldown) và **Outage Queue** tự động báo tổng thời gian mất mạng ngay khi Internet có lại.
- **Chế độ Kiosk:** Ẩn thanh header để treo lên màn hình phụ hoặc máy tính bảng cũ.

---

## 1. Kiểm tra nhanh modem nhà mạng (UPnP / SNMP)

Chạy lệnh sau trên máy nằm trong mạng LAN nhà bạn:

```bash
npm install
npm run probe-router
```

Script sẽ cho biết ngay modem VNPT / Viettel / FPT nhà bạn hỗ trợ Tầng 1 (UPnP IGD) hay Tầng 2 (SNMP v2c).

---

## 2. Chạy thử trên máy Windows / Mac (Dev hoặc Local)

```bash
npm install
npm run build
npm start
```

Mở trình duyệt tại `http://localhost:3000`.

> Lưu ý: Trên Windows ở chế độ dev, dữ liệu `arp -a` và Ping/Speedtest/Services hoạt động đầy đủ; riêng Tầng 3 dự phòng đọc `/proc/net/dev` chỉ có trên Linux.

---

## 3. Triển khai chạy 24/7 trên Linux (Raspberry Pi / Mini PC / NAS)

1. Cài Docker & Docker Compose trên máy Linux.
2. Sao chép thư mục dự án lên máy Linux, tạo file `.env` (tùy chọn):

```bash
cp .env.example .env
# Nếu muốn khóa chỉnh sửa Cài đặt / Dịch vụ bằng mã PIN:
# Mở .env và đặt ADMIN_PIN=123456
```

3. Kéo image dựng sẵn từ GHCR (hỗ trợ cả `linux/amd64` và Raspberry Pi `linux/arm64`) và khởi chạy nền:

```bash
docker compose pull && docker compose up -d
```

Hoặc nếu muốn tự build từ mã nguồn local:

```bash
docker compose up -d --build
```

> Lưu ý: Bạn có thể ghim phiên bản cụ thể thay vì `:latest`, ví dụ `ghcr.io/dnctrung/homenet-status-board:v0.1.1`. Nếu GHCR lần đầu để package ở chế độ private, vào **GitHub → Packages → homenet-status-board → Package settings → Change visibility → Public**.

4. Truy cập từ điện thoại hoặc máy tính cùng mạng Wi-Fi:

```text
http://<IP-máy-Linux>:3000
```

> Toàn bộ lịch sử và cấu hình được lưu bền vững trong thư mục `./data/homenet.db` (SQLite chế độ WAL, tự dọn dữ liệu chi tiết cũ hơn 7 ngày để an toàn cho thẻ nhớ SD Raspberry Pi).

---

## 4. Phát hành phiên bản mới (GitHub Actions Release)

Repo đã tích hợp sẵn 2 workflow GitHub Actions:
- **`CI` (`.github/workflows/ci.yml`):** Tự động chạy test, build TypeScript/Vite và kiểm tra `docker build` trên mọi push vào `main` và Pull Request.
- **`Release Docker Image` (`.github/workflows/docker-release.yml`):** Khi push tag version `v*.*.*`, workflow sẽ tự chạy test → build multi-arch (`linux/amd64`, `linux/arm64`) → push lên **GitHub Container Registry** (`ghcr.io/dnctrung/homenet-status-board`) kèm tạo **GitHub Release**.

```bash
git tag -a v0.2.0 -m "Release v0.2.0"
git push origin v0.2.0
```

Các Docker tag được tạo tự động khi push `v0.2.0`:
- `ghcr.io/dnctrung/homenet-status-board:v0.2.0`
- `ghcr.io/dnctrung/homenet-status-board:0.2.0`
- `ghcr.io/dnctrung/homenet-status-board:0.2`
- `ghcr.io/dnctrung/homenet-status-board:latest` *(không gắn cho bản pre-release như `v0.2.0-beta.1`)*

---

## 5. Tạo nhanh kênh cảnh báo

### Telegram Bot (miễn phí, khuyên dùng)
1. Mở Telegram, tìm `@BotFather`, gửi `/newbot` để tạo bot và lấy **Bot Token**.
2. Nhắn 1 tin bất kỳ cho bot vừa tạo.
3. Mở `@userinfobot` (hoặc gọi `https://api.telegram.org/bot<TOKEN>/getUpdates`) để lấy **Chat ID**.
4. Vào **Cài đặt → Kênh cảnh báo → Telegram Bot**, dán Token + Chat ID, bật công tắc và bấm **Gửi thử**.

### Discord Webhook
1. Mở kênh Discord bạn muốn nhận thông báo → **Edit Channel → Integrations → Webhooks → New Webhook**.
2. Copy **Webhook URL**, dán vào **Cài đặt → Kênh cảnh báo → Discord Webhook** và bấm **Gửi thử**.

### Email (Gmail SMTP)
1. Bật xác minh 2 bước cho tài khoản Google và tạo **App Password** (16 ký tự).
2. Điền Host `smtp.gmail.com`, Port `465`, tài khoản Gmail, App Password và email nhận thông báo.

---

## 6. Nếu modem nhà mạng tắt cả UPnP và SNMP

Nhiều modem nhà mạng (VNPT / Viettel / FPT) tắt mặc định UPnP hoặc SNMP vì lý do bảo mật:
- Bạn vẫn theo dõi được **100% các chỉ số khác**: Ping Gateway vs Internet, Jitter, Packet Loss, DNS, Speedtest, Thiết bị LAN, Dịch vụ nội bộ và Cảnh báo Telegram/Discord.
- Nếu muốn biểu đồ băng thông tổng cả nhà, bạn có thể đăng nhập modem **1 lần duy nhất** để bật UPnP IGD hoặc gắn thêm 1 router phụ (ASUS, MikroTik, OpenWrt) chạy chế độ PPPoE (Bridge modem nhà mạng) rồi bật SNMP trên router phụ.

---

## Kiểm thử tự động

```bash
npm test
npm run build
```
