<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

<img src="docs/media/sirocco-core-v0.2.4-banner.png" alt="Sirocco Core Banner" width="100%" />

<h3>Nền tảng headless cho ứng dụng nguồn mở cần định danh SSO, quản lý danh tính hai tầng, quy trình BPMN, bản ghi cấu trúc và lưu trữ tệp kiểm dịch qua HTTP.</h3>

<p>
  <strong>Tiếng Việt</strong> · <a href="README.en.md">English</a>
</p>

<p>
  <a href="https://core.salgo.io.vn"><img src="https://img.shields.io/badge/Trang_giới_thiệu-core.salgo.io.vn-0F766E?style=flat-square" alt="Trang giới thiệu Sirocco Core" /></a>
  <a href="https://schoolops.salgo.io.vn"><img src="https://img.shields.io/badge/Live_SchoolOps-schoolops.salgo.io.vn-8A1538?style=flat-square" alt="Live SchoolOps" /></a>
  <a href="https://ecotrack.salgo.io.vn"><img src="https://img.shields.io/badge/Live_Eco--Track-ecotrack.salgo.io.vn-146C43?style=flat-square" alt="Live Eco-Track" /></a>
  <a href="https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.4"><img src="https://img.shields.io/badge/Release-v0.2.4-0B556B?style=flat-square" alt="Release v0.2.4" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-1F6FEB?style=flat-square" alt="Apache-2.0" /></a>
  <img src="https://img.shields.io/badge/Node.js-22.16.0-3C873A?style=flat-square" alt="Node.js 22.16.0" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Unit_Tests-58_passed-1F883D?style=flat-square" alt="Unit Tests" />
  <img src="https://img.shields.io/badge/Connector_v2-Scoped-0E7490?style=flat-square" alt="Connector v2" />
</p>

<p>
  <a href="https://core.salgo.io.vn">Trang giới thiệu (core.salgo.io.vn)</a> ·
  <a href="docs/OLP-2026.md">Ma trận OLP 2026</a> ·
  <a href="#kiến-trúc-hệ-thống">Kiến trúc</a> ·
  <a href="#luồng-connector-v2-và-kiểm-dịch-tệp">Luồng Connector v2</a> ·
  <a href="#hệ-sinh-thái-và-tương-thích">Tương thích</a> ·
  <a href="#chạy-thử">Chạy thử</a> ·
  <a href="#kết-nối-ứng-dụng">Kết nối ứng dụng</a> ·
  <a href="#cấu-trúc-kho-mã-nguồn">Cấu trúc mã nguồn</a> ·
  <a href="#kiểm-thử-và-tài-liệu">Tài liệu</a>
</p>

</div>

---

