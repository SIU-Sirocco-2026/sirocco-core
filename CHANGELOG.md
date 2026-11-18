<!-- SPDX-License-Identifier: Apache-2.0 -->
# Lịch sử thay đổi Sirocco Core

## 0.2.0-dev.0

- Connector v2 báo trạng thái workflow, kho tệp và bộ quét theo scope của từng ứng dụng. Bộ kiểm kết nối chỉ kiểm các dịch vụ trong manifest. API `/ready` gộp vẫn phục vụ client đã tích hợp.
- Bổ sung manifest, client HTTP mẫu và hướng dẫn đăng ký credential, triển khai BPMN, giảm scope và đối soát khi mất phản hồi. Bộ kiểm cài đặt phát hiện cổng, project hoặc tài nguyên dùng chung trước khi dựng dịch vụ.
- Hướng dẫn đăng ký OIDC, sao lưu mã hóa và giữ phiên bản BPMN cho hồ sơ đang xử lý. Ứng dụng chọn định nghĩa mặc định cho hồ sơ mới.

## 0.1.0-rc.9

- Đóng gói Core theo commit nguồn và checksum để SchoolOps tái lập bản phụ thuộc.
- Dùng connector v2 có quyền và nhật ký thao tác theo ứng dụng cho workflow và tệp. Mã nghiệp vụ, giao diện và database hồ sơ nằm trong SchoolOps.
