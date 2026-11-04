# Sirocco Core

Sirocco Core cung cấp Identity/SSO, API Gateway, PostgreSQL, kho tệp SeaweedFS, kiểm dịch ClamAV và workflow Flowable cho ứng dụng gọi qua HTTP. Repo này build API và worker Foundation độc lập. SchoolOps chạy trong deployment riêng.

Cài Git, Docker Compose và Node theo `.nvmrc`, rồi chạy từ checkout Core:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo:init
pnpm demo:up
pnpm demo:verify
```

Cấu hình local mặc định dùng gateway `http://localhost:8088` và Identity `http://localhost:8180`. Chọn cổng riêng bằng `SIROCCO_WEB_PORT` và `SIROCCO_AUTH_PORT` trước khi init. Để chuẩn bị kết nối SchoolOps, đặt thêm `SIROCCO_APP_WEB_PORT` trước lần khởi tạo đầu tiên và chạy `pnpm demo:core:link:init` để tạo credential server và tên network riêng. Truy cập `/api/health/ready` để xem trạng thái. Dùng [OpenAPI](docs/openapi.yaml) và [client mẫu](examples/headless-client/README.md) để gọi tác vụ và tệp.

Identity có cấu hình demo tương thích SchoolOps. Tài khoản mẫu và password grant chỉ phục vụ diễn tập local. Giữ `.env`, cấu hình sinh và credential connector ở nơi riêng. Connector hiện hỗ trợ một ứng dụng server tin cậy. Bản clone này được tách từ `packages/core` tại SchoolOps commit `b654b46a4db7c43660a3c44902953247d3756f90`. Hạ tầng và client mẫu được đưa sang từ cùng commit.

Giấy phép [Apache-2.0](LICENSE). Xem [NOTICE](NOTICE).

## Đóng gói cho SchoolOps

Chạy `node scripts/pack-core.mjs OUTPUT_DIRECTORY` từ checkout sạch. Lệnh lấy Git source tại commit hiện tại, build và pack trong image Linux đã ghim digest. Dùng tarball và tệp SHA-256 tạo ra để khóa đúng bản ở SchoolOps. Máy Windows và Linux đều dùng cùng lệnh.
