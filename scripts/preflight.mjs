// SPDX-License-Identifier: Apache-2.0
import { createServer } from "node:net";
import { realpath } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compose, docker, root } from "./ops-lib.mjs";

export async function assertPortAvailable(port, host = "127.0.0.1") {
  const server = createServer();
  await new Promise((accept, reject) => {
    server.once("error", () => reject(new Error(
      `Cổng ${host}:${port} đang được dùng hoặc không thể mở. Chọn cổng khác trong cấu hình môi trường.`,
    )));
    server.listen(port, host, accept);
  });
  await new Promise((accept, reject) => server.close(error => error ? reject(error) : accept()));
}

export function bindingsOverlap(left, right) {
  left = { ...left, host: left.host || "0.0.0.0" };
  right = { ...right, host: right.host || "0.0.0.0" };
  return left.port === right.port &&
    (left.host === right.host || ["0.0.0.0", "::"].includes(left.host) || ["0.0.0.0", "::"].includes(right.host));
}

export async function preflight(env = process.env) {
  const inspectDocker = args => docker(args, { env });
  const info = JSON.parse(inspectDocker(["info", "--format", "{{json .}}"]));
  const config = JSON.parse(compose(["config", "--format", "json"], { env }));
  const project = config.name;
  const existing = inspectDocker(["ps", "-a", "--filter", `label=com.docker.compose.project=${project}`, "--format", "{{.ID}}"])
    .trim().split(/\r?\n/).filter(Boolean);
  const bindings = new Set();
  const volumes = [];
  const sharedVolumes = [];
  const sharedNetworks = [];
  const expectedRoot = await realpath(root);
  for (const network of Object.values(config.networks ?? {})) {
    if (network.external) {
      sharedNetworks.push(network.name);
      continue;
    }
    if (!network.name) continue;
    const names = inspectDocker(["network", "ls", "--format", "{{.Name}}"]).trim();
    if (!names.split(/\r?\n/).includes(network.name)) continue;
    const [existingNetwork] = JSON.parse(inspectDocker(["network", "inspect", network.name]));
    if (existingNetwork.Labels?.["com.docker.compose.project"] !== project)
      throw new Error(`Mạng ${network.name} thuộc môi trường khác. Đặt SIROCCO_CORE_NETWORK riêng trước khi chạy.`);
  }
  for (const volume of Object.values(config.volumes ?? {})) {
    if (!volume.name) continue;
    const names = inspectDocker(["volume", "ls", "--format", "{{.Name}}"]).trim();
    if (!names.split(/\r?\n/).includes(volume.name)) continue;
    const [existingVolume] = JSON.parse(inspectDocker(["volume", "inspect", volume.name]));
    if (!volume.external && existingVolume.Labels?.["com.docker.compose.project"] !== project)
      throw new Error(`Volume ${volume.name} thuộc môi trường khác. Chọn tên project hoặc volume riêng.`);
    if (volume.external) sharedVolumes.push(volume.name);
    else volumes.push(volume.name);
  }
  for (const id of existing) {
    const [container] = JSON.parse(inspectDocker(["inspect", id]));
    const labels = container.Config?.Labels ?? {};
    const directory = labels["com.docker.compose.project.working_dir"];
    if (!directory || await realpath(directory).catch(() => null) !== expectedRoot)
      throw new Error(`Tên môi trường ${project} thuộc checkout khác. Đặt COMPOSE_PROJECT_NAME riêng trước khi chạy.`);
    if (container.State?.Running) {
      for (const values of Object.values(container.NetworkSettings?.Ports ?? {}))
        for (const binding of values ?? []) bindings.add(`${binding.HostIp}:${binding.HostPort}`);
    }
  }
  const ports = [];
  const checkedBindings = [];
  for (const service of Object.values(config.services ?? {})) {
    for (const binding of service.ports ?? []) {
      if (binding.protocol && binding.protocol !== "tcp") continue;
      const host = binding.host_ip ?? "0.0.0.0";
      const port = Number(binding.published);
      if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Cổng public không hợp lệ.");
      const key = `${host}:${port}`;
      const currentBinding = { host, port };
      if (checkedBindings.some(previous => bindingsOverlap(previous, currentBinding)))
        throw new Error(`Cổng ${key} xung đột với một khai báo khác.`);
      checkedBindings.push(currentBinding);
      ports.push(key);
      const owned = [...bindings].some(value => {
        const colon = value.lastIndexOf(":");
        return bindingsOverlap({ host: value.slice(0, colon), port: Number(value.slice(colon + 1)) }, currentBinding);
      });
      if (!owned) await assertPortAvailable(port, host);
    }
  }
  return { project, engine: info.ServerVersion, compose: inspectDocker(["compose", "version", "--short"]).trim(),
    memoryBytes: info.MemTotal, cpus: info.NCPU, ports, existingContainers: existing.length,
    reusedVolumes: volumes, sharedExternalVolumes: sharedVolumes, sharedExternalNetworks: sharedNetworks,
    notices: volumes.length && !existing.length ?
      ["Có volume cũ và không có container để xác minh checkout. Chọn project mới nếu cần môi trường trống; giữ project này để tiếp tục dữ liệu hoặc phục hồi."] : [] };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url)
  preflight().then(result => console.log(JSON.stringify(result, null, 2))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
