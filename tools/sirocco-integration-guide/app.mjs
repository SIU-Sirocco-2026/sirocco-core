import { advice, configuration, envSample, manifest, maxReceiptBytes, parseReceipt, scopes, setupScopes, validDefinition } from './domain.mjs';

const select = selector => document.querySelector(selector);
const setup = select('#setup');
const clientInput = select('#client-id');
const gatewayInput = select('#gateway');
const definitionInput = select('#definition');
const receiptInput = select('#receipt');
const resultArea = select('#results');
const notice = select('#notice');
let configurationUsed;
let receipt;
let reading = 0;
let resultLink;

function element(tag, text) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  return item;
}
function announce(text) { notice.textContent = text; }
function showError(id, text) {
  const box = select('#' + id);
  box.textContent = text;
  box.hidden = !text;
}
function removeResult() {
  reading++;
  receipt = undefined;
  receiptInput.value = '';
  showError('receipt-error', '');
}
function currentConfig() {
  try {
    const config = configuration(clientInput.value.trim(), gatewayInput.value.trim());
    showError('setup-error', '');
    if (configurationUsed?.id !== config.id || configurationUsed?.gateway !== config.gateway) {
      removeResult();
      definitionInput.value = '';
    }
    configurationUsed = config;
    return config;
  } catch (error) {
    showError('setup-error', error.message);
    select('#setup-error').scrollIntoView({block:'nearest'});
    return null;
  }
}
function download(name, text, mime) {
  const url = URL.createObjectURL(new Blob([text], {type:mime}));
  const link = element('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function copy(text, button) {
  try {
    await navigator.clipboard.writeText(text);
    announce('Đã sao chép lệnh.');
  } catch {
    const range = document.createRange();
    range.selectNodeContents(button.closest('.command').querySelector('pre'));
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(range);
    announce('Đã chọn lệnh. Nhấn Ctrl+C hoặc Command+C để sao chép.');
  }
}
function command(title, text) {
  const box = element('div');
  box.className = 'command';
  const head = element('div');
  head.className = 'command-head';
  const button = element('button', 'Sao chép');
  button.type = 'button';
  button.setAttribute('aria-label', 'Sao chép ' + title.toLowerCase());
  button.addEventListener('click', () => copy(text, button));
  head.append(element('span', title), button);
  box.append(head, element('pre', text));
  return box;
}
function renderCommands() {
  const {id, gateway} = configurationUsed;
  for (const node of document.querySelectorAll('[data-client]')) node.textContent = id;
  select('#gateway-out').textContent = gateway;
  const operator = 'docker compose exec -T api node scripts/connector-client.mjs ';
  select('#operator-commands').replaceChildren(
    command('Kiểm mã đang dùng', operator + 'list'),
    command('Cấp quyền cài BPMN', 'docker compose exec -T -e CORE_CLIENT_TOKEN api node scripts/connector-client.mjs register ' + id + ' ' + setupScopes.join(',')),
    command('Hạ quyền sau khi cài', operator + 'restrict ' + id + ' ' + scopes.join(',')),
  );
  const args = ['-E', './client.py'];
  select('#developer-commands').replaceChildren(
    command('Đặt URL và mã client', "$env:CORE_API_URL = '" + gateway.replaceAll("'", "''") + "'\n$env:CORE_CLIENT_ID = '" + id + "'"),
    command('Kiểm client mới', 'python ' + args.join(' ') + ' contract'),
    command('Cài định nghĩa BPMN', 'python ' + args.join(' ') + ' deploy ./report-check.bpmn20.xml'),
  );
  const definition = definitionInput.value.trim();
  const valid = validDefinition(definition);
  const receiptCommand = '$origin = ([uri]$env:CORE_API_URL).GetLeftPart([System.UriPartial]::Authority)\n' +
    '$sha = (Invoke-RestMethod "$origin/api/config").sourceRevision\n' +
    'node "$GuideDir/make-receipt.mjs" $env:CORE_CLIENT_ID $env:CORE_API_URL $sha';
  select('#check-commands').replaceChildren(
    command('Kiểm kết nối từ thư mục app', 'node "$CoreDir/scripts/connector-check.mjs" ./manifest.json --live 1> doctor.json 2> doctor-error.json'),
    ...(valid ? [command('Chạy tác vụ Python', "python -E ./client.py run '" + definition + "' > app-result.json")]
      : [element('p', 'Để chạy tác vụ Python, quay lại bước 2 và nhập mã định nghĩa từ kết quả deploy.')]),
    command(valid ? 'Xuất biên nhận' : 'Xuất biên nhận kết nối', receiptCommand + ' ./doctor.json' + (valid ? ' ./app-result.json' : '') + ' > receipt.json'),
    command('Xuất chẩn đoán khi doctor lỗi', receiptCommand + ' ./doctor-error.json > receipt.json'),
  );
}
function infoPair(label, value) {
  const pair = element('div');
  pair.append(element('dt', label), element('dd', value));
  return pair;
}
function result(heading, body, state) {
  const section = element('section');
  section.className = 'result';
  section.dataset.state = state;
  section.append(element('h3', heading), element('p', body));
  return section;
}
function renderResults() {
  if (resultLink) URL.revokeObjectURL(resultLink);
  resultLink = undefined;
  const c = receipt?.connection;
  const b = receipt?.business;
  const connection = c?.status === 'passed'
    ? result('Kết nối đạt', 'Core doctor đã kiểm credential, hợp đồng, mã client, quyền và readiness workflow.', 'passed')
    : c?.status === 'failed'
      ? result('Kết nối lỗi · Bước 2', advice(c), 'failed')
      : result('Kết nối chưa kiểm', 'Chạy Core doctor với --live và nhập kết quả đã lọc.', 'empty');
  const business = b
    ? result('Nghiệp vụ đạt', 'App Python đã hoàn tất tác vụ và tra lại journal ở Core.', 'passed')
    : result('Nghiệp vụ chưa kiểm', 'Chạy app Python và nhập kết quả có mã tác vụ.', 'empty');
  if (c?.code) connection.append(element('code', c.code));
  if (c?.missingScopes?.length) connection.append(element('p', 'Scope cần đối chiếu · ' + c.missingScopes.join(', ')));
  if (b) {
    const details = element('dl');
    details.append(infoPair('Mã quy trình', b.processId), infoPair('Mã tác vụ', b.taskId),
      infoPair('Mã thao tác', b.operationId), infoPair('Journal', b.journal));
    const link = element('a', 'Xem kết quả đã lọc của app mẫu');
    resultLink = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2) + '\n'], {type:'application/json'}));
    link.href = resultLink;
    link.download = 'app-result.filtered.json';
    business.append(details, link);
  }
  const blocks = [connection, business];
  if (receipt) {
    const source = element('dl');
    source.className = 'context';
    source.append(infoPair('SHA Core · Theo tệp nhập', receipt.coreRevision),
      infoPair('Thời điểm UTC · Theo tệp nhập', receipt.observedAt));
    blocks.push(source);
  }
  resultArea.replaceChildren(...blocks);
  select('#clear').hidden = !receipt;
}
function go(step, moveFocus = true) {
  if (step > 1 && !currentConfig()) { go(1, false); return; }
  if (step === 3) {
    const value = definitionInput.value.trim();
    definitionInput.setCustomValidity(value && !validDefinition(value) ? 'Mã định nghĩa chứa ký tự không hợp lệ.' : '');
    if (!definitionInput.checkValidity()) { go(2, false); definitionInput.reportValidity(); return; }
  }
  for (const panel of document.querySelectorAll('.stage')) panel.hidden = panel.id !== 'step-' + step;
  for (const button of document.querySelectorAll('.rail [data-step]')) {
    if (Number(button.dataset.step) === step) button.setAttribute('aria-current','step');
    else button.removeAttribute('aria-current');
  }
  if (step > 1) renderCommands();
  if (step === 3) renderResults();
  if (moveFocus) select('#heading-' + step).focus();
}

