// SPDX-License-Identifier: Apache-2.0
import { advice, maxReceiptBytes, parseReceipt } from './domain.mjs';
import { messages, parseReceiptV2, profiles, receiptSchema, serviceNames, setup } from './connection.mjs';

const $ = id => document.getElementById(id);
const navigation = [...document.querySelectorAll('[data-step]')];
const panels = [...document.querySelectorAll('[data-panel]')];
const id = $('client-id');
const gateway = $('gateway');
let config;
let receipt;
let stage = 0;
let receiptRead = 0;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function announce(text) { $('announcement').textContent = text; }

function feedback(name, text = '') {
  const node = $(name);
  node.textContent = text;
  node.hidden = !text;
}

for (const [key, profile] of Object.entries(profiles)) {
  const control = element('input');
  Object.assign(control, { type: 'radio', name: 'profile', value: key, checked: key === 'workflow' });
  const label = element('label', '', 'profile');
  label.append(control, element('b', profile.label), element('small', profile.description));
  $('profiles').append(label);
}

function updateSummary() {
  const profile = $('setup').elements.profile.value;
  const clientId = id.value.trim();
  const gatewayUrl = gateway.value.trim();
  $('aside-id').textContent = clientId || 'Chưa nhập';
  $('aside-id').dataset.empty = String(!clientId);
  $('aside-profile').textContent = profiles[profile].label;
  $('aside-gateway').textContent = gatewayUrl || 'Chưa nhập';
  $('aside-gateway').dataset.empty = String(!gatewayUrl);
  const check = receipt?.connection?.status;
  const run = receipt?.workflow?.status;
  const next = [
    ['Điền thông tin ứng dụng', 'Dùng URL Connector mà backend của ứng dụng truy cập được.'],
    ['Cấp khóa và tải ZIP', 'Người vận hành cấp khóa. Lập trình viên nhận khóa và chạy gói tại backend.'],
    ['Mở biên nhận từ backend', 'Kiểm tra kết nối tại backend rồi chọn tệp receipt.json.'],
  ];
  const display = stage !== 2 || !receipt ? next[stage]
    : run === 'passed' ? ['Tác vụ đã hoàn tất', 'Đối chiếu mã tác vụ với nhật ký Core khi cần.']
      : check === 'failed' || run === 'failed' ? ['Chạy lại sau khi xử lý lỗi', 'Xem mục kết quả, sửa lỗi rồi mở biên nhận mới.']
        : check === 'partial' ? ['Kiểm tra hạng mục còn thiếu', 'Xem dịch vụ chưa được xác minh trong biên nhận.']
          : check === 'passed' && config.profile === 'workflow'
            ? ['Thử một tác vụ mẫu', 'Nếu cần kiểm luồng nghiệp vụ, chạy BPMN trong sandbox.']
            : check === 'passed' ? ['Kết nối đã được xác minh', 'Backend có thể dùng dịch vụ đã kiểm tra.']
              : next[stage];
  $('aside-state').textContent = display[0];
  $('aside-text').textContent = display[1];
  $('next-action').dataset.state = stage === 2 ? run === 'failed' ? 'failed' : check || '' : '';
}

function selectStage(next, focus = true) {
  stage = next;
  panels.forEach((panel, index) => { panel.hidden = index !== stage; });
  navigation.forEach((button, index) => {
    if (index === stage) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  });
  if (focus) panels[stage].querySelector('h2').focus();
  updateSummary();
}

function updateConfig(next) {
  if (!config || Object.keys(next).some(key => config[key] !== next[key])) {
    receiptRead++;
    receipt = undefined;
    $('receipt').value = '';
    feedback('receipt-error');
    feedback('download-status');
    feedback('download-error');
    config = next;
  }
  const profile = profiles[config.profile];
  const workflow = config.profile === 'workflow';
  const runtime = profile.scopes.join(',');
  $('scopes').replaceChildren(...profile.scopes.map(scope => element('code', scope)));
  $('setup-scope').hidden = !workflow;
  $('restrict-block').hidden = !workflow;
  $('sandbox').hidden = !workflow;
  const operator = 'docker compose exec -T api node scripts/connector-client.mjs';
  $('operator-command').textContent = operator + ' list\n'
    + 'docker compose exec -T -e CORE_CLIENT_TOKEN api node scripts/connector-client.mjs create '
    + config.id + ' ' + runtime + (workflow ? ',workflow.deploy' : '');
  $('restrict-command').textContent = operator + ' restrict ' + config.id + ' ' + runtime;
  renderResults();
}

