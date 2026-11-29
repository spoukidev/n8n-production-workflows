# n8n Production Workflows

> **Built to treat n8n workflows like production application code** — modular sub-workflows, input validation gates, centralized error alerting, automated credential scrubbing, and GitHub Actions CI validation.

## Overview

Instead of exporting raw `.json` files with exposed credential IDs and silent node failures, this repository enforces engineering standards across every workflow:

- **Zero hardcoded secrets:** Credentials are referenced by name only; literal tokens, `webhookId`, `instanceId`, and `active: true` flags are stripped and blocked by CI.
- **Modular sub-workflows:** Every production workflow routes unhandled exceptions to [`Global Error Handler`](./sub-workflows/global-error-handler/README.md) and sends alerts via [`Reusable Notifier`](./sub-workflows/reusable-notifier/README.md).
- **Webhook validation gates:** Every webhook-triggered workflow validates and sanitizes payloads before spending LLM or third-party API credits.
- **Mock payloads included:** Every folder includes a `mock-payload.json` ready for local testing with `curl` or **HookReplay**.

## Architecture

```mermaid
flowchart TB
    subgraph Triggers["Inbound Triggers"]
        W1[Webhook Events]
        S1[15m Schedule]
    end

    subgraph Core["Production Workflows"]
        GATE[Validate / Verify HMAC / Dedupe]
        BIZ[Enrich / Score / Sync / Gate]
    end

    subgraph Shared["Reusable Sub-Workflows"]
        NOTI[Reusable Notifier]
        ERR[Global Error Handler]
    end

    subgraph Ops["Engineering & CI"]
        VAL[validate-workflows.js]
        SCRUB[scrub-credentials.js]
        SYNC[sync-to-n8n.js]
    end

    W1 --> GATE --> BIZ
    S1 --> BIZ
    BIZ --> NOTI
    BIZ -. "on error" .-> ERR
    VAL --> Core
    SCRUB --> Core
    SYNC --> Core
```

## Workflow Catalog

| Workflow | Type | Trigger | Integrations | Tags | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| [AI Lead Enrichment & Scoring](./workflows/ai-lead-enrichment/README.md) | Main | Webhook (`POST`) | Clearbit, OpenAI, HubSpot | `ai`, `crm`, `webhook` | Ready |
| [Outbound CRM Sync](./workflows/outbound-crm-sync/README.md) | Main | Schedule (15m) + Manual | HubSpot, Outbound Sequencer | `crm`, `scheduled`, `outreach` | Ready |
| [Automated Order Assistant](./workflows/automated-order-assistant/README.md) | Main | Webhook (`POST` + HMAC) | OpenAI, Order Ops | `ecommerce`, `ai`, `webhook` | Ready |
| [Deliverability Pre-Flight Gate](./workflows/deliverability-pre-flight-gate/README.md) | Main | Webhook (`POST`) | Mailcheck Ops API, Sequencer | `deliverability`, `outreach` | Ready |
| [Stripe Webhook Idempotent Processor](./workflows/stripe-webhook-idempotent-processor/README.md) | Main | Webhook (`POST` + Stripe Sig) | Stripe, App Provisioning | `stripe`, `billing`, `idempotency` | Ready |
| [Global Error Handler](./sub-workflows/global-error-handler/README.md) | Sub-Workflow | Error Trigger | Slack, Discord, SMTP | `sub-workflow`, `observability` | Ready |
| [Reusable Notifier](./sub-workflows/reusable-notifier/README.md) | Sub-Workflow | Execute Workflow Trigger | Slack, Discord | `sub-workflow`, `notifications` | Ready |

## One-Command Quickstart

Requires **Node.js 20+** (zero external npm dependencies):

```bash
# Validate all workflow schemas, connections, and secret hygiene
npm run validate

# Verify no sensitive fields exist in exported JSONs
npm run scrub:check

# Run automated unit tests for CI scripts
npm test
```

## Credential Scrubbing & n8n API Sync

Before committing a newly exported n8n workflow:

```bash
# Strip credential IDs, webhookId, instanceId, and literal tokens
npm run scrub

# Preview changes against a live n8n instance
export N8N_API_URL=https://n8n.example.com
export N8N_API_KEY=your-api-key
node scripts/sync-to-n8n.js diff
node scripts/sync-to-n8n.js push --dry-run
```
