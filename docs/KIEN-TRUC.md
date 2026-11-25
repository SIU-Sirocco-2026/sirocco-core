<!-- SPDX-License-Identifier: Apache-2.0 -->

# Kiến trúc Sirocco Core

Core có ba điểm cần phân biệt khi tích hợp. Keycloak cấp danh tính đăng nhập. APISIX chuyển tiếp HTTP đến dịch vụ. Core kiểm tra quyền phù hợp với từng API trước khi xử lý yêu cầu.

## Quyền truy cập qua Gateway

```mermaid
sequenceDiagram
    accTitle: Hai luồng truy cập qua Gateway
    accDescr: Người dùng đăng nhập OIDC ở Keycloak. Backend cũng có thể gọi Connector bằng credential được cấp riêng cho client.
    participant App as Ứng dụng
    participant ID as Keycloak
    participant GW as APISIX
    participant Core as Core API
    rect rgb(70, 120, 139, 0.12)
        App->>ID: Chuyển người dùng đến Keycloak
        ID-->>App: Trả mã qua callback
        App->>ID: Đổi mã lấy token
    end
    App->>GW: Gọi Connector v2 bằng credential riêng
    GW->>Core: Chuyển tiếp yêu cầu
    Core->>Core: Kiểm client và scope
    Core-->>GW: Trả kết quả
    GW-->>App: Trả phản hồi
```

OIDC xác thực người dùng cho ứng dụng. Với client OIDC do Core cấp, backend ứng dụng kiểm callback và token, rồi áp dụng vai trò nghiệp vụ. Credential Connector cấp riêng cho backend và được kiểm theo client cùng scope. [Luồng OIDC](IDENTITY-ONBOARDING.md) · [Hợp đồng Connector](CONNECTOR-CONTRACT.md) · [Cấu hình Compose](../compose.yaml)

## Workflow và bản ghi

```mermaid
flowchart TB
    accTitle: Hai dịch vụ dữ liệu qua Connector
    accDescr: Workflow điều phối tác vụ bằng Flowable. API bản ghi xác thực schema và lưu dữ liệu theo namespace trong PostgreSQL.
    client["Backend ứng dụng"] --> connector["Gateway → Core Connector"]
    connector --> workflow["Workflow API"]
    connector --> records["API bản ghi"]
    workflow --> engine["Flowable chạy BPMN"]
    workflow --> journal["Journal của ứng dụng"]
    records --> schema["Kiểm schema và quyền"]
    schema --> store["Bản ghi theo namespace"]
    journal --> db[("PostgreSQL")]
    store --> db
```

Ứng dụng triển khai BPMN, khởi chạy quy trình theo phiên bản rồi đọc lịch sử hoặc hoàn tất tác vụ theo quyền. Nghiệp vụ của hệ thống gọi API vẫn nằm ở ứng dụng. [Phiên bản BPMN](WORKFLOW-VERSIONS.md) · [Bản ghi theo namespace](STRUCTURED-RECORDS.md)

## Tệp được kiểm dịch trước khi đọc

```mermaid
flowchart TB
    accTitle: Kiểm dịch và cấp quyền đọc tệp
    accDescr: Tệp tải lên vào vùng cách ly. Khi quét và xác minh đạt, bản sạch mới có thể được đọc bởi client có quyền.
    upload["Ứng dụng tải tệp lên Core"] --> quarantine["SeaweedFS · quarantine"]
    quarantine --> scan["Kiểm dịch bằng ClamAV"]
    scan --> clean{"Kết quả sạch và xác minh đạt?"}
    clean -->|"Có"| store["SeaweedFS · clean"]
    clean -->|"Không"| held["Giữ cách ly"]
    store --> policy["Core kiểm quyền và biên nhận quét"]
    policy --> download["Trả nội dung cho client có quyền"]
```

Luồng tệp trong demo Core có worker quét nền. Ứng dụng tích hợp gọi các endpoint Connector riêng để kiểm dịch và xác minh tệp. Core lưu trạng thái và biên nhận quét. Nếu tệp bị nhiễm hoặc không xác minh được, client không đọc được nội dung qua đường tải tệp sạch. [Hợp đồng upload và xác minh](CONNECTOR-CONTRACT.md) · [Sao lưu và phục hồi](BACKUP-FILE.md) · [Logic kiểm dịch](../src/scan-object.ts)
