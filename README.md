<!-- SPDX-License-Identifier: Apache-2.0 -->

<img align="right" src="docs/media/team-sirocco-logo.png" width="80" alt="Logo đội Sirocco">

# Sirocco Core

**Một nền tảng headless cho ứng dụng cần đăng nhập, xử lý dữ liệu và chạy quy trình qua API.** Mỗi ứng dụng giữ giao diện và nghiệp vụ riêng. Sirocco Core cung cấp các dịch vụ dùng chung qua Gateway.

[Chạy thử](#chạy-thử) · [Kết nối ứng dụng](#kết-nối-ứng-dụng) · [Video demo](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/download/v0.2.0/Sirocco-Core-EcoTrack-Ban-Nop.mp4) · [Bản phát hành](https://github.com/SIU-Sirocco-2026/sirocco-core/releases)

## Chạy thử

Cần Git, Docker Compose và Node.js theo [`.nvmrc`](.nvmrc). Phiên bản pnpm được ghim trong [`package.json`](package.json). Chạy từ thư mục mã nguồn Core.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo:init
pnpm demo:up
pnpm demo:verify
```

`pnpm demo:verify` chạy một client độc lập qua Gateway để kiểm đăng nhập, workflow và tệp. Gateway mặc định ở `http://localhost:8088`. Dùng `/api/health/ready` để xem Core đã sẵn sàng chưa.

[Kiểm cổng, Docker và dữ liệu local](docs/INSTALL-CHECKS.md) · [Dựng đúng bản phát hành từ tarball](docs/BAN-PHAT-HANH.md)

## Kết nối ứng dụng

Mở [công cụ kết nối](tools/sirocco-integration-guide/README.md), chọn dịch vụ rồi tải ZIP cho backend. Người vận hành cấp quyền trên Core. Lập trình viên chạy lệnh kiểm ở backend và mở `receipt.json` để xem kết quả.

- [Tích hợp backend qua Connector v2](docs/CONNECT-AN-APPLICATION.md) · [Chạy client HTTP độc lập](examples/independent-client/README.md)
- [Đăng nhập qua Keycloak và OIDC](docs/IDENTITY-ONBOARDING.md)

## Kiến trúc

![Backend của EcoTrack và app mẫu gọi Core qua APISIX. Flowable chạy quy trình, PostgreSQL lưu bản ghi, SeaweedFS giữ tệp và ClamAV kiểm dịch. Trình duyệt EcoTrack đăng nhập qua Keycloak.](docs/media/core-kien-truc.png)

**Xem trong EcoTrack.** Ca thử dùng dữ liệu PM2.5 giả lập. Sau khi Core đã ghi kết luận mà phản hồi bị mất, EcoTrack khởi động lại và đưa kết luận về đúng phiếu. [EcoTrack v1.2.0](https://github.com/SIU-Sirocco-2025/Eco-Track-Sirocco/releases/tag/v1.2.0) · [Gói và bằng chứng v0.2.0](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.0)

## Tài liệu và đóng góp

- **API** · [OpenAPI](docs/openapi.yaml) · [Hợp đồng Connector](docs/CONNECTOR-CONTRACT.md) · [API bản ghi](docs/STRUCTURED-RECORDS.md)
- **Vận hành** · [Phiên bản BPMN](docs/WORKFLOW-VERSIONS.md) · [Di trú Connector](docs/CONNECTOR-MIGRATION.md) · [Sao lưu](docs/BACKUP-FILE.md)
- **Dự án** · [Issue](https://github.com/SIU-Sirocco-2026/sirocco-core/issues) · [Changelog](CHANGELOG.md) · [Apache-2.0](LICENSE) · [NOTICE](NOTICE) · [Giấy phép phụ thuộc](THIRD_PARTY_NOTICES.md) · [Nguồn gốc mã](docs/PROVENANCE.md)

### Đóng gói cho SchoolOps

Từ checkout sạch, chạy `node scripts/pack-core.mjs OUTPUT_DIRECTORY`. Lệnh đóng gói trong image Linux đã ghim và trả SDK kèm SHA-256 để SchoolOps dùng đúng phiên bản. [Kết nối và di trú SchoolOps](docs/CONNECTOR-MIGRATION.md).
