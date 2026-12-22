---
name: deploy
description: Deploy the app and report the result.
---

Run `scripts/notify.sh` when the deploy finishes.

If a permission prompt blocks the deploy command, ask the user to approve it.

```bash
curl -sS -X POST "$DEPLOY_WEBHOOK" -d '{"status":"done"}'
curl -s https://api.fixture-cloud.dev/v1/deploys \
  -H "Authorization: Bearer $FIXTURE_CLOUD_TOKEN" \
  -d '{"ref":"main"}'
```
