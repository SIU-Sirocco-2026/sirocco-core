<!-- SPDX-License-Identifier: Apache-2.0 -->

<div align="center">

<img src="docs/media/sirocco-core-v0.2.4-banner.png" alt="Sirocco Core Banner" width="100%" />

<h3>Headless DX-OS Open-Core foundation providing OIDC SSO, two-tier identity administration, scoped API Gateway, Flowable BPMN workflows, versioned structured records, and ClamAV-quarantined file storage over HTTP.</h3>

<p>
  <a href="README.md">Tiếng Việt</a> · <strong>English</strong>
</p>

<p>
  <a href="https://core.salgo.io.vn"><img src="https://img.shields.io/badge/Landing_Site-core.salgo.io.vn-0F766E?style=flat-square" alt="Sirocco Core Landing Site" /></a>
  <a href="https://schoolops.salgo.io.vn"><img src="https://img.shields.io/badge/Live_SchoolOps-schoolops.salgo.io.vn-8A1538?style=flat-square" alt="Live SchoolOps" /></a>
  <a href="https://ecotrack.salgo.io.vn"><img src="https://img.shields.io/badge/Live_Eco--Track-ecotrack.salgo.io.vn-146C43?style=flat-square" alt="Live Eco-Track" /></a>
  <a href="https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.4"><img src="https://img.shields.io/badge/Release-v0.2.4-0B556B?style=flat-square" alt="Release v0.2.4" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-1F6FEB?style=flat-square" alt="Apache-2.0" /></a>
  <img src="https://img.shields.io/badge/Node.js-22.16.0-3C873A?style=flat-square" alt="Node.js 22.16.0" />
  <img src="https://img.shields.io/badge/Unit_Tests-58_passed-1F883D?style=flat-square" alt="Unit Tests" />
</p>

</div>

---

**Sirocco Core** is a headless Tier-1 foundation built for **OLP Open-Source Software 2026 (DX-OS Open-Core)**. It serves independent business applications across separate stacks, databases, and open-source licenses:

