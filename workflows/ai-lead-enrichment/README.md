# AI Lead Enrichment & Scoring

Validates incoming webhook leads, enriches firmographic data, scores ICP fit using OpenAI structured JSON output, upserts the contact into HubSpot, and notifies sales via the `Reusable Notifier` sub-workflow for high-intent leads (`score >= 75`).

## Architecture

```mermaid
flowchart LR
    A[Inbound Lead Webhook] --> B[Validate & Sanitize Payload]
    B --> C{Is Payload Valid?}
    C -->|No| D[Respond 400 Invalid Lead]
    C -->|Yes| E[Enrich Company Data]
    E --> F[AI ICP Qualification]
    F --> G[Parse Score & Tier]
    G --> H[Upsert HubSpot Contact]
    H --> I{Score >= 75?}
    I -->|Yes| J[Reusable Notifier Sub-Workflow]
    I -->|No| K[Respond 200 Enriched]
    J --> K
```

## Required Credentials & Env Vars

- **Credentials (by name):** `OpenAI Production` (`openAiApi`), `HubSpot Production` (`hubspotAppToken`)
- **Sub-workflows:** `Global Error Handler`, `Reusable Notifier`
- **Env Vars:** `CLEARBIT_API_KEY`, `OPENAI_MODEL` (optional, defaults to `gpt-4o-mini`)

## Local Test

```bash
curl -X POST http://localhost:5678/webhook/lead-enrichment \
  -H "Content-Type: application/json" \
  -d @workflows/ai-lead-enrichment/mock-payload.json
```

## Edge Cases Handled

- Malformed emails or missing domains are rejected with HTTP `400` before spending Clearbit or LLM credits.
- Enrichment HTTP failures use `continueOnFail: true` so the workflow still scores and upserts the lead.
- LLM JSON parse failures fall back gracefully to deterministic scoring instead of crashing execution.