**Sirocco Core** là tầng hạ tầng dùng chung không chứa giao diện nghiệp vụ (headless foundation) phục vụ nhiều ứng dụng độc lập như [Sirocco SchoolOps](https://github.com/SIU-Sirocco-2026/sirocco-schoolops) và [Eco-Track](https://github.com/SIU-Sirocco-2025/Eco-Track). Mỗi ứng dụng giữ toàn bộ giao diện, cơ sở dữ liệu và luật nghiệp vụ riêng, còn Core cung cấp dịch vụ định danh, quy trình BPMN, bản ghi cấu trúc và tệp kiểm dịch qua APISIX Gateway.

## Năng lực cốt lõi

- **Tách ranh giới ứng dụng và nền tảng**: Core không chứa UI hay bảng nghiệp vụ của ứng dụng nào; ứng dụng kết nối hoặc tách khỏi Core bằng manifest và credential riêng.
- **Cô lập quyền bằng Connector v2 (`CORE_CONNECTOR_MODE=scoped`)**: Mỗi backend được cấp `Client ID` và tập scope tối thiểu (`workflow.*`, `records.*`, `objects.*`, `scanner.*`, `identity.manage`); truy cập chéo tài nguyên ứng dụng khác trả `HTTP 404`.
- **Quản lý danh tính hai tầng (`/api/identity-admin`)**: Core giữ service account Keycloak và tách riêng quyền quản trị danh tính khỏi quyền `admin` ứng dụng. Đồng bộ hai pha (`prepare` → `complete`) gắn marker `siroccoProvisioningId` và `siroccoApplication` để ngăn chiếm đoạt tài khoản có sẵn.
- **Lưu tệp hai vùng và biên nhận sạch**: Tệp tải lên đi qua vùng cách ly trên SeaweedFS để ClamAV quét mã độc trước khi chuyển sang vùng sạch và cấp `VerifiedScanReceipt` gồm 5 trường (`objectKey`, `checksum`, `size`, `scanVersion`, `scannedAt`).
- **Đối soát bền vững khi gián đoạn**: Các lệnh ghi nhận `operationId` idempotent và journal tại Core, giúp ứng dụng đồng bộ lại đúng trạng thái đã cam kết sau khi mất phản hồi hoặc khởi động lại dịch vụ.

## Kiến trúc hệ thống

<div align="center">
  <img src="docs/media/core-architecture.svg" alt="Kiến trúc khối chức năng Sirocco Core và hạ tầng Docker Compose" width="100%" />
</div>

<details>
<summary>Xem sơ đồ Mermaid</summary>

```mermaid
flowchart TB
    accTitle: Ranh giới của Sirocco Core
    accDescr: Người dùng đăng nhập qua Keycloak. Backend gọi Core qua APISIX. Core cung cấp định danh, workflow, bản ghi và tệp có kiểm dịch.
    user["Người dùng"] -->|"Đăng nhập OIDC"| identity["Keycloak · OIDC"]
    user -->|"Thao tác"| application["Ứng dụng độc lập"]
    application -->|"Backend gọi HTTP"| gateway["APISIX Gateway · Connector v2"]
    gateway --> api["Sirocco Core API & Worker"]
    api --> identity_admin["Identity Admin · scope identity.manage"]
    api --> workflow["Workflow · Flowable BPMN"]
    api --> records["Bản ghi · PostgreSQL"]
    api --> files["Tệp · SeaweedFS & ClamAV"]
    classDef platform fill:#07304a,stroke:#16869a,color:#ffffff
    class api platform
```

</details>

### Các dịch vụ dùng chung

| Dịch vụ | Thành phần nền | Vai trò cho ứng dụng tích hợp | Tài liệu |
| --- | --- | --- | --- |
| **Identity & Identity Admin** | Keycloak (OIDC PKCE) · Express | Đăng nhập SSO, xác thực JWT theo membership hiện hành và API `/api/identity-admin` (`identity.manage`) đồng bộ danh tính hai pha không chia sẻ credential Keycloak. | [IDENTITY-ONBOARDING.md](docs/IDENTITY-ONBOARDING.md) |
| **Gateway & Connector** | Apache APISIX · Express | Một điểm vào HTTP duy nhất, kiểm soát hạn mức và cô lập quyền theo từng `Client ID`. | [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) |
| **Workflow** | Flowable + Business Key Guard | Triển khai gói BPMN bất biến theo phiên bản, khởi chạy quy trình và theo dõi tác vụ. | [WORKFLOW-VERSIONS.md](docs/WORKFLOW-VERSIONS.md) |
| **Bản ghi cấu trúc** | PostgreSQL | Đăng ký schema theo namespace, cập nhật kiểm soát phiên bản (`expectedVersion`) và lưu lịch sử. | [STRUCTURED-RECORDS.md](docs/STRUCTURED-RECORDS.md) |
| **Tệp & Kiểm dịch** | SeaweedFS · ClamAV | Cách ly tệp thô, quét mã độc tự động, chuyển sang vùng sạch và cấp biên nhận SHA-256. | [KIEN-TRUC.md](docs/KIEN-TRUC.md) |

## Luồng Connector v2 và Kiểm dịch tệp

<div align="center">
  <img src="docs/media/core-connector-flow.svg" alt="Sơ đồ tuần tự Connector v2, kiểm dịch tệp và đối soát idempotent" width="100%" />
</div>

## Trình diễn trực quan

<table>
  <tr>
    <td width="58%" valign="top">
      <p><strong>1. Công cụ kết nối ứng dụng mới (3 bước)</strong></p>
      <img src="docs/media/core-onboarding-demo.gif" alt="Quy trình kết nối ứng dụng mới với Sirocco Core" width="100%" />
      <p>Chọn dịch vụ Core, tải gói cấu hình <code>.zip</code>, chạy bộ kiểm độc lập và xác nhận journal <code>applied</code>.</p>
    </td>
    <td width="42%" valign="top">
      <p><strong>2. Ca đối soát phục hồi cùng Eco-Track</strong></p>
      <img src="docs/media/ecotrack-doi-soat.gif" alt="Minh họa đối soát kết luận giữa EcoTrack và Sirocco Core" width="100%" />
      <p>Eco-Track mở phiếu xác minh PM2.5 qua Core; khi phản hồi gián đoạn, hệ thống khởi động lại và đối soát đúng kết luận từ journal Core.</p>
      <p>
        <a href="https://github.com/SIU-Sirocco-2026/sirocco-core/releases/download/v0.2.0/Sirocco-Core-EcoTrack-Ban-Nop.mp4">Xem video demo đầy đủ (6m34s)</a>
      </p>
    </td>
  </tr>
</table>

<details>
<summary>Xem ảnh tổng hợp công cụ kết nối 3 bước và kiến trúc phân tầng Sirocco Core</summary>

<div align="center">
  <img src="docs/media/sirocco-core-v0.2.4-showcase.png" alt="Công cụ kết nối ứng dụng và kiến trúc phân tầng Sirocco Core" width="100%" />
</div>

</details>

## Hệ sinh thái và tương thích

| Thành phần | Phiên bản tương thích | Công nghệ & Cơ sở dữ liệu | Bản chạy trực tuyến |
| --- | --- | --- | --- |
| **Sirocco Core** | [`v0.2.4`](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.4) (`Apache-2.0`) | Node.js 22 · Express · APISIX · Keycloak · Flowable · PostgreSQL · SeaweedFS · ClamAV | [core.salgo.io.vn](https://core.salgo.io.vn) · [OIDC Discovery](https://auth.salgo.io.vn/realms/sirocco/.well-known/openid-configuration) |
| [**Sirocco SchoolOps**](https://github.com/SIU-Sirocco-2026/sirocco-schoolops) | [`v0.2.4`](https://github.com/SIU-Sirocco-2026/sirocco-schoolops/releases/tag/v0.2.4) (`Apache-2.0`) | React 19 · Express · PostgreSQL riêng | [schoolops.salgo.io.vn](https://schoolops.salgo.io.vn) |
| [**Eco-Track**](https://github.com/SIU-Sirocco-2025/Eco-Track) | [`v2.0.1`](https://github.com/SIU-Sirocco-2025/Eco-Track/releases/tag/v2.0.1) (`GPL-3.0-or-later`) | Pug/Leaflet · Express · MongoDB · Python LSTM · NGSI-LD | [ecotrack.salgo.io.vn](https://ecotrack.salgo.io.vn) |

## Chạy thử

Yêu cầu **Git**, **Docker Compose** (Linux containers) và **Node.js** theo [`.nvmrc`](.nvmrc) (phiên bản `pnpm` ghim tại [`package.json`](package.json)). Chạy từ thư mục mã nguồn Core:

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm demo:init
pnpm demo:up
pnpm demo:verify
```

`pnpm demo:verify` chạy client độc lập qua Gateway để kiểm tra đăng nhập OIDC, khởi chạy/hoàn tất workflow và tải tệp qua vùng kiểm dịch.

| Thông số mặc định | Giá trị | Ghi chú |
| --- | --- | --- |
| Gateway URL | `http://localhost:8088` | Đổi qua `SIROCCO_WEB_PORT` |
| Auth URL (Keycloak) | Theo cấu hình `.env` | Đổi qua `SIROCCO_AUTH_PORT` |
| Health check | `GET /api/health/ready` | Xác nhận Core API và các dịch vụ nền sẵn sàng |
| Cô lập môi trường thử | `COMPOSE_PROJECT_NAME`, `SIROCCO_CORE_NETWORK` | Đặt tên riêng trước `pnpm demo:init` khi chạy nhiều stack |

Xem thêm: [Kiểm điều kiện cài đặt & Docker](docs/INSTALL-CHECKS.md) · [Dựng từ gói phát hành chính thức](docs/BAN-PHAT-HANH.md).

## Kết nối ứng dụng

Với tích hợp mới, khởi chạy Core ở chế độ `CORE_CONNECTOR_MODE=scoped` để bật Connector v2:

1. Mở [công cụ kết nối](tools/sirocco-integration-guide/README.md), điền URL Core qua Gateway, chọn dịch vụ cần dùng và tải gói ZIP cho backend.
2. Người vận hành Core cấp quyền cho đúng `Client ID` và bàn giao credential qua kênh riêng.
3. Lập trình viên giải nén gói tại máy chạy backend, nạp credential qua biến môi trường và chạy kiểm tra để sinh `receipt.json` xác nhận từng dịch vụ.

Tham khảo: [Hướng dẫn Connector v2](docs/CONNECT-AN-APPLICATION.md) · [Ví dụ client HTTP độc lập](examples/independent-client/README.md) · [OpenAPI 3.1](docs/openapi.yaml).

## Cấu trúc kho mã nguồn

```text
sirocco-core/
├── src/          # Core API, Connector v2, identity-admin, structured records, storage/ClamAV
├── scripts/      # Khởi tạo stack, quản lý connector/identity, kiểm thử độc lập, đóng gói SDK
├── tools/        # Công cụ hướng dẫn kết nối 3 bước (sirocco-integration-guide)
├── examples/     # Client HTTP độc lập không phụ thuộc UI
├── infra/        # Cấu hình APISIX, digest image khóa chặt và script vận hành
├── test/         # Bộ kiểm thử đơn vị Core, connector, identity provider và hợp đồng API
└── docs/         # Kiến trúc, hợp đồng Connector v2, OpenAPI 3.1, ma trận OLP 2026
```

## Bảo đảm kiến trúc và Kiểm chứng

| Nguyên lý kiến trúc | Cơ chế trong Sirocco Core | Bằng chứng kiểm chứng |
| --- | --- | --- |
| **Tầng Headless độc lập** | Core không chứa UI/CSDL nghiệp vụ; mọi ứng dụng tách repo và CSDL riêng | [KIEN-TRUC.md](docs/KIEN-TRUC.md) · [SchoolOps](https://github.com/SIU-Sirocco-2026/sirocco-schoolops) · [Eco-Track](https://github.com/SIU-Sirocco-2025/Eco-Track) |
| **Cắm/rút ứng dụng an toàn** | Connector v2 (`scoped`), `Client ID`, giảm quyền sau cài đặt, đọc chéo trả `404` | [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) · [tools/sirocco-integration-guide](tools/sirocco-integration-guide/README.md) |
| **Quản lý danh tính hai tầng** | Tách quyền Core admin khỏi app admin; marker chống account takeover; kiểm membership từng request | [`src/identity-admin.ts`](src/identity-admin.ts) · [IDENTITY-ONBOARDING.md](docs/IDENTITY-ONBOARDING.md) |
| **Kiểm dịch & Toàn vẹn tệp** | SeaweedFS Cách ly → ClamAV → `promoteWithReceipt()` cấp biên nhận 5 trường | [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) · `pnpm demo:verify` |
| **Đối soát & Tái lập phát hành** | `operationId` journal, `SOURCE-REVISION`, `SHA256SUMS`, SBOM CycloneDX, CI xanh | [BAN-PHAT-HANH.md](docs/BAN-PHAT-HANH.md) · [PROVENANCE.md](docs/PROVENANCE.md) |

## Kiểm thử và tài liệu

Bản phát hành [v0.2.4](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.4) đồng bộ giao diện công cụ kết nối và chủ đề đăng nhập Keycloak theo ngôn ngữ kiến trúc góc vuông, giữ bản vá `fast-xml-parser` `5.12.1`, kiểm tra giấy phép phụ thuộc, kiểm liên kết tài liệu qua [`scripts/check-docs-links.mjs`](scripts/check-docs-links.mjs), chạy bộ kiểm thử đơn vị Core và đóng gói SDK tái lập qua `scripts/pack-core.mjs`.

| Nhóm | Tài liệu |
| --- | --- |
| **Tích hợp & Hợp đồng** | [CONNECT-AN-APPLICATION.md](docs/CONNECT-AN-APPLICATION.md) · [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) · [CONNECTOR-MIGRATION.md](docs/CONNECTOR-MIGRATION.md) · [openapi.yaml](docs/openapi.yaml) |
| **Vận hành & Phát hành** | [OLP-2026.md](docs/OLP-2026.md) · [BAN-PHAT-HANH.md](docs/BAN-PHAT-HANH.md) · [INSTALL-CHECKS.md](docs/INSTALL-CHECKS.md) · [BACKUP-FILE.md](docs/BACKUP-FILE.md) · [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](ROADMAP.md) |
| **Cộng đồng & Bảo mật** | [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [SECURITY.md](SECURITY.md) · [Báo lỗi (Issues)](https://github.com/SIU-Sirocco-2026/sirocco-core/issues) |
| **Giấy phép & Trích dẫn** | [LICENSE (Apache-2.0)](LICENSE) · [NOTICE](NOTICE) · [REUSE.toml](REUSE.toml) · [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [PROVENANCE.md](docs/PROVENANCE.md) · [CITATION.cff](CITATION.cff) |
