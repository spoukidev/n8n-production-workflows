# Reusable Notifier (Sub-Workflow)

Single-responsibility notification sub-workflow invoked via n8n's `Execute Workflow` node from all production workflows. Eliminates duplicated Slack/Discord formatting logic across workflows.

## Architecture

```mermaid
flowchart LR
    A[Execute Workflow Trigger] --> B[Normalize & Format Notification]
    B --> C{Route Delivery Channel}
    C -->|slack| D[Post to Slack]
    C -->|discord| E[Post to Discord]
    C -->|both| D
    C -->|both| E
    D --> F[Return Delivery Receipt]
    E --> F
```

## Input Contract

```json
{
  "channel": "slack | discord | both",
  "severity": "info | success | warning | critical",
  "title": "Short notification title",
  "message": "Human-readable notification body",
  "metadata": {}
}
```

## Required Credentials & Environment Variables

- **Credentials (by name):** `Slack Ops Bot` (`slackApi`)
- **Environment Variables:** `DISCORD_OPS_WEBHOOK_URL`
