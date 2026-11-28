# Core connector contracts

Core has two explicit deployment modes at the same connector URL. Authentication always precedes version and scope checks. User roles, case visibility and approval policy belong to the calling application. Actor information supplied by a caller is not independent end-user authentication by Core.

Connector v2 cung cấp [dịch vụ bản ghi có schema và lịch sử phiên bản](STRUCTURED-RECORDS.md) cho client có phạm vi `records.*`.

| Mode | Version | Credential and resources | Client |
| --- | --- | --- | --- |
| legacy (default) | 1.0 | One trusted server token, legacy object prefix and bounded engine proxy | Frozen v1 driver, including existing deployments |
| scoped | 2.0 | Database registry, distinct server credential and explicit scopes per client; definitions, processes, tasks, history and files owned by client | Typed v2 operations; no raw path proxy |

Set CORE_CONNECTOR_MODE=scoped at Core startup to enable v2. In this mode CORE_CONNECTOR_TOKEN does not mount a legacy bypass. Version header X-Core-Contract-Version must equal 2.0 on every request, including discovery. In legacy mode it is optional and, when present, must equal 1.0. Unknown versions return 406 before effects. No implicit upgrade, fallback or ownership adoption occurs. Startup refuses legacy mode once a client registry has been provisioned, and the legacy router remains unavailable until that check passes. Keep an existing v1 pair in legacy mode until its explicit migration and recovery gate passes.

GET /api/core/connector/contract requires the server credential, returns no-store and advertises the real version, isolation, capabilities and limits. V2 capabilities reflect granted client scopes. The shared connector-client SDK negotiates once per connection before its first operation; concurrent operations share discovery, failed discovery can be retried, and missing capability or incompatible version blocks mutation. Every subsequent request still carries its version and credential; the server checks revocation on every request and again after waiting for a resource lock.

## Provisioning and scope

Quy trình dành cho ứng dụng mới: [kết nối một ứng dụng](CONNECT-AN-APPLICATION.md). Lệnh operator `restrict <id> <comma-scopes>` chỉ giảm quyền, giữ nguyên credential và không bật lại client đã bị thu hồi. SDK hỗ trợ `expectedClientId` trong v2 để chặn cấu hình dùng nhầm token của app khác trước khi gửi thao tác ghi.

After scoped Core migrations complete, an operator with the Core database credential runs scripts/connector-client.mjs. register takes a client id and a comma-separated list from workflow.read, workflow.deploy, workflow.start, workflow.complete, workflow.assign, objects.read, objects.write, objects.promote, scanner.scan. DATABASE_URL and CORE_CLIENT_TOKEN come from the operator's private environment, never command arguments or browser code. A token needs 32–512 characters. Only its SHA-256 digest is stored. list excludes digests; disable revokes new requests. The operator script is included in the API image and can run via compose exec, using its existing database environment and an operator-provided CORE_CLIENT_TOKEN environment variable. Lệnh operator `create` chỉ tạo client mới và từ chối nếu mã đã tồn tại. Registering an existing id is an explicit rotation/re-enable action. Startup never reseeds clients or undoes revocation.

Client ids use lowercase letters, digits, underscores and hyphens, up to 40 characters. The credential determines that id; body fields cannot choose an application or storage prefix. Clients cannot enumerate or complete another client's resources even if they know the IDs. Resource list totals are scoped in SQL. No wildcard credential is created.

## Workflow and files

[OpenAPI](openapi.yaml) describes both modes; [the v2 JSON schema](connector-v2.schema.json) describes typed workflow operations. V2 deliberately supports a small human-task BPMN subset: one executable process, start/end events, user tasks, sequence flows and exclusive gateways. Assignee/group/due date bindings are simple variable references and conditions are simple equality tests. Calls to other definitions, executable extensions, imports and arbitrary EL are rejected. Applications own their BPMN files and business rules.

Deployment names and process business keys are immutable per client/content hash. Core persists an intent before an engine effect; retries reconcile by an internally prefixed deployment name or business key. A network timeout does not imply that nothing happened. These guards are not a transaction across Core, the caller database and the engine; outside-engine administrators remain outside connector serialization. Client process keys are bounded to 100 characters. New content needs a new deployment name.

V2 logical object keys are immutable by checksum and resolve inside the authenticated client namespace. A clean receipt binds client, logical key, content version, checksum, size, scanner version and scan time; `promoteWithReceipt()` returns a `VerifiedScanReceipt` object with fields `objectKey`, `checksum`, `size`, `scanVersion`, and `scannedAt`. Core verifies quarantine, runs its scanner, promotes, verifies clean bytes, then records that receipt. A caller-provided clean flag or raw scan result cannot mint one. Failed promotion or clean readback has no successful receipt. Downloads verify content against the registered checksum and size. No source bytes are purged by this contract.

