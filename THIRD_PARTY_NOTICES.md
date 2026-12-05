<!-- SPDX-License-Identifier: Apache-2.0 -->
# Giấy phép thành phần bên ngoài

[Apache-2.0](LICENSE) áp dụng cho mã do nhóm Sirocco viết. Các thư viện, công cụ và dịch vụ bên dưới giữ giấy phép của nhà phát hành. [Thông báo bản quyền của Core](NOTICE)

## Thư viện và công cụ build

| Thành phần | Phiên bản | Giấy phép và nguồn |
| --- | --- | --- |
| AWS SDK cho S3 | `@aws-sdk/client-s3@3.1156.0` | [Apache-2.0](https://github.com/aws/aws-sdk-js-v3/blob/main/LICENSE) |
| Express | `5.3.0` | [MIT](https://github.com/expressjs/express/blob/master/LICENSE) |
| fast-xml-parser | `5.12.1` | [MIT](https://github.com/NaturalIntelligence/fast-xml-parser/blob/master/LICENSE) |
| jose | `6.2.13` | [MIT](https://github.com/panva/jose/blob/main/LICENSE.md) |
| node-postgres | `pg@8.16.3` | [MIT](https://github.com/brianc/node-postgres/blob/master/LICENSE) |
| Zod | `4.6.6` | [MIT](https://github.com/colinhacks/zod/blob/main/LICENSE) |
| TypeScript | `5.9.3` | [Apache-2.0](https://github.com/microsoft/TypeScript/blob/v5.9.3/LICENSE.txt) |
| Khai báo kiểu cho Express, Node.js và `pg` | `5.0.3`, `22.18.6`, `8.15.5` | [MIT](https://github.com/DefinitelyTyped/DefinitelyTyped/blob/master/LICENSE) |
| pnpm | `11.25.0` | [MIT](https://github.com/pnpm/pnpm/blob/v11.25.0/LICENSE) |

`pnpm install --frozen-lockfile` lấy thư viện từ registry theo [lockfile](pnpm-lock.yaml). Core source archive và SDK không đóng kèm `node_modules`. Bảng trên liệt kê phụ thuộc trực tiếp và công cụ build. Bản kiểm kê đi kèm release cần lấy từ cây dependency đã cài theo đúng commit, lockfile và nền tảng.

## Dịch vụ trong Compose

| Dịch vụ | Image hoặc phiên bản | Giấy phép của dự án upstream |
| --- | --- | --- |
| PostgreSQL | `postgres:17.11-alpine3.23` | [PostgreSQL License](https://github.com/postgres/postgres/blob/REL_17_11/COPYRIGHT) |
| Keycloak | `26.8.1` | [Apache-2.0](https://github.com/keycloak/keycloak/blob/26.8.1/LICENSE.txt) |
| Flowable REST | `7.2.0` | [Apache-2.0](https://github.com/flowable/flowable-engine/blob/flowable-7.2.0/LICENSE) |
| SeaweedFS | `4.48` | [Apache-2.0](https://github.com/seaweedfs/seaweedfs/blob/4.48/LICENSE) |
| ClamAV | `1.5.4` | [GNU GPL v2](https://github.com/Cisco-Talos/clamav/blob/clamav-1.5.4/COPYING.txt) |
| Apache APISIX | `3.19.0-ubuntu` | [Apache-2.0](https://github.com/apache/apisix/blob/3.19.0/LICENSE) |
| Node.js | `22.16.0-alpine` | [MIT và thông báo của mã đi kèm Node.js](https://github.com/nodejs/node/blob/v22.16.0/LICENSE) |

[Compose](compose.yaml), [Dockerfile](Dockerfile) và [khóa image](infra/images.lock.json) ghi digest của các image. Người cài tải image từ registry. Core gửi tệp qua TCP cho dịch vụ ClamAV riêng. Bảng ghi giấy phép của dự án upstream. Khi phân phối image hoặc bản cài offline, kiểm thêm các lớp hệ điều hành, gói trong image và điều kiện phân phối của từng thành phần.
