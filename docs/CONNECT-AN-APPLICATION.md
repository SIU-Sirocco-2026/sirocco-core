<!-- SPDX-License-Identifier: Apache-2.0 -->
# Kết nối một ứng dụng với Sirocco Core

Ứng dụng gọi dịch vụ Core qua gateway HTTP. Nó giữ database, giao diện và quy tắc nghiệp vụ của mình. Core cấp danh tính ứng dụng, quyền dùng dịch vụ và namespace riêng cho workflow, process, task và tệp.

EcoTrack 2025 là ví dụ backend: chọn một bản ghi quan trắc trong MongoDB, lưu snapshot được kiểm dịch ở Core, tạo workflow xác minh, rồi ghi kết quả đối soát trở lại MongoDB. Xem [adapter EcoTrack 2025 tại bản đã kiểm](https://github.com/SIU-Sirocco-2025/Eco-Track/tree/8e6fae50bc0dbcef292f0e4401bd32addfb13f2b/integrations/sirocco).

Có thể dùng [công cụ web chạy riêng](../tools/sirocco-integration-guide/README.md) để lấy gói manifest, cấu hình và lệnh kiểm chạy ngay trong môi trường backend.

## Chọn mức tích hợp

| Nhu cầu | Phần cần làm |
| --- | --- |
| Chỉ đăng nhập chung | OIDC client trong Keycloak, redirect URI/origin, mapping tài khoản/role trong app. Không dùng connector token để đăng nhập người dùng. |
| Dùng workflow hoặc tệp Core | Backend/adapter gọi connector v2; manifest, token, scope và cơ chế lưu/đối soát thao tác. Đây là đường EcoTrack hiện có. |
| Trao đổi nghiệp vụ giữa hai app | Hai app thống nhất schema, quyền chia sẻ, ID liên kết, người nhận và nguồn dữ liệu. Việc cùng dùng Core không tự cho phép app này đọc tài nguyên app kia. |

Ứng dụng có thể viết bằng bất kỳ ngôn ngữ nào gọi được HTTP(S). Nếu phần mềm chưa có backend API/plugin phù hợp, nhóm tích hợp phải bổ sung adapter hoặc exporter. Core không tự đọc database của phần mềm đó. Không cần chuyển database ứng dụng sang PostgreSQL của Core.

Với backend dùng Authorization Code + PKCE, quản trị có thể đăng ký client từ manifest theo [quy trình OIDC](IDENTITY-ONBOARDING.md). Lệnh `identity-client.mjs` hỗ trợ validate offline, preview chỉ đọc và apply có đối soát cấu hình/secret.

## Hai bên cần cung cấp gì

| Bên ứng dụng cung cấp | Bên quản trị Core cung cấp |
| --- | --- |
| Mã app, phiên bản, người phụ trách và mục đích | URL gateway và phiên bản hợp đồng |
| Danh sách dịch vụ cần dùng và manifest | Client riêng, credential server và scope được duyệt |
| Backend giữ được secret; cách triển khai/lưu cấu hình | Kênh bàn giao credential riêng, quy trình thay và thu hồi |
| Nguồn/API, mẫu payload, ID ổn định, unit, timestamp có múi giờ và nhãn observed/replay/synthetic | Giới hạn API/tệp, trạng thái dependency và mã lỗi |
| BPMN phù hợp, mapping biến và quyền của người thao tác | Workflow engine và kiểm ownership tài nguyên |
| Hàng đợi bền vững, retry có giới hạn, lưu kết quả | Operation journal, business key và file receipt |
| Với SSO: redirect URI chính xác, origin và mapping user/role | OIDC issuer, client cấu hình đúng flow, JWKS/discovery |

Manifest không chứa token, mật khẩu hay URL database. Credential của ứng dụng không bao gồm tài khoản PostgreSQL, Flowable, S3 hay quản trị Keycloak của Core. Chỉ quản trị Core dùng credential database để provision.

## Quy trình cài đặt

### 1. Chọn connector v2 và chuẩn bị gói tích hợp

Tích hợp mới dùng `CORE_CONNECTOR_MODE=scoped` tại Core và contract `2.0`. Với stack mới, đặt chế độ trong môi trường Compose hoặc `.env` sau `pnpm demo:init`, trước khi khởi động. Nếu đang có app dùng legacy v1, thực hiện [quy trình di trú](CONNECTOR-MIGRATION.md); không đổi chế độ của cặp đang chạy chỉ để thử app mới.

Gói tích hợp gồm manifest, BPMN nếu cần, adapter và hướng dẫn vận hành. Ví dụ manifest:

```json
{
  "schema": "sirocco.integration@1",
  "id": "myapp",
  "name": "Ứng dụng xác minh dữ liệu",
  "version": "1.0.0",
  "contractVersion": "2.0",
  "requiredScopes": ["workflow.read", "workflow.start", "workflow.complete"],
  "workflow": "review.bpmn20.xml"
}
```

`id` dài tối đa 40 ký tự, bắt đầu bằng chữ thường, sau đó là chữ thường, số, `_`, `-`. `requiredScopes` là quyền khi chạy. `workflow` là đường dẫn trong cùng gói, có thể bỏ nếu app không dùng BPMN riêng. Schema nghiêm ngặt sẽ từ chối trường ngoài danh sách, scope lạ/lặp và đường dẫn thoát khỏi gói.

Từ checkout Core đã cài dependency:

```text
pnpm build
node scripts/connector-check.mjs /path/to/myapp/manifest.json
```

Lệnh kiểm manifest và BPMN, chưa gọi mạng. BPMN được hỗ trợ gồm một process executable, start/end, user task, sequence flow và exclusive gateway. Xem [hợp đồng](CONNECTOR-CONTRACT.md) để biết giới hạn biểu thức. Workflow riêng không đòi sửa mã Core.

Thêm `--plan` để lấy kế hoạch JSON do Core tạo từ manifest. Kế hoạch ghi hash của manifest và BPMN, dịch vụ cần chạy, scope khi cài và scope khi vận hành. Nếu workflow cần quyền triển khai riêng, kế hoạch thêm `workflow.deploy` vào bước cài và ghi rõ scope bàn giao. Operator đối chiếu kế hoạch với client đang có trước khi cấp quyền. Lệnh chỉ đọc các tệp trong gói.

### 2. Quản trị Core cấp client

Sinh credential ngẫu nhiên ít nhất 32 ký tự, lưu trong secret store hoặc môi trường server. Ví dụ Node.js dùng `randomBytes(32)` để tạo 256 bit ngẫu nhiên. Token không truyền trong tham số dòng lệnh, manifest hoặc mã frontend.

Trong container API của Core, `DATABASE_URL` đã được cấu hình. Cấp `CORE_CLIENT_TOKEN` qua môi trường operator và chạy:

```text
node scripts/connector-client.mjs register myapp workflow.read,workflow.deploy,workflow.start,workflow.complete
```

App nhận URL kết thúc bằng `/api/core/connector`, client ID và token qua kênh riêng. HTTPS bắt buộc khi rời loopback đối với công cụ kiểm và adapter mẫu. Scope triển khai `workflow.deploy` chỉ cần trong bước cài BPMN.

`register` với ID đã tồn tại là hành động đổi/cấp lại credential và có thể bật lại client. Không chạy lệnh này trong mỗi lần khởi động app.

### 3. Kiểm kết nối trước khi ghi

Đặt `CORE_API_URL`, `CORE_CONNECTOR_TOKEN` trong môi trường server, rồi chạy:

```text
node scripts/connector-check.mjs /path/to/myapp/manifest.json --live
```

Lệnh kiểm credential, contract, đúng client ID và đủ capability. Khi Core công bố `serviceReadiness`, lệnh xác định `requiredServices` từ scope và dùng `GET /ready/{service}`. Workflow cần Flowable. Đọc hoặc tải tệp lên cần kho tệp. Chuyển tệp đã quét cần cả kho tệp và scanner. Quét trực tiếp chỉ cần scanner. Phép kiểm kho tệp đọc metadata của hai bucket hiện có. Các bước live chỉ đọc.

Khi lệnh thoát với mã 1, đọc `code` và `message` trong JSON để biết bước sửa. `service` chỉ dịch vụ gặp lỗi. `missingEnvironment` liệt kê tên biến còn thiếu. `missingCapabilities` và `suggestedScopes` giúp operator đối chiếu quyền cần cấp. Công cụ không in giá trị credential hoặc nội dung lỗi từ gateway.

Core v2 cũ vẫn dùng được. Bộ kiểm gọi `engine.ready` nếu manifest cần `workflow.read` và ghi các dịch vụ còn lại vào `unchecked`. Kết quả `passed` xác nhận các mục trong `checks`. Đối chiếu `requiredServices` với `unchecked` trước khi chạy nghiệp vụ. Để kiểm việc triển khai BPMN, quyền ghi và khôi phục lỗi, dùng [client HTTP mẫu trong sandbox](../examples/independent-client/README.md).

SDK backend cũng có thể chặn token nhầm app trước lần ghi đầu:

```js
const client = new CoreConnectorClient(process.env.CORE_API_URL, process.env.CORE_CONNECTOR_TOKEN, {
  contractVersion: "2.0",
  expectedClientId: "myapp",
  requiredCapabilities: ["workflow.typed.scoped", "workflow.process.start"]
});
await client.negotiate();
```

### 4. Triển khai BPMN, sau đó giảm quyền

Adapter gửi `POST /deployments` với `{name, xml}` và operation ID ổn định. Tên deployment gắn với phiên bản/hash; nội dung mới phải có tên mới. Lưu `definitionId` trả về trong cấu hình của app.

Quản trị Core dùng cùng client để hạ quyền:

```text
node scripts/connector-client.mjs restrict myapp workflow.read,workflow.start,workflow.complete
```

`restrict` chỉ nhận tập con quyền hiện có. Lệnh giữ token, không tạo client và từ chối client đã bị disable. Definition đã triển khai vẫn thuộc `myapp`. Dùng một client khác để deploy sẽ khiến app runtime không sở hữu definition đó.

Khi cần cập nhật BPMN, quản trị cấp quyền triển khai trong đợt bảo trì có kiểm soát, deploy phiên bản mới rồi giảm quyền. `restrict` không có khả năng nâng quyền.

## Hợp đồng gửi và nhận

Mọi request có `Authorization: Bearer <server credential>` và `X-Core-Contract-Version: 2.0`. Tác vụ ghi cần `X-Core-Operation-Id` do adapter lưu trước khi gửi. ID dùng chữ, số, `_`, `-`, dài 16–100 ký tự; dấu `:` không hợp lệ. Ví dụ `sha256(eventRevision)_upload`, `_promote`, `_start`, `_complete` là bốn ID khác nhau.

| Bước | Request | Kết quả app phải lưu/kiểm |
| --- | --- | --- |
| Khám phá | `GET /contract` | Contract, clientId, capability |
| Triển khai | `POST /deployments` | definitionId, hash BPMN, operation ID |
| Đưa tệp vào quarantine | `POST /objects`, bytes, `X-Core-Object` | Checksum, size và logical object key |
| Quét và chuyển sang vùng sạch | `POST /objects/promote`, cùng bytes/key | Receipt khớp client, key, hash, size, scanner và thời gian |
| Đọc lại tệp | `GET /objects`, key, `X-Core-Clean: true` | Bytes tải về có đúng checksum không |
| Tạo quy trình | `POST /workflow`, `operation: processes.start` | definitionId, businessKey, variables bất biến; process ID trả về |
| Đọc task | `POST /workflow`, `operation: tasks.list` | Task thuộc process và người nhận dự kiến |
| Hoàn thành | `POST /workflow`, `operation: tasks.complete` | Lưu quyết định và ID thao tác trước khi gửi |
| Đối soát | `GET /operations/{id}`, `tasks.ended`, `processes.finished` | Journal và lịch sử xác nhận, sau đó cập nhật trạng thái app |

Ví dụ payload tạo quy trình:

```json
{
  "operation": "processes.start",
  "definitionId": "definition-id-from-install",
  "businessKey": "stable-source-revision-key",
  "variables": {"reviewer": "user-id-in-app", "sourceVerified": false, "quantity": "12.5"}
}
```

Biến chỉ nhận `string` hoặc `boolean`; số cần chuyển thành chuỗi có quy ước rõ. Không gửi toàn bộ raw record vào biến workflow. Lưu snapshot thành tệp và đưa key/hash vào biến. App vẫn phải xác thực/phân quyền người dùng của mình trước khi gọi. Giá trị `reviewer` hoặc actor do app gửi không phải bằng chứng người đó đã đăng nhập Core.

Khi mất phản hồi, adapter giữ nguyên operation ID và payload. HTTP 401 cần kiểm credential/thu hồi, 403 là thiếu scope, 406 là phiên bản không phù hợp, 409 cần đọc mã lỗi và đối soát. 429/5xx/timeout có thể thử lại với backoff và giới hạn; timeout không chứng minh thao tác chưa xảy ra. Không sinh ID mới để vượt lỗi 409. [OpenAPI](openapi.yaml) mô tả đầy đủ payload/response.

Core không có transaction xuyên database app, workflow engine và kho tệp. App phải lưu intent bền vững, khóa khi nhiều worker cùng xử lý và lưu tiến độ mỗi bước. Không đánh dấu thành công chỉ vì đã gửi HTTP.

## Nghiệm thu một ứng dụng mới

Thử đúng client, sai client, thiếu scope và token đã thu hồi. Gửi lặp cùng revision phải ra cùng process. Ngắt ở giữa các bước rồi khởi động lại adapter; kiểm ID tài nguyên cũ và checksum. Dùng credential của app thứ hai gọi một ID đã biết để kiểm cách ly. Sau khi hoàn tất task, kiểm journal và history trước khi lưu kết quả ở app.

Với dữ liệu quan trắc, giữ sensor, parameter, unit, cửa sổ đo, thời gian thu và nhãn dữ liệu. Tách khóa nguồn khỏi revision; dữ liệu sửa đổi có revision riêng, không ghi đè snapshot cũ. Dữ liệu thiếu nguồn phải được chỉ ra. Phép thử synthetic/replay không xác nhận nguồn OpenAQ đang hoạt động hoặc mức độ ô nhiễm ngoài thực địa.

Để thu hồi quyền truy cập, quản trị chạy `node scripts/connector-client.mjs disable myapp`. App giữ intent chưa hoàn tất để người vận hành đối soát. Việc thu hồi không xóa process hoặc tệp đã tồn tại.
