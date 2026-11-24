# Kết nối ứng dụng với Sirocco Core

Tool độc lập cho người vận hành Core và lập trình viên app Python. Dùng Node.js 22 để mở giao diện và lọc biên nhận, Python 3 cho app mẫu.

```powershell
node server.mjs
```

Mở http://127.0.0.1:4178. Chọn mã ứng dụng mới và URL Connector qua Gateway. Tải manifest, file cấu hình mẫu, client Python và BPMN vào cùng thư mục app. Giữ credential trong terminal hoặc secret store của backend.

## Chạy theo hai vai

- **Người vận hành** chạy lệnh ở thư mục Core. Kiểm danh sách trước khi đăng ký. Sau khi lập trình viên cài BPMN và lưu trường `id`, giảm về các quyền runtime trong manifest.
- **Lập trình viên** dùng PowerShell 7 từ thư mục app, đặt `$CoreDir` thành đường dẫn tuyệt đối tới thư mục Core đã build. Đặt `CORE_CONNECTOR_TOKEN` qua kênh riêng. Chạy Core doctor và app Python theo bước 3 của giao diện.
- Khi doctor lỗi, `doctor-error.json` chứa chẩn đoán và `doctor.json` có thể rỗng. Chọn tệp có JSON kết quả.

## Xuất rồi nhập biên nhận

Lấy SHA từ `sourceRevision` của `/api/config` qua cùng Gateway. Đặt `$GuideDir` thành thư mục công cụ đã giải nén. Với ca thành công, chạy từ thư mục app:

```powershell
$origin = ([uri]$env:CORE_API_URL).GetLeftPart([System.UriPartial]::Authority)
$sha = (Invoke-RestMethod "$origin/api/config").sourceRevision
node "$GuideDir/make-receipt.mjs" $env:CORE_CLIENT_ID $env:CORE_API_URL $sha ./doctor.json ./app-result.json > receipt.json
```

Với ca lỗi doctor, truyền `./doctor-error.json` và bỏ đối số app-result. Có thể truyền `-` thay tệp doctor để xuất riêng kết quả nghiệp vụ. Chỉ nhập `receipt.json` đã lọc vào bước 3. Giao diện đọc tệp tại máy và hiển thị SHA/thời điểm theo tệp nhập. Bằng chứng nghiệm thu từ ca chạy phải tra riêng trong Proofline.

Dừng tool bằng Ctrl+C. Core và các ứng dụng dùng URL Gateway của mình.

