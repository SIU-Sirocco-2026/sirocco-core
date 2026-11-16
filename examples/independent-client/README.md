# Independent client rehearsal

## Client HTTP chép ra ngoài repo

Chép `http-client.mjs` và `workflow.bpmn20.xml` vào thư mục của ứng dụng thử. Client dùng Node.js 22 và API HTTP. Khởi tạo cấu hình trong môi trường backend với `CORE_API_URL` kết thúc bằng `/api/core/connector`, `CORE_CLIENT_ID` và `CORE_CONNECTOR_TOKEN`. Ví dụ này giới hạn loopback và dùng dữ liệu mô phỏng.

Ví dụ dùng hợp đồng 2.0. Trên môi trường thử mới, đặt `CORE_CONNECTOR_MODE=scoped` trước khi khởi động Core. Nếu đang dùng Core với app legacy, xem [hướng dẫn kết nối và di trú](../../docs/CONNECT-AN-APPLICATION.md) trước khi đổi chế độ.

Chép thêm `manifest.json` nếu muốn kiểm gói trước khi chạy. Đặt `id` trong manifest bằng mã client operator cấp. Từ checkout Core đã build, chạy `node scripts/connector-check.mjs DUONG_DAN_MANIFEST --live` với cùng URL và credential. Công cụ kiểm tệp BPMN, kết nối và các quyền runtime khai báo trong manifest. Lệnh `install` dưới đây thực hiện phần triển khai riêng và cần thêm `workflow.deploy`.

Operator cấp credential thử với quyền triển khai cùng các scope runtime trong hướng dẫn dưới. Chạy lệnh cài một lần và giữ tệp definition tạo ra.

```text
node http-client.mjs install definition.json workflow.bpmn20.xml
```

Sau đó operator giảm quyền về `workflow.read,workflow.start,workflow.complete,objects.read,objects.write,objects.promote`. Đặt `CORE_DEFINITION_ID` bằng giá trị trong definition.json.

```text
node http-client.mjs run request.json
node http-client.mjs run request.json
```

Giữ nguyên request.json để chạy lại cùng yêu cầu. Client lưu ID và cấu hình trước lần gửi đầu, các bước dùng operation ID ổn định. Hai lần chạy thành công phải trả cùng process ID. Chạy từng lệnh lần lượt và đọc lỗi HTTP khi một bước chưa được xác nhận. Client sẽ đọc lại trạng thái khi bạn chạy tiếp với tệp cũ.

Đây là phép thử tích hợp backend. Reviewer của ví dụ là binding mô phỏng. Ứng dụng thật phải xác thực người dùng và kiểm quyền trước khi nhận ý định nghiệp vụ.

This example runs a two-step review request through Core's v2 connector. It uses its own client credential, workflow, process and evidence key. The executable check deploys the bundled BPMN, starts one request, verifies a clean-file receipt, completes both human tasks and reads the resulting history.

Provision a dedicated synthetic client with `workflow.read,workflow.deploy,workflow.start,workflow.complete,objects.read,objects.write,objects.promote`. Use Core's operator command `scripts/connector-client.mjs register` with the credential in `CORE_CLIENT_TOKEN`. Keep that credential in the server-side environment of this example.

Build Core, then set `CORE_API_URL` to its local `/api/core/connector` endpoint, `CORE_CONNECTOR_TOKEN` to that client's credential and `SIROCCO_SYNTHETIC_SCOPE=independent-client-check`. Run from the Core checkout.

```text
node scripts/verify-independent-client.mjs --output .local/independent-result.json
```

The endpoint must be local and the output file must be new. The report includes process and task IDs, file checksum, scan receipt, workflow/manifest hashes and the finished state. Use the same executable while the SchoolOps API and worker are stopped to test Core's independence. Use separate synthetic client credentials to check that known IDs from another client return an access denial.

The example's reviewer is a generated workflow binding for a local integration rehearsal. A consuming application supplies its own user authorization before invoking server operations. See [the connector contract](../../docs/CONNECTOR-CONTRACT.md) for scopes and recovery behavior.

Dùng hai tệp riêng. definition.json giữ kết quả cài BPMN; request.json giữ ID của một yêu cầu chạy thử. Bước run đọc CORE_DEFINITION_ID khi tạo request.json lần đầu.