function move(next) {
  if (next > 0) {
    try {
      const fields = new FormData($('setup'));
      updateConfig(setup(id.value.trim(), gateway.value.trim(), fields.get('profile')));
      feedback('config-error');
    } catch (error) {
      selectStage(0, false);
      const invalid = !/^[a-z][a-z0-9_-]{0,39}$/.test(id.value.trim()) ? id : gateway;
      invalid.setAttribute('aria-invalid', 'true');
      feedback('config-error', error.message);
      invalid.focus();
      return;
    }
  }
  selectStage(next);
}

$('setup').addEventListener('submit', event => { event.preventDefault(); move(1); });
for (const node of [...navigation, ...document.querySelectorAll('[data-go]')]) {
  node.addEventListener('click', () => move(Number(node.dataset.step ?? node.dataset.go)));
}
$('setup').addEventListener('input', event => {
  event.target.removeAttribute('aria-invalid');
  feedback('config-error');
  updateSummary();
});
$('use-example').addEventListener('click', () => {
  id.value = 'app-thu-' + crypto.randomUUID().slice(0, 8);
  gateway.value = 'http://127.0.0.1:8088/api/core/connector';
  for (const input of [id, gateway]) input.removeAttribute('aria-invalid');
  feedback('config-error');
  updateSummary();
  id.focus();
  announce('Đã điền mã mới và địa chỉ Gateway sandbox mặc định.');
});

$('download').addEventListener('click', async event => {
  const button = event.currentTarget;
  const current = config;
  button.disabled = true;
  button.textContent = 'Đang tạo gói…';
  feedback('download-error');
  feedback('download-status');
  let url;
  try {
    const response = await fetch('/api/package', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(current),
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error((await response.json()).message);
    const anchor = element('a');
    url = URL.createObjectURL(await response.blob());
    if (current !== config) return;
    anchor.href = url;
    anchor.download = current.id + '-sirocco.zip';
    anchor.click();
    feedback('download-status', 'Đã tạo ' + anchor.download + '. Kiểm tra thư mục tải xuống.');
  } catch (error) {
    if (current === config) feedback('download-error', error.message || 'Chưa tạo được gói. Kiểm công cụ đang chạy rồi thử lại.');
  } finally {
    if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
    button.disabled = false;
    button.textContent = 'Tải gói kết nối (.zip)';
  }
});

for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const code = $(button.dataset.copy);
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.textContent = 'Đã sao chép';
      setTimeout(() => { button.textContent = 'Sao chép'; }, 2000);
    } catch {
      const range = new Range();
      range.selectNodeContents(code);
      const selection = getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      announce('Đã chọn lệnh. Nhấn Ctrl+C để sao chép.');
    }
  });
}

const checkLabels = {
  credential: 'Khóa ứng dụng', contract: 'Hợp đồng v2', 'client-id': 'Đúng mã ứng dụng', capabilities: 'Đủ quyền',
  'workflow-ready': 'Flowable', 'storage-ready': 'Kho tệp', 'scanner-ready': 'Bộ quét tệp', 'records-ready': 'Bản ghi',
};
function outcome(title, status, text) {
  const box = element('div', '', 'result ' + status);
  box.append(element('h3', title), element('p', text));
  return box;
}

