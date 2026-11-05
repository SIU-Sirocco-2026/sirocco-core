# Guarded assignment connector

POST /api/core/connector/workflow/assignment uses the existing trusted application connector credential. Institutional authorization and actor audit remain the caller's responsibility. The generic workflow proxy still rejects PUT; assignment is exposed through this bounded operation.

The command supplies businessKey, processId, definitionId, taskId, taskKey, expectedAssignee, assignee and one to five string variable bindings (name, expectedValue, value). No arbitrary engine path is accepted. The service checks process identity, exactly one active task, task identity/key/owner and every existing binding before sending updates. It updates process variables and the active assignee without completing the task. It reads back task and binding targets before returning success.

Network updates to Flowable are not one database transaction. A lost response can leave a partially applied assignment. The caller must persist a command, serialize operations on the same case and retry the exact command. Expected or target values are accepted on retry; unrelated changes are rejected for reconciliation. This contract does not promise atomic compare-and-swap against independent engine administrators or external writers. Such access must be controlled operationally.

Core knows task and variable identifiers, not university roles, budgets, acceptance policies or the meaning of application variables. A caller may change a future participant binding while leaving the active task owner unchanged.

Reference: Flowable Open Source BPMN REST API, Update a task and process variable operations: https://www.flowable.com/open-source/docs/bpmn/ch14-REST . Verify against the deployed engine version.

Checks: build, node --test test/\*.test.mjs. Simulated engine checks cover identity conflicts and lost responses; connector HTTP checks cover credential and schema boundaries. Real Flowable integration and SchoolOps outbox execution must also pass before release.

The optional real-engine test requires FLOWABLE_TEST_URL, FLOWABLE_TEST_USER, FLOWABLE_TEST_PASSWORD and FLOWABLE_TEST_SCOPE=isolated-business-check. It deploys a uniquely named synthetic process on a separate Flowable instance, verifies task identity and a later participant binding, simulates a lost update response and completes its own test instances. Do not point it at a demo or production engine. Without the explicit URL it is skipped.
