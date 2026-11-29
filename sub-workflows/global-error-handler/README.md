# Global Error Handler (Sub-Workflow)

Centralized n8n Error Trigger workflow that captures unhandled failures from any production workflow, sanitizes sensitive tokens out of stack traces, classifies severity, and dispatches alerts to Slack, Discord, and Email.

## Architecture

```mermaid
flowchart LR
    A[Error Trigger] --> B[Format Error Context & Redact Tokens]
    B --> C{Is Critical Severity?}
    C -->|Critical| D[Send Slack Alert]
    C -->|Critical| E[Send Email Alert]
    C -->|Warning| D
    C -->|Warning| F[Send Discord Fallback]
```

## Required Credentials & Environment Variables

- **Credentials (by name):**
  - `Slack Ops Bot` (`slackApi`)
  - `SMTP Ops Alerts` (`smtp`)
- **Environment Variables:**
  - `DISCORD_ERROR_WEBHOOK_URL`: Discord incoming webhook URL for fallback/warning alerts
  - `OPS_ALERT_EMAIL`: Sender and recipient email address for critical incident escalation

## Wiring Main Workflows

In every main workflow's `settings`, set:

```json
{
  "executionOrder": "v1",
  "errorWorkflow": "Global Error Handler",
  "saveManualExecutions": true
}
```

When using `scripts/sync-to-n8n.js push`, the script resolves `"Global Error Handler"` to its live workflow ID on your n8n instance automatically.