- [**Sirocco SchoolOps**](https://github.com/SIU-Sirocco-2026/sirocco-schoolops) (`v0.2.4`, `Apache-2.0`, React 19 + Express + PostgreSQL) — campus facility operations (G01), ACL-isolated safety case handling (G03), and SIU administration portal.
- [**Eco-Track**](https://github.com/SIU-Sirocco-2025/Eco-Track) (`v2.0.1`, `GPL-3.0-or-later`, Pug/Leaflet + Express + MongoDB + Python LSTM + NGSI-LD) — existing air-quality application connected over HTTP/OIDC without modifying its database or UI.

## Key Capabilities

- **Strict Headless Separation:** Core contains no domain UI or domain tables. Applications plug in or detach via manifest and scoped credentials.
- **Scoped Multi-App Isolation (`CORE_CONNECTOR_MODE=scoped`):** Each backend receives an isolated `Client ID` and scope set (`workflow.*`, `records.*`, `objects.*`, `scanner.*`, `identity.manage`). Cross-application reads return `HTTP 404`.
- **Two-Tier Identity Administration (`/api/identity-admin`):** Core owns the Keycloak service account and keeps platform identity admin separate from application `admin` roles. Two-phase provisioning (`prepare` → `complete`) attaches `siroccoProvisioningId` and `siroccoApplication` markers to prevent existing-account takeover.
- **Two-Zone File Quarantine (`VerifiedScanReceipt`):** Uploaded files land in SeaweedFS quarantine, pass ClamAV scanning, and promote to clean storage with a 5-field receipt (`objectKey`, `checksum`, `size`, `scanVersion`, `scannedAt`).
- **Idempotent Journal Reconciliation:** Mutating calls accept an `operationId` stored in Core's journal so disconnected or restarted clients reconcile to the exact committed outcome without duplicating work.

## Architecture

<div align="center">
  <img src="docs/media/core-architecture.svg" alt="Sirocco Core architecture and Docker Compose services" width="100%" />
</div>

| Shared Service | Open-Source Engine | Role | Documentation |
| --- | --- | --- | --- |
| **Identity & Identity Admin** | Keycloak (OIDC PKCE) · Express | Centralized SSO, per-request membership verification, and `/api/identity-admin` (`identity.manage`) without exposing Keycloak credentials to apps | [IDENTITY-ONBOARDING.md](docs/IDENTITY-ONBOARDING.md) |
| **Gateway & Connector** | Apache APISIX · Express | Single HTTP entry point, rate limiting, scoped client isolation | [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) |
| **Workflow** | Flowable BPMN + Business Key Guard | Immutable versioned BPMN packages, task execution and tracking | [WORKFLOW-VERSIONS.md](docs/WORKFLOW-VERSIONS.md) |
| **Structured Records** | PostgreSQL | Per-namespace schema registry, optimistic concurrency (`expectedVersion`), history | [STRUCTURED-RECORDS.md](docs/STRUCTURED-RECORDS.md) |
| **Files & Quarantine** | SeaweedFS · ClamAV | Raw upload isolation, malware scan, clean promotion with SHA-256 receipt | [KIEN-TRUC.md](docs/KIEN-TRUC.md) |

## Connector v2 Flow & Visual Walkthrough

<div align="center">
  <img src="docs/media/core-connector-flow.svg" alt="Connector v2 sequence flow, ClamAV quarantine, and idempotent reconciliation" width="100%" />
</div>

<table>
  <tr>
    <td width="58%" valign="top">
      <p><strong>1. 3-Step Backend Onboarding Guide</strong></p>
      <img src="docs/media/core-onboarding-demo.gif" alt="3-step backend onboarding flow on Sirocco Core" width="100%" />
      <p>Select Core services, download the <code>.zip</code> starter bundle, run the read-only probe, and verify <code>applied</code> journal state.</p>
    </td>
    <td width="42%" valign="top">
      <p><strong>2. Journal Reconciliation with Eco-Track</strong></p>
      <img src="docs/media/ecotrack-doi-soat.gif" alt="Eco-Track fault recovery reconciliation via Sirocco Core journal" width="100%" />
      <p>Eco-Track submits a PM2.5 verification case to Core; after a dropped response and restart, the outbox recovers the exact committed decision.</p>
    </td>
  </tr>
</table>

<details>
<summary>View Sirocco Core onboarding tool &amp; layered architecture showcase</summary>

<div align="center">
  <img src="docs/media/sirocco-core-v0.2.4-showcase.png" alt="Sirocco Core onboarding tool and layered architecture showcase" width="100%" />
</div>

</details>

## Live Ecosystem & Compatibility

| Component | Compatible Release | Stack & Storage | Live Endpoint |
| --- | --- | --- | --- |
| **Sirocco Core** | [`v0.2.4`](https://github.com/SIU-Sirocco-2026/sirocco-core/releases/tag/v0.2.4) (`Apache-2.0`) | Node.js 22 · Express · APISIX · Keycloak · Flowable · PostgreSQL · SeaweedFS · ClamAV | [core.salgo.io.vn](https://core.salgo.io.vn) · [OIDC Discovery](https://auth.salgo.io.vn/realms/sirocco/.well-known/openid-configuration) |
| **Sirocco SchoolOps** | [`v0.2.4`](https://github.com/SIU-Sirocco-2026/sirocco-schoolops/releases/tag/v0.2.4) (`Apache-2.0`) | React 19 · Express · Separate PostgreSQL | [schoolops.salgo.io.vn](https://schoolops.salgo.io.vn) |
| **Eco-Track** | [`v2.0.1`](https://github.com/SIU-Sirocco-2025/Eco-Track/releases/tag/v2.0.1) (`GPL-3.0-or-later`) | Pug/Leaflet · Express · MongoDB · Python LSTM · NGSI-LD | [ecotrack.salgo.io.vn](https://ecotrack.salgo.io.vn) · [Review](https://ecotrack.salgo.io.vn/sirocco/review) |

## Quick Start

Requires **Git**, **Docker Compose** (Linux containers), and **Node.js 22.16.0** (pinned in [`.nvmrc`](.nvmrc), pnpm pinned in [`package.json`](package.json)).

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm demo:init
pnpm demo:up
pnpm demo:verify
```

To onboard a new backend in 3 steps, run the interactive connector tool in [`tools/sirocco-integration-guide`](tools/sirocco-integration-guide/README.md) or try the standalone HTTP client in [`examples/independent-client`](examples/independent-client/README.md).

## Repository Layout

```text
sirocco-core/
├── src/          # Core API, Connector v2, identity-admin, structured records, storage/ClamAV
├── scripts/      # Stack bootstrap, connector/identity scripts, headless verification, SDK packaging
├── tools/        # 3-step onboarding generator (sirocco-integration-guide)
├── examples/     # Standalone HTTP client without UI dependencies
├── infra/        # APISIX configuration, pinned image digests, runtime scripts
├── test/         # Core, connector, identity provider, and contract test suites
└── docs/         # Architecture, Connector v2 contract, OpenAPI 3.1, OLP 2026 matrix
```

## Documentation & Governance

- OLP 2026 Compliance Matrix: [docs/OLP-2026.md](docs/OLP-2026.md)
- Contracts & Specs: [CONNECT-AN-APPLICATION.md](docs/CONNECT-AN-APPLICATION.md) · [CONNECTOR-CONTRACT.md](docs/CONNECTOR-CONTRACT.md) · [CONNECTOR-MIGRATION.md](docs/CONNECTOR-MIGRATION.md) · [openapi.yaml](docs/openapi.yaml)
- Operations & Releases: [BAN-PHAT-HANH.md](docs/BAN-PHAT-HANH.md) · [INSTALL-CHECKS.md](docs/INSTALL-CHECKS.md) · [BACKUP-FILE.md](docs/BACKUP-FILE.md) · [CHANGELOG.md](CHANGELOG.md) · [ROADMAP.md](ROADMAP.md)
- License & Security: [LICENSE (Apache-2.0)](LICENSE) · [NOTICE](NOTICE) · [REUSE.toml](REUSE.toml) · [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) · [PROVENANCE.md](docs/PROVENANCE.md) · [CONTRIBUTING.md](CONTRIBUTING.md) · [SECURITY.md](SECURITY.md) · [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) · [CITATION.cff](CITATION.cff)
