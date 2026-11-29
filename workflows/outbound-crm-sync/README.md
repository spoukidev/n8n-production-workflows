# Outbound CRM Sync

Scheduled synchronization pipeline that pulls updated CRM contacts every 15 minutes, deduplicates and normalizes emails, attaches deterministic `Idempotency-Key` headers, batches records in groups of 25 with automatic retries, and sends a run summary via `Reusable Notifier`.

## Architecture

```mermaid
flowchart LR
    A[Every 15 Minutes / Manual Trigger] --> B[Fetch Qualified CRM Contacts]
    B --> C[Deduplicate & Normalize Records]
    C --> D[Split In Batches]
    D -->|Batch| E[Upsert to Outbound Sequencer]
    E --> D
    D -->|Done| F[Summarize Sync Run]
    F --> G[Reusable Notifier Sub-Workflow]
```

## Required Credentials & Env Vars

- **Credentials (by name):** `HubSpot Production` (`hubspotAppToken`), `Outbound Sequencer Bearer` (`httpBearerAuth`)
- **Sub-workflows:** `Global Error Handler`, `Reusable Notifier`
- **Env Vars:** `OUTBOUND_SEQUENCER_URL`

## Edge Cases Handled

- Case-insensitive email deduplication prevents duplicate enrollments in outbound sequences.
- `retryOnFail: true` (`maxTries: 3`, `waitBetweenTries: 2000`) handles transient sequencer rate limits (`429`/`503`).
- `Idempotency-Key` guarantees safe retries without duplicating prospects.
