# Deliverability Pre-Flight Gate

Acts as an automated safety gate before launching cold outreach campaigns. Calls the companion **Mailcheck Ops** FastAPI microservice (`/audit`) to evaluate DNS posture (`MX`, `SPF`, `DKIM`, `DMARC`, `DNSBL`) and email copy spam score. Campaigns scoring `< 80` are blocked with HTTP `422` and copy-paste DNS fixes are sent to ops.

## Architecture

```mermaid
flowchart LR
    A[Campaign Launch Webhook] --> B[Validate & Sanitize Campaign]
    B --> C{Is Request Valid?}
    C -->|No| D[Respond 400 Invalid Request]
    C -->|Yes| E[Call Mailcheck Ops API]
    E --> F{Score >= 80?}
    F -->|Yes| G[Trigger Outbound Campaign]
    G --> H[Respond 200 Approved]
    F -->|No| I[Reusable Notifier Sub-Workflow]
    I --> J[Respond 422 Blocked + DNS Fixes]
```

## Required Credentials & Env Vars

- **Credentials (by name):** `Outbound Sequencer Bearer` (`httpBearerAuth`)
- **Sub-workflows:** `Global Error Handler`, `Reusable Notifier`
- **Env Vars:** `MAILCHECK_API_URL`, `OUTBOUND_SEQUENCER_URL`

## Local Test

```bash
curl -X POST http://localhost:5678/webhook/deliverability-gate \
  -H "Content-Type: application/json" \
  -d @workflows/deliverability-pre-flight-gate/mock-payload.json
```
