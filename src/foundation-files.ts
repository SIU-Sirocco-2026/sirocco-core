// SPDX-License-Identifier: Apache-2.0
// See LICENSE and NOTICE in the repository root.
import { randomUUID } from "node:crypto";
import { raw, Router } from "express";
import type pg from "pg";
import { z } from "zod";
import { HttpError } from "./errors.js";
import { scanQuarantinedObject, validateScanReceipt } from "./scan-object.js";
import type { VirusScanner } from "./scanner.js";
import {
  checksum,
  identifyFile,
  MAX_FILE_SIZE,
  type EvidenceStore,
  type VerifiedScanReceipt,
} from "./storage.js";

type FileRow = {
  id: string;
  object_key: string;
  filename: string;
  mime: string;
  size: number;
  checksum: string;
  scan_status: string;
  scan_version: string | null;
  receipt_required: boolean;
  scan_receipt: VerifiedScanReceipt | null;
};
const uuid = z.uuid();

async function visibleTask(
  db: pg.Pool | pg.PoolClient,
  id: string,
  actor: string,
  lock = false,
) {
  if (!uuid.safeParse(id).success)
    throw new HttpError(400, "INVALID_ID", "Mã tác vụ không hợp lệ.");
  const result = await db.query<{ status: string }>(
    `SELECT t.status FROM foundation_runs t
      JOIN memberships m ON m.subject_id=$2 AND m.enabled
      WHERE t.id=$1 AND (t.requested_by=$2 OR t.assignee=$2)
      ${lock ? "FOR UPDATE OF t FOR SHARE OF m" : ""}`,
    [id, actor],
  );
  if (!result.rows[0])
    throw new HttpError(404, "NOT_FOUND", "Không tìm thấy tác vụ.");
  return result.rows[0];
}

function view(file: FileRow) {
  return {
    id: file.id,
    filename: file.filename,
    mime: file.mime,
    size: file.size,
    checksum: file.checksum,
    scanStatus: file.scan_status,
    scanVersion: file.scan_version,
    verificationId: file.scan_receipt?.id ?? null,
  };
}

