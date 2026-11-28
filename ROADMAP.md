<!-- SPDX-License-Identifier: Apache-2.0 -->

# Lộ trình phát triển Sirocco Core

Tài liệu tóm tắt các mốc đã hoàn thành và hướng phát triển tiếp theo của nền tảng headless **Sirocco Core**.

## Mốc đã hoàn thành (`v0.2.0` → `v0.2.1`)

- Tách ranh giới nền tảng headless độc lập với kho ứng dụng nghiệp vụ ([SchoolOps](https://github.com/SIU-Sirocco-2026/sirocco-schoolops) và [Eco-Track](https://github.com/SIU-Sirocco-2025/Eco-Track)).
- Triển khai chế độ `CORE_CONNECTOR_MODE=scoped` trên Gateway APISIX, kiểm soát `Client ID`, hạn mức và cô lập namespace bản ghi/tác vụ.
- Hoàn thiện đường ống kiểm dịch tệp hai vùng SeaweedFS + ClamAV với biên nhận 5 trường `VerifiedScanReceipt`.
- Bổ sung dịch vụ bản ghi có cấu trúc (`expectedVersion`), journal idempotent khi mất phản hồi, và API quản trị danh tính Keycloak theo phạm vi.
- Đóng gói công cụ kết nối 3 bước (`tools/sirocco-integration-guide`) và phát hành chuẩn kèm `SOURCE-REVISION`, `SHA256SUMS` và CycloneDX SBOM.

## Định hướng tiếp theo

- **Thử nghiệm đa ứng dụng & tải cao**: Bổ sung kịch bản kiểm tải đồng thời nhiều ứng dụng trên cùng cụm Gateway/Flowable và công bố bảng đo độ trễ p95/p99.
- **Thu hồi phiên tức thời (OIDC Back-Channel Logout)**: Đồng bộ cơ chế thu hồi token ngay khi quản trị thay đổi hoặc thu hồi vai trò trên Keycloak.
- **Mở rộng SDK đa ngôn ngữ**: Bổ sung client mẫu chính thức cho Python và Go tuân thủ cùng hợp đồng OpenAPI 3.1 và idempotent journal.
- **Tự động hóa kiểm chứng tài liệu & phụ thuộc**: Duy trì kiểm tra liên kết nội bộ trên CI (`scripts/check-docs-links.mjs`) và rà soát phụ thuộc định kỳ.
