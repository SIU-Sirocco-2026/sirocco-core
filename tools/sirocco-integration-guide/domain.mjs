// SPDX-License-Identifier: Apache-2.0
export const scopes = Object.freeze(['workflow.read', 'workflow.start', 'workflow.complete']);
export const setupScopes = [...scopes, 'workflow.deploy'];
export const maxReceiptBytes = 32768;
const clientId = /^[a-z][a-z0-9_-]{0,39}$/;
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/;
const commit = /^[0-9a-f]{40}$/;
const schema = 'sirocco.guide-receipt@1';
const diagnoses = Object.freeze({
  CONNECTOR_CLIENT_MISMATCH: 'Kiểm mã app và dùng credential được cấp cho đúng client. Sau đó chạy lại Core doctor.',
  CONNECTOR_CAPABILITY_MISSING: 'Đối chiếu các quyền runtime ở bước 1 rồi đề nghị người vận hành bổ sung quyền ứng dụng cần.',
  CONNECTOR_HTTP_401: 'Kiểm credential trên terminal backend và xác nhận client còn hoạt động.',
  CONNECTOR_HTTP_403: 'Đối chiếu scope của client và quyền trên workflow đang dùng.',
  CONNECTOR_HTTP_404: 'Kiểm đường dẫn Gateway và chế độ scoped của Core.',
  CONNECTOR_HTTP_429: 'Gateway đang giới hạn tốc độ. Chờ rồi chạy lại Core doctor.',
  CONNECTOR_UNAVAILABLE: 'Kiểm URL, trạng thái Gateway và kết nối từ terminal app.',
  CONNECTOR_TIMEOUT: 'Kiểm Gateway và các dịch vụ Core trước khi chạy lại.',
  CONNECTOR_SERVICE_UNAVAILABLE: 'Kiểm trạng thái dịch vụ trong Core doctor rồi chạy lại.',
  CONNECTOR_CONTRACT_INCOMPATIBLE: 'Kiểm Core hỗ trợ Connector 2.0 và đang chạy ở chế độ scoped.',
  CHECK_ENV_MISSING: 'Đặt CORE_API_URL và CORE_CONNECTOR_TOKEN trong terminal backend.',
  INTEGRATION_CHECK_FAILED: 'Mở kết quả Core doctor ở terminal để xem lỗi rồi chạy lại phép kiểm.',
});
function check(test, message) { if (!test) throw new Error(message); }
function only(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => keys.includes(key));
}
export function configuration(id, gateway) {
  check(clientId.test(id), 'Mã ứng dụng cần từ 1–40 ký tự, bắt đầu bằng chữ thường.');
  let url;
  try { url = new URL(gateway); } catch { throw new Error('Nhập URL Connector hợp lệ.'); }
  check(/^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash
    && url.pathname === '/api/core/connector', 'URL phải kết thúc bằng /api/core/connector và chỉ chứa địa chỉ Gateway.');
  check(url.protocol === 'https:' || ['localhost','127.0.0.1','[::1]'].includes(url.hostname), 'Dùng HTTPS cho Gateway ngoài localhost.');
  return { id, gateway: url.href };
}
export const validDefinition = id => identifier.test(id);
export const manifest = id => ({
  schema: 'sirocco.integration@1', id, name: 'Kiểm báo cáo độc lập', version: '1.0.0',
  contractVersion: '2.0', requiredScopes: [...scopes], workflow: 'report-check.bpmn20.xml',
});
export const envSample = config => 'CORE_API_URL=' + config.gateway + '\nCORE_CLIENT_ID=' + config.id + '\nCORE_CONNECTOR_TOKEN=\n';
export function makeReceipt({ id, gateway, revision, doctor, app, at = new Date().toISOString() }) {
  const config = configuration(id, gateway);
  const output = { schema, ...config, coreRevision: revision, observedAt: at };
  if (doctor) {
    if (doctor.status === 'passed') {
      check(doctor.mode === 'live-read-only' && doctor.manifest?.id === id && Array.isArray(doctor.checks)
        && ['credential','contract','client-id','capabilities','workflow-ready'].every(step => doctor.checks?.includes(step)),
      'Core doctor cần chạy live cho đúng app và xác nhận workflow sẵn sàng.');
      output.connection = { status:'passed' };
    } else {
      check(doctor.status === 'failed', 'Tệp doctor cần ghi trạng thái passed hoặc failed.');
      output.connection = { status:'failed', code: Object.hasOwn(diagnoses, doctor.code) ? doctor.code : 'INTEGRATION_CHECK_FAILED' };
      if (doctor.code === 'CONNECTOR_CAPABILITY_MISSING' && Array.isArray(doctor.suggestedScopes)) {
        output.connection.missingScopes = scopes.filter(scope => doctor.suggestedScopes.includes(scope));
      }
      if (doctor.code === 'CONNECTOR_SERVICE_UNAVAILABLE' && doctor.service === 'workflow') {
        output.connection.service = 'workflow';
      }
    }
  }
  if (app) {
    check(app.clientId === id && app.journal === 'applied' && typeof app.reference === 'string' && identifier.test(app.reference),
      'Kết quả app cần đúng client, mã yêu cầu và journal applied.');
    output.business = { status:'passed', definitionId: app.definitionId, processId: app.processId,
      taskId: app.taskId, operationId: app.reference + '-complete', journal:'applied' };
  }
  return parseReceipt(output, config);
}
export function parseReceipt(value, config, definition = '') {
  check(only(value, ['schema','id','gateway','coreRevision','observedAt','connection','business'])
    && value.schema === schema, 'Tệp không đúng định dạng biên nhận Sirocco. Hãy xuất lại bằng công cụ lọc.');
  check(value.id === config.id, 'Biên nhận thuộc app khác. Chọn đúng mã ở bước 1 hoặc nhập lại tệp.');
  check(value.gateway === config.gateway, 'Biên nhận thuộc Gateway khác. Đối chiếu URL ở bước 1.');
  check(typeof value.coreRevision === 'string' && commit.test(value.coreRevision), 'Biên nhận thiếu SHA Core đầy đủ.');
  check(typeof value.observedAt === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value.observedAt)
    && Number.isFinite(Date.parse(value.observedAt)), 'Biên nhận thiếu mốc giờ UTC hợp lệ.');
  check(value.connection || value.business, 'Tệp chưa có kết quả kết nối hoặc nghiệp vụ.');
  if (value.connection) {
    const c = value.connection;
    check(only(c, ['status','code','missingScopes','service']) && (c.service === undefined
      || c.status === 'failed' && c.code === 'CONNECTOR_SERVICE_UNAVAILABLE' && c.service === 'workflow')
      && (c.status === 'passed' && c.code === undefined && c.missingScopes === undefined
      || c.status === 'failed' && Object.hasOwn(diagnoses, c.code) && (c.missingScopes === undefined
        || c.code === 'CONNECTOR_CAPABILITY_MISSING' && Array.isArray(c.missingScopes)
          && c.missingScopes.length <= scopes.length && new Set(c.missingScopes).size === c.missingScopes.length
          && c.missingScopes.every(scope => scopes.includes(scope)))), 'Kết quả Core doctor chưa hợp lệ.');
  }
  if (value.business) {
    const b = value.business;
    check(only(b, ['status','definitionId','processId','taskId','operationId','journal'])
      && b.status === 'passed' && b.journal === 'applied'
      && [b.definitionId,b.processId,b.taskId,b.operationId].every(v => typeof v === 'string' && identifier.test(v)),
    'Kết quả nghiệp vụ thiếu mã định nghĩa, quy trình, tác vụ hoặc journal.');
    check(!definition || b.definitionId === definition, 'Biên nhận dùng định nghĩa BPMN khác. Đối chiếu mã ở bước 2.');
  }
  return value;
}
export const advice = ({code,service}) => service === 'workflow'
  ? 'Kiểm tra Flowable trong môi trường Core, chờ workflow sẵn sàng và chạy lại Core doctor.'
  : diagnoses[code];

