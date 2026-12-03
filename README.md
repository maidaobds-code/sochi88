# Sổ Thu Chi

Web app quản lý khách hàng và thu chi theo ngày, có đăng nhập bằng mật khẩu và mã xác thực 2 lớp (TOTP).

## Chạy

```powershell
npm install
npm run dev          # http://localhost:5173 (Vite + API cùng một cổng)
```

Bản chạy thật:

```powershell
npm run build
npm start
```

Lần chạy đầu sẽ tạo tài khoản `admin`, mật khẩu ngẫu nhiên lưu ở `data/admin-initial-password.txt`.
Có thể đặt trước bằng biến môi trường `ADMIN_USERNAME` / `ADMIN_PASSWORD`. Đổi mật khẩu xong thì xóa file đó.

## Chức năng

- `/dangnhap`: tài khoản, mật khẩu, mã xác thực (bỏ trống nếu chưa bật 2 lớp). Khóa 15 phút sau 5 lần sai.
- `/`: danh sách khách theo ngày: thu, chi trong ngày, số dư lũy kế; tìm kiếm, thêm, sửa, xóa.
- `/customers/:id/:date`: nhập thu/chi (hiểu `1.500.000`, `200k`, `1,5tr`), sửa/xóa giao dịch, tổng ngày/tổng tất cả, lịch sử.
- `/nhap-tin`: dán tin nhắn, mỗi dòng một khoản (`Anh Nam thu 1,5tr tiền hàng`, `Tanaka thu 5000 yên`, `Hùng 3 thùng x 120k`). App tự tách khách, thu/chi, số tiền, loại tiền; dòng lỗi bôi đỏ; cộng tổng riêng tiền Việt và tiền Nhật; lưu một lần, tự tạo khách mới.
- Hai loại tiền: tiền Việt (đ, k, tr) và tiền Nhật (yên, ¥, 円; `man`/`m`/万 = ¥10.000, `sen`/`s`/千 = ¥1.000). Ghi man/sen/m/s là tự hiểu tiền Nhật; đơn hàng tự chuyển sang tiền Nhật theo đơn vị của tiền khách trả. Mỗi khách có loại tiền mặc định. Tỷ giá 1 ¥ = ? đ cài ở trang Tài khoản để hiện tổng quy đổi.
- `/admin` (chỉ tài khoản quản trị, tài khoản tạo đầu tiên) có 3 tab:
  - **Sản phẩm & viết tắt**: thêm/sửa sản phẩm, mỗi sản phẩm có danh sách viết tắt (`cc, cô ca`). Viết tắt phải có chữ và không trùng với sản phẩm khác.
  - **Tỷ giá**: 1 ¥ = ? đ. Giá sản phẩm / tiền khách trả khác loại tiền của đơn sẽ được nhân (hoặc chia) tỷ giá rồi làm tròn; cũng dùng cho tổng quy đổi.
  - **Cấu hình đọc tin & công thức**: sửa từ khóa thu/chi (bộ có sẵn tiếng Việt, 日本語, English hoặc tự thêm), dấu nhân, đơn vị tiền (hệ số chỉ là 1, 10, 100, 1.000…), công thức % khi thu/chi và làm tròn; có ô chạy thử. Mỗi khách có thể cài % riêng. Giao dịch lưu cả số gốc và % đã áp.
- `/san-pham`: danh mục sản phẩm (tên, mã, đơn vị, đơn giá, loại tiền, tồn kho; để trống tồn kho nếu không theo dõi). Tên sản phẩm phải có chữ.
- `/don-hang`: một ô duy nhất: dòng đầu là tên khách (hoặc `Tên khách: hàng...` trên một dòng), sau đó là danh sách hàng lẫn tiền khách trả, xuống dòng hoặc ngăn bằng `,` `.` (`Coca 3, Bia Tiger 2. Mì Hảo Hảo 10` rồi dòng `500k`). Phần chỉ có số tiền (`500k`, `500.000`, `trả 1,5tr`, `ck 100k`) là tiền khách trả, nhiều phần thì cộng lại; dấu `,` `.` giữa hai chữ số thuộc về con số. App kiểm tra từng món trong danh mục (không dấu, không phân biệt hoa thường, theo tên hoặc mã): món có hàng thì tính số lượng × đơn giá, món không có / hết / không đủ thì không tính. Hiện tiền hàng, tiền khách trả, số trả lại hoặc còn thiếu. Khi lưu: trừ tồn kho, ghi sổ thu (khách trả) và chi (tiền thừa trả lại).
- `/report`: báo cáo theo khoảng ngày (theo khách, theo ngày), in, xuất CSV.
- `/changepass`: đổi mật khẩu, bật/tắt mã xác thực bằng QR (Google Authenticator, Authy...).

## Kỹ thuật

- Backend: Express + `node:sqlite` (Node 22.13+), dữ liệu ở `data/app.db`.
- Mật khẩu băm scrypt; phiên đăng nhập là cookie HttpOnly SameSite=Strict, token lưu dạng SHA-256.
- Frontend: React 18, React Router, Bootstrap 5.
