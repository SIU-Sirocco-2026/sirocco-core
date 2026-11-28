<!-- SPDX-License-Identifier: Apache-2.0 -->

<img align="right" src="docs/media/team-sirocco-logo.png" width="72" height="72" alt="Logo đội Sirocco">

# Sirocco Core

Sirocco Core là nền tảng headless cho ứng dụng cần đăng nhập, chạy quy trình, ghi dữ liệu và lưu tệp qua HTTP. Mỗi ứng dụng giữ giao diện và nghiệp vụ riêng. Backend gọi các dịch vụ dùng chung qua Gateway.

[Chạy thử](#chạy-thử) · [Kết nối ứng dụng](#kết-nối-ứng-dụng) · [Video demo (bản v0.2.0)](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/download/v0.2.0/Sirocco-Core-EcoTrack-Ban-Nop.mp4) · [Bản phát hành mới nhất](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/latest)

## Chạy thử

Cần Git, Docker Compose và Node.js theo [`.nvmrc`](.nvmrc). Phiên bản pnpm được ghim trong [`package.json`](package.json). Chạy từ thư mục mã nguồn Core.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo:init
pnpm demo:up
pnpm demo:verify
```

`pnpm demo:verify` chạy client độc lập qua Gateway để kiểm tra đăng nhập, workflow và tệp. Gateway mặc định ở `http://localhost:8088`. Dùng `GET /api/health/ready` để kiểm tra Core đã sẵn sàng.

[Kiểm cổng, Docker và dữ liệu local](docs/INSTALL-CHECKS.md) · [Dựng từ bản phát hành](docs/BAN-PHAT-HANH.md)

## Core cung cấp gì

```mermaid
flowchart TB
    accTitle: Ranh giới của Sirocco Core
    accDescr: Người dùng đăng nhập qua Keycloak. Backend gọi Core qua APISIX. Core cung cấp workflow, bản ghi và tệp có kiểm dịch.
    user["Người dùng"] -->|"Đăng nhập"| identity["Keycloak · OIDC"]
    user -->|"Thao tác"| application["Ứng dụng"]
    application -->|"Backend gọi HTTP"| gateway["APISIX Gateway"]
    gateway --> api["Sirocco Core API"]
    api --> workflow["Workflow · Flowable"]
    api --> records["Bản ghi · PostgreSQL"]
    api --> files["Tệp · SeaweedFS và ClamAV"]
    classDef platform fill:#07304a,stroke:#16869a,color:#ffffff
    class api platform
```

| Dịch vụ | Ứng dụng dùng để |
| --- | --- |
| [Identity](docs/IDENTITY-ONBOARDING.md) | Đăng nhập qua OIDC và dùng danh tính đã xác thực khi gọi API. |
| [Gateway và Connector v2](docs/CONNECTOR-CONTRACT.md) | Kết nối backend qua một điểm vào và cấp quyền theo dịch vụ cho từng client. |
| [Workflow](docs/WORKFLOW-VERSIONS.md) | Triển khai BPMN, khởi chạy quy trình và theo dõi tác vụ. |
| [Bản ghi](docs/STRUCTURED-RECORDS.md) | Lưu và truy vấn bản ghi thuộc namespace được cấp quyền. |
| [Tệp](docs/CONNECTOR-CONTRACT.md) | Gửi tệp vào vùng cách ly, kiểm tra trạng thái quét và đọc tệp đã được xác minh khi có quyền. |

[Luồng API, workflow và kiểm dịch tệp](docs/KIEN-TRUC.md)

## Kết nối ứng dụng

Với tích hợp mới, chạy Core ở chế độ `CORE_CONNECTOR_MODE=scoped` để dùng Connector v2.

1. Mở [công cụ kết nối](tools/sirocco-integration-guide/README.md), điền URL Core, chọn dịch vụ và tải ZIP cho backend.
2. Người vận hành cấp quyền trên Core và chuyển credential qua kênh riêng.
3. Lập trình viên giải nén ZIP ở nơi backend chạy, cài credential qua môi trường và chạy lệnh kiểm. Mở `receipt.json` để xem kết quả từng dịch vụ.

Biên nhận xác nhận khả năng truy cập và độ sẵn sàng của dịch vụ đã chọn. Kiểm tác vụ nghiệp vụ riêng bằng workflow mẫu trong sandbox.

[Hướng dẫn Connector v2](docs/CONNECT-AN-APPLICATION.md) · [Ví dụ HTTP độc lập](examples/independent-client/README.md)

## Demo EcoTrack

EcoTrack dùng dữ liệu PM2.5 giả lập để mở một phiếu xác minh. Core ghi kết luận, nhưng phản hồi về EcoTrack bị gián đoạn. Sau khi khởi động lại, EcoTrack đối soát với Core và gắn kết luận vào đúng phiếu.

[Ảnh động mô tả ca đối soát](docs/media/ecotrack-doi-soat.gif) · [Video demo (bản v0.2.0)](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/download/v0.2.0/Sirocco-Core-EcoTrack-Ban-Nop.mp4) · [Bản phát hành và kết quả kiểm thử (v0.2.1)](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.1)

## Tài liệu và đóng góp

- **Tích hợp** · [OpenAPI](docs/openapi.yaml) · [Di trú Connector v1 → v2](docs/CONNECTOR-MIGRATION.md)
- **Vận hành** · [Sao lưu và phục hồi tệp](docs/BACKUP-FILE.md) · [Đóng gói Core và SDK](docs/BAN-PHAT-HANH.md#đóng-gói-core-và-sdk)
- **Dự án** · [Gửi góp ý](https://github.com/SIU-Sirocco-2026/sirocco-core/issues) · [Đóng góp](CONTRIBUTING.md) · [Quy tắc ứng xử](CODE_OF_CONDUCT.md) · [Báo vấn đề bảo mật](SECURITY.md)
- **Phát hành** · [Changelog](CHANGELOG.md) · [Apache-2.0](LICENSE) · [NOTICE](NOTICE) · [Giấy phép phụ thuộc](THIRD_PARTY_NOTICES.md) · [Nguồn gốc mã](docs/PROVENANCE.md)