## SDK and errors

connector-client, connector-workflow-client and connector-evidence-client are backend SDK modules in the Core package. They contain no SchoolOps policy. RemoteFlowable preserves the v1 driver and translates its supported method calls into typed v2 operations without engine credentials. RemoteEvidenceStore and RemoteVirusScanner use the connector alone. SchoolOps selects CORE_CONTRACT_VERSION explicitly (default 1.0 for existing pairs).

The SDK exposes `CoreConnectorError` with `code`, optional HTTP `status`, `retryable` and optional `retryAfterMs`. For 429 and 5xx responses it reads `Retry-After` in seconds or as an HTTP date. For a 429 without a valid `Retry-After`, the bundled APISIX gateway reports the remaining window in seconds as `X-RateLimit-Reset`. Clients behind a different gateway should use `Retry-After` or retain the bundled header semantics. The application schedules retries and keeps the original operation ID and payload. The SDK issues each write once. Errors omit upstream diagnostic text and credentials.

## Validation scope

Tests exercise version negotiation, malformed/old/missing-capability discovery, timeout and lost responses, and two scoped clients with real PostgreSQL and Flowable. The scoped file tests use an in-memory store and fixture scanner; they are not S3/Clam or full process-restart evidence. Clean install, existing-case migration and the final source/package pair remain separate mandatory release gates.

Workflow driver readiness probes only the engine (typed engine.ready in v2, management/engine in v1). The global connector /ready probe checks workflow, storage and scanner together. A scanner outage must not turn an already initialized workflow API into an unavailable workflow service; file verification remains pending until its scanner recovers.

Khi discovery scoped v2 công bố `serviceReadiness: true`, ứng dụng có thể gọi `GET /ready/{service}` bằng credential và header phiên bản 2.0. Scope `workflow.*` cho phép kiểm `workflow`, scope `objects.*` cho phép kiểm `storage`, còn `scanner.scan` hoặc `objects.promote` cho phép kiểm `scanner`. Phản hồi thành công là `{ "status": "ready", "service": "<service>" }`. Core trả 403 khi thiếu quyền kiểm dịch vụ và 503 với mã `CONNECTOR_SERVICE_UNAVAILABLE` khi dịch vụ chưa sẵn sàng. Phép kiểm kho tệp chỉ đọc metadata của bucket đã có. `/ready` tiếp tục kiểm cả ba dịch vụ. Với Core v2 cũ, ứng dụng có `workflow.read` có thể gọi `engine.ready`. Bộ kiểm ghi các trạng thái riêng chưa kiểm vào `unchecked`.

## Scoped operation journal

Core v2 records a request hash and authenticated application identity before each deploy, process start, task mutation, upload and promotion. A caller can supply a stable X-Core-Operation-Id for retries. When it supplies a SchoolOps outbox command ID, reported actor ID and revision, all three headers are required. Core records the actor as a claim from the authenticated application.

GET /operations/{operationId} returns the caller's journal entry, including pending, applied or rejected state. The same identifier and payload may replay a verified result. Reusing it with another payload or reported context returns 409. A lost completion response can be reconciled against the recorded task and exact process history. An unresolved intent blocks another mutation for the same task. Client code should keep its operation ID until reconciliation finishes.

The operation journal records the last confirmed result. An applied operation can outlive a later change to the referenced resource. The evidence promotion path additionally checks the stored bytes on replay. An interrupted network request leaves an ambiguous outcome until Core can query its dependencies.

SchoolOps checks the current member and team bindings before dispatch. If access was withdrawn, it sends X-Core-Reconcile-Only with the original journal identity. Core seals an operation that never reached a resource, so a delayed request with that identity cannot apply it. A recorded completion needs exact task history. A recorded assignment may finish a partially applied change only if readback proves at least one target binding changed. An ambiguous engine result remains pending for review.

## Definition readback and availability

The v2 `definitions.get` operation first checks client ownership, then reads the exact definition from the engine and compares its ID, deployment, key and version with the registry. Engine unavailability fails this lookup, and conflicting metadata returns `CONNECTOR_DEFINITION_CONFLICT`. Package activation uses this readback so a cached registry entry alone cannot confirm a definition is available. Resource listing remains an inventory of the caller's registered references.
