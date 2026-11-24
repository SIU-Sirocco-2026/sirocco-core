![Sirocco Core, nền tảng DX-OS headless của Team Sirocco](docs/media/sirocco-core-banner.png)

# Sirocco Core

Sirocco Core cung cấp Identity/SSO, API Gateway, PostgreSQL, kho tệp SeaweedFS, kiểm dịch ClamAV và workflow Flowable cho ứng dụng gọi qua HTTP. Repo này build API và worker Foundation độc lập. SchoolOps chạy trong deployment riêng.

## Kiến trúc ca kiểm OLP 2026

EcoTrack và app Python dùng Connector qua APISIX. Trong ca EcoTrack, trình duyệt đăng nhập qua Keycloak bằng OIDC PKCE. App Python gọi Connector với credential riêng có scope.

```mermaid
flowchart TB
    accTitle: Kiến trúc ca kiểm OLP 2026
    accDescr: EcoTrack và app Python gọi Connector qua APISIX. Người dùng EcoTrack đăng nhập qua Keycloak. API Core điều phối workflow và lưu dữ liệu, còn worker xử lý kiểm dịch tệp.
    eco["EcoTrack"] --> gateway["APISIX Gateway"]
    python["App Python"] -->|"Credential riêng"| gateway
    eco -. "OIDC PKCE" .-> identity["Keycloak · Identity"]
    gateway --> api["Core API · Connector"]
    api --> flowable["Flowable · Workflow"]
    api --> database["PostgreSQL · Bản ghi và journal"]
    api --> objects["SeaweedFS · Tệp"]
    worker["Core worker"] -->|"Lấy việc quét"| database
    worker --> objects
    worker --> scanner["ClamAV · Kiểm dịch"]
```

## Bản kiểm OLP 2026

[Bản phát hành thử `olp-2026-rc.2`](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/olp-2026-rc.2) ghim Core `4b366c1` đã chạy cùng EcoTrack `504859d` và một client Python độc lập. [Hướng dẫn OLP](docs/OLP-2026.md) chỉ cách dựng từ nguồn, khôi phục đúng bản EcoTrack và chạy công cụ tích hợp ba bước.

EcoTrack dùng Core để xác minh bản chụp PM2.5 tổng hợp và xử lý một phản ánh qua hai vai. Sau khi Core đã ghi nhưng EcoTrack mất phản hồi, app khởi động lại và hiển thị kết luận trên đúng phiếu. Client Python kết nối với credential riêng và hoàn tất một tác vụ. Một ca riêng kiểm ghi hai phiên bản của bản ghi cấu trúc qua Gateway.

[Kết quả dựng từ tarball và sơ đồ phục hồi](docs/OLP-2026.md#kết-quả-đã-quan-sát).

## Chạy Core

Để kết nối phần mềm khác, đọc [hướng dẫn kết nối ứng dụng](docs/CONNECT-AN-APPLICATION.md): đầu vào hai bên cần cung cấp, kiểm manifest, cấp client, triển khai workflow, giảm quyền runtime và đối soát lỗi. Công cụ `scripts/connector-check.mjs` kiểm cấu hình offline hoặc kiểm kết nối bằng `--live` mà không tạo tài nguyên.

Khi triển khai BPMN mới, xem [cách giữ phiên bản cho hồ sơ đang chạy](docs/WORKFLOW-VERSIONS.md).

Ứng dụng có thể đăng ký schema, lưu và đọc lại các phiên bản bản ghi qua connector v2. Xem [hợp đồng dịch vụ bản ghi](docs/STRUCTURED-RECORDS.md) để cấp scope, ghi theo phiên bản kỳ vọng và đối chiếu tham chiếu chứng cứ.

Cài Git, Docker Compose và Node theo `.nvmrc`, rồi chạy từ checkout Core. [Hướng dẫn kiểm điều kiện cài](docs/INSTALL-CHECKS.md) giải thích cổng, project, network và dữ liệu volume được dùng lại.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo:init
pnpm demo:up
pnpm demo:verify
```

Cấu hình local mặc định dùng gateway `http://localhost:8088` và Identity `http://localhost:8180`. Chọn cổng riêng bằng `SIROCCO_WEB_PORT` và `SIROCCO_AUTH_PORT` trước khi init. Để chuẩn bị kết nối SchoolOps, đặt thêm `SIROCCO_APP_WEB_PORT` trước lần khởi tạo đầu tiên và chạy `pnpm demo:core:link:init` để tạo credential server, network riêng và cấu hình connector v2. Sau khi Core khởi động, chạy `pnpm demo:core:link:register` để cấp quyền cho client đã cấu hình. Truy cập `/api/health/ready` để xem trạng thái. Dùng [OpenAPI](docs/openapi.yaml) và [client mẫu](examples/headless-client/README.md) để gọi tác vụ và tệp.

Identity có cấu hình demo tương thích SchoolOps. Tài khoản mẫu và password grant chỉ phục vụ diễn tập local. Giữ `.env`, cấu hình sinh và credential connector ở nơi riêng. Connector v2 cấp scope cho từng ứng dụng server và kiểm quyền đối với definition, process, task và tệp. Các ứng dụng gọi cùng hợp đồng typed HTTP. Xem [hợp đồng connector](docs/CONNECTOR-CONTRACT.md), [client độc lập](examples/independent-client/README.md) và [di trú từ v1](docs/CONNECTOR-MIGRATION.md). Bản clone này được tách từ `packages/core` tại SchoolOps commit `b654b46a4db7c43660a3c44902953247d3756f90`. Hạ tầng và client mẫu được đưa sang từ cùng commit.

Xem [lịch sử thay đổi](CHANGELOG.md), giấy phép [Apache-2.0](LICENSE), [NOTICE](NOTICE), [nguồn gốc mã](docs/PROVENANCE.md) và [giấy phép phụ thuộc](THIRD_PARTY_NOTICES.md).

## Kết nối ứng dụng bên thứ ba

[Dùng công cụ web hướng dẫn](tools/sirocco-integration-guide/README.md) để tạo gói cấu hình, bàn giao quyền và kiểm tra từ backend. Công cụ chạy riêng với Core.

## Đóng gói cho SchoolOps

Chạy `node scripts/pack-core.mjs OUTPUT_DIRECTORY` từ checkout sạch. Lệnh lấy Git source tại commit hiện tại, build và pack trong image Linux đã ghim digest. Dùng tarball và tệp SHA-256 tạo ra để khóa đúng bản ở SchoolOps. Máy Windows và Linux đều dùng cùng lệnh.
