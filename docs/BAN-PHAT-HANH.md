<!-- SPDX-License-Identifier: Apache-2.0 -->
# Dựng Sirocco Core từ bản phát hành

Chọn đúng phiên bản trong [GitHub Releases](https://github.com/SIU-Sirocco-2026/sirocco-core/releases). Với cặp triển khai hai kho, dùng gói nguồn Core và SchoolOps trong cùng bộ bàn giao. Manifest ghi SHA nguồn và phiên bản của hai thành phần. Đối chiếu SHA-256 trong `SHA256SUMS` trước khi giải nén.

## Dựng Core

Cài Node.js theo `.nvmrc`, Git, pnpm theo `package.json` và Docker Compose. Giải nén `sirocco-core-<phiên-bản>-source.tar.gz` vào thư mục mới, rồi vào thư mục `sirocco-core` vừa giải nén. Tệp `SOURCE-REVISION` cho biết commit được dùng khi dựng.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm build
pnpm test
pnpm demo:init
pnpm demo:up
pnpm demo:verify
```

Chọn project Compose riêng khi dựng cạnh hệ thống khác. Xem [kiểm điều kiện cài](INSTALL-CHECKS.md). Đặt `CORE_CONNECTOR_MODE=scoped` trước khi khởi động môi trường dùng để kết nối app.

## Đóng gói Core và SDK

Từ checkout sạch, chạy lệnh sau với Docker đang hoạt động.

```sh
node scripts/pack-core.mjs OUTPUT_DIRECTORY
```

Lệnh dựng trong image Linux đã ghim và ghi gói SDK cùng SHA-256 vào thư mục đầu ra. [Nguồn gốc mã và cách xác định commit của gói](PROVENANCE.md).

SchoolOps lấy gói SDK từ đầu ra Core tương ứng. SDK và source tarball của Core dùng cùng `SOURCE-REVISION`. Phát hành gói SDK ở phía Core để SchoolOps có thể tải riêng theo manifest.

## Chạy công cụ kết nối

```sh
cd tools/sirocco-integration-guide
npm ci
npm run build
npm start
```

Mở `http://127.0.0.1:4178`, chọn dịch vụ, nhập URL Connector và tải ZIP. Chạy lệnh kiểm từ backend rồi mở `receipt.json` trên web. [Hướng dẫn](../tools/sirocco-integration-guide/README.md).

## Dùng EcoTrack và client độc lập

Tải gói nguồn [Eco-Track](https://github.com/SIU-Sirocco-2025/Eco-Track/releases) (từ `v2.0.0`, hoặc nhánh tích hợp tương thích Core v2) và làm theo `integrations/sirocco/README.md`. EcoTrack dùng MongoDB riêng, Core Gateway và một client Keycloak. Chỉ dùng dữ liệu thử nghiệm khi diễn tập.

[Client Python](../examples/independent-client/README.md) chạy một quy trình với credential riêng. [Hợp đồng Connector](CONNECTOR-CONTRACT.md) mô tả scope, biên nhận và cách đối soát.

Video lưu trên release `v0.2.0` trình bày kiến trúc, công cụ web kết nối backend và ca EcoTrack ở mốc phát hành đó. Xem `KIEM-THU.json` trên bản phát hành mới nhất (`v0.2.2`) để đối chiếu commit và kết quả kiểm thử của bản hiện hành.
