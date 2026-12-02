<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

<img src="docs/media/sirocco-core-logo.svg" alt="Logo Sirocco Core" width="112" height="112" />

<h1>Sirocco Core</h1>

<h3>Nền tảng headless cho ứng dụng nguồn mở cần định danh, quy trình BPMN, bản ghi cấu trúc và lưu trữ tệp kiểm dịch qua HTTP.</h3>

<p>
  <strong>Tiếng Việt</strong> · <a href="README.en.md">English</a>
</p>

<p>
  <a href="https://schoolops.salgo.io.vn"><img src="https://img.shields.io/badge/Live_SchoolOps-schoolops.salgo.io.vn-8A1538?style=flat-square" alt="Live SchoolOps" /></a>
  <a href="https://ecotrack.salgo.io.vn"><img src="https://img.shields.io/badge/Live_Eco--Track-ecotrack.salgo.io.vn-146C43?style=flat-square" alt="Live Eco-Track" /></a>
  <a href="https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.2"><img src="https://img.shields.io/badge/Release-v0.2.2-0B556B?style=flat-square" alt="Release v0.2.2" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-1F6FEB?style=flat-square" alt="Apache-2.0" /></a>
  <img src="https://img.shields.io/badge/Node.js-22.16.0-3C873A?style=flat-square" alt="Node.js 22.16.0" />
  <img src="https://img.shields.io/badge/TypeScript-5.9-3178C6?style=flat-square" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Unit_Tests-58_passed-1F883D?style=flat-square" alt="Unit Tests" />
  <img src="https://img.shields.io/badge/Connector_v2-Scoped-0E7490?style=flat-square" alt="Connector v2" />
</p>

<p>
  <a href="https://github.com/SIU-Sirocco-2026/sirocco-core-site">Website giới thiệu</a> ·
  <a href="docs/OLP-2026.md">Ma trận OLP 2026</a> ·
  <a href="#kiến-trúc-hệ-thống">Kiến trúc</a> ·
  <a href="#luồng-connector-v2-và-kiểm-dịch-tệp">Luồng Connector v2</a> ·
  <a href="#trình-diễn-trực-quan">Trình diễn GIF &amp; Video</a> ·
  <a href="#chạy-thử">Chạy thử</a> ·
  <a href="#kết-nối-ứng-dụng">Kết nối ứng dụng</a> ·
  <a href="#bảo-đảm-kiến-trúc-và-kiểm-chứng">Kiểm chứng kiến trúc</a> ·
  <a href="#kiểm-thử-và-tài-liệu">Tài liệu</a>
</p>

</div>

---

