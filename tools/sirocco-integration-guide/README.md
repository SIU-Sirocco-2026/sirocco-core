# Kết nối ứng dụng với Sirocco Core

Công cụ Node.js + Express chạy tại loopback và đóng gói cấu hình, manifest cùng lệnh kiểm cho backend ứng dụng. Web nhận mã ứng dụng, URL Connector và dịch vụ đã chọn. Backend ứng dụng dùng credential riêng và gọi trực tiếp Gateway. Giao diện hỗ trợ Workflow, Tệp và kiểm dịch, Bản ghi. Tích hợp đăng nhập dùng [hướng dẫn OIDC riêng](../../docs/IDENTITY-ONBOARDING.md).

## Chạy từ checkout

Cần Node.js 22.16+ và pnpm của Core. Từ thư mục gốc:

```text
pnpm install --frozen-lockfile
cd tools/sirocco-integration-guide
npm ci
npm run build
npm start
```

Mở `http://127.0.0.1:4178`. Chọn cổng khác bằng `node server.mjs 4190`. Giao diện Three.js tự dùng sơ đồ tĩnh khi trình duyệt thiếu WebGL hoặc người dùng chọn giảm chuyển động.

Sau khi build, dùng `npm run pack:local -- THU_MUC_DAU_RA` để tạo tarball và SHA-256. Với gói web đã build, giải nén ra thư mục riêng, chạy `npm ci --omit=dev` rồi `npm start`. App có thể tiếp tục gọi Core sau khi dừng công cụ.

## Đi từ cấu hình đến tác vụ đầu tiên

1. **Cấu hình** mã app và URL kết thúc bằng `/api/core/connector`. Dùng HTTPS ngoài loopback.
2. **Bàn giao quyền** cho người vận hành. Lệnh `create` từ chối mã đã có. Nếu Core cũ chưa có lệnh này, dùng [quy trình cấp client](../../docs/CONNECT-AN-APPLICATION.md) và đối chiếu mã trước khi chạy `register`. Người vận hành gửi credential qua kênh riêng. Giải nén ZIP ở nơi backend chạy và sao chép `.env.example` thành `.env`. Điền giá trị `CORE_CONNECTOR_TOKEN` hoặc cấp qua môi trường của backend.
3. **Kiểm kết nối** từ thư mục giải nén. Lệnh chạy ở nơi thực thi và kết quả phản ánh kết nối mạng tại đó.

```text
node --env-file-if-exists=.env check.cjs
```

Lệnh kiểm chỉ đọc. Terminal in chẩn đoán. Nếu muốn xem trực quan, mở `receipt.json` trong web. Biên nhận đã lọc ghi mã app, kết quả kiểm và phiên bản Core nếu lấy được. Trạng thái **Kết nối đạt** bao phủ quyền và độ sẵn sàng các dịch vụ được chọn. Tác vụ nghiệp vụ có kết quả riêng.

## Workflow mẫu trong sandbox

Tạo client mới trên Core thử, cấp thêm `workflow.deploy` trong lúc cài. Từ thư mục ZIP đã giải nén:

```text
node --env-file-if-exists=.env check.cjs deploy --sandbox
```

Người vận hành dùng `restrict` để giảm quyền còn `workflow.read,workflow.start,workflow.complete`. Lệnh sau tạo một tác vụ mẫu và xác thực journal cùng lịch sử đã hoàn tất:

```text
node --env-file-if-exists=.env check.cjs sample --sandbox
```

Giữ `.sirocco-definition.json` và `.sirocco-run.json`. Chạy lại từ cùng thư mục dùng lại mã của lượt cũ để tiếp tục sau gián đoạn. Dùng một thư mục giải nén khác khi cần lượt mới. Profile Tệp và Bản ghi thực hiện chẩn đoán kết nối và dịch vụ. Dùng [client HTTP minh họa](../../examples/independent-client/README.md) để tìm hiểu các thao tác trực tiếp.

## Kiểm tra và giấy phép

Chạy `npm test` sau khi build. `LICENSE` và `NOTICE` áp dụng cho phần mã nhóm phát triển. Gói ZIP kèm `THIRD-PARTY.txt` cho các thư viện đã đóng gói trong lệnh kiểm. Web dùng Three.js theo MIT, Be Vietnam Pro theo OFL-1.1, Express theo MIT và fflate theo giấy phép trong package đã cài. [Thông báo riêng cho logo](NOTICE).
