<!-- SPDX-License-Identifier: Apache-2.0 -->
# Đăng ký OIDC cho ứng dụng

Quản trị Core dùng manifest để đăng ký client Keycloak cho backend ứng dụng. Công cụ kiểm redirect URI, flow đăng nhập, PKCE và role mapper, sau đó đọc lại cấu hình thực tế. Client OIDC và credential connector là hai bộ thông tin phục vụ hai mục đích khác nhau. Connector cấp quyền dùng workflow/tệp cho backend. OIDC xác thực người dùng đăng nhập ứng dụng.

## Chuẩn bị manifest

```json
{
  "schema": "sirocco.oidc-client@1",
  "clientId": "myapp-review",
  "name": "Ứng dụng xác minh",
  "redirectUris": ["https://myapp.example.org/sirocco/review/callback"],
  "roles": ["reviewer"],
  "roleClaim": "myapp_roles"
}
```

URI cần là callback chính xác. Công cụ chấp nhận HTTPS, hoặc HTTP loopback khi phát triển local. Mỗi URI phải có hostname và loại bỏ wildcard, userinfo, query, fragment. Tên claim cần riêng cho quyền ứng dụng. Các claim OIDC như sub, iss, aud, exp, nonce được bảo vệ khỏi ghi đè.

Lệnh kiểm offline chạy từ checkout Core đã cài dependency.

```text
node scripts/identity-client.mjs validate /path/to/oidc-client.json
```

Profile tạo confidential client với Authorization Code, PKCE S256 và client role mapper. Nó tắt implicit flow, password grant và service account. Role chỉ thuộc client đó. Full Scope Allowed bị tắt và client có danh sách client scopes rỗng, nên token chỉ nhận các claim cần cho flow và mapper được khai báo.

## Kiểm cấu hình và áp dụng

Quản trị chuẩn bị biến môi trường server.

| Biến | Giá trị |
| --- | --- |
| CORE_IDENTITY_URL | Origin Identity, ví dụ http://localhost:18180 khi diễn tập |
| CORE_IDENTITY_REALM | Realm của nền tảng, ví dụ sirocco |
| CORE_IDENTITY_ADMIN_TOKEN | Access token của operator có quyền xem/tạo client và client role trong realm |
| CORE_IDENTITY_CLIENT_SECRET | Secret ngẫu nhiên 32–512 ký tự của app, chỉ cần khi apply |

Giữ token và secret ngoài Git, manifest và tham số dòng lệnh. Operator xin token mới khi Keycloak trả 401. Quyền cần thiết phụ thuộc chính sách quản trị của realm. Công cụ không tự xin tài khoản quản trị hoặc cấp quyền cho người chạy lệnh.

```text
node scripts/identity-client.mjs preview /path/to/oidc-client.json
node scripts/identity-client.mjs apply /path/to/oidc-client.json
```

`preview` chỉ đọc và trả `will-create`, `will-create-roles`, `unchanged` hoặc `conflict` cùng trường khác biệt. Khi preview báo unchanged, secret chưa được kiểm. `apply` yêu cầu secret trước khi ghi và kiểm secret bằng API quản trị nếu client đã tồn tại. Khi secret không khớp, công cụ dừng thay vì xoay secret.

Mapper, URI và PKCE được gửi trong một request tạo client. Các client role được tạo sau đó. Nếu tác vụ lỗi sau bước tạo client nhưng trước khi tạo đủ role, chạy lại cùng manifest để tạo phần role còn thiếu. Nếu timeout tạo client, chạy lại để đối soát bằng clientId. Lệnh không tự bật client đã bị disable hoặc thay cấu hình flow/URI đang lệch. Client có cấu hình khác trả conflict để quản trị kiểm nguyên nhân.

## Cấp quyền và kết nối app

Sau apply, quản trị xem client role vừa được tạo trong Keycloak và gán role cho người dùng thích hợp. Công cụ không tự gán role. Bàn giao issuer URL, clientId và client secret cho backend qua kênh riêng. Backend kiểm chữ ký, issuer, audience, state, nonce, PKCE và thời hạn token qua thư viện OIDC.

Ứng dụng kiểm role trong claim đã thống nhất và ánh xạ `sub` tới người được giao task. Sirocco Core không suy ra quyền nghiệp vụ từ tên hiển thị hoặc email. Nếu app cần profile/email, bổ sung một profile có client scope được duyệt và test riêng. Profile hiện tại tập trung vào đăng nhập và client roles.

EcoTrack có mẫu tại `integrations/sirocco/oidc-client.json`. Đổi callback theo origin thật trước khi apply. Client role `ecotrack-reviewer` được đưa vào claim `ecotrack_roles`, sau đó backend EcoTrack lọc task theo `sub` và reviewer đã lưu. Quy trình này cũng dùng được cho ứng dụng khác bằng manifest riêng.

## Kiểm nghiệm thu

Kiểm người có role, người thiếu role, người có role nhưng được giao task khác, callback dùng lại và phiên hết hạn. Chạy lại apply với cùng secret phải trả unchanged. Thử secret khác và client bị disable phải bị chặn. Các kiểm thử này bổ sung cho bước kiểm cấu hình, vì preview không chạy phiên đăng nhập của người dùng.


## Quản lý tài khoản qua Core

Trong Core chạy connector v2 ở chế độ scoped, operator có thể bật luồng quản lý tài khoản cho một ứng dụng. Chạy \`node scripts/configure-identity-admin.mjs\` sau khi Keycloak sẵn sàng, rồi dựng lại Core API để nhận cấu hình service account. Với connector đã hoạt động, chạy \`node scripts/register-core-link.mjs --grant identity.manage\`. Lệnh giữ các scope hiện có và từ chối connector đã bị thu hồi. Để rút quyền, dùng \`--revoke identity.manage\`.

Ứng dụng gọi \`GET /api/identity-admin/accounts\`, \`POST /api/identity-admin/accounts/prepare\` và \`POST /api/identity-admin/accounts/complete\` bằng credential connector và JWT của quản trị viên Core. Core tạo danh tính Keycloak ở trạng thái khóa, liên kết qua issuer và subject, yêu cầu đổi mật khẩu ban đầu và lưu nhật ký thao tác. Ứng dụng chịu trách nhiệm đồng bộ membership cục bộ trước khi gọi \`complete\`. Vai trò gửi trong yêu cầu chỉ là dữ liệu đối soát. API cấp danh tính không cấp vai trò realm hoặc quyền quản trị Core.
