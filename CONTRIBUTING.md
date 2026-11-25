<!-- SPDX-License-Identifier: Apache-2.0 -->

# Đóng góp cho Sirocco Core

Mở [issue](https://github.com/SIU-Sirocco-2026/sirocco-core/issues) để báo lỗi hoặc đề xuất thay đổi. Khi báo lỗi, ghi phiên bản Core, bước gặp lỗi, kết quả mong đợi và thông báo đã bỏ token, khóa và dữ liệu thật. Với vấn đề bảo mật, xem [cách báo riêng](SECURITY.md).

## Kiểm tra thay đổi

Dùng Node.js theo [`.nvmrc`](.nvmrc) và phiên bản pnpm trong [`package.json`](package.json). Chạy các lệnh sau ở thư mục gốc.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
pnpm test
```

Nếu thay đổi ảnh hưởng luồng đăng nhập, workflow hoặc tệp qua Gateway, chạy thêm [demo với client độc lập](README.md#chạy-thử). Nếu sửa API, cập nhật [OpenAPI](docs/openapi.yaml) hoặc [hợp đồng Connector](docs/CONNECTOR-CONTRACT.md) tương ứng.

Gửi pull request vào `main`. Mô tả phần đã sửa, liên kết issue nếu có và ghi các lệnh kiểm tra đã chạy.
