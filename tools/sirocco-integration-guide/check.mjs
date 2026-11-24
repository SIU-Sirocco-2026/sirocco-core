// SPDX-License-Identifier: Apache-2.0
import { createHash, randomUUID } from 'node:crypto';
import { link, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { checkIntegration, IntegrationReadinessError } from '../../src/integration-manifest.js';
import { CoreConnectorClient, CoreConnectorError } from '../../src/connector-client.js';
import { scopedConnectorContract } from '../../src/connector-contract.js';
import { checkNames, messages, profiles, receiptSchema, sampleFile, setup } from './connection.mjs';

const definitionPath = '.sirocco-definition.json';
const runPath = '.sirocco-run.json';
const json = value => JSON.stringify(value, null, 2) + '\n';
const readJson = async name => JSON.parse(await readFile(name, 'utf8'));
const id = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,199}$/.test(value);
const token = process.env.CORE_CONNECTOR_TOKEN;
const [action = 'check', consent, ...extra] = process.argv.slice(2);
class CheckFailure extends Error {
  constructor(code) { super(code); this.publicCode = code; }
}

async function writeJson(path, value) {
  const temp = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, json(value), { flag: 'wx', mode: 0o600 });
    await rename(temp, path);
  } finally {
    await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
  }
}

async function optional(path) {
  try { return await readJson(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function revision(gateway) {
  try {
    const response = await fetch(new URL('/api/config', gateway), {
      redirect: 'error', signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return null;
    const config = await response.json();
    return typeof config.sourceRevision === 'string' && /^[a-f0-9]{40}$/.test(config.sourceRevision)
      ? config.sourceRevision : null;
  } catch { return null; }
}

function errorCode(error) {
  if (error instanceof CheckFailure) return error.publicCode;
  if (error.code === 'CONNECTOR_CLIENT_MISMATCH') return 'WRONG_CLIENT';
  if (error.code === 'CONNECTOR_CAPABILITY_MISSING' || error.status === 403) return 'MISSING_SCOPE';
  if (error.status === 401) return 'AUTH_REQUIRED';
  if (error.status === 429) return 'RATE_LIMIT';
  if (error instanceof IntegrationReadinessError && error.status === 503) return 'SERVICE_UNAVAILABLE';
  if (['CONNECTOR_UNAVAILABLE', 'CONNECTOR_TIMEOUT'].includes(error.code) || error.status >= 500) return 'NETWORK';
  if (['CONNECTOR_CONTRACT_INCOMPATIBLE', 'CONNECTOR_RESPONSE_INVALID'].includes(error.code)
      || [404, 406].includes(error.status)) return 'CORE_VERSION';
  if (error instanceof CoreConnectorError) return 'CORE_REJECTED';
  return 'PACKAGE_INVALID';
}

function failure(error, profile) {
  const code = errorCode(error);
  const missing = error instanceof CoreConnectorError ? error.missingCapabilities : [];
  const missingScopes = profile.scopes.filter(scope => scopedConnectorContract([scope]).capabilities
    .some(capability => capability !== 'operations.journal' && missing.includes(capability)));
  return {
    status: 'failed', code, checks: [], unchecked: [...profile.services],
    ...(missingScopes.length ? { missingScopes } : {}),
    ...(profile.services.includes(error.service) ? { service: error.service } : {}),
    ...(Number.isFinite(error.retryAfterMs) ? { retryAfterSeconds: Math.ceil(error.retryAfterMs / 1000) } : {}),
  };
}

async function inspect(config) {
  const profile = profiles[config.profile];
  try {
    const offline = await checkIntegration('manifest.json');
    if (offline.manifest.id !== config.id || profile.scopes.length !== offline.manifest.requiredScopes.length
      || !profile.scopes.every(scope => offline.manifest.requiredScopes.includes(scope))
      || offline.manifest.workflow !== (config.profile === 'workflow' ? sampleFile : undefined)
      || (process.env.CORE_API_URL && setup(config.id, process.env.CORE_API_URL, config.profile).gateway !== config.gateway)
      || (process.env.CORE_CLIENT_ID && process.env.CORE_CLIENT_ID !== config.id)) {
      throw new CheckFailure('PACKAGE_INVALID');
    }
    if (!token?.trim()) throw new CheckFailure('SETUP_REQUIRED');
    const report = await checkIntegration('manifest.json', { url: config.gateway, token });
    const checks = report.checks.filter(name => checkNames.includes(name));
    const unchecked = profile.services.filter(service => !checks.includes(service + '-ready'));
    return unchecked.length ? { status: 'partial', code: 'NOT_READY', checks, unchecked }
      : { status: 'passed', checks, unchecked };
  } catch (error) { return failure(error, profile); }
}

async function deploy(client, config) {
  const xml = await readFile(sampleFile, 'utf8');
  const hash = createHash('sha256').update(xml).digest('hex');
  const deployed = await client.request('/deployments', { name: 'report-check-' + hash.slice(0, 24), xml },
    { 'X-Core-Operation-Id': hash + '_deploy' });
  if (!id(deployed.id)) throw new CheckFailure('SAMPLE_FAILED');
  await writeJson(definitionPath, { id: config.id, gateway: config.gateway, definitionId: deployed.id });
  console.log('Đã lưu BPMN: ' + deployed.id + '. Nhờ người vận hành giảm quyền triển khai trước khi chạy mẫu.');
}

async function sample(client, config) {
  const pinned = await optional(definitionPath);
  if (!id(pinned?.definitionId) || pinned.id !== config.id || pinned.gateway !== config.gateway) {
    throw new CheckFailure('DEPLOY_REQUIRED');
  }
  const contract = await client.request('/contract');
  if (contract.capabilities.includes('workflow.deploy.supported-bpmn')) throw new CheckFailure('RESTRICT_REQUIRED');
  const binding = { id: config.id, gateway: config.gateway, definitionId: pinned.definitionId };
  let run = await optional(runPath);
  if (!run) {
    run = { ...binding, reference: 'report-' + randomUUID().replaceAll('-', '') };
    const temp = runPath + '.' + randomUUID() + '.tmp';
    try {
      await writeFile(temp, json(run), { flag: 'wx', mode: 0o600 });
      try { await link(temp, runPath); }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        run = await readJson(runPath);
      }
    } finally {
      await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; });
    }
  }
  if (!Object.entries(binding).every(([key, value]) => run[key] === value)
    || typeof run.reference !== 'string' || !/^report-[a-f0-9]{32}$/.test(run.reference)) {
    throw new CheckFailure('PACKAGE_INVALID');
  }

  const workflow = async (operation, data, operationId) =>
    (await client.request('/workflow', { operation, ...data },
      operationId ? { 'X-Core-Operation-Id': operationId } : {})).data;
  const process = await workflow('processes.start', {
    definitionId: binding.definitionId, businessKey: run.reference, variables: { reviewer: 'internal-review' },
  }, run.reference + '-start');
  if (!id(process?.id)) throw new CheckFailure('SAMPLE_FAILED');
  const processId = process.id;
  const operationId = run.reference + '-complete';
  let journal;
  try { journal = await client.request('/operations/' + operationId); }
  catch (error) { if (error.status !== 404) throw error; }
  let taskId = journal?.resource?.taskId;
  if (journal?.state !== 'applied') {
    if (!taskId) {
      const { data: tasks } = await workflow('tasks.list', { processId });
      if (!Array.isArray(tasks) || tasks.length !== 1 || tasks[0].assignee !== 'internal-review') {
        throw new CheckFailure('SAMPLE_FAILED');
      }
      taskId = tasks[0].id;
    }
    if (!id(taskId)) throw new CheckFailure('SAMPLE_FAILED');
    await workflow('tasks.complete', { taskId, variables: { reportChecked: true } }, operationId);
    journal = await client.request('/operations/' + operationId);
  }
  const { data: history } = await workflow('tasks.ended', { taskId, processId });
  if (!id(taskId) || journal?.state !== 'applied' || journal.resource.processId !== processId
    || journal.resource.taskId !== taskId || !Array.isArray(history) || history.length !== 1
    || history[0].id !== taskId || !history[0].endTime || history[0].deleteReason) {
    throw new CheckFailure('SAMPLE_FAILED');
  }
  return { status: 'passed', definitionId: binding.definitionId, processId, taskId, operationId, journal: 'applied' };
}

async function main() {
  const selected = await readJson('connection.json');
  const config = setup(selected.id, selected.gateway, selected.profile);
  const checking = action === 'check' && !consent && !extra.length;
  const sandbox = config.profile === 'workflow' && ['deploy', 'sample'].includes(action)
    && consent === '--sandbox' && !extra.length;
  if (!checking && !sandbox) {
    console.error('Dùng check.cjs để kiểm, hoặc deploy --sandbox / sample --sandbox với gói Workflow.');
    return 1;
  }
  const connection = await inspect(config);
  const receipt = { schema: receiptSchema, ...config, checkedAt: new Date().toISOString(),
    revision: connection.checks.includes('contract') ? await revision(config.gateway) : null, connection };
  if (sandbox && connection.status === 'passed') {
    const client = new CoreConnectorClient(config.gateway, token, {
      contractVersion: '2.0', expectedClientId: config.id,
      requiredCapabilities: scopedConnectorContract(profiles[config.profile].scopes).capabilities,
    });
    try {
      if (action === 'deploy') await deploy(client, config);
      else receipt.workflow = await sample(client, config);
    } catch (error) {
      receipt.workflow = { status: 'failed', code: error instanceof CheckFailure ? error.publicCode : errorCode(error) };
    }
  }
  await writeJson('receipt.json', receipt);
  console.log(connection.status === 'passed' ? 'Kết nối đạt · ' + config.id
    : messages[connection.code].join(' '));
  if (connection.missingScopes?.length) console.log('Quyền còn thiếu: ' + connection.missingScopes.join(', '));
  if (receipt.workflow?.status === 'passed') console.log('Tác vụ hoàn tất · ' + receipt.workflow.taskId);
  if (receipt.workflow?.status === 'failed') console.error(messages[receipt.workflow.code].join(' '));
  console.log('Đã lưu receipt.json.');
  return connection.status !== 'passed' || receipt.workflow?.status === 'failed' ? 1 : 0;
}

main().then(status => { process.exitCode = status; }).catch(() => {
  console.error('Không đọc được cấu hình gói hoặc không ghi được biên nhận. Kiểm thư mục hiện tại và quyền ghi.');
  process.exitCode = 1;
});
