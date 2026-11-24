// SPDX-License-Identifier: Apache-2.0
import { configuration } from './domain.mjs';

export const profiles = Object.freeze({
  workflow: {
    label: 'Quy trình',
    description: 'Giao việc, phê duyệt và đối soát tác vụ.',
    scopes: ['workflow.read', 'workflow.start', 'workflow.complete'],
    services: ['workflow'],
  },
  files: {
    label: 'Tệp và kiểm dịch',
    description: 'Tải tệp, quét và đọc bản sạch.',
    scopes: ['objects.read', 'objects.write', 'objects.promote'],
    services: ['storage', 'scanner'],
  },
  records: {
    label: 'Bản ghi',
    description: 'Đọc và ghi dữ liệu có schema, giữ lịch sử.',
    scopes: ['records.read', 'records.write'],
    services: ['records'],
  },
});

export const sampleFile = 'report-check.bpmn20.xml';
export const receiptSchema = 'sirocco.connect-receipt@1';
export const statuses = ['passed', 'partial', 'failed', 'unchecked'];
export const checkNames = ['credential', 'contract', 'client-id', 'capabilities',
  'workflow-ready', 'storage-ready', 'scanner-ready', 'records-ready'];
export const messages = {
  AUTH_REQUIRED: ['Credential chưa hợp lệ hoặc đã bị thu hồi.', 'Kiểm biến CORE_CONNECTOR_TOKEN ở backend và xác nhận với người vận hành.'],
  WRONG_CLIENT: ['Credential thuộc ứng dụng khác.', 'Dùng credential có cùng mã với gói kết nối.'],
  MISSING_SCOPE: ['Ứng dụng còn thiếu quyền.', 'Gửi danh sách quyền thiếu cho người vận hành Core.'],
  SERVICE_UNAVAILABLE: ['Một dịch vụ Core chưa sẵn sàng.', 'Đối chiếu dịch vụ được nêu và chạy lại sau khi phục hồi.'],
  NETWORK: ['Backend chưa gọi được Gateway.', 'Kiểm URL, DNS và TLS từ môi trường đang chạy lệnh.'],
  CORE_VERSION: ['Gateway chưa trả hợp đồng Connector v2.', 'Kiểm URL Connector và chế độ scoped của Core.'],
  SETUP_REQUIRED: ['Chưa có credential ở terminal backend.', 'Đặt CORE_CONNECTOR_TOKEN rồi chạy lại.'],
  PACKAGE_INVALID: ['Cấu hình tích hợp chưa hợp lệ.', 'Kiểm connection.json, manifest.json và BPMN trong gói.'],
  NOT_READY: ['Gateway chưa hỗ trợ đủ phép kiểm.', 'Các dịch vụ chưa xác minh được hiển thị riêng bên dưới.'],
  DEPLOY_REQUIRED: ['Chưa chọn định nghĩa BPMN để thử.', 'Triển khai BPMN mẫu rồi dùng lại cùng thư mục gói.'],
  RESTRICT_REQUIRED: ['Credential còn quyền triển khai BPMN.', 'Nhờ người vận hành giảm về quyền runtime ở bước bàn giao.'],
  RATE_LIMIT: ['Core hoặc Gateway đang giới hạn yêu cầu.', 'Chờ theo Retry-After nếu có rồi chạy lại cùng lượt.'],
  SAMPLE_FAILED: ['Lượt workflow chưa được xác nhận hoàn tất.', 'Kiểm nguyên nhân và chạy lại cùng thư mục để tiếp tục lượt hiện tại.'],
  CORE_REJECTED: ['Core từ chối phép kiểm.', 'Đối chiếu cấu hình và trạng thái dịch vụ với người vận hành.'],
};
export const serviceNames = {
  workflow: 'Flowable', storage: 'Kho tệp', scanner: 'Bộ quét tệp', records: 'Bản ghi',
};
const identifier = /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/;

export function setup(id, gateway, profile) {
  if (!Object.hasOwn(profiles, profile)) throw new Error('Chọn dịch vụ cần kết nối.');
  return { ...configuration(id, gateway), profile };
}

export function integrationManifest(config) {
  const profile = profiles[config.profile];
  return {
    schema: 'sirocco.integration@1', id: config.id, name: config.id, version: '1.0.0',
    contractVersion: '2.0', requiredScopes: [...profile.scopes],
    ...(config.profile === 'workflow' ? { workflow: sampleFile } : {}),
  };
}

export function parseReceiptV2(value, config) {
  const guard = (condition, message = 'Biên nhận thiếu trường hoặc có định dạng sai.') => {
    if (!condition) throw new Error(message);
  };
  const only = (item, keys) => item && typeof item === 'object' && !Array.isArray(item)
    && Object.keys(item).every(key => keys.includes(key));
  guard(only(value, ['schema', 'id', 'gateway', 'profile', 'checkedAt', 'revision', 'connection', 'workflow'])
    && value.schema === receiptSchema, 'Chọn tệp biên nhận từ gói kết nối.');
  guard(value.id === config.id && value.gateway === config.gateway && value.profile === config.profile,
    'Biên nhận thuộc mã app, Gateway hoặc dịch vụ khác. Đối chiếu bước cấu hình.');
  guard(typeof value.checkedAt === 'string' && Number.isFinite(Date.parse(value.checkedAt))
    && (value.revision === null || typeof value.revision === 'string' && /^[a-f0-9]{40}$/.test(value.revision)));
  const c = value.connection;
  const profile = profiles[config.profile];
  if (c) {
    guard(only(c, ['status', 'code', 'checks', 'unchecked', 'missingScopes', 'service', 'retryAfterSeconds'])
      && statuses.includes(c.status)
      && Array.isArray(c.checks) && c.checks.every(check => checkNames.includes(check))
      && Array.isArray(c.unchecked) && c.unchecked.every(service => profile.services.includes(service))
      && c.unchecked.every(service => !c.checks.includes(service + '-ready'))
      && (c.code === undefined || Object.hasOwn(messages, c.code))
      && (c.service === undefined || profile.services.includes(c.service))
      && (c.missingScopes === undefined || Array.isArray(c.missingScopes) && c.missingScopes.every(scope => profile.scopes.includes(scope)))
      && (c.retryAfterSeconds === undefined || Number.isSafeInteger(c.retryAfterSeconds) && c.retryAfterSeconds >= 0));
    if (c.status === 'passed') guard(!c.code && !c.unchecked.length
      && ['credential', 'contract', 'client-id', 'capabilities', ...profile.services.map(service => service + '-ready')]
        .every(check => c.checks.includes(check)));
    if (c.status === 'partial') guard(c.code === 'NOT_READY' && c.unchecked.length > 0);
    if (c.status === 'failed') guard(Object.hasOwn(messages, c.code));
  }
  const run = value.workflow;
  if (run) {
    guard(config.profile === 'workflow' && only(run, ['status', 'code', 'definitionId', 'processId', 'taskId', 'operationId', 'journal'])
      && (run.status === 'passed' || run.status === 'failed'));
    if (run.status === 'passed') guard(c?.status === 'passed' && run.journal === 'applied'
      && [run.definitionId, run.processId, run.taskId, run.operationId].every(id => typeof id === 'string' && identifier.test(id)));
    else guard(Object.hasOwn(messages, run.code));
  }
  guard(c || run);
  return value;
}
