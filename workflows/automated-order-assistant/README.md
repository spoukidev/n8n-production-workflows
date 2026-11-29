# Automated Order Assistant

Processes inbound e-commerce order webhooks, verifies optional HMAC signatures, validates schema, classifies orders into `vip`, `refund`, or `standard` tiers, generates a tailored AI support draft, alerts operations via `Reusable Notifier`, and returns a structured JSON response.

## Architecture

```mermaid
flowchart LR
    A[Order Event Webhook] --> B[Validate & Verify Order Payload]
    B --> C{Is Order Request Valid?}
    C -->|No| D[Respond 400 / 401]
    C -->|Yes| E{Route by Order Tier}
    E -->|vip| F[AI Draft Customer Reply]
    E -->|refund| F
    E -->|standard| F
    F --> G[Reusable Notifier Sub-Workflow]
    G --> H[Respond 200 Processed]
```

## Required Credentials & Env Vars

- **Credentials (by name):** `OpenAI Production` (`openAiApi`)
- **Sub-workflows:** `Global Error Handler`, `Reusable Notifier`
- **Env Vars:** `ORDER_WEBHOOK_HMAC_SECRET`, `OPENAI_MODEL`

## Local Test

```bash
curl -X POST http://localhost:5678/webhook/order-assistant \
  -H "Content-Type: application/json" \
  -d @workflows/automated-order-assistant/mock-payload.json
```
