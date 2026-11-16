<!-- SPDX-License-Identifier: Apache-2.0 -->
# Kiểm điều kiện cài đặt Core

Lệnh `node scripts/preflight.mjs` đọc cấu hình Compose hiện tại và kiểm engine, tên môi trường, quyền sở hữu mạng, volume và các cổng public. `pnpm demo:up` gọi phép kiểm này trước khi dựng stack.

Khi tạo môi trường mới, đặt `COMPOSE_PROJECT_NAME`, `SIROCCO_WEB_PORT` và `SIROCCO_AUTH_PORT` khác môi trường đang chạy trước `pnpm demo:init`. Core tạo tên mạng liên kết theo project nếu chưa có cấu hình. Dùng `SIROCCO_CORE_NETWORK` khi cần chọn tên mạng cụ thể. Cấu hình đã lưu và secret được giữ khi chạy init lại.

Nếu project đang được container của checkout khác sử dụng, lệnh báo checkout không khớp. Chọn project mới cho môi trường mới. Mạng external là tài nguyên chia sẻ do người vận hành cấu hình, cần xác nhận ứng dụng nối đúng gateway trước khi gửi nghiệp vụ.

Nếu chỉ còn volume cũ và container đã được xóa, lệnh liệt kê volume được tái sử dụng và thông báo cần lựa chọn dữ liệu. Dùng project mới để tạo môi trường trống. Giữ project cũ để tiếp tục dữ liệu hoặc diễn tập phục hồi có chủ đích.

Kết quả kiểm kê CPU và bộ nhớ phản ánh tài nguyên engine hiện được cấp. Một lượt local đã chạy stack trên engine có 12 CPU và khoảng 16 GB RAM, đồng thời với Core kiểm định khác. Tài nguyên cần cho ứng dụng và dữ liệu thực tế được đo trong môi trường sử dụng.

Docker báo hết dải mạng tự động có thể xuất hiện trên máy đã giữ nhiều môi trường. Kiểm subnet hiện có rồi đặt subnet riêng qua Compose override cho mạng `core` và `core-link`. Lưu override tại `.local/compose.override.json` để các lệnh vận hành Core cùng dùng. Chọn subnet phù hợp mạng máy và VPN của bạn.

Preflight dùng đường dẫn checkout ghi trong nhãn Docker để xác minh môi trường. Với Docker remote hoặc Compose được chạy từ một hệ điều hành khác, cần dùng công cụ vận hành tại nơi có thể đọc đường dẫn đó.

Khi đổi project trên một checkout đã có .env, hãy đặt rõ SIROCCO_CORE_NETWORK và hai cổng mới. Chỉ đổi COMPOSE_PROJECT_NAME vẫn giữ tên mạng đã lưu để tránh tự chuyển cấu hình dữ liệu đang có. Cấu hình TCP với cổng đơn trên Docker Desktop local là phạm vi đã kiểm.
