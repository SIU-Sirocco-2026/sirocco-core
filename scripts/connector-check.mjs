// SPDX-License-Identifier: Apache-2.0
import { checkIntegration } from "../dist/integration-manifest.js";
const [path, mode, ...extra] = process.argv.slice(2);
try {
  if (!path || extra.length || (mode && mode !== "--live"))
    throw new Error("Cách dùng: node scripts/connector-check.mjs manifest.json [--live]");
  if (mode && (!process.env.CORE_API_URL || !process.env.CORE_CONNECTOR_TOKEN))
    throw new Error("--live cần CORE_API_URL và CORE_CONNECTOR_TOKEN trong môi trường server.");
  const report = await checkIntegration(path, mode ? {
    url: process.env.CORE_API_URL, token: process.env.CORE_CONNECTOR_TOKEN,
  } : undefined);
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  // Không in dữ liệu input hoặc nội dung trả về có thể chứa secret.
  console.error(JSON.stringify({ status: "failed", code: error.code || "INTEGRATION_CHECK_FAILED",
    ...(Array.isArray(error.issues) ? { fields: error.issues.map(issue => ({ path: issue.path.join("."), code: issue.code })) } : {}),
    message: "Kiểm tra schema/BPMN, URL, client ID, version, scope và dịch vụ; không có thao tác ghi được gửi." }));
  process.exitCode = 1;
}
