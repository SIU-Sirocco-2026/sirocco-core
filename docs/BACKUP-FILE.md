<!-- SPDX-License-Identifier: Apache-2.0 -->
# Mã hóa và mở tệp backup

`scripts/backup-file.mjs` mã hóa một tệp backup đã được tạo nhất quán. Công cụ dùng định dạng SIROCCO-BACKUP-1 của Sirocco, AES-256-GCM, salt và nonce ngẫu nhiên, khóa suy ra bằng scrypt.

Đặt `SIROCCO_BACKUP_PASSPHRASE` trong môi trường operator. Passphrase cần ít nhất 16 ký tự và được lưu ở nơi quản lý khóa riêng khi bàn giao.

```text
node scripts/backup-file.mjs seal /private/consistent-backup.tar.gz /private/consistent-backup.sirocco
node scripts/backup-file.mjs open /private/consistent-backup.sirocco /private/newly-opened.tar.gz
```

Đường dẫn output phải mới. Lệnh in SHA-256 của tệp output. Khi mở, công cụ giải mã vào tệp tạm và chỉ công bố tệp đích sau khi xác thực GCM thành công. Sai passphrase, bytes bị sửa hoặc output đã tồn tại đều làm lệnh thất bại. Tệp tạm được dọn sau lỗi giải mã.

Trước khi mã hóa, người vận hành cần tạo snapshot nhất quán của dữ liệu ứng dụng và Core, kèm cấu hình/phiên bản dùng để phục hồi. Với EcoTrack, dữ liệu cần bảo toàn gồm MongoDB outbox/nguồn, PostgreSQL registry và workflow, kho tệp SeaweedFS, cấu hình Identity và secret cần thiết. Phiên làm việc nằm trong MongoDB nhưng vẫn phải tuân theo thời hạn xác thực sau restore.

Diễn tập local đã dùng cold snapshot. Dừng các writer của cặp đang backup, xác nhận dịch vụ dữ liệu đã dừng sạch, lưu volume rồi bật lại dịch vụ nguồn. Đích phục hồi dùng project/network/port mới và volume trống với `nocopy` để tránh dữ liệu seed từ image. Khi kiểm phục hồi, đọc lại event ID, process/task ID, biên nhận và bytes/checksum tệp, rồi hoàn tất một task vốn đang chờ trong bản snapshot.

Mã hóa tệp không thay cho việc kiểm snapshot, inventory source/runtime hay diễn tập phục hồi. Khi truyền backup ra khỏi máy, gửi tệp mã hóa và bàn giao passphrase theo kênh quản lý khóa riêng.
