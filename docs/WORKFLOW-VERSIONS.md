<!-- SPDX-License-Identifier: Apache-2.0 -->
# Giữ phiên bản quy trình cho hồ sơ đang chạy

Ứng dụng lưu definition ID nhận được sau lần triển khai BPMN. Mỗi hồ sơ lưu definition ID đã dùng để tạo process. Khi triển khai quy trình mới, ứng dụng chọn definition ID mới cho hồ sơ mới. Hồ sơ đang chạy tiếp tục trên definition ID đã lưu.

Trước khi đưa quy tắc mới vào dùng, ghi lại definition ID đang chọn và bản cấu hình của adapter. Lấy danh sách hồ sơ còn mở trong phạm vi ứng dụng được cấp quyền, nhóm theo definition ID và kiểm từng phiên bản còn hồ sơ chờ. Chạy một hồ sơ mẫu qua các nhánh mà adapter cần hỗ trợ. Đổi task key, thêm bước hoặc thêm biến có thể khiến adapter cũ không xử lý được hồ sơ mới.

Để quay lại cho các hồ sơ tạo sau, đặt lại definition ID trước đó trong cấu hình ứng dụng nếu định nghĩa vẫn khả dụng và adapter còn hỗ trợ nó. Giữ định nghĩa vừa triển khai để các hồ sơ đã bắt đầu trên định nghĩa đó có thể tiếp tục. Lưu thời điểm đổi lựa chọn và hai definition ID để đối soát.

EcoTrack giữ phiên bản quy tắc và cấu hình người xử lý cùng intent. Khi cùng source/revision đã có hồ sơ, việc đổi cấu hình báo conflict. Đội tích hợp cần quyết định rõ chính sách xử lý lại dữ liệu cũ trước khi tạo một cơ chế chuyển phiên bản.

## Diễn tập đã chạy

Một process A được tạo với definition đầu. Sau đó Core nhận BPMN có cùng process key và tên task thay đổi, tạo definition mới. Process B được tạo bằng definition mới. Qua API scoped, task A vẫn có tên ban đầu và task B có tên mới. Cả hai hoàn tất các bước review và confirm, kết quả được đọc lại từ lịch sử process.

Phép thử này kiểm việc ghim definition ID qua một lần triển khai. Khi thay đổi schema lưu trữ, cần kiểm riêng đường đọc dữ liệu cũ và chiến lược phục hồi migration.

## Sao lưu trước thay đổi

Giữ cấu hình phiên bản cùng bản sao dữ liệu. Với ứng dụng tích hợp, snapshot nhất quán gồm database ứng dụng, journal và workflow Core, kho tệp và cấu hình Identity cần phục hồi. Tạm dừng writer khi dùng cold backup.

Khi bảo trì PostgreSQL trong stack Core, dùng `docker compose restart postgres` với đúng project và các tệp Compose đang chạy. Compose khởi động lại Keycloak theo quan hệ phụ thuộc để tạo lại kết nối DB. Healthcheck Keycloak dùng mã HTTP 200 từ điểm kiểm readiness có kiểm kết nối DB. Sau khi các dịch vụ healthy, mở phiên trình duyệt mới để kiểm đăng nhập và đọc lại hồ sơ. Quan hệ restart của Compose áp dụng cho thao tác có chủ đích qua Compose. [Docker Compose](https://docs.docker.com/compose/how-tos/startup-order/) · [Keycloak health checks](https://www.keycloak.org/server/health).

Khi phục hồi vào môi trường thử riêng, kiểm process/task ID, definition ID, trạng thái đang chờ, revision và checksum chứng cứ tại mốc backup. Sau đó dùng credential và người xử lý phù hợp để tiếp tục công việc rồi đối soát kết quả. Xem hướng dẫn mã hóa tệp backup trong BACKUP-FILE.md.

Trong ca EcoTrack đã diễn tập, hồ sơ v2 chờ người gửi bổ sung. Bản phục hồi giữ nguyên process ID, task ID, definition ID, revision và mã băm của hai chứng cứ đã có. Nhóm thử gửi bổ sung và xác minh trên bản phục hồi qua connector có quyền hẹp, đọc được kết quả trong MongoDB và kiểm đủ bốn tệp chứng cứ cuối. Hồ sơ nguồn vẫn chờ bổ sung. Kết quả này áp dụng cho dữ liệu tại mốc sao lưu khi đã dừng writer.
