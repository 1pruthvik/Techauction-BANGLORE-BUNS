# Power Automate · Teams alerts

The NestJS API does not know about Teams. It POSTs a Teams message envelope that embeds
an Adaptive Card, and a Power Automate flow delivers it. That keeps the flow editable by
whoever owns the channel — no redeploy when the message changes.

```
POST /api/alerts/test  ─┐
POST /api/audits/run   ─┼─▶ AlertsService ──▶ Power Automate HTTP trigger ──▶ Teams channel
POST /api/audits/sweep ─┘        │
                                 └─▶ signalforge_power_automate_notifications_total{status}
```

## Import the flow

1. Open <https://make.powerautomate.com> → **My flows** → **Import** → **Import package (legacy)**.
2. Upload `flow-definition.json`. When asked, create a **Microsoft Teams** connection.
3. Open the flow, edit **Post card to channel** and set `groupId` (team) and `channelId`
   (channel) — both are visible in the channel's *Get link to channel* dialog.
4. Save. Copy the URL from the **When a coverage alert is received** trigger.
5. Give it to the API:

```bash
export POWER_AUTOMATE_WEBHOOK_URL='https://prod-42.westeurope.logic.azure.com/workflows/.../triggers/manual/paths/invoke?...'
export POWER_AUTOMATE_ENABLED=true
```

In AWS the same value lives in SSM as `/<project>-<env>/power-automate/webhook`
(see `infra/terraform/data.tf`).

## Test it

```bash
curl -s localhost:3000/api/alerts/test -X POST | jq
curl -s localhost:3000/api/metrics | grep power_automate
```

`sample-payload.json` is the exact body the API sends — paste it into the flow's
**Test → When a coverage alert is received** to iterate on the card without touching code.

## Events

| `signalforge.event` | Triggered by | Suggested card |
| --- | --- | --- |
| `audit.passed` | `POST /api/audits/run` when every floor meets the goal | Green headline, per-floor facts |
| `audit.failed` | Audit below the goal | Amber headline + "Add one AP" action |
| `test` | `POST /api/alerts/test` | Used by `/health/ready` checks in staging |
| `plan.shared` | `POST /api/projects/:id/share` | Link to the read-only plan |
| `deploy` | CI after a successful ECS deployment | Commit, image tag, CloudFront URL |

## Reliability

* 8 s timeout per attempt, 3 attempts with 400/800/1200 ms backoff.
* 429 and 5xx are retried; other 4xx stop immediately (a bad payload will not get better).
* Delivery counters are exported so Prometheus can alert on `result="failed"`.
* The flow always answers `202`; the API treats anything 2xx as delivered.