**Sirocco Core** đóng vai trò tầng hạ tầng dùng chung (headless foundation) cho nhiều ứng dụng nghiệp vụ độc lập như [Sirocco SchoolOps](https://github.com/SIU-Sirocco-2026/sirocco-schoolops) và [Eco-Track](https://github.com/SIU-Sirocco-2025/Eco-Track). Mỗi ứng dụng giữ toàn bộ giao diện, cơ sở dữ liệu và luật nghiệp vụ riêng, đồng thời gọi dịch vụ dùng chung của Core qua APISIX Gateway.

## Điểm nổi bật

- **Tách ranh giới ứng dụng và nền tảng**: Core không chứa giao diện nghiệp vụ hay bảng dữ liệu của từng ứng dụng; ứng dụng có thể cắm hoặc rút khỏi Core qua cấu hình manifest và token.
- **Cô lập quyền bằng Connector v2 (`CORE_CONNECTOR_MODE=scoped`)**: Mỗi backend được cấp `Client ID` và tập scope riêng (`workflow.*`, `records.*`, `objects.*`, `identity.*`), không đọc chéo hồ sơ của ứng dụng khác.
- **Lưu tệp hai vùng và biên nhận sạch**: Tệp tải lên đi qua vùng cách ly trên SeaweedFS để ClamAV quét mã độc trước khi chuyển sang vùng sạch và cấp `VerifiedScanReceipt` gồm 5 trường (`objectKey`, `checksum`, `size`, `scanVersion`, `scannedAt`).
- **Đối soát bền vững khi gián đoạn**: Lệnh gọi từ ứng dụng hỗ trợ `operationId` idempotent và journal ở Core, giúp ứng dụng đồng bộ lại đúng trạng thái sau khi mất phản hồi hoặc khởi động lại dịch vụ.

## Kiến trúc hệ thống

<div align="center">
  <img src="docs/media/core-architecture.svg" alt="Kiến trúc khối chức năng Sirocco Core v0.2.2 và hạ tầng Docker Compose" width="100%" />
</div>

<details>
<summary>Xem mã nguồn sơ đồ Mermaid (có thể chỉnh sửa trực tiếp)</summary>

```mermaid
flowchart TB
    accTitle: Ranh giới của Sirocco Core
    accDescr: Người dùng đăng nhập qua Keycloak. Backend gọi Core qua APISIX. Core cung cấp workflow, bản ghi và tệp có kiểm dịch.
    user["Người dùng"] -->|"Đăng nhập OIDC"| identity["Keycloak · OIDC"]
    user -->|"Thao tác"| application["Ứng dụng độc lập"]
    application -->|"Backend gọi HTTP"| gateway["APISIX Gateway · Connector v2"]
    gateway --> api["Sirocco Core API & Worker"]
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
| **Identity** | Keycloak (OIDC PKCE) | Đăng nhập một lần (SSO), quản lý tài khoản và vai trò theo phạm vi ứng dụng. | [IDENTITY-ONBOARDING.md](docs/IDENTITY-ONBOARDING.md) |
| **Gateway & Connector** | Apache APISIX · Express | Một điểm vào HTTP duy nhất, kiểm soát hạn mức và cô lập quyền theo từng client. | [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) |
| **Workflow** | Flowable + Business Key Guard | Triển khai gói BPMN bất biến theo phiên bản, khởi chạy quy trình và theo dõi tác vụ. | [WORKFLOW-VERSIONS.md](docs/WORKFLOW-VERSIONS.md) |
| **Bản ghi cấu trúc** | PostgreSQL | Đăng ký schema theo namespace, cập nhật kiểm soát phiên bản (`expectedVersion`) và lưu lịch sử. | [STRUCTURED-RECORDS.md](docs/STRUCTURED-RECORDS.md) |
| **Tệp & Kiểm dịch** | SeaweedFS · ClamAV | Cách ly tệp thô, quét mã độc tự động, promote sang vùng sạch và cấp biên nhận SHA-256. | [KIEN-TRUC.md](docs/KIEN-TRUC.md) |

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
        <a href="https://github.com/SIU-Sirocco-2026/sirocco-core/releases/download/v0.2.0/Sirocco-Core-EcoTrack-Ban-Nop.mp4">Xem video demo đầy đủ (v0.2.0 · 6m34s)</a>
      </p>
    </td>
  </tr>
</table>

<details>
<summary>Xem ảnh chụp tổng hợp công cụ kết nối 3 bước và kiến trúc phân tầng Sirocco Core v0.2.2</summary>

<div align="center">
  <img src="docs/media/sirocco-core-v0.2.2-showcase.png" alt="Công cụ kết nối ứng dụng và kiến trúc phân tầng Sirocco Core v0.2.2" width="100%" />
</div>

</details>

## Chạy thử

Yêu cầu **Git**, **Docker Compose** (Linux containers) và **Node.js** theo [`.nvmrc`](.nvmrc) (phiên bản `pnpm` được ghim trong [`package.json`](package.json)). Chạy từ thư mục mã nguồn Core:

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
| Gateway URL | `http://localhost:8088` | Có thể đổi bằng `SIROCCO_WEB_PORT` |
| Auth URL (Keycloak) | Theo cấu hình `.env` | Có thể đổi bằng `SIROCCO_AUTH_PORT` |
| Health check | `GET /api/health/ready` | Xác nhận Core API và các dịch vụ nền sẵn sàng |
| Cô lập môi trường thử | `COMPOSE_PROJECT_NAME`, `SIROCCO_CORE_NETWORK` | Đặt tên riêng trước `pnpm demo:init` khi chạy nhiều stack |

Xem thêm: [Kiểm điều kiện cài đặt & Docker](docs/INSTALL-CHECKS.md) · [Dựng từ gói phát hành chính thức](docs/BAN-PHAT-HANH.md).

## Kết nối ứng dụng

Với tích hợp mới, khởi chạy Core ở chế độ `CORE_CONNECTOR_MODE=scoped` để bật Connector v2:

1. Mở [công cụ kết nối](tools/sirocco-integration-guide/README.md), điền URL Core qua Gateway, chọn dịch vụ cần dùng và tải gói ZIP cho backend.
2. Người vận hành Core cấp quyền cho đúng `Client ID` và bàn giao credential qua kênh riêng.
3. Lập trình viên giải nén gói tại máy chạy backend, nạp credential qua biến môi trường và chạy kiểm tra để sinh `receipt.json` xác nhận từng dịch vụ.

Tham khảo: [Hướng dẫn Connector v2](docs/CONNECT-AN-APPLICATION.md) · [Ví dụ client HTTP độc lập](examples/independent-client/README.md) · [OpenAPI 3.1](docs/openapi.yaml).

## Bảo đảm kiến trúc và Kiểm chứng

| Nguyên lý kiến trúc | Cơ chế trong Sirocco Core | Bằng chứng kiểm chứng |
| --- | --- | --- |
| **Tầng Headless độc lập** | Core không chứa UI/CSDL nghiệp vụ; mọi ứng dụng tách repo và CSDL riêng | [KIEN-TRUC.md](docs/KIEN-TRUC.md) · [SchoolOps](https://github.com/SIU-Sirocco-2026/sirocco-schoolops) · [Eco-Track](https://github.com/SIU-Sirocco-2025/Eco-Track) |
| **Cắm/rút ứng dụng an toàn** | Connector v2 (`scoped`), `Client ID`, giảm quyền sau cài đặt, đọc chéo trả `404` | [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) · [tools/sirocco-integration-guide](tools/sirocco-integration-guide/README.md) |
| **Kiểm dịch & Toàn vẹn tệp** | SeaweedFS Cách ly → ClamAV → `promoteWithReceipt()` cấp biên nhận 5 trường | [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) · `pnpm demo:verify` |
| **Đối soát & Tái lập phát hành** | `operationId` journal, `SOURCE-REVISION`, `SHA256SUMS`, SBOM CycloneDX, CI xanh | [BAN-PHAT-HANH.md](docs/BAN-PHAT-HANH.md) · [PROVENANCE.md](docs/PROVENANCE.md) |

## Kiểm thử và tài liệu

Tại bản phát hành [v0.2.2](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.2) (commit `c20f408`, CI run [`46604747644`](https://github.com/SIU-Sirocco-2026/sirocco-core/actions/runs/46604747644)), bộ kiểm thử đạt **58/61 bài đơn vị Core** (`0` lỗi, `3` bỏ qua theo cấu hình tích hợp), **4/4 bài test công cụ kết nối**, kiểm tra liên kết tài liệu tự động qua [`scripts/check-docs-links.mjs`](scripts/check-docs-links.mjs), kiểm headless Docker qua Gateway và đóng gói SDK tái lập bằng `scripts/pack-core.mjs`.

| Nhóm | Tài liệu |
| --- | --- |
| **Tích hợp & Hợp đồng** | [CONNECT-AN-APPLICATION.md](docs/CONNECT-AN-APPLICATION.md) · [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) · [CONNECTOR-MIGRATION.md](docs/CONNECTOR-MIGRATION.md) · [openapi.yaml](docs/openapi.yaml) |
| **Vận hành & Phát hành** | [OLP-2026.md](docs/OLP-2026.md) · [BAN-PHAT-HANH.md](docs/BAN-PHAT-HANH.md) · [INSTALL-CHECKS.md](docs/INSTALL-CHECKS.md) · [BACKUP-FILE.md](docs/BACKUP-FILE.md) · [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](ROADMAP.md) |
| **Cộng đồng & Bảo mật** | [CONTRIBUTING.md](CONTRIBUTING.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [SECURITY.md](SECURITY.md) · [Báo lỗi (Issues)](https://github.com/SIU-Sirocco-2026/sirocco-core/issues) |
| **Giấy phép & Trích dẫn** | [LICENSE (Apache-2.0)](LICENSE) · [NOTICE](NOTICE) · [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [PROVENANCE.md](docs/PROVENANCE.md) · [CITATION.cff](CITATION.cff) |
