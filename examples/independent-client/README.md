# Independent client rehearsal

This example runs a two-step review request through Core's v2 connector. It uses its own client credential, workflow, process and evidence key. The executable check deploys the bundled BPMN, starts one request, verifies a clean-file receipt, completes both human tasks and reads the resulting history.

Provision a dedicated synthetic client with `workflow.read,workflow.deploy,workflow.start,workflow.complete,objects.read,objects.write,objects.promote`. Use Core's operator command `scripts/connector-client.mjs register` with the credential in `CORE_CLIENT_TOKEN`. Keep that credential in the server-side environment of this example.

Build Core, then set `CORE_API_URL` to its local `/api/core/connector` endpoint, `CORE_CONNECTOR_TOKEN` to that client's credential and `SIROCCO_SYNTHETIC_SCOPE=independent-client-check`. Run from the Core checkout.

```text
node scripts/verify-independent-client.mjs --output .local/independent-result.json
```

The endpoint must be local and the output file must be new. The report includes process and task IDs, file checksum, scan receipt, workflow/manifest hashes and the finished state. Use the same executable while the SchoolOps API and worker are stopped to test Core's independence. Use separate synthetic client credentials to check that known IDs from another client return an access denial.

The example's reviewer is a generated workflow binding for a local integration rehearsal. A consuming application supplies its own user authorization before invoking server operations. See [the connector contract](../../docs/CONNECTOR-CONTRACT.md) for scopes and recovery behavior.