export function foundationFilesRouter(
  pool: pg.Pool,
  store: EvidenceStore,
): Router {
  const router = Router();
  async function readFile(task: string, id: string, actor: string) {
    await visibleTask(pool, task, actor);
    if (!uuid.safeParse(id).success)
      throw new HttpError(400, "INVALID_ID", "Mã tệp không hợp lệ.");
    const file = (
      await pool.query<FileRow>(
        "SELECT * FROM foundation_files WHERE task_id=$1 AND id=$2",
        [task, id],
      )
    ).rows[0];
    if (!file) throw new HttpError(404, "NOT_FOUND", "Không tìm thấy tệp.");
    return file;
  }

  router.post(
    "/tasks/:taskId/files",
    raw({ type: "application/octet-stream", limit: MAX_FILE_SIZE }),
    async (req, res) => {
      const task = req.params.taskId;
      const actor = res.locals.principal.id as string;
      const key = uuid.safeParse(req.header("Idempotency-Key"));
      if (!key.success || !Buffer.isBuffer(req.body))
        throw new HttpError(
          400,
          "INVALID_UPLOAD",
          "Cần nội dung nhị phân và Idempotency-Key UUID.",
        );
      let filename: string, mime: string;
      try {
        filename = decodeURIComponent(req.header("X-File-Name") || "");
        mime = identifyFile(req.body, filename);
      } catch {
        throw new HttpError(
          400,
          "INVALID_FILE",
          "Tên hoặc định dạng tệp không hợp lệ.",
        );
      }
      const digest = checksum(req.body);
      const db = await pool.connect();
      try {
        await db.query("BEGIN");
        const run = await visibleTask(db, task, actor, true);
        const previous = (
          await db.query<FileRow>(
            "SELECT * FROM foundation_files WHERE task_id=$1 AND uploaded_by=$2 AND idempotency_key=$3",
            [task, actor, key.data],
          )
        ).rows[0];
        if (previous) {
          if (previous.checksum !== digest || previous.filename !== filename)
            throw new HttpError(
              409,
              "IDEMPOTENCY_CONFLICT",
              "Khóa đã được dùng với tệp khác.",
            );
          await db.query("COMMIT");
          res.json({ item: view(previous) });
          return;
        }
        if (run.status !== "waiting")
          throw new HttpError(
            409,
            "TASK_NOT_OPEN",
            "Tác vụ không còn mở để nhận tệp.",
          );
        const objectKey = `foundation/${task}/${actor}/${key.data}/${digest}`;
        await store.put(objectKey, req.body);
        const file = (
          await db.query<FileRow>(
            `INSERT INTO foundation_files(id,task_id,uploaded_by,idempotency_key,filename,mime,size,checksum,object_key,receipt_required)
              VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
            [
              randomUUID(),
              task,
              actor,
              key.data,
              filename,
              mime,
              req.body.length,
              digest,
              objectKey,
              store.supportsScanReceipts === true,
            ],
          )
        ).rows[0]!;
        await db.query(
          "INSERT INTO audit_events(resource_id,actor_id,action) VALUES($1,$2,$3)",
          [task, actor, `file_uploaded:${file.id}`],
        );
        await db.query("COMMIT");
        res.status(201).json({ item: view(file) });
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      } finally {
        db.release();
      }
    },
  );
  router.get("/tasks/:taskId/files/:id", async (req, res) => {
    const file = await readFile(
      req.params.taskId,
      req.params.id,
      res.locals.principal.id,
    );
    res.json({ item: view(file) });
  });
  router.get("/tasks/:taskId/files/:id/download", async (req, res) => {
    const actor = res.locals.principal.id as string;
    const file = await readFile(req.params.taskId, req.params.id, actor);
    if (file.scan_status !== "clean")
      throw new HttpError(
        409,
        "FILE_NOT_CLEAN",
        "Tệp chưa được xác nhận sạch.",
      );
    if (file.receipt_required)
      validateScanReceipt(
        file.scan_receipt,
        file,
        store.supportsScanReceipts ? store.clientId : undefined,
      );
    const data = await store.get(file.object_key, true);
    if (checksum(data) !== file.checksum || data.length !== file.size)
      throw new HttpError(409, "FILE_INTEGRITY", "Tệp không khớp checksum.");
    await visibleTask(pool, req.params.taskId, actor);
    await pool.query(
      "INSERT INTO audit_events(resource_id,actor_id,action) VALUES($1,$2,$3)",
      [req.params.taskId, actor, `file_downloaded:${file.id}`],
    );
    res
      .set({
        "Content-Type": file.mime,
        "Content-Disposition": `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
        "Content-Security-Policy": "sandbox",
        "Content-Length": String(data.length),
      })
      .send(data);
  });
  return router;
}

export async function scanNextFoundationFile(
  pool: pg.Pool,
  store: EvidenceStore,
  scanner: VirusScanner,
) {
  const db = await pool.connect();
  let file: FileRow | undefined;
  try {
    await db.query("BEGIN");
    file = (
      await db.query<FileRow>(`SELECT * FROM foundation_files
        WHERE scan_status IN ('pending','error') AND next_attempt_at<=now()
        ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED`)
    ).rows[0];
    if (file) {
      const { status, version, receipt } = await scanQuarantinedObject(
        file,
        store,
        scanner,
      );
      await db.query(
        "UPDATE foundation_files SET scan_status=$2,scan_version=$3,scan_receipt=$4,attempts=attempts+1 WHERE id=$1",
        [file.id, status, version, receipt ?? null],
      );
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    if (!file) throw error;
    await db.query(
      `UPDATE foundation_files SET scan_status='error', attempts=attempts+1,
        next_attempt_at=now()+make_interval(secs=>LEAST(60,POWER(2,LEAST(attempts+1,6))::int))
        WHERE id=$1 AND scan_status IN ('pending','error')`,
      [file.id],
    );
  } finally {
    db.release();
  }
}
