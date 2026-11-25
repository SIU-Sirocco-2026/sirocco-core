<!-- SPDX-License-Identifier: Apache-2.0 -->
# Dựng và trình diễn Sirocco Core v0.2.0

Tải gói nguồn từ [Sirocco Core v0.2.0](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.0). `DEPENDENCIES.json` ghim commit Core và EcoTrack. Đối chiếu mã SHA-256 trong `SHA256SUMS` trước khi giải nén.

## Dựng Core

Cài Node.js theo `.nvmrc`, Git và Docker Compose. Giải nén `sirocco-core-0.2.0-source.tar.gz` rồi chạy từ thư mục nguồn.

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

## Chạy công cụ kết nối

```sh
cd tools/sirocco-integration-guide
npm ci
npm run build
npm start
```

Mở `http://127.0.0.1:4178`, chọn dịch vụ, nhập URL Connector và tải ZIP. Chạy lệnh kiểm từ backend rồi mở `receipt.json` trên web. [Hướng dẫn](../tools/sirocco-integration-guide/README.md).

## Dùng EcoTrack và client độc lập

Tải gói nguồn [Eco-Track v1.2.0](https://github.com/SIU-Sirocco-2025/Eco-Track-Sirocco/releases/tag/v1.2.0) và làm theo `integrations/sirocco/README.md`. EcoTrack dùng MongoDB riêng, Core Gateway và một client Keycloak. Chỉ dùng dữ liệu thử nghiệm khi diễn tập.

[Client Python](../examples/independent-client/README.md) chạy một quy trình với credential riêng. [Hợp đồng Connector](CONNECTOR-CONTRACT.md) mô tả scope, biên nhận và cách đối soát.

Video trình bày kiến trúc, một lượt kết nối từ backend qua công cụ web và ca EcoTrack. Đoạn kiến trúc và EcoTrack giữ tư liệu từ lượt quay trước. Cảnh công cụ web dùng giao diện phân phối trong bản này. Tài sản `KIEM-THU.json` ghi phép thử riêng của đúng hai commit phát hành.