function renderResults() {
  const container = $('results');
  container.replaceChildren();
  const connection = receipt?.connection;
  if (!receipt) {
    $('clear-receipt').hidden = true;
    updateSummary();
    return;
  }
  const summary = connection?.status === 'failed' || connection?.status === 'partial'
    ? [connection.status === 'failed' ? 'Kết nối lỗi' : 'Kết nối chưa kiểm đủ',
      connection.status, messages[connection.code]?.join(' ') || 'Kiểm cấu hình và chạy lại lệnh kiểm.']
    : connection?.status === 'passed' ? ['Kết nối đạt', 'passed', 'Đã kiểm đúng mã app, quyền và dịch vụ đã chọn.']
      : ['Kết nối chưa kiểm', 'unchecked', 'Mở receipt.json để xem kết quả từ backend.'];
  const status = outcome(...summary);
  if (connection?.checks?.length) status.append(element('p', 'Đã kiểm: ' + connection.checks.map(check => checkLabels[check]).join(' · '), 'detail'));
  if (connection?.unchecked?.length) status.append(element('p', 'Chưa xác minh: ' + connection.unchecked.map(service => serviceNames[service]).join(' · '), 'detail'));
  if (connection?.missingScopes?.length) {
    const missing = element('ul', '', 'missing-scopes');
    for (const scope of connection.missingScopes) {
      const row = element('li');
      row.append(element('code', scope));
      missing.append(row);
    }
    status.append(missing);
  }
  if (connection?.service) status.append(element('p', 'Dịch vụ: ' + serviceNames[connection.service], 'detail'));
  if (connection?.retryAfterSeconds !== undefined) status.append(element('p', 'Thử lại sau ' + connection.retryAfterSeconds + ' giây.', 'detail'));
  container.append(status);
  if (config?.profile === 'workflow') {
    const run = receipt?.workflow;
    const box = run?.status === 'passed' ? outcome('Tác vụ đầu tiên hoàn tất', 'passed', 'Core đã xác nhận journal applied và lịch sử tác vụ.')
      : run?.status === 'failed' ? outcome('Tác vụ chưa hoàn tất', 'failed', messages[run.code].join(' '))
        : outcome('Tác vụ chưa kiểm', 'unchecked', 'Chạy mẫu BPMN trong sandbox để có kết quả nghiệp vụ.');
    if (run?.status === 'passed') {
      const dl = element('dl');
      for (const [label, value] of [['Quy trình', run.processId], ['Tác vụ', run.taskId], ['Thao tác', run.operationId]]) {
        dl.append(element('dt', label), element('dd', value));
      }
      box.append(dl);
    }
    container.append(box);
  }
  if (receipt) {
    const version = receipt.revision ? 'Core ' + receipt.revision.slice(0, 12) : 'Chưa xác minh phiên bản Core';
    container.append(element('p', 'Theo biên nhận · ' + version + ' · ' + new Date(receipt.checkedAt).toLocaleString('vi-VN'), 'note'));
  }
  $('clear-receipt').hidden = !receipt;
  updateSummary();
}

function normalize(value, current) {
  if (value.schema === receiptSchema) return parseReceiptV2(value, current);
  if (current.profile !== 'workflow') throw new Error('Biên nhận định dạng cũ chỉ áp dụng cho Workflow.');
  const old = parseReceipt(value, current);
  const c = old.connection;
  return {
    checkedAt: old.observedAt, revision: old.coreRevision, workflow: old.business,
    connection: c && (c.status === 'passed'
      ? { status: 'passed', checks: ['credential', 'contract', 'client-id', 'capabilities', 'workflow-ready'] }
      : { status: 'failed', missingScopes: c.missingScopes, service: c.service, code: 'CORE_REJECTED' }),
    oldAdvice: c?.status === 'failed' ? advice(c) : undefined,
  };
}

$('open-receipt').addEventListener('click', () => $('receipt').click());
$('receipt').addEventListener('change', async event => {
  const file = event.target.files[0];
  const current = config;
  if (!file) return;
  event.target.value = '';
  const read = ++receiptRead;
  receipt = undefined;
  feedback('receipt-error');
  try {
    if (file.size > maxReceiptBytes) throw new Error('Chọn biên nhận không quá 32 KiB.');
    const result = normalize(JSON.parse(await file.text()), current);
    if (read !== receiptRead) return;
    receipt = result;
    announce('Đã đọc biên nhận của ứng dụng ' + config.id + '.');
  } catch (error) {
    if (read !== receiptRead) return;
    feedback('receipt-error', error instanceof SyntaxError ? 'Tệp JSON chưa hợp lệ.' : error.message);
  } finally {
    if (read === receiptRead) {
      renderResults();
      if (receipt?.oldAdvice) $('results').firstElementChild.append(element('p', receipt.oldAdvice, 'detail'));
    }
  }
});
$('clear-receipt').addEventListener('click', () => {
  receiptRead++;
  receipt = undefined;
  feedback('receipt-error');
  renderResults();
  $('open-receipt').focus();
});
selectStage(0, false);
