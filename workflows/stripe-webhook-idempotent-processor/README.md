# Stripe Webhook Idempotent Processor

Verifies `Stripe-Signature` HMAC headers, validates event schema (`evt_*`), deduplicates retried deliveries via `event.id` in workflow static data, routes `checkout.session.completed`, `invoice.payment_failed`, and `customer.subscription.deleted`, provisions/revokes application access, and notifies ops via `Reusable Notifier`.

## Architecture

```mermaid
flowchart LR
    A[Stripe Events Webhook] --> B[Validate Signature & Event Schema]
    B --> C{Valid?}
    C -->|No| D[Respond 400 / 401]
    C -->|Yes| E[Idempotency Dedupe Check]
    E --> F{New Event?}
    F -->|No| G[Respond 200 Duplicate Ignored]
    F -->|Yes| H{Route Stripe Event Type}
    H -->|checkout / payment_failed / deleted| I[Provision or Revoke Access]
    I --> J[Reusable Notifier Sub-Workflow]
    J --> K[Respond 200 Handled]
```

## Required Credentials & Env Vars

- **Credentials (by name):** `App Provisioning Bearer` (`httpBearerAuth`)
- **Sub-workflows:** `Global Error Handler`, `Reusable Notifier`
- **Env Vars:** `STRIPE_WEBHOOK_SECRET`, `APP_PROVISIONING_URL`

## Local Test

Use **HookReplay** (`hookreplay` simulate Stripe webhook) to replay `mock-payload.json` locally with valid `Stripe-Signature` headers.
