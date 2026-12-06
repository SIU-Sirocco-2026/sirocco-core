<!-- SPDX-License-Identifier: Apache-2.0 -->
# Nguồn gốc Sirocco Core

Sirocco Core được tách từ `packages/core` và phần hạ tầng tương ứng của Sirocco SchoolOps ở commit `b654b46a4db7c43660a3c44902953247d3756f90`. API và worker Core hiện dựng từ repo riêng. SchoolOps và EcoTrack chạy độc lập, gọi Core qua HTTP. [Hợp đồng connector](CONNECTOR-CONTRACT.md)

## Phần nhóm Sirocco phát triển

- API connector, SDK, đăng ký client, quyền theo ứng dụng và quyền sở hữu workflow, tác vụ và tệp.
- Nhật ký thao tác và cơ chế trả lại kết quả của lệnh đã áp dụng. Dịch vụ bản ghi bổ sung schema, ghi theo phiên bản kỳ vọng và truy lại lịch sử chứng cứ. [Hợp đồng bản ghi](STRUCTURED-RECORDS.md)
- Cấu hình Compose, định tuyến Gateway, theme đăng nhập, BPMN mẫu và công cụ kiểm kết nối. Guard cho business key chạy bằng [script riêng](../infra/flowable/business-key-guard.sh) bên cạnh Flowable REST được tải từ registry.

EcoTrack giữ mã ứng dụng và dữ liệu nghiệp vụ trong repo riêng. Khi kết nối Core, EcoTrack vẫn xác nhận quyết định theo luật nghiệp vụ của mình. Core cung cấp hợp đồng HTTP để xử lý workflow, lưu bản ghi và đối chiếu tham chiếu chứng cứ. [Giấy phép của các dịch vụ upstream](../THIRD_PARTY_NOTICES.md)

## Nhận diện mã và tài sản

Giữ [LICENSE](../LICENSE) và [NOTICE](../NOTICE) khi phân phối. [REUSE.toml](../REUSE.toml) ghi ánh xạ giấy phép theo đường dẫn cho các tệp BPMN mẫu, JSON cấu hình, tài liệu và media (kèm bản toàn văn tại `LICENSES/`), giữ nguyên nội dung các tệp này. Sirocco Core là tầng hạ tầng headless không phát hành tập dữ liệu nghiệp vụ mở; giấy phép dữ liệu mở/tham chiếu của từng ứng dụng được công bố riêng tại `DATA_LICENSE.md` ở kho ứng dụng tương ứng (`sirocco-schoolops` và `Eco-Track`).

`infra/keycloak/themes/schoolops/login/resources/img/schoolops-mark.png` là bản sao biểu trưng SchoolOps đã có ở commit tách repo. Hai bản có cùng Git blob `defbf0b4dd8f9d08ce4d275213c1be7faf06488d`. Tài liệu nguồn ghi biểu trưng được tạo bằng công cụ tạo ảnh cho SchoolOps. [Ghi nhận nguồn ở commit tách repo](https://github.com/SIU-Sirocco-2026/sirocco-schoolops/blob/b654b46a4db7c43660a3c44902953247d3756f90/docs/UI-REFERENCES.md)

## Đối chiếu bản phát hành

Gói nguồn và SDK dựng bằng `scripts/pack-core.mjs` có `SOURCE-REVISION` ghi commit đã dùng. Manifest phát hành ghi commit của Core runtime, commit dùng dựng SDK và SHA-256 của từng gói. Khi SchoolOps ghim một SDK khác phiên bản runtime, ghi riêng cả hai để người cài tải đúng mã nguồn. [Cách dựng SDK từ nguồn](BAN-PHAT-HANH.md#đóng-gói-core-và-sdk)

Nhóm dùng công cụ `legal:audit` của SchoolOps để tạo `dependency-inventory.json`, `sbom.cdx.json` và `THIRD_PARTY_NOTICES.txt` cho Core. Với hai checkout nằm cạnh nhau, cài dependency bằng lockfile của Core rồi chạy `pnpm legal:audit --project ../sirocco-core` từ SchoolOps. Lưu báo cáo cùng SHA của Core và SHA-256 của lockfile. Kết quả bao phủ các gói được cài trên nền tảng chạy kiểm. [Mã nguồn công cụ kiểm kê](https://github.com/SIU-Sirocco-2026/sirocco-schoolops/blob/main/scripts/license-audit.mjs)
