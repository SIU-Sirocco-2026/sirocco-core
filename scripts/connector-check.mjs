// SPDX-License-Identifier: Apache-2.0
import { checkIntegration, IntegrationCheckError, IntegrationReadinessError } from "../dist/integration-manifest.js";
import { CoreConnectorError } from "../dist/connector-client.js";
import { scopedConnectorContract, SCOPED_CONNECTOR_SCOPES } from "../dist/connector-contract.js";

const hints = new Map(Object.entries({
  CHECK_USAGE: "Chạy node scripts/connector-check.mjs manifest.json [--live|--plan].",
  CHECK_ENV_MISSING: "Đặt các biến môi trường được liệt kê trong terminal backend rồi chạy lại.",
  MANIFEST_INVALID_JSON: "Sửa cú pháp tệp manifest JSON rồi chạy lại.",
  MANIFEST_INVALID: "Sửa các trường manifest được liệt kê theo hướng dẫn tích hợp.",
  MANIFEST_TOO_LARGE: "Dùng manifest tối đa 16 KiB.",
  ENOENT: "Kiểm đường dẫn tới tệp manifest.",
  EACCES: "Kiểm quyền đọc các tệp trong gói tích hợp.",
  WORKFLOW_FILE_MISSING: "Chép tệp BPMN vào gói và sửa đường dẫn workflow tương đối trong manifest.",
  WORKFLOW_PATH_OUTSIDE_PACKAGE: "Đặt tệp BPMN trong chính gói tích hợp.",
  WORKFLOW_TOO_LARGE: "Dùng BPMN tối đa 200 KB.",
  UNSUPPORTED_WORKFLOW: "Sửa BPMN theo tập phần tử được connector hỗ trợ.",
  CONNECTOR_URL_INVALID: "Đặt CORE_API_URL là URL gateway kết thúc bằng /api/core/connector, không kèm query, fragment hoặc thông tin đăng nhập.",
  CONNECTOR_HTTPS_REQUIRED: "Dùng HTTPS khi kết nối ngoài loopback.",
  CONNECTOR_TOKEN_FORMAT_INVALID: "Lấy credential server mới có 32–512 ký tự và không có khoảng trắng hoặc ký tự điều khiển.",
  CONNECTOR_UNAVAILABLE: "Kiểm Core đã chạy, DNS, địa chỉ gateway và kết nối từ backend.",
  CONNECTOR_TIMEOUT: "Kiểm độ trễ gateway và trạng thái dịch vụ Core rồi chạy lại.",
  CONNECTOR_RESPONSE_INVALID: "Kiểm URL có trỏ đúng gateway Core và proxy có trả JSON hay không.",
  CONNECTOR_CLIENT_MISMATCH: "Dùng credential được cấp cho đúng mã ứng dụng trong manifest.",
  CONNECTOR_CONTRACT_INCOMPATIBLE: "Kiểm gateway hỗ trợ hợp đồng 2.0 và Core thử chạy ở chế độ scoped.",
  CONNECTOR_CAPABILITY_MISSING: "Đối chiếu scope được cấp với các capability còn thiếu. Chỉ cấp quyền ứng dụng cần.",
  CONNECTOR_SERVICE_UNAVAILABLE: "Kiểm dịch vụ được nêu trong service và chạy lại phép kiểm.",
}));
function httpHint(status) {
  if (status === 401) return "Kiểm credential đúng môi trường và chưa bị thu hồi.";
  if (status === 403) return "Kiểm scope được cấp và xác nhận thao tác thuộc ứng dụng này.";
  if (status === 404) return "Kiểm đường dẫn gateway và chế độ scoped của môi trường Core.";
  if (status === 406) return hints.get("CONNECTOR_CONTRACT_INCOMPATIBLE");
  if (status === 429) return "Gateway đang giới hạn tốc độ. Chờ rồi chạy lại phép kiểm.";
  if (status >= 500) return "Kiểm trạng thái gateway và các dịch vụ Core rồi chạy lại.";
}
const [path, mode, ...extra] = process.argv.slice(2);
const missingEnvironment = mode === "--live"
  ? ["CORE_API_URL", "CORE_CONNECTOR_TOKEN"].filter(name => !process.env[name]?.trim()) : [];
try {
  if (!path || extra.length || (mode && !["--live", "--plan"].includes(mode)))
    throw new IntegrationCheckError("CHECK_USAGE");
  if (missingEnvironment.length) throw new IntegrationCheckError("CHECK_ENV_MISSING");
  const report = await checkIntegration(path, mode === "--live" ? {
    url: process.env.CORE_API_URL, token: process.env.CORE_CONNECTOR_TOKEN,
  } : undefined);
  const runtimeScopes = report.manifest.requiredScopes;
  const deploymentScopes = report.workflow && !runtimeScopes.includes("workflow.deploy")
    ? [...runtimeScopes, "workflow.deploy"] : runtimeScopes;
  const plan = mode === "--plan" ? {
    schema: "sirocco.integration-plan@1",
    clientId: report.manifest.id,
    version: report.manifest.version,
    manifestSha256: report.manifestSha256,
    workflow: report.workflow,
    requiredServices: report.requiredServices,
    scopes: { duringSetup: deploymentScopes, atRuntime: runtimeScopes },
    steps: report.workflow
      ? ["approve-client-scopes", "verify-connector", "deploy-and-store-definition-id", "restrict-to-runtime-scopes"]
      : ["approve-client-scopes", "verify-connector"],
  } : undefined;
  console.log(JSON.stringify({ ...report, plan }, null, 2));
} catch (error) {
  const issues = Array.isArray(error.issues) ? error.issues : undefined;
  const httpStatus = error instanceof CoreConnectorError ? error.status : undefined;
  const service = error instanceof IntegrationReadinessError ? error.service : undefined;
  const serviceUnavailable = service && httpStatus === 503 && error.code === "CONNECTOR_SERVICE_UNAVAILABLE";
  const code = issues ? "MANIFEST_INVALID" : httpStatus && !serviceUnavailable ? `CONNECTOR_HTTP_${httpStatus}` :
    hints.has(error.code) ? error.code : "INTEGRATION_CHECK_FAILED";
  const fields = issues?.map(issue => ({ path: issue.path.join("."), code: issue.code }));
  const missingCapabilities = error instanceof CoreConnectorError && error.missingCapabilities.length
    ? error.missingCapabilities : undefined;
  const suggestedScopes = missingCapabilities && SCOPED_CONNECTOR_SCOPES.filter(scope =>
    scopedConnectorContract([scope]).capabilities.some(capability =>
      capability !== "operations.journal" && missingCapabilities.includes(capability)));
  console.error(JSON.stringify({ status: "failed", code, httpStatus, service, fields, missingCapabilities, suggestedScopes,
    ...(code === "CHECK_ENV_MISSING" ? { missingEnvironment } : {}),
    message: hints.get(code) ?? httpHint(httpStatus) ?? "Kiểm tệp BPMN theo hợp đồng hoặc xem tình trạng các dịch vụ Core." }));
  process.exitCode = 1;
}