setup.addEventListener('submit', event => { event.preventDefault(); go(2); });
for (const button of document.querySelectorAll('[data-step]')) {
  button.addEventListener('click', () => go(Number(button.dataset.step)));
}
for (const button of document.querySelectorAll('[data-export]')) {
  button.addEventListener('click', () => {
    const config = currentConfig();
    if (!config) return;
    if (button.dataset.export === 'manifest') download('manifest.json', JSON.stringify(manifest(config.id), null, 2) + '\n','application/json');
    else download('connector.env.example', envSample(config), 'text/plain');
    announce('Đã chuẩn bị tệp tải xuống.');
  });
}
definitionInput.addEventListener('change', () => {
  const value = definitionInput.value.trim();
  definitionInput.setCustomValidity(value && !validDefinition(value) ? 'Mã định nghĩa chứa ký tự không hợp lệ.' : '');
  if (receipt?.business && receipt.business.definitionId !== value) removeResult();
});
receiptInput.addEventListener('change', async () => {
  const file = receiptInput.files[0];
  const ticket = ++reading;
  receipt = undefined;
  showError('receipt-error', '');
  renderResults();
  if (!file) return;
  try {
    if (file.size > maxReceiptBytes) throw new Error('Tệp vượt quá 32 KiB. Xuất lại bản đã lọc.');
    announce('Đang đọc biên nhận.');
    const candidate = parseReceipt(JSON.parse(await file.text()), configurationUsed, definitionInput.value.trim());
    if (ticket !== reading) return;
    receipt = candidate;
    announce('Đã đọc biên nhận.');
  } catch (error) {
    if (ticket !== reading) return;
    receiptInput.value = '';
    showError('receipt-error', error instanceof SyntaxError ? 'Tệp JSON chưa hợp lệ. Hãy xuất lại biên nhận.' : error.message);
    announce('');
  }
  renderResults();
});
select('#clear').addEventListener('click', () => { removeResult(); renderResults(); receiptInput.focus(); announce('Đã xóa kết quả đang xem.'); });
go(1, false);

