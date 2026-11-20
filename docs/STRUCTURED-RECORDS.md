<!-- SPDX-License-Identifier: Apache-2.0 -->
# Dịch vụ bản ghi có cấu trúc

Ứng dụng đăng ký schema và ghi phiên bản qua connector v2. Core dùng PostgreSQL để kiểm kiểu, cách ly dữ liệu theo client và giữ lịch sử. Ứng dụng sở hữu dữ liệu nguồn và kiểm quyền người dùng.

| Quyền | Đường dẫn dưới `/api/core/connector` |
| --- | --- |
| `records.schema` | `POST /records/schemas/{collection}` với `{version, fields, requireEvidence?}` |
| `records.read` | `GET /records/schemas/{collection}/{schemaVersion}` |
| `records.write` | `POST /records/{collection}/{key}` với `{schemaVersion, expectedVersion, data, evidence?}` |
| `records.read` | `GET /records/{collection}/{key}`, `GET /records/{collection}/{key}/versions/{version}` |
| `records.read` | `GET /records/{collection}/{key}/history?before={version}`, `GET /records/{collection}?after={key}` |
| `records.read` | `POST /records/{collection}/query/current` với `{field, equals, after?}` |

Token server và `X-Core-Contract-Version: 2.0` dùng chung với các dịch vụ khác. `GET /ready/records` kiểm bảng bản ghi với một scope `records.*`. Sau khi công bố schema, giảm quyền client runtime còn quyền cần dùng. Schema và truy vấn dùng namespace của credential.

## Ví dụ

Gửi schema phiên bản 1 cho collection `inventory`.

```json
{
  "version": 1,
  "fields": {
    "quantity": {"type": "integer", "required": true},
    "checkedAt": {"type": "timestamp", "required": true}
  }
}
```

Các kiểu hỗ trợ là `string` (tối đa 2048 ký tự), `integer` (số nguyên an toàn), `number`, `boolean` và `timestamp` (RFC 3339 UTC). Tối đa 32 trường. Tên collection bắt đầu bằng chữ thường, chứa chữ thường, số, dấu gạch ngang và dài đến 40 ký tự. `schemas` dành riêng cho API. Khóa bản ghi dài 1–120 ký tự, bắt đầu bằng chữ thường hoặc số và có thể chứa thêm dấu gạch ngang hoặc gạch dưới. Schema công bố theo số nguyên liên tiếp từ 1. Công bố lại cùng nội dung trả thành công. Phiên bản mới có thể thêm trường tùy chọn.

Gửi `POST /records/inventory/stock-24` với `X-Core-Operation-Id` do app tạo và lưu bền trước lời gọi.

```json
{
  "schemaVersion": 1,
  "expectedVersion": 0,
  "data": {"quantity": 12, "checkedAt": "2026-11-19T08:00:00Z"}
}
```

Core trả `recordKey`, `version`, `schemaVersion`, `data`, `evidence` và `recordedAt`. Dùng `expectedVersion: 1` để bổ sung phiên bản 2. `version` là thứ tự commit. `schemaVersion` xác định quy tắc kiểm tại lúc ghi. Khi mất phản hồi, gửi cùng operation ID, đường dẫn và body. Core trả phiên bản gốc kể cả sau khi bản ghi có phiên bản mới. Core trả 409 khi cùng ID đã ghi với dữ liệu khác, 412 khi lệnh mới dùng phiên bản cũ và 422 khi dữ liệu sai schema.

Trước khi công bố schema mới, chạy `node scripts/record-schema-impact.mjs CURRENT.json PROPOSED.json` từ bản Core đã build. Hai tệp dùng cùng định dạng với API công bố schema. Kết quả đánh dấu trường bị xóa hoặc đổi kiểu, yêu cầu trường mới và thay đổi điều kiện chứng cứ để người viết adapter kiểm lại. Lệnh đọc tệp và dùng cùng bộ kiểm schema của Core. Ứng dụng giữ nguyên `schemaVersion` khi đọc các phiên bản đã ghi và chọn lúc chuyển writer sang schema mới.

Danh sách và lịch sử trả tối đa 20 mục với `next` làm mốc trang kế. Bộ lọc chỉ xét phiên bản hiện hành và so sánh cùng kiểu JSON. Lịch sử trả bản mới nhất trước. Mỗi trang phản ánh dữ liệu lúc truy vấn. Các phiên bản cũ vẫn truy cập được theo số phiên bản.

## Tham chiếu tác vụ và tệp

Collection bật `requireEvidence: true` yêu cầu envelope `{completionOperationId, processId, taskId, files}` với 1–32 phần tử `{key, receiptId, sha256}`. Collection thông thường có thể bỏ qua. Trong giao dịch append, Core xác nhận journal có `tasks.complete` đã áp dụng với process/task chỉ định, và từng biên nhận tệp sạch cùng ID, SHA-256 và credential. App kiểm ý nghĩa nghiệp vụ và sự liên kết giữa nội dung các tệp khi xuất hồ sơ.

App kiểm quyền người dùng trước khi cho đọc hoặc xuất. Credential backend có thể đọc bản ghi của toàn client theo scope. Chọn dữ liệu và thời hạn lưu phù hợp. Phiên bản đã ghi không có thao tác sửa hoặc xóa qua API này.
