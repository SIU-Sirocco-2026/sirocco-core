// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { timingSafeEqual } from "node:crypto";
import { raw, Router } from "express";
import { z } from "zod";
import { HttpError } from "./errors.js";
import {
  connectorContract,
  requireConnectorVersion,
} from "./connector-contract.js";
import { taskAssignmentSchema, type Flowable } from "./workflow.js";
import type { ObjectStore } from "./storage.js";
import { checksum, MAX_FILE_SIZE } from "./storage.js";
import type { VirusScanner } from "./scanner.js";

// Server-to-server credential. User-facing authorization stays in the caller's API.
// This deployment connects one trusted application, with a separate object prefix.
export function coreConnectorRouter(
  workflow: Flowable,
  store: ObjectStore,
  scanner: VirusScanner,
  secret: string,
  available?: () => boolean,
): Router {
  const router = Router();
  const expected = Buffer.from(secret);
  router.use((req, _res, next) => {
    const authorization = req.header("Authorization") || "";
    const presented = Buffer.from(authorization.slice(7));
    if (
      !authorization.startsWith("Bearer ") ||
      expected.length < 32 ||
      presented.length !== expected.length ||
      !timingSafeEqual(presented, expected)
    )
      return next(
        new HttpError(
          401,
          "INVALID_CONNECTOR",
          "Connector credential required.",
        ),
      );
    next();
  });
  router.use((req, _res, next) => {
    requireConnectorVersion(req.header("X-Core-Contract-Version"));
    next();
  });
  router.use((_req, _res, next) => {
    if (available && !available())
      return next(
        new HttpError(503, "CORE_INITIALIZING", "Core connector is not ready."),
      );
    next();
  });
  router.get("/contract", (_req, res) => {
    res.set("Cache-Control", "no-store").json(connectorContract());
  });
  router.get("/ready", async (_req, res) => {
    await Promise.all([workflow.ready(), store.ready(), scanner.version()]);
    res.json({ status: "ready" });
  });
  router.post("/deployments", async (req, res) => {
    const input = z
      .object({
        xml: z.string().min(1).max(200000),
        name: z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/),
      })
      .strict()
      .parse(req.body);
    if (
      /<!DOCTYPE|<!ENTITY|<(?:[a-zA-Z0-9_-]+:)?(?:script|serviceTask)\b|executionListener|taskListener|flowable:class|flowable:delegateExpression/i.test(
        input.xml,
      )
    )
      throw new HttpError(
        400,
        "UNSUPPORTED_WORKFLOW",
        "Executable extensions are outside the connector contract.",
      );
    const id = await workflow.deployXml(input.xml, input.name);
    res.json({ id });
  });
  router.post("/workflow/assignment", async (req, res) => {
    const input = taskAssignmentSchema.parse(req.body);
    const task = await workflow.changeTaskAssignment(input);
    res.json({ task });
  });
  router.post("/workflow", async (req, res) => {
    const { path, method, body } = z
      .object({
        path: z.string().max(2000),
        method: z.enum(["GET", "POST"]).default("GET"),
        body: z.record(z.string(), z.unknown()).optional(),
      })
      .strict()
      .parse(req.body);
    const target = new URL(path, "http://workflow.invalid/");
    const allowedRead =
      /^(management\/engine|repository\/(deployments|process-definitions)(\/[^/]+)?|runtime\/tasks(\/[^/]+\/identitylinks)?|history\/(historic-process-instances|historic-task-instances))$/;
    const allowedWrite = /^(runtime\/process-instances|runtime\/tasks\/[^/]+)$/;
    if (
      target.origin !== "http://workflow.invalid" ||
      path.startsWith("/") ||
      path.includes("..") ||
      /%2f|%5c/i.test(path) ||
      !(method === "GET" ? allowedRead : allowedWrite).test(
        target.pathname.slice(1),
      )
    )
      throw new HttpError(
        400,
        "UNSUPPORTED_OPERATION",
        "Workflow operation outside the connector contract.",
      );
    const data = await workflow.request(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    res.json({ data: data ?? null });
  });
  const binary = raw({
    type: "application/octet-stream",
    limit: MAX_FILE_SIZE,
  });
  function objectKey(header: string | undefined) {
    const key = z.string().min(1).max(600).parse(header);
    if (
      !/^[a-zA-Z0-9_./-]+$/.test(key) ||
      key.split("/").some((p) => !p || p === "." || p === "..")
    )
      throw new HttpError(
        400,
        "INVALID_OBJECT_KEY",
        "Object key outside the connector contract.",
      );
    return `connector/schoolops/${key}`;
  }
  router.post("/objects", binary, async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      throw new HttpError(400, "INVALID_FILE", "Binary content required.");
    const key = objectKey(req.header("X-Core-Object"));
    await store.put(key, req.body);
    res.json({ checksum: checksum(req.body), size: req.body.length });
  });
  router.get("/objects", async (req, res) => {
    const key = objectKey(req.header("X-Core-Object"));
    const clean = req.header("X-Core-Clean") === "true";
    const data = await store.get(key, clean);
    res.type("application/octet-stream").send(data);
  });
  router.post("/objects/promote", binary, async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      throw new HttpError(400, "INVALID_FILE", "Binary content required.");
    const key = objectKey(req.header("X-Core-Object"));
    const quarantined = await store.get(key);
    if (checksum(quarantined) !== checksum(req.body))
      throw new HttpError(
        409,
        "FILE_INTEGRITY",
        "Quarantined content differs.",
      );
    const result = await scanner.scan(quarantined);
    if (!result.clean)
      throw new HttpError(
        409,
        "FILE_NOT_CLEAN",
        "Scanner rejected this content.",
      );
    await store.promote(key, quarantined);
    res.json({ checksum: checksum(quarantined), scanVersion: result.version });
  });
  router.post("/scan", binary, async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length)
      throw new HttpError(400, "INVALID_FILE", "Binary content required.");
    res.json(await scanner.scan(req.body));
  });
  router.get("/scan/version", async (_req, res) => {
    res.json({ version: await scanner.version() });
  });
  return router;
}
