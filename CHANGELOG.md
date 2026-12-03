<!-- SPDX-License-Identifier: Apache-2.0 -->
# Lịch sử thay đổi Sirocco Core

## [v0.2.4](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.4) - 2026-12-03

### Changed

- Đồng bộ công cụ hướng dẫn tích hợp (`tools/sirocco-integration-guide/`) và chủ đề đăng nhập Keycloak (`infra/keycloak/themes/schoolops/`) theo ngôn ngữ thiết kế kiến trúc góc vuông, nền trung tính phẳng `#f4f6f8` / `#f3f5f8`, vạch nhấn đỉnh sắc nét và tương phản trạng thái rõ ràng.
- Tinh chỉnh kiểu chữ giá trị rỗng (`Chưa nhập`) dùng sans-serif và căn chỉnh nút thao tác trên màn hình hẹp của công cụ kết nối.

## [v0.2.3](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.3) - 2026-12-02

- Cập nhật `fast-xml-parser` lên `5.12.1` để xử lý [GHSA-7cfw-w2rf-f3jc](https://github.com/advisories/GHSA-7cfw-w2rf-f3jc) trong dịch vụ và SDK Core.

## [v0.2.2](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.2) - 2026-12-01

### Added

- Bổ sung `README.en.md` song ngữ Anh–Việt, `CITATION.cff`, `ROADMAP.md`, `.editorconfig` và kiểm tra liên kết tự động `scripts/check-docs-links.mjs` trên CI.
- Bổ sung bảng địa chỉ bản chạy thử trực tuyến (`schoolops.salgo.io.vn`, `ecotrack.salgo.io.vn`, `auth.salgo.io.vn`), sơ đồ kiến trúc SVG và ma trận đối chiếu đầy đủ Đề thi & Thể lệ OLP PMNM 2026 trong `docs/OLP-2026.md`.

### Changed

- Đồng bộ số liệu danh mục phòng SIU (`67` phòng đối chiếu, `130` bản ghi phòng gồm lưu trữ/demo, `536` thiết bị mô phỏng) trong `docs/OLP-2026.md`.

## [v0.2.1](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.1) - 2026-11-28

### Added

- Ghi rõ các trường `VerifiedScanReceipt` (`objectKey`, `checksum`, `size`, `scanVersion`, `scannedAt`) do `promoteWithReceipt()` trả về trong `docs/CONNECTOR-CONTRACT.md`.

### Changed

- Chốt phiên bản phát hành chính thức `v0.2.1` trên nhánh `main` từ mốc `v0.2.1-rc.2`.
- Cập nhật liên kết phát hành trong `README.md` và `docs/BAN-PHAT-HANH.md`, ghi rõ video tham chiếu từ mốc `v0.2.0`.

## 0.2.1-rc.2

- Tích hợp API quản lý danh tính và quyền theo phạm vi để quản trị tài khoản SchoolOps.
- Giữ các hợp đồng workflow, tệp và bản ghi cấu trúc cho những ứng dụng đang dùng Core.
- Ghi giấy phép trong mã công cụ tích hợp, tách gói nguồn và SDK theo cùng commit để kiểm lại khi cài SchoolOps.

## [v0.2.0](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.0) - 2026-11-25

### Added

- Công cụ Node.js và Express bàn giao quyền, tải gói kiểm kết nối và đọc biên nhận tác vụ từ backend.
- Connector đọc danh sách và lịch sử tác vụ theo phạm vi ứng dụng, phục vụ đối soát quy trình.

### Changed

- Giao diện kết nối trình bày ba bước và hiển thị cấu hình phiên cùng việc cần làm.
- Gói phát hành đi cùng hướng dẫn dựng Core, cặp phiên bản EcoTrack tương thích và video.

### Fixed

- Lượt đọc biên nhận hoặc tải gói của cấu hình cũ không ghi đè phiên đang xem.

## 0.2.0-dev.0

- Thêm dịch vụ bản ghi có cấu trúc. Ứng dụng đăng ký schema theo phiên bản, ghi có điều kiện và đọc lại lịch sử trong namespace của client. Khi mất phản hồi, gửi lại cùng mã thao tác, đường dẫn và nội dung để nhận kết quả ban đầu. Schema có thể yêu cầu tham chiếu tác vụ đã hoàn tất và biên nhận tệp sạch. [Hợp đồng dịch vụ bản ghi](docs/STRUCTURED-RECORDS.md)
- SDK trả `retryAfterMs` khi Gateway giới hạn yêu cầu để ứng dụng quyết định khi nào gửi lại. APISIX tra lại DNS theo TTL 5 giây để tìm địa chỉ mới sau khi thay container API.
- Connector v2 báo trạng thái workflow, kho tệp và bộ quét theo scope của từng ứng dụng. Bộ kiểm kết nối chỉ kiểm các dịch vụ trong manifest. API `/ready` gộp vẫn phục vụ client đã tích hợp.
- Bổ sung manifest, client HTTP mẫu và hướng dẫn đăng ký credential, triển khai BPMN, giảm scope và đối soát khi mất phản hồi. Bộ kiểm cài đặt phát hiện cổng, project hoặc tài nguyên dùng chung trước khi dựng dịch vụ.
- Hướng dẫn đăng ký OIDC, sao lưu mã hóa và giữ phiên bản BPMN cho hồ sơ đang xử lý. Ứng dụng chọn định nghĩa mặc định cho hồ sơ mới.

## 0.1.0-rc.9

- Đóng gói Core theo commit nguồn và checksum để SchoolOps tái lập bản phụ thuộc.
- Dùng connector v2 có quyền và nhật ký thao tác theo ứng dụng cho workflow và tệp. Mã nghiệp vụ, giao diện và database hồ sơ nằm trong SchoolOps.
